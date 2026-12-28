// `pnpm claims`: recomputes every published number from docs/evidence/ and checks the documents against it.
//
// A number in a document is written inside a marker:
//   <!-- claim:laptop-stand-in.wrecks.all.slider -->18 of 18<!-- /claim -->
// The check fails (exit 1) when a marked text differs from the recomputed value, when a marker names a claim
// that nothing computes, when a marker in README.md or docs/EVAL.md has no row in docs/CLAIMS.md, or when a
// result-shaped number ("3 of 4", "0.25") stands outside a marker.
// Counts and times come from bench/src/tables.ts, the same functions the proof page uses.
// A count of tests is computed only from a saved vitest JSON report; this script runs no test.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readReportInput } from '../bench/src/report.js';
import type { ReportInput } from '../bench/src/report.js';
import { ALL_KINDS, armRunCounts, controlRows, groupByWhere, memoryCells, memoryRows, pathCells, pathRows, seconds, summarizeWrecks, timingRows, wreckRows } from '../bench/src/tables.js';
import type { ArmCell, WreckSummary } from '../bench/src/tables.js';
import type { Origin } from '../bench/src/types.js';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_FILES = ['README.md', 'docs/EVAL.md', 'docs/CLAIMS.md'];
export const CLAIMS_FILE = 'docs/CLAIMS.md';
/** Where a saved vitest JSON report is looked for (`vitest run --reporter=json --outputFile=<this>`). */
export const TEST_REPORT = 'vitest-report.json';

type Arm = 'slider' | 'git' | 'git+reinstall';
const ARM_SLUG: Record<Arm, string> = { slider: 'slider', git: 'git', 'git+reinstall': 'reinstall' };
const ARM_LIST: Arm[] = ['slider', 'git', 'git+reinstall'];

const slug = (text: string): string => text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const cell = (c: ArmCell): string => `${c.recovered} of ${c.of}`;
const days = (lines: readonly { ran_at: string }[]): string => [...new Set(lines.map((l) => l.ran_at.slice(0, 10)))].sort().join(', ');
const commits = (lines: readonly { git_sha: string }[]): string => [...new Set(lines.map((l) => l.git_sha.slice(0, 7)))].join(', ');
const idList = (wrecks: readonly WreckSummary[]): string => (wrecks.length === 0 ? 'none' : wrecks.map((w) => w.wreck_id).join(', '));

function wreckClaims(out: Map<string, string>, prefix: string, lines: ReportInput['wrecks'], origins: readonly Origin[]): void {
  const mine = lines.filter((line) => origins.includes(line.origin));
  if (mine.length === 0) return;
  const summaries = summarizeWrecks(mine);
  const counted = summaries.filter((w) => w.counted);
  const leftOut = summaries.filter((w) => !w.counted);
  out.set(`${prefix}.listed`, String(summaries.length));
  out.set(`${prefix}.counted`, String(counted.length));
  out.set(`${prefix}.left-out`, String(leftOut.length));
  out.set(`${prefix}.left-out.ids`, idList(leftOut));
  out.set(`${prefix}.left-out.broke-runs`, String(leftOut.reduce((sum, w) => sum + w.brokeRuns, 0)));
  out.set(`${prefix}.runs`, String(mine.length));
  const each = [...new Set(summaries.map((w) => w.runs))];
  if (each.length === 1) out.set(`${prefix}.runs-each`, String(each[0]));
  out.set(`${prefix}.ran-on`, days(mine));
  out.set(`${prefix}.commit`, commits(mine));

  for (const row of wreckRows(mine, origins)) {
    const key = row.kind === ALL_KINDS ? `${prefix}.all` : `${prefix}.kind.${slug(row.kind)}`;
    out.set(`${key}.count`, String(row.wrecks));
    for (const arm of ARM_LIST) out.set(`${key}.${ARM_SLUG[arm]}`, cell(row.arms[arm]));
  }
  for (const count of armRunCounts(mine)) {
    const key = `${prefix}.runs.${ARM_SLUG[count.arm as Arm]}`;
    out.set(key, `${count.recovered} of ${count.of}`);
    out.set(`${key}.total`, String(count.runs));
    out.set(`${key}.not-broken`, String(count.notBroken));
    out.set(`${key}.errored`, String(count.errored));
  }
  // Which counted wrecks each way of recovering did not bring back.
  for (const arm of ARM_LIST) {
    const missed = counted.filter((w) => w.arms[arm].runs > 0 && !w.arms[arm].recovered);
    out.set(`${prefix}.missed.${ARM_SLUG[arm]}`, String(missed.length));
    out.set(`${prefix}.missed.${ARM_SLUG[arm]}.ids`, idList(missed));
  }
  const reinstallAdds = counted.filter((w) => w.arms['git+reinstall'].recovered && !w.arms.git.recovered);
  out.set(`${prefix}.reinstall-adds`, String(reinstallAdds.length));
}

/** Every claim the evidence files can back, as text exactly as it must appear in a document. */
export function claimsFrom(input: ReportInput, testReport?: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const wrecks = groupByWhere(input.wrecks);
  const timings = groupByWhere(input.timings);
  const controls = groupByWhere(input.controls);

  for (const [where, lines] of wrecks) {
    const place = slug(where);
    wreckClaims(out, `${place}.wrecks`, lines, ['scripted']);
    wreckClaims(out, `${place}.outside`, lines, ['crew', 'guest']);
  }
  for (const [where, lines] of timings) {
    const place = slug(where);
    out.set(`${place}.timing.ran-on`, days(lines));
    out.set(`${place}.timing.commit`, commits(lines));
    for (const row of timingRows(lines)) {
      const key = `${place}.timing.${slug(row.op)}`;
      out.set(`${key}.runs`, String(row.runs));
      out.set(`${key}.median`, seconds(row.medianMs));
      out.set(`${key}.p95`, seconds(row.p95Ms));
      out.set(`${key}.worst`, seconds(row.worstMs));
      out.set(`${key}.failed`, String(row.failed));
    }
  }
  for (const [where, lines] of controls) {
    const place = slug(where);
    const { rows } = controlRows(lines);
    out.set(`${place}.controls.pass`, `${rows.filter((row) => row[3] === 'pass').length} of ${rows.length}`);
    out.set(`${place}.controls.ran-on`, days(lines));
    out.set(`${place}.controls.commit`, commits(lines));
    for (const row of rows) {
      out.set(`${place}.control.${slug(row[0]!)}.got`, row[2]!);
      out.set(`${place}.control.${slug(row[0]!)}.result`, row[3]!);
    }
  }

  // What became of each sentence with no model. The own set and the outside set are never added together.
  const PATH_KEYS = ['sentences', 'rule', 'rule-works', 'needs-helper', 'rule-said-no', 'refused', 'review', 'not-a-change', 'error', 'median-rule', 'median-all'];
  for (const [where, lines] of groupByWhere(input.paths ?? [])) {
    const place = slug(where);
    out.set(`${place}.paths.sentences`, String(lines.length));
    out.set(`${place}.paths.ran-on`, days(lines));
    out.set(`${place}.paths.commit`, commits(lines));
    const rows = pathRows(lines);
    pathCells(rows).forEach((cells, i) => {
      PATH_KEYS.forEach((key, k) => out.set(`${place}.paths.${rows[i]!.origin}.${key}`, cells[k + 1]!));
    });
  }
  // Go-back phrases: the reported half, one row per way of searching.
  const MEMORY_KEYS = ['phrases', 'rank-one', 'in-three', 'jumped', 'jumped-wrong', 'none', 'failed'];
  for (const [where, lines] of groupByWhere(input.memory ?? [])) {
    const place = slug(where);
    const { rows, tunePhrases, reportPhrases } = memoryRows(lines);
    out.set(`${place}.memory.report-phrases`, String(reportPhrases));
    out.set(`${place}.memory.tune-phrases`, String(tunePhrases));
    out.set(`${place}.memory.ran-on`, days(lines));
    out.set(`${place}.memory.commit`, commits(lines));
    memoryCells(rows).forEach((cells, i) => {
      MEMORY_KEYS.forEach((key, k) => out.set(`${place}.memory.${rows[i]!.mode}.${key}`, cells[k + 1]!));
    });
  }

  // Tests: only from a saved vitest JSON report. No report, no claim.
  if (testReport && typeof testReport === 'object') {
    const report = testReport as { numTotalTests?: unknown; numPassedTests?: unknown; numFailedTests?: unknown };
    if (typeof report.numTotalTests === 'number' && typeof report.numPassedTests === 'number') {
      out.set('tests.total', String(report.numTotalTests));
      out.set('tests.passed', String(report.numPassedTests));
      out.set('tests.failed', String(typeof report.numFailedTests === 'number' ? report.numFailedTests : report.numTotalTests - report.numPassedTests));
    }
  }
  return out;
}

export interface Marker { id: string; text: string; line: number }

const MARKER = /<!--\s*claim:\s*([A-Za-z0-9._+-]+)\s*-->([\s\S]*?)<!--\s*\/claim\s*-->/g;
const OPENING = /<!--\s*claim:/g;
const CLOSING = /<!--\s*\/claim\s*-->/g;

/** The text between the markers, without markdown emphasis or code ticks. */
const plain = (text: string): string => text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();

export function findMarkers(text: string): { markers: Marker[]; unbalanced: boolean } {
  const markers: Marker[] = [];
  for (const match of text.matchAll(MARKER)) {
    markers.push({ id: match[1]!, text: plain(match[2]!), line: text.slice(0, match.index).split('\n').length });
  }
  const opened = [...text.matchAll(OPENING)].length;
  const closed = [...text.matchAll(CLOSING)].length;
  return { markers, unbalanced: opened !== markers.length || closed !== markers.length };
}

// Shapes that only a measured result has. Outside a marker they are a hand-typed number.
const LOOSE = [/\b\d+ of \d+\b/g, /\b\d+\.\d{2}\b(?!\.\d)/g];

/** Result-shaped numbers that stand outside every marker and outside code blocks. */
export function looseNumbers(text: string): { text: string; line: number }[] {
  const blank = (part: string): string => part.replace(/[^\n]/g, ' ');
  const kept = text.replace(MARKER, blank).replace(/```[\s\S]*?```/g, blank);
  const found: { text: string; line: number }[] = [];
  for (const shape of LOOSE) {
    for (const match of kept.matchAll(shape)) found.push({ text: match[0], line: kept.slice(0, match.index).split('\n').length });
  }
  return found.sort((a, b) => a.line - b.line);
}

export interface CheckOptions {
  /** The folder the document paths are relative to. Default: the repository. */
  root?: string;
  /** Default: `<root>/docs/evidence`. */
  evidenceDir?: string;
  /** Default: README.md, docs/EVAL.md, docs/CLAIMS.md. */
  files?: readonly string[];
}

export interface CheckResult { ok: boolean; lines: string[]; failures: string[]; claims: Map<string, string>; checked: number }

export async function checkClaims(options: CheckOptions = {}): Promise<CheckResult> {
  const root = resolve(options.root ?? REPO_ROOT);
  const evidenceDir = resolve(options.evidenceDir ?? join(root, 'docs', 'evidence'));
  const files = options.files ?? DEFAULT_FILES;
  const lines: string[] = [];
  const failures: string[] = [];
  const fail = (text: string): void => { failures.push(text); lines.push(`FAIL ${text}`); };

  let testReport: unknown;
  const reportPath = join(evidenceDir, TEST_REPORT);
  if (existsSync(reportPath)) {
    try { testReport = JSON.parse(readFileSync(reportPath, 'utf8')); } catch { fail(`${relative(root, reportPath)} could not be read as JSON`); }
  }
  let claims = new Map<string, string>();
  try {
    claims = claimsFrom(await readReportInput(evidenceDir), testReport);
  } catch (err) {
    fail(`the evidence in ${relative(root, evidenceDir) || '.'} could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }

  const inClaimsFile = new Set<string>();
  const used = new Map<string, string[]>();
  let checked = 0;
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) { fail(`${file} is missing`); continue; }
    const text = readFileSync(path, 'utf8');
    const { markers, unbalanced } = findMarkers(text);
    if (unbalanced) fail(`${file} has a claim marker that is not closed, or a closing marker with no opening`);
    for (const marker of markers) {
      checked++;
      const where = `${file}:${marker.line}`;
      if (file === CLAIMS_FILE) inClaimsFile.add(marker.id);
      else used.set(marker.id, [...(used.get(marker.id) ?? []), where]);
      const want = claims.get(marker.id);
      if (want === undefined) fail(`${where} claim ${marker.id}: nothing in the evidence computes it (the document says "${marker.text}")`);
      else if (want !== marker.text) fail(`${where} claim ${marker.id}: the document says "${marker.text}", the evidence gives "${want}"`);
      else lines.push(`ok   ${where} ${marker.id} "${want}"`);
    }
    for (const loose of looseNumbers(text)) fail(`${file}:${loose.line} "${loose.text}" is a result-shaped number outside a claim marker`);
  }
  if (files.includes(CLAIMS_FILE)) {
    for (const [id, places] of used) {
      if (!inClaimsFile.has(id)) fail(`claim ${id} is used at ${places.join(', ')} and has no row in ${CLAIMS_FILE}`);
    }
  }
  lines.push(`${checked} marked numbers checked against ${claims.size} computed claims; ${failures.length} failed`);
  if (!claims.has('tests.total')) lines.push(`tests: no saved vitest JSON report at ${relative(root, reportPath)}, so no count of tests may be published`);
  return { ok: failures.length === 0, lines, failures, claims, checked };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  const root = arg('--root');
  const evidenceDir = arg('--evidence');
  const files = arg('--files')?.split(',').filter(Boolean);
  const result = await checkClaims({ ...(root ? { root } : {}), ...(evidenceDir ? { evidenceDir } : {}), ...(files ? { files } : {}) });
  if (process.argv.includes('--list')) {
    // Every computed claim with its id, for writing a document.
    for (const [id, value] of result.claims) process.stdout.write(`${id}\t${value}\n`);
  } else {
    process.stdout.write(`${result.lines.join('\n')}\n`);
  }
  process.exit(result.ok ? 0 : 1);
}
