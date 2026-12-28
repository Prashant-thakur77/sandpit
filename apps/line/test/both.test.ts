// Both ways on a real local Line with no model: way 2 comes from the fixed table of alternatives.
// Two machines when there is a spare, one machine taking turns when there is none.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { alternative, createOpsLimiter, line, rulePath } from '@sandpit/core';
import type { Game, SayEvent } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tidyPairs } from '../src/index.js';
import { cleanTemp, get, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

const PIT = 'pit-sample';
const SPARE = 'pit-sample-b';
const VISITOR = `sandpit_visitor=${'ef'.repeat(16)}`;
const CANDIDATES = ['make the cat faster', 'make the cat bigger', 'make the cat green', 'make the cat jump higher', 'make the sky blue', 'make the cat slower', 'make the cat smaller', 'make the cat red'];

let t: TestLine;
let clock = Date.parse('2026-12-29T11:00:00.000Z');

const json = async (res: Response): Promise<Record<string, unknown>> => (await res.json()) as Record<string, unknown>;
async function game(sprite: string): Promise<Game> {
  return (await t.world.pit.state(sprite)).game as Game;
}
async function sha(sprite: string): Promise<string | undefined> {
  return (await t.world.pit.state(sprite)).files.find((f) => f.path === 'game.json')?.sha256;
}
async function checkpoints(): Promise<string[]> {
  return (await t.world.driver.listCheckpoints(PIT)).map((c) => c.id);
}
/** A sentence the rules know, with or without a second way in the fixed table. */
async function sentence(withAlt: boolean, skip: string[] = []): Promise<string> {
  const now = await game(PIT);
  for (const s of CANDIDATES) {
    if (skip.includes(s)) continue;
    const rule = rulePath(s, now);
    if (!rule || rule.note !== undefined) continue;
    if ((alternative(rule, now) !== null) === withAlt) return s;
  }
  return '';
}
const dots = (events: SayEvent[]) => events.filter((e) => e.type === 'dot').map((e) => (e.type === 'dot' ? e.dot : null)).filter((d) => d !== null);
const pairOf = async () => (await json(await get(t.app, '/api/line?scope=me'))).pair as { id: number; a: number; b: number; mode: string; status: string } | null;

beforeAll(async () => {
  // This file makes more saves in a minute than a child would; the standard limit of 25 would only make it wait.
  t = await makeLine('both', { needMb: 500, now: () => new Date(clock).toISOString(), limiter: createOpsLimiter({ max: 500 }) });
}, 420_000);

afterAll(async () => {
  await t.close();
  cleanTemp();
});

describe('two machines', () => {
  let a = 0;
  let b = 0;
  let said = '';

  it('builds the sentence twice, the second on a fork of the save from before the first', async () => {
    said = await sentence(true);
    expect(said).not.toBe('');
    t.calls.length = 0;
    const events = await sayEvents(t.app, { scope: 'me', text: `do it both ways: ${said}` });
    expect(events.find((e) => e.type === 'sorted')).toMatchObject({ as: 'both-ways' });
    const made = dots(events);
    expect(made).toHaveLength(2);
    a = made[0]?.id ?? 0;
    b = made[1]?.id ?? 0;
    expect(made.map((d) => d?.works)).toEqual([true, true]);
    const review = events.find((e) => e.type === 'review');
    expect(review).toMatchObject({ question: line('both-question'), options: [{ label: line('keep-way-1'), keep: 'a' }, { label: line('keep-way-2'), keep: 'b' }] });
    expect(events.some((e) => e.type === 'step' && e.text === line('both-making'))).toBe(true);
    expect(events.some((e) => e.type === 'step' && e.text === line('both-another'))).toBe(true);

    expect(t.calls).toContain(`fork(${PIT},pre${a},${SPARE})`);
    expect(await t.world.driver.get(SPARE)).not.toBeNull();
    expect(t.world.db.dot(a)).toMatchObject({ kind: 'both-a', holderSprite: PIT, sentence: said });
    expect(t.world.db.dot(b)).toMatchObject({ kind: 'both-b', holderSprite: SPARE, sentence: said, path: 'rule' });
    expect(await sha(PIT)).not.toBe(await sha(SPARE));
    expect(await checkpoints()).toContain(`pre${a}`);
  });

  it('shows the pair on the line and serves each way to the child and to nobody else', async () => {
    expect(await pairOf()).toMatchObject({ a, b, mode: 'two', status: 'ready' });
    const view = await json(await get(t.app, '/api/line?scope=me'));
    expect(view.current).toBe(a);
    expect(view.ahead).toEqual([]);
    for (const way of ['me-a', 'me-b']) {
      const res = await get(t.app, `/pit/${way}/game/`);
      expect(res.status, way).toBe(200);
      expect(res.headers.get('content-type'), way).toContain('text/html');
      expect((await get(t.app, `/pit/${way}/game/`, VISITOR)).status, way).toBe(403);
    }
  });

  it('holds a new change until the child picks', async () => {
    const other = await sentence(false, [said]) || 'make the cat red';
    const events = await sayEvents(t.app, { scope: 'me', text: other });
    expect(dots(events)).toHaveLength(0);
    expect(events.some((e) => e.type === 'review')).toBe(true);
    expect(await pairOf()).toMatchObject({ status: 'ready' });
  });

  it('refuses a pick that is not a way, and a second pick while one runs', async () => {
    expect((await post(t.app, '/api/both/keep', { scope: 'me', which: 'b' }, VISITOR)).status).toBe(403);
    const release = await t.world.lock('me', 'test');
    expect((await post(t.app, '/api/both/keep', { scope: 'me', which: 'b' })).status).toBe(409);
    release?.();
  });

  it('keeping way 2 carries its project into the child\'s machine as a new dot and destroys the fork', async () => {
    const shaB = await sha(SPARE);
    const keys = [{ t: 0, key: 'right', down: true }, { t: 400, key: 'right', down: false }];
    t.calls.length = 0;
    const res = await post(t.app, '/api/both/keep', { scope: 'me', which: 'b', keys });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ ok: true, kept: 'b', sameFiles: true, destroyed: SPARE, childText: line('kept-way-2') });
    const kept = body.dotId as number;
    expect(kept).toBeGreaterThan(b);
    expect(body.receipt).toMatchObject({ how: 'button', fromDot: a, toDot: kept, restored: true });
    expect(t.calls).toContain(`restore(${PIT},pre${a})`);
    expect(t.calls).toContain(`destroy(${SPARE})`);
    expect(await t.world.driver.get(SPARE)).toBeNull();
    expect(await sha(PIT)).toBe(shaB);
    expect(t.world.db.dot(kept)).toMatchObject({ kind: 'carry', works: true, holderSprite: PIT, scope: 'machine', sentence: said });
    expect(t.world.db.dot(b)).toMatchObject({ scope: 'files' });
    expect(t.world.db.pairs().at(-1)).toMatchObject({ status: 'kept-b', dotA: a, dotB: b });
    expect(await checkpoints()).not.toContain(`pre${a}`);
    expect(await checkpoints()).toContain(`d${a}`);
    const view = await json(await get(t.app, '/api/line?scope=me'));
    expect(view).toMatchObject({ current: kept, pair: null });
    expect((view.dots as { id: number }[]).map((d) => d.id)).not.toContain(b);
    expect((await get(t.app, '/pit/me-b/game/')).status).toBe(404);
    expect((await post(t.app, '/api/both/keep', { scope: 'me', which: 'a' })).status).toBe(404);
    expect(existsSync(join(t.dataDir, 'carry'))).toBe(false);
  });

  it('keeping way 1 destroys the fork and leaves the child\'s machine as it is', async () => {
    const next = await sentence(true);
    expect(next).not.toBe('');
    const made = dots(await sayEvents(t.app, { scope: 'me', text: `${next} both ways` }));
    expect(made).toHaveLength(2);
    const before = await sha(PIT);
    t.calls.length = 0;
    const body = await json(await post(t.app, '/api/both/keep', { scope: 'me', which: 'a' }));
    expect(body).toMatchObject({ ok: true, kept: 'a', destroyed: SPARE, dotId: made[0]?.id });
    expect(t.calls.some((c) => c.startsWith('restore('))).toBe(false);
    expect(await sha(PIT)).toBe(before);
    expect(await t.world.driver.get(SPARE)).toBeNull();
    expect(t.world.db.pairs().at(-1)).toMatchObject({ status: 'kept-a' });
    expect(await checkpoints()).not.toContain(`pre${made[0]?.id}`);
    expect((await json(await get(t.app, '/api/line?scope=me'))).current).toBe(made[0]?.id);
  });

  it('keeping neither goes back to before both and destroys the fork', async () => {
    const next = await sentence(true);
    const before = await sha(PIT);
    const made = dots(await sayEvents(t.app, { scope: 'me', text: `do it both ways: ${next}` }));
    expect(made).toHaveLength(2);
    const body = await json(await post(t.app, '/api/both/keep', { scope: 'me', which: 'neither' }));
    expect(body).toMatchObject({ ok: true, kept: 'neither' });
    expect(await sha(PIT)).toBe(before);
    expect(await t.world.driver.get(SPARE)).toBeNull();
    expect(t.world.db.pairs().at(-1)).toMatchObject({ status: 'dropped' });
    expect(await pairOf()).toBeNull();
  });

  it('with no second way in the table and no model, way 1 stays as an ordinary change', async () => {
    const lone = await sentence(false);
    if (lone === '') return;
    const events = await sayEvents(t.app, { scope: 'me', text: `do it both ways: ${lone}` });
    const made = dots(events);
    expect(made).toHaveLength(1);
    expect(events.find((e) => e.type === 'error')).toEqual({ type: 'error', childText: line('no-other-way') });
    expect(t.world.db.dot(made[0]?.id ?? 0)).toMatchObject({ kind: 'change', works: true });
    expect(await pairOf()).toBeNull();
    expect(await t.world.driver.get(SPARE)).toBeNull();
    expect(await checkpoints()).not.toContain(`pre${made[0]?.id}`);
  });

  it('a pair nobody picks from for a day keeps way 1 by itself and says so in the acts', async () => {
    const next = await sentence(true);
    const made = dots(await sayEvents(t.app, { scope: 'me', text: `do it both ways: ${next}` }));
    expect(made).toHaveLength(2);
    expect(await tidyPairs(t.world)).toBe(0);
    clock += 25 * 60 * 60 * 1000;
    expect(await tidyPairs(t.world)).toBe(1);
    expect(t.world.db.pairs().at(-1)).toMatchObject({ status: 'kept-a' });
    expect(await t.world.driver.get(SPARE)).toBeNull();
    expect(t.world.db.acts(null).at(-1)).toMatchObject({ kind: 'both-ways', text: line('both-auto-kept'), dotId: made[0]?.id });
  });
});

describe('one machine taking turns', () => {
  it('with three machines and the spare place taken, both ways are made in turn on the one machine', async () => {
    t.world.maxSprites = 3;
    await t.world.driver.create('guest-1', { labels: ['guest'] });
    const next = await sentence(true);
    expect(next).not.toBe('');
    t.calls.length = 0;
    const events = await sayEvents(t.app, { scope: 'me', text: `do it both ways: ${next}` });
    const made = dots(events);
    expect(made).toHaveLength(2);
    const [a, b] = [made[0]?.id ?? 0, made[1]?.id ?? 0];
    expect(t.calls.some((c) => c.startsWith('fork('))).toBe(false);
    expect(t.calls).toContain(`restore(${PIT},pre${a})`);
    expect(await t.world.driver.get(SPARE)).toBeNull();
    expect(await pairOf()).toMatchObject({ a, b, mode: 'turns', status: 'ready' });
    expect(t.world.db.dot(b)).toMatchObject({ kind: 'both-b', holderSprite: PIT });
    // Each way is served from its packed copy; the two are not the same file.
    const wayA = await (await get(t.app, '/pit/me-a/game/')).text();
    const wayB = await (await get(t.app, '/pit/me-b/game/')).text();
    expect(wayA.toLowerCase()).toContain('<!doctype html>');
    expect(wayA).not.toBe(wayB);

    const shaB = await sha(PIT);
    const body = await json(await post(t.app, '/api/both/keep', { scope: 'me', which: 'b' }));
    expect(body).toMatchObject({ ok: true, kept: 'b', sameFiles: true, destroyed: null });
    expect(await sha(PIT)).toBe(shaB);
    expect(t.world.db.dot(body.dotId as number)).toMatchObject({ kind: 'carry', works: true });
    expect(t.world.db.pairs().at(-1)).toMatchObject({ status: 'kept-b' });
    expect(existsSync(join(t.dataDir, 'both', String(a)))).toBe(false);
    expect((await get(t.app, '/pit/me-a/game/')).status).toBe(404);
  });

  it('keeping way 1 in turns puts the machine back at way 1', async () => {
    const next = await sentence(true);
    const made = dots(await sayEvents(t.app, { scope: 'me', text: `do it both ways: ${next}` }));
    expect(made).toHaveLength(2);
    const [a] = [made[0]?.id ?? 0];
    t.calls.length = 0;
    const body = await json(await post(t.app, '/api/both/keep', { scope: 'me', which: 'a' }));
    expect(body).toMatchObject({ ok: true, kept: 'a', dotId: a });
    expect(t.calls).toContain(`restore(${PIT},d${a})`);
    expect(t.world.db.kvGet(`sha:${a}`)).toBe(await sha(PIT));
    expect((await json(await get(t.app, '/api/line?scope=me'))).current).toBe(a);
    await t.world.driver.destroy('guest-1');
    t.world.maxSprites = 8;
  });

  it('a fork that fails falls back to taking turns', async () => {
    const next = await sentence(true);
    t.failNext.set('fork', 1);
    const made = dots(await sayEvents(t.app, { scope: 'me', text: `do it both ways: ${next}` }));
    expect(made).toHaveLength(2);
    expect(await pairOf()).toMatchObject({ mode: 'turns', status: 'ready' });
    expect(await t.world.driver.get(SPARE)).toBeNull();
    expect(await json(await post(t.app, '/api/both/keep', { scope: 'me', which: 'a' }))).toMatchObject({ ok: true, kept: 'a' });
  });
});
