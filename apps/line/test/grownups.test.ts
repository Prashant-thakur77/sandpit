// The grown-up routes on a real local Line: setup, signing in and its limits, the session cookie,
// approvals, the watch link, the passphrase change and "delete everything".
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { COOKIE_NAME, line, newSession, signSession } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newSetupCode } from '../src/index.js';
import { cleanTemp, cookieFrom, dotOf, get, grown, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

const PIT = 'pit-sample';
const PASS = 'four quiet green horses';
const NEXT = 'seven loud purple otters';
const VISITOR = `sandpit_visitor=${'ab'.repeat(16)}`;

let t: TestLine;
let clock = Date.parse('2026-12-29T10:00:00.000Z');
let cookie = '';

const json = async (res: Response): Promise<Record<string, unknown>> => (await res.json()) as Record<string, unknown>;

beforeAll(async () => {
  t = await makeLine('grown', { now: () => new Date(clock).toISOString() });
}, 420_000);

afterAll(async () => {
  await t.close();
  cleanTemp();
});

describe('setup', () => {
  it('starts at the code step and says nothing about the child', async () => {
    const state = await json(await get(t.app, '/api/grown-ups/state'));
    expect(state).toMatchObject({ setup: 'code', signedIn: false, alias: 'sample' });
    expect(state.waiting).toBeUndefined();
  });

  it('refuses a POST without the header or with another Origin', async () => {
    expect((await post(t.app, '/api/grown-ups/setup', { step: 'code', code: 'x' })).status).toBe(403);
    expect((await grown(t.app, '/api/grown-ups/setup', { step: 'code', code: 'x' }, undefined, { origin: 'http://elsewhere.example' })).status).toBe(403);
  });

  it('refuses a wrong code and takes the right one once', async () => {
    const code = newSetupCode(t.world);
    expect((await grown(t.app, '/api/grown-ups/setup', { step: 'code', code: 'not-the-code' })).status).toBe(403);
    const ok = await grown(t.app, '/api/grown-ups/setup', { step: 'code', code });
    expect(await json(ok)).toMatchObject({ ok: true, setup: 'passphrase' });
    cookie = cookieFrom(ok);
    expect(cookie.startsWith(`${COOKIE_NAME}=`)).toBe(true);
    expect(ok.headers.get('set-cookie')).toContain('HttpOnly');
    expect(ok.headers.get('set-cookie')).toContain('SameSite=Lax');
    // The code is used up, and a step out of turn changes nothing.
    expect((await grown(t.app, '/api/grown-ups/setup', { step: 'code', code })).status).toBe(409);
  });

  it('needs the session the code started for the rest of the steps', async () => {
    expect((await grown(t.app, '/api/grown-ups/setup', { step: 'passphrase', passphrase: PASS, again: PASS })).status).toBe(401);
    expect((await grown(t.app, '/api/grown-ups/setup', { step: 'passphrase', passphrase: 'short', again: 'short' }, cookie)).status).toBe(400);
    expect(await json(await grown(t.app, '/api/grown-ups/setup', { step: 'passphrase', passphrase: PASS, again: PASS }, cookie))).toMatchObject({ setup: 'connections' });
    expect(t.world.db.kvGet('parent.hash')).not.toContain(PASS);
    expect(await json(await grown(t.app, '/api/grown-ups/setup', { step: 'connections' }, cookie))).toMatchObject({ setup: 'consent' });
    expect((await grown(t.app, '/api/grown-ups/setup', { step: 'consent', guardian: true, agree: false }, cookie)).status).toBe(400);
    expect(await json(await grown(t.app, '/api/grown-ups/setup', { step: 'consent', guardian: true, agree: true }, cookie))).toMatchObject({ setup: 'making' });
    expect(await json(await grown(t.app, '/api/grown-ups/setup', { step: 'making' }, cookie))).toMatchObject({ setup: 'done' });
    expect(t.world.db.approvals().filter((a) => a.kind === 'consent')).toMatchObject([{ decision: 'yes' }]);
  });
});

describe('signing in', () => {
  it('shows the state to a session and to nobody else', async () => {
    const state = await json(await get(t.app, '/api/grown-ups/state', cookie));
    expect(state).toMatchObject({ setup: 'done', signedIn: true, alias: 'sample', standIn: true, waiting: [], watch: { on: false, url: null }, consent: { decision: 'yes' } });
    expect(state.connections).toMatchObject({ platform: 'stand-in' });
    const out = await get(t.app, '/api/grown-ups/state');
    expect(out.status).toBe(401);
    expect(await json(out)).toMatchObject({ signedIn: false, setup: 'done' });
  });

  it('refuses a forged cookie, an expired one and a guest', async () => {
    const now = Math.floor(clock / 1000);
    const forged = `${COOKIE_NAME}=${signSession(newSession('aa', now, 0), 'x'.repeat(40))}`;
    expect((await get(t.app, '/api/grown-ups/state', forged)).status).toBe(401);
    const tampered = `${cookie.slice(0, -3)}abc`;
    expect((await get(t.app, '/api/grown-ups/state', tampered)).status).toBe(401);
    const old = `${COOKIE_NAME}=${signSession({ ...newSession('bb', now - 90_000, 0) }, t.world.secret())}`;
    expect((await get(t.app, '/api/grown-ups/state', old)).status).toBe(401);
    expect((await get(t.app, '/api/grown-ups/state', `${cookie}; ${VISITOR}`)).status).toBe(403);
    expect((await grown(t.app, '/api/grown-ups/decide', { approvalId: 1, decision: 'yes' }, `${cookie}; ${VISITOR}`)).status).toBe(403);
    // No session is 401 even when the header is missing too; a session without the header is 403.
    expect((await post(t.app, '/api/grown-ups/delete-all', { confirm: 'sample' })).status).toBe(401);
    expect((await post(t.app, '/api/grown-ups/delete-all', { confirm: 'sample' }, cookie)).status).toBe(403);
  });

  it('signs out, then counts wrong passphrases and locks after five', async () => {
    expect((await grown(t.app, '/api/grown-ups/logout', {}, cookie)).status).toBe(200);
    expect((await get(t.app, '/api/grown-ups/state', cookie)).status).toBe(401);
    // The wrong setup code earlier counted against this address; its window has passed.
    clock += 16 * 60 * 1000;
    for (let i = 0; i < 5; i += 1) {
      const res = await grown(t.app, '/api/grown-ups/login', { passphrase: `wrong guess number ${i}` });
      expect(res.status).toBe(401);
      expect(await json(res)).toMatchObject({ error: 'wrong', triesLeft: 4 - i });
      expect(res.headers.get('set-cookie')).toBeNull();
    }
    const locked = await grown(t.app, '/api/grown-ups/login', { passphrase: PASS });
    expect(locked.status).toBe(429);
    expect(await json(locked)).toMatchObject({ error: 'locked' });
    // Another address is not locked out by this one, and the lock ends with its window.
    const other = await grown(t.app, '/api/grown-ups/login', { passphrase: 'wrong again here' }, undefined, { 'x-forwarded-for': '203.0.113.9' });
    expect(other.status).toBe(401);
    clock += 16 * 60 * 1000;
    const ok = await grown(t.app, '/api/grown-ups/login', { passphrase: PASS });
    expect(ok.status).toBe(200);
    cookie = cookieFrom(ok);
    expect((await get(t.app, '/api/grown-ups/state', cookie)).status).toBe(200);
    expect(JSON.stringify(t.world.db.kvJson('login.fails'))).not.toContain('203.0.113.9');
  });
});

describe('the watch link', () => {
  let approvalId = 0;

  it('is the same 404 for an unknown alias and for one nobody said yes to', async () => {
    const off = await get(t.app, '/watch/sample/game');
    const unknown = await get(t.app, '/watch/nobody/game');
    expect(off.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await off.text()).toBe(await unknown.text());
    expect((await get(t.app, '/watch/sample/info')).status).toBe(404);
  });

  it('a child asking raises one approval and an act, and asking again adds nothing', async () => {
    dotOf(await sayEvents(t.app, { scope: 'me', text: 'make the cat faster' }));
    await t.world.idle();
    const events = await sayEvents(t.app, { scope: 'me', text: 'show grandma my game', as: 'ask-grown-up' });
    const asked = events.find((e) => e.type === 'asked');
    expect(asked?.type).toBe('asked');
    approvalId = asked?.type === 'asked' ? asked.approvalId : 0;
    expect(t.world.db.approvals().find((a) => a.id === approvalId)).toMatchObject({ kind: 'publish', decision: null, payload: { alias: 'sample' } });
    expect(t.world.db.acts(null).find((a) => a.kind === 'asked-grown-up')).toMatchObject({ becauseRef: `approvals:${approvalId}` });
    const again = await sayEvents(t.app, { scope: 'me', text: 'show grandma my game', as: 'ask-grown-up' });
    expect(again.some((e) => e.type === 'asked')).toBe(false);
    expect(JSON.stringify(again)).toContain(line('already-asked'));
    expect(t.world.db.approvals().filter((a) => a.kind === 'publish')).toHaveLength(1);
    expect((await get(t.app, '/watch/sample/game')).status).toBe(404);
    const state = await json(await get(t.app, '/api/grown-ups/state', cookie));
    expect(state.waiting).toMatchObject([{ id: approvalId, kind: 'publish' }]);
  });

  it('only a session may decide, and a yes turns the link on', async () => {
    expect((await grown(t.app, '/api/grown-ups/decide', { approvalId, decision: 'yes' })).status).toBe(401);
    expect((await grown(t.app, '/api/grown-ups/decide', { approvalId: 9999, decision: 'yes' }, cookie)).status).toBe(404);
    expect((await grown(t.app, '/api/grown-ups/decide', { approvalId, decision: 'maybe' }, cookie)).status).toBe(400);
    const yes = await json(await grown(t.app, '/api/grown-ups/decide', { approvalId, decision: 'yes' }, cookie));
    expect(yes).toMatchObject({ ok: true, watch: { on: true, approvalId } });
    const info = await json(await get(t.app, '/watch/sample/info'));
    expect(info).toMatchObject({ alias: 'sample', hasGame: true });
    const game = await get(t.app, '/watch/sample/game');
    expect(game.status).toBe(200);
    expect(game.headers.get('content-security-policy')).toContain('sandbox');
    const html = await game.text();
    expect(html.toLowerCase()).toContain('<!doctype html>');
    // The page holds the game and nothing of the Notebook or the sentences.
    expect(html).not.toContain('show grandma');
    expect((await get(t.app, '/watch/sample/game/index.html')).status).toBe(200);
    expect((await get(t.app, '/watch/sample/game/other.js')).status).toBe(404);
    expect((await get(t.app, '/watch/nobody/game')).status).toBe(404);
  });

  it('is switched off by a no, and by taking consent back', async () => {
    await grown(t.app, '/api/grown-ups/decide', { approvalId, decision: 'no' }, cookie);
    expect((await get(t.app, '/watch/sample/game')).status).toBe(404);
    await grown(t.app, '/api/grown-ups/decide', { approvalId, decision: 'yes' }, cookie);
    expect((await get(t.app, '/watch/sample/game')).status).toBe(200);
    expect(await json(await grown(t.app, '/api/grown-ups/setup', { step: 'withdraw-consent' }, cookie))).toMatchObject({ ok: true, consent: { decision: 'no' } });
    expect((await get(t.app, '/watch/sample/game')).status).toBe(404);
    // With consent taken back the game does not change either.
    const refused = await sayEvents(t.app, { scope: 'me', text: 'make the cat bigger' });
    expect(refused.some((e) => e.type === 'dot')).toBe(false);
    expect(JSON.stringify(refused)).toContain(line('consent-off'));
    await grown(t.app, '/api/grown-ups/setup', { step: 'consent', guardian: true, agree: true }, cookie);
    expect((await get(t.app, '/watch/sample/game')).status).toBe(200);
  });
});

describe('the passphrase and delete everything', () => {
  it('changes the passphrase with the old one, and ends every other session', async () => {
    const other = cookieFrom(await grown(t.app, '/api/grown-ups/login', { passphrase: PASS }));
    expect((await grown(t.app, '/api/grown-ups/passphrase', { old: 'not the old one at all', new: NEXT }, cookie)).status).toBe(401);
    expect((await grown(t.app, '/api/grown-ups/passphrase', { old: PASS, new: 'weak' }, cookie)).status).toBe(400);
    const changed = await grown(t.app, '/api/grown-ups/passphrase', { old: PASS, new: NEXT }, cookie);
    expect(changed.status).toBe(200);
    cookie = cookieFrom(changed);
    expect((await get(t.app, '/api/grown-ups/state', cookie)).status).toBe(200);
    expect((await get(t.app, '/api/grown-ups/state', other)).status).toBe(401);
    clock += 16 * 60 * 1000;
    expect((await grown(t.app, '/api/grown-ups/login', { passphrase: PASS })).status).toBe(401);
    expect((await grown(t.app, '/api/grown-ups/login', { passphrase: NEXT })).status).toBe(200);
  });

  it('deletes everything it can, keeps the machine without the installer flag, and lists the rest', async () => {
    t.world.db.insertWord('Zorblax', 'fixed', t.world.now());
    expect((await grown(t.app, '/api/grown-ups/delete-all', { confirm: 'wrong' }, cookie)).status).toBe(400);
    t.calls.length = 0;
    const res = await grown(t.app, '/api/grown-ups/delete-all', { confirm: 'sample' }, cookie);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ ok: true, pitDestroyed: false });
    expect((body.deleteChecklist as unknown[]).length).toBe(5);
    expect(t.calls).not.toContain(`destroy(${PIT})`);
    expect(t.calls).toContain(`restore(${PIT},golden)`);
    expect(t.world.db.wordRows()).toEqual([]);
    expect(t.world.db.acts(null)).toEqual([]);
    expect(t.world.db.approvals().map((a) => a.kind)).toEqual(['delete-all']);
    expect(existsSync(join(t.dataDir, 'playables'))).toBe(false);
    expect((await t.world.driver.listCheckpoints(PIT)).map((c) => c.id).filter((id) => /^(d|pre)\d+$/u.test(id)).length).toBeLessThanOrEqual(1);
    // The child's page still opens on a new game, and no dot id is used twice.
    const game = t.world.db.gameByAlias('sample');
    expect(game).not.toBeNull();
    const dots = t.world.db.dotsOf([game?.id ?? 0]);
    expect(dots.map((d) => d.kind)).toEqual(['start']);
    expect(dots[0]?.id).toBeGreaterThan(2);
    // The session and the passphrase are still there; the checklist can be ticked.
    const ticked = await json(await grown(t.app, '/api/grown-ups/setup', { step: 'tick', item: 'folder' }, cookie));
    expect((ticked.deleteChecklist as { item: string; done: boolean }[]).find((i) => i.item === 'folder')?.done).toBe(true);
    expect((await get(t.app, '/watch/sample/game')).status).toBe(404);
  });
});
