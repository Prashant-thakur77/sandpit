// Replay recording: a Line started with SANDPIT_RECORD=1 writes one guest session to replay.json.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recorderOf, scrub } from '../src/index.js';
import type { Replay } from '../src/index.js';
import { cleanTemp, dotOf, get, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

let t: TestLine;
let visitor = '';
let cookie = '';

const file = (): string => join(t.dataDir, 'replay.json');
async function replay(): Promise<Replay> {
  await recorderOf(t.world)?.flushed();
  return JSON.parse(readFileSync(file(), 'utf8')) as Replay;
}
function keysOf(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.add(k); keysOf(v, out); }
  return out;
}

beforeAll(async () => {
  t = await makeLine('record', { needMb: 500, env: { SANDPIT_RECORD: '1' } });
}, 300_000);

afterAll(async () => {
  await t?.close();
  cleanTemp();
});

describe('recording a guest visit', () => {
  it('has no file before a visit starts', async () => {
    expect((await get(t.app, '/replay.json')).status).toBe(404);
    expect(existsSync(file())).toBe(false);
  });

  it('writes the visit as it goes', async () => {
    const started = (await (await post(t.app, '/api/try/start', {})).json()) as { visitorId: string; fork: string };
    visitor = started.visitorId;
    cookie = `sandpit_visitor=${visitor}`;
    expect(started.fork).toBe('guest-1');
    const first = await replay();
    expect(first).toMatchObject({ where: 'laptop stand-in', ended: false });
    expect(Date.parse(first.recorded_at)).not.toBeNaN();
    expect(first.events.map((e) => e.kind)).toEqual(['start']);

    expect((await get(t.app, `/api/line?scope=${visitor}`, cookie)).status).toBe(200);
    expect((await get(t.app, `/api/line?scope=${visitor}`, cookie)).status).toBe(200);
    expect((await get(t.app, `/api/terminal?scope=${visitor}`, cookie)).status).toBe(200);
    const said = await sayEvents(t.app, { scope: visitor, text: 'make the cat jump higher' }, cookie);
    expect(dotOf(said).works).toBe(true);
    // Sound is sent and never kept: the hearing route is not one the recorder reads.
    const clip = new Uint8Array([82, 73, 70, 70, 9, 9, 9, 9, 87, 65, 86, 69]);
    await t.app.request(`/api/hear?scope=${visitor}`, { method: 'POST', headers: { 'content-type': 'audio/wav', cookie }, body: clip });
    const wrecked = await post(t.app, '/api/wreck', { scope: visitor, wreck: 'packages-gone' }, cookie);
    expect(wrecked.status).toBe(200);
    const view = (await (await get(t.app, `/api/line?scope=${visitor}&fresh=1`, cookie)).json()) as { fallen: boolean; current: number };
    expect(view.fallen).toBe(true);
    const moved = await post(t.app, '/api/move', { scope: visitor, toDot: view.current, how: 'button' }, cookie);
    expect(moved.status).toBe(200);
    // A request the Line refuses is kept as refused, with no body of the request.
    expect((await post(t.app, '/api/wreck', { scope: visitor, wreck: 'no-such-wreck' }, cookie)).status).toBe(400);

    const mid = await replay();
    expect(mid.ended).toBe(false);
    expect(mid.events.length).toBeGreaterThan(5);
    expect((await get(t.app, '/replay.json')).status).toBe(200);
  }, 240_000);

  it('closes the file when the visit ends', async () => {
    expect((await post(t.app, '/api/try/end', { visitorId: visitor }, cookie)).status).toBe(200);
    const r = await replay();
    expect(r.ended).toBe(true);
    expect(r.where).toBe('laptop stand-in');
    expect(Date.parse(r.recorded_at)).not.toBeNaN();
    const kinds = r.events.map((e) => e.kind);
    expect(kinds[0]).toBe('start');
    expect(kinds[kinds.length - 1]).toBe('end');
    expect(kinds.filter((k) => k === 'wreck')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'move')).toHaveLength(1);
    expect(kinds).toContain('wreck-refused');
    expect(kinds).toContain('terminal');
    // Two line reads that said the same thing are kept once; the read after the wreck is kept too.
    expect(kinds.filter((k) => k === 'line').length).toBeGreaterThanOrEqual(2);
    expect(kinds.slice(0, 3)).toEqual(['start', 'line', 'terminal']);

    // The feed of the guest's own machine is kept beside the steps, with no visitor id and nothing of the child's machine.
    const hood = r.events.filter((e) => e.kind === 'hood').map((e) => (e as unknown as { hood: { kind: string; sprite: string; text: string } }).hood);
    expect(hood.map((h) => h.kind)).toEqual(expect.arrayContaining(['sentence', 'playtest', 'dot', 'wreck']));
    expect(hood.every((h) => h.sprite === '' || h.sprite.startsWith('guest-'))).toBe(true);
    expect(JSON.stringify(hood)).not.toContain(visitor);
    expect(JSON.stringify(hood)).not.toContain('pit-');

    // Every stream event of the change, in order, each with its time offset.
    const say = r.events.filter((e) => e.kind === 'say').map((e) => (e.event as { type: string }).type);
    expect(say[0]).toBe('heard');
    expect(say).toContain('dot');
    expect(say[say.length - 1]).toBe('done');
    for (const [i, e] of r.events.entries()) {
      expect(typeof e.t).toBe('number');
      expect(e.t).toBeGreaterThanOrEqual(i === 0 ? 0 : (r.events[i - 1]?.t ?? 0));
    }

    const wreck = r.events.find((e) => e.kind === 'wreck') as unknown as { wreck: string; verdict: { mine: { works: boolean } }; terminal: { mine: string }; before: { mine: string } };
    expect(wreck.wreck).toBe('packages-gone');
    expect(wreck.verdict.mine.works).toBe(false);
    expect(wreck.before.mine).toContain('game.json');
    expect(wreck.terminal.mine).toContain('No such file or directory');
    const move = r.events.find((e) => e.kind === 'move') as unknown as { receipt: { toDot: number; verdict: { works: boolean }; lines: string[] } };
    expect(move.receipt.verdict.works).toBe(true);
    expect(move.receipt.lines.length).toBeGreaterThan(0);
  }, 120_000);

  it('keeps no header, cookie, sound or visitor id', async () => {
    const text = readFileSync(file(), 'utf8');
    expect(text).not.toContain(visitor);
    expect(text).not.toContain('sandpit_visitor');
    expect(text).not.toContain('RIFF');
    const keys = [...keysOf(JSON.parse(text))];
    for (const key of keys) expect(key).not.toMatch(/header|cookie|audio|visitor/iu);
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual(['ended', 'events', 'recorded_at', 'where']);
    // The file is replaced whole: no half-written copy is left beside it.
    expect(readdirSync(t.dataDir).filter((name) => name.startsWith('replay.json'))).toEqual(['replay.json']);
  });

  it('records one session: a later visit is not added', async () => {
    const before = readFileSync(file(), 'utf8');
    const next = (await (await post(t.app, '/api/try/start', {})).json()) as { visitorId: string };
    await get(t.app, `/api/line?scope=${next.visitorId}`, `sandpit_visitor=${next.visitorId}`);
    await post(t.app, '/api/try/end', { visitorId: next.visitorId }, `sandpit_visitor=${next.visitorId}`);
    await recorderOf(t.world)?.flushed();
    expect(readFileSync(file(), 'utf8')).toBe(before);
  }, 120_000);
});

describe('scrub', () => {
  it('drops header, cookie, sound and visitor-id fields and replaces the id wherever it is written', () => {
    const id = 'a'.repeat(32);
    expect(scrub({ ok: 1, headers: { a: 'b' }, cookie: 'x', audio: [1], visitorId: id, deep: [{ scope: id, url: `/pit/${id}/game/` }] }, id))
      .toEqual({ ok: 1, deep: [{ scope: 'visitor', url: '/pit/visitor/game/' }] });
  });
});

describe('a Line started without SANDPIT_RECORD', () => {
  it('has no recorder and writes no file', async () => {
    const plain = await makeLine('record-off', { pit: false, needMb: 20 });
    try {
      expect(recorderOf(plain.world)).toBeNull();
      await post(plain.app, '/api/try/end', { visitorId: 'b'.repeat(32) });
      expect(existsSync(join(plain.dataDir, 'replay.json'))).toBe(false);
    } finally {
      await plain.close();
    }
  });
});

describe('the recording the replay page plays', () => {
  it('is served by the Line as the files in site/replay, and nothing else from that folder', async () => {
    const plain = await makeLine('record-site', { pit: false, needMb: 20 });
    try {
      const dir = join(plain.world.repoDir, 'site', 'replay');
      const res = await get(plain.app, '/replay/session.json');
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(readFileSync(join(dir, 'session.json'), 'utf8'));
      const game = readdirSync(dir).find((name) => /^dot-\d+\.html$/u.test(name)) as string;
      const page = await get(plain.app, `/replay/${game}`);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-type')).toContain('text/html');
      expect(page.headers.get('content-security-policy')).toContain('sandbox allow-scripts');
      expect((await get(plain.app, '/replay/dot-999999.html')).status).toBe(404);
      expect((await get(plain.app, '/replay/..%2F..%2Fpackage.json')).status).toBe(404);
      // The page itself is still the app shell.
      expect((await get(plain.app, '/replay')).headers.get('content-type')).toContain('text/html');
    } finally {
      await plain.close();
    }
  });
});
