// The guest sandpit on the laptop stand-in: a visitor's fork with the sample line, the red button,
// the pull back, and the git twin beside it.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { line } from '@sandpit/core';
import type { Game, MoveReceipt, PlaytestVerdict } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SAMPLE_SENTENCES, TWIN } from '../src/index.js';
import type { LineView } from '../src/index.js';
import { cleanTemp, dotOf, get, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

interface Wrecked {
  wreck: string;
  steps: { id: string; code: number }[];
  terminal: { mine: { before: string; after: string }; twin: { before: string; after: string } | null };
  verdict: { mine: PlaytestVerdict; twin: PlaytestVerdict | null };
  left: { wrecks: number; changes: number };
  where: string;
}
interface Recovery { commands: string; output: string; verdict: PlaytestVerdict; terminal: string; childText: string }

let t: TestLine;
let visitor = '';
let cookie = '';
let fork = '';
let myDot = 0;
let jump = 0;

const root = (sprite: string): string => join(t.dataDir, 'sprites', sprite, 'root');
async function view(): Promise<LineView> {
  return (await (await get(t.app, `/api/line?scope=${visitor}&fresh=1`, cookie)).json()) as LineView;
}
async function game(sprite: string): Promise<Game> {
  return (await t.world.pit.state(sprite)).game as Game;
}

beforeAll(async () => {
  t = await makeLine('guest', { needMb: 500 });
}, 300_000);

afterAll(async () => {
  await t?.close();
  cleanTemp();
});

describe('a guest visit', () => {
  it('starts on a guest fork with the sample line, a ready checkpoint and the git twin', async () => {
    const res = await post(t.app, '/api/try/start', {});
    expect(res.status).toBe(200);
    const started = (await res.json()) as { visitorId: string; fork: string; live: boolean; state: string; left: { changes: number; wrecks: number; seconds: number; usd: number; blocked: null } };
    expect(started.visitorId).toMatch(/^[0-9a-f]{32}$/u);
    expect(started).toMatchObject({ fork: 'guest-1', live: false, state: 'stand-in', left: { changes: 8, wrecks: 3, usd: 0.4, blocked: null } });
    visitor = started.visitorId;
    fork = started.fork;
    cookie = `sandpit_visitor=${visitor}`;
    expect(res.headers.get('set-cookie')).toContain(`sandpit_visitor=${visitor}`);
    expect(res.headers.get('set-cookie')).toContain('HttpOnly');

    const v = await view();
    expect(v.dots.map((d) => d.sentence)).toEqual(['a cat game', ...SAMPLE_SENTENCES]);
    expect(v.dots.every((d) => d.works && d.holder === 'guest-1' && d.scope === 'machine')).toBe(true);
    expect(v.dots.slice(1).every((d) => d.path === 'rule')).toBe(true);
    expect(v.current).toBe(v.dots[12]?.id);
    expect(v.fallen).toBe(false);

    // The fork was made from the golden checkpoint and holds its own save for every sample dot.
    // The twin is a fork of the guest fork's `ready` save, so the sample line is built once.
    expect(t.calls).toContain('fork(pit-sample,golden,guest-1)');
    expect(t.calls).toContain(`fork(guest-1,ready,${TWIN})`);
    expect(t.calls.filter((c) => c.startsWith('checkpoint(guest-1,pre'))).toEqual([]);
    const saved = (await t.world.driver.listCheckpoints('guest-1')).map((c) => c.id);
    expect(saved).toEqual([...v.dots.map((d) => `d${d.id}`), 'ready']);
    expect((await t.world.driver.listCheckpoints(TWIN)).map((c) => c.id)).toEqual(['ready']);
    expect(JSON.stringify(await game(TWIN))).toBe(JSON.stringify(await game('guest-1')));
    expect((await game('guest-1')).name).toBe('Cat Dash');
    // The twin's line is its project history: one commit for each sample sentence after the opening one.
    const log = await t.world.driver.exec(TWIN, 'cd "$HOME/game" && git log --oneline | wc -l');
    expect(Number(log.stdout.trim())).toBe(13);
    expect((await get(t.app, `/pit/${visitor}/game/`, cookie)).status).toBe(200);
    expect((await get(t.app, `/pit/${visitor}-git/game/`, cookie)).status).toBe(200);
  }, 120_000);

  it('gives the same visit again when asked again', async () => {
    const again = (await (await post(t.app, '/api/try/start', {}, cookie)).json()) as { visitorId: string; fork: string };
    expect(again).toMatchObject({ visitorId: visitor, fork: 'guest-1' });
  });

  it('never reaches the child: scope me is refused on every guest route', async () => {
    for (const path of ['/api/line?scope=me', '/api/folder?scope=me', '/api/memory?scope=me&q=cat', '/api/terminal?scope=me', '/pit/me/game/']) {
      expect((await get(t.app, path, cookie)).status, path).toBe(403);
    }
    expect((await post(t.app, '/api/say', { scope: 'me', text: 'make the cat purple' }, cookie)).status).toBe(403);
    expect((await post(t.app, '/api/move', { scope: 'me', toDot: 1, how: 'pull' }, cookie)).status).toBe(403);
    expect((await post(t.app, '/api/wreck', { scope: 'me', wreck: 'everything' }, cookie)).status).toBe(403);
    expect((await post(t.app, '/api/wreck', { scope: 'me', wreck: 'everything' })).status).toBe(403);
    expect((await get(t.app, `/api/line?scope=${'0'.repeat(32)}`)).status).toBe(403);
    // A guest cannot move to a dot of the child's line either.
    const res = await post(t.app, '/api/move', { scope: visitor, toDot: 1, how: 'pull' }, cookie);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'not-yours' });
    const notebook = (await (await get(t.app, '/api/notebook', cookie)).json()) as { sample: boolean };
    expect(notebook.sample).toBe(true);
  });

  it('changes the game by the normal path, inside the visitor budget', async () => {
    const before = (await game(fork)).hero.jump;
    const events = await sayEvents(t.app, { scope: visitor, text: 'make the cat jump higher' }, cookie);
    const dot = dotOf(events);
    expect(dot).toMatchObject({ works: true, path: 'rule' });
    myDot = dot.id;
    jump = (await game(fork)).hero.jump;
    expect(jump).toBeGreaterThan(before);
    expect(t.world.db.visitor(visitor)).toMatchObject({ changes: 1, wrecks: 0 });
    const v = await view();
    expect(v.dots).toHaveLength(14);
    expect(v.current).toBe(myDot);
    expect(v.left).toMatchObject({ changes: 7, wrecks: 3 });
    const order = await sayEvents(t.app, { scope: visitor, text: 'if it breaks, go back' }, cookie);
    expect(order.find((e) => e.type === 'refused')).toEqual({ type: 'refused', why: line('guest-not-allowed-long') });
    expect(t.world.db.orders()).toHaveLength(0);
    expect((await post(t.app, '/api/say', { scope: visitor, text: 'x'.repeat(201) }, cookie)).status).toBe(400);
  });
});

describe('wreck everything', () => {
  it('refuses a wreck that is not on the guest list', async () => {
    expect((await post(t.app, '/api/wreck', { scope: visitor, wreck: 'no-op' }, cookie)).status).toBe(400);
    expect((await post(t.app, '/api/wreck', { scope: visitor, wreck: 'rm -rf /' }, cookie)).status).toBe(400);
  });

  it('kills both games, and the terminal shows it', async () => {
    const res = await post(t.app, '/api/wreck', { scope: visitor, wreck: 'everything' }, cookie);
    expect(res.status).toBe(200);
    const w = (await res.json()) as Wrecked;
    expect(w.wreck).toBe('everything');
    expect(w.steps).toHaveLength(5);
    expect(w.steps.every((s) => s.code === 0)).toBe(true);
    expect(w.verdict.mine.works).toBe(false);
    expect(w.verdict.twin?.works).toBe(false);
    expect(w.terminal.mine.before).toContain('node_modules');
    expect(w.terminal.mine.before).toContain('game.json');
    expect(w.terminal.mine.after).toContain('No such file or directory');
    expect(w.terminal.twin?.after).toContain('No such file or directory');
    expect(w.terminal.mine.after).toContain('sandpit: wrecked');
    expect(w.terminal.mine.after).not.toContain(t.dataDir);
    expect(w.left.wrecks).toBe(2);
    expect(w.where).toBe('laptop stand-in');
    expect(statSync(join(root(fork), 'home', 'junk.bin')).size).toBe(5 * 1048576);
    expect(existsSync(join(root(fork), 'home', 'game'))).toBe(false);
    expect(existsSync(join(root(TWIN), 'home', 'game'))).toBe(false);
    // The child's own machine was not touched.
    expect(existsSync(join(root('pit-sample'), 'home', 'game', 'game.json'))).toBe(true);
    expect(existsSync(join(root('pit-sample'), 'home', 'junk.bin'))).toBe(false);

    expect((await get(t.app, `/pit/${visitor}/game/`, cookie)).status).toBe(503);
    expect((await get(t.app, `/pit/${visitor}-git/game/`, cookie)).status).toBe(503);
    expect((await view()).fallen).toBe(true);
    const pane = (await (await get(t.app, `/api/terminal?scope=${visitor}`, cookie)).json()) as { mine: string; twin: string };
    expect(pane.mine).toContain('No such file or directory');
    expect(pane.twin).toContain('No such file or directory');
  });

  it('a pull back revives the guest fork: the whole machine, with the visitor\'s change', async () => {
    t.calls.length = 0;
    const res = await post(t.app, '/api/move', { scope: visitor, toDot: myDot, how: 'pull' }, cookie);
    expect(res.status).toBe(200);
    const receipt = (await res.json()) as MoveReceipt;
    expect(receipt).toMatchObject({ toDot: myDot, sprite: fork, checkpointId: `d${myDot}`, restored: true, bootChanged: true, notebookUnchanged: true, aheadSprite: null, where: 'laptop stand-in' });
    expect(receipt.verdict.works).toBe(true);
    expect(t.calls.some((c) => c.startsWith('fork('))).toBe(false);
    expect((await game(fork)).hero.jump).toBe(jump);
    expect(existsSync(join(root(fork), 'home', 'junk.bin'))).toBe(false);
    expect((await get(t.app, `/pit/${visitor}/game/`, cookie)).status).toBe(200);
    expect((await view()).fallen).toBe(false);
    expect(t.world.db.movesOf([t.world.db.kvJson<{ gameId: number }>(`visit:${visitor}`)?.gameId ?? 0])).toHaveLength(1);
  });

  it('git cannot bring the twin back after "everything"', async () => {
    const res = await post(t.app, '/api/twin/recover', { scope: visitor }, cookie);
    expect(res.status).toBe(200);
    const r = (await res.json()) as Recovery;
    expect(r.commands).toMatch(/^git reset --hard [0-9a-f]{7,12} && git clean -fd$/u);
    expect(r.verdict.works).toBe(false);
    expect(r.childText).toBe('Git could not bring this back.');
    expect(r.output).not.toContain(t.dataDir);
    expect(existsSync(join(root(TWIN), 'home', 'junk.bin'))).toBe(true);
    expect((await get(t.app, `/pit/${visitor}-git/game/`, cookie)).status).toBe(503);
  });

  it('after a wreck of just a tracked file, git does bring the twin back', async () => {
    const res = await post(t.app, '/api/wreck', { scope: visitor, wreck: 'game-file-broken' }, cookie);
    expect(res.status).toBe(200);
    const w = (await res.json()) as Wrecked;
    // The twin was put back to `ready` and brought level with the visitor's game before this wreck.
    expect(w.terminal.twin?.before).toContain('game.json');
    expect(w.verdict.mine.works).toBe(false);
    expect(w.verdict.twin?.works).toBe(false);
    expect(w.left.wrecks).toBe(1);
    const r = (await (await post(t.app, '/api/twin/recover', { scope: visitor }, cookie)).json()) as Recovery;
    expect(r.verdict.works).toBe(true);
    expect(r.childText).toBe('Git fixed this one too.');
    expect((await game(TWIN)).hero.jump).toBe(jump);
    expect((await get(t.app, `/pit/${visitor}-git/game/`, cookie)).status).toBe(200);
    const back = (await (await post(t.app, '/api/move', { scope: visitor, toDot: myDot, how: 'pull' }, cookie)).json()) as MoveReceipt;
    expect(back.verdict.works).toBe(true);
    const evidence = readFileSync(join(t.dataDir, 'evidence', 'wrecks-guest.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { arm: string; origin: string; where: string });
    expect(evidence.length).toBeGreaterThanOrEqual(4);
    expect(evidence.every((e) => e.origin === 'guest' && e.where === 'laptop stand-in')).toBe(true);
  });
});

describe('the end of a visit', () => {
  it('puts the fork back to ready, blanks the visit and gives the next visitor the sample line', async () => {
    const sample = await t.world.connectors.memory.count('guest-1');
    const res = await post(t.app, '/api/try/end', { visitorId: visitor }, cookie);
    expect(await res.json()).toEqual({ ok: true });
    expect(t.world.db.visitor(visitor)?.endedAt).not.toBeNull();
    expect((await get(t.app, `/api/line?scope=${visitor}`, cookie)).status).toBe(403);
    expect(t.world.db.dot(myDot)).toMatchObject({ sentence: '', summary: '', steps: [] });
    expect(await t.world.connectors.memory.count('guest-1')).toBe(sample - 1);
    expect((await game('guest-1')).hero.jump).toBeLessThan(jump);
    expect((await t.world.driver.listCheckpoints('guest-1')).map((c) => c.id)).not.toContain(`d${myDot}`);
    expect(t.world.db.movesOf(t.world.db.games().map((g) => g.id)).filter((m) => m.how === 'guest-reset')).toHaveLength(1);

    const next = (await (await post(t.app, '/api/try/start', {})).json()) as { visitorId: string; fork: string };
    expect(next.fork).toBe('guest-1');
    expect(next.visitorId).not.toBe(visitor);
    const line2 = (await (await get(t.app, `/api/line?scope=${next.visitorId}`)).json()) as LineView;
    expect(line2.dots.map((d) => d.sentence)).toEqual(['a cat game', ...SAMPLE_SENTENCES]);
    const made = dotOf(await sayEvents(t.app, { scope: next.visitorId, text: 'make the cat faster' }));
    expect(made.id).toBeGreaterThan(myDot);
    expect((await post(t.app, '/api/try/end', { visitorId: next.visitorId })).status).toBe(200);
  // This file makes more than 25 saves, restores and forks inside a minute, so one of them waits for the limiter.
  }, 150_000);
});
