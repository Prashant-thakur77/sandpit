// Command line entry for the bench scripts.
//   tsx src/cli.ts wrecks [--origin scripted] [--only <id>] [--runs 3]
//   tsx src/cli.ts controls
//   tsx src/cli.ts timings [--n 100]
//   tsx src/cli.ts paths
//   tsx src/cli.ts memory-line
//   tsx src/cli.ts memory-looks
//   tsx src/cli.ts memory --phrases <file> [--origin outside]
//   tsx src/cli.ts report
// paths, memory-line and memory run a Line of their own on the laptop stand-in with no model,
// in .sandpit/bench/paths/ and .sandpit/bench/memory-line/.
// The driver comes from SANDPIT_DRIVER (default: the laptop stand-in). The stand-in keeps its
// machines in SANDPIT_DATA (default: .sandpit/bench/ in this repository).
// Nothing is written unless bench/RULES.md is committed and unchanged.

import { createOpsLimiter } from '@sandpit/core';
import { createDriverFromEnv } from '@sandpit/drivers';
import type { SpriteDriver } from '@sandpit/drivers';
import { runControls } from './controls.js';
import { existsSync, rmSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { lineDots, resolveScope } from '../../apps/line/src/scope.js';
import { REPO_ROOT, createEvidenceWriter, rulesAreCommitted } from './evidence.js';
import { alreadyRun, lineDataDir, needPitBundle, openBenchLine, readJson } from './line.js';
import { MEMORY_FILE, readPhrases, runMemory } from './memory.js';
import { exportLooks, looksOf, sameLooks } from './looks.js';
import { MEMORY_LINE_DOTS, buildMemoryLine, exportMemoryLine } from './memory-line.js';
import { PATHS_FILE, checkSet, runPaths } from './paths.js';
import type { SentenceSet } from './paths.js';
import { benchDataDir, createPitHooks, pitServiceCommand, waitForRoom } from './pit-hooks.js';
import { loadScriptedWrecks, runWrecks } from './run-wrecks.js';
import { MEMORY_COLUMNS, PATH_COLUMNS, armRunCounts, memoryCells, memoryRows, pathCells, pathRows } from './tables.js';
import { report, textTable } from './report.js';
import { runTimings } from './timings.js';
import type { Origin, Where } from './types.js';

const GOLDEN_SPRITE = 'pit-golden';

function flag(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
}

// The bench line runs on the local driver only (openBenchLine refuses anything else).
const STAND_IN: Where = 'laptop stand-in';
const SETS = join(REPO_ROOT, 'bench', 'sets');
const MEMORY_LINE = 'memory-line';

async function paths(): Promise<number> {
  if (alreadyRun(PATHS_FILE)) {
    console.error(`not running: docs/evidence/${PATHS_FILE} already holds a run. A run is not repeated; see "Runs set aside" in docs/evidence/README.md.`);
    return 2;
  }
  needPitBundle();
  const own = checkSet(readJson<SentenceSet>(join(SETS, 'own-sentences.json')), 'own-sentences.json');
  const outside = checkSet(readJson<SentenceSet>(join(SETS, 'outside-sentences.json')), 'outside-sentences.json');
  // A fresh pit: the folder of an earlier try holds only what this command made.
  const dataDir = lineDataDir('paths');
  rmSync(dataDir, { recursive: true, force: true });
  const world = openBenchLine({ dataDir, alias: 'paths' });
  try {
    const writer = await createEvidenceWriter({ where: STAND_IN, driver: world.driver.kind });
    const lines = await runPaths({
      world,
      writer,
      sets: [{ origin: 'own', sentences: own }, { origin: 'outside', sentences: outside }],
      onLine: (line) => console.log(`${line.sentence_id} ${line.origin} ${line.outcome}${line.category ? ` (${line.category})` : ''}${line.works === null ? '' : line.works ? ' works' : ' broken'} ${line.seconds ?? 'no time'}s${line.error ? ` ${line.error}` : ''}`),
    });
    console.log(`wrote ${lines.length} lines to docs/evidence/${PATHS_FILE} (${STAND_IN}, model: none)`);
    console.log(textTable(PATH_COLUMNS, pathCells(pathRows(lines))));
    return 0;
  } finally {
    await world.close();
  }
}

async function memoryLine(): Promise<number> {
  const dataDir = lineDataDir(MEMORY_LINE);
  if (existsSync(join(dataDir, 'line.db'))) {
    console.error(`not running: the memory line is already at ${dataDir}. Remove that folder to make a new one.`);
    return 2;
  }
  needPitBundle();
  const candidates = readJson<{ sentences: { text: string }[] }>(join(SETS, 'memory-line-sentences.json')).sentences.map((s) => s.text);
  const world = openBenchLine({ dataDir });
  try {
    const result = await buildMemoryLine({ world, candidates, log: (line) => console.log(line) });
    const captions = join(SETS, 'memory-line-captions.json');
    const truth = join(SETS, 'memory-line-truth.json');
    exportMemoryLine(result.dots, captions, truth);
    console.log(`said ${result.said} sentences: ${result.dots.length} working dots, ${result.skipped.length} skipped (${STAND_IN}, model: none)`);
    console.log(`dots with an empty caption: ${result.dots.filter((d) => d.caption === '').length}; with an empty summary: ${result.dots.filter((d) => d.summary === '').length}`);
    console.log(`captions and summaries: ${captions}`);
    console.log(`sentences: ${truth}`);
    console.log(`the line is kept at ${dataDir}`);
    if (result.dots.length < MEMORY_LINE_DOTS) {
      console.error(`the line has ${result.dots.length} working dots, not ${MEMORY_LINE_DOTS}: the candidates ran out`);
      return 1;
    }
    return 0;
  } finally {
    await world.close();
  }
}

/**
 * Writes what each dot of the kept memory line looks like, from the game.json in that dot's own
 * checkpoint. No sentence, summary or caption is read: the dots are named by id alone.
 */
async function memoryLooks(): Promise<number> {
  const dataDir = lineDataDir(MEMORY_LINE);
  if (!existsSync(join(dataDir, 'line.db'))) {
    console.error(`no memory line at ${dataDir}: run "memory-line" first`);
    return 2;
  }
  const wanted = readJson<{ dot: number }[]>(join(SETS, 'memory-line-captions.json')).map((d) => d.dot);
  const world = openBenchLine({ dataDir });
  try {
    const scope = resolveScope(world, 'me');
    if (!scope) throw new Error('the memory line has no game');
    const byId = new Map(lineDots(world, scope).map((d) => [d.id, { id: d.id, holderSprite: d.holderSprite, checkpointId: d.checkpointId }]));
    const missing = wanted.filter((id) => !byId.has(id));
    if (missing.length > 0) throw new Error(`the kept line has no dot ${missing.join(', ')}: it is not the line the captions file was written from`);
    const looks = looksOf(dataDir, wanted.map((id) => byId.get(id)!));
    const out = join(SETS, 'memory-line-looks.json');
    exportLooks(looks, out);
    const same = sameLooks(looks);
    console.log(`wrote what ${looks.length} dots look like to ${out} (${STAND_IN}; from each dot's game.json alone)`);
    console.log(`dots that look the same as an earlier dot: ${same.length}${same.length > 0 ? ` (${same.map((s) => `${s.dot} as ${s.sameAs}`).join(', ')})` : ''}`);
    return 0;
  } finally {
    await world.close();
  }
}

async function memory(args: readonly string[]): Promise<number> {
  const given = flag(args, 'phrases');
  if (!given) {
    console.error('usage: cli.ts memory --phrases <file> [--origin outside]');
    return 2;
  }
  // pnpm runs the script from bench/; a relative path is read from where the command was typed.
  const file = isAbsolute(given) ? given : resolve(process.env.INIT_CWD ?? process.cwd(), given);
  if (!existsSync(file)) {
    console.error(`no phrases file at ${file}`);
    return 2;
  }
  const phrases = readPhrases(readJson<unknown>(file), file);
  const dataDir = lineDataDir(MEMORY_LINE);
  if (!existsSync(join(dataDir, 'line.db'))) {
    console.error(`no memory line at ${dataDir}: run "memory-line" first`);
    return 2;
  }
  if (alreadyRun(MEMORY_FILE)) {
    console.error(`not running: docs/evidence/${MEMORY_FILE} already holds a run. A run is not repeated; see "Runs set aside" in docs/evidence/README.md.`);
    return 2;
  }
  const world = openBenchLine({ dataDir });
  try {
    const scope = resolveScope(world, 'me');
    if (!scope) throw new Error('the memory line has no game');
    const writer = await createEvidenceWriter({ where: STAND_IN, driver: world.driver.kind });
    const lines = await runMemory({ world, scope, phrases, origin: flag(args, 'origin') ?? 'outside', writer });
    const { rows, tunePhrases, reportPhrases } = memoryRows(lines);
    console.log(`wrote ${lines.length} lines to docs/evidence/${MEMORY_FILE} (${STAND_IN}): ${reportPhrases} phrases reported, ${tunePhrases} kept for tuning`);
    console.log(textTable(MEMORY_COLUMNS, memoryCells(rows)));
    return 0;
  } finally {
    await world.close();
  }
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'report') {
    process.stdout.write(await report());
    return 0;
  }
  const own = command === 'paths' || command === 'memory-line' || command === 'memory-looks' || command === 'memory';
  if (!own && command !== 'wrecks' && command !== 'controls' && command !== 'timings') {
    console.error('usage: cli.ts wrecks|controls|timings|paths|memory-line|memory-looks|memory|report [--origin scripted] [--only <id>] [--runs 3] [--n 100] [--phrases <file>]');
    return 2;
  }
  const rules = await rulesAreCommitted();
  if (!rules.ok) {
    console.error(`not running: ${rules.reason}. Commit the rules before any run.`);
    return 2;
  }
  if (command === 'paths') return paths();
  if (command === 'memory-line') return memoryLine();
  if (command === 'memory-looks') return memoryLooks();
  if (command === 'memory') return memory(args);

  const dataDir = benchDataDir(process.env);
  const limiter = createOpsLimiter();
  const driver: SpriteDriver = createDriverFromEnv(
    { ...process.env, SANDPIT_DATA: dataDir },
    { limiter, serviceCommand: pitServiceCommand() },
  );
  const { makeGolden, playtest } = createPitHooks({ dataDir, log: (line) => console.log(line) });
  const where: Where = driver.kind === 'local' ? 'laptop stand-in' : 'wreck fork';
  const writer = await createEvidenceWriter({ where, driver: driver.kind });
  try {
    const golden = await makeGolden(driver, GOLDEN_SPRITE);
    // A slider run needs one restore; the wait for room happens before the recovery clock starts.
    const base = { driver, golden, playtest, origin: 'scripted' as Origin, beforeRecovery: () => waitForRoom(limiter, 1) };

    if (command === 'timings') {
      const n = Number(flag(args, 'n') ?? 100);
      const lines = await runTimings({ driver, golden, playtest, writer, n, beforeOp: () => waitForRoom(limiter, 1) });
      const failed = lines.filter((line) => line.ms === null).length;
      console.log(`wrote ${lines.length} timing lines (${where}); ${failed} failed`);
      return 0;
    }

    // The controls run before every scoring run. If one fails, scoring stops.
    const controls = await runControls({ ...base, writer });
    for (const line of controls.lines) console.log(`${line.pass ? 'pass' : 'FAIL'} ${line.control}: ${line.got}`);
    if (!controls.allPass) {
      console.error('a control failed: not scoring');
      return 1;
    }
    if (command === 'controls') return 0;

    const origin = (flag(args, 'origin') ?? 'scripted') as Origin;
    if (origin !== 'scripted') {
      console.error('only the scripted list is run from here');
      return 2;
    }
    const only = flag(args, 'only');
    const all = loadScriptedWrecks();
    const wrecks = only ? all.filter((wreck) => wreck.id === only) : all;
    if (wrecks.length === 0) {
      console.error(`no wreck with the id ${only}`);
      return 2;
    }
    const runs = Number(flag(args, 'runs') ?? 3);
    const lines = await runWrecks({
      ...base,
      origin,
      wrecks,
      writer,
      runs,
      onLine: (line) =>
        console.log(
          `${line.wreck_id} ${line.arm} run ${line.run}: broke ${line.broke} recovered ${line.recovered} ${line.error ?? line.verdict_reason}`,
        ),
    });
    for (const count of armRunCounts(lines)) {
      console.log(`${count.arm}: recovered ${count.recovered} of ${count.of} runs; ${count.notBroken} not broken; ${count.errored} stopped with an error`);
    }
    return 0;
  } finally {
    await (driver as SpriteDriver & { close?: () => Promise<void> }).close?.();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  },
);
