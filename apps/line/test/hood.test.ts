// "Under the hood": the event feed, the page's summary, a dot from the inside, two dots compared, health,
// and what a guest may see of it (their own guest machine and nothing of the child's).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FILTER_HEARD_TEXT, HOOD_KINDS } from '@sandpit/core';
import type { HoodEvent } from '@sandpit/core';
import { cleanTemp, dotOf, get, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

let t: TestLine;
let purple = 0;
let coins = 0;

const events = async (path = '/api/events', cookie?: string): Promise<HoodEvent[]> => ((await (await get(t.app, path, cookie)).json()) as { events: HoodEvent[] }).events;

beforeAll(async () => {
  t = await makeLine('hood', { needMb: 500 });
  purple = dotOf(await sayEvents(t.app, { scope: 'me', text: 'make the cat purple' })).id;
  coins = dotOf(await sayEvents(t.app, { scope: 'me', text: 'make the cat jump higher' })).id;
  await t.world.idle();
}, 300_000);

afterAll(async () => {
  await t?.close();
  cleanTemp();
});

describe('the event feed', () => {
  it('writes every step of a sentence as one run', async () => {
    const all = await events();
    const said = all.find((e) => e.kind === 'sentence' && e.text === 'make the cat purple');
    expect(said).toMatchObject({ scope: 'me', sprite: 'pit-sample', ok: true });
    const run = all.filter((e) => e.run === said?.run);
    const kinds = run.map((e) => e.kind);
    for (const kind of ['sentence', 'filter', 'sort', 'budget', 'save-before', 'save', 'path', 'playtest', 'save-after', 'dot', 'memory', 'folder', 'call']) expect(kinds).toContain(kind);
    expect(kinds.indexOf('filter')).toBeLessThan(kinds.indexOf('sort'));
    expect(kinds.indexOf('save-before')).toBeLessThan(kinds.indexOf('path'));
    expect(kinds.indexOf('playtest')).toBeLessThan(kinds.indexOf('save-after'));
    expect(run.find((e) => e.kind === 'path')).toMatchObject({ dotId: purple, data: { path: 'rule' } });
    expect(run.find((e) => e.kind === 'path')?.text).toContain('no model was asked');
    expect(run.find((e) => e.kind === 'playtest' && e.ok)?.text).toBe('The play-test passed.');
    expect(run.find((e) => e.kind === 'dot')).toMatchObject({ dotId: purple, ok: true });
    expect(run.find((e) => e.kind === 'call')?.data).toMatchObject({ standIn: true });
    for (const e of all) {
      expect(HOOD_KINDS).toContain(e.kind);
      expect(Date.parse(e.at)).not.toBeNaN();
      expect(e.text.length).toBeLessThanOrEqual(160);
    }
  });

  it('gives what is new past an id', async () => {
    const all = await events();
    const last = all.at(-1)?.id ?? 0;
    expect(await events(`/api/events?since=${last}`)).toEqual([]);
    const mid = all[Math.floor(all.length / 2)]?.id ?? 0;
    const rest = await events(`/api/events?since=${mid}`);
    expect(rest[0]?.id).toBe(mid + 1);
    expect(rest.at(-1)?.id).toBe(last);
  });

  it('never keeps a sentence the filter refused', async () => {
    const refused = await sayEvents(t.app, { scope: 'me', text: 'my phone number is 555 867 5309 so call me' });
    expect(refused.some((e) => e.type === 'refused')).toBe(true);
    const all = await events();
    const said = all.filter((e) => e.kind === 'sentence').at(-1);
    expect(said?.text).toBe(FILTER_HEARD_TEXT);
    expect(all.find((e) => e.run === said?.run && e.kind === 'filter')).toMatchObject({ ok: false });
    // The times and sizes hold digits of their own, so the words and the data are read, not the whole row.
    const words = JSON.stringify(all.map((e) => [e.text, e.data]));
    expect(words).not.toContain('867 5309');
    expect(words).not.toContain('phone number');
    expect(words).not.toContain('call me');
  });

  it('drops the oldest past the cap', () => {
    const before = t.world.db.eventCount();
    const made = t.world.db.insertEvent({ at: t.world.now(), kind: 'game', scope: 'line', sprite: '', dotId: null, run: null, phase: '', ms: null, ok: true, text: 'cap test', data: {} }, 5);
    expect(before).toBeGreaterThan(5);
    expect(t.world.db.eventCount()).toBe(5);
    expect(t.world.db.eventsSince(0, 10).at(-1)?.id).toBe(made.id);
  });

  it('streams what is there and then what happens', async () => {
    const res = await get(t.app, '/api/events/stream');
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    const until = async (word: string): Promise<void> => {
      while (!text.includes(word)) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error(`the stream ended before "${word}"`);
        text += decoder.decode(chunk.value, { stream: true });
      }
    };
    await until('cap test');
    t.world.events.emit({ kind: 'game', scope: 'me', text: 'a live one' });
    await until('a live one');
    expect(text).toMatch(/id: \d+\ndata: \{/u);
    await reader.cancel();
  });
});

describe('the page summary', () => {
  it('shows the machines with their saves beside their dots, truthfully placed', async () => {
    const hood = (await (await get(t.app, '/api/hood')).json()) as {
      viewer: string; where: string; whereLabel: string; line: { notebook?: unknown; uptimeSeconds: number };
      machines: { name: string; where: string; awake: string; bootId: string | null; working: boolean; flags: number; saves: { saveId: string | null; dotId: number | null; flag: string | null }[] }[];
      ops: { used: number; limit: number; platformLimit: number; level: string }; calls: { provider: string; calls: number; failures: number; medianMs: number; standIn: string }[];
      spend: { perChange: { usd: number }; last: { dotId: number } | null };
    };
    expect(hood.viewer).toBe('me');
    expect(hood.where).toBe('laptop stand-in');
    expect(hood.whereLabel).toMatch(/^Laptop stand-in/u);
    const pit = hood.machines.find((m) => m.name === 'pit-sample');
    expect(pit).toMatchObject({ awake: 'awake', working: true, flags: 0 });
    expect(pit?.where).not.toMatch(/^Sprite/u);
    expect(pit?.bootId).toBeTruthy();
    expect(pit?.saves.find((s) => s.saveId === `d${purple}`)).toMatchObject({ dotId: purple, flag: null });
    expect(pit?.saves.find((s) => s.saveId === 'golden')?.flag).toBeNull();
    expect(hood.ops.used).toBeGreaterThan(0);
    expect(hood.ops).toMatchObject({ limit: 25, platformLimit: 30, level: 'ok' });
    expect(hood.calls.length).toBeGreaterThan(0);
    for (const c of hood.calls) expect(c).toMatchObject({ failures: 0, standIn: 'all' });
    expect(hood.spend.perChange.usd).toBeGreaterThan(0);
    expect(hood.line.notebook).toBeDefined();
  });

  it('flags a save that has no dot and a dot that has no save', async () => {
    await t.world.checkpoint('pit-sample', 'stray', 'a save nobody asked for');
    await t.world.deleteCheckpoint('pit-sample', `d${purple}`);
    await new Promise((done) => setTimeout(done, 1100));
    const hood = (await (await get(t.app, '/api/hood')).json()) as { machines: { name: string; flags: number; saves: { saveId: string | null; dotId: number | null; flag: string | null }[] }[] };
    const pit = hood.machines.find((m) => m.name === 'pit-sample');
    expect(pit?.flags).toBe(2);
    expect(pit?.saves.find((s) => s.saveId === 'stray')?.flag).toBe('save-without-dot');
    expect(pit?.saves.find((s) => s.dotId === purple)).toMatchObject({ saveId: null, flag: 'dot-without-save' });
    await t.world.deleteCheckpoint('pit-sample', 'stray');
  });

  it('draws the last change as bars with the path and why', async () => {
    await sayEvents(t.app, { scope: 'me', text: 'make the sky orange' });
    await t.world.idle();
    await new Promise((done) => setTimeout(done, 1100));
    const hood = (await (await get(t.app, '/api/hood')).json()) as { waterfall: { sentence: string; path: string; why: string; works: boolean; totalMs: number; bars: { kind: string; ms: number; startMs: number; slow: boolean }[] } };
    expect(hood.waterfall).toMatchObject({ sentence: 'make the sky orange', path: 'rule', works: true });
    expect(hood.waterfall.why).toContain('rule');
    const kinds = hood.waterfall.bars.map((b) => b.kind);
    for (const kind of ['filter', 'sort', 'budget', 'save-before', 'path', 'playtest', 'save-after']) expect(kinds).toContain(kind);
    expect(hood.waterfall.totalMs).toBeGreaterThan(0);
  });

  it('downloads what happened as a file with no secret in it', async () => {
    const res = await get(t.app, '/api/hood/download');
    expect(res.headers.get('content-disposition')).toContain('attachment');
    const text = await res.text();
    const body = JSON.parse(text) as { events: unknown[]; machines: unknown[]; made_at: string };
    expect(body.events.length).toBeGreaterThan(5);
    expect(body.machines.length).toBeGreaterThan(0);
    expect(text).not.toContain(t.world.secret());
    expect(text).not.toMatch(/sandpit_visitor|authorization|api[_-]?key/iu);
  });

  it('answers health with no secret', async () => {
    const res = await get(t.app, '/api/health');
    const h = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(h).sort()).toEqual(['connectors', 'dots', 'driver', 'events', 'ok', 'uptimeSeconds', 'version', 'where']);
    expect(h).toMatchObject({ ok: true, version: '0.1.0', driver: 'local', connectors: 'local', where: 'laptop stand-in' });
    expect(h.dots).toBeGreaterThanOrEqual(3);
    expect(h.events).toBeGreaterThan(0);
  });
});

describe('a dot from the inside', () => {
  interface Inside { dot: { id: number; works: boolean; path: string; msTotal: number }; prev: { id: number } | null; pathLine: string; costLine: string; changed: string[]; files: { path: string; change: string }[] | null; check: { works: boolean; headline: string; checks: { name: string; seen: string; ok: boolean | null }[] }; playable: boolean }
  const inside = async (id: number, cookie?: string): Promise<Inside> => (await (await get(t.app, `/api/dot/${id}/inside`, cookie)).json()) as Inside;

  it('says what changed in plain words, which files, and how it was checked', async () => {
    const got = await inside(purple);
    expect(got.dot).toMatchObject({ id: purple, works: true, path: 'rule' });
    expect(got.changed).toEqual(['The cat went from orange to purple.']);
    expect(got.files?.find((f) => f.path === 'game.json')).toMatchObject({ change: 'changed' });
    expect(got.pathLine).toContain('rule');
    expect(got.costLine).toContain('cost nothing');
    expect(got.check).toMatchObject({ works: true, headline: 'The play-test passed.' });
    expect(got.check.checks.find((c) => c.name === 'The hero moved')?.ok).toBe(true);
    expect(got.playable).toBe(true);
    expect((await inside(coins)).changed[0]).toMatch(/^The cat jumps higher now \(\d+ to \d+\)\.$/u);
  });

  it('says where the game started', async () => {
    const start = t.world.db.dotsOf([t.world.db.gameByAlias('sample')?.id ?? 0])[0];
    expect((await inside(start?.id ?? 0)).changed).toEqual(['This is where the game started.']);
  });

  it('shows a failed play-test as failed, never as a pass', async () => {
    const said = await sayEvents(t.app, { scope: 'me', text: 'make the cat green' });
    const id = dotOf(said).id;
    t.world.db.setDot(id, { works: false, verdict: { works: false, reason: 'hero-stuck', detail: 'the hero did not move', movedPx: 0, hashChanges: 4, ms: 80, checkedBuild: true } });
    const got = await inside(id);
    expect(got.dot.works).toBe(false);
    expect(got.check).toMatchObject({ works: false, headline: 'The play-test failed.' });
    expect(JSON.stringify(got.check)).not.toMatch(/passed|It works/u);
    expect(got.check.checks.find((c) => c.name === 'The hero moved')).toMatchObject({ seen: '0 pixels', ok: false });
  });

  it('answers 404 for a dot that is not there', async () => {
    expect((await get(t.app, '/api/dot/99999/inside')).status).toBe(404);
  });

  it('compares two dots and plays both', async () => {
    const start = t.world.db.dotsOf([t.world.db.gameByAlias('sample')?.id ?? 0])[0]?.id ?? 0;
    const cmp = (await (await get(t.app, `/api/compare?a=${start}&b=${coins}`)).json()) as { a: { id: number; playable: boolean }; b: { id: number; playable: boolean }; changed: string[] };
    expect(cmp.a).toMatchObject({ id: start, playable: true });
    expect(cmp.b).toMatchObject({ id: coins, playable: true });
    expect(cmp.changed[0]).toBe('The cat went from orange to purple.');
    expect(cmp.changed[1]).toMatch(/^The cat jumps higher now/u);
    for (const id of [start, coins]) {
      const played = await get(t.app, `/api/dot/${id}/play`);
      expect(played.status).toBe(200);
      expect(played.headers.get('content-security-policy')).toContain('sandbox allow-scripts');
      expect(await played.text()).toContain('<html');
    }
    const same = (await (await get(t.app, `/api/compare?a=${coins}&b=${coins}`)).json()) as { changed: string[] };
    expect(same.changed).toEqual(['This is the same dot twice.']);
    expect((await get(t.app, '/api/compare?a=1&b=99999')).status).toBe(404);
  });
});

describe('what a guest may see', () => {
  let visitor = '';
  let cookie = '';
  let fork = '';
  let guestDot = 0;

  it('starts a visit and makes a change', async () => {
    const started = (await (await post(t.app, '/api/try/start', {})).json()) as { visitorId: string; fork: string };
    visitor = started.visitorId;
    fork = started.fork;
    cookie = `sandpit_visitor=${visitor}`;
    expect(fork).toBe('guest-1');
    guestDot = dotOf(await sayEvents(t.app, { scope: visitor, text: 'make the cat slower' }, cookie)).id;
    await t.world.idle();
  }, 240_000);

  it('gets the events of their own guest machine and no other', async () => {
    const mine = await events('/api/events', cookie);
    expect(mine.length).toBeGreaterThan(5);
    for (const e of mine) expect(e).toMatchObject({ scope: 'guest', sprite: fork });
    expect(mine.some((e) => e.kind === 'sentence' && e.text === 'make the cat slower')).toBe(true);
    const text = JSON.stringify(mine);
    expect(text).not.toContain('pit-sample');
    expect(text).not.toContain(visitor);
    expect(text).not.toContain('make the cat purple');
    // The child's page sees the guest's steps too, and still no visit id.
    const all = await events();
    expect(all.some((e) => e.scope === 'guest' && e.sprite === fork)).toBe(true);
    expect(JSON.stringify(all)).not.toContain(visitor);
  });

  it('gets a summary with their machine alone and nothing of the Notebook', async () => {
    const res = await get(t.app, '/api/hood', cookie);
    const text = await res.text();
    const hood = JSON.parse(text) as { viewer: string; machines: { name: string }[]; line: Record<string, unknown>; waterfall: { sentence: string } | null; spend: { viewer: string } };
    expect(hood.viewer).toBe('guest');
    expect(hood.machines.map((m) => m.name)).toEqual([fork]);
    expect(hood.line.notebook).toBeUndefined();
    expect(hood.waterfall?.sentence).toBe('make the cat slower');
    expect(hood.spend.viewer).toBe('guest');
    expect(text).not.toContain('pit-sample');
    expect(text).not.toContain(visitor);
    const file = await (await get(t.app, '/api/hood/download', cookie)).text();
    expect(file).not.toContain('pit-sample');
    expect(file).not.toContain(visitor);
  });

  it('gets a stream with their own events alone', async () => {
    const res = await get(t.app, '/api/events/stream', cookie);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('make the cat slower')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
    t.world.events.emit({ kind: 'game', scope: 'me', sprite: 'pit-sample', text: 'the child did a thing' });
    t.world.events.emit({ kind: 'game', scope: visitor, sprite: fork, text: 'the guest did a thing' });
    while (!text.includes('the guest did a thing')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
    await reader.cancel();
    expect(text).toContain('the guest did a thing');
    expect(text).not.toContain('the child did a thing');
    expect(text).not.toContain('pit-sample');
  });

  it('may look inside their own dot and never inside the child\'s', async () => {
    const own = await get(t.app, `/api/dot/${guestDot}/inside`, cookie);
    expect(own.status).toBe(200);
    expect(((await own.json()) as { changed: string[] }).changed[0]).toMatch(/^The cat is slower now/u);
    expect((await get(t.app, `/api/dot/${purple}/inside`, cookie)).status).toBe(403);
    expect((await get(t.app, `/api/dot/${purple}/play`, cookie)).status).toBe(403);
    expect((await get(t.app, `/api/compare?a=${purple}&b=${guestDot}`, cookie)).status).toBe(404);
    expect((await get(t.app, `/api/dot/${guestDot}/inside`)).status).toBe(403);
  });

  it('is told nothing with a cookie that names no visit', async () => {
    const stale = `sandpit_visitor=${'0'.repeat(32)}`;
    expect((await get(t.app, '/api/events', stale)).status).toBe(403);
    expect((await get(t.app, '/api/hood', stale)).status).toBe(403);
    expect((await get(t.app, '/api/events/stream', stale)).status).toBe(403);
  });
});

describe('asks to start a machine in the feed', () => {
  it('shows one ask for a quiet spell, and a new one after a stop', async () => {
    const { watchDriver, WAKE_QUIET_MS } = await import('../src/events.js');
    const seen: { kind: string; sprite: string }[] = [];
    const events = { emit: (e: { kind: string; sprite?: string }) => { seen.push({ kind: e.kind, sprite: e.sprite ?? '' }); return null; } };
    const base = { where: 'laptop stand-in', start: async () => undefined, stop: async () => undefined };
    const driver = watchDriver(base as never, events as never);
    await driver.start('pit-a');
    await driver.start('pit-a');
    await driver.start('pit-b');
    expect(seen.map((e) => `${e.kind} ${e.sprite}`)).toEqual(['wake pit-a', 'wake pit-b']);
    await driver.stop('pit-a');
    await driver.start('pit-a');
    expect(seen.filter((e) => e.sprite === 'pit-a').map((e) => e.kind)).toEqual(['wake', 'sleep', 'wake']);
    expect(WAKE_QUIET_MS).toBe(30_000);
  });
});

describe('a sentence with more than one meaning', () => {
  let r: TestLine;
  beforeAll(async () => { r = await makeLine('hood-review'); }, 120_000);
  afterAll(async () => { await r.close(); });

  it('shows the meanings as options to pick, and changes nothing', async () => {
    const before = r.world.db.dotCount();
    const events = await sayEvents(r.app, { scope: 'me', text: 'add a ghost and make it snowy' });
    const review = events.find((e) => e.type === 'review');
    expect(review?.type).toBe('review');
    if (review?.type !== 'review') return;
    const options = review.options as { label: string; say: { text: string; as: string } }[];
    expect(options.length).toBeGreaterThanOrEqual(2);
    for (const o of options) {
      expect(o.label.length).toBeGreaterThan(0);
      expect(o.say.text.length).toBeGreaterThan(0);
      expect(o.say.as).toBe('change');
    }
    expect(events.some((e) => e.type === 'dot')).toBe(false);
    expect(r.world.db.dotCount()).toBe(before);
  }, 60_000);
});
