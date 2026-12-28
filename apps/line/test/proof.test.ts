// `GET /api/proof`: tables reduced from hand-made evidence files, the empty folder, and the shape over the real files.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { addProofSections } from '../src/index.js';
import type { Proof, ProofSection } from '../src/index.js';
import { cleanTemp, get, makeLine, tempData } from './helpers.js';
import type { TestLine } from './helpers.js';

const STAND_IN_LINE = 'This ran on a laptop, with folders standing in for Sprites. It shows where git stops. It says nothing about Sprites.';
const STAND_IN_PLAIN_LINE = 'This ran on a laptop, with folders standing in for Sprites. It says nothing about Sprites.';
const lines: TestLine[] = [];

async function lineOver(evidence: string | null): Promise<TestLine> {
  const t = await makeLine('proof', { pit: false, needMb: 20, env: evidence === null ? {} : { SANDPIT_EVIDENCE: evidence } });
  lines.push(t);
  return t;
}
async function proof(t: TestLine): Promise<Proof> {
  const res = await get(t.app, '/api/proof');
  expect(res.status).toBe(200);
  return (await res.json()) as Proof;
}
function jsonl(dir: string, name: string, rows: Record<string, unknown>[]): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
const stamp = (where: string) => ({ ran_at: '2026-12-28T10:00:00.000Z', where, driver: where === 'laptop stand-in' ? 'local' : 'sprites', git_sha: 'abc' });
const ARMS = ['slider', 'git', 'git+reinstall'] as const;
/** Nine runs of one wreck: `broke` in every run, recovered as the map says for each arm's three runs. */
function wreck(id: string, origin: string, kind: string, where: string, recovered: Record<string, boolean[]>, broke: boolean[] = Array<boolean>(9).fill(true)): Record<string, unknown>[] {
  return ARMS.flatMap((arm, a) => [1, 2, 3].map((run, i) => {
    const b = broke[a * 3 + i] ?? true;
    return { wreck_id: id, origin, kind, arm, run, broke: b, recovered: b ? recovered[arm]?.[i] ?? false : null, seconds: b ? 0.5 : null, verdict_reason: b && !(recovered[arm]?.[i] ?? false) ? 'no-game' : 'ok', ...stamp(where) };
  }));
}
const of = (p: Proof, key: string): ProofSection[] => p.sections.filter((s) => s.key === key);

afterAll(async () => {
  for (const t of lines) await t.close();
  cleanTemp();
});

describe('/api/proof with an empty evidence folder', () => {
  it('says no data yet in every section, with the file each one waits for', async () => {
    const dir = tempData('proof-empty', 1);
    const p = await proof(await lineOver(dir));
    expect(Object.keys(p).sort()).toEqual(['banner', 'builtAt', 'controlsFailed', 'gitSha', 'notRun', 'sections', 'standInOnly']);
    expect(p.standInOnly).toBe(false);
    expect(p.banner).toBeNull();
    expect(p.sections.length).toBeGreaterThanOrEqual(17);
    for (const s of p.sections) {
      expect(s, s.id).toMatchObject({ noData: true, text: 'No data yet', notRun: true, rows: [] });
      expect(typeof s.waitsFor, s.id).toBe('string');
      expect(s.waitsFor, s.id).not.toBe('');
    }
    expect(of(p, 'wrecks-outside')[0]?.waitsFor).toBe('wrecks-<where>.jsonl');
    expect(of(p, 'controls')[0]?.waitsFor).toBe('controls.jsonl');
    expect(of(p, 'timings')[0]?.waitsFor).toBe('timings-<where>.jsonl');
    expect(of(p, 'natural')).toHaveLength(1);
    // The nights table is added by the night work: with no job run yet it says so.
    expect(of(p, 'nights')).toHaveLength(1);
    expect(of(p, 'nights')[0]).toMatchObject({ noData: true, text: 'No data yet' });
  });
});

describe('/api/proof over hand-made files', () => {
  const dir = tempData('proof-made', 1);
  let t: TestLine;
  let p: Proof;

  it('reads the folder', async () => {
    jsonl(dir, 'wrecks-laptop-stand-in.jsonl', [
      ...wreck('packages-gone', 'scripted', 'packages', 'laptop stand-in', { slider: [true, true, true], git: [false, false, false], 'git+reinstall': [true, true, false] }),
      ...wreck('sometimes', 'scripted', 'disk', 'laptop stand-in', {}, [true, true, true, true, true, true, false, false, false]),
    ]);
    jsonl(dir, 'wrecks-wreck-fork.jsonl', [
      ...wreck('crew-1', 'crew', 'tools', 'wreck fork', { slider: [true, true, true], git: [true, true, true], 'git+reinstall': [true, true, true] }),
      { wreck_id: 'crew-2', origin: 'crew', kind: 'tools', arm: 'slider', run: 1, broke: null, recovered: null, seconds: null, verdict_reason: 'threw', error: 'the fork could not be made', ...stamp('wreck fork') },
    ]);
    jsonl(dir, 'controls.jsonl', [
      { control: 'noop-wreck', expected: '0 broken', got: '1 broken', pass: false, ...stamp('laptop stand-in') },
      { control: 'noop-wreck', expected: '0 broken', got: '0 broken', pass: true, ...stamp('laptop stand-in') },
      { control: 'folder-count', expected: 'ok', got: 'ok', pass: true, ...stamp('laptop stand-in') },
    ]);
    jsonl(dir, 'timings-laptop-stand-in.jsonl', [
      ...[1000, 2000, 3000].map((ms) => ({ op: 'restore', ms, ...stamp('laptop stand-in') })),
      { op: 'restore', ms: null, error: 'timed out', ...stamp('laptop stand-in') },
    ]);
    t = await lineOver(dir);
    // A visitor's wreck, as the guest page writes it: live, and with no run number or time.
    jsonl(join(t.dataDir, 'evidence'), 'wrecks-guest.jsonl', [
      { ran_at: '2026-12-28T11:00:00.000Z', where: 'laptop stand-in', driver: 'local', origin: 'guest', wreck_id: 'everything', kind: 'scripted', arm: 'slider', broke: true, recovered: null, verdict_reason: 'no-game' },
    ]);
    p = await proof(t);
    expect(p.sections.length).toBeGreaterThan(17);
  });

  it('repeats a table for each place, real Sprites before the stand-in, and never adds them together', () => {
    const ours = of(p, 'wrecks-ours');
    expect(ours.map((s) => [s.where, s.live])).toEqual([['wreck fork', false], ['laptop stand-in', false], ['laptop stand-in', true]]);
    const standIn = ours[1] as ProofSection;
    expect(standIn.heading).toBe('Wrecks undone: wrecks we wrote');
    expect(standIn.sentence).toBe('Our own list. We wrote the list and the check, so read this as a map of where each way of recovering stops.');
    expect(standIn.columns).toEqual(['Kind of wreck', 'Wrecks', 'Slider', 'Git alone', 'Git plus reinstall']);
    expect(standIn.rows).toEqual([['packages', '1', '1 of 1', '0 of 1', '0 of 1'], ['All kinds', '1', '1 of 1', '0 of 1', '0 of 1']]);
    expect(standIn).toMatchObject({ whereLabel: 'laptop stand-in', standInLine: STAND_IN_LINE, notRun: false, live: false });
    expect(standIn.source).toEqual({ files: ['wrecks-laptop-stand-in.jsonl'], lines: 18 });
    expect(standIn.counts).toEqual({ runs: 18, notBroken: 3, errored: 0, notTried: 0 });
    // The fork has no wreck of ours, and the stand-in has none from outside: each says so and names its file.
    expect(ours[0]).toMatchObject({ noData: true, text: 'No data yet', waitsFor: 'wrecks-wreck-fork.jsonl (lines from our own list)' });
    const outside = of(p, 'wrecks-outside');
    expect(outside[0]).toMatchObject({ where: 'wreck fork', whereLabel: 'wreck fork', rows: [['tools', '1', '1 of 1', '1 of 1', '1 of 1'], ['All kinds', '1', '1 of 1', '1 of 1', '1 of 1']] });
    expect(outside[0]?.standInLine).toBeUndefined();
    expect(outside[0]?.counts).toMatchObject({ runs: 10, errored: 1 });
    expect(outside[1]).toMatchObject({ where: 'laptop stand-in', live: false, noData: true });
  });

  it('tags live files and reads a visitor line that has no run number', () => {
    const live = of(p, 'every-run').find((s) => s.live) as ProofSection;
    expect(live).toMatchObject({ where: 'laptop stand-in', liveTag: 'live, not yet in the repository', collapsed: true });
    expect(live.rows).toEqual([['everything', 'a visitor', 'scripted', 'Slider', '1', 'yes', 'not tried', '', 'no-game']]);
    expect(live.source.files).toEqual(['wrecks-guest.jsonl (live, not yet in the repository)']);
    expect(of(p, 'every-run').find((s) => s.where === 'laptop stand-in' && !s.live)?.rows).toHaveLength(18);
  });

  it('lists the wreck that broke the game in some runs, apart from the counts', () => {
    const left = of(p, 'not-broken').find((s) => s.where === 'laptop stand-in' && !s.live) as ProofSection;
    expect(left.heading).not.toMatch(/\bonly\b/iu);
    expect(left.rows).toEqual([['sometimes', 'us', '6 of 9', 'The game broke in some runs and not in others.']]);
    expect(left.counts).toEqual({ wrecks: 1 });
  });

  it('shows the newest line of each check, and the timings with failures counted', () => {
    const checks = of(p, 'controls');
    expect(checks).toHaveLength(1);
    expect(checks[0]?.rows).toEqual([['noop-wreck', '0 broken', '0 broken', 'pass'], ['folder-count', 'ok', 'ok', 'pass']]);
    expect(p.controlsFailed).toEqual([]);
    expect(of(p, 'folder')[0]?.rows).toEqual([['folder-count', 'ok', 'ok', 'pass']]);
    expect(of(p, 'notebook')[0]).toMatchObject({ noData: true, waitsFor: 'controls.jsonl (the check notebook-survives)' });
    const timed = of(p, 'timings');
    expect(timed).toHaveLength(1);
    expect(timed[0]?.sentence).toBe('Timed by us. Each row says how many times.');
    expect(timed[0]?.rows).toEqual([['restore', '4', '2.00', '3.00', '3.00', '1']]);
    expect(timed[0]?.counts).toEqual({ runs: 4, failed: 1 });
  });

  it('lists every miss for each place, the slider first', () => {
    const misses = of(p, 'misses').find((s) => s.where === 'laptop stand-in' && !s.live) as ProofSection;
    expect(misses.rows).toEqual([
      ['Wreck packages-gone, Git alone', 'Recovered in 0 of 3 runs. Play-test said: no-game.'],
      ['Wreck packages-gone, Git plus reinstall', 'Recovered in 2 of 3 runs. Play-test said: no-game.'],
      ['Timing restore', '1 of 4 attempts failed.'],
    ]);
    expect(of(p, 'misses').find((s) => s.where === 'wreck fork')?.rows).toEqual([]);
  });

  it('is not stand-in alone when a real place has data, and carries no forbidden word', () => {
    expect(p.standInOnly).toBe(false);
    expect(p.banner).toBeNull();
    for (const s of p.sections) {
      expect(`${s.heading} ${s.sentence} ${s.columns.join(' ')} ${s.rows.flat().join(' ')}`, s.id).not.toMatch(/\b(first|only|unbreakable)\b|safe for kids|\u2014/iu);
      expect(new Set(p.sections.map((x) => x.id)).size).toBe(p.sections.length);
    }
  });

  it('counts natural breakage from the Line database, and keeps the git column at not run', async () => {
    const { db } = t.world;
    const game = db.insertGame({ alias: 'sample', name: 'Cat', sprite: 'pit-sample', createdAt: t.world.now() });
    const verdict = { works: true, reason: 'ok', movedPx: 1, hashChanges: 1, ms: 1, checkedBuild: true } as const;
    const dot = (id: number, path: 'rule' | 'builder' | null, works: boolean): void => {
      db.insertDot({ id, gameId: game.id, seq: id, kind: path === null ? 'start' : 'change', sentence: 's', path, summary: '', works, verdict: { ...verdict, works }, holderSprite: 'pit-sample', checkpointId: `d${id}`, scope: 'machine', parentDot: id > 1 ? id - 1 : null, createdAt: t.world.now(), msTotal: 1, usd: 0, steps: [], color: '#888888', whereRan: 'laptop stand-in' });
    };
    dot(1, null, true); dot(2, 'builder', false); dot(3, 'builder', false); dot(4, 'builder', true); dot(5, 'rule', false); dot(6, 'builder', false);
    const back = (fromDot: number, how: 'order' | 'pull'): void => {
      db.insertMove({ gameId: game.id, at: t.world.now(), fromDot, toDot: 1, how, ms: 5, bootBefore: 'a', bootAfter: 'b', aheadSprite: null, checkpointId: 'd1', notebookBefore: 'h', notebookAfter: 'h', kept: [], whereRan: 'laptop stand-in' });
    };
    back(2, 'order'); back(3, 'pull');
    const natural = of(await proof(t), 'natural');
    expect(natural).toHaveLength(1);
    expect(natural[0]).toMatchObject({ where: 'laptop stand-in', live: true, standInLine: STAND_IN_LINE });
    expect(natural[0]?.columns).toHaveLength(7);
    expect(natural[0]?.rows).toEqual([['4', '3', '1', '1', '0', '1', 'not run']]);
    // An evidence file gives the git column.
    jsonl(dir, 'natural.jsonl', [{ dot_id: 2, git_recovered: false, ...stamp('laptop stand-in') }, { dot_id: 3, git_recovered: true, ...stamp('laptop stand-in') }]);
    expect(of(await proof(t), 'natural')[0]?.rows[0]?.[6]).toBe('1 of 2 tried');
  });

  it('places sections added from elsewhere before the misses', async () => {
    addProofSections((world) => (world === t.world ? [{ id: 'added', key: 'added', heading: 'Added', sentence: 'An added table.', where: null, whereLabel: null, columns: ['A'], rows: [], source: { files: [], lines: 0 }, live: true, notRun: true, noData: true, text: 'No data yet', waitsFor: 'x' }] : []));
    const keys = (await proof(t)).sections.map((s) => s.key);
    expect(keys.indexOf('added')).toBeGreaterThan(keys.indexOf('cost'));
    expect(keys.indexOf('added')).toBeLessThan(keys.indexOf('misses'));
  });
});

describe('/api/proof with the stand-in alone, and with a broken file', () => {
  it('raises the stand-in banner', async () => {
    const dir = tempData('proof-standin', 1);
    jsonl(dir, 'timings-laptop-stand-in.jsonl', [{ op: 'checkpoint', ms: 40, ...stamp('laptop stand-in') }]);
    const p = await proof(await lineOver(dir));
    expect(p.standInOnly).toBe(true);
    expect(p.banner).toBe('Everything on this page so far ran on a laptop stand-in.');
  });

  it('shows nothing from a file with a line that is not valid', async () => {
    const dir = tempData('proof-bad', 1);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'controls.jsonl'), '{"control":"a","expected":"1","got":"1","pass":true,"where":"laptop stand-in"}\nnot json\n');
    const p = await proof(await lineOver(dir));
    const checks = of(p, 'controls');
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ error: 'The results file could not be read', rows: [] });
  });
});

describe('/api/proof: the sentence test, the go-back phrases, cost and what is owed', () => {
  const path = (id: string, origin: string, outcome: string, seconds: number, where: string, more: Record<string, unknown> = {}) => ({ sentence_id: id, origin, size: 'small', path: outcome === 'rule' ? 'rule' : null, works: outcome === 'rule' ? true : null, seconds, usd: 0, outcome, model: 'none', ...stamp(where), ...more });
  const phrase = (id: string, mode: string, split: string, rank: number | null, jumped: boolean, right: boolean) => ({ phrase_id: id, origin: 'outside', mode, split, right_dot: 2, rank_of_right: rank, decision: jumped ? 'jump' : 'review', jumped, jumped_right: right, right_is_current: false, ...stamp('laptop stand-in') });

  it('builds both tables from their files, with the reducers the claims check uses', async () => {
    const dir = tempData('proof-paths', 1);
    jsonl(dir, 'paths.jsonl', [path('a', 'outside', 'rule', 0.4, 'laptop stand-in'), path('b', 'outside', 'needs-helper', 0.2, 'laptop stand-in'), path('c', 'own', 'rule', 0.6, 'laptop stand-in')]);
    jsonl(dir, 'memory.jsonl', [phrase('p1', 'fused', 'report', 1, true, true), phrase('p3', 'fused', 'report', 2, true, false), phrase('p2', 'fused', 'tune', 1, true, true)]);
    const p = await proof(await lineOver(dir));
    const paths = of(p, 'paths');
    expect(paths).toHaveLength(1);
    expect(paths[0]).toMatchObject({ where: 'laptop stand-in', notRun: false, standInLine: STAND_IN_PLAIN_LINE, source: { files: ['paths.jsonl'], lines: 3 } });
    expect(paths[0]?.sentence).toContain('No model was set');
    expect(paths[0]?.rows).toEqual([
      ['us', '1', '1 of 1', '1 of 1', '0', '0', '0', '0', '0', '0', '0.60', '0.60'],
      ['an outside writer', '2', '1 of 2', '1 of 1', '1', '0', '0', '0', '0', '0', '0.40', '0.30'],
    ]);
    const memory = of(p, 'memory');
    expect(memory).toHaveLength(1);
    expect(memory[0]?.sentence).toContain('local index');
    expect(memory[0]?.standInLine).toBe(STAND_IN_PLAIN_LINE);
    expect(memory[0]?.counts).toEqual({ reportPhrases: 2, tunePhrases: 1 });
    expect(memory[0]?.rows).toEqual([['All together (fused)', '2', '1 of 2', '2 of 2', '2 of 2', '1 of 2', '0 of 2', '0']]);
    for (const s of [...paths, ...memory]) for (const row of s.rows) expect(row).toHaveLength(s.columns.length);
    // No sentence used a model, so there is no cost to show.
    expect(of(p, 'cost')[0]).toMatchObject({ noData: true, rows: [] });
    expect(p.sections.some((s) => s.text === 'The file is here. Its table is not built yet.')).toBe(false);
  });

  it('shows a cost table when a model was paid for, and no other time', async () => {
    const dir = tempData('proof-cost', 1);
    jsonl(dir, 'paths.jsonl', [path('a', 'outside', 'rule', 0.4, 'wreck fork'), path('b', 'outside', 'rule', 3, 'wreck fork', { usd: 0.004, model: 'm' }), path('c', 'outside', 'rule', 4, 'wreck fork', { usd: 0.006, model: 'm' })]);
    const cost = of(await proof(await lineOver(dir)), 'cost');
    expect(cost).toHaveLength(1);
    expect(cost[0]).toMatchObject({ where: 'wreck fork', notRun: false, counts: { changes: 2 } });
    expect(cost[0]?.rows.map((r) => r[1])).toEqual(['0.0050', '0.0100']);
  });

  it('lists what is owed once for each table, with where it must run', async () => {
    const dir = tempData('proof-owed', 1);
    jsonl(dir, 'timings-laptop-stand-in.jsonl', [{ op: 'checkpoint', ms: 40, ...stamp('laptop stand-in') }]);
    jsonl(dir, 'timings-wreck-fork.jsonl', [{ op: 'checkpoint', ms: 900, ...stamp('wreck fork') }]);
    jsonl(dir, 'memory.jsonl', [phrase('p1', 'fused', 'report', 1, true, true)]);
    const p = await proof(await lineOver(dir));
    const keys = p.notRun.map((o) => o.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const o of p.notRun) expect(o.text, o.key).toMatch(/Must run on .+\.$/u);
    // Timings ran on a wreck fork, so they are not owed. Memory ran on the stand-in alone, so it still is.
    expect(keys).not.toContain('timings');
    expect(p.notRun.find((o) => o.key === 'memory')?.text).toBe('So far this ran on the laptop stand-in alone. The go-back phrases searched through Pinecone. Must run on the Line on a real Sprite.');
    expect(p.notRun.find((o) => o.key === 'hearing')).toMatchObject({ heading: 'Hearing made-up names', text: '50 spoken sentences through Deepgram, with and without the Notebook words. Must run on the Line on a real Sprite.' });
    // Tables made from another table's file are not listed again.
    for (const key of ['every-run', 'not-broken', 'misses']) expect(keys).not.toContain(key);
  });
});

describe('/api/proof over the real docs/evidence', () => {
  it('has the shape the page reads', async () => {
    const p = await proof(await lineOver(null));
    expect(typeof p.standInOnly).toBe('boolean');
    expect(Array.isArray(p.controlsFailed)).toBe(true);
    expect(p.sections.length).toBeGreaterThanOrEqual(17);
    for (const s of p.sections) {
      expect(typeof s.id).toBe('string');
      expect(typeof s.heading).toBe('string');
      expect(s.sentence.length).toBeGreaterThan(0);
      expect(Array.isArray(s.columns)).toBe(true);
      expect(Array.isArray(s.rows)).toBe(true);
      expect(typeof s.live).toBe('boolean');
      if (s.noData) expect(s).toMatchObject({ text: 'No data yet', rows: [] });
      else if (!s.error && !s.notRun) {
        expect(typeof s.where).toBe('string');
        expect(typeof s.whereLabel).toBe('string');
        for (const row of s.rows) expect(row).toHaveLength(s.columns.length);
      }
      if (s.where === 'laptop stand-in') expect(s.standInLine).toBe(['paths', 'memory', 'cost'].includes(s.key) ? STAND_IN_PLAIN_LINE : STAND_IN_LINE);
    }
    expect(p.sections.filter((s) => s.key === 'nights')).toHaveLength(1);
    // The files that are in the repository each have a table: none is left saying its table is not built.
    expect(p.sections.filter((s) => s.notRun && !s.noData)).toEqual([]);
    for (const key of ['paths', 'memory']) expect(p.sections.find((s) => s.key === key)?.rows.length, key).toBeGreaterThan(0);
    expect(p.notRun.length).toBeGreaterThan(0);
  });
});
