// The model paths through the Line, offline: the quick path with a scripted model in the Line, and
// the builder path with the pit's own builder talking to a scripted model over a local HTTP gateway.
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { budgetFor, createOpsLimiter, errorText, rulePath, STEPS } from '@sandpit/core';
import type { Game, SayEvent } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeModel } from '../../pit/src/fakemodel.js';
import type { FakeTurn } from '../../pit/src/fakemodel.js';
import { cleanTemp, dotOf, get, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

const PIT = 'pit-sample';
const QUICK = 'claude-haiku-5-5';
const USAGE = { input_tokens: 2000, output_tokens: 400 };

let t: TestLine;
let gateway: Server;
/** What the scripted model says next: one list for calls without tools (the Line), one for the builder's turns. */
const quickTurns: FakeTurn[] = [];
const builderTurns: FakeTurn[] = [];
const seen: { tools: boolean; model: string; system: string }[] = [];
const model = createFakeModel((_n, req) => {
  const tools = (req.tools ?? []).length > 0;
  seen.push({ tools, model: req.model, system: req.system });
  return (tools ? builderTurns.shift() : quickTurns.shift()) ?? {};
});

const read = (path: string): FakeTurn => ({ tools: [{ name: 'read_file', input: { path } }], usage: USAGE });
const write = (path: string, content: string): FakeTurn => ({ tools: [{ name: 'write_file', input: { path, content } }], usage: USAGE });
const cmd = (command: string): FakeTurn => ({ tools: [{ name: 'run', input: { command } }], usage: USAGE });
const quick = (patch: unknown, summary?: string): FakeTurn => ({ text: JSON.stringify(summary === undefined ? { patch } : { patch, summary }), usage: USAGE });
const toBuilder: FakeTurn = { text: JSON.stringify({ patch: null, why: 'needs-rules' }), usage: USAGE };

async function game(): Promise<Game> {
  return (await t.world.pit.state(PIT)).game as Game;
}
async function withHero(change: (g: Game) => void): Promise<string> {
  const g = await game();
  change(g);
  return `${JSON.stringify(g, null, 2)}\n`;
}
async function say(text: string): Promise<SayEvent[]> {
  expect(rulePath(text, await game())).toBeNull();
  return sayEvents(t.app, { scope: 'me', text, as: 'change' });
}
const steps = (events: SayEvent[]): string[] => events.filter((e) => e.type === 'step').map((e) => (e.type === 'step' ? e.text : ''));
async function record(id: number): Promise<{ dot: { usd: number; path: string; works: boolean }; cost: { usd: number | null; turns: number; seconds: number } }> {
  return (await (await get(t.app, `/api/dot/${id}`)).json()) as { dot: { usd: number; path: string; works: boolean }; cost: { usd: number | null; turns: number; seconds: number } };
}

beforeAll(async () => {
  // The gateway the pit's builder calls: any path, a Messages request in, the scripted answer out.
  gateway = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      void (async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model: string; system: string; messages: unknown[]; tools?: unknown[]; max_tokens: number };
          const answer = await model.message(body);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ content: answer.content, stop_reason: answer.stop_reason, usage: answer.usage }));
        } catch {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end('{}');
        }
      })();
    });
  });
  await new Promise<void>((done) => gateway.listen(0, '127.0.0.1', done));
  const port = (gateway.address() as AddressInfo).port;
  t = await makeLine('models', {
    needMb: 500,
    limiter: createOpsLimiter({ max: 500 }),
    wrapConnectors: (c) => ({ ...c, model }),
    pitEnv: { SANDPIT_CONNECTORS: 'gateway', SANDPIT_GATEWAY: `http://127.0.0.1:${port}`, SANDPIT_CONN_ANTHROPIC: 'scripted', SANDPIT_MODEL_BUILDER: 'scripted-builder' },
    prices: { [QUICK]: { in_per_mtok: 1, out_per_mtok: 5, source: 'test', checked: null } },
  });
}, 420_000);

afterAll(async () => {
  await t.close();
  await new Promise<void>((done) => gateway.close(() => done()));
  cleanTemp();
});

describe('the quick path', () => {
  it('applies a checked patch from one model call and records what it cost', async () => {
    const before = (await game()).hero.speed;
    quickTurns.push(quick([{ op: 'replace', path: '/hero/speed', value: before + 20 }], 'The cat zooms a bit more.'));
    seen.length = 0;
    const events = await say('give everything a dreamy zoom');
    const dot = dotOf(events);
    expect(dot).toMatchObject({ works: true, path: 'quick' });
    expect(steps(events)).toContain(STEPS['quick-chosen']);
    expect((await game()).hero.speed).toBe(before + 20);
    expect(seen).toEqual([{ tools: false, model: QUICK, system: expect.any(String) }]);
    const rec = await record(dot.id);
    // 2000 tokens in at 1 a million and 400 out at 5 a million.
    expect(rec.cost).toMatchObject({ usd: 0.004, turns: 1 });
    expect(rec.dot.usd).toBeCloseTo(0.004, 6);
    expect(t.world.db.dot(dot.id)?.summary).toBe('The cat zooms a bit more.');
  });

  it('does not apply a patch that fails the check, and goes to the builder', async () => {
    const before = (await game()).hero.speed;
    quickTurns.push(quick([{ op: 'replace', path: '/hero/speed', value: 'very fast' }]));
    builderTurns.push(read('game.json'), write('game.json', await withHero((g) => { g.hero.speed = before + 10; })), cmd('sandpit build'), cmd('sandpit playtest --json'));
    const events = await say('let the breeze push things along');
    const dot = dotOf(events);
    expect(dot).toMatchObject({ works: true, path: 'builder' });
    expect((await game()).hero.speed).toBe(before + 10);
  }, 120_000);
});

describe('the builder path', () => {
  it('relays the builder\'s steps, saves the dot, and records the cost as not measured when the price is unknown', async () => {
    const before = (await game()).hero.jump;
    quickTurns.push(toBuilder);
    builderTurns.push(read('game.json'), write('game.json', await withHero((g) => { g.hero.jump = before + 40; })), cmd('sandpit build'), cmd('sandpit playtest --json'));
    seen.length = 0;
    const events = await say('teach the cat a springy hop trick');
    const dot = dotOf(events);
    expect(dot).toMatchObject({ works: true, path: 'builder' });
    expect((await game()).hero.jump).toBe(before + 40);
    const said = steps(events);
    expect(said).toContain(STEPS['builder-start']);
    expect(said.indexOf(STEPS['builder-start'])).toBeLessThan(said.indexOf(STEPS.playtest));
    // More steps than the Line's own: the builder's came through.
    expect(said.length).toBeGreaterThan(5);
    const built = seen.filter((s) => s.tools);
    expect(built.length).toBeGreaterThanOrEqual(4);
    expect(built[0]?.model).toBe('scripted-builder');
    const rec = await record(dot.id);
    expect(rec.cost.usd).toBeNull();
    expect(rec.cost.turns).toBeGreaterThanOrEqual(5);
    expect(rec.dot.usd).toBe(0);
    // The project on the machine has the builder's commit for this dot.
    const log = await t.world.driver.exec(PIT, 'cd "$HOME/game" && git log -1 --format=%s');
    expect(log.stdout).toContain(`dot ${dot.id}`);
    expect((await t.world.driver.listCheckpoints(PIT)).map((c) => c.id)).toContain(`d${dot.id}`);
  }, 120_000);

  it('gives the builder the budget of the scope, less what the quick call used', async () => {
    const full = budgetFor('me');
    expect(budgetFor('guest').turns).toBeLessThanOrEqual(full.turns);
    quickTurns.push(toBuilder);
    // The builder keeps asking for tools until its turns run out.
    for (let i = 0; i < full.turns + 5; i += 1) builderTurns.push(read('game.json'));
    seen.length = 0;
    const events = await say('invent a brand new kind of magic');
    builderTurns.length = 0;
    expect(seen.filter((s) => s.tools).length).toBeLessThanOrEqual(full.turns - 1);
    expect(seen.filter((s) => s.tools).length).toBeGreaterThan(0);
    // Nothing was changed, so there is no dot, and the child is told in child words.
    expect(events.some((e) => e.type === 'dot')).toBe(false);
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' ? err.childText.length : 0).toBeGreaterThan(5);
  }, 180_000);

  it('a broken builder change is recorded as broken with its reason, and both of its saves are kept', async () => {
    quickTurns.push(toBuilder);
    // Real rules that throw on every tick: the play-test on the machine fails by itself.
    const rules = ['export function setup(state, api) { state.vars.n = 0; }', 'export function tick(state, input, dt, api) {', "  throw new Error('the ice cracked');", '}', ''].join('\n');
    builderTurns.push(write('rules.js', rules), cmd('sandpit build'));
    const events = await say('freeze the whole world like ice');
    builderTurns.length = 0;
    const dot = dotOf(events);
    expect(dot.path).toBe('builder');
    expect(dot.works).toBe(false);
    const full = t.world.db.dot(dot.id);
    expect(full).toMatchObject({ works: false, path: 'builder' });
    expect(full?.verdict.works).toBe(false);
    expect(full?.verdict.reason).not.toBe('');
    const err = events.find((e) => e.type === 'error');
    expect(err).toEqual({ type: 'error', childText: errorText({ code: full?.verdict.reason as never, brokenDot: true }, await game()).shown });
    const saved = (await t.world.driver.listCheckpoints(PIT)).map((c) => c.id);
    expect(saved).toContain(`pre${dot.id}`);
    expect(saved).toContain(`d${dot.id}`);
    const view = (await (await get(t.app, '/api/line?scope=me&fresh=1')).json()) as { current: number; verdict: { works: boolean }; dots: { id: number; works: boolean }[] };
    expect(view).toMatchObject({ current: dot.id, verdict: { works: false } });
    // The way out is a move along the line, and it is recorded as one: the whole machine goes back.
    const back = [...view.dots].reverse().find((d) => d.works)?.id ?? 0;
    const moved = await post(t.app, '/api/move', { scope: 'me', toDot: back, how: 'pull' });
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ fromDot: dot.id, toDot: back, restored: true, verdict: { works: true } });
    expect((await t.world.pit.state(PIT)).hasRules).toBe(false);
    expect(t.world.db.movesOf([full?.gameId ?? 0]).at(-1)).toMatchObject({ fromDot: dot.id, toDot: back, how: 'pull' });
  }, 180_000);
});

describe('a second try and a second way', () => {
  it('a quick change that fails its play-test gets the builder once', async () => {
    const before = (await game()).hero.speed;
    quickTurns.push(quick([{ op: 'replace', path: '/hero/speed', value: before + 5 }]));
    builderTurns.push(read('game.json'), write('game.json', await withHero((g) => { g.hero.speed = before + 7; })), cmd('sandpit build'));
    const real = t.world.pit.playtest;
    let used = false;
    t.world.pit.playtest = async (sprite, keys) => {
      if (used) return real(sprite, keys);
      used = true;
      return { works: false, reason: 'hero-stuck', movedPx: 0, hashChanges: 0, ms: 1, checkedBuild: true };
    };
    seen.length = 0;
    let events: SayEvent[];
    try {
      events = await say('nudge the whole place a little');
    } finally {
      t.world.pit.playtest = real;
    }
    builderTurns.length = 0;
    const dot = dotOf(events);
    expect(steps(events)).toContain(STEPS.takeover);
    expect(seen.some((s) => s.tools)).toBe(true);
    expect(dot).toMatchObject({ works: true, path: 'builder' });
    expect((await game()).hero.speed).toBe(before + 7);
    expect((await t.world.driver.listCheckpoints(PIT)).map((c) => c.id)).not.toContain(`pre${dot.id}`);
  }, 120_000);

  it('both ways with a model: the second way is asked for as a different one, on the fork', async () => {
    const before = (await game()).hero.speed;
    quickTurns.push(quick([{ op: 'replace', path: '/hero/speed', value: before + 3 }], 'A little quicker.'));
    quickTurns.push(quick([{ op: 'replace', path: '/hero/speed', value: before + 11 }], 'A lot quicker.'));
    const asked: string[] = [];
    const realMessage = model.message.bind(model);
    model.message = async (req) => {
      asked.push(JSON.stringify(req.messages));
      return realMessage(req);
    };
    let events: SayEvent[];
    try {
      events = await sayEvents(t.app, { scope: 'me', text: 'do it both ways: give the place a dreamy zoom' });
    } finally {
      model.message = realMessage;
    }
    const made = events.filter((e) => e.type === 'dot').map((e) => (e.type === 'dot' ? e.dot : null));
    expect(made.map((d) => d?.path)).toEqual(['quick', 'quick']);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain('A little quicker.');
    expect((await game()).hero.speed).toBe(before + 3);
    expect(((await t.world.pit.state('pit-sample-b')).game as Game).hero.speed).toBe(before + 11);
    const kept = await post(t.app, '/api/both/keep', { scope: 'me', which: 'b' });
    expect(await kept.json()).toMatchObject({ ok: true, kept: 'b', sameFiles: true });
    expect((await game()).hero.speed).toBe(before + 11);
    expect(await t.world.driver.get('pit-sample-b')).toBeNull();
  }, 120_000);
});

describe('with a model but nothing it can do', () => {
  it('a failed model call makes no dot and leaves no save behind', async () => {
    const before = (await t.world.driver.listCheckpoints(PIT)).length;
    quickTurns.push({ fail: true });
    builderTurns.push({ fail: true });
    const events = await say('sprinkle some mystery on top');
    builderTurns.length = 0;
    quickTurns.length = 0;
    expect(events.some((e) => e.type === 'dot')).toBe(false);
    expect(events.some((e) => e.type === 'error')).toBe(true);
    expect((await t.world.driver.listCheckpoints(PIT)).length).toBe(before);
    expect(t.world.db.kvGet(`changing:${PIT}`)).toBeNull();
  }, 120_000);
});

describe('a site the builder may not reach', () => {
  const GET = "await fetch('https://sounds.example.org/beep.wav');\n";
  const sites = (): { host: unknown; dotId: unknown; why: unknown; decision: string | null }[] =>
    t.world.db.approvals().filter((a) => a.kind === 'site').map((a) => {
      const p = a.payload as Record<string, unknown>;
      return { host: p.host, dotId: p.dotId, why: p.why, decision: a.decision };
    });

  it('raises a site request for the grown-up, tells the child, and carries on with the change', async () => {
    const before = (await game()).hero.jump;
    quickTurns.push(toBuilder);
    builderTurns.push(write('tools/get.mjs', GET), cmd('node tools/get.mjs'), write('game.json', await withHero((g) => { g.hero.jump = before + 15; })), cmd('sandpit build'), cmd('sandpit playtest --json'));
    expect(sites()).toEqual([]);
    const events = await say('give the cat a tiny chime when it hops');
    const dot = dotOf(events);
    expect(dot).toMatchObject({ works: true, path: 'builder' });
    // On the stand-in the pit's run tool stopped the step: the host is not on its list.
    expect(sites()).toEqual([{ host: 'sounds.example.org', dotId: dot.id, why: 'the builder tried to reach it', decision: null }]);
    const asked = events.find((e) => e.type === 'asked');
    expect(asked).toMatchObject({ type: 'asked', approvalId: t.world.db.approvals().find((a) => a.kind === 'site')?.id });
    expect(steps(events)).toContain('I need a website I am not allowed to use. I asked your grown-up.');
    expect((await game()).hero.jump).toBe(before + 15);
  }, 120_000);

  it('does not ask again for the same site', async () => {
    const before = (await game()).hero.jump;
    quickTurns.push(toBuilder);
    builderTurns.push(cmd('node tools/get.mjs'), write('game.json', await withHero((g) => { g.hero.jump = before + 5; })), cmd('sandpit build'), cmd('sandpit playtest --json'));
    const events = await say('make that tiny chime a bit brighter');
    expect(dotOf(events).works).toBe(true);
    expect(sites()).toHaveLength(1);
    expect(events.some((e) => e.type === 'asked')).toBe(false);
  }, 120_000);
});
