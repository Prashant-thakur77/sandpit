// The two things the bench needs from the pit: a clean machine to fork from and the play-test.
//
// makeGolden sets a machine up the way a pit is set up: the packed kit and the pit bundle are
// written into the machine at /opt/sandpit/ (under the local driver: `$SANDPIT_ROOT/opt/sandpit/`,
// so both are part of the machine and of every checkpoint), `pit golden` runs on the machine,
// the pit service is started, the play-test must pass, and the checkpoint `golden` is taken.
//
// playtest asks the machine's own pit service. The bench never decides "works" itself.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { OpsLimiter } from '@sandpit/core';
import type { ServiceCommand, SpriteDriver } from '@sandpit/drivers';
import { REPO_ROOT } from './evidence.js';
import type { Golden, MakeGolden, Playtest, Verdict } from './types.js';

const execFileAsync = promisify(execFile);

export const GOLDEN_CHECKPOINT = 'golden';
/** The play-test's reason when the pit service is down or will not start. */
export const PIT_DOWN = 'pit-down';
/** The play-test's reason when the pit service answered with something that is not a verdict. */
export const PIT_NO_VERDICT = 'pit-no-verdict';

/** Where the kit tarball and the pit bundle sit on a machine, from the machine's root. */
export const KIT_PATH = 'opt/sandpit/kit.tgz';
export const PIT_PATH = 'opt/sandpit/pit.mjs';

const GOLDEN_COMMAND =
  'SANDPIT_KIT_TGZ="$SANDPIT_ROOT/opt/sandpit/kit.tgz" node "$SANDPIT_ROOT/opt/sandpit/pit.mjs" golden --template cat --alias sample';
const GOLDEN_TIMEOUT_MS = 600_000;
const PLAYTEST_TIMEOUT_MS = 45_000;

/** The built pit bundle of this repository. */
export const pitBundle = (repoRoot: string = REPO_ROOT) => join(repoRoot, 'apps', 'pit', 'dist', 'pit.mjs');

/** The bench keeps its machines here unless SANDPIT_DATA says otherwise: inside the ignored `.sandpit/`. */
export function benchDataDir(env: Record<string, string | undefined> = process.env, repoRoot: string = REPO_ROOT): string {
  const given = env.SANDPIT_DATA;
  if (given) return isAbsolute(given) ? given : resolve(repoRoot, given);
  return join(repoRoot, '.sandpit', 'bench');
}

/** The local driver's command for a machine's pit service: `node apps/pit/dist/pit.mjs serve`. */
export function pitServiceCommand(repoRoot: string = REPO_ROOT): ServiceCommand {
  return () => ({ cmd: process.execPath, args: [pitBundle(repoRoot), 'serve'] });
}

/** Packs the kit once into `<dataDir>/kit/` and returns the tarball's path. */
export async function packKit(dataDir: string, repoRoot: string = REPO_ROOT): Promise<string> {
  const dir = join(dataDir, 'kit');
  const find = async () => (existsSync(dir) ? (await readdir(dir)).filter((file) => file.endsWith('.tgz')).sort() : []);
  let found = await find();
  if (found.length === 0) {
    await mkdir(dir, { recursive: true });
    await execFileAsync('pnpm', ['--filter', '@sandpit/kit', 'pack', '--pack-destination', dir], { cwd: repoRoot, timeout: 170_000 });
    found = await find();
  }
  if (found.length === 0) throw new Error('packing the kit made no tarball');
  return join(dir, found[0]!);
}

type WithRoot = SpriteDriver & { rootOf?: (name: string) => string };

// A path on the machine. Under the local driver the machine's root is a folder; on a Sprite it is "/".
function onMachine(driver: SpriteDriver, name: string, path: string): string {
  const local = driver as WithRoot;
  if (driver.kind === 'local' && typeof local.rootOf === 'function') return join(local.rootOf(name), path);
  return `/${path}`;
}

export interface PitHooksOptions {
  /** Where the kit is packed. Default: the bench data dir. */
  dataDir?: string;
  repoRoot?: string;
  /** Extra environment for the `pit golden` command only (the tests name an npm cache here to stay offline). */
  goldenEnv?: Record<string, string>;
  log?: (line: string) => void;
}

export interface PitHooks {
  makeGolden: MakeGolden;
  playtest: Playtest;
}

async function ask(url: string): Promise<Verdict> {
  let res: Response;
  try {
    res = await fetch(`${url}/playtest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(PLAYTEST_TIMEOUT_MS),
    });
  } catch {
    return { works: false, reason: PIT_DOWN };
  }
  let said: unknown = null;
  try {
    said = await res.json();
  } catch {
    said = null;
  }
  const verdict = said as { works?: unknown; reason?: unknown } | null;
  if (!res.ok || !verdict || typeof verdict.works !== 'boolean' || typeof verdict.reason !== 'string') {
    return { works: false, reason: PIT_NO_VERDICT };
  }
  return { works: verdict.works, reason: verdict.reason };
}

/**
 * The play-test: POST /playtest on the machine's pit service. If the service is not running it is
 * started once; a service that is down or will not start (a wrecked settings file, for one) is
 * the verdict "not working" with the reason `pit-down`.
 */
export const playtest: Playtest = async (driver, name) => {
  let url: string;
  try {
    url = driver.serviceUrl(name, 'pit');
  } catch {
    try {
      await driver.start(name);
      url = driver.serviceUrl(name, 'pit');
    } catch {
      return { works: false, reason: PIT_DOWN };
    }
  }
  return ask(url);
};

export function createPitHooks(options: PitHooksOptions = {}): PitHooks {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const dataDir = options.dataDir ?? benchDataDir(process.env, repoRoot);
  const log = options.log ?? (() => {});

  const makeGolden: MakeGolden = async (driver, name): Promise<Golden> => {
    const golden: Golden = { sprite: name, checkpoint: GOLDEN_CHECKPOINT };
    if (await driver.get(name)) {
      const saved = await driver.listCheckpoints(name);
      if (saved.some((checkpoint) => checkpoint.id === GOLDEN_CHECKPOINT)) {
        log(`using the clean machine ${name} that is already there`);
        return golden;
      }
      throw new Error(`${name} is there but has no checkpoint "${GOLDEN_CHECKPOINT}": remove the bench data folder and run again`);
    }
    const bundle = pitBundle(repoRoot);
    if (!existsSync(bundle)) throw new Error(`${bundle} is missing: run "pnpm --filter @sandpit/pit build" first`);

    log('packing the kit');
    const tarball = await packKit(dataDir, repoRoot);
    log(`making the clean machine ${name}`);
    await driver.create(name, { labels: ['pit', 'model'], template: 'pit' });
    await driver.writeFile(name, onMachine(driver, name, KIT_PATH), new Uint8Array(await readFile(tarball)));
    await driver.writeFile(name, onMachine(driver, name, PIT_PATH), new Uint8Array(await readFile(bundle)));

    const made = await driver.exec(name, GOLDEN_COMMAND, {
      timeoutMs: GOLDEN_TIMEOUT_MS,
      ...(options.goldenEnv ? { env: options.goldenEnv } : {}),
    });
    if (made.code !== 0) {
      const said = `${made.stderr}${made.stdout}`.trim().split('\n').slice(-6).join('\n').slice(0, 1200);
      throw new Error(`pit golden failed on ${name}${made.timedOut ? ' (out of time)' : ''}: ${said}`);
    }
    for (const line of made.stdout.trim().split('\n')) log(line);

    await driver.start(name);
    const verdict = await playtest(driver, name);
    if (!verdict.works) throw new Error(`the clean machine ${name} does not pass the play-test (${verdict.reason})`);
    await driver.checkpoint(name, GOLDEN_CHECKPOINT, 'the clean pit every run is forked from');
    // One machine at a time: every run starts its own fork, so the clean machine can rest.
    await driver.stop(name);
    return golden;
  };

  return { makeGolden, playtest };
}

/** The clean machine, made with the defaults. */
export const makeGolden: MakeGolden = (driver, name) => createPitHooks().makeGolden(driver, name);

/**
 * Resolves once the rate limiter can start `need` more operations without making one wait.
 * The bench waits here, outside its clocks, so its own queue is never measured.
 */
export async function waitForRoom(limiter: OpsLimiter, need = 1, pollMs = 200): Promise<void> {
  for (;;) {
    const stats = limiter.stats();
    if (stats.queued === 0 && stats.inWindow + need <= stats.max) return;
    await new Promise<void>((done) => setTimeout(done, pollMs));
  }
}
