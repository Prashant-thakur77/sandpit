// Night shift and the other jobs that run with nobody awake: the night run on a fork, the morning
// offer, keep and bin, tidy-up, the guest reset, the timing sample and the weekly card.
// Source: hackathon/specs/night-shift.md. Every decision is in packages/core (night.ts, weekly.ts);
// this file gathers the facts, does what the decision says, and writes one `nights` row a job.
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  activeOrder, actText, buildCard, buildNote, buildSweaterCard, carry, consentAllows, createMeter, dotCheckpoint, filterOk, ideaReason, keepPlan, line, localDate, mayDestroy,
  nightBudget, nightText, offerExpired, pickIdeas, rulePath, shouldRun, spareFor, spareName, stopEarly, toArchive, turnTaking, viewDots,
} from '@sandpit/core';
import type { Game, NightJob, NightState } from '@sandpit/core';
import { activeWords, buildOn, changeLocked, checkpointWithRetry, fileDot, saveDot } from './change.js';
import type { Emit, Spend } from './change.js';
import type { DotFull, GameRow } from './db.js';
import { resetIdle } from './guest.js';
import { landFiles, restoreWithRetry, untilPlaying } from './moves.js';
import { purgeNotebook } from './notebook.js';
import { PitError } from './pit.js';
import { STAND_IN, STAND_IN_LINE, addProofSections } from './proof.js';
import type { ProofSection } from './proof.js';
import { currentDot, nightOffers, pitState, playtest, readGame } from './scope.js';
import type { Scope } from './scope.js';
import type { World } from './world.js';

export interface JobOptions { force?: boolean; dryRun?: boolean }
export interface JobResult { job: NightJob; date: string; ok: boolean; ms: number; where: string; [key: string]: unknown }

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const LOCK = 'lock.night';
const LOCK_MS = 25 * 60 * 1000;

function today(world: World): string {
  return localDate(world.now(), world.db.kvGet('timezone'));
}

/** Writes the one row of a job. A job is never silent: ok or failed, the detail says what happened. */
function writeNight(world: World, job: NightJob, ok: boolean, detail: Record<string, unknown>, ms: number): JobResult {
  const date = today(world);
  world.db.raw.prepare('INSERT INTO nights (date, job, ok, detail, ms) VALUES (?, ?, ?, ?, ?)').run(date, job, ok ? 1 : 0, JSON.stringify(detail), Math.round(ms));
  return { job, date, ok, ...detail, ms: Math.round(ms), where: world.where };
}

export interface NightRow { id: number; date: string; job: string; ok: boolean; detail: Record<string, unknown>; ms: number }

export function nightRows(world: World, limit = 60): NightRow[] {
  return world.db.raw.prepare('SELECT id, date, job, ok, detail, ms FROM nights ORDER BY id DESC LIMIT ?').all(limit).map((r) => {
    let detail: Record<string, unknown> = {};
    try { detail = JSON.parse(String(r.detail)) as Record<string, unknown>; } catch { detail = {}; }
    return { id: Number(r.id), date: String(r.date), job: String(r.job), ok: r.ok === 1, detail, ms: Number(r.ms) };
  });
}

/** The dated log as the proof page and the grown-up page show it, newest row at the top. */
export function nightLog(world: World, limit = 60): { date: string; job: string; ok: boolean; ran: string; what: string; seconds: number }[] {
  return nightRows(world, limit).map((r) => ({ date: r.date, job: r.job, ok: r.ok, ran: r.ok ? 'yes' : 'failed', what: nightText(r.job, r.ok, r.detail), seconds: Math.round(r.ms / 100) / 10 }));
}

addProofSections((world): ProofSection[] => {
  const rows = nightLog(world);
  return [{
    id: 'nights', key: 'nights', heading: 'Nights run', sentence: 'What ran with nobody awake, failures included.', where: world.where, whereLabel: world.where,
    ...(world.where === STAND_IN ? { standInLine: STAND_IN_LINE } : {}),
    columns: ['Date', 'Job', 'Ran', 'What happened', 'Seconds'], rows: rows.map((r) => [r.date, r.job, r.ran, r.what, String(r.seconds)]),
    counts: { failed: rows.filter((r) => !r.ok).length }, source: { files: ['the Line database, table nights'], lines: rows.length }, live: true, notRun: rows.length === 0,
    ...(rows.length === 0 ? { noData: true as const, text: 'No data yet', waitsFor: 'a night job to run' } : {}),
  }];
});

function meScope(world: World, game: GameRow): Scope {
  return { scope: 'me', visitor: null, game, gameIds: [game.id], sprite: game.sprite, namespace: world.alias, counted: true };
}

function fails(world: World, parkedId: number): number {
  return Number(world.db.kvGet(`night.fails.${parkedId}`) ?? '0');
}

function setParked(world: World, id: number, status: string, nightDot?: number | null): void {
  if (nightDot === undefined) world.db.raw.prepare('UPDATE parked SET status = ? WHERE id = ?').run(status, id);
  else world.db.raw.prepare('UPDATE parked SET status = ?, night_dot = ? WHERE id = ?').run(status, nightDot, id);
}

async function destroyIfAllowed(world: World, name: string): Promise<boolean> {
  if (!mayDestroy(name, world.db.games())) return false;
  try {
    if (!(await world.driver.get(name))) return false;
    await world.driver.destroy(name);
    world.db.kvDel(`at:${name}`);
    return true;
  } catch {
    return false;
  }
}

function triedRows(world: World, gameId: number) {
  return world.db.parkedRows().filter((p) => p.gameId === gameId && p.status === 'tried' && p.nightDot !== null);
}

export interface Offer { parkedId: number; sentence: string; nightDot: number; gameMovedOn: boolean }

/** The morning offers: ideas tried at night whose copy works, oldest idea at the top. */
export function offers(world: World, s: Scope): Offer[] {
  return nightOffers(world, s);
}

/** Night dots shown on the line: the ones whose idea still waits for a choice. */
export function offerDots(world: World, s: Scope): DotFull[] {
  return offers(world, s).map((o) => world.db.dot(o.nightDot)).filter((d): d is DotFull => d !== null);
}

const turning = new WeakMap<World, Promise<string | null>>();

/**
 * The machine that shows an offer, woken and set to that idea's save. Null when the copy is gone
 * or will not wake. One at a time: two requests never restore the copy against each other.
 */
export async function offerSprite(world: World, s: Scope, nightDotId?: number): Promise<string | null> {
  const prior = turning.get(world) ?? Promise.resolve(null);
  const next = prior.catch(() => null).then(async (): Promise<string | null> => {
    const list = offers(world, s);
    const wanted = nightDotId !== undefined ? list.find((o) => o.nightDot === nightDotId) : list[0];
    const dot = wanted ? world.db.dot(wanted.nightDot) : null;
    if (!dot) return null;
    const spare = dot.holderSprite;
    try {
      if (!(await world.driver.get(spare))) return null;
      await world.driver.start(spare);
      if (world.db.kvGet(`at:${spare}`) !== String(dot.id)) {
        if ((await restoreWithRetry(world, spare, dot.checkpointId)) !== 'ok') return null;
        world.db.kvSet(`at:${spare}`, String(dot.id));
      }
      return (await world.pit.waitHealthy(spare, { timeoutMs: 60_000 })) ? spare : null;
    } catch {
      return null;
    }
  });
  turning.set(world, next);
  return next;
}

/** When no idea waits for a choice any more, the copy goes. */
async function dropSpareWhenDone(world: World, game: GameRow): Promise<boolean> {
  if (triedRows(world, game.id).length > 0 || world.db.openPair(game.id)) return false;
  return destroyIfAllowed(world, spareName(game.sprite));
}

function setActOutcome(world: World, parkedId: number, outcome: string): void {
  const actId = Number(world.db.kvGet(`night.act.${parkedId}`) ?? '0');
  if (actId > 0) world.db.setAct(actId, outcome);
  world.db.kvDel(`night.act.${parkedId}`);
}

interface IdeaReport { parkedId: number; dotId: number | null; works: boolean; path: string | null; turns: number; seconds: number; usd: number; reason?: string }

/** The night run. It works on a fork and never changes the child's own machine. */
export async function runNight(world: World, opts: JobOptions = {}): Promise<JobResult> {
  const { db, driver, pit } = world;
  const t0 = Date.now();
  const startedAt = world.now();
  const date = today(world);
  const game = db.gameByAlias(world.alias);
  if (!game) return writeNight(world, 'night', false, { error: 'no-game' }, Date.now() - t0);
  const s = meScope(world, game);
  const spare = spareName(game.sprite);

  const lock = db.kvJson<{ pid: number; until: number }>(LOCK);
  if (lock && lock.until > Date.parse(world.now()) && lock.pid !== process.pid) return writeNight(world, 'night', true, { skipped: 'already-running' }, Date.now() - t0);

  // A copy left by a run that was cut short, with no offer and no open pair, is cleared away.
  let spareThere = (await driver.get(spare)) !== null;
  if (spareThere && triedRows(world, game.id).length === 0 && !db.openPair(game.id) && !opts.dryRun) spareThere = !(await destroyIfAllowed(world, spare));

  const parked = db.parkedRows().filter((p) => p.gameId === game.id);
  const failed: Record<number, number> = {};
  for (const p of parked) failed[p.id] = fails(world, p.id);
  const expired = parked.filter((p) => db.kvGet(`night.expired.${p.id}`) !== null).map((p) => p.id);
  const ideas = pickIdeas(parked, failed, expired, filterOk);
  const order = activeOrder(db.orders(), 'no-night-changes');
  const made = [...db.dotsOf([game.id]).filter((d) => d.kind !== 'night').map((d) => d.createdAt), ...parked.map((p) => p.createdAt)].sort().pop();
  const names = (await driver.list()).map((i) => i.name);
  const room = spareFor(names, world.maxSprites, game.sprite);
  const state: NightState = {
    alreadyRan: nightRows(world, 200).some((r) => r.job === 'night' && r.date === date && r.ok && r.detail.retry !== true && r.detail.skipped !== 'already-running'),
    orderActive: order !== null,
    consent: consentAllows(db.approvals()),
    sinceLastMadeMs: made ? Date.parse(world.now()) - Date.parse(made) : null,
    offersWaiting: parked.filter((p) => p.status === 'tried').length,
    spareExists: spareThere,
    noRoom: 'wait' in room && room.wait === 'no-spare',
    ideas: ideas.length,
  };
  const decision = shouldRun(state, opts.force === true);
  if (opts.dryRun) {
    return { job: 'night', date, ok: true, dryRun: true, wouldRun: decision.run, ...(decision.run ? { ideas: ideas.map((i) => ({ parkedId: i.id, sentence: i.sentence })), fork: spare } : { skipped: decision.skipped }), ms: Date.now() - t0, where: world.where };
  }
  if (!decision.run) {
    if (decision.skipped === 'order' && order) {
      const words = actText('night-skipped', { said: order.said });
      db.insertAct({ at: world.now(), kind: 'night-skipped', text: words?.text ?? '', because: words?.because ?? '', becauseRef: `orders:${order.id}`, gameId: game.id });
    }
    return writeNight(world, 'night', true, { skipped: decision.skipped, ...(decision.retry ? { retry: true } : {}) }, Date.now() - t0);
  }

  db.kvSet(LOCK, JSON.stringify({ pid: process.pid, until: Date.parse(world.now()) + LOCK_MS }));
  try {
    const here = currentDot(world, s);
    if (!here) return writeNight(world, 'night', false, { error: 'no-current-dot' }, Date.now() - t0);
    // The fork: one more try after a wait, then the fallback run has its turn.
    let forked = false;
    for (let i = 0; i < 2 && !forked; i += 1) {
      try {
        await driver.fork(here.holderSprite, here.checkpointId, spare);
        forked = true;
      } catch {
        if (i === 0) await sleep(driver.kind === 'local' ? 100 : 30_000);
      }
    }
    if (!forked) return writeNight(world, 'night', false, { error: 'fork-failed', retry: true }, Date.now() - t0);
    let healthy = false;
    try {
      await driver.start(spare);
      healthy = (await pit.waitHealthy(spare, { timeoutMs: 60_000 })) !== null;
    } catch { healthy = false; }
    if (!healthy) {
      await destroyIfAllowed(world, spare);
      return writeNight(world, 'night', false, { error: 'fork-not-healthy', retry: true }, Date.now() - t0);
    }

    const forkScope: Scope = { scope: 'night', visitor: null, game, gameIds: [game.id], sprite: spare, namespace: world.alias, counted: false };
    const reports: IdeaReport[] = [];
    let base: string | null = null;
    let stopped: string | null = null;
    for (const idea of ideas) {
      const childMade = db.dotsOf([game.id]).some((d) => d.kind !== 'night' && d.createdAt > startedAt);
      const stop = stopEarly(Date.now() - t0, childMade);
      if (stop) { stopped = stop; break; }
      const tIdea = Date.now();
      const id = db.nextDotId();
      const spend: Spend = { meter: createMeter(nightBudget()), measured: true };
      const report: IdeaReport = { parkedId: idea.id, dotId: null, works: false, path: null, turns: 0, seconds: 0, usd: 0 };
      const finish = (reason?: string): void => {
        const used = spend.meter.used();
        report.turns = used.turns;
        report.usd = spend.measured ? used.usd : 0;
        report.seconds = Math.round((Date.now() - tIdea) / 100) / 10;
        if (reason !== undefined) report.reason = reason;
        reports.push(report);
      };
      const failIdea = (reason: string): void => {
        db.kvSet(`night.fails.${idea.id}`, String(fails(world, idea.id) + 1));
        db.kvSet(`night.note.${idea.id}`, reason);
        const words = actText('night-failed', { sentence: idea.sentence });
        const note = reason === 'no-builder' ? line('night-needs-helper') : reason === 'needs-a-choice' ? line('night-needs-choice') : null;
        db.insertAct({ at: world.now(), kind: 'night-failed', text: `${words?.text ?? ''}${note ? ` ${note}` : ''}`, because: words?.because ?? '', becauseRef: `parked:${idea.id}`, outcome: reason, gameId: game.id });
        finish(reason);
      };
      try {
        // Every idea starts from the child's game as it was, so ideas do not pile up on each other.
        if (base === null) {
          base = `pre${id}`;
          if (!(await checkpointWithRetry(world, spare, base, 'before the night ideas', 2))) { failIdea('checkpoint-failed'); stopped = 'checkpoint-failed'; break; }
        } else {
          if ((await restoreWithRetry(world, spare, base)) !== 'ok' || !(await untilPlaying(world, spare))) { failIdea('restore-failed'); stopped = 'restore-failed'; break; }
        }
        const read = await readGame(world, spare);
        if (!read.state || !read.game || !read.valid) { failIdea('no-game'); continue; }
        const rule = rulePath(idea.sentence, read.game as Game, {});
        // Nobody is there to answer a question at night: a rule that needs a choice is a failed try.
        if (rule?.note !== undefined) { failIdea('needs-a-choice'); continue; }
        if (!rule && !world.connectors.model.available()) { failIdea('no-builder'); continue; }
        const steps: string[] = [];
        const built = await buildOn(world, {
          sprite: spare, sentence: idea.sentence, dotId: id, game: read.game as Game, hasRules: read.state.hasRules,
          drawings: read.state.files.map((f) => f.path).filter((p) => p.startsWith('drawings/')), words: activeWords(world),
          rule, step: (text) => { if (steps[steps.length - 1] !== text) steps.push(text); }, spend,
        });
        if (!built.ok) { failIdea(ideaReason(built.cause.code)); continue; }
        // An idea crossed out during the night: its attempt is thrown away.
        const still = db.parkedRows().find((p) => p.id === idea.id);
        if (!still || still.status !== 'waiting') { finish('crossed-out'); continue; }
        const dot = await saveDot(world, forkScope, {
          id, kind: 'night', sentence: idea.sentence, heardRaw: null, path: built.path, patch: built.patch, summary: built.summary, verdict: built.verdict, steps, t0: tIdea, spend,
          sprite: spare, parent: here.id, current: false,
        });
        if (!dot) { failIdea('checkpoint-failed'); continue; }
        db.kvSet(`at:${spare}`, String(id));
        report.dotId = id;
        report.path = built.path;
        report.works = dot.works;
        if (dot.works) {
          setParked(world, idea.id, 'tried', id);
          db.kvSet(`night.tried.${idea.id}`, world.now());
          db.kvDel(`night.note.${idea.id}`);
          const words = actText('night-tried', { sentence: idea.sentence });
          const actId = db.insertAct({ at: world.now(), kind: 'night-tried', text: words?.text ?? '', because: words?.because ?? '', becauseRef: `parked:${idea.id}`, dotId: id, gameId: game.id });
          db.kvSet(`night.act.${idea.id}`, String(actId));
          finish();
        } else {
          failIdea(spend.meter.over() !== null ? 'budget' : built.verdict.reason);
        }
      } catch (err) {
        failIdea(err instanceof PitError ? 'fork-unreachable' : 'failed');
        if (err instanceof PitError) { stopped = 'fork-unreachable'; break; }
      }
    }
    const worked = reports.filter((r) => r.works).length;
    try { await driver.stop(spare); } catch { /* a copy that is already stopped needs no stopping */ }
    if (worked === 0) await destroyIfAllowed(world, spare);
    return writeNight(world, 'night', true, { fork: spare, base, ideas: reports, ...(stopped ? { stopped } : {}) }, Date.now() - t0);
  } catch (err) {
    await destroyIfAllowed(world, spare).catch(() => false);
    return writeNight(world, 'night', false, { error: err instanceof Error ? err.name : 'failed', retry: true }, Date.now() - t0);
  } finally {
    db.kvDel(LOCK);
  }
}

export type Decided =
  | { ok: true; status: 'kept' | 'binned'; dot?: DotFull; how?: 'carry' | 'say-again'; childText: string }
  | { ok: false; status: 404 | 409 | 502; error: string; childText: string };

/** Keep or bin one night idea. The caller holds the lock of scope `me`. A bin changes nothing on the child's machine. */
export async function decide(world: World, s: Scope, parkedId: number, decision: 'keep' | 'bin', emit: Emit = () => {}): Promise<Decided> {
  const { db, pit } = world;
  const row = db.parkedRows().find((p) => p.id === parkedId && p.gameId === s.game.id);
  const nightDot = row?.status === 'tried' && row.nightDot !== null ? db.dot(row.nightDot) : null;
  if (!row || !nightDot) return { ok: false, status: 404, error: 'no-offer', childText: line('move-no-dot') };

  if (decision === 'bin') {
    setParked(world, row.id, 'binned');
    setActOutcome(world, row.id, 'binned');
    db.kvDel(`night.tried.${row.id}`);
    await dropSpareWhenDone(world, s.game);
    return { ok: true, status: 'binned', childText: line('night-binned') };
  }

  const kept = async (dot: DotFull, how: 'carry' | 'say-again'): Promise<Decided> => {
    setParked(world, row.id, 'kept');
    setActOutcome(world, row.id, 'kept');
    db.kvDel(`night.tried.${row.id}`);
    await dropSpareWhenDone(world, s.game);
    return { ok: true, status: 'kept', dot, how, childText: line('night-kept') };
  };

  if (keepPlan(nightDot, currentDot(world, s)) === 'say-again') {
    // The game has moved on since the night: the idea is made again on today's game, as a daytime change.
    emit({ type: 'step', text: line('night-moved-on') });
    const made = await changeLocked(world, s, row.sentence, null, emit);
    if (!made.dot) return { ok: false, status: 502, error: 'say-again-failed', childText: made.error ?? line('night-carry-failed') };
    return kept(made.dot, 'say-again');
  }

  emit({ type: 'step', text: line('night-keeping') });
  const spare = await offerSprite(world, s, nightDot.id);
  const state = spare ? await pitState(world, spare) : null;
  if (!spare || !state) {
    // The copy is gone or will not wake: the idea goes back to waiting in the Notebook.
    setParked(world, row.id, 'waiting', null);
    db.kvDel(`night.tried.${row.id}`);
    setActOutcome(world, row.id, 'copy-gone');
    await dropSpareWhenDone(world, s.game);
    emit({ type: 'error', childText: line('night-copy-gone') });
    return { ok: false, status: 409, error: 'copy-gone', childText: line('night-copy-gone') };
  }
  const paths = ['game.json', ...(state.hasRules ? ['rules.js'] : []), ...state.files.map((f) => f.path).filter((p) => p.startsWith('drawings/') && carry.allowed(p))];
  const files: { path: string; bytes: Uint8Array }[] = [];
  for (const path of paths) {
    const bytes = await pit.getFile(spare, path);
    if (bytes) files.push({ path, bytes });
  }
  const before = currentDot(world, s);
  const pre = `prenight${row.id}`;
  const failedCarry = (): Decided => {
    emit({ type: 'error', childText: line('night-carry-failed') });
    return { ok: false, status: 502, error: 'carry-failed', childText: line('night-carry-failed') };
  };
  if (!files.some((f) => f.path === 'game.json') || !(await checkpointWithRetry(world, s.sprite, pre, 'before a night idea', 2))) return failedCarry();
  const landed = await landFiles(world, s, s.sprite, files, row.sentence, nightDot.id, { summary: nightDot.summary, ...(nightDot.path ? { path: nightDot.path } : {}), color: nightDot.color }).catch(() => null);
  if (!landed || !landed.verdict.works) {
    // The child's game is put back as it was; the offer stays open.
    await restoreWithRetry(world, s.sprite, pre);
    await untilPlaying(world, s.sprite);
    await playtest(world, s.sprite);
    if (landed) {
      db.raw.prepare('DELETE FROM dots WHERE id = ?').run(landed.dot.id);
      await world.deleteCheckpoint(s.sprite, dotCheckpoint(landed.dot.id));
    }
    db.tx(() => { db.setGame(s.game.id, { currentDot: before?.id ?? null }); if (before) db.kvSet(`at:${s.sprite}`, String(before.id)); });
    await world.deleteCheckpoint(s.sprite, pre);
    return failedCarry();
  }
  await world.deleteCheckpoint(s.sprite, pre);
  const view = viewDots([landed.dot], landed.dot.id)[0];
  if (view) emit({ type: 'dot', dot: view });
  world.background(fileDot(world, s, landed.dot, await pit.pack(s.sprite).catch(() => null)));
  return kept(landed.dot, 'carry');
}

/** Packs or archives one older dot from a short-lived fork at its save. Null when no spare is free. */
async function onForkAt<T>(world: World, game: GameRow, dot: DotFull, work: (sprite: string) => Promise<T>): Promise<T | null> {
  const spare = spareName(game.sprite);
  if ((await world.driver.get(spare)) !== null) return null;
  const room = spareFor((await world.driver.list()).map((i) => i.name), world.maxSprites, game.sprite);
  if (!('use' in room)) return null;
  try {
    await world.driver.fork(dot.holderSprite, dot.checkpointId, spare);
    await world.driver.start(spare);
    if (!(await world.pit.waitHealthy(spare, { timeoutMs: 60_000 }))) return null;
    return await work(spare);
  } catch {
    return null;
  } finally {
    await destroyIfAllowed(world, spare);
  }
}

/** Tidy-up: purge, re-file, re-index, the folder mode, archive, clean up machines, trim the calls log. */
export async function runTidy(world: World, opts: JobOptions = {}): Promise<JobResult> {
  const { db, driver, pit } = world;
  const t0 = Date.now();
  const game = db.gameByAlias(world.alias);
  if (!game) return writeNight(world, 'tidy', false, { error: 'no-game' }, Date.now() - t0);
  const s = meScope(world, game);
  const dots = db.dotsOf([game.id]).filter((d) => d.kind !== 'night' && d.kind !== 'both-b');
  const unfiled = dots.filter((d) => d.works && d.folderFileId === null && db.kvGet(`toobig:${d.id}`) === null).slice(0, 50);
  const unindexed = dots.filter((d) => d.works && !d.indexed).slice(0, 200);
  if (opts.dryRun) return { job: 'tidy', date: today(world), ok: true, dryRun: true, wouldFile: unfiled.length, wouldIndex: unindexed.length, ms: Date.now() - t0, where: world.where };
  const detail: Record<string, unknown> = { filed: 0, indexed: 0, archived: 0, checkpoints: 0, destroyed: [] as string[], waitingForSpare: 0 };
  try {
    try { purgeNotebook(world); detail.purged = true; } catch { detail.purged = false; }

    // Re-file: a dot whose playable never reached the folder. The current dot is packed where it is;
    // an older one is packed from a short-lived fork at its own save.
    const here = currentDot(world, s);
    let filed = 0;
    for (const dot of unfiled) {
      if (db.dot(dot.id)?.folderFileId) continue;
      const playable = dot.id === here?.id && dot.holderSprite === game.sprite
        ? await pit.pack(game.sprite).catch(() => null)
        : dot.scope === 'machine' ? await onForkAt(world, game, dot, (sprite) => world.pit.pack(sprite)) : null;
      if (!playable) { detail.waitingForSpare = Number(detail.waitingForSpare) + 1; continue; }
      await fileDot(world, s, dot, playable);
      if (db.dot(dot.id)?.folderFileId) filed += 1;
    }
    detail.filed = filed;
    if (filed > 0) {
      const words = actText('caught-up', { n: filed });
      db.insertAct({ at: world.now(), kind: 'caught-up', text: words?.text ?? '', because: words?.because ?? '', gameId: game.id });
    }

    // Re-index: dots the memory does not hold yet.
    let indexed = 0;
    for (const dot of unindexed) {
      const now = db.dot(dot.id);
      if (!now || now.indexed) { if (now?.indexed) indexed += 1; continue; }
      try {
        await world.connectors.memory.upsert(s.namespace, { id: `${s.namespace}-${dot.id}`, dotId: dot.id, sentence: dot.sentence, summary: now.summary, caption: now.caption, sprite: dot.holderSprite, checkpoint: dot.checkpointId, game: game.name, at: dot.createdAt });
        db.setDot(dot.id, { indexed: true });
        indexed += 1;
      } catch { /* tried again at the next tidy-up */ }
    }
    detail.indexed = indexed;

    try { detail.folderMode = await world.connectors.folder.mode(); } catch { detail.folderMode = 'unreachable'; }

    // Checkpoints: dots about to pass the last-100 limit go to the folder as an archive.
    const checkpoints = await driver.listCheckpoints(game.sprite).catch(() => []);
    detail.checkpoints = checkpoints.length;
    const due = toArchive(checkpoints, dots.filter((d) => d.holderSprite === game.sprite).map((d) => ({ id: d.id, checkpointId: d.checkpointId, scope: d.scope, works: d.works, archived: db.kvGet(`archived:${d.id}`) !== null })));
    let archived = 0;
    for (const id of due) {
      const dot = db.dot(id);
      if (!dot) continue;
      const tar = await onForkAt(world, game, dot, async (sprite) => {
        const out = await driver.exec(sprite, 'tar -czf - -C "$HOME" --exclude=game/node_modules --exclude=game/dist game | base64 -w0', { timeoutMs: 120_000 });
        return out.code === 0 && out.stdout.trim() !== '' ? new Uint8Array(Buffer.from(out.stdout.trim(), 'base64')) : null;
      });
      if (!tar) { detail.waitingForSpare = Number(detail.waitingForSpare) + 1; break; }
      if (tar.byteLength > 50 * 1024 * 1024) { db.kvSet(`archived:${id}`, 'too-big'); continue; }
      try {
        const put = await world.connectors.folder.archiveDot(game.name, id, tar);
        db.kvSet(`archived:${id}`, JSON.stringify({ fileId: put.fileId, at: world.now(), bytes: tar.byteLength }));
        archived += 1;
      } catch { /* tried again at the next tidy-up */ }
    }
    if (archived > 0) {
      const words = actText('archive');
      db.insertAct({ at: world.now(), kind: 'archive', text: words?.text ?? '', because: words?.because ?? '', gameId: game.id });
    }
    detail.archived = archived;
    // A dot becomes files-only once its save is confirmed gone and its archive is in the folder.
    const live = new Set(checkpoints.map((c) => c.id));
    if (checkpoints.length > 0) {
      for (const d of dots) {
        const mark = db.kvGet(`archived:${d.id}`);
        if (d.scope === 'machine' && d.holderSprite === game.sprite && mark !== null && mark !== 'too-big' && !live.has(d.checkpointId)) db.setDot(d.id, { scope: 'files' });
      }
    }

    // Clean up machines: an offer nobody decided for seven days, old wreck forks, an "ahead" machine nothing points at.
    const destroyed: string[] = [];
    for (const p of triedRows(world, game.id)) {
      const at = db.kvGet(`night.tried.${p.id}`);
      if (at === null || !offerExpired(at, world.now())) continue;
      setParked(world, p.id, 'waiting', null);
      db.kvSet(`night.expired.${p.id}`, world.now());
      db.kvDel(`night.tried.${p.id}`);
      setActOutcome(world, p.id, 'expired');
    }
    if ((await driver.get(spareName(game.sprite))) !== null && (await dropSpareWhenDone(world, game))) destroyed.push(spareName(game.sprite));
    for (const info of await driver.list().catch(() => [])) {
      const old = Date.parse(world.now()) - Date.parse(info.createdAt) > 24 * 60 * 60 * 1000;
      if (info.name.startsWith('wreck-') && old && (await destroyIfAllowed(world, info.name))) destroyed.push(info.name);
      const aheadName = `${game.sprite}-ahead`;
      if (info.name === aheadName && db.kvGet(`ahead:${game.id}`) === null && db.kvGet(`behind:${game.id}`) === null && !db.dotsOf([game.id]).some((d) => d.holderSprite === aheadName) && (await destroyIfAllowed(world, aheadName))) destroyed.push(aheadName);
    }
    detail.destroyed = destroyed;

    // The calls log keeps 30 days; the totals of what was removed are kept.
    const cutoff = new Date(Date.parse(world.now()) - 30 * 24 * 60 * 60 * 1000).toISOString();
    const old = db.raw.prepare('SELECT provider, COUNT(*) AS n FROM calls WHERE at < ? GROUP BY provider').all(cutoff);
    if (old.length > 0) {
      const archive = db.kvJson<Record<string, number>>('counts.archive') ?? {};
      for (const r of old) archive[String(r.provider)] = (archive[String(r.provider)] ?? 0) + Number(r.n);
      db.tx(() => { db.kvSet('counts.archive', JSON.stringify(archive)); db.raw.prepare('DELETE FROM calls WHERE at < ?').run(cutoff); });
    }
    detail.callsTrimmed = old.reduce((sum, r) => sum + Number(r.n), 0);
    return writeNight(world, 'tidy', true, detail, Date.now() - t0);
  } catch (err) {
    return writeNight(world, 'tidy', false, { ...detail, error: err instanceof Error ? err.name : 'failed' }, Date.now() - t0);
  }
}

/** Restores idle guest forks. A run that reset nothing keeps one rolling row a date, so the log is not flooded. */
export async function runGuestReset(world: World, opts: JobOptions = {}): Promise<JobResult> {
  const t0 = Date.now();
  const date = today(world);
  if (opts.dryRun) return { job: 'guest-reset', date, ok: true, dryRun: true, open: world.db.openVisitors().length, ms: Date.now() - t0, where: world.where };
  try {
    const reset = await resetIdle(world);
    if (reset > 0) return writeNight(world, 'guest-reset', true, { reset }, Date.now() - t0);
    const quiet = nightRows(world, 300).find((r) => r.job === 'guest-reset' && r.date === date && r.ok && r.detail.reset === 0);
    if (!quiet) return writeNight(world, 'guest-reset', true, { reset: 0, runs: 1 }, Date.now() - t0);
    const runs = Number(quiet.detail.runs ?? 1) + 1;
    world.db.raw.prepare('UPDATE nights SET detail = ?, ms = ? WHERE id = ?').run(JSON.stringify({ reset: 0, runs }), Date.now() - t0, quiet.id);
    return { job: 'guest-reset', date, ok: true, reset: 0, runs, ms: Date.now() - t0, where: world.where };
  } catch (err) {
    return writeNight(world, 'guest-reset', false, { error: err instanceof Error ? err.name : 'failed' }, Date.now() - t0);
  }
}

/** Five save and restore pairs on a short-lived fork of the golden save, written as evidence lines. */
export async function runTimingSample(world: World, opts: JobOptions = {}): Promise<JobResult> {
  const { db, driver, pit } = world;
  const t0 = Date.now();
  const pairs = 5;
  const game = db.gameByAlias(world.alias);
  if (!game) return writeNight(world, 'timing-sample', false, { error: 'no-game' }, Date.now() - t0);
  if (opts.dryRun) return { job: 'timing-sample', date: today(world), ok: true, dryRun: true, pairs, ms: Date.now() - t0, where: world.where };
  if (turnTaking(world.maxSprites)) return writeNight(world, 'timing-sample', true, { skipped: 'no-spare' }, Date.now() - t0);
  const name = 'wreck-0';
  // A stand-in run is labelled as one; it is never written down as a Sprite result.
  const where = driver.kind === 'local' ? 'laptop stand-in' : 'wreck fork';
  const lines: Record<string, unknown>[] = [];
  const stamp = (op: string, ms: number, failed = false): void => {
    lines.push({ ran_at: world.now(), where, driver: driver.kind, git_sha: world.env.SANDPIT_GIT_SHA ?? 'unknown', op, ms: Math.round(ms), ...(failed ? { failed: true } : {}), sample: 'daily' });
  };
  try {
    await destroyIfAllowed(world, name);
    await driver.fork(game.sprite, 'golden', name);
    await driver.start(name);
    if (!(await pit.waitHealthy(name, { timeoutMs: 60_000 }))) throw new Error('fork-not-healthy');
    for (let i = 0; i < pairs; i += 1) {
      const id = `t${i + 1}`;
      let t = Date.now();
      await driver.checkpoint(name, id, 'timing sample');
      stamp('checkpoint', Date.now() - t);
      t = Date.now();
      await driver.restore(name, id);
      stamp('restore', Date.now() - t);
      const playing = (await pit.waitHealthy(name, { timeoutMs: 60_000 })) !== null && (await pit.playtest(name).catch(() => null))?.works === true;
      stamp('restore-to-playing', Date.now() - t, !playing);
    }
    const dir = join(world.dataDir, 'evidence');
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, 'timings-daily.jsonl'), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
    return writeNight(world, 'timing-sample', true, { pairs, lines: lines.length, file: 'evidence/timings-daily.jsonl', ranOn: where }, Date.now() - t0);
  } catch (err) {
    return writeNight(world, 'timing-sample', false, { error: err instanceof Error ? err.message.slice(0, 80) : 'failed', lines: lines.length }, Date.now() - t0);
  } finally {
    await destroyIfAllowed(world, name);
  }
}

/** The weekly card (day one beside today), the sweater card and the parent's note, put in the folder. */
export async function runWeekly(world: World, opts: JobOptions = {}): Promise<JobResult> {
  const { db, pit } = world;
  const t0 = Date.now();
  const date = today(world);
  const folder = world.connectors.folder;
  try {
    let cards = 0;
    const made: string[] = [];
    for (const game of db.games().filter((g) => g.alias === world.alias)) {
      const all = db.dotsOf([game.id]);
      const dots = all.filter((d) => d.kind !== 'night' && d.kind !== 'both-b');
      const working = dots.filter((d) => d.works);
      if (working.length < 2) continue;
      if (opts.dryRun) { cards += 1; continue; }
      const first = working[0] as DotFull;
      const here = game.currentDot !== null ? db.dot(game.currentDot) : null;
      const last = here?.works ? here : working[working.length - 1] as DotFull;
      const text = async (dot: DotFull): Promise<string | null> => {
        try {
          if (dot.folderFileId) return new TextDecoder().decode(await folder.download(dot.folderFileId, dot.folderVersion ?? undefined));
          if (dot.id === game.currentDot) { const packed = await pit.pack(game.sprite); return packed ? new TextDecoder().decode(packed) : null; }
        } catch { /* the card says the version is not in the folder yet */ }
        return null;
      };
      const enc = new TextEncoder();
      const card = buildCard(game.name, { date: first.createdAt.slice(0, 10), sentence: first.sentence, playable: await text(first) }, { date: last.createdAt.slice(0, 10), sentence: last.sentence, playable: await text(last) });
      const sweater = buildSweaterCard(game.name, date, dots.map((d) => ({ seq: d.seq, sentence: d.sentence, color: d.color, works: d.works })));
      const parked = db.parkedRows().filter((p) => p.gameId === game.id);
      const versions = await folder.listVersions(game.name).catch(() => []);
      const note = buildNote(game.name, date, {
        dots: dots.length, broken: dots.filter((d) => !d.works).length, wentBack: db.movesOf([game.id]).filter((m) => ['pull', 'memory', 'order', 'button'].includes(m.how)).length,
        parked: parked.length, nightKept: parked.filter((p) => p.status === 'kept').length, nightBinned: parked.filter((p) => p.status === 'binned').length, inFolder: versions.length,
      });
      const names = [`${game.name} week of ${date}.html`, `${game.name} sweater ${date}.html`, `${game.name} week of ${date}.txt`];
      await folder.putCard(names[0] as string, enc.encode(card), 'text/html');
      await folder.putCard(names[1] as string, enc.encode(sweater), 'text/html');
      await folder.putCard(names[2] as string, enc.encode(note), 'text/plain');
      made.push(...names);
      cards += 1;
      const words = actText('card');
      db.insertAct({ at: world.now(), kind: 'card', text: words?.text ?? '', because: words?.because ?? '', gameId: game.id });
    }
    if (opts.dryRun) return { job: 'weekly', date, ok: true, dryRun: true, cards, ms: Date.now() - t0, where: world.where };
    return writeNight(world, 'weekly', true, { cards, files: made }, Date.now() - t0);
  } catch (err) {
    return writeNight(world, 'weekly', false, { error: err instanceof Error ? err.name : 'failed' }, Date.now() - t0);
  }
}

/** Runs one job. It never throws: a job that could not run is a failed row with its reason. */
export async function runJob(world: World, job: NightJob, opts: JobOptions = {}): Promise<JobResult> {
  const t0 = Date.now();
  try {
    if (job === 'night') return await runNight(world, opts);
    if (job === 'tidy') return await runTidy(world, opts);
    if (job === 'guest-reset') return await runGuestReset(world, opts);
    if (job === 'timing-sample') return await runTimingSample(world, opts);
    return await runWeekly(world, opts);
  } catch (err) {
    return writeNight(world, job, false, { error: err instanceof Error ? err.name : 'failed' }, Date.now() - t0);
  }
}
