// Pure functions that turn evidence lines into table rows.
// The proof page and the claims check import these, so a number has one way of being computed.
// Nothing here reads a file or a clock.

import { ARMS } from './types.js';
import type { Arm, ControlRun, Origin, TimingRun, WreckRun } from './types.js';

// ---------- numbers ----------

/** The p-th percentile by nearest rank (p from 0 to 100). Null for an empty list. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1]!;
}

/** The middle value; the mean of the two middle values for an even count. Null for an empty list. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Milliseconds as seconds with two decimals. */
export function seconds(ms: number | null): string {
  return ms === null ? 'none' : (ms / 1000).toFixed(2);
}

// ---------- grouping ----------

/** Lines grouped by where they ran. Rows from different places are never added together. */
export function groupByWhere<T extends { where: string }>(lines: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const line of lines) {
    const list = out.get(line.where);
    if (list) list.push(line);
    else out.set(line.where, [line]);
  }
  return out;
}

const hasError = (run: WreckRun) => typeof run.error === 'string' && run.error.length > 0;
// A run where the game broke and nobody tried to recover it (a visitor who left).
const noAttempt = (run: WreckRun) => run.broke === true && run.recovered === null && !hasError(run);

// ---------- wrecks, one row per run ----------

export const EVERY_RUN_COLUMNS = [
  'Wreck',
  'Written by',
  'Kind',
  'Way of recovering',
  'Run',
  'Broke the game',
  'Recovered',
  'Seconds',
  'Play-test said',
] as const;

const ORIGIN_WORDS: Record<Origin, string> = { scripted: 'us', crew: 'a second model', guest: 'a visitor' };
const ARM_WORDS: Record<Arm, string> = { slider: 'Slider', git: 'Git only', 'git+reinstall': 'Git plus reinstall' };

function yesNo(value: boolean | null, unknown: string): string {
  return value === null ? unknown : value ? 'yes' : 'no';
}

/** One row per run. Nothing is left out; a run that stopped with an error says so. */
export function everyRunRows(lines: readonly WreckRun[]): string[][] {
  return lines.map((run) => [
    run.wreck_id,
    ORIGIN_WORDS[run.origin] ?? run.origin,
    run.kind,
    ARM_WORDS[run.arm] ?? run.arm,
    String(run.run),
    yesNo(run.broke, 'not checked'),
    hasError(run) ? 'no (stopped with an error)' : run.broke === false ? 'not needed' : yesNo(run.recovered, 'not tried'),
    run.seconds === null ? '' : run.seconds.toFixed(2),
    hasError(run) ? `${run.verdict_reason}: ${run.error}` : run.verdict_reason,
  ]);
}

// ---------- wrecks, counted run by run ----------

export interface ArmRunCount {
  arm: Arm;
  /** Every line for this arm. */
  runs: number;
  /** Runs where the play-test failed after the wreck. */
  broke: number;
  /** Runs where the wreck did not break the game. These are in no rate. */
  notBroken: number;
  /** Runs that stopped with an error. They count as not recovered. */
  errored: number;
  /** Broken runs where nobody tried to recover. These are in no rate. */
  notTried: number;
  /** Runs that count toward the rate: broken or errored, with a recovery owed. */
  of: number;
  recovered: number;
}

/** Per arm: recovered runs out of the runs that broke the game. Not-broken runs are left out and counted. */
export function armRunCounts(lines: readonly WreckRun[]): ArmRunCount[] {
  return ARMS.map((arm) => {
    const mine = lines.filter((run) => run.arm === arm);
    const count: ArmRunCount = { arm, runs: mine.length, broke: 0, notBroken: 0, errored: 0, notTried: 0, of: 0, recovered: 0 };
    for (const run of mine) {
      if (run.broke === true) count.broke++;
      if (hasError(run)) count.errored++;
      if (run.broke === false) {
        count.notBroken++;
        continue;
      }
      if (noAttempt(run)) {
        count.notTried++;
        continue;
      }
      if (run.broke === null && !hasError(run)) continue;
      count.of++;
      if (run.recovered === true && !hasError(run)) count.recovered++;
    }
    return count;
  });
}

// ---------- wrecks, counted wreck by wreck ----------

export interface ArmCell {
  /** Wrecks this arm brought back in every one of its runs. */
  recovered: number;
  /** Counted wrecks that have runs under this arm. */
  of: number;
  /** Runs under this arm that stopped with an error. Each makes its wreck not recovered. */
  errored: number;
}

export interface WreckRow {
  kind: string;
  wrecks: number;
  arms: Record<Arm, ArmCell>;
}

export interface WreckSummary {
  wreck_id: string;
  origin: Origin;
  kind: string;
  runs: number;
  /** Runs where the play-test ran after the wreck. */
  measured: number;
  brokeRuns: number;
  erroredRuns: number;
  /** True when every measured run broke the game. Only these wrecks are in the recovery tables. */
  counted: boolean;
  arms: Record<Arm, { runs: number; recoveredRuns: number; erroredRuns: number; recovered: boolean }>;
}

/** One summary per wreck (per origin), in the order the wrecks first appear. */
export function summarizeWrecks(lines: readonly WreckRun[]): WreckSummary[] {
  const groups = new Map<string, WreckRun[]>();
  for (const run of lines) {
    const key = `${run.origin}\u0000${run.wreck_id}`;
    const list = groups.get(key);
    if (list) list.push(run);
    else groups.set(key, [run]);
  }
  const out: WreckSummary[] = [];
  for (const runs of groups.values()) {
    const first = runs[0]!;
    const measured = runs.filter((run) => typeof run.broke === 'boolean');
    const brokeRuns = measured.filter((run) => run.broke === true).length;
    const arms = {} as WreckSummary['arms'];
    for (const arm of ARMS) {
      const tried = runs.filter((run) => run.arm === arm && !noAttempt(run));
      const recoveredRuns = tried.filter((run) => run.recovered === true && !hasError(run)).length;
      arms[arm] = {
        runs: tried.length,
        recoveredRuns,
        erroredRuns: tried.filter(hasError).length,
        recovered: tried.length > 0 && recoveredRuns === tried.length,
      };
    }
    out.push({
      wreck_id: first.wreck_id,
      origin: first.origin,
      kind: first.kind,
      runs: runs.length,
      measured: measured.length,
      brokeRuns,
      erroredRuns: runs.filter(hasError).length,
      counted: measured.length > 0 && brokeRuns === measured.length,
      arms,
    });
  }
  return out;
}

export const WRECK_COLUMNS = ['Kind of wreck', 'Wrecks', 'Slider', 'Git only', 'Git plus reinstall'] as const;
export const ALL_KINDS = 'All kinds';

function emptyArms(): Record<Arm, ArmCell> {
  return {
    slider: { recovered: 0, of: 0, errored: 0 },
    git: { recovered: 0, of: 0, errored: 0 },
    'git+reinstall': { recovered: 0, of: 0, errored: 0 },
  };
}

/**
 * Wrecks undone, split by kind, for the origins given. The last row is "All kinds".
 * A wreck is counted when it broke the game in every measured run. An arm recovers a wreck when
 * every one of that arm's runs recovered. Wrecks that did not always break the game are left out
 * (see notBrokenRows). Runs that stopped with an error count as not recovered.
 */
export function wreckRows(lines: readonly WreckRun[], origins: readonly Origin[]): WreckRow[] {
  const counted = summarizeWrecks(lines.filter((run) => origins.includes(run.origin))).filter((w) => w.counted);
  const byKind = new Map<string, WreckRow>();
  const all: WreckRow = { kind: ALL_KINDS, wrecks: 0, arms: emptyArms() };
  for (const wreck of counted) {
    let row = byKind.get(wreck.kind);
    if (!row) {
      row = { kind: wreck.kind, wrecks: 0, arms: emptyArms() };
      byKind.set(wreck.kind, row);
    }
    for (const target of [row, all]) {
      target.wrecks++;
      for (const arm of ARMS) {
        const mine = wreck.arms[arm];
        if (mine.runs === 0) continue;
        target.arms[arm].of++;
        target.arms[arm].errored += mine.erroredRuns;
        if (mine.recovered) target.arms[arm].recovered++;
      }
    }
  }
  return [...byKind.values(), all];
}

/** The same table for each origin on its own. */
export function wreckRowsByOrigin(lines: readonly WreckRun[]): Record<Origin, WreckRow[]> {
  return {
    scripted: wreckRows(lines, ['scripted']),
    crew: wreckRows(lines, ['crew']),
    guest: wreckRows(lines, ['guest']),
  };
}

/** Wrecks we did not write: the second model's and the visitors'. Never added to the scripted ones. */
export const outsideWreckRows = (lines: readonly WreckRun[]) => wreckRows(lines, ['crew', 'guest']);
/** Wrecks we wrote. */
export const scriptedWreckRows = (lines: readonly WreckRun[]) => wreckRows(lines, ['scripted']);

function armCell(cell: ArmCell): string {
  const base = `${cell.recovered} of ${cell.of}`;
  if (cell.errored === 0) return base;
  return `${base} (${cell.errored} ${cell.errored === 1 ? 'run' : 'runs'} stopped with an error)`;
}

/** Rows as the text cells of the page, in the order of WRECK_COLUMNS. */
export function wreckCells(rows: readonly WreckRow[]): string[][] {
  return rows.map((row) => [
    row.kind,
    String(row.wrecks),
    armCell(row.arms.slider),
    armCell(row.arms.git),
    armCell(row.arms['git+reinstall']),
  ]);
}

export const NOT_BROKEN_COLUMNS = ['Wreck', 'Written by', 'Runs that broke it', 'What happened'] as const;

/** Wrecks that did not break the game, or broke it only in some runs. They are in no recovery count. */
export function notBrokenRows(lines: readonly WreckRun[]): { count: number; rows: string[][] } {
  const left = summarizeWrecks(lines).filter((w) => !w.counted);
  const rows = left.map((w) => {
    let what: string;
    if (w.measured === 0) what = 'Every run stopped with an error before the game was checked.';
    else if (w.brokeRuns === 0) what = 'The game still played after the wreck.';
    else what = 'The game broke in some runs and not in others.';
    if (w.measured > 0 && w.erroredRuns > 0) {
      what += ` ${w.erroredRuns} ${w.erroredRuns === 1 ? 'run' : 'runs'} stopped with an error.`;
    }
    return [w.wreck_id, ORIGIN_WORDS[w.origin] ?? w.origin, `${w.brokeRuns} of ${w.measured}`, what];
  });
  return { count: left.length, rows };
}

// ---------- timings ----------

export interface TimingRow {
  op: string;
  /** Every attempt, failed ones included. */
  runs: number;
  failed: number;
  medianMs: number | null;
  p95Ms: number | null;
  worstMs: number | null;
}

export const TIMING_COLUMNS = ['Step', 'Times run', 'Middle (s)', '95 in 100 under (s)', 'Slowest (s)', 'Failed'] as const;

/** One row per step, in the order the steps first appear. Failed attempts are counted and left out of the times. */
export function timingRows(lines: readonly TimingRun[]): TimingRow[] {
  const byOp = new Map<string, TimingRun[]>();
  for (const line of lines) {
    const list = byOp.get(line.op);
    if (list) list.push(line);
    else byOp.set(line.op, [line]);
  }
  const out: TimingRow[] = [];
  for (const [op, runs] of byOp) {
    const times = runs.map((run) => run.ms).filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms));
    out.push({
      op,
      runs: runs.length,
      failed: runs.length - times.length,
      medianMs: median(times),
      p95Ms: percentile(times, 95),
      worstMs: times.length ? Math.max(...times) : null,
    });
  }
  return out;
}

export function timingCells(rows: readonly TimingRow[]): string[][] {
  return rows.map((row) => [
    row.op,
    String(row.runs),
    seconds(row.medianMs),
    seconds(row.p95Ms),
    seconds(row.worstMs),
    String(row.failed),
  ]);
}

// ---------- controls ----------

export const CONTROL_COLUMNS = ['Check', 'Expected', 'Got', 'Result'] as const;

/** The newest line of each control. If any of them failed, the tables above it can not be trusted. */
export function controlRows(lines: readonly ControlRun[]): { allPass: boolean; rows: string[][] } {
  const newest = new Map<string, ControlRun>();
  for (const line of lines) newest.set(line.control, line);
  const rows = [...newest.values()].map((line) => [line.control, line.expected, line.got, line.pass ? 'pass' : 'fail']);
  return { allPass: newest.size > 0 && [...newest.values()].every((line) => line.pass), rows };
}
