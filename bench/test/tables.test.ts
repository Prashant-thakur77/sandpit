import { describe, expect, it } from 'vitest';
import { parseJsonLines } from '../src/evidence.js';
import {
  armRunCounts,
  controlRows,
  everyRunRows,
  groupByWhere,
  median,
  notBrokenRows,
  outsideWreckRows,
  percentile,
  scriptedWreckRows,
  summarizeWrecks,
  timingCells,
  timingRows,
  wreckCells,
  wreckRowsByOrigin,
} from '../src/tables.js';
import type { Arm, Origin, TimingRun, WreckRun } from '../src/types.js';

function run(
  wreck_id: string,
  arm: Arm,
  n: number,
  broke: boolean | null,
  recovered: boolean | null,
  extra: Partial<WreckRun> = {},
): WreckRun {
  return {
    wreck_id,
    origin: 'scripted' as Origin,
    kind: 'packages',
    arm,
    run: n,
    broke,
    recovered,
    seconds: recovered === null ? null : 1.5,
    verdict_reason: recovered ? 'ok' : 'no-game',
    ...extra,
  };
}

// One wreck, nine runs: every run broke the game; `good` says how many runs each arm recovered.
function nineRuns(id: string, good: Record<Arm, number>, extra: Partial<WreckRun> = {}): WreckRun[] {
  const out: WreckRun[] = [];
  for (const arm of ['slider', 'git', 'git+reinstall'] as Arm[]) {
    for (let n = 1; n <= 3; n++) out.push(run(id, arm, n, true, n <= good[arm], extra));
  }
  return out;
}

describe('wreck tables', () => {
  it('counts a wreck for an arm only when every run of that arm recovered', () => {
    const lines = nineRuns('packages-gone', { slider: 3, git: 0, 'git+reinstall': 2 });
    expect(wreckCells(scriptedWreckRows(lines))).toEqual([
      ['packages', '1', '1 of 1', '0 of 1', '0 of 1'],
      ['All kinds', '1', '1 of 1', '0 of 1', '0 of 1'],
    ]);
  });

  it('leaves out wrecks that did not break the game every time, and shows how many', () => {
    const sometimes: WreckRun[] = [];
    for (const arm of ['slider', 'git', 'git+reinstall'] as Arm[]) {
      sometimes.push(run('disk-junk', arm, 1, true, true, { kind: 'disk' }));
      sometimes.push(run('disk-junk', arm, 2, true, true, { kind: 'disk' }));
      sometimes.push(run('disk-junk', arm, 3, false, null, { kind: 'disk' }));
    }
    const never = (['slider', 'git', 'git+reinstall'] as Arm[]).map((arm) => run('no-op', arm, 1, false, null, { kind: 'control' }));
    const lines = [...nineRuns('packages-gone', { slider: 3, git: 0, 'git+reinstall': 3 }), ...sometimes, ...never];

    const cells = wreckCells(scriptedWreckRows(lines));
    expect(cells).toEqual([
      ['packages', '1', '1 of 1', '0 of 1', '1 of 1'],
      ['All kinds', '1', '1 of 1', '0 of 1', '1 of 1'],
    ]);

    const left = notBrokenRows(lines);
    expect(left.count).toBe(2);
    expect(left.rows).toEqual([
      ['disk-junk', 'us', '6 of 9', 'The game broke in some runs and not in others.'],
      ['no-op', 'us', '0 of 3', 'The game still played after the wreck.'],
    ]);
  });

  it('leaves not-broken runs out of the run rates', () => {
    const lines = [
      run('a', 'slider', 1, true, true),
      run('a', 'slider', 2, true, false),
      run('a', 'slider', 3, false, null),
      run('a', 'git', 1, true, false),
      run('a', 'git', 2, false, null),
    ];
    const [slider, git, reinstall] = armRunCounts(lines);
    expect(slider).toMatchObject({ arm: 'slider', runs: 3, broke: 2, notBroken: 1, of: 2, recovered: 1, errored: 0 });
    expect(git).toMatchObject({ arm: 'git', runs: 2, broke: 1, notBroken: 1, of: 1, recovered: 0 });
    expect(reinstall).toMatchObject({ arm: 'git+reinstall', runs: 0, of: 0, recovered: 0 });
  });

  it('counts a run that stopped with an error as not recovered, and shows it', () => {
    const lines = nineRuns('tool-broken', { slider: 3, git: 0, 'git+reinstall': 3 }, { kind: 'tools' });
    // The third slider run stopped before the game was checked.
    lines[2] = run('tool-broken', 'slider', 3, null, false, { kind: 'tools', error: 'the fork could not be made', verdict_reason: 'not-checked' });

    const rows = scriptedWreckRows(lines);
    expect(wreckCells(rows)[0]).toEqual(['tools', '1', '0 of 1 (1 run stopped with an error)', '0 of 1', '1 of 1']);
    expect(rows[0]!.arms.slider).toEqual({ recovered: 0, of: 1, errored: 1 });

    const [slider] = armRunCounts(lines);
    expect(slider).toMatchObject({ runs: 3, broke: 2, errored: 1, of: 3, recovered: 2 });

    const shown = everyRunRows(lines)[2]!;
    expect(shown[5]).toBe('not checked');
    expect(shown[6]).toBe('no (stopped with an error)');
    expect(shown[8]).toContain('the fork could not be made');
    expect(everyRunRows(lines)).toHaveLength(9);
  });

  it('keeps a wreck whose every run errored out of the rates and lists it', () => {
    const lines = [run('x', 'slider', 1, null, false, { error: 'boom' })];
    expect(wreckCells(scriptedWreckRows(lines))).toEqual([['All kinds', '0', '0 of 0', '0 of 0', '0 of 0']]);
    expect(notBrokenRows(lines).rows[0]).toEqual(['x', 'us', '0 of 0', 'Every run stopped with an error before the game was checked.']);
  });

  it('never adds scripted wrecks and outside wrecks together, and splits by kind', () => {
    const lines = [
      ...nineRuns('packages-gone', { slider: 3, git: 0, 'git+reinstall': 3 }),
      ...nineRuns('settings-gone', { slider: 3, git: 0, 'git+reinstall': 3 }, { kind: 'settings' }),
      ...nineRuns('crew-1', { slider: 3, git: 3, 'git+reinstall': 3 }, { origin: 'crew', kind: 'tracked files' }),
      // A visitor's wreck: the slider on their fork, git on the twin, and one visitor who left.
      run('everything', 'slider', 1, true, true, { origin: 'guest', kind: 'several' }),
      run('everything', 'git', 1, true, false, { origin: 'guest', kind: 'several' }),
      run('everything', 'slider', 2, true, null, { origin: 'guest', kind: 'several' }),
    ];
    expect(wreckCells(scriptedWreckRows(lines))).toEqual([
      ['packages', '1', '1 of 1', '0 of 1', '1 of 1'],
      ['settings', '1', '1 of 1', '0 of 1', '1 of 1'],
      ['All kinds', '2', '2 of 2', '0 of 2', '2 of 2'],
    ]);
    expect(wreckCells(outsideWreckRows(lines))).toEqual([
      ['tracked files', '1', '1 of 1', '1 of 1', '1 of 1'],
      ['several', '1', '1 of 1', '0 of 1', '0 of 0'],
      ['All kinds', '2', '2 of 2', '1 of 2', '1 of 1'],
    ]);
    const split = wreckRowsByOrigin(lines);
    expect(split.scripted.at(-1)!.wrecks).toBe(2);
    expect(split.crew.at(-1)!.wrecks).toBe(1);
    expect(split.guest.at(-1)!.wrecks).toBe(1);
    // The visitor who left is counted and is in no rate.
    expect(armRunCounts(lines.filter((l) => l.origin === 'guest'))[0]).toMatchObject({ runs: 2, notTried: 1, of: 1, recovered: 1 });
    expect(summarizeWrecks(lines)).toHaveLength(4);
  });

  it('groups lines by where they ran', () => {
    const groups = groupByWhere([{ where: 'laptop stand-in' }, { where: 'wreck fork' }, { where: 'laptop stand-in' }]);
    expect([...groups.keys()]).toEqual(['laptop stand-in', 'wreck fork']);
    expect(groups.get('laptop stand-in')).toHaveLength(2);
  });
});

describe('timings', () => {
  it('nearest-rank percentiles and the median on small worked examples', () => {
    expect(percentile([15, 20, 35, 40, 50], 95)).toBe(50);
    expect(percentile([15, 20, 35, 40, 50], 40)).toBe(20);
    expect(percentile([15, 20, 35, 40, 50], 50)).toBe(35);
    expect(percentile([3], 95)).toBe(3);
    expect(percentile([], 95)).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it('gives the middle, the 95th percentile and the slowest of 100 values', () => {
    const lines: TimingRun[] = [];
    for (let i = 100; i >= 1; i--) lines.push({ op: 'restore', ms: i * 1000 });
    expect(timingCells(timingRows(lines))).toEqual([['restore', '100', '50.50', '95.00', '100.00', '0']]);

    // A failed attempt is counted and changes no time.
    lines.push({ op: 'restore', ms: null, error: 'timed out' });
    expect(timingCells(timingRows(lines))).toEqual([['restore', '101', '50.50', '95.00', '100.00', '1']]);
  });

  it('keeps steps apart, in the order they first appear', () => {
    const rows = timingRows([
      { op: 'checkpoint', ms: 200 },
      { op: 'restore', ms: 900 },
      { op: 'checkpoint', ms: 400 },
      { op: 'fork', ms: null, error: 'refused' },
    ]);
    expect(rows.map((r) => r.op)).toEqual(['checkpoint', 'restore', 'fork']);
    expect(rows[0]).toMatchObject({ runs: 2, failed: 0, medianMs: 300, p95Ms: 400, worstMs: 400 });
    expect(timingCells(rows)[2]).toEqual(['fork', '1', 'none', 'none', 'none', '1']);
  });
});

describe('controls and parsing', () => {
  it('shows the newest line of each control and fails if any failed', () => {
    const table = controlRows([
      { control: 'noop-wreck', expected: '0', got: '1', pass: false },
      { control: 'noop-wreck', expected: '0', got: '0', pass: true },
      { control: 'restore-to-current', expected: '0 files differ', got: '2 files differ of 9', pass: false },
    ]);
    expect(table.rows).toEqual([
      ['noop-wreck', '0', '0', 'pass'],
      ['restore-to-current', '0 files differ', '2 files differ of 9', 'fail'],
    ]);
    expect(table.allPass).toBe(false);
    expect(controlRows([]).allPass).toBe(false);
  });

  it('stops at a malformed line with the file and line number', () => {
    expect(parseJsonLines('{"a":1}\n\n{"b":2}\n', 'x.jsonl')).toEqual([{ a: 1 }, { b: 2 }]);
    expect(() => parseJsonLines('{"a":1}\n{oops\n', 'x.jsonl')).toThrow('x.jsonl:2');
    expect(() => parseJsonLines('[1]\n', 'x.jsonl')).toThrow('x.jsonl:1');
  });
});
