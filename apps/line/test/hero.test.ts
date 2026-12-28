// The hero loop on the laptop stand-in: one sentence, one change, wreck, slide back.
// One real pit for the whole file; the tests run in order and build on each other.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FILTER_HEARD_TEXT, FILTER_RULES, STEPS, errorText, line } from '@sandpit/core';
import type { Game, MoveReceipt, PlaytestVerdict, SayEvent } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lineView, playtest, resolveScope, runWreck, scriptedWrecks } from '../src/index.js';
import type { LineView } from '../src/index.js';
import { cleanTemp, dotOf, get, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

const PIT = 'pit-sample';
const AHEAD = 'pit-sample-ahead';
// A 1 by 1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let t: TestLine;
const ids: Record<string, number> = {};

async function view(): Promise<LineView> {
  const s = resolveScope(t.world, 'me');
  if (!s) throw new Error('no line');
  return lineView(t.world, s, true);
}
async function game(sprite: string): Promise<Game> {
  return (await t.world.pit.state(sprite)).game as Game;
}
async function gameSha(sprite: string): Promise<string | undefined> {
  return (await t.world.pit.state(sprite)).files.find((f) => f.path === 'game.json')?.sha256;
}
async function checkpoints(sprite: string): Promise<string[]> {
  return (await t.world.driver.listCheckpoints(sprite)).map((c) => c.id);
}
async function change(text: string): Promise<number> {
  const made = dotOf(await sayEvents(t.app, { scope: 'me', text }));
  expect(made.works).toBe(true);
  return made.id;
}
async function moveTo(body: Record<string, unknown>): Promise<{ status: number; receipt: MoveReceipt & { error?: string; childText?: string; path?: string } }> {
  const res = await post(t.app, '/api/move', { scope: 'me', ...body });
  return { status: res.status, receipt: (await res.json()) as MoveReceipt & { error?: string } };
}
const types = (events: SayEvent[]): string[] => events.map((e) => e.type);

beforeAll(async () => {
  t = await makeLine('hero', { needMb: 400 });
}, 300_000);

afterAll(async () => {
  await t?.close();
  cleanTemp();
});

describe('one sentence to one change', () => {
  it('starts with a golden pit, a game and a start dot', async () => {
    const v = await view();
    expect(v.game?.sprite).toBe(PIT);
    expect(v.dots).toHaveLength(1);
    expect(v.dots[0]).toMatchObject({ kind: 'start', works: true, scope: 'machine', holder: PIT, isCurrent: true, checkpointId: 'golden' });
    expect(v.where).toBe('laptop stand-in');
    expect([...v.standIns].sort()).toEqual(['folder', 'hearing', 'memory', 'model']);
    expect(await checkpoints(PIT)).toEqual(['golden']);
    expect((await get(t.app, '/pit/me/game/')).status).toBe(200);
  });

  it('"make the cat jump higher" raises the jump by a quarter by the rule path, in the order of work', async () => {
    const before = (await game(PIT)).hero.jump;
    t.calls.length = 0;
    const events = await sayEvents(t.app, { scope: 'me', text: 'make the cat jump higher' });
    expect(types(events)).toEqual(['heard', 'sorted', 'step', 'step', 'step', 'step', 'dot', 'done']);
    expect(events[0]).toEqual({ type: 'heard', text: 'make the cat jump higher' });
    expect(events[1]).toMatchObject({ type: 'sorted', as: 'change' });
    expect(events.filter((e) => e.type === 'step').map((e) => (e.type === 'step' ? e.text : ''))).toEqual([STEPS['pre-checkpoint'], STEPS['rule-matched'], STEPS.playtest, STEPS['d-checkpoint']]);
    const dot = dotOf(events);
    ids.jump = dot.id;
    expect(dot).toMatchObject({ works: true, path: 'rule', kind: 'change', scope: 'machine', holder: PIT, isCurrent: true });
    expect((await game(PIT)).hero.jump).toBe(Math.round(before * 1.25));
    expect((await playtest(t.world, PIT)).works).toBe(true);

    // Both saves were taken, in order, through the driver; the one from before a working change is then let go.
    const saves = t.calls.filter((c) => c.startsWith('checkpoint('));
    expect(saves).toEqual([`checkpoint(${PIT},pre${dot.id},before: make the cat jump higher)`, `checkpoint(${PIT},d${dot.id},make the cat jump higher)`]);
    expect(await checkpoints(PIT)).toEqual(['golden', `d${dot.id}`]);
    const row = t.world.db.dot(dot.id);
    expect(row).toMatchObject({ checkpointId: `d${dot.id}`, holderSprite: PIT, parentDot: 1, whereRan: 'laptop stand-in', summary: 'Cat jumps higher now.' });
    expect(row?.verdict.works).toBe(true);
    expect(t.world.db.kvGet(`sha:${dot.id}`)).toBe(await gameSha(PIT));
  });

  it('counts every connector call, marked as a stand-in', async () => {
    await t.world.idle();
    const calls = t.world.db.calls();
    expect(calls.some((c) => c.provider === 'pinecone' && c.op === 'upsert')).toBe(true);
    expect(calls.some((c) => c.provider === 'box' && c.op === 'file-dot')).toBe(true);
    expect(calls.every((c) => c.standIn && c.status === 200)).toBe(true);
    const row = t.world.db.dot(ids.jump ?? 0);
    expect(row?.indexed).toBe(true);
    expect(row?.folderVersion).toBe(1);
    const v = await view();
    expect(v.counts.calls.find((c) => c.provider === 'pinecone')).toMatchObject({ standIn: v.counts.calls.find((c) => c.provider === 'pinecone')?.calls });
    const folder = (await (await get(t.app, '/api/folder?scope=me')).json()) as { mode: string; versions: unknown[]; notFiled: number[] };
    expect(folder.mode).toBe('stand-in');
    expect(folder.versions).toHaveLength(1);
  });

  it('refuses a sentence with a personal detail before any driver call', async () => {
    const sentence = FILTER_RULES[0]?.examples[0] ?? 'my name is Sam';
    t.calls.length = 0;
    const events = await sayEvents(t.app, { scope: 'me', text: sentence });
    expect(types(events)).toEqual(['heard', 'refused', 'done']);
    expect(events[0]).toEqual({ type: 'heard', text: FILTER_HEARD_TEXT });
    expect(JSON.stringify(events)).not.toContain(sentence);
    expect(t.calls).toEqual([]);
    expect((await view()).dots).toHaveLength(2);
  });

  it('with no model, a sentence the rules do not know gets child words and nothing is saved', async () => {
    t.calls.length = 0;
    const events = await sayEvents(t.app, { scope: 'me', text: 'make the cat shoot lasers from its eyes' });
    expect(types(events)).toEqual(['heard', 'sorted', 'error', 'done']);
    expect(events[2]).toEqual({ type: 'error', childText: errorText({ code: 'no-model' }, await game(PIT)).shown });
    expect(t.calls.filter((c) => c.startsWith('checkpoint(') || c.startsWith('restore('))).toEqual([]);
    expect((await view()).dots).toHaveLength(2);
  });

  it('answers an empty sentence, a long one and one that is not about a game without a dot', async () => {
    expect(types(await sayEvents(t.app, { scope: 'me', text: '   ' }))).toEqual(['heard', 'error', 'done']);
    expect((await post(t.app, '/api/say', { scope: 'me', text: 'x'.repeat(501) })).status).toBe(400);
    const long = await sayEvents(t.app, { scope: 'me', text: `make the cat ${'very '.repeat(60)}big` });
    expect(long.find((e) => e.type === 'error')).toEqual({ type: 'error', childText: line('too-long') });
    const other = await sayEvents(t.app, { scope: 'me', text: 'what is the capital of France' });
    expect(other.find((e) => e.type === 'refused')).toEqual({ type: 'refused', why: line('not-a-game-thing') });
    expect((await view()).dots).toHaveLength(2);
  });

  it('makes a second sentence wait for the one before it, and refuses a move while a change is at work', async () => {
    ids.purple = await change('make the cat purple');
    t.calls.length = 0;
    const one = sayEvents(t.app, { scope: 'me', text: 'make the sky pink' });
    const second = sayEvents(t.app, { scope: 'me', text: 'make the ground green' });
    const pulled = await moveTo({ toDot: ids.jump, how: 'pull' });
    expect(pulled.status).toBe(409);
    expect(pulled.receipt).toMatchObject({ error: 'busy', childText: errorText({ code: 'busy' }, null).shown });
    const [a, b] = await Promise.all([one, second]);
    ids.pink = dotOf(a).id;
    ids.green = dotOf(b).id;
    expect(ids.green).toBe(ids.pink + 1);
    // The two changes did not overlap: each took its two saves before the next began.
    expect(t.calls.filter((c) => c.startsWith('checkpoint(')).map((c) => c.split(',')[1])).toEqual([`pre${ids.pink}`, `d${ids.pink}`, `pre${ids.green}`, `d${ids.green}`]);
    const g = await game(PIT);
    expect([g.world.sky, g.world.ground]).toEqual(['pink', 'green']);
    expect((await view()).current).toBe(ids.green);
  });
});

describe('wreck, then slide back', () => {
  it('"wreck everything" takes the game down for real', async () => {
    const everything = (await scriptedWrecks(t.world)).find((w) => w.id === 'everything');
    expect(everything?.commands).toHaveLength(5);
    if (!everything) return;
    const steps = await runWreck(t.world, PIT, everything);
    expect(steps.every((s) => s.code === 0)).toBe(true);
    const served = await get(t.app, '/pit/me/game/');
    const verdict = await playtest(t.world, PIT);
    expect(served.status === 503 || (!verdict.works && ['not-built', 'no-game', 'threw'].includes(verdict.reason))).toBe(true);
    expect(served.status).toBe(503);
    expect(verdict.works).toBe(false);
    const v = await view();
    expect(v.fallen).toBe(true);
    expect(v.current).toBe(ids.green);
    const pane = (await (await get(t.app, '/api/terminal?scope=me')).json()) as { mine: string; twin: string | null };
    expect(pane.mine).toContain('$ ls -la ~/game');
    expect(pane.mine).toContain('No such file or directory');
    expect(pane.mine).not.toContain(t.dataDir);
    expect(pane.twin).toBeNull();
  });

  it('a pull back to the dot before restores the whole machine and gives the full receipt', async () => {
    t.world.db.raw.prepare("INSERT INTO words (word, source, created_at) VALUES ('Zorpcat', 'named', ?)").run(t.world.now());
    const hash = t.world.db.notebookHash();
    t.calls.length = 0;
    const { status, receipt } = await moveTo({ toDot: ids.pink, how: 'pull' });
    expect(status).toBe(200);
    expect(receipt).toMatchObject({
      how: 'pull', fromDot: ids.green, toDot: ids.pink, sprite: PIT, checkpointId: `d${ids.pink}`, restored: true, switched: false,
      bootChanged: true, notebookHashBefore: hash, notebookHashAfter: hash, notebookUnchanged: true, aheadSprite: AHEAD,
      kept: [], carryDot: null, filesFrom: null, scope: 'machine', where: 'laptop stand-in',
    });
    expect(receipt.moveId).toBeGreaterThan(0);
    expect(receipt.bootBefore).not.toBe('');
    expect(receipt.bootAfter).not.toBe(receipt.bootBefore);
    expect(receipt.ms).toBeGreaterThan(0);
    expect(receipt.msToPlaying).toBeGreaterThan(0);
    expect(receipt.seconds).toBe(Math.round(receipt.ms / 100) / 10);
    expect(receipt.verdict).toMatchObject({ works: true, reason: 'ok' });

    // The machine is the dot's machine again: same game file, the game is served, the junk is gone.
    expect(await gameSha(PIT)).toBe(t.world.db.kvGet(`sha:${ids.pink}`));
    expect((await get(t.app, '/pit/me/game/index.html')).status).toBe(200);
    expect(existsSync(join(t.dataDir, 'sprites', PIT, 'root', 'home', 'junk.bin'))).toBe(false);
    expect(t.world.db.notebookHash()).toBe(hash);

    // The newest dot was kept on its own machine beforehand, forked from its own save and not from the wreck.
    const order = t.calls.filter((c) => /^(fork|restore|stop)\(/u.test(c));
    expect(order[0]).toBe(`fork(${PIT},d${ids.green},${AHEAD})`);
    expect(order).toContain(`restore(${PIT},d${ids.pink})`);
    expect(order.indexOf(`restore(${PIT},d${ids.pink})`)).toBeGreaterThan(0);

    const stored = t.world.db.move(receipt.moveId);
    expect(stored).toMatchObject({ how: 'pull', fromDot: ids.green, toDot: ids.pink, checkpointId: `d${ids.pink}`, notebookBefore: hash, notebookAfter: hash, aheadSprite: AHEAD, kept: [], whereRan: 'laptop stand-in' });
    const v = await view();
    expect(v).toMatchObject({ current: ids.pink, ahead: [ids.green], fallen: false, notebookHash: hash });
    expect(v.dots.find((d) => d.id === ids.green)).toMatchObject({ holder: AHEAD, isAhead: true, scope: 'machine' });
    // The Notebook lives on the Line: nothing on the pit holds the child's word.
    const grep = await t.world.driver.exec(PIT, 'grep -rl Zorpcat "$HOME" "$SANDPIT_ROOT/global" | head -1');
    expect(grep.stdout.trim()).toBe('');
  });

  it('a second pull back makes no second fork, and a pull to the current dot does nothing', async () => {
    t.calls.length = 0;
    const back = await moveTo({ toDot: ids.purple, how: 'pull' });
    expect(back.receipt).toMatchObject({ toDot: ids.purple, restored: true, aheadSprite: null });
    expect(t.calls.some((c) => c.startsWith('fork('))).toBe(false);
    t.calls.length = 0;
    const stay = await moveTo({ toDot: ids.purple, how: 'pull' });
    expect(stay.status).toBe(200);
    expect(stay.receipt).toMatchObject({ restored: false, switched: false, checkpointId: '', bootChanged: false, notebookUnchanged: true });
    expect(t.calls.some((c) => c.startsWith('restore('))).toBe(false);
    const put = await moveTo({ toDot: ids.purple, how: 'button' });
    expect(put.receipt).toMatchObject({ restored: true, bootChanged: true });
  });

  it('forward to the newest dot switches to the ahead machine with no restore', async () => {
    t.calls.length = 0;
    const { status, receipt } = await moveTo({ toDot: ids.green, how: 'forward' });
    expect(status).toBe(200);
    expect(receipt).toMatchObject({ how: 'forward', toDot: ids.green, sprite: AHEAD, switched: true, restored: false, aheadSprite: AHEAD, notebookUnchanged: true });
    expect(receipt.verdict.works).toBe(true);
    expect(t.calls).toContain(`start(${AHEAD})`);
    expect(t.calls).toContain(`stop(${PIT})`);
    expect(t.calls.some((c) => c.startsWith('restore('))).toBe(false);
    expect(t.world.db.gameByAlias('sample')?.sprite).toBe(AHEAD);
    expect(await checkpoints(AHEAD)).toContain(`d${ids.green}`);
    const v = await view();
    expect(v).toMatchObject({ current: ids.green, ahead: [] });
    expect(v.game?.sprite).toBe(AHEAD);
    expect((await game(AHEAD)).world.ground).toBe('green');
    expect((await get(t.app, '/pit/me/game/index.html')).status).toBe(200);
  });

  it('answers 404 for a dot that does not exist and 422 for a file that may not be carried, before any driver call', async () => {
    expect((await moveTo({ toDot: 9999, how: 'pull' })).status).toBe(404);
    t.calls.length = 0;
    const refused = await moveTo({ toDot: ids.jump, how: 'pull', keep: ['node_modules/zod/package.json'] });
    expect(refused.status).toBe(422);
    expect(refused.receipt).toMatchObject({ error: 'carry-refused', path: 'node_modules/zod/package.json', childText: line('carry-refused') });
    expect(t.calls).toEqual([]);
    expect((await view()).current).toBe(ids.green);
  });
});

describe('go back by memory', () => {
  it('searches without moving', async () => {
    const res = await get(t.app, `/api/memory?scope=me&q=${encodeURIComponent('go back to the purple one')}`);
    const look = (await res.json()) as { cleaned: string; decision: { kind: string; dotId?: number }; hits: { dotId: number }[]; standIn: boolean };
    expect(look.cleaned).toBe('purple one');
    expect(look.decision).toMatchObject({ kind: 'jump', dotId: ids.purple });
    expect(look.standIn).toBe(true);
    expect((await view()).current).toBe(ids.green);
  });

  it('jumps to the right dot for a clear phrase, back on the machine that holds it', async () => {
    t.calls.length = 0;
    const events = await sayEvents(t.app, { scope: 'me', text: 'go back to the purple one' });
    expect(types(events)).toEqual(['heard', 'sorted', 'step', 'step', 'step', 'step', 'moved', 'done']);
    expect(events[1]).toMatchObject({ type: 'sorted', as: 'go-back' });
    expect(events.map((e) => (e.type === 'step' ? e.text : ''))).toContain(line('memory-jump'));
    const moved = events.find((e) => e.type === 'moved');
    const receipt = (moved?.type === 'moved' ? moved.move : null) as MoveReceipt;
    expect(receipt).toMatchObject({ how: 'memory', toDot: ids.purple, sprite: PIT, switched: true, verdict: { works: true } });
    // The two machines swapped roles: no fork, and the one just left holds the newest dot.
    expect(t.calls.some((c) => c.startsWith('fork('))).toBe(false);
    expect(t.calls).toContain(`stop(${AHEAD})`);
    expect((await game(PIT)).hero.color).toBe('purple');
    const stored = t.world.db.move(receipt.moveId);
    expect(stored?.phrase).toBe('purple');
    expect((stored?.memory as { hits: { dotId: number; fusedRank: number }[] }).hits[0]).toMatchObject({ dotId: ids.purple, fusedRank: 1 });
    expect(await view()).toMatchObject({ current: ids.purple, ahead: [ids.pink, ids.green] });
  });

  it('says so when nothing like it was ever made', async () => {
    const events = await sayEvents(t.app, { scope: 'me', text: 'go back to the one with the helicopter' });
    expect(events.some((e) => e.type === 'moved')).toBe(false);
    expect(events.some((e) => e.type === 'step' && e.text === line('memory-none'))).toBe(true);
    expect(events.some((e) => e.type === 'review')).toBe(false);
  });
});

describe('keep this', () => {
  it('carries an allowed file across a pull back and makes a carry dot', async () => {
    expect((await t.world.pit.putFile(PIT, 'drawings/dragon.png', PNG)).ok).toBe(true);
    const before = (await t.world.pit.state(PIT)).files.find((f) => f.path === 'drawings/dragon.png');
    expect(before).toBeDefined();
    t.calls.length = 0;
    const { status, receipt } = await moveTo({ toDot: ids.jump, how: 'pull', keep: ['drawings'] });
    expect(status).toBe(200);
    expect(receipt.kept).toEqual(['drawings/dragon.png']);
    expect(receipt.carryDot).not.toBeNull();
    ids.carry = receipt.carryDot ?? 0;
    const carried = t.world.db.dot(ids.carry);
    expect(carried).toMatchObject({ kind: 'carry', parentDot: ids.jump, sentence: 'kept my drawings', works: true, checkpointId: `d${ids.carry}` });
    const after = await t.world.pit.state(PIT);
    expect(after.files.find((f) => f.path === 'drawings/dragon.png')?.sha256).toBe(before?.sha256);
    expect((after.game as Game).hero.color).not.toBe('purple');
    expect(await checkpoints(PIT)).toContain(`d${ids.carry}`);
    expect((await view()).current).toBe(ids.carry);
    const left = join(t.dataDir, 'carry');
    expect(!existsSync(left) || readdirSync(left).length === 0).toBe(true);
    expect(t.world.db.move(receipt.moveId)?.kept).toEqual(['drawings/dragon.png']);
  });
});

describe('a change that breaks', () => {
  it('reads a standing order back and writes it in the Notebook after a yes', async () => {
    const hash = t.world.db.notebookHash();
    const asked = await sayEvents(t.app, { scope: 'me', text: 'if it breaks, go back' });
    expect(asked.find((e) => e.type === 'order')).toMatchObject({ type: 'order', key: 'go-back-when-broken' });
    expect(t.world.db.orders()).toHaveLength(0);
    const yes = await sayEvents(t.app, { scope: 'me', text: 'yes' });
    expect(yes.find((e) => e.type === 'step')).toEqual({ type: 'step', text: line('order-yes') });
    expect(t.world.db.orders()).toMatchObject([{ key: 'go-back-when-broken', said: 'if it breaks, go back', crossedAt: null }]);
    expect(t.world.db.notebookHash()).not.toBe(hash);
  });

  it('a new change lets the old future machine go and keeps its dot', async () => {
    t.calls.length = 0;
    ids.faster = await change('make the cat faster');
    expect(t.calls).toContain(`destroy(${AHEAD})`);
    expect(await t.world.driver.get(AHEAD)).toBeNull();
    expect(t.world.db.dot(ids.green ?? 0)).toMatchObject({ holderSprite: PIT, scope: 'machine' });
  });

  it('with the go-back order active a broken change is recorded, undone by a restore, and logged as an act', async () => {
    const real = t.world.pit.playtest;
    const broken: PlaytestVerdict = { works: false, reason: 'hero-stuck', movedPx: 0, hashChanges: 0, ms: 1, checkedBuild: true };
    let used = false;
    t.world.pit.playtest = async (sprite) => {
      if (used) return real(sprite);
      used = true;
      return broken;
    };
    t.calls.length = 0;
    let events: SayEvent[];
    try {
      events = await sayEvents(t.app, { scope: 'me', text: 'make the cat bigger' });
    } finally {
      t.world.pit.playtest = real;
    }
    const dot = dotOf(events);
    ids.broken = dot.id;
    expect(dot.works).toBe(false);
    expect(types(events).slice(-5)).toEqual(['dot', 'error', 'step', 'moved', 'done']);
    expect(events.find((e) => e.type === 'error')).toEqual({ type: 'error', childText: errorText({ code: 'hero-stuck', brokenDot: true }, await game(PIT)).shown });
    expect(events.some((e) => e.type === 'step' && e.text === line('order-went-back'))).toBe(true);
    const moved = events.find((e) => e.type === 'moved');
    const receipt = (moved?.type === 'moved' ? moved.move : null) as MoveReceipt;
    expect(receipt).toMatchObject({ how: 'order', fromDot: dot.id, toDot: ids.faster, restored: true, verdict: { works: true } });
    expect(t.calls).toContain(`restore(${PIT},d${ids.faster})`);

    // The broken dot stays on the line as broken, with both of its saves.
    expect(t.world.db.dot(dot.id)).toMatchObject({ works: false, verdict: { reason: 'hero-stuck' } });
    const saved = await checkpoints(PIT);
    expect(saved).toContain(`pre${dot.id}`);
    expect(saved).toContain(`d${dot.id}`);
    expect(saved).not.toContain(`pre${ids.faster}`);
    expect((await view()).current).toBe(ids.faster);
    expect((await game(PIT)).hero.size).toBe(48);

    const acts = (await (await get(t.app, '/api/acts')).json()) as { acts: { kind: string; because: string; dotId: number; moveId: number; outcome: string }[] };
    const act = acts.acts.find((a) => a.kind === 'went-back');
    expect(act).toMatchObject({ dotId: dot.id, moveId: receipt.moveId, outcome: 'kept', because: 'You told me: "if it breaks, go back"' });
    const notebook = (await (await get(t.app, '/api/notebook')).json()) as { orders: unknown[]; hash: string };
    expect(notebook.orders).toHaveLength(1);
    expect(notebook.hash).toBe(t.world.db.notebookHash());
  });

  it('gives the full record of a dot', async () => {
    const res = await get(t.app, `/api/dot/${ids.faster}`);
    const record = (await res.json()) as { dot: { sentence: string; steps: string[]; verdict: { works: boolean } }; gameSha: string; moves: { how: string }[]; folderVersion: number | null };
    expect(record.dot).toMatchObject({ sentence: 'make the cat faster', verdict: { works: true } });
    expect(record.dot.steps).toEqual([STEPS['pre-checkpoint'], STEPS['rule-matched'], STEPS.playtest, STEPS['d-checkpoint']]);
    expect(record.gameSha).toMatch(/^[0-9a-f]{64}$/u);
    expect(record.moves.map((m) => m.how)).toEqual(['order']);
    expect((await get(t.app, '/api/dot/9999')).status).toBe(404);
  });
});

describe('go back by memory when it is not clear', () => {
  it('shows a few to pick from for a phrase that could be several dots, and does not move', async () => {
    const moves = t.world.db.movesOf([1]).length;
    const events = await sayEvents(t.app, { scope: 'me', text: 'go back to when the cat changed' });
    const review = events.find((e) => e.type === 'review');
    expect(review?.type).toBe('review');
    if (review?.type !== 'review') return;
    expect(review.question).toBe(line('memory-review'));
    expect(review.options.length).toBeGreaterThanOrEqual(2);
    expect(events.some((e) => e.type === 'moved')).toBe(false);
    expect(t.world.db.movesOf([1])).toHaveLength(moves);
    expect((await view()).current).toBe(ids.faster);
  });

});

describe('taking turns with three Sprites', () => {
  it('skips the ahead fork, keeps the newer dots in the folder alone, and brings one back from the family folder', async () => {
    ids.dog = await change('add a dog that walks');
    await t.world.idle();
    const dogSha = t.world.db.kvGet(`sha:${ids.dog}`);
    t.world.maxSprites = 3;
    t.calls.length = 0;
    const back = await moveTo({ toDot: ids.faster, how: 'pull' });
    expect(back.receipt).toMatchObject({ toDot: ids.faster, restored: true, aheadSprite: null });
    expect(t.calls.some((c) => c.startsWith('fork('))).toBe(false);
    expect(t.world.db.dot(ids.dog)).toMatchObject({ scope: 'files', holderSprite: PIT });
    expect(t.world.db.dot(ids.broken ?? 0)?.scope).toBe('files');
    expect((await game(PIT)).things.some((thing) => thing.shape === 'dog')).toBe(false);

    // Forward to a folder-kept dot: nothing is restored, the files come back from the folder as a new dot.
    t.calls.length = 0;
    const forward = await moveTo({ toDot: ids.dog, how: 'forward' });
    expect(forward.status).toBe(200);
    expect(forward.receipt).toMatchObject({ restored: false, scope: 'files', filesFrom: ids.dog });
    expect(t.calls.some((c) => c.startsWith('restore('))).toBe(false);
    const made = t.world.db.dot(forward.receipt.toDot);
    expect(made).toMatchObject({ kind: 'carry', sentence: 'from the family folder: add a dog that walks', works: true });
    expect((await game(PIT)).things.some((thing) => thing.shape === 'dog')).toBe(true);
    expect(t.world.db.kvGet(`sha:${made?.id}`)).toBe(dogSha);

    // A folder-kept dot that was never filed is too old to bring back.
    const old = await moveTo({ toDot: ids.broken, how: 'pull' });
    expect(old.status).toBe(410);
    expect(old.receipt).toMatchObject({ error: 'too-old', childText: line('too-old') });
    t.world.maxSprites = 8;
  });
});

describe('the proof tables and the night decision', () => {
  it('answer, and a night decision with no choice in it is refused', async () => {
    const res = await post(t.app, '/api/night/decide', {});
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'bad-decision' });
    expect((await post(t.app, '/api/night/decide', { parkedId: 999, decision: 'keep' })).status).toBe(404);
    expect((await get(t.app, '/api/proof')).status).toBe(200);
  });

  it('serves the one page at / and /try', async () => {
    for (const path of ['/', '/try']) {
      const res = await get(t.app, path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('<div id="root">');
    }
    expect((await get(t.app, '/app.js')).status).toBe(200);
  });
});
