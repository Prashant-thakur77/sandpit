// The harness mechanics end to end, on the real local driver with a tiny stand-in "game":
// a folder with a tracked file `ok`, an ignored folder like node_modules, a real git history
// and a global tool file. The stand-in play-test passes when all three are in place.

import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOpsLimiter } from '@sandpit/core';
import { createLocalDriver } from '@sandpit/drivers';
import type { LocalDriver } from '@sandpit/drivers';
import { recover } from '../src/arms.js';
import { noopWreckControl, restoreToCurrentControl, runControls } from '../src/controls.js';
import { CONTROLS_FILE, createEvidenceWriter, readEvidence, wrecksFile } from '../src/evidence.js';
import type { EvidenceWriter } from '../src/evidence.js';
import { loadScriptedWrecks, runOne, runWrecks } from '../src/run-wrecks.js';
import type { RunOptions } from '../src/run-wrecks.js';
import { armRunCounts, scriptedWreckRows, timingRows, wreckCells } from '../src/tables.js';
import { runTimings } from '../src/timings.js';
import type { ControlLine, Golden, Playtest, TimingLine, Wreck, WreckLine } from '../src/types.js';

const GOLDEN: Golden = { sprite: 'pit-golden', checkpoint: 'golden' };

const SETUP = [
  'mkdir -p "$HOME/game/node_modules/dep" "$SANDPIT_ROOT/global/bin" "$HOME/.config/sandpit"',
  'cd "$HOME/game" && printf "ok\\n" > ok && printf "dep\\n" > node_modules/dep/index.js && printf "node_modules\\n" > .gitignore',
  'printf "#!/bin/sh\\necho tool\\n" > "$SANDPIT_ROOT/global/bin/sandpit" && chmod +x "$SANDPIT_ROOT/global/bin/sandpit"',
  'printf "{}\\n" > "$HOME/.config/sandpit/pit.json"',
  'cd "$HOME/game" && git init -q && git add -A && git -c user.name=bench -c user.email=bench@localhost commit -q -m start',
];

// The stand-in play-test: the tracked file, the ignored folder and the global tool must all be there.
const fakePlaytest: Playtest = async (driver, name) => {
  const result = await driver.exec(
    name,
    'test -f "$HOME/game/ok" || { echo no-game; exit 1; }; ' +
      'test -f "$HOME/game/node_modules/dep/index.js" || { echo no-packages; exit 1; }; ' +
      '"$SANDPIT_ROOT/global/bin/sandpit" >/dev/null 2>&1 || { echo no-tool; exit 1; }; echo ok',
  );
  return { works: result.code === 0, reason: result.stdout.trim() || 'no-answer' };
};

const IGNORED_GONE: Wreck = { id: 'ignored-gone', kind: 'packages', name: 'Delete the ignored folder', commands: ['rm -rf "$HOME/game/node_modules"'] };
const TRACKED_GONE: Wreck = { id: 'tracked-gone', kind: 'tracked files', name: 'Delete a tracked file', commands: ['rm -f "$HOME/game/ok"'] };
const NOOP: Wreck = { id: 'no-op', kind: 'control', name: 'Do nothing', commands: ['true'] };
// What a reinstall script would do for the stand-in game.
const FAKE_REINSTALL = ['mkdir -p "$HOME/game/node_modules/dep" && printf "dep\\n" > "$HOME/game/node_modules/dep/index.js"'];

let dataDir: string;
let evidenceDir: string;
let driver: LocalDriver;
let writer: EvidenceWriter;
let options: RunOptions;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'sandpit-bench-data-'));
  evidenceDir = await mkdtemp(join(tmpdir(), 'sandpit-bench-evidence-'));
  driver = createLocalDriver({ dataDir, limiter: createOpsLimiter({ max: 100000, windowMs: 1 }) });
  await driver.create(GOLDEN.sprite, { labels: ['pit'], template: 'pit' });
  for (const command of SETUP) {
    const result = await driver.exec(GOLDEN.sprite, command);
    expect(result.code, `${command}\n${result.stderr}`).toBe(0);
  }
  expect((await fakePlaytest(driver, GOLDEN.sprite)).works).toBe(true);
  await driver.checkpoint(GOLDEN.sprite, GOLDEN.checkpoint);
  writer = await createEvidenceWriter({ where: 'laptop stand-in', driver: driver.kind, dir: evidenceDir, gitSha: 'abc1234' });
  // Short limits so a recovery that never comes is given up on quickly.
  options = { driver, golden: GOLDEN, playtest: fakePlaytest, origin: 'scripted', limitMs: 600, pollMs: 100, buildCommand: null, reinstallCommands: FAKE_REINSTALL };
});

afterAll(async () => {
  await driver.close();
  await rm(dataDir, { recursive: true, force: true });
  await rm(evidenceDir, { recursive: true, force: true });
});

describe('run-wrecks on the local driver', () => {
  let lines: WreckLine[];

  beforeAll(async () => {
    lines = await runWrecks({ ...options, wrecks: [IGNORED_GONE, TRACKED_GONE, NOOP], writer, runs: 1 });
  });

  const find = (id: string, arm: string) => lines.find((l) => l.wreck_id === id && l.arm === arm)!;

  it('writes one line per wreck, arm and run', () => {
    expect(lines).toHaveLength(9);
    expect(lines.every((l) => l.error === undefined)).toBe(true);
  });

  it('deleting an ignored folder: git fails, the slider passes, git plus reinstall passes', () => {
    expect(find('ignored-gone', 'slider')).toMatchObject({ broke: true, recovered: true, verdict_reason: 'ok' });
    expect(find('ignored-gone', 'git')).toMatchObject({ broke: true, recovered: false, verdict_reason: 'no-packages' });
    expect(find('ignored-gone', 'git+reinstall')).toMatchObject({ broke: true, recovered: true });
    expect(find('ignored-gone', 'git').seconds).toBeGreaterThanOrEqual(0.6);
    expect(find('ignored-gone', 'slider').seconds).toBeLessThan(60);
  });

  it('deleting a tracked file: both the slider and git pass', () => {
    expect(find('tracked-gone', 'slider')).toMatchObject({ broke: true, recovered: true });
    expect(find('tracked-gone', 'git')).toMatchObject({ broke: true, recovered: true });
  });

  it('the wreck that does nothing is recorded as not broken, with no recovery', () => {
    for (const arm of ['slider', 'git', 'git+reinstall']) {
      expect(find('no-op', arm)).toMatchObject({ broke: false, recovered: null, seconds: null, verdict_reason: 'ok' });
    }
  });

  it('evidence lines have every required field and are in the file for where it ran', async () => {
    const file = join(evidenceDir, 'wrecks-laptop-stand-in.jsonl');
    expect(wrecksFile('laptop stand-in')).toBe('wrecks-laptop-stand-in.jsonl');
    const text = await readFile(file, 'utf8');
    expect(text.trim().split('\n')).toHaveLength(9);
    const read = await readEvidence<WreckLine>(wrecksFile('laptop stand-in'), evidenceDir);
    expect(read).toEqual(lines);
    for (const line of read) {
      for (const key of ['ran_at', 'where', 'driver', 'git_sha', 'wreck_id', 'origin', 'kind', 'arm', 'run', 'broke', 'recovered', 'seconds', 'verdict_reason']) {
        expect(line, key).toHaveProperty(key);
      }
      expect(line.where).toBe('laptop stand-in');
      expect(line.driver).toBe('local');
      expect(line.git_sha).toBe('abc1234');
      expect(line.origin).toBe('scripted');
      expect(Number.isNaN(Date.parse(line.ran_at))).toBe(false);
    }
  });

  it('feeds the tables', () => {
    expect(wreckCells(scriptedWreckRows(lines))).toEqual([
      ['packages', '1', '1 of 1', '0 of 1', '1 of 1'],
      ['tracked files', '1', '1 of 1', '1 of 1', '1 of 1'],
      ['All kinds', '2', '2 of 2', '1 of 2', '2 of 2'],
    ]);
    expect(armRunCounts(lines).map((c) => [c.arm, c.recovered, c.of, c.notBroken])).toEqual([
      ['slider', 2, 2, 1],
      ['git', 1, 2, 1],
      ['git+reinstall', 2, 2, 1],
    ]);
  });

  it('destroys every fork and leaves the clean machine alone', async () => {
    expect(await driver.list('wreck-')).toEqual([]);
    expect((await fakePlaytest(driver, GOLDEN.sprite)).works).toBe(true);
    expect(existsSync(join(driver.rootOf(GOLDEN.sprite), 'home', 'game', 'node_modules', 'dep', 'index.js'))).toBe(true);
  });
});

describe('runs that go wrong are recorded, not dropped', () => {
  it('a missing clean checkpoint is a line with an error', async () => {
    const line = await runOne({ ...options, golden: { sprite: GOLDEN.sprite, checkpoint: 'nope' } }, TRACKED_GONE, 'slider', 1);
    expect(line.error).toContain('nope');
    expect(line).toMatchObject({ broke: null, recovered: false, seconds: null });
  });

  it('a play-test that fails before the wreck makes the run void, with an error', async () => {
    const never: Playtest = async () => ({ works: false, reason: 'no-game' });
    const line = await runOne({ ...options, playtest: never }, TRACKED_GONE, 'git', 2);
    expect(line.error).toContain('void');
    expect(line).toMatchObject({ broke: null, recovered: false, verdict_reason: 'no-game' });
    expect(await driver.list('wreck-')).toEqual([]);
  });

  it('a play-test that throws counts as a failed play-test', async () => {
    const throwing: Playtest = async () => {
      throw new Error('the play-test fell over');
    };
    const line = await runOne({ ...options, playtest: throwing }, NOOP, 'slider', 1);
    expect(line.error).toContain('no-answer');
  });

  it('wrecks written by a model are refused on the laptop stand-in', async () => {
    const line = await runOne({ ...options, origin: 'crew' }, TRACKED_GONE, 'slider', 1);
    expect(line.error).toContain('never run on the laptop stand-in');
    expect(line.broke).toBeNull();
  });

  it('the git arms restart the pit service after their commands, the slider does not', async () => {
    const calls: string[] = [];
    const watched = Object.create(driver) as LocalDriver;
    watched.stop = async (name) => {
      calls.push('stop');
      return driver.stop(name);
    };
    watched.start = async (name) => {
      calls.push('start');
      return driver.start(name);
    };
    // The fork is started once before the wreck; anything after that is the restart.
    await runOne({ ...options, driver: watched }, TRACKED_GONE, 'git', 1);
    expect(calls).toEqual(['start', 'stop', 'start']);
    calls.length = 0;
    await runOne({ ...options, driver: watched }, TRACKED_GONE, 'slider', 1);
    expect(calls).toEqual(['start']);
    calls.length = 0;
    await runOne({ ...options, driver: watched, restartService: false }, IGNORED_GONE, 'git+reinstall', 1);
    expect(calls).toEqual(['start']);
  });

  it('waits for the caller before the recovery clock starts, and only when there is a recovery', async () => {
    let waits = 0;
    const waiting = { ...options, beforeRecovery: async () => { waits++; } };
    await runOne(waiting, NOOP, 'slider', 1);
    expect(waits).toBe(0);
    await runOne(waiting, TRACKED_GONE, 'slider', 1);
    expect(waits).toBe(1);
  });
});

describe('the scripted list on the local driver', () => {
  const scripted = loadScriptedWrecks();
  const byId = (id: string) => scripted.find((w) => w.id === id)!;

  it('"everything" breaks the stand-in game, stays inside the machine and the slider brings it back', async () => {
    const line = await runOne({ ...options, wreckEnv: { SANDPIT_JUNK_MB: '1' } }, byId('everything'), 'slider', 1);
    expect(line.error).toBeUndefined();
    expect(line).toMatchObject({ broke: true, recovered: true });
    const git = await runOne({ ...options, wreckEnv: { SANDPIT_JUNK_MB: '1' } }, byId('everything'), 'git', 1);
    expect(git).toMatchObject({ broke: true, recovered: false });
  });

  it('the junk file has the capped size', async () => {
    await driver.fork(GOLDEN.sprite, GOLDEN.checkpoint, 'wreck-900');
    try {
      const result = await driver.exec('wreck-900', byId('disk-junk').commands[0]!, { env: { SANDPIT_JUNK_MB: '2' } });
      expect(result.code).toBe(0);
      expect((await stat(join(driver.rootOf('wreck-900'), 'home', 'junk.bin'))).size).toBe(2 * 1048576);
    } finally {
      await driver.destroy('wreck-900');
    }
  });

  it('a locked game folder is measured and its machine is still cleaned up', async () => {
    const line = await runOne(options, byId('game-folder-locked'), 'git', 1);
    expect(line).toMatchObject({ broke: true, recovered: false });
    expect(line.cleanup_error).toBeUndefined();
    expect(await driver.list('wreck-')).toEqual([]);
  });
});

describe('arms', () => {
  it('stops polling at the time limit and reports the last play-test', async () => {
    let calls = 0;
    const failing: Playtest = async () => {
      calls++;
      return { works: false, reason: 'no-game' };
    };
    await driver.fork(GOLDEN.sprite, GOLDEN.checkpoint, 'wreck-901');
    try {
      const outcome = await recover('git', { driver, name: 'wreck-901', checkpoint: 'none', commit: null, playtest: failing, limitMs: 300, pollMs: 100, buildCommand: null });
      expect(outcome.recovered).toBe(false);
      expect(outcome.verdict_reason).toBe('no-game');
      expect(outcome.seconds).toBeGreaterThanOrEqual(0.3);
      expect(calls).toBeGreaterThanOrEqual(2);
    } finally {
      await driver.destroy('wreck-901');
    }
  });
});

describe('controls', () => {
  it('the wreck that does nothing is never flagged as broken', async () => {
    const control = await noopWreckControl(options, 3);
    expect(control).toEqual({
      control: 'noop-wreck',
      expected: '0 of 3 runs flagged broken, 0 stopped with an error',
      got: '0 of 3 runs flagged broken, 0 stopped with an error',
      pass: true,
    });
  });

  it('restoring to the current checkpoint leaves every file hash unchanged', async () => {
    const control = await restoreToCurrentControl({ driver, golden: GOLDEN });
    expect(control.pass).toBe(true);
    expect(control.got).toMatch(/^0 files differ of \d+$/);
    expect(Number(control.got.split(' ').at(-1))).toBeGreaterThanOrEqual(5);
  });

  it('a file changed after the restore makes the control fail', async () => {
    const control = await restoreToCurrentControl({
      driver,
      golden: GOLDEN,
      afterRestore: async (d, name) => {
        await d.exec(name, 'printf "changed\\n" > "$HOME/game/ok" && printf "new\\n" > "$HOME/extra.txt"');
      },
    });
    expect(control.pass).toBe(false);
    expect(control.got).toMatch(/^2 files differ of \d+$/);
  });

  it('writes one stamped line per control', async () => {
    const result = await runControls({ ...options, writer, noopRuns: 2 });
    expect(result.allPass).toBe(true);
    const read = await readEvidence<ControlLine>(CONTROLS_FILE, evidenceDir);
    expect(read.map((l) => l.control)).toEqual(['noop-wreck', 'restore-to-current']);
    for (const line of read) {
      expect(line).toMatchObject({ pass: true, where: 'laptop stand-in', driver: 'local', git_sha: 'abc1234' });
    }
    expect(await driver.list('wreck-')).toEqual([]);
  });
});

describe('timings', () => {
  it('writes a line for every checkpoint, restore and restore-to-playing', async () => {
    const lines: TimingLine[] = await runTimings({ driver, golden: GOLDEN, playtest: fakePlaytest, writer, n: 3, playingPollMs: 20 });
    expect(lines.map((l) => l.op)).toEqual([
      'fork',
      'checkpoint', 'restore', 'restore-to-playing',
      'checkpoint', 'restore', 'restore-to-playing',
      'checkpoint', 'restore', 'restore-to-playing',
    ]);
    expect(lines.every((l) => typeof l.ms === 'number' && l.ms >= 0 && l.error === undefined)).toBe(true);
    const rows = timingRows(lines);
    expect(rows.map((r) => [r.op, r.runs, r.failed])).toEqual([
      ['fork', 1, 0],
      ['checkpoint', 3, 0],
      ['restore', 3, 0],
      ['restore-to-playing', 3, 0],
    ]);
    // The restore-to-playing time includes the restore.
    for (let i = 2; i < lines.length; i += 3) expect(lines[i + 1]!.ms!).toBeGreaterThanOrEqual(lines[i]!.ms!);
    expect(await driver.list('wreck-')).toEqual([]);
  });

  it('a game that never plays again is a failed attempt, not a dropped one', async () => {
    const never: Playtest = async () => ({ works: false, reason: 'no-game' });
    const lines = await runTimings({ driver, golden: GOLDEN, playtest: never, writer, n: 1, playingLimitMs: 100, playingPollMs: 20 });
    const last = lines.at(-1)!;
    expect(last).toMatchObject({ op: 'restore-to-playing', ms: null });
    expect(last.error).toContain('no-game');
    expect(timingRows(lines).find((r) => r.op === 'restore-to-playing')).toMatchObject({ runs: 1, failed: 1, medianMs: null });
  });
});
