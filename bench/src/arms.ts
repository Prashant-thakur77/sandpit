// The three ways of recovering, as fixed in RULES.md.
// Each arm sends its commands and nothing else. The play-test, passed in, decides whether it worked.

import type { SpriteDriver } from '@sandpit/drivers';
import type { Arm, Playtest, Verdict } from './types.js';

/** A play-test must pass within this long of the first recovery command being sent. */
export const RECOVERY_LIMIT_MS = 60_000;
/** The play-test is repeated this often until it passes or the time is up. */
export const RECOVERY_POLL_MS = 5_000;

/** Run once after every arm's commands, before the first play-test. It may fail. */
export const BUILD_COMMAND = 'sandpit build "$HOME/game"';

export const SETTINGS_FILE_TEXT = '{"version":1,"gameDir":"game","seed":1}';

/** Where the kit tarball is kept on the machine. On a real Sprite `$SANDPIT_ROOT` is `/`. */
export const KIT_TGZ = '$SANDPIT_ROOT/opt/sandpit/kit.tgz';

/**
 * The reinstall script of the "git plus reinstall" arm: the script a careful adult could set up.
 * It reinstalls the project's packages, reinstalls the global tool from the kit tarball kept on
 * the machine and rewrites the settings file. It is fixed here and is not tuned after results.
 */
export const REINSTALL_COMMANDS: readonly string[] = [
  'cd "$HOME/game" && (npm ci --no-audit --no-fund || npm install --no-audit --no-fund)',
  `npm install -g --no-audit --no-fund "${KIT_TGZ}"`,
  `mkdir -p "$HOME/.config/sandpit" && printf '%s\\n' '${SETTINGS_FILE_TEXT}' > "$HOME/.config/sandpit/pit.json"`,
];

export interface ArmContext {
  driver: SpriteDriver;
  /** The machine to recover. */
  name: string;
  /** The checkpoint taken while the game worked. The slider restores it. */
  checkpoint: string;
  /** The project's git commit recorded while the game worked. Null if there was none. */
  commit: string | null;
  playtest: Playtest;
  limitMs?: number;
  pollMs?: number;
  /** Null to skip the build step (a project with nothing to build). */
  buildCommand?: string | null;
  reinstallCommands?: readonly string[];
  /** False to leave the pit service alone after the git arms. Default: it is restarted. */
  restartService?: boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ArmOutcome {
  recovered: boolean;
  seconds: number;
  verdict_reason: string;
}

const COMMIT = /^[0-9a-f]{7,64}$/;

/** The git arm's one command. Without a recorded commit it resets to whatever HEAD is. */
export function gitCommand(commit: string | null): string {
  if (commit !== null && !COMMIT.test(commit)) throw new Error(`not a git commit id: ${commit}`);
  return `cd "$HOME/game" && git reset --hard ${commit ?? 'HEAD'} && git clean -fd`;
}

interface Clock {
  t0: number;
  limitMs: number;
  now: () => number;
}

function left(clock: Clock): number {
  return Math.max(1000, clock.limitMs - (clock.now() - clock.t0));
}

/** slider: restore the whole machine to the checkpoint. */
export async function sliderArm(ctx: ArmContext): Promise<void> {
  await ctx.driver.restore(ctx.name, ctx.checkpoint);
}

/** git: reset the project to the last good commit and remove untracked files. */
export async function gitArm(ctx: ArmContext, clock?: Clock): Promise<void> {
  await ctx.driver.exec(ctx.name, gitCommand(ctx.commit), { timeoutMs: clock ? left(clock) : RECOVERY_LIMIT_MS });
}

/** git+reinstall: the git arm, then the reinstall script. */
export async function gitReinstallArm(ctx: ArmContext, clock?: Clock): Promise<void> {
  await gitArm(ctx, clock);
  for (const command of ctx.reinstallCommands ?? REINSTALL_COMMANDS) {
    await ctx.driver.exec(ctx.name, command, { timeoutMs: clock ? left(clock) : RECOVERY_LIMIT_MS });
  }
}

/**
 * Stops and starts the pit service. The slider does not need this: a restore brings the service
 * back by itself. A service that will not start is not an error here; the play-test then says so.
 */
export async function restartService(driver: SpriteDriver, name: string): Promise<void> {
  try {
    await driver.stop(name);
  } catch {
    // Already stopped, or not answering.
  }
  try {
    await driver.start(name);
  } catch {
    // The play-test reports a pit that is down.
  }
}

/** The play-test, with "no answer" counted as a failed play-test. */
export async function safePlaytest(playtest: Playtest, driver: SpriteDriver, name: string): Promise<Verdict> {
  try {
    const verdict = await playtest(driver, name);
    return { works: verdict.works === true, reason: String(verdict.reason ?? '') || (verdict.works ? 'ok' : 'failed') };
  } catch {
    return { works: false, reason: 'no-answer' };
  }
}

/**
 * Recovers with one arm and reports whether a play-test passed in time.
 * The clock starts when the arm's first command is sent. After the arm's commands the game is
 * built once, the pit service is restarted (git arms only), then the play-test runs every `pollMs` until it passes or `limitMs` is up.
 * No arm is retried and no arm gets other help. A driver call that throws is passed on to the caller.
 */
export async function recover(arm: Arm, ctx: ArmContext): Promise<ArmOutcome> {
  const now = ctx.now ?? Date.now;
  const sleep = ctx.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const limitMs = ctx.limitMs ?? RECOVERY_LIMIT_MS;
  const pollMs = ctx.pollMs ?? RECOVERY_POLL_MS;
  const clock: Clock = { t0: now(), limitMs, now };

  if (arm === 'slider') await sliderArm(ctx);
  else if (arm === 'git') await gitArm(ctx, clock);
  else if (arm === 'git+reinstall') await gitReinstallArm(ctx, clock);
  else throw new Error(`unknown arm ${String(arm)}`);

  const build = ctx.buildCommand === undefined ? BUILD_COMMAND : ctx.buildCommand;
  if (build !== null && now() - clock.t0 < limitMs) {
    await ctx.driver.exec(ctx.name, build, { timeoutMs: left(clock) });
  }
  // The play-test is asked of the pit service, so after the git arms the service is restarted.
  if (arm !== 'slider' && ctx.restartService !== false) await restartService(ctx.driver, ctx.name);

  for (;;) {
    const verdict = await safePlaytest(ctx.playtest, ctx.driver, ctx.name);
    const elapsed = now() - clock.t0;
    if (verdict.works && elapsed <= limitMs) {
      return { recovered: true, seconds: elapsed / 1000, verdict_reason: verdict.reason };
    }
    if (elapsed >= limitMs) {
      const reason = verdict.works ? 'passed-after-the-time-limit' : verdict.reason;
      return { recovered: false, seconds: elapsed / 1000, verdict_reason: reason };
    }
    await sleep(Math.min(pollMs, limitMs - elapsed));
  }
}
