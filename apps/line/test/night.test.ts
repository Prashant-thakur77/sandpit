// Night shift on a real local Line: the run on a fork, the morning offer, keep and bin, the date
// guard, the order, the fork failure, turn-taking, the other jobs, the command, and allowed sites.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { COOKIE_NAME, newSession, signSession } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cliMain, runJob } from '../src/index.js';
import { cleanTemp, dotOf, get, grown, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

const PIT = 'pit-sample';
const SPARE = 'pit-sample-b';
let t: TestLine;
let clock = Date.parse('2026-12-29T02:00:00.000Z');
const tick = (ms: number): void => { clock += ms; };
const json = async (res: Response): Promise<Record<string, unknown>> => (await res.json()) as Record<string, unknown>;
const park = async (sentence: string): Promise<number> => {
  const events = await sayEvents(t.app, { scope: 'me', text: `do this later: ${sentence}` });
  const ev = events.find((e) => e.type === 'parked');
  if (ev?.type !== 'parked') throw new Error(`not parked: ${JSON.stringify(events)}`);
  return ev.id;
};
const parked = (id: number) => t.world.db.parkedRows().find((p) => p.id === id);
const nights = () => t.world.db.raw.prepare('SELECT job, ok, detail FROM nights ORDER BY id').all().map((r) => ({ job: String(r.job), ok: r.ok === 1, detail: JSON.parse(String(r.detail)) as Record<string, unknown> }));
const gameOf = async (sprite: string): Promise<{ hero: { color: string; speed: number } }> => (await t.world.pit.state(sprite)).game as { hero: { color: string; speed: number } };
const facts = async () => ({
  boot: await t.world.driver.bootId(PIT),
  checkpoints: (await t.world.driver.listCheckpoints(PIT)).map((c) => c.id).sort(),
  files: (await t.world.pit.state(PIT)).files,
});

beforeAll(async () => {
  t = await makeLine('night', { now: () => new Date(clock).toISOString(), needMb: 500 });
}, 420_000);

afterAll(async () => {
  await t.close();
  cleanTemp();
});

describe('the night run', () => {
  let green = 0;
  let faster = 0;
  let before: Awaited<ReturnType<typeof facts>>;
  let start: { color: string; speed: number };

  it('tries parked ideas on a fork and leaves the child\'s machine as it was', async () => {
    green = await park('make the cat green');
    tick(1000);
    faster = await park('make the cat faster');
    start = (await gameOf(PIT)).hero;
    before = await facts();
    const result = await runJob(t.world, 'night', { force: true });
    expect(result).toMatchObject({ job: 'night', ok: true, fork: SPARE, where: 'laptop stand-in', date: '2026-12-29' });
    const info = await t.world.driver.get(SPARE);
    expect(info?.status).toBe('stopped');
    const dots = t.world.db.dotsOf([1]).filter((d) => d.kind === 'night');
    expect(dots).toHaveLength(2);
    expect(dots.every((d) => d.holderSprite === SPARE && d.works && d.checkpointId === `d${d.id}` && d.whereRan === 'laptop stand-in')).toBe(true);
    expect(parked(green)).toMatchObject({ status: 'tried', nightDot: dots[0]?.id });
    expect(parked(faster)).toMatchObject({ status: 'tried', nightDot: dots[1]?.id });
    expect(nights().filter((n) => n.job === 'night')).toHaveLength(1);
    expect(nights()[0]?.ok).toBe(true);
    expect(await facts()).toEqual(before);
    expect(t.world.db.acts().filter((a) => a.kind === 'night-tried')).toHaveLength(2);
  }, 240_000);

  it('builds each idea from the game as it was, not on top of the one before', async () => {
    const second = parked(faster)?.nightDot as number;
    await t.world.driver.start(SPARE);
    await t.world.driver.restore(SPARE, `d${second}`);
    await t.world.pit.waitHealthy(SPARE, { timeoutMs: 60_000 });
    const hero = (await gameOf(SPARE)).hero;
    expect(hero.speed).toBeGreaterThan(start.speed);
    expect(hero.color).toBe(start.color);
    t.world.db.kvSet(`at:${SPARE}`, String(second));
  }, 120_000);

  it('does nothing a second time that date, and says why', async () => {
    const dots = t.world.db.dotsOf([1]).length;
    const again = await runJob(t.world, 'night');
    expect(again).toMatchObject({ ok: true, skipped: 'already-ran' });
    expect(t.world.db.dotsOf([1])).toHaveLength(dots);
    expect(nights().filter((n) => n.job === 'night')).toHaveLength(2);
  });

  it('shows the offers in the line, with the night dots, and the copy through the proxy', async () => {
    const view = await json(await get(t.app, '/api/line?scope=me'));
    const offers = view.offers as { parkedId: number; sentence: string; nightDot: number; gameMovedOn: boolean }[];
    expect(offers.map((o) => [o.parkedId, o.sentence, o.gameMovedOn])).toEqual([[green, 'make the cat green', false], [faster, 'make the cat faster', false]]);
    const kinds = (view.dots as { id: number; kind: string }[]).filter((d) => d.kind === 'night').map((d) => d.id);
    expect(kinds).toEqual(offers.map((o) => o.nightDot));
    expect(view.current).not.toBe(offers[0]?.nightDot);
    const copy = await get(t.app, '/pit/me-b/game/');
    expect(copy.status).toBe(200);
    // The copy now shows the oldest idea: a green cat.
    expect((await gameOf(SPARE)).hero.color).not.toBe(start.color);
    // A guest sees no offer and may not decide one.
    expect((await post(t.app, '/api/night/decide', { parkedId: green, decision: 'bin' }, `sandpit_visitor=${'ab'.repeat(16)}`)).status).toBe(403);
    expect((await post(t.app, '/api/night/decide', { parkedId: green, decision: 'maybe' })).status).toBe(400);
  }, 120_000);

  it('both ways waits while an offer is open', async () => {
    const events = await sayEvents(t.app, { scope: 'me', text: 'make the cat bigger', as: 'both-ways' });
    expect(events.some((e) => e.type === 'error')).toBe(true);
    expect(events.some((e) => e.type === 'dot')).toBe(false);
  }, 60_000);

  it('keep carries the idea into the child\'s machine as a new dot', async () => {
    const res = await post(t.app, '/api/night/decide', { parkedId: green, decision: 'keep' });
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: 'kept', how: 'carry' });
    const dot = t.world.db.dot(body.dotId as number);
    expect(dot).toMatchObject({ kind: 'carry', holderSprite: PIT, works: true, sentence: 'make the cat green', parentDot: parked(green)?.nightDot });
    expect(t.world.db.game(1)?.currentDot).toBe(dot?.id);
    expect((await gameOf(PIT)).hero.color).not.toBe(start.color);
    expect(parked(green)?.status).toBe('kept');
    expect(t.world.db.acts().find((a) => a.kind === 'night-tried' && a.becauseRef === `parked:${green}`)?.outcome).toBe('kept');
    // One idea still waits, so the copy stays.
    expect(await t.world.driver.get(SPARE)).not.toBeNull();
  }, 180_000);

  it('keep after the game moved on says the idea again on today\'s game', async () => {
    const view = await json(await get(t.app, '/api/line?scope=me'));
    expect((view.offers as { gameMovedOn: boolean }[])[0]?.gameMovedOn).toBe(true);
    const speedBefore = (await gameOf(PIT)).hero.speed;
    const body = await json(await post(t.app, '/api/night/decide', { parkedId: faster, decision: 'keep' }));
    expect(body).toMatchObject({ ok: true, status: 'kept', how: 'say-again' });
    const dot = t.world.db.dot(body.dotId as number);
    expect(dot).toMatchObject({ kind: 'change', holderSprite: PIT, works: true });
    const hero = (await gameOf(PIT)).hero;
    expect(hero.speed).toBeGreaterThan(speedBefore);
    expect(hero.color).not.toBe(start.color);
    // No idea waits any more: the copy is destroyed.
    expect(await t.world.driver.get(SPARE)).toBeNull();
  }, 180_000);

  it('bin changes nothing on the child\'s machine and destroys the copy', async () => {
    tick(24 * 3600_000);
    const a = await park('make the cat red');
    tick(1000);
    const b = await park('make the cat bigger');
    tick(3600_000);
    expect(await runJob(t.world, 'night')).toMatchObject({ ok: true, fork: SPARE });
    const was = await facts();
    expect(await json(await post(t.app, '/api/night/decide', { parkedId: a, decision: 'bin' }))).toMatchObject({ ok: true, status: 'binned' });
    expect(await t.world.driver.get(SPARE)).not.toBeNull();
    expect(await json(await post(t.app, '/api/night/decide', { parkedId: b, keep: false }))).toMatchObject({ ok: true, status: 'binned' });
    expect(await t.world.driver.get(SPARE)).toBeNull();
    expect(parked(a)?.status).toBe('binned');
    expect(await facts()).toEqual(was);
    expect((await post(t.app, '/api/night/decide', { parkedId: a, decision: 'keep' })).status).toBe(404);
  }, 240_000);

  it('with no model, an idea no rule matches needs the helper; after two nights it is left alone', async () => {
    tick(24 * 3600_000);
    const id = await park('add a dragon that chases the cat and breathes fire');
    tick(3600_000);
    const first = await runJob(t.world, 'night');
    expect((first.ideas as { parkedId: number; reason: string; works: boolean }[])[0]).toMatchObject({ parkedId: id, works: false, reason: 'no-builder' });
    expect(parked(id)?.status).toBe('waiting');
    expect(t.world.db.kvGet(`night.fails.${id}`)).toBe('1');
    const act = t.world.db.acts().filter((a) => a.kind === 'night-failed').pop();
    expect(act?.text).toContain('This one needs my helper.');
    expect(await t.world.driver.get(SPARE)).toBeNull();
    tick(24 * 3600_000);
    await runJob(t.world, 'night');
    expect(t.world.db.kvGet(`night.fails.${id}`)).toBe('2');
    tick(24 * 3600_000);
    expect(await runJob(t.world, 'night')).toMatchObject({ ok: true, skipped: 'nothing-parked' });
  }, 240_000);

  it('a fork that fails is a failed row that asks for another try, and nothing else changes', async () => {
    tick(24 * 3600_000);
    const id = await park('make the cat blue');
    tick(3600_000);
    const was = await facts();
    t.failNext.set('fork', 2);
    const result = await runJob(t.world, 'night');
    expect(result).toMatchObject({ ok: false, error: 'fork-failed', retry: true });
    expect(parked(id)?.status).toBe('waiting');
    expect(await facts()).toEqual(was);
    // The fallback an hour later runs, because the failed row asked for it.
    tick(3600_000);
    const fallback = await runJob(t.world, 'night');
    expect(fallback).toMatchObject({ ok: true, fork: SPARE });
    expect(parked(id)?.status).toBe('tried');
    // And a third run that date does nothing.
    expect(await runJob(t.world, 'night')).toMatchObject({ skipped: 'already-ran' });
    await post(t.app, '/api/night/decide', { parkedId: id, decision: 'bin' });
  }, 240_000);

  it('the order "no night changes" stops the run, with an act and no fork', async () => {
    tick(24 * 3600_000);
    await park('make the cat purple');
    tick(3600_000);
    const orderId = t.world.db.insertOrder('no-night-changes', 'do not change my game at night', t.world.now());
    const forks = t.calls.filter((c) => c.startsWith('fork(')).length;
    expect(await runJob(t.world, 'night', { force: true })).toMatchObject({ ok: true, skipped: 'order' });
    expect(t.calls.filter((c) => c.startsWith('fork(')).length).toBe(forks);
    expect(t.world.db.acts().filter((a) => a.kind === 'night-skipped')).toHaveLength(1);
    t.world.db.raw.prepare('UPDATE orders SET crossed_at = ? WHERE id = ?').run(t.world.now(), orderId);
  });

  it('a child who is still making puts the run off, and a dry run changes nothing', async () => {
    tick(24 * 3600_000);
    await park('make the cat orange');
    expect(await runJob(t.world, 'night')).toMatchObject({ ok: true, skipped: 'child-up', retry: true });
    const rows = nights().length;
    const dry = await runJob(t.world, 'night', { dryRun: true, force: true });
    expect(dry).toMatchObject({ dryRun: true, wouldRun: true });
    expect(nights()).toHaveLength(rows);
    expect(await t.world.driver.get(SPARE)).toBeNull();
  });
});

describe('the other jobs', () => {
  it('tidy files a dot whose filing failed and writes its counts', async () => {
    // By now the test has used its share of saves for the minute; the ops limiter makes this change wait.
    const made = dotOf(await sayEvents(t.app, { scope: 'me', text: 'make the cat slower' }));
    await t.world.idle();
    t.world.db.raw.prepare('UPDATE dots SET folder_file_id = NULL, folder_version = NULL, indexed = 0 WHERE id = ?').run(made.id);
    const result = await runJob(t.world, 'tidy');
    expect(result).toMatchObject({ job: 'tidy', ok: true });
    expect(Number(result.filed)).toBeGreaterThanOrEqual(1);
    expect(Number(result.checkpoints)).toBeGreaterThan(0);
    const dot = t.world.db.dot(made.id);
    expect(dot?.folderFileId).not.toBeNull();
    expect(dot?.indexed).toBe(true);
    const row = nights().filter((n) => n.job === 'tidy').pop();
    expect(row).toMatchObject({ ok: true });
    expect(row?.detail).toMatchObject({ filed: result.filed, indexed: result.indexed, archived: 0 });
    expect(t.world.db.acts().some((a) => a.kind === 'caught-up')).toBe(true);
  }, 240_000);

  it('tidy takes back an offer nobody decided for seven days', async () => {
    tick(24 * 3600_000);
    const forced = await runJob(t.world, 'night', { force: true });
    const tried = (forced.ideas as { parkedId: number; works: boolean }[]).filter((i) => i.works).map((i) => i.parkedId);
    expect(tried.length).toBeGreaterThan(0);
    tick(8 * 24 * 3600_000);
    const result = await runJob(t.world, 'tidy');
    expect(result.destroyed).toContain(SPARE);
    for (const id of tried) {
      expect(parked(id)?.status).toBe('waiting');
      expect(t.world.db.kvGet(`night.expired.${id}`)).not.toBeNull();
    }
    expect(await runJob(t.world, 'night', { force: true })).toMatchObject({ skipped: 'nothing-parked' });
  }, 240_000);

  it('weekly puts the card, the sweater card and the note in the folder', async () => {
    const result = await runJob(t.world, 'weekly');
    expect(result).toMatchObject({ job: 'weekly', ok: true, cards: 1 });
    const dir = join(t.dataDir, 'family-folder', 'Cards');
    const names = readdirSync(dir);
    const card = names.find((n) => n.includes('week of') && n.endsWith('.html')) as string;
    expect(card).toBeDefined();
    expect(names.some((n) => n.includes('sweater'))).toBe(true);
    expect(names.some((n) => n.endsWith('.txt'))).toBe(true);
    const html = readFileSync(join(dir, card), 'utf8');
    expect(html).toContain('day one beside today');
    expect(html).toContain('Day one, ');
    expect(html).toContain('Today, ');
    expect(readFileSync(join(dir, names.find((n) => n.endsWith('.txt')) as string), 'utf8')).toMatch(/Versions made: \d+/u);
  }, 120_000);

  it('the timing sample writes labelled lines and destroys its fork', async () => {
    const result = await runJob(t.world, 'timing-sample');
    expect(result).toMatchObject({ job: 'timing-sample', ok: true, pairs: 5, lines: 15, ranOn: 'laptop stand-in' });
    const file = join(t.dataDir, 'evidence', 'timings-daily.jsonl');
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(15);
    expect(lines.every((l) => l.where === 'laptop stand-in' && l.driver === 'local' && typeof l.ms === 'number')).toBe(true);
    expect(lines.filter((l) => l.op === 'restore')).toHaveLength(5);
    expect(await t.world.driver.get('wreck-0')).toBeNull();
  }, 240_000);

  it('the guest reset keeps one quiet row a date', async () => {
    const a = await runJob(t.world, 'guest-reset');
    const b = await runJob(t.world, 'guest-reset');
    expect(a).toMatchObject({ ok: true, reset: 0 });
    expect(b).toMatchObject({ ok: true, reset: 0, runs: 2 });
    expect(nights().filter((n) => n.job === 'guest-reset')).toHaveLength(1);
  });

  it('turn-taking: with the ahead machine present the night has no spare, and the sample is not run', async () => {
    const world = t.world as { maxSprites: number };
    world.maxSprites = 3;
    try {
      tick(24 * 3600_000);
      await park('make the cat pink');
      tick(3600_000);
      await t.world.driver.fork(PIT, 'golden', 'pit-sample-ahead');
      expect(await runJob(t.world, 'night', { force: true })).toMatchObject({ ok: true, skipped: 'no-spare' });
      expect(await runJob(t.world, 'timing-sample')).toMatchObject({ ok: true, skipped: 'no-spare' });
    } finally {
      world.maxSprites = 8;
      await t.world.driver.destroy('pit-sample-ahead');
    }
  }, 120_000);

  it('the log reads the same on the proof page and the grown-up page, failures included', async () => {
    const proof = await json(await get(t.app, '/api/proof'));
    const section = (proof.sections as { key: string; rows: string[][]; columns: string[] }[]).find((s) => s.key === 'nights');
    expect(section?.columns).toEqual(['Date', 'Job', 'Ran', 'What happened', 'Seconds']);
    expect(section?.rows.some((r) => r[2] === 'failed' && r[3] === 'Failed: fork-failed.')).toBe(true);
    expect(section?.rows.some((r) => r[3] === 'Did not run: the child asked for no night changes.')).toBe(true);
  });
});

describe('the command', () => {
  it('refuses a job it does not know and prints the usage', async () => {
    const out: string[] = [];
    expect(await cliMain(['sleep'], { SANDPIT_DATA: t.dataDir }, (text) => out.push(text))).toBe(2);
    expect(out.join('')).toContain('night|tidy|guest-reset|timing-sample|weekly');
  });

  it('writes a failed row and exits 1 when there is no game', async () => {
    const dataDir = join(t.dataDir, 'empty');
    const out: string[] = [];
    const code = await cliMain(['night', '--force'], { SANDPIT_DRIVER: 'local', SANDPIT_CONNECTORS: 'local', SANDPIT_DATA: dataDir, SANDPIT_ALIAS: 'sample' }, (text) => out.push(text));
    expect(code).toBe(1);
    expect(JSON.parse(out.join(''))).toMatchObject({ job: 'night', ok: false, error: 'no-game' });
    expect(existsSync(join(dataDir, 'line.db'))).toBe(true);
  });
});

describe('allowed sites', () => {
  it('an approved site joins the list and comes with the exact command', async () => {
    t.world.db.kvSet('setup.state', 'done');
    const cookie = `${COOKIE_NAME}=${signSession(newSession('cc', Math.floor(clock / 1000), Number(t.world.db.kvGet('parent.epoch') ?? '0')), t.world.secret())}`;
    const id = t.world.db.insertApproval({ kind: 'site', payload: { host: 'fonts.example.com', why: 'the builder tried to reach it' }, at: t.world.now() });
    const state = await json(await get(t.app, '/api/grown-ups/state', cookie));
    expect((state.sites as { requests: { status: string }[] }).requests[0]?.status).toBe('waiting');
    const decided = await json(await grown(t.app, '/api/grown-ups/decide', { approvalId: id, decision: 'yes' }, cookie));
    expect(decided.command).toBe('pnpm setup:sprites --allow-site fonts.example.com --alias sample');
    const after = (await json(await get(t.app, '/api/grown-ups/state', cookie))).sites as { allowed: string[]; requests: { status: string; command: string | null }[] };
    expect(after.allowed.some((x) => x.startsWith('fonts.example.com'))).toBe(true);
    expect(after.requests[0]).toMatchObject({ status: 'approved-not-applied', command: 'pnpm setup:sprites --allow-site fonts.example.com --alias sample' });
    expect(await json(await grown(t.app, '/api/grown-ups/setup', { step: 'site-applied', host: 'fonts.example.com' }, cookie))).toMatchObject({ ok: true });
    const done = (await json(await get(t.app, '/api/grown-ups/state', cookie))).sites as { allowed: string[]; requests: { status: string; command: string | null }[] };
    expect(done.requests[0]).toMatchObject({ status: 'applied', command: null });
    expect(done.allowed).toContain('fonts.example.com');
    expect((await grown(t.app, '/api/grown-ups/setup', { step: 'site-applied', host: 'other.example.com' }, cookie)).status).toBe(400);
  });
});
