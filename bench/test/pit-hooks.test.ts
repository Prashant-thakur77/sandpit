// The pit hooks against a real golden pit on the local driver: the packed kit installed as the
// global tool and into the game, the pit service answering the play-test, and one scripted wreck
// of each of three kinds run through the whole procedure.

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOpsLimiter } from '@sandpit/core';
import { createLocalDriver } from '@sandpit/drivers';
import type { LocalDriver } from '@sandpit/drivers';
import { REINSTALL_COMMANDS } from '../src/arms.js';
import { REPO_ROOT } from '../src/evidence.js';
import { GOLDEN_CHECKPOINT, KIT_PATH, PIT_DOWN, benchDataDir, createPitHooks, pitBundle, pitServiceCommand, waitForRoom } from '../src/pit-hooks.js';
import type { PitHooks } from '../src/pit-hooks.js';
import { loadScriptedWrecks, runOne } from '../src/run-wrecks.js';
import type { RunOptions } from '../src/run-wrecks.js';
import type { Golden, Wreck } from '../src/types.js';

const NAME = 'pit-golden';
const wreck = (id: string): Wreck => {
  const found = loadScriptedWrecks().find((entry) => entry.id === id);
  if (!found) throw new Error(`no scripted wreck ${id}`);
  return found;
};

// The bundle is a build product. Without it there is no pit to test against.
const built = existsSync(pitBundle());

let dataDir: string;
let driver: LocalDriver;
let hooks: PitHooks;
let golden: Golden;
let options: RunOptions;
// Enough time for a recovery that works; a recovery that never comes is given up on after this.
const LIMIT_MS = 12_000;

describe.runIf(built)('pit hooks on a real golden pit', () => {
  beforeAll(async () => {
    // Under the repository's ignored folder, not the small temp volume.
    await mkdir(join(REPO_ROOT, '.sandpit'), { recursive: true });
    dataDir = await mkdtemp(join(REPO_ROOT, '.sandpit', 'bench-test-'));
    driver = createLocalDriver({ dataDir, limiter: createOpsLimiter({ max: 100000, windowMs: 1 }), serviceCommand: pitServiceCommand() });
    // The machine's own npm cache is empty; this machine's cache keeps the set-up offline.
    hooks = createPitHooks({ dataDir, goldenEnv: { npm_config_cache: join(homedir(), '.npm') } });
    golden = await hooks.makeGolden(driver, NAME);
    options = { driver, golden, playtest: hooks.playtest, origin: 'scripted', limitMs: LIMIT_MS, pollMs: 1000 };
  }, 300_000);

  afterAll(async () => {
    await driver?.close();
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
  });

  it('makes the clean machine with the kit tarball inside it and the checkpoint "golden"', async () => {
    expect(golden).toEqual({ sprite: NAME, checkpoint: GOLDEN_CHECKPOINT });
    expect((await driver.listCheckpoints(NAME)).map((c) => c.id)).toEqual([GOLDEN_CHECKPOINT]);
    const root = driver.rootOf(NAME);
    expect(existsSync(join(root, KIT_PATH))).toBe(true);
    expect(existsSync(join(dataDir, 'sprites', NAME, 'checkpoints', GOLDEN_CHECKPOINT, KIT_PATH))).toBe(true);
    expect(existsSync(join(root, 'global', 'bin', 'sandpit'))).toBe(true);
    // The game names the tarball by a path inside the machine, so a fork can reinstall from its own copy.
    const pkg = JSON.parse(await readFile(join(root, 'home', 'game', 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['@sandpit/kit']).toBe('file:../../opt/sandpit/kit.tgz');
    expect(REINSTALL_COMMANDS[1]).toContain('"$SANDPIT_ROOT/opt/sandpit/kit.tgz"');
    // The clean machine rests once it is saved.
    expect((await driver.get(NAME))?.status).toBe('stopped');
  });

  it('uses the clean machine that is already there', async () => {
    expect(await hooks.makeGolden(driver, NAME)).toEqual(golden);
    expect((await driver.listCheckpoints(NAME)).map((c) => c.id)).toEqual([GOLDEN_CHECKPOINT]);
  });

  it('a tracked-file wreck: git brings the game back', async () => {
    const line = await runOne(options, wreck('game-file-broken'), 'git', 1);
    expect(line).toMatchObject({ broke: true, recovered: true, verdict_reason: 'ok' });
    expect(line.error).toBeUndefined();
  }, 90_000);

  it('a node_modules wreck: git does not bring the game back, the slider does', async () => {
    const git = await runOne(options, wreck('packages-gone'), 'git', 1);
    expect(git).toMatchObject({ broke: true, recovered: false });
    expect(git.error).toBeUndefined();
    expect(git.verdict_reason).not.toBe('ok');
    const slider = await runOne(options, wreck('packages-gone'), 'slider', 1);
    expect(slider).toMatchObject({ broke: true, recovered: true, verdict_reason: 'ok' });
    expect(slider.error).toBeUndefined();
  }, 120_000);

  it('a global-tool wreck: git does not bring the game back, the slider does', async () => {
    const git = await runOne(options, wreck('tool-gone'), 'git', 1);
    expect(git).toMatchObject({ broke: true, recovered: false });
    expect(git.error).toBeUndefined();
    const slider = await runOne(options, wreck('tool-gone'), 'slider', 1);
    expect(slider).toMatchObject({ broke: true, recovered: true, verdict_reason: 'ok' });
  }, 120_000);

  it('a wrecked settings file: the restarted pit will not start and the play-test says pit-down', async () => {
    const line = await runOne(options, wreck('settings-garbage'), 'git', 1);
    expect(line).toMatchObject({ broke: true, recovered: false, verdict_reason: PIT_DOWN });
    expect(line.error).toBeUndefined();
  }, 90_000);

  it('a locked game folder: the slider brings the game back and the machine is cleaned up', async () => {
    const line = await runOne(options, wreck('game-folder-locked'), 'slider', 1);
    expect(line).toMatchObject({ broke: true, recovered: true });
    expect(line.error).toBeUndefined();
    expect(line.cleanup_error).toBeUndefined();
  }, 90_000);

  it('leaves no fork behind', async () => {
    expect((await driver.list('wreck-')).map((sprite) => sprite.name)).toEqual([]);
  });

  // Needs the package registry: the machine's own npm cache is empty in this test set-up.
  it.runIf(process.env.SANDPIT_BENCH_NET === '1')('git plus reinstall brings back the packages and the global tool', async () => {
    const slow = { ...options, limitMs: 60_000, pollMs: 2000 };
    expect(await runOne(slow, wreck('packages-gone'), 'git+reinstall', 1)).toMatchObject({ broke: true, recovered: true });
    expect(await runOne(slow, wreck('tool-gone'), 'git+reinstall', 1)).toMatchObject({ broke: true, recovered: true });
  }, 240_000);
});

describe('the play-test without a pit', () => {
  it('says pit-down for a machine that has no service', async () => {
    await mkdir(join(REPO_ROOT, '.sandpit'), { recursive: true });
    const dir = await mkdtemp(join(REPO_ROOT, '.sandpit', 'bench-test-'));
    const plain = createLocalDriver({ dataDir: dir, limiter: createOpsLimiter() });
    try {
      await plain.create('wreck-1', { labels: [], template: 'pit' });
      expect(await createPitHooks({ dataDir: dir }).playtest(plain, 'wreck-1')).toEqual({ works: false, reason: PIT_DOWN });
    } finally {
      await plain.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('bench set-up helpers', () => {
  it('keeps its machines under the ignored .sandpit folder unless told otherwise', () => {
    expect(benchDataDir({})).toBe(join(REPO_ROOT, '.sandpit', 'bench'));
    expect(benchDataDir({ SANDPIT_DATA: '/somewhere/else' })).toBe('/somewhere/else');
    expect(benchDataDir({ SANDPIT_DATA: 'data' })).toBe(join(REPO_ROOT, 'data'));
  });

  it('waits until the rate limiter has room', async () => {
    const limiter = createOpsLimiter({ max: 2, windowMs: 300 });
    await limiter.run('checkpoint', async () => undefined);
    await limiter.run('restore', async () => undefined);
    const t0 = Date.now();
    await waitForRoom(limiter, 1, 20);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(200);
    expect(limiter.stats().inWindow).toBeLessThan(2);
  });
});
