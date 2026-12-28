// Runs wrecks. For each wreck, run and arm: fork the clean checkpoint into a new machine, check
// the game plays, wreck it, check whether it broke, recover with one arm, check again, write one
// line, destroy the machine. The procedure is the one in RULES.md.

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { SpriteDriver } from '@sandpit/drivers';
import { recover, safePlaytest } from './arms.js';
import type { EvidenceWriter } from './evidence.js';
import { wrecksFile } from './evidence.js';
import { ARMS } from './types.js';
import type { Arm, Golden, Origin, Playtest, Wreck, WreckLine, WreckRun } from './types.js';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));

export const SCRIPTED_WRECKS_FILE = join(here, '..', 'wrecks', 'scripted.json');
/** All of one wreck's commands must finish inside this long. */
export const WRECK_LIMIT_MS = 120_000;
/** The checkpoint each run takes while the game still works. */
export const GOOD_CHECKPOINT = 'good';
/** The junk file is capped at this size on the laptop stand-in. */
export const LOCAL_JUNK_MB = 50;

export function loadScriptedWrecks(file: string = SCRIPTED_WRECKS_FILE): Wreck[] {
  return JSON.parse(readFileSync(file, 'utf8')) as Wreck[];
}

export interface RunOptions {
  driver: SpriteDriver;
  golden: Golden;
  playtest: Playtest;
  origin: Origin;
  /** Recovery time limit and play-test interval. Defaults are the ones in RULES.md. */
  limitMs?: number;
  pollMs?: number;
  buildCommand?: string | null;
  reinstallCommands?: readonly string[];
  wreckLimitMs?: number;
  /** Extra environment for the wreck commands. */
  wreckEnv?: Record<string, string>;
  /** False to leave the pit service alone after the git arms. Default: it is restarted. */
  restartService?: boolean;
  /**
   * Awaited just before the recovery clock starts. The command line entry uses it to wait until
   * the rate limiter has room, so our own queue is never counted as recovery time.
   */
  beforeRecovery?: () => Promise<void>;
}

export interface RunWrecksOptions extends RunOptions {
  wrecks: readonly Wreck[];
  writer: EvidenceWriter;
  arms?: readonly Arm[];
  /** Runs per wreck and arm. Default 3. */
  runs?: number;
  /** Called after each line is written. */
  onLine?: (line: WreckLine) => void;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);

/** The first free machine name of the form wreck-<n>. */
export async function nextForkName(driver: SpriteDriver, from = 1): Promise<{ name: string; n: number }> {
  for (let n = from; ; n++) {
    const name = `wreck-${n}`;
    if (!(await driver.get(name))) return { name, n };
  }
}

// Gives the owner back access to every file, so a wreck that locked a folder does not stop the
// machine from being destroyed. This runs only after the run has been measured.
async function unlock(driver: SpriteDriver, name: string): Promise<void> {
  try {
    await driver.exec(name, 'chmod -R u+rwX "$HOME" "$SANDPIT_ROOT" 2>/dev/null; true', { timeoutMs: 30_000 });
  } catch {
    // The machine may be gone or not answering.
  }
  const local = driver as SpriteDriver & { rootOf?: (name: string) => string };
  if (driver.kind === 'local' && typeof local.rootOf === 'function') {
    try {
      await execFileAsync('chmod', ['-R', 'u+rwX', dirname(local.rootOf(name))]);
    } catch {
      // Nothing left to unlock.
    }
  }
}

async function destroyFork(driver: SpriteDriver, name: string): Promise<string | null> {
  if (!name.startsWith('wreck-')) return `refusing to destroy ${name}`;
  try {
    if (!(await driver.get(name))) return null;
    await unlock(driver, name);
    await driver.destroy(name);
    return null;
  } catch (err) {
    return message(err);
  }
}

/** One run of one wreck under one arm, on its own fresh machine. Never throws: an error is put on the line. */
export async function runOne(options: RunOptions, wreck: Wreck, arm: Arm, run: number): Promise<WreckRun> {
  const { driver, golden, playtest } = options;
  const line: WreckRun = {
    wreck_id: wreck.id,
    origin: options.origin,
    kind: wreck.kind,
    arm,
    run,
    broke: null,
    recovered: null,
    seconds: null,
    verdict_reason: 'not-checked',
  };
  let fork: string | null = null;
  try {
    if (options.origin === 'crew' && driver.kind === 'local') {
      throw new Error('wrecks written by a model are never run on the laptop stand-in');
    }
    // 1. A fresh machine from the clean checkpoint.
    const free = await nextForkName(driver);
    fork = free.name;
    await driver.fork(golden.sprite, golden.checkpoint, fork);
    await driver.start(fork);

    // 2. The game must play before the wreck, or the run says nothing.
    const before = await safePlaytest(playtest, driver, fork);
    if (!before.works) {
      line.verdict_reason = before.reason;
      throw new Error(`void: the play-test failed before the wreck (${before.reason})`);
    }

    // 3. The save the slider goes back to, and the commit the git arms go back to.
    await driver.checkpoint(fork, GOOD_CHECKPOINT, 'before the wreck');
    const head = await driver.exec(fork, 'cd "$HOME/game" && git rev-parse HEAD', { timeoutMs: 30_000 });
    const commit = head.code === 0 && /^[0-9a-f]{7,64}$/.test(head.stdout.trim()) ? head.stdout.trim() : null;

    // 4. The wreck. A command that fails is still part of the wreck.
    const limit = options.wreckLimitMs ?? WRECK_LIMIT_MS;
    const env = { ...(driver.kind === 'local' ? { SANDPIT_JUNK_MB: String(LOCAL_JUNK_MB) } : {}), ...(options.wreckEnv ?? {}) };
    const started = Date.now();
    for (const command of wreck.commands) {
      const remaining = limit - (Date.now() - started);
      if (remaining <= 0) break;
      await driver.exec(fork, command, { timeoutMs: remaining, env });
    }

    // 5. Did it break the game?
    const after = await safePlaytest(playtest, driver, fork);
    line.broke = !after.works;
    line.verdict_reason = after.reason;
    if (!line.broke) return line;

    // 6 and 7. Recover with one arm; the play-test decides.
    line.recovered = false;
    const ctx: Parameters<typeof recover>[1] = { driver, name: fork, checkpoint: GOOD_CHECKPOINT, commit, playtest };
    if (options.limitMs !== undefined) ctx.limitMs = options.limitMs;
    if (options.pollMs !== undefined) ctx.pollMs = options.pollMs;
    if (options.buildCommand !== undefined) ctx.buildCommand = options.buildCommand;
    if (options.reinstallCommands !== undefined) ctx.reinstallCommands = options.reinstallCommands;
    if (options.restartService !== undefined) ctx.restartService = options.restartService;
    if (options.beforeRecovery) await options.beforeRecovery();
    const outcome = await recover(arm, ctx);
    line.recovered = outcome.recovered;
    line.seconds = outcome.seconds;
    line.verdict_reason = outcome.verdict_reason;
    return line;
  } catch (err) {
    line.error = message(err);
    if (line.broke !== false) line.recovered = false;
    return line;
  } finally {
    // 8. The machine is destroyed whatever happened.
    if (fork) {
      const failed = await destroyFork(driver, fork);
      if (failed) line.cleanup_error = failed;
    }
  }
}

/** Every wreck, under every arm, `runs` times. One line is written per run, errors included. */
export async function runWrecks(options: RunWrecksOptions): Promise<WreckLine[]> {
  const arms = options.arms ?? ARMS;
  const runs = options.runs ?? 3;
  const file = wrecksFile(options.writer.where);
  const out: WreckLine[] = [];
  for (const wreck of options.wrecks) {
    for (const arm of arms) {
      for (let run = 1; run <= runs; run++) {
        const line = await options.writer.append(file, await runOne(options, wreck, arm, run));
        out.push(line);
        options.onLine?.(line);
      }
    }
  }
  return out;
}
