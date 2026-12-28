// `GET /api/proof`: every table of the proof page, already reduced.
// The reducers are the ones in bench/src/tables.ts, so a number has one way of being computed.
// Files come from the evidence folder (SANDPIT_EVIDENCE, default docs/evidence) and, tagged live,
// from SANDPIT_DATA/evidence. The natural-breakage table is counted from the Line database.
// Source: the proof spec section 2 and contracts section 12.
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Hono } from 'hono';
import { naturalBreakage } from '@sandpit/core';
import type { NaturalDot, NaturalMove } from '@sandpit/core';
import { parseJsonLines } from '../../../bench/src/evidence.js';
import {
  CONTROL_COLUMNS, EVERY_RUN_COLUMNS, MEMORY_COLUMNS, NOT_BROKEN_COLUMNS, PATH_COLUMNS, TIMING_COLUMNS, WRECK_COLUMNS,
  armRunCounts, controlRows, everyRunRows, median, memoryCells, memoryRows, notBrokenRows, outsideWreckRows, pathCells, pathRows, scriptedWreckRows, summarizeWrecks, timingCells, timingRows, wreckCells,
} from '../../../bench/src/tables.js';
import type { Arm, ControlRun, MemoryRun, Origin, PathRun, TimingRun, WreckRun } from '../../../bench/src/types.js';
import type { World } from './world.js';

export const NO_DATA = 'No data yet';
export const LIVE_TAG = 'live, not yet in the repository';
export const STAND_IN = 'laptop stand-in';
export const STAND_IN_LINE = 'This ran on a laptop, with folders standing in for Sprites. It shows where git stops. It says nothing about Sprites.';
/** For a table that is not about git: the sentence test, the go-back phrases, cost. */
export const STAND_IN_PLAIN_LINE = 'This ran on a laptop, with folders standing in for Sprites. It says nothing about Sprites.';
export const STAND_IN_BANNER = 'Everything on this page so far ran on a laptop stand-in.';
export const UNREADABLE = 'The results file could not be read';
export const NOT_REDUCED = 'The file is here. Its table is not built yet.';
export const LOCAL_INDEX_LINE = 'On the laptop stand-in the search is a local index. This says nothing about Pinecone.';
export const NO_MODEL_LINE = 'No model was set for these sentences, so "needs the helper" counts what would go to a model.';

/** Real Sprites come before the stand-in. */
const PLACES: readonly string[] = ['child sprite', 'wreck fork', 'guest fork', STAND_IN];
const BADGES: Record<string, string> = { 'child sprite': "child's Sprite", 'wreck fork': 'wreck fork', 'guest fork': 'guest fork', [STAND_IN]: STAND_IN };

export interface ProofSection {
  /** Unique on the page: the table's key, then the place, then `live`. */
  id: string;
  /** Which table this is. The same key repeats once for each place. */
  key: string;
  heading: string;
  /** The sentence above the table, as the spec has it. */
  sentence: string;
  /** Where it ran, as the evidence lines say. Null when there is no data. */
  where: string | null;
  /** The badge text for that place. */
  whereLabel: string | null;
  /** Set on a table that ran on the laptop stand-in. */
  standInLine?: string;
  columns: string[];
  rows: string[][];
  /** Counts the reducers give beside the rows: runs left out of the rates, and runs that stopped. */
  counts?: Record<string, number>;
  source: { files: string[]; lines: number };
  live: boolean;
  liveTag?: string;
  notRun: boolean;
  /** Present in place of rows when the file is not there yet. */
  noData?: true;
  text?: string;
  waitsFor?: string;
  /** Set when a file of this table has a line that is not valid. Nothing from it is shown. */
  error?: string;
  /** Shown closed until the reader opens it. */
  collapsed?: boolean;
}

export interface Proof {
  gitSha: string | null;
  builtAt: string | null;
  standInOnly: boolean;
  banner: string | null;
  /** Checks that should have come out empty and did not. Shown above everything else. */
  controlsFailed: string[];
  sections: ProofSection[];
  /** What is still owed, one line for each table: what it is and where it must run. The page lists these under one heading. */
  notRun: OwedLine[];
}

export interface OwedLine { key: string; heading: string; text: string }

export const STAND_IN_SO_FAR = 'So far this ran on the laptop stand-in alone.';

/**
 * What each table still needs and where it must run. A table made from another table's file has no entry.
 * A table that is counted from the Line's own database (`fromLine`) is owed until it has data, and is not asked for again on a Sprite.
 */
export const OWED: Record<string, { what: string; where: string; fromLine?: true }> = {
  'wrecks-outside': { what: 'Wrecks written by a second model, and wrecks picked by visitors.', where: 'a wreck fork and guest forks' },
  'wrecks-ours': { what: 'Our own wreck list, with a real checkpoint and a real restore.', where: 'a wreck fork' },
  natural: { what: 'Breaks from ordinary use, counted from a Line that has been used.', where: "the child's Sprite", fromLine: true },
  controls: { what: 'The same checks, run again.', where: 'a wreck fork' },
  timings: { what: 'Checkpoint, restore and fork times.', where: 'a wreck fork' },
  paths: { what: 'The sentence test with the model connected, timed.', where: 'a wreck fork' },
  titles: { what: 'Games built from 100 public project titles.', where: 'a wreck fork, with the model connected' },
  memory: { what: 'The go-back phrases searched through Pinecone.', where: 'the Line on a real Sprite' },
  hearing: { what: '50 spoken sentences through Deepgram, with and without the Notebook words.', where: 'the Line on a real Sprite' },
  folder: { what: 'Working versions on the line against the versions Box lists.', where: 'the Line on a real Sprite' },
  limits: { what: "Questions the platform's pages do not answer.", where: 'a real Sprite' },
  grants: { what: 'Calls each Sprite may make, and calls that must be refused.', where: 'the Line and the pit on real Sprites' },
  notebook: { what: 'The Notebook compared before and after the pit is restored.', where: "the Line and the child's Sprite" },
  visits: { what: 'Counts of guest visits.', where: 'the Line on a real Sprite, with guest forks', fromLine: true },
  cost: { what: 'Model cost for each change, and the Sprites bill.', where: 'real Sprites, with the model connected' },
  nights: { what: 'Night shift and tidy-up jobs, run by the automations.', where: 'the Line on a real Sprite', fromLine: true },
};

/** Tables made from the wreck, check and timing files. What they are owed is said once, by those tables. */
const DERIVED: readonly string[] = ['every-run', 'not-broken', 'misses'];

/** The lines of "Not run yet": a table with no data at all, and a table whose data is from the laptop stand-in alone. */
export function owedLines(sections: readonly ProofSection[]): OwedLine[] {
  const out: OwedLine[] = [];
  const keys = [...new Set(sections.map((s) => s.key))];
  for (const key of keys) {
    const mine = sections.filter((s) => s.key === key);
    const ran = mine.filter((s) => !s.notRun && !s.error && s.where !== null);
    if (mine.some((s) => s.error) && ran.length === 0) continue;
    const owed = OWED[key];
    const heading = mine[0]!.heading;
    if (ran.length === 0) {
      if (owed) out.push({ key, heading, text: `${owed.what} Must run on ${owed.where}.` });
      else if (!DERIVED.includes(key) && mine.some((s) => s.noData)) out.push({ key, heading, text: mine[0]!.waitsFor ? `Waiting for ${mine[0]!.waitsFor}.` : 'No data yet.' });
    } else if (owed && !owed.fromLine && ran.every((s) => s.where === STAND_IN)) {
      out.push({ key, heading, text: `${STAND_IN_SO_FAR} ${owed.what} Must run on ${owed.where}.` });
    }
  }
  return out;
}

interface Table { key: string; heading: string; sentence: string; columns: readonly string[] }

// Headings and sentences are those of proof.md section 2.
const T = {
  outside: { key: 'wrecks-outside', heading: 'Wrecks undone: wrecks we did not write', sentence: 'These wrecks were written by a second model that was told what Sandpit is and not how it recovers, or made by visitors on the guest page. Each ran three times under each way of recovering. A recovery counts when the play-test passes within 60 seconds.', columns: WRECK_COLUMNS },
  ours: { key: 'wrecks-ours', heading: 'Wrecks undone: wrecks we wrote', sentence: 'Our own list. We wrote the list and the check, so read this as a map of where each way of recovering stops.', columns: WRECK_COLUMNS },
  runs: { key: 'every-run', heading: 'Every wreck, every run', sentence: 'One row per run. Nothing is left out.', columns: EVERY_RUN_COLUMNS },
  notBroken: { key: 'not-broken', heading: 'Wrecks that did not break the game, or broke it sometimes', sentence: 'These are not counted above.', columns: NOT_BROKEN_COLUMNS },
  natural: { key: 'natural', heading: 'Breaks that happened in ordinary use', sentence: 'Changes the builder made on this Line, how many left the game broken, and how each one came back. Counted from the Line database.', columns: ['Builder changes', 'Broke the game', 'Gone back by standing order', 'Gone back by hand', 'Mended by a later change', 'Not recovered', 'Git reset would have mended'] },
  controls: { key: 'controls', heading: 'Checks that should come out empty', sentence: 'If any of these fail, the tables above can not be trusted.', columns: CONTROL_COLUMNS },
  timings: { key: 'timings', heading: 'How long saving and going back take', sentence: 'Timed by us. Each row says how many times.', columns: TIMING_COLUMNS },
  paths: { key: 'paths', heading: 'How long a change takes', sentence: 'Each sentence was said once to the change loop, on its own fresh copy of the clean game. The rule path is what plain code handled by itself. Times run from the sentence going in to the last step.', columns: PATH_COLUMNS },
  titles: { key: 'titles', heading: 'Building from titles we did not choose', sentence: '100 public project titles picked by a rule fixed beforehand. Playable means the play-test passed and the game is not the unchanged template. It does not mean the game matches the title.', columns: ['How it was built', 'Titles', 'Playable', 'Share'] },
  memory: { key: 'memory', heading: 'Going back by memory', sentence: 'Go-back phrases written by people or a model that never saw our sentences. Half the phrases set the thresholds; this table is the other half.', columns: MEMORY_COLUMNS },
  hearing: { key: 'hearing', heading: 'Hearing made-up names', sentence: '50 sentences read aloud by one person, each sent twice. The sound was not kept.', columns: ['Notebook words sent', 'Sentences', 'Heard exactly right', 'Made-up names', 'Names heard right'] },
  folder: { key: 'folder', heading: 'The family folder', sentence: 'Working versions on the line against versions listed by the folder, and how long filing took.', columns: CONTROL_COLUMNS },
  limits: { key: 'limits', heading: 'Limits we measured', sentence: "Questions the platform's pages do not answer, asked of a real Sprite.", columns: ['Question', 'Answer', 'File'] },
  grants: { key: 'grants', heading: 'What each Sprite may do', sentence: 'Calls that worked and calls that were refused.', columns: ['Sprite', 'May reach', 'May not reach (tested)', 'Result'] },
  notebook: { key: 'notebook', heading: 'The Notebook stays', sentence: 'A demonstration, not a result: it follows from what a restore is.', columns: CONTROL_COLUMNS },
  visits: { key: 'visits', heading: 'Guest visits', sentence: 'How many visitors got a live computer and how many saw the recording.', columns: ['Live visits', 'Recordings shown'] },
  cost: { key: 'cost', heading: 'Cost', sentence: "Model cost comes from each change's own record. No Sprites bill is shown here.", columns: ['What', 'Amount (USD)', 'Per', 'Date', 'Plan'] },
  misses: { key: 'misses', heading: 'What went wrong', sentence: 'Every miss above.', columns: ['Where', 'What happened'] },
} satisfies Record<string, Table>;

/** The tables this file builds, in page order. Another table (the nights) is added with `addProofSections`. */
export const PROOF_KEYS: readonly string[] = [T.outside, T.ours, T.runs, T.notBroken, T.natural, T.controls, T.timings, T.paths, T.titles, T.memory, T.hearing, T.folder, T.limits, T.grants, T.notebook, T.visits, T.cost, T.misses].map((t) => t.key);

type Extra = (world: World) => ProofSection[] | Promise<ProofSection[]>;
const extras: Extra[] = [];
/** Adds sections made elsewhere (for one, the nights table). They are placed before "What went wrong". */
export function addProofSections(make: Extra): void {
  if (!extras.includes(make)) extras.push(make);
}

/** The reducers call one way of recovering "Git only". The page says "Git alone"; no number changes. */
const plain = (text: string): string => text.replace(/\bGit only\b/gu, 'Git alone');

const slug = (text: string): string => text.replace(/[^a-z0-9]+/giu, '-').toLowerCase();
const placeRank = (where: string): number => { const i = PLACES.indexOf(where); return i < 0 ? PLACES.length : i; };

interface Loaded<L> { file: string; shown: string; live: boolean; lines: L[]; error: boolean }
interface Group<L> { where: string; live: boolean; lines: L[]; files: string[] }

function listFiles(dir: string, pattern: RegExp): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir).filter((name) => pattern.test(name)).sort();
  } catch {
    return [];
  }
}

/** Groups by place and by whether the lines are live. Rows from different places are never added together. */
function groups<L extends { where?: unknown }>(loaded: readonly Loaded<L>[]): Group<L>[] {
  const out = new Map<string, Group<L>>();
  for (const file of loaded) {
    if (file.error) continue;
    for (const line of file.lines) {
      const where = typeof line.where === 'string' && line.where !== '' ? line.where : 'not stated';
      const key = `${file.live ? 1 : 0}\u0000${where}`;
      let group = out.get(key);
      if (!group) out.set(key, (group = { where, live: file.live, lines: [], files: [] }));
      group.lines.push(line);
      if (!group.files.includes(file.shown)) group.files.push(file.shown);
    }
  }
  return [...out.values()].sort((a, b) => placeRank(a.where) - placeRank(b.where) || Number(a.live) - Number(b.live));
}

function section(table: Table, group: { where: string; live: boolean; files: string[]; lines: readonly unknown[] }, rows: string[][], more: Partial<ProofSection> = {}): ProofSection {
  return {
    id: `${table.key}-${slug(group.where)}${group.live ? '-live' : ''}`, key: table.key, heading: table.heading, sentence: table.sentence,
    where: group.where, whereLabel: BADGES[group.where] ?? group.where,
    ...(group.where === STAND_IN ? { standInLine: STAND_IN_LINE } : {}),
    columns: table.columns.map(plain), rows: rows.map((row) => row.map(plain)), source: { files: group.files, lines: group.lines.length },
    live: group.live, ...(group.live ? { liveTag: LIVE_TAG } : {}), notRun: false, ...more,
  };
}

function noData(table: Table, waitsFor: string, where: { where: string; live: boolean } | null = null): ProofSection {
  return {
    id: where ? `${table.key}-${slug(where.where)}${where.live ? '-live' : ''}` : table.key, key: table.key, heading: table.heading, sentence: table.sentence,
    where: where?.where ?? null, whereLabel: where ? BADGES[where.where] ?? where.where : null,
    ...(where?.where === STAND_IN ? { standInLine: STAND_IN_LINE } : {}),
    columns: table.columns.map(plain), rows: [], source: { files: [], lines: 0 },
    live: where?.live ?? false, ...(where?.live ? { liveTag: LIVE_TAG } : {}), notRun: true, noData: true, text: NO_DATA, waitsFor,
  };
}

function unreadable(table: Table, files: string[]): ProofSection {
  return {
    id: `${table.key}-unreadable`, key: table.key, heading: table.heading, sentence: table.sentence, where: null, whereLabel: null,
    columns: table.columns.map(plain), rows: [], source: { files, lines: 0 }, live: false, notRun: false, error: UNREADABLE,
  };
}

/** A visitor's wreck line has no run number and no time. They are filled so the reducers can read it; no number is made up. */
function wreckLines(lines: readonly Record<string, unknown>[]): WreckRun[] {
  const seen = new Map<string, number>();
  return lines.map((raw) => {
    const key = `${String(raw.origin)}\u0000${String(raw.wreck_id)}\u0000${String(raw.arm)}`;
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return {
      ...raw,
      wreck_id: String(raw.wreck_id ?? ''), origin: String(raw.origin ?? '') as Origin, kind: String(raw.kind ?? ''), arm: String(raw.arm ?? '') as Arm,
      run: typeof raw.run === 'number' ? raw.run : nth,
      broke: typeof raw.broke === 'boolean' ? raw.broke : null,
      recovered: typeof raw.recovered === 'boolean' ? raw.recovered : null,
      seconds: typeof raw.seconds === 'number' && Number.isFinite(raw.seconds) ? raw.seconds : null,
      verdict_reason: String(raw.verdict_reason ?? ''),
    } as WreckRun;
  });
}

function runCounts(lines: readonly WreckRun[]): Record<string, number> {
  const arms = armRunCounts(lines);
  const sum = (pick: (a: (typeof arms)[number]) => number): number => arms.reduce((n, a) => n + pick(a), 0);
  return { runs: sum((a) => a.runs), notBroken: sum((a) => a.notBroken), errored: sum((a) => a.errored), notTried: sum((a) => a.notTried) };
}

const ARM_WORDS: Record<string, string> = { slider: 'Slider', git: 'Git alone', 'git+reinstall': 'Git plus reinstall' };
const ARM_ORDER: readonly Arm[] = ['slider', 'git', 'git+reinstall'];

/** Every miss of one place: a way of recovering that did not bring a counted wreck back, a failed check, a failed timing. The slider's misses come first. */
function missRows(wrecks: readonly WreckRun[], controls: readonly ControlRun[], timings: readonly TimingRun[]): string[][] {
  const rows: string[][] = [];
  const counted = summarizeWrecks(wrecks).filter((w) => w.counted);
  for (const arm of ARM_ORDER) {
    for (const wreck of counted) {
      const mine = wreck.arms[arm];
      if (mine.runs === 0 || mine.recovered) continue;
      const said = [...new Set(wrecks.filter((r) => r.wreck_id === wreck.wreck_id && r.origin === wreck.origin && r.arm === arm && r.recovered !== true).map((r) => r.verdict_reason).filter((r) => r !== ''))];
      rows.push([`Wreck ${wreck.wreck_id}, ${ARM_WORDS[arm] ?? arm}`, `Recovered in ${mine.recoveredRuns} of ${mine.runs} runs.${mine.erroredRuns > 0 ? ` ${mine.erroredRuns} stopped with an error.` : ''}${said.length ? ` Play-test said: ${said.join(', ')}.` : ''}`]);
    }
  }
  for (const row of controlRows(controls).rows) {
    if (row[3] === 'fail') rows.push([`Check ${row[0] ?? ''}`, `Expected ${row[1] ?? ''}. Got ${row[2] ?? ''}.`]);
  }
  for (const row of timingRows(timings)) {
    if (row.failed > 0) rows.push([`Timing ${row.op}`, `${row.failed} of ${row.runs} attempts failed.`]);
  }
  return rows;
}

function placeOfDot(whereRan: string, holder: string): string {
  if (whereRan === STAND_IN) return STAND_IN;
  return holder.startsWith('guest-') ? 'guest fork' : 'child sprite';
}

/** Builds the whole answer. Every number comes from a file or from the Line database. */
export async function buildProof(world: World): Promise<Proof> {
  const repoDir = resolve(world.env.SANDPIT_EVIDENCE || join(world.repoDir, 'docs', 'evidence'));
  const liveDir = join(world.dataDir, 'evidence');
  // The repository's own folder is named in full; any other folder is shown by file name alone.
  const shownRepo = (name: string): string => (repoDir === join(world.repoDir, 'docs', 'evidence') ? join('docs', 'evidence', name) : name);

  async function load<L>(pattern: RegExp): Promise<Loaded<L>[]> {
    const out: Loaded<L>[] = [];
    for (const [dir, live] of [[repoDir, false], [liveDir, true]] as const) {
      if (live && resolve(dir) === repoDir) continue;
      for (const name of listFiles(dir, pattern)) {
        const shown = live ? `${name} (${LIVE_TAG})` : shownRepo(name);
        try {
          out.push({ file: name, shown, live, lines: parseJsonLines<L>(await readFile(join(dir, name), 'utf8'), name), error: false });
        } catch {
          out.push({ file: name, shown, live, lines: [], error: true });
        }
      }
    }
    return out;
  }
  const has = (name: string): { shown: string; live: boolean } | null => {
    if (existsSync(join(repoDir, name))) return { shown: shownRepo(name), live: false };
    if (existsSync(join(liveDir, name))) return { shown: `${name} (${LIVE_TAG})`, live: true };
    return null;
  };

  const wreckFiles = await load<Record<string, unknown>>(/^wrecks-.+\.jsonl$/u);
  const timingFiles = await load<TimingRun & { where?: string }>(/^timings-.+\.jsonl$/u);
  const controlFiles = await load<ControlRun & { where?: string }>(/^controls\.jsonl$/u);
  const wreckGroups = groups(wreckFiles).map((g) => ({ ...g, lines: wreckLines(g.lines) }));
  const timingGroups = groups(timingFiles);
  const controlGroups = groups(controlFiles);
  const broken = (files: readonly Loaded<unknown>[]): string[] => files.filter((f) => f.error).map((f) => f.shown);

  const sections: ProofSection[] = [];

  // Tables 1 to 4: the wrecks, once for each place.
  const wreckTables: [Table, (g: Group<WreckRun>) => ProofSection][] = [
    [T.outside, (g) => {
      const mine = g.lines.filter((r) => r.origin === 'crew' || r.origin === 'guest');
      if (mine.length === 0) return noData(T.outside, `${g.files.join(', ')} (lines from a second model or from visitors)`, g);
      return section(T.outside, { ...g, lines: mine }, wreckCells(outsideWreckRows(mine)), { counts: runCounts(mine) });
    }],
    [T.ours, (g) => {
      const mine = g.lines.filter((r) => r.origin === 'scripted');
      if (mine.length === 0) return noData(T.ours, `${g.files.join(', ')} (lines from our own list)`, g);
      return section(T.ours, { ...g, lines: mine }, wreckCells(scriptedWreckRows(mine)), { counts: runCounts(mine) });
    }],
    [T.runs, (g) => section(T.runs, g, everyRunRows(g.lines), { counts: runCounts(g.lines), collapsed: true })],
    [T.notBroken, (g) => {
      const left = notBrokenRows(g.lines);
      return section(T.notBroken, g, left.rows, { counts: { wrecks: left.count } });
    }],
  ];
  for (const [table, make] of wreckTables) {
    if (broken(wreckFiles).length > 0) sections.push(unreadable(table, broken(wreckFiles)));
    if (wreckGroups.length === 0 && broken(wreckFiles).length === 0) sections.push(noData(table, 'wrecks-<where>.jsonl'));
    for (const g of wreckGroups) sections.push(make(g));
  }

  // The natural-breakage table, from the Line database, once for each place.
  const gitFile = has('natural.jsonl');
  let gitLines: { dot_id?: unknown; git_recovered?: unknown }[] | null = null;
  if (gitFile) {
    try {
      gitLines = parseJsonLines(await readFile(join(gitFile.live ? liveDir : repoDir, 'natural.jsonl'), 'utf8'), 'natural.jsonl');
    } catch {
      gitLines = null;
    }
  }
  const dotRows = world.db.raw.prepare('SELECT id, game_id, seq, path, works, where_ran, holder_sprite FROM dots ORDER BY id').all() as Record<string, unknown>[];
  const moveRows = world.db.raw.prepare('SELECT id, game_id, from_dot, to_dot, how FROM moves ORDER BY id').all() as Record<string, unknown>[];
  const moves: NaturalMove[] = moveRows.map((r) => ({ id: Number(r.id), gameId: Number(r.game_id), fromDot: r.from_dot === null ? null : Number(r.from_dot), toDot: Number(r.to_dot), how: String(r.how) }));
  const dotsByPlace = new Map<string, NaturalDot[]>();
  for (const r of dotRows) {
    const place = placeOfDot(String(r.where_ran), String(r.holder_sprite));
    const list = dotsByPlace.get(place) ?? [];
    list.push({ id: Number(r.id), gameId: Number(r.game_id), seq: Number(r.seq), path: r.path === null ? null : String(r.path), works: Number(r.works) === 1 });
    dotsByPlace.set(place, list);
  }
  const naturalSections: ProofSection[] = [];
  for (const [place, dots] of [...dotsByPlace].sort((a, b) => placeRank(a[0]) - placeRank(b[0]))) {
    const count = naturalBreakage(dots, moves);
    if (count.builderChanges === 0) continue;
    const brokenIds = new Set(count.breaks.map((b) => b.dotId));
    const tried = (gitLines ?? []).filter((l) => typeof l.dot_id === 'number' && brokenIds.has(l.dot_id) && typeof l.git_recovered === 'boolean');
    const git = tried.length > 0 ? `${tried.filter((l) => l.git_recovered === true).length} of ${tried.length} tried` : 'not run';
    naturalSections.push(section(
      T.natural,
      { where: place, live: true, files: ['line.db', ...(tried.length > 0 && gitFile ? [gitFile.shown] : [])], lines: dots.filter((d) => d.path === 'builder') },
      [[String(count.builderChanges), String(count.broke), String(count.byOrder), String(count.byHand), String(count.byLaterDot), String(count.notRecovered), git]],
      { counts: { builderChanges: count.builderChanges, broke: count.broke, notRecovered: count.notRecovered } },
    ));
  }
  if (naturalSections.length === 0) sections.push(noData(T.natural, 'a change made by the builder on this Line (line.db)'));
  else sections.push(...naturalSections);

  // Table 5: the checks. The newest line of each check, once for each place.
  const controlsFailed: string[] = [];
  const controlTable = (table: Table, only: string | null, waitsFor: string): void => {
    if (broken(controlFiles).length > 0) { sections.push(unreadable(table, broken(controlFiles))); return; }
    const made: ProofSection[] = [];
    for (const g of controlGroups) {
      const lines = only === null ? g.lines : g.lines.filter((l) => l.control === only);
      if (lines.length === 0) continue;
      const reduced = controlRows(lines);
      if (only === null) for (const row of reduced.rows) if (row[3] === 'fail') controlsFailed.push(`${row[0] ?? ''} (${BADGES[g.where] ?? g.where})`);
      made.push(section(table, { ...g, lines }, reduced.rows, { counts: { checks: reduced.rows.length, failed: reduced.rows.filter((r) => r[3] === 'fail').length } }));
    }
    if (made.length === 0) sections.push(noData(table, waitsFor));
    else sections.push(...made);
  };
  controlTable(T.controls, null, 'controls.jsonl');

  // Table 6: the timings, once for each place.
  if (broken(timingFiles).length > 0) sections.push(unreadable(T.timings, broken(timingFiles)));
  if (timingGroups.length === 0 && broken(timingFiles).length === 0) sections.push(noData(T.timings, 'timings-<where>.jsonl'));
  for (const g of timingGroups) {
    const rows = timingRows(g.lines);
    sections.push(section(T.timings, g, timingCells(rows), { counts: { runs: rows.reduce((n, r) => n + r.runs, 0), failed: rows.reduce((n, r) => n + r.failed, 0) } }));
  }

  // Tables whose files have no reducer yet: they wait for their file and show nothing from it.
  const waiting = (table: Table, names: string[], pattern?: RegExp): void => {
    const found = pattern ? [...listFiles(repoDir, pattern).map(shownRepo), ...listFiles(liveDir, pattern).map((n) => `${n} (${LIVE_TAG})`)] : names.map((n) => has(n)?.shown).filter((n): n is string => typeof n === 'string');
    if (found.length === 0) { sections.push(noData(table, names.join(', '))); return; }
    sections.push({
      id: table.key, key: table.key, heading: table.heading, sentence: table.sentence, where: null, whereLabel: null,
      columns: table.columns.map(plain), rows: [], source: { files: found, lines: 0 }, live: false, notRun: true, text: NOT_REDUCED,
    });
  };
  /** A table reduced from one kind of file, once for each place. */
  const reduced = <L extends { where?: unknown }>(table: Table, files: readonly Loaded<L>[], waitsFor: string, make: (g: Group<L>) => ProofSection | null): void => {
    if (broken(files).length > 0) { sections.push(unreadable(table, broken(files))); return; }
    const made = groups(files).map(make).filter((made): made is ProofSection => made !== null);
    if (made.length === 0) sections.push(noData(table, waitsFor));
    else sections.push(...made);
  };
  const plainLine = (g: { where: string }): Partial<ProofSection> => (g.where === STAND_IN ? { standInLine: STAND_IN_PLAIN_LINE } : {});
  // The sentence test and the go-back phrases, with the reducers `pnpm claims` uses.
  const pathFiles = await load<PathRun & { where?: string }>(/^paths\.jsonl$/u);
  const memoryFiles = await load<MemoryRun & { where?: string }>(/^memory\.jsonl$/u);
  reduced(T.paths, pathFiles, 'paths.jsonl', (g) => section(T.paths, g, pathCells(pathRows(g.lines)), {
    counts: { sentences: g.lines.length }, ...plainLine(g),
    ...(g.lines.every((l) => l.model === 'none') ? { sentence: `${T.paths.sentence} ${NO_MODEL_LINE}` } : {}),
  }));
  waiting(T.titles, ['scratch-titles.jsonl']);
  reduced(T.memory, memoryFiles, 'memory.jsonl', (g) => {
    const made = memoryRows(g.lines);
    return section(T.memory, g, memoryCells(made.rows), {
      counts: { reportPhrases: made.reportPhrases, tunePhrases: made.tunePhrases }, ...plainLine(g),
      ...(g.where === STAND_IN ? { sentence: `${T.memory.sentence} ${LOCAL_INDEX_LINE}` } : {}),
    });
  });
  waiting(T.hearing, ['hearing.jsonl']);
  controlTable(T.folder, 'folder-count', 'controls.jsonl (the check folder-count)');
  waiting(T.limits, ['probe-*.json'], /^probe-.+\.json$/u);
  waiting(T.grants, ['probe-setup.json']);
  controlTable(T.notebook, 'notebook-survives', 'controls.jsonl (the check notebook-survives)');

  // Table 16: the two guest counters of the Line database.
  const liveVisits = world.db.kvGet('guest.live');
  const recordings = world.db.kvGet('guest.recording');
  if (liveVisits === null && recordings === null) sections.push(noData(T.visits, 'the counters guest.live and guest.recording (line.db)'));
  else {
    const place = world.where === STAND_IN ? STAND_IN : 'guest fork';
    sections.push(section(T.visits, { where: place, live: true, files: ['line.db'], lines: [liveVisits, recordings].filter((v) => v !== null) }, [[String(Number(liveVisits ?? 0)), String(Number(recordings ?? 0))]]));
  }
  // Cost: sentences that a model was paid for. A run with no model has no cost to show, so it is no data.
  reduced(T.cost, pathFiles, 'paths.jsonl (sentences that used a model)', (g) => {
    const paid = g.lines.filter((l) => typeof l.usd === 'number' && l.usd > 0);
    if (paid.length === 0) return null;
    const days = [...new Set(paid.map((l) => String((l as { ran_at?: unknown }).ran_at ?? '').slice(0, 10)).filter((d) => d !== ''))].sort().join(', ');
    const middle = median(paid.map((l) => l.usd));
    return section(T.cost, { ...g, lines: paid }, [
      ['Model, middle of the changes that used it', middle === null ? 'none' : middle.toFixed(4), 'change', days || 'not stated', 'not stated'],
      ['Model, all the changes that used it', paid.reduce((n, l) => n + l.usd, 0).toFixed(4), `${paid.length} changes`, days || 'not stated', 'not stated'],
    ], { counts: { changes: paid.length }, ...plainLine(g) });
  });

  for (const make of extras) sections.push(...(await make(world)));

  // Table 18: every miss, once for each place.
  const missPlaces = new Map<string, { where: string; live: boolean; wrecks: WreckRun[]; controls: ControlRun[]; timings: TimingRun[]; files: string[] }>();
  const placeOf = (g: { where: string; live: boolean; files: string[] }) => {
    const key = `${g.live ? 1 : 0}\u0000${g.where}`;
    let place = missPlaces.get(key);
    if (!place) missPlaces.set(key, (place = { where: g.where, live: g.live, wrecks: [], controls: [], timings: [], files: [] }));
    for (const f of g.files) if (!place.files.includes(f)) place.files.push(f);
    return place;
  };
  for (const g of wreckGroups) placeOf(g).wrecks.push(...g.lines);
  for (const g of controlGroups) placeOf(g).controls.push(...g.lines);
  for (const g of timingGroups) placeOf(g).timings.push(...g.lines);
  const places = [...missPlaces.values()].sort((a, b) => placeRank(a.where) - placeRank(b.where) || Number(a.live) - Number(b.live));
  if (places.length === 0) sections.push(noData(T.misses, 'wrecks-<where>.jsonl, controls.jsonl, timings-<where>.jsonl'));
  for (const p of places) {
    const rows = missRows(p.wrecks, p.controls, p.timings);
    sections.push(section(T.misses, { where: p.where, live: p.live, files: p.files, lines: [...p.wrecks, ...p.controls, ...p.timings] }, rows, { counts: { misses: rows.length } }));
  }

  const ran = sections.filter((s) => !s.notRun && !s.error && s.where !== null);
  const standInOnly = ran.length > 0 && ran.every((s) => s.where === STAND_IN);
  return {
    gitSha: world.env.SANDPIT_GIT_SHA || null, builtAt: world.env.SANDPIT_BUILT_AT || null,
    standInOnly, banner: standInOnly ? STAND_IN_BANNER : null, controlsFailed, sections, notRun: owedLines(sections),
  };
}

/** Registers `GET /api/proof`. It is public: it shows nothing of a child's line except counts. */
export function proofRoutes(app: Hono, world: World): void {
  app.get('/api/proof', async (c) => {
    try {
      return c.json(await buildProof(world));
    } catch (err) {
      process.stderr.write(`line: the proof tables could not be built: ${err instanceof Error ? `${err.name}: ${err.message.slice(0, 200)}` : 'error'}\n`);
      return c.json({ error: 'proof', text: 'The results could not be read.' }, 500);
    }
  });
}
