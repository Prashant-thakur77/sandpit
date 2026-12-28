// Guest limits and the queue on a real local Line, and what the Line puts right when it starts
// again after stopping in the middle of a change, a visit and a pair.
import { GUEST_QUEUE_MAX, GUEST_REQUESTS_PER_MINUTE, createOpsLimiter, line } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetIdle, startLine } from '../src/index.js';
import type { RunningLine } from '../src/index.js';
import { cleanTemp, dotOf, get, makeLine, post, sayEvents, sharedBuilds } from './helpers.js';
import type { TestLine } from './helpers.js';

const PIT = 'pit-sample';
let t: TestLine;
let clock = Date.parse('2026-12-29T08:00:00.000Z');

const json = async (res: Response): Promise<Record<string, unknown>> => (await res.json()) as Record<string, unknown>;
async function start(address: string, cookie?: string): Promise<{ status: number; body: Record<string, unknown>; cookie: string }> {
  const res = await t.app.request('/api/try/start', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': address, ...(cookie ? { cookie } : {}) }, body: '{}' });
  const body = await json(res);
  return { status: res.status, body, cookie: typeof body.visitorId === 'string' && body.visitorId !== '' ? `sandpit_visitor=${body.visitorId}` : '' };
}
const end = async (cookie: string) => post(t.app, '/api/try/end', { visitorId: cookie.split('=')[1] }, cookie);

beforeAll(async () => {
  t = await makeLine('harden', { needMb: 600, now: () => new Date(clock).toISOString(), limiter: createOpsLimiter({ max: 2000 }) });
}, 420_000);

afterAll(async () => {
  await t.close().catch(() => undefined);
  cleanTemp();
});

describe('guest limits', () => {
  let first = '';
  let second = '';

  it('says the guest machines are a stand-in on a laptop, on the start and on the line', async () => {
    const a = await start('198.51.100.1');
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ fork: 'guest-1', live: false, state: 'stand-in' });
    first = a.cookie;
    const view = await json(await get(t.app, `/api/line?scope=${a.body.visitorId}`, first));
    expect(view).toMatchObject({ live: false, state: 'stand-in' });
    expect(view.counts).toMatchObject({ heard: null, asked: null, saidNo: null });
    expect((view.counts as { built: number }).built).toBeGreaterThan(0);
  }, 240_000);

  it('answers 429 to a visitor who sends too many requests in a minute, and lets them back after it', async () => {
    const id = first.split('=')[1];
    let last = 200;
    for (let i = 0; i < GUEST_REQUESTS_PER_MINUTE + 2; i += 1) last = (await get(t.app, `/api/folder?scope=${id}`, first)).status;
    expect(last).toBe(429);
    clock += 61_000;
    expect((await get(t.app, `/api/folder?scope=${id}`, first)).status).toBe(200);
  });

  it('keeps a guest out of the child\'s line, Notebook, pair and grown-up routes', async () => {
    for (const path of ['/api/line?scope=me', '/api/opener?scope=me', '/pit/me-a/game/', '/pit/me-b/game/', '/api/grown-ups/state']) expect((await get(t.app, path, first)).status, path).toBe(403);
    expect((await post(t.app, '/api/both/keep', { scope: 'me', which: 'a' }, first)).status).toBe(403);
    expect((await post(t.app, '/api/speak', { scope: 'me', text: 'hello' }, first)).status).toBe(403);
    expect(await json(await post(t.app, '/api/notebook/cross', { table: 'words', id: 'x' }, first))).toMatchObject({ ok: false, sample: true });
    const other = 'ab'.repeat(16);
    expect((await get(t.app, `/pit/${other}-a/game/`, first)).status).toBe(403);
  });

  it('puts the third visitor in a queue, in order, and gives a free fork to the head of it', async () => {
    const b = await start('198.51.100.2');
    expect(b.body).toMatchObject({ fork: 'guest-2' });
    second = b.cookie;
    const c = await start('198.51.100.3');
    expect(c.body).toMatchObject({ fork: '', queue: { place: 1 } });
    expect((c.body.queue as { aboutSeconds: number }).aboutSeconds).toBeGreaterThan(0);
    const d = await start('198.51.100.4');
    expect(d.body).toMatchObject({ fork: '', queue: { place: 2 } });
    // A queued visitor has no line of their own yet.
    expect((await get(t.app, `/api/line?scope=${c.body.visitorId}`, c.cookie)).status).toBe(403);

    expect((await end(second)).status).toBe(200);
    // The one further back asks first and still waits; the head of the queue gets the fork.
    expect((await start('198.51.100.4', d.cookie)).body).toMatchObject({ fork: '', queue: { place: 2 } });
    const now = await start('198.51.100.3', c.cookie);
    expect(now.body).toMatchObject({ visitorId: c.body.visitorId, fork: 'guest-2' });
    expect((await start('198.51.100.4', d.cookie)).body).toMatchObject({ fork: '', queue: { place: 1 } });
    second = now.cookie;
  }, 240_000);

  it('closes the queue when it is full', async () => {
    let last = await start('198.51.100.50');
    for (let i = 0; i < GUEST_QUEUE_MAX + 1 && last.status === 200; i += 1) last = await start(`198.51.100.${60 + i}`);
    expect(last.status).toBe(429);
    expect(last.body).toMatchObject({ error: 'queue-full', childText: line('guest-queue-full') });
    expect(t.world.db.openVisitors().filter((v) => v.fork === '').length).toBe(GUEST_QUEUE_MAX);
  });

  it('ends a visit that went quiet and everyone who stopped waiting, and puts the forks back', async () => {
    const id = first.split('=')[1] ?? '';
    const made = dotOf(await sayEvents(t.app, { scope: id, text: 'make the cat faster' }, first));
    expect(made.works).toBe(true);
    await t.world.idle();
    clock += 11 * 60 * 1000;
    t.calls.length = 0;
    const ended = await resetIdle(t.world);
    expect(ended).toBe(2 + GUEST_QUEUE_MAX);
    expect(t.world.db.openVisitors()).toEqual([]);
    expect(t.calls).toContain('restore(guest-1,ready)');
    expect(t.calls).toContain('restore(guest-2,ready)');
    expect(t.world.db.dot(made.id)).toMatchObject({ sentence: '', summary: '' });
    expect((await get(t.app, `/api/line?scope=${id}`, first)).status).toBe(403);
  }, 240_000);

  it('allows three visits an hour from one address and no more', async () => {
    clock += 2 * 60 * 60 * 1000;
    for (let i = 0; i < 3; i += 1) {
      const v = await start('203.0.113.77');
      expect(v.status, `visit ${i + 1}`).toBe(200);
      expect(v.body.fork).toBe('guest-1');
      expect((await end(v.cookie)).status).toBe(200);
    }
    const fourth = await start('203.0.113.77');
    expect(fourth.status).toBe(429);
    expect(fourth.body).toMatchObject({ error: 'visits-used', childText: line('guest-visits-used') });
    expect((await start('203.0.113.78')).status).toBe(200);
    // The address itself is not kept anywhere.
    const kv = t.world.db.raw.prepare("SELECT key, value FROM kv WHERE key LIKE 'visits:%'").all();
    expect(kv.length).toBeGreaterThan(0);
    expect(JSON.stringify(kv)).not.toContain('203.0.113');
  }, 240_000);
});

describe('starting again after stopping in the middle', () => {
  let again: RunningLine | null = null;

  afterAll(async () => {
    await again?.close().catch(() => undefined);
  });

  it('marks the cut-short change as a broken dot, ends open visits, drops the half-made pair, and the child can go back', async () => {
    const { world } = t;
    const good = dotOf(await sayEvents(t.app, { scope: 'me', text: 'make the cat green' }));
    await world.idle();
    const game = world.db.gameByAlias('sample');
    const gameId = game?.id ?? 0;
    const goodSha = world.db.kvGet(`sha:${good.id}`);

    // A change that got as far as its first save and a half-written project.
    const cut = world.db.nextDotId();
    await world.checkpoint(PIT, `pre${cut}`, 'before: make the cat huge');
    await world.pit.putFile(PIT, 'game.json', new TextEncoder().encode('{ "name": "half written'));
    world.db.kvSet(`changing:${PIT}`, JSON.stringify({ scope: 'me', sprite: PIT, gameId, dotId: cut, sentence: 'make the cat huge', at: world.now() }));
    // A pair whose second way was still being made, on a spare that exists.
    await world.driver.fork(PIT, `pre${cut}`, `${PIT}-b`);
    const pair = world.db.insertPair({ gameId, sentence: 'make the cat green', dotA: good.id, at: world.now() });
    world.db.setPair(pair.id, { forkSprite: `${PIT}-b` });
    world.db.setDot(good.id, { kind: 'both-a' });
    // A machine the database names that is not there, and a visit nobody ended.
    world.db.kvSet(`ahead:${gameId}`, JSON.stringify({ sprite: `${PIT}-ahead`, dot: good.id }));
    const visitor = (await start('198.51.100.200')).body.visitorId as string;
    expect(world.db.openVisitors().length).toBeGreaterThan(0);

    await t.close();
    again = await startLine({ SANDPIT_DRIVER: 'local', SANDPIT_CONNECTORS: 'local', SANDPIT_DATA: t.dataDir, SANDPIT_ALIAS: 'sample', SANDPIT_KIT_TGZ: sharedBuilds().kitTgz }, { port: 0 });
    const w = again.world;

    expect(w.db.kvGet(`changing:${PIT}`)).toBeNull();
    expect(w.db.dot(cut)).toMatchObject({ works: false, kind: 'change', sentence: 'make the cat huge', summary: line('change-interrupted'), holderSprite: PIT, parentDot: good.id });
    expect(w.db.gameByAlias('sample')?.currentDot).toBe(cut);
    const saves = (await w.driver.listCheckpoints(PIT)).map((c) => c.id);
    expect(saves).toContain(`pre${cut}`);
    expect(saves).toContain(`d${cut}`);
    expect(w.db.openVisitors()).toEqual([]);
    expect(w.db.visitor(visitor)?.endedAt).not.toBeNull();
    expect(w.db.pair(pair.id)).toMatchObject({ status: 'dropped' });
    expect(await w.driver.get(`${PIT}-b`)).toBeNull();
    expect(w.db.dot(good.id)).toMatchObject({ kind: 'change' });
    expect(w.db.kvGet(`ahead:${gameId}`)).toBeNull();
    expect(w.db.kvGet('recovered.at')).not.toBeNull();

    // Over HTTP on the new Line: the line shows the broken dot, and one pull brings the game back.
    const view = (await (await fetch(`${again.url}/api/line?scope=me&fresh=1`)).json()) as { current: number; pair: unknown; dots: { id: number; works: boolean }[] };
    expect(view).toMatchObject({ current: cut, pair: null });
    expect(view.dots.find((d) => d.id === cut)).toMatchObject({ works: false });
    const moved = await fetch(`${again.url}/api/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'me', toDot: good.id, how: 'pull' }) });
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ fromDot: cut, toDot: good.id, restored: true, verdict: { works: true } });
    expect((await w.pit.state(PIT)).files.find((f) => f.path === 'game.json')?.sha256).toBe(goodSha);
  }, 300_000);

  it('does nothing the second time', async () => {
    if (!again) throw new Error('the Line did not start again');
    const { recover } = await import('../src/index.js');
    expect(await recover(again.world)).toEqual([]);
  });
});
