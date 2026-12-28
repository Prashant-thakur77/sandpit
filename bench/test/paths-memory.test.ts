import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlaytestVerdict, SayEvent } from '@sandpit/core';
import { resolveScope } from '../../apps/line/src/scope.js';
import { REPO_ROOT, createEvidenceWriter, readEvidence } from '../src/evidence.js';
import { alreadyRun, openBenchLine } from '../src/line.js';
import type { World } from '../src/line.js';
import { MEMORY_FILE, readPhrases, runMemory, splitOf } from '../src/memory.js';
import { buildMemoryLine, exportMemoryLine } from '../src/memory-line.js';
import { PATHS_FILE, checkSet, readEvents, runPaths } from '../src/paths.js';
import type { SentenceSet } from '../src/paths.js';
import { pitBundle } from '../src/pit-hooks.js';
import { renderReport } from '../src/report.js';
import { memoryCells, memoryRows, notAChangeRows, pathCells, pathRows } from '../src/tables.js';
import type { MemoryLine, MemoryRun, PathLine, PathRun } from '../src/types.js';

const execFileAsync = promisify(execFile);
const stamp = { ran_at: '2026-12-29T00:00:00.000Z', where: 'laptop stand-in' as const, driver: 'local', git_sha: 'test' };

function path(over: Partial<PathRun>): PathLine {
  return { sentence_id: 'x', origin: 'own', size: 'small', path: null, works: null, seconds: 1, usd: 0, outcome: 'needs-helper', model: 'none', ...over, ...stamp };
}
function search(over: Partial<MemoryRun>): MemoryLine {
  return { phrase_id: '1', origin: 'outside', mode: 'fused', split: 'report', right_dot: 5, rank_of_right: null, decision: 'none', jumped: false, jumped_right: false, right_is_current: false, ...over, ...stamp };
}

describe('reading the Line\'s events for one sentence', () => {
  const NO_MODEL = 'I need my helper for that.';
  const dot = (works: boolean, p: 'rule' | 'quick'): SayEvent => ({ type: 'dot', dot: { id: 2, path: p, works } as never });
  it('a dot made by the rule path is "rule", working or broken as the play-test said', () => {
    expect(readEvents([{ type: 'heard', text: 'a' }, { type: 'sorted', as: 'change', why: 'w' }, dot(true, 'rule'), { type: 'done' }], NO_MODEL)).toEqual({ outcome: 'rule', path: 'rule', works: true });
    expect(readEvents([{ type: 'sorted', as: 'change', why: 'w' }, dot(false, 'rule'), { type: 'error', childText: 'broken' }], NO_MODEL)).toEqual({ outcome: 'rule', path: 'rule', works: false });
  });
  it('no rule and no model is "needs-helper"; a rule that declined is "rule-said-no"', () => {
    expect(readEvents([{ type: 'sorted', as: 'change', why: 'w' }, { type: 'error', childText: NO_MODEL }], NO_MODEL).outcome).toBe('needs-helper');
    expect(readEvents([{ type: 'sorted', as: 'change', why: 'w' }, { type: 'error', childText: 'There is no dragon.' }], NO_MODEL)).toMatchObject({ outcome: 'rule-said-no', said: 'There is no dragon.' });
  });
  it('the filter is "refused", an unsure sorter is "review", another category is "not-a-change"', () => {
    expect(readEvents([{ type: 'heard', text: '...' }, { type: 'refused', why: 'no' }], NO_MODEL).outcome).toBe('refused');
    expect(readEvents([{ type: 'heard', text: 'a' }, { type: 'review', question: 'q', options: [] }], NO_MODEL).outcome).toBe('review');
    expect(readEvents([{ type: 'sorted', as: 'not-a-game-thing', why: 'w' }, { type: 'refused', why: 'no' }], NO_MODEL)).toMatchObject({ outcome: 'not-a-change', category: 'not-a-game-thing' });
    expect(readEvents([{ type: 'sorted', as: 'later', why: 'w' }, { type: 'parked', id: 1 }], NO_MODEL)).toMatchObject({ outcome: 'not-a-change', category: 'later' });
  });
  it('nothing the Line can be read from is an error', () => {
    expect(readEvents([{ type: 'done' }], NO_MODEL).outcome).toBe('error');
  });
});

describe('the paths rows', () => {
  const lines = [
    path({ sentence_id: 'b1', outcome: 'rule', path: 'rule', works: true, seconds: 2 }),
    path({ sentence_id: 'b2', outcome: 'rule', path: 'rule', works: false, seconds: 4 }),
    path({ sentence_id: 'b3', outcome: 'needs-helper', seconds: 0.5 }),
    path({ sentence_id: 'o1', origin: 'outside', outcome: 'rule', path: 'rule', works: true, seconds: 3 }),
    path({ sentence_id: 'o2', origin: 'outside', outcome: 'needs-helper', seconds: 0.1 }),
    path({ sentence_id: 'o3', origin: 'outside', outcome: 'not-a-change', category: 'drawing', seconds: 0.2 }),
    path({ sentence_id: 'o4', origin: 'outside', outcome: 'review', seconds: 0.3 }),
    path({ sentence_id: 'o5', origin: 'outside', outcome: 'error', seconds: null, error: 'the fork could not be made' }),
  ];
  it('counts each origin by itself and never adds them', () => {
    const [own, outside] = pathRows(lines);
    expect(own).toMatchObject({ origin: 'own', sentences: 3, ruleWorks: 1, ruleMedianSeconds: 3, medianSeconds: 2 });
    expect(own!.outcomes).toMatchObject({ rule: 2, 'needs-helper': 1, review: 0 });
    expect(outside).toMatchObject({ origin: 'outside', sentences: 5, ruleWorks: 1, ruleMedianSeconds: 3 });
    expect(outside!.outcomes).toMatchObject({ rule: 1, 'needs-helper': 1, 'not-a-change': 1, review: 1, error: 1 });
    // The errored sentence has no time and is left out of the middle time, not out of the count.
    expect(outside!.medianSeconds).toBeCloseTo(0.25);
  });
  it('gives the cells as counts of the sentences said', () => {
    expect(pathCells(pathRows(lines))).toEqual([
      ['us', '3', '2 of 3', '1 of 2', '1', '0', '0', '0', '0', '0', '3.00', '2.00'],
      ['an outside writer', '5', '1 of 5', '1 of 1', '1', '0', '0', '1', '1', '1', '3.00', '0.25'],
    ]);
    expect(notAChangeRows(lines)).toEqual([['an outside writer', 'drawing', '1']]);
  });
  it('an origin with no rule dot has no rule time', () => {
    expect(pathCells(pathRows([path({ origin: 'outside' })]))[0]!.slice(2, 4)).toEqual(['0 of 1', '0 of 0']);
    expect(pathRows([path({ origin: 'outside' })])[0]!.ruleMedianSeconds).toBeNull();
    expect(pathRows([])).toEqual([]);
  });
});

describe('the memory rows', () => {
  const lines = [
    search({ phrase_id: '1', rank_of_right: 1, decision: 'jump', jumped: true, jumped_right: true }),
    search({ phrase_id: '3', rank_of_right: 2, decision: 'jump', jumped: true, jumped_right: false }),
    search({ phrase_id: '5', rank_of_right: 4, decision: 'review' }),
    search({ phrase_id: '7', rank_of_right: null, decision: 'none' }),
    search({ phrase_id: '9', error: 'the search failed' }),
    search({ phrase_id: '1', mode: 'keyword', rank_of_right: 1, decision: 'review' }),
    search({ phrase_id: '2', split: 'tune', rank_of_right: 1, decision: 'jump', jumped: true, jumped_right: true }),
    search({ phrase_id: '2', split: 'tune', mode: 'keyword', rank_of_right: 1, decision: 'jump', jumped: true, jumped_right: true }),
  ];
  it('scores the reported half only, one row per way of searching', () => {
    const { rows, tunePhrases, reportPhrases } = memoryRows(lines);
    expect(tunePhrases).toBe(1);
    expect(reportPhrases).toBe(5);
    expect(rows).toEqual([
      { mode: 'fused', phrases: 5, rankOne: 1, inShownThree: 2, jumped: 2, jumpedWrong: 1, none: 1, errored: 1 },
      { mode: 'keyword', phrases: 1, rankOne: 1, inShownThree: 1, jumped: 0, jumpedWrong: 0, none: 0, errored: 0 },
    ]);
    expect(memoryCells(rows)[0]).toEqual(['All together (fused)', '5', '1 of 5', '2 of 5', '2 of 5', '1 of 5', '1 of 5', '1']);
  });
  it('the split is by number in order of arrival: even numbers tune, odd numbers are reported', () => {
    expect([1, 2, 3, 4].map(splitOf)).toEqual(['report', 'tune', 'report', 'tune']);
  });
});

describe('the report', () => {
  it('prints the paths and memory tables under where they ran, and says not run when there are none', () => {
    const text = renderReport({ wrecks: [], timings: [], controls: [], paths: [path({ outcome: 'rule', path: 'rule', works: true })], memory: [] });
    expect(text).toContain('== Where it ran: laptop stand-in ==');
    expect(text).toContain('Paths (model: none): 1 sentences');
    expect(text).toContain('1 of 1');
    expect(text).toContain('Memory: Not run yet.');
    const both = renderReport({ wrecks: [], timings: [], controls: [], memory: [search({ rank_of_right: 1 })] });
    expect(both).toContain('Memory: 1 phrases reported, 0 kept for tuning');
    expect(both).toContain('Paths: Not run yet.');
    expect(both).not.toMatch(/\u2014|\p{Extended_Pictographic}/u);
  });
});

describe('the sets', () => {
  const read = (name: string) => JSON.parse(readFileSync(join(REPO_ROOT, 'bench', 'sets', name), 'utf8')) as SentenceSet;
  it('our own set has 20 sentences and says who wrote it; the outside set has 40', () => {
    const own = read('own-sentences.json');
    expect(own.written_by).toBe('the builders');
    expect(checkSet(own, 'own')).toHaveLength(20);
    expect(checkSet(read('outside-sentences.json'), 'outside')).toHaveLength(40);
  });
  it('no id is in both sets, and a set with a repeated id is refused', () => {
    const ids = [...read('own-sentences.json').sentences, ...read('outside-sentences.json').sentences].map((s) => s.id);
    expect(new Set(ids).size).toBe(60);
    expect(() => checkSet({ written_by: 'x', sentences: [{ id: 'a', text: 't', size: 's' }, { id: 'a', text: 'u', size: 's' }] }, 'twice')).toThrow(/twice/);
  });
  it('the memory line has more candidates than dots wanted, none said twice', () => {
    const texts = (JSON.parse(readFileSync(join(REPO_ROOT, 'bench', 'sets', 'memory-line-sentences.json'), 'utf8')) as { sentences: { text: string }[] }).sentences.map((s) => s.text);
    expect(texts.length).toBeGreaterThan(40);
    expect(new Set(texts).size).toBe(texts.length);
  });
});

describe('phrases files', () => {
  const fixture = join(REPO_ROOT, 'bench', 'test', 'fixtures', 'phrases.json');
  it('reads a list or an object with the list under "phrases"', () => {
    expect(readPhrases(JSON.parse(readFileSync(fixture, 'utf8')))).toHaveLength(4);
    expect(readPhrases([{ id: 1, text: 'the pink one', dot: 2 }])).toEqual([{ id: 1, text: 'the pink one', dot: 2 }]);
  });
  it('refuses a phrase with no dot, and a repeated id', () => {
    expect(() => readPhrases([{ id: 1, text: 'x' }])).toThrow(/needs an id, a text and a dot/);
    expect(() => readPhrases([{ id: 1, text: 'x', dot: 2 }, { id: 1, text: 'y', dot: 3 }])).toThrow(/twice/);
    expect(() => readPhrases({})).toThrow(/no phrases/);
  });
});

describe('the memory run on a small line', () => {
  let dir: string;
  let world: World;
  let lines: MemoryLine[];
  const VERDICT: PlaytestVerdict = { works: true, reason: 'ok', detail: '', movedPx: 10, hashChanges: 10, ms: 1, checkedBuild: true };
  const SAID: [string, string][] = [
    ['a cat game', 'A new game.'],
    ['make the sky pink', 'The sky changed from blue to pink.'],
    ['make the cat purple', 'The cat changed from orange to purple.'],
    ['make the ground green', 'The ground changed from brown to green.'],
    ['add three coins', 'Three coins were added.'],
  ];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'bench-memory-'));
    world = openBenchLine({ dataDir: join(dir, 'line') });
    const { db } = world;
    const game = db.insertGame({ alias: 'sample', name: 'Cat Game', sprite: 'pit-sample', createdAt: world.now() });
    for (const [i, [sentence, summary]] of SAID.entries()) {
      const id = db.nextDotId();
      db.insertDot({
        id, gameId: game.id, seq: i + 1, kind: i === 0 ? 'start' : 'change', sentence, path: i === 0 ? null : 'rule', summary, works: true, verdict: VERDICT,
        holderSprite: game.sprite, checkpointId: `d${id}`, scope: 'machine', parentDot: i === 0 ? null : id - 1, createdAt: world.now(), msTotal: 1, usd: 0, steps: [], color: '#000000', whereRan: 'laptop stand-in',
      });
      db.setGame(game.id, { currentDot: id });
      await world.connectors.memory.upsert('sample', { id: `sample-${id}`, dotId: id, sentence, summary, caption: '', sprite: game.sprite, checkpoint: `d${id}`, game: game.name, at: world.now() });
    }
    const scope = resolveScope(world, 'me');
    if (!scope) throw new Error('no scope');
    const writer = await createEvidenceWriter({ where: 'laptop stand-in', driver: 'local', dir: join(dir, 'evidence'), gitSha: 'test' });
    const phrases = readPhrases(JSON.parse(readFileSync(join(REPO_ROOT, 'bench', 'test', 'fixtures', 'phrases.json'), 'utf8')));
    lines = await runMemory({ world, scope, phrases, origin: 'fixture', writer });
  });
  afterAll(async () => {
    await world.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes one stamped line for every phrase and way of searching, split before any search', async () => {
    expect(lines).toHaveLength(12);
    expect(await readEvidence(MEMORY_FILE, join(dir, 'evidence'))).toHaveLength(12);
    expect(alreadyRun(MEMORY_FILE, join(dir, 'evidence'))).toBe(true);
    expect(alreadyRun(PATHS_FILE, join(dir, 'evidence'))).toBe(false);
    for (const line of lines) {
      expect(line).toMatchObject({ where: 'laptop stand-in', driver: 'local', origin: 'fixture' });
      expect(line.split).toBe(line.phrase_id === 'f1' || line.phrase_id === 'f3' ? 'report' : 'tune');
    }
  });
  it('finds the purple cat first in every way of searching, and never goes to a wrong dot for it', () => {
    for (const mode of ['fused', 'keyword', 'dense']) {
      const line = lines.find((l) => l.phrase_id === 'f1' && l.mode === mode)!;
      expect(line).toMatchObject({ right_dot: 3, rank_of_right: 1, right_is_current: false });
      expect(line.jumped_right).toBe(line.jumped);
    }
  });
  it('something never made is not a jump in the fused search, and has no keyword hit', () => {
    expect(lines.find((line) => line.phrase_id === 'f3' && line.mode === 'fused')).toMatchObject({ jumped: false });
    expect(lines.find((line) => line.phrase_id === 'f3' && line.mode === 'keyword')).toMatchObject({ rank_of_right: null, decision: 'none' });
  });
  it('feeds the table of the reported half', () => {
    const { rows, tunePhrases, reportPhrases } = memoryRows(lines);
    expect([tunePhrases, reportPhrases]).toEqual([2, 2]);
    expect(rows.map((row) => [row.mode, row.phrases])).toEqual([['fused', 2], ['keyword', 2], ['dense', 2]]);
  });
});

const hasBundle = existsSync(pitBundle());

describe.skipIf(!hasBundle)('the paths run and the memory line on a real local pit', () => {
  let dir: string;
  let world: World;
  let lines: PathLine[];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'bench-paths-'));
    world = openBenchLine({ dataDir: join(dir, 'line') });
    const writer = await createEvidenceWriter({ where: 'laptop stand-in', driver: 'local', dir: join(dir, 'evidence'), gitSha: 'test' });
    lines = await runPaths({
      world,
      writer,
      sets: [
        { origin: 'own', sentences: [{ id: 't1', text: 'make the sky pink', size: 'small' }] },
        { origin: 'outside', sentences: [{ id: 't2', text: 'i want double jump', size: 'big' }, { id: 't3', text: 'make the sky pink', size: 'small' }] },
      ],
    });
  }, 600_000);
  afterAll(async () => {
    await world.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('a sentence the rules know makes a working rule dot, with a time and no cost', () => {
    expect(lines[0]).toMatchObject({ sentence_id: 't1', origin: 'own', outcome: 'rule', path: 'rule', works: true, usd: 0, model: 'none', where: 'laptop stand-in' });
    expect(lines[0]!.seconds).toBeGreaterThan(0);
  });
  it('a sentence no rule knows makes no dot when no model is set', () => {
    expect(lines[1]).toMatchObject({ sentence_id: 't2', origin: 'outside', path: null, works: null });
    expect(['needs-helper', 'review']).toContain(lines[1]!.outcome);
  });
  it('every sentence starts from the clean game: the same sentence works again on the next fork', () => {
    expect(lines[2]).toMatchObject({ sentence_id: 't3', outcome: 'rule', works: true });
  });
  it('writes the lines and destroys every fork', async () => {
    expect(await readEvidence(PATHS_FILE, join(dir, 'evidence'))).toHaveLength(3);
    expect(lines.map((line) => line.cleanup_error)).toEqual([undefined, undefined, undefined]);
    for (const id of ['t1', 't2', 't3']) expect(await world.driver.get(`wreck-paths-${id}`)).toBeNull();
    expect(await world.driver.get(world.pitName())).not.toBeNull();
  });
  it('the memory line keeps working rule dots and exports captions without the sentences', async () => {
    const result = await buildMemoryLine({ world, candidates: ['make the sky pink', 'i want double jump', 'make the cat purple', 'add three coins'], want: 2 });
    expect(result.dots.map((d) => d.sentence)).toEqual(['make the sky pink', 'make the cat purple']);
    expect(result.skipped).toHaveLength(1);
    expect(result.said).toBe(3);
    const captions = join(dir, 'out', 'captions.json');
    const truth = join(dir, 'out', 'truth.json');
    exportMemoryLine(result.dots, captions, truth);
    const shown = readFileSync(captions, 'utf8');
    expect(shown).not.toContain('make the sky pink');
    expect(JSON.parse(shown)).toEqual(result.dots.map((d) => ({ dot: d.dot, caption: d.caption, summary: d.summary })));
    expect(JSON.parse(readFileSync(truth, 'utf8'))).toEqual(result.dots.map((d) => ({ dot: d.dot, sentence: d.sentence })));
    for (const d of result.dots) expect(d.summary).not.toBe('');
  }, 300_000);
});

describe('the command line', () => {
  const cli = join(REPO_ROOT, 'bench', 'src', 'cli.ts');
  const run = async (args: string[]) => {
    try {
      const done = await execFileAsync('pnpm', ['exec', 'tsx', cli, ...args], { cwd: join(REPO_ROOT, 'bench'), timeout: 60_000 });
      return { code: 0, text: `${done.stdout}${done.stderr}` };
    } catch (err) {
      const failed = err as { code?: number; stdout?: string; stderr?: string };
      return { code: failed.code ?? -1, text: `${failed.stdout ?? ''}${failed.stderr ?? ''}` };
    }
  };
  it('has a script for each new command', () => {
    const scripts = (JSON.parse(readFileSync(join(REPO_ROOT, 'bench', 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts).toMatchObject({ paths: 'tsx src/cli.ts paths', 'memory-line': 'tsx src/cli.ts memory-line', memory: 'tsx src/cli.ts memory' });
  });
  it('names the new commands in its usage and exits 2 for an unknown one', async () => {
    const out = await run(['nonsense']);
    expect(out.code).toBe(2);
    expect(out.text).toContain('paths|memory-line|memory');
  }, 90_000);
  it('memory with a phrases file that is not there exits 2 and writes nothing', async () => {
    const out = await run(['memory', '--phrases', join(tmpdir(), 'no-such-phrases.json')]);
    expect(out.code).toBe(2);
    expect(out.text).toMatch(/no phrases file|not running/);
  }, 90_000);
});
