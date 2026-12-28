// Prints the tables of tables.ts for whatever evidence files exist, each headed by where it ran.
// Nothing here computes a number of its own: every count and time comes from tables.ts.

import { readdir } from 'node:fs/promises';
import { CONTROLS_FILE, EVIDENCE_DIR, readEvidence } from './evidence.js';
import {
  CONTROL_COLUMNS,
  NOT_BROKEN_COLUMNS,
  TIMING_COLUMNS,
  WRECK_COLUMNS,
  armRunCounts,
  controlRows,
  groupByWhere,
  notBrokenRows,
  outsideWreckRows,
  scriptedWreckRows,
  timingCells,
  timingRows,
  wreckCells,
} from './tables.js';
import type { ControlLine, TimingLine, WreckLine } from './types.js';

export interface ReportInput {
  wrecks: readonly WreckLine[];
  timings: readonly TimingLine[];
  controls: readonly ControlLine[];
}

export const NOT_RUN = 'Not run yet.';
export const STAND_IN_NOTE =
  'Folders on a laptop stood in for machines here. These are not Sprite results: they show where git stops, not how fast or reliable a Sprite restore is.';

const ARM_WORDS: Record<string, string> = { slider: 'Slider', git: 'Git only', 'git+reinstall': 'Git plus reinstall' };

/** A plain text table: columns padded to the widest cell, one row per line. */
export function textTable(columns: readonly string[], rows: readonly (readonly string[])[]): string {
  const all = [columns, ...rows];
  const widths = columns.map((_, i) => Math.max(...all.map((row) => (row[i] ?? '').length)));
  const draw = (row: readonly string[]) => row.map((cell, i) => (cell ?? '').padEnd(widths[i]!)).join('  ').trimEnd();
  return [draw(columns), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(draw)].join('\n');
}

function wreckSection(lines: readonly WreckLine[]): string[] {
  const out: string[] = [];
  const scripted = lines.filter((line) => line.origin === 'scripted');
  const outside = lines.filter((line) => line.origin !== 'scripted');
  for (const [title, part, rows] of [
    ['Wrecks we wrote (scripted)', scripted, scriptedWreckRows(scripted)],
    ['Wrecks we did not write (crew and guest)', outside, outsideWreckRows(outside)],
  ] as const) {
    if (part.length === 0) continue;
    out.push(`${title}: ${part.length} runs`);
    out.push('Runs, recovered of broke:');
    for (const count of armRunCounts(part)) {
      out.push(
        `  ${ARM_WORDS[count.arm] ?? count.arm}: ${count.recovered} of ${count.of} (${count.runs} runs; ${count.notBroken} did not break the game; ${count.errored} stopped with an error)`,
      );
    }
    out.push('Wrecks undone, by kind (a wreck counts when every one of the arm\'s runs recovered):');
    out.push(textTable(WRECK_COLUMNS, wreckCells(rows)));
    const left = notBrokenRows(part);
    out.push(`Wrecks left out of the rates because they did not break the game every time: ${left.count}`);
    if (left.count > 0) out.push(textTable(NOT_BROKEN_COLUMNS, left.rows));
    out.push('');
  }
  return out;
}

/** The whole report as text. Places are never added together; each gets its own heading. */
export function renderReport(input: ReportInput): string {
  const wrecks = groupByWhere(input.wrecks);
  const timings = groupByWhere(input.timings);
  const controls = groupByWhere(input.controls);
  const places = [...new Set([...controls.keys(), ...wrecks.keys(), ...timings.keys()])];
  if (places.length === 0) return `${NOT_RUN}\n`;

  const out: string[] = [];
  for (const place of places) {
    out.push(`== Where it ran: ${place} ==`);
    if (place === 'laptop stand-in') out.push(STAND_IN_NOTE);
    out.push('');

    const checks = controls.get(place) ?? [];
    if (checks.length === 0) out.push(`Controls: ${NOT_RUN}`, '');
    else {
      const { allPass, rows } = controlRows(checks);
      const passed = rows.filter((row) => row[3] === 'pass').length;
      out.push(`Controls: ${passed} of ${rows.length} pass${allPass ? '' : ' (A CONTROL FAILED: the tables below can not be trusted)'}`);
      out.push(textTable(CONTROL_COLUMNS, rows), '');
    }

    const runs = wrecks.get(place) ?? [];
    if (runs.length === 0) out.push(`Wrecks: ${NOT_RUN}`, '');
    else out.push(...wreckSection(runs));

    const timed = timings.get(place) ?? [];
    if (timed.length === 0) out.push(`Timings: ${NOT_RUN}`, '');
    else out.push('Timings:', textTable(TIMING_COLUMNS, timingCells(timingRows(timed))), '');
  }
  return out.join('\n');
}

/** Reads every current evidence file. Files set aside as void (`*.void-<n>.jsonl`) are not read. */
export async function readReportInput(dir: string = EVIDENCE_DIR): Promise<ReportInput> {
  let files: string[];
  try {
    files = (await readdir(dir)).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    files = [];
  }
  const current = files.filter((file) => file.endsWith('.jsonl') && !/\.void-\d+\.jsonl$/.test(file));
  const input = { wrecks: [] as WreckLine[], timings: [] as TimingLine[], controls: [] as ControlLine[] };
  for (const file of current) {
    if (file.startsWith('wrecks-')) input.wrecks.push(...(await readEvidence<WreckLine>(file, dir)));
    else if (file.startsWith('timings-')) input.timings.push(...(await readEvidence<TimingLine>(file, dir)));
    else if (file === CONTROLS_FILE) input.controls.push(...(await readEvidence<ControlLine>(file, dir)));
  }
  return input;
}

export async function report(dir: string = EVIDENCE_DIR): Promise<string> {
  return renderReport(await readReportInput(dir));
}
