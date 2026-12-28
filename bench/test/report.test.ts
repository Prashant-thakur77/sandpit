// The report on hand-made lines: every table is headed by where it ran, places are never added
// together, and files set aside as void are not read.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOT_RUN, STAND_IN_NOTE, readReportInput, renderReport, report, textTable } from '../src/report.js';
import type { Arm, ControlLine, Stamp, TimingLine, Where, WreckLine } from '../src/types.js';

const stamp = (where: Where): Stamp => ({ ran_at: '2026-12-28T10:00:00.000Z', where, driver: where === 'laptop stand-in' ? 'local' : 'sprites', git_sha: 'abc1234' });

function run(where: Where, wreck_id: string, kind: string, arm: Arm, n: number, broke: boolean | null, recovered: boolean | null, error?: string): WreckLine {
  const line: WreckLine = { wreck_id, origin: 'scripted', kind, arm, run: n, broke, recovered, seconds: recovered === null ? null : 1.5, verdict_reason: recovered ? 'ok' : 'not-built', ...stamp(where) };
  if (error) line.error = error;
  return line;
}

// Two wrecks that break the game, one that does not. Three runs under each arm.
function wreckLines(where: Where): WreckLine[] {
  const out: WreckLine[] = [];
  for (const n of [1, 2, 3]) {
    out.push(run(where, 'game-file-gone', 'tracked files', 'slider', n, true, true));
    out.push(run(where, 'game-file-gone', 'tracked files', 'git', n, true, true));
    out.push(run(where, 'game-file-gone', 'tracked files', 'git+reinstall', n, true, true));
    out.push(run(where, 'packages-gone', 'packages', 'slider', n, true, true));
    out.push(run(where, 'packages-gone', 'packages', 'git', n, true, false));
    out.push(run(where, 'packages-gone', 'packages', 'git+reinstall', n, true, n !== 3, n === 3 ? 'the machine stopped answering' : undefined));
    for (const arm of ['slider', 'git', 'git+reinstall'] as const) out.push(run(where, 'no-op', 'control', arm, n, false, null));
  }
  return out;
}

const timing = (where: Where, op: string, ms: number | null): TimingLine => ({ op, ms, ...(ms === null ? { error: 'failed' } : {}), ...stamp(where) });
const control = (where: Where, name: string, pass: boolean): ControlLine => ({ control: name, expected: '0 files differ', got: pass ? '0 files differ of 9' : '2 files differ of 9', pass, ...stamp(where) });

const standIn = {
  wrecks: wreckLines('laptop stand-in'),
  timings: [
    timing('laptop stand-in', 'fork', 50),
    ...[100, 200, 300, 400].map((ms) => timing('laptop stand-in', 'checkpoint', ms)),
    timing('laptop stand-in', 'restore', 1000),
    timing('laptop stand-in', 'restore', null),
  ],
  controls: [control('laptop stand-in', 'noop-wreck', true), control('laptop stand-in', 'restore-to-current', true)],
};

describe('renderReport', () => {
  const text = renderReport(standIn);

  it('heads the tables with where they ran and says what the stand-in is', () => {
    expect(text.split('\n')[0]).toBe('== Where it ran: laptop stand-in ==');
    expect(text).toContain(STAND_IN_NOTE);
  });

  it('counts the controls that pass', () => {
    expect(text).toContain('Controls: 2 of 2 pass');
  });

  it('gives recovered of broke per arm, with not-broken and errored runs beside it', () => {
    expect(text).toContain('Slider: 6 of 6 (9 runs; 3 did not break the game; 0 stopped with an error)');
    expect(text).toContain('Git only: 3 of 6 (9 runs; 3 did not break the game; 0 stopped with an error)');
    expect(text).toContain('Git plus reinstall: 5 of 6 (9 runs; 3 did not break the game; 1 stopped with an error)');
  });

  it('splits the wrecks by kind and keeps the wreck that broke nothing out of the rates', () => {
    const rows = text.split('\n').map((row) => row.split(/\s{2,}/));
    expect(rows).toContainEqual(['tracked files', '1', '1 of 1', '1 of 1', '1 of 1']);
    expect(rows).toContainEqual(['packages', '1', '1 of 1', '0 of 1', '0 of 1 (1 run stopped with an error)']);
    expect(rows).toContainEqual(['All kinds', '2', '2 of 2', '1 of 2', '1 of 2 (1 run stopped with an error)']);
    expect(text).toContain('Wrecks left out of the rates because they did not break the game every time: 1');
    expect(rows).toContainEqual(['no-op', 'us', '0 of 9', 'The game still played after the wreck.']);
  });

  it('gives the middle, the 95th percentile and the slowest time of each step, with failures counted', () => {
    const rows = text.split('\n').map((row) => row.split(/\s{2,}/));
    expect(rows).toContainEqual(['checkpoint', '4', '0.25', '0.40', '0.40', '0']);
    expect(rows).toContainEqual(['restore', '2', '1.00', '1.00', '1.00', '1']);
    expect(rows).toContainEqual(['fork', '1', '0.05', '0.05', '0.05', '0']);
  });

  it('says so when a control failed', () => {
    const failed = renderReport({ ...standIn, controls: [control('laptop stand-in', 'noop-wreck', true), control('laptop stand-in', 'restore-to-current', false)] });
    expect(failed).toContain('Controls: 1 of 2 pass (A CONTROL FAILED');
  });

  it('never adds two places together', () => {
    const both = renderReport({
      wrecks: [...standIn.wrecks, ...wreckLines('wreck fork')],
      timings: standIn.timings,
      controls: standIn.controls,
    });
    const [first, second] = both.split('== Where it ran: wreck fork ==');
    expect(first).toContain('== Where it ran: laptop stand-in ==');
    expect(first).toContain('Slider: 6 of 6 (9 runs;');
    expect(second).toContain('Slider: 6 of 6 (9 runs;');
    expect(second).not.toContain(STAND_IN_NOTE);
    expect(second).toContain(`Controls: ${NOT_RUN}`);
    expect(second).toContain(`Timings: ${NOT_RUN}`);
  });

  it('says "Not run yet." when there is nothing', () => {
    expect(renderReport({ wrecks: [], timings: [], controls: [] })).toBe(`${NOT_RUN}\n`);
  });

  it('has no emoji and no long dash', () => {
    expect(text).not.toMatch(/[\u2013\u2014\u{1F300}-\u{1FAFF}]/u);
  });
});

describe('textTable', () => {
  it('pads the columns to the widest cell', () => {
    expect(textTable(['A', 'Long name'], [['wide cell', 'b']])).toBe('A          Long name\n---------  ---------\nwide cell  b');
  });
});

describe('reading the evidence folder', () => {
  let dir: string;
  const jsonl = (lines: readonly object[]) => lines.map((line) => JSON.stringify(line)).join('\n') + '\n';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sandpit-report-'));
    await writeFile(join(dir, 'wrecks-laptop-stand-in.jsonl'), jsonl(standIn.wrecks));
    // A file set aside as void holds a run that must not be counted.
    await writeFile(join(dir, 'wrecks-laptop-stand-in.void-1.jsonl'), jsonl(wreckLines('laptop stand-in')));
    await writeFile(join(dir, 'timings-laptop-stand-in.jsonl'), jsonl(standIn.timings));
    await writeFile(join(dir, 'controls.jsonl'), jsonl(standIn.controls));
    await writeFile(join(dir, 'README.md'), 'not evidence lines\n');
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads the current files and leaves the void ones alone', async () => {
    const input = await readReportInput(dir);
    expect(input.wrecks).toHaveLength(standIn.wrecks.length);
    expect(input.timings).toHaveLength(standIn.timings.length);
    expect(input.controls).toHaveLength(2);
    expect(await report(dir)).toBe(renderReport(standIn));
  });

  it('a folder that is not there reads as not run', async () => {
    expect(await report(join(dir, 'missing'))).toBe(`${NOT_RUN}\n`);
  });
});
