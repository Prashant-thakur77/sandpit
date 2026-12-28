// Both ways: the same sentence built twice, once on the child's machine and once on a fork of the
// save taken before it; the child keeps one. With no spare machine the one machine takes turns.
// Source: hackathon/specs/both-ways.md sections 2.3 to 2.5 and 4.2. The decisions are in packages/core.
import { mkdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  actText, alternative, autoKeepDue, buildReceipt, canKeep, carry, checkSizes, chooseMode, differentWayLines, differs, errorText, guestBothAllowed,
  lastWorking, line, mayDestroy, pairBudget, pairOutcome, preCheckpoint, rulePath, spareFor, stepText, summarise, viewDots,
} from '@sandpit/core';
import type { Game, JsonPatch, MoveReceipt, OrderRow, PairMode, PairRow, PlaytestVerdict, RuleResult } from '@sandpit/core';
import { checkRules, validateGame } from '@sandpit/kit/schema';
import { buildOn, changeLocked, fileDot, newSpend, saveDot, session, activeWords } from './change.js';
import type { ChangePlan, Emit } from './change.js';
import type { DotFull } from './db.js';
import { landFiles, moveLocked, reconcile, restoreWithRetry, untilPlaying } from './moves.js';
import { PitError } from './pit.js';
import { currentDot, lineDots, pitState, playtest } from './scope.js';
import type { Scope } from './scope.js';
import type { World } from './world.js';

interface How { before: Game; lastTarget: string | null; patch: JsonPatch | null; path: string | null }

export function pairMode(world: World, pair: PairRow): PairMode {
  return world.db.kvGet(`pairmode:${pair.id}`) === 'turns' ? 'turns' : 'two';
}

function bothDir(world: World, pair: PairRow): string {
  return join(world.dataDir, 'both', String(pair.dotA ?? 0));
}

/** The packed playable of one way of a turn-taking pair. Null when there is none. */
export async function packedWay(world: World, gameId: number, which: 'a' | 'b'): Promise<Uint8Array | null> {
  const pair = world.db.openPair(gameId);
  if (!pair || pairMode(world, pair) !== 'turns') return null;
  try {
    return await readFile(join(bothDir(world, pair), `${which}.html`));
  } catch {
    return null;
  }
}

/** The machine that serves one way of an open pair, for the proxy. Null when a packed file serves it. */
export function waySprite(world: World, s: Scope, which: 'a' | 'b'): string | null {
  const pair = world.db.openPair(s.game.id);
  if (!pair || pairMode(world, pair) !== 'two') return null;
  return which === 'a' ? s.sprite : pair.status === 'ready' ? pair.forkSprite : null;
}

async function destroySpare(world: World, name: string | null): Promise<void> {
  if (name === null || !mayDestroy(name, world.db.games())) return;
  try {
    if (await world.driver.get(name)) await world.driver.destroy(name);
  } catch { /* a machine that is already gone needs no destroying */ }
}

async function closePair(world: World, pair: PairRow, status: PairRow['status']): Promise<void> {
  world.db.setPair(pair.id, { status });
  await rm(bothDir(world, pair), { recursive: true, force: true });
  world.db.kvDel(`pairmode:${pair.id}`);
}

function sha(state: Awaited<ReturnType<typeof pitState>>, path: string): string | null {
  return state?.files.find((f) => f.path === path)?.sha256 ?? null;
}

export interface BothOpts { order?: OrderRow; existing?: DotFull; plan?: ChangePlan }

/** Makes a sentence two ways and asks which to keep. The caller holds the scope's lock. */
export async function bothWays(world: World, s: Scope, sentence: string, heardRaw: string | null, emit: Emit, opts: BothOpts = {}): Promise<void> {
  const { db, driver, pit } = world;
  const started = Date.now();
  if (db.openPair(s.game.id)) {
    emit({ type: 'review', question: line('review-pair'), options: [{ label: line('keep-way-1'), keep: 'a' }, { label: line('keep-way-2'), keep: 'b' }] });
    return;
  }
  if (s.visitor && !guestBothAllowed(world.maxSprites)) { emit({ type: 'error', childText: line('both-busy') }); return; }
  const parent = opts.existing ? (opts.existing.parentDot !== null ? db.dot(opts.existing.parentDot) : null) : currentDot(world, s);
  const working = s.sprite;
  let mode = chooseMode(spareFor((await driver.list()).map((i) => i.name), world.maxSprites, working, !s.visitor && world.db.parkedRows().some((p) => p.gameId === s.game.id && p.status === 'tried')));
  if (mode === 'blocked') { emit({ type: 'error', childText: line('both-night-pick') }); return; }

  // Way 1: the change itself, or the dot that was just made.
  emit({ type: 'step', text: line('both-making') });
  let a: DotFull;
  let how: How | null;
  let ruleA: RuleResult | null = null;
  if (opts.existing) {
    a = opts.existing;
    how = db.kvJson<How>(`how:${a.id}`);
    if (!how || !(await driver.listCheckpoints(working)).some((c) => c.id === preCheckpoint(a.id))) {
      // The save from before that change is gone, so there is nothing to fork a second way from.
      emit({ type: 'error', childText: line('no-other-way') });
      return;
    }
    ruleA = a.path === 'rule' ? rulePath(sentence, how.before, how.lastTarget !== null ? { lastTarget: how.lastTarget } : {}) : null;
    db.setDot(a.id, { kind: 'both-a' });
    a = db.dot(a.id) as DotFull;
    const view = viewDots([a], a.id)[0];
    if (view) emit({ type: 'dot', dot: view });
  } else {
    const made = await changeLocked(world, s, sentence, heardRaw, emit, { kind: 'both-a', keepPre: true, ...(opts.plan ? { plan: opts.plan } : {}) });
    if (!made.dot || !made.plan) return;
    a = made.dot;
    ruleA = a.path === 'rule' ? made.plan.rule : null;
    how = { before: made.plan.game, lastTarget: made.plan.rule?.lastTarget ?? null, patch: made.patch ?? null, path: a.path };
  }
  const pre = preCheckpoint(a.id);
  const pair = db.insertPair({ gameId: s.game.id, sentence, dotA: a.id, at: world.now() });
  let actId: number | null = null;
  if (opts.order) {
    const words = actText('both-ways', { said: opts.order.said });
    actId = db.insertAct({ at: world.now(), kind: 'both-ways', text: words?.text ?? '', because: words?.because ?? '', becauseRef: `orders:${opts.order.id}`, dotId: a.id, gameId: s.game.id });
    db.kvSet(`pairact:${pair.id}`, String(actId));
  }
  const spare = `${working}-b`;
  const stateA = await pitState(world, working);
  const gameA = stateA?.game as Game | undefined;

  /** There is no second way: way 1 stays as an ordinary change. */
  const oneWay = async (childText: string, backToA: boolean): Promise<void> => {
    if (mode === 'two') await destroySpare(world, spare);
    if (backToA && a.works) {
      await restoreWithRetry(world, working, a.checkpointId);
      await untilPlaying(world, working);
      await playtest(world, working);
    }
    db.setDot(a.id, { kind: 'change' });
    db.tx(() => { db.setGame(s.game.id, { currentDot: a.id }); db.kvSet(`at:${working}`, String(a.id)); });
    await world.deleteCheckpoint(working, pre);
    await closePair(world, pair, 'dropped');
    if (a.works) world.background(fileDot(world, s, db.dot(a.id) as DotFull, await pit.pack(working).catch(() => null)));
    emit({ type: 'error', childText });
  };

  // Which ways are left to try for way 2, in order: the fixed table, then a model.
  const altRule = ruleA ? alternative(ruleA, how.before) : null;
  const hasModel = world.connectors.model.available();
  if (!altRule && !hasModel) { await oneWay(line('no-other-way'), false); return; }

  emit({ type: 'step', text: line('both-another') });
  let machine = spare;
  if (mode === 'two') {
    try {
      await destroySpare(world, spare);
      await driver.fork(working, pre, spare);
      await driver.start(spare);
      if (!(await pit.waitHealthy(spare, { timeoutMs: 60_000 }))) throw new Error('the spare did not answer');
    } catch {
      // No second machine after all: the one machine takes turns.
      await destroySpare(world, spare);
      mode = 'turns';
    }
  }
  db.kvSet(`pairmode:${pair.id}`, mode);
  if (mode === 'turns') {
    machine = working;
    const packed = await pit.pack(working).catch(() => null);
    await mkdir(bothDir(world, pair), { recursive: true });
    if (packed) await writeFile(join(bothDir(world, pair), 'a.html'), packed);
    if ((await restoreWithRetry(world, working, pre)) !== 'ok' || !(await untilPlaying(world, working))) {
      mode = 'two';
      await oneWay(line('both-one-way'), true);
      return;
    }
  }

  // Way 2, built "a different way".
  const b = db.nextDotId();
  const steps: string[] = [];
  const step = (text: string): void => {
    if (steps[steps.length - 1] === text) return;
    steps.push(text);
    emit({ type: 'step', text });
  };
  const spend = newSpend(s);
  const stateB0 = await pitState(world, machine);
  let built: Awaited<ReturnType<typeof buildOn>>;
  try {
    built = await buildOn(world, {
      sprite: machine, sentence, dotId: b, game: how.before, hasRules: stateB0?.hasRules ?? false,
      drawings: (stateB0?.files ?? []).map((f) => f.path).filter((p) => p.startsWith('drawings/')), words: activeWords(world, s),
      rule: altRule, quickLines: differentWayLines(a.summary, how.patch), ...(gameA ? { notSameAs: gameA } : {}),
      builderSentence: `${sentence} (a different way from: ${a.summary})`, step, spend,
    });
  } catch (err) {
    if (!(err instanceof PitError)) throw err;
    built = { ok: false, cause: { code: 'pit-unreachable' } };
  }
  const stateB = await pitState(world, machine);
  const late = (Date.now() - started) / 1000 > pairBudget(mode);
  const same = built.ok && !differs(sha(stateA, 'game.json'), sha(stateA, 'rules.js'), sha(stateB, 'game.json'), sha(stateB, 'rules.js'));
  if (!built.ok || same || late) {
    await oneWay(line(!built.ok && built.same !== true && built.cause.code !== 'no-model' ? 'both-one-way' : late ? 'both-one-way' : 'no-other-way'), mode === 'turns');
    return;
  }
  const summaryB = built.summary !== '' ? built.summary : built.patch ? summarise(built.patch, how.before) : line('default-summary');
  step(stepText({ kind: 'phase', name: 'd-checkpoint' }));
  const dotB = await saveDot(world, s, {
    id: b, kind: 'both-b', sentence, heardRaw, path: built.path, patch: built.patch, summary: summaryB, verdict: built.verdict, steps, t0: started, spend,
    sprite: machine, parent: parent?.id ?? null, current: mode === 'turns',
  });
  if (!dotB) { await oneWay(line('both-one-way'), mode === 'turns'); return; }
  if (mode === 'turns') {
    const packed = await pit.pack(working).catch(() => null);
    if (packed) await writeFile(join(bothDir(world, pair), 'b.html'), packed);
  }
  db.setPair(pair.id, { dotB: b, forkSprite: mode === 'two' ? spare : null, status: 'ready' });
  if (s.visitor && s.counted) {
    const v = db.visitor(s.visitor.id);
    if (v) db.setVisitor(v.id, { lastSeenAt: world.now() });
  }
  const view = viewDots([dotB], mode === 'turns' ? b : a.id)[0];
  if (view) emit({ type: 'dot', dot: view });

  if (pairOutcome(a.works, dotB.works) === 'both-broken') {
    // Neither way works: the pair closes at once and the game goes back to the last one that worked.
    if (mode === 'two') await destroySpare(world, spare);
    db.setDot(b, { scope: 'files' });
    await closePair(world, pair, 'dropped');
    const to = lastWorking(lineDots(world, s).filter((d) => d.id !== a.id && d.id !== b), parent?.id ?? a.id);
    emit({ type: 'error', childText: line('both-neither-worked') });
    if (to !== null) emit({ type: 'moved', move: await moveLocked(world, s, { toDot: to, how: 'button' }) });
    return;
  }
  const options: unknown[] = [];
  if (a.works) options.push({ label: line('keep-way-1'), keep: 'a' });
  if (dotB.works) options.push({ label: line('keep-way-2'), keep: 'b' });
  emit({ type: 'review', question: line('both-question'), options });
}

export type Kept =
  | { ok: true; kept: 'a' | 'b'; dot: DotFull; destroyed: string | null; sameFiles?: boolean; receipt?: MoveReceipt; verdict?: PlaytestVerdict }
  | { ok: false; status: 404 | 422 | 502; error: 'no-pair' | 'that-way-is-broken' | 'keep-failed'; childText: string };

function setOutcome(world: World, pair: PairRow, outcome: string): void {
  const actId = Number(world.db.kvGet(`pairact:${pair.id}`) ?? '0');
  if (actId > 0) world.db.setAct(actId, outcome);
  world.db.kvDel(`pairact:${pair.id}`);
}

/** Keeps one way of the open pair. The caller holds the scope's lock. */
export async function keepPair(world: World, s: Scope, which: 'a' | 'b', keys: unknown[] = []): Promise<Kept> {
  const { db, driver, pit } = world;
  const pair = db.openPair(s.game.id);
  if (!pair || pair.status !== 'ready' || pair.dotA === null || pair.dotB === null) return { ok: false, status: 404, error: 'no-pair', childText: line('move-no-dot') };
  const all = lineDots(world, s);
  if (!canKeep(pair, all, which)) return { ok: false, status: 422, error: 'that-way-is-broken', childText: line('both-way-broken') };
  const a = db.dot(pair.dotA) as DotFull;
  const b = db.dot(pair.dotB) as DotFull;
  const mode = pairMode(world, pair);
  const working = s.sprite;
  const spare = pair.forkSprite;
  const pre = preCheckpoint(a.id);
  if (keys.length > 0) db.setPair(pair.id, { keys });
  const file = async (dot: DotFull): Promise<void> => {
    if (dot.works) world.background(fileDot(world, s, dot, await pit.pack(working).catch(() => null)));
  };
  const failed = async (): Promise<Kept> => {
    // Nothing of way 2 is left on the child's machine: it goes back to before either way.
    await restoreWithRetry(world, working, pre);
    await untilPlaying(world, working);
    await playtest(world, working);
    await destroySpare(world, spare);
    db.setDot(b.id, { scope: 'files' });
    db.tx(() => { db.setGame(s.game.id, { currentDot: a.parentDot }); if (a.parentDot !== null) db.kvSet(`at:${working}`, String(a.parentDot)); });
    await closePair(world, pair, 'dropped');
    await rm(join(world.dataDir, 'carry', `pair-${a.id}`), { recursive: true, force: true });
    return { ok: false, status: 502, error: 'keep-failed', childText: line('both-keep-failed') };
  };

  if (which === 'a') {
    let verdict: PlaytestVerdict | undefined;
    if (mode === 'turns') {
      // The machine is at way 2: it goes back to way 1's own save.
      if ((await restoreWithRetry(world, working, a.checkpointId)) !== 'ok' || !(await untilPlaying(world, working))) return failed();
      db.tx(() => { db.setGame(s.game.id, { currentDot: a.id }); db.kvSet(`at:${working}`, String(a.id)); });
      await world.deleteCheckpoint(working, b.checkpointId);
    }
    if (keys.length > 0 || mode === 'turns') verdict = await playtest(world, working, keys);
    await destroySpare(world, spare);
    db.setDot(b.id, { scope: 'files' });
    await world.deleteCheckpoint(working, pre);
    await closePair(world, pair, 'kept-a');
    setOutcome(world, pair, 'kept-first');
    session(world, s.scope).lastSentence = { text: a.sentence, as: 'change', dotId: a.id };
    await file(a);
    return { ok: true, kept: 'a', dot: db.dot(a.id) as DotFull, destroyed: spare, ...(verdict ? { verdict } : {}) };
  }

  if (mode === 'turns') {
    // The machine is already at way 2: one more save and a carry dot, so the pick counts the same in both modes.
    const t0 = Date.now();
    const k = db.nextDotId();
    const verdict = await playtest(world, working, keys);
    const dot = await saveDot(world, s, { id: k, kind: 'carry', sentence: b.sentence, heardRaw: null, path: b.path, patch: null, summary: b.summary, verdict, steps: [], t0, spend: null, sprite: working, parent: b.id, current: true });
    if (!dot) return failed();
    db.setDot(b.id, { scope: 'files' });
    await world.deleteCheckpoint(working, pre);
    await closePair(world, pair, 'kept-b');
    setOutcome(world, pair, 'kept-second');
    await file(dot);
    return { ok: true, kept: 'b', dot, destroyed: null, sameFiles: true, verdict };
  }

  // Two machines: way 2's project is carried into the child's machine as a new dot.
  if (spare === null) return failed();
  const t0 = Date.now();
  const stateB = await pitState(world, spare);
  if (!stateB) return failed();
  const paths = ['game.json', ...(stateB.hasRules ? ['rules.js'] : []), ...stateB.files.map((f) => f.path).filter((p) => p.startsWith('drawings/') && carry.allowed(p))];
  const files: { path: string; bytes: Uint8Array }[] = [];
  for (const path of paths) {
    const bytes = await pit.getFile(spare, path);
    if (bytes) files.push({ path, bytes });
  }
  const dir = join(world.dataDir, 'carry', `pair-${a.id}`);
  for (const f of files) {
    await mkdir(join(dir, f.path, '..'), { recursive: true });
    await writeFile(join(dir, f.path), f.bytes);
  }
  // Checked on the Line before the child's machine is touched.
  const text = (path: string): string | null => { const f = files.find((x) => x.path === path); return f ? new TextDecoder().decode(f.bytes) : null; };
  let gameOk = false;
  try { gameOk = validateGame(JSON.parse(text('game.json') ?? 'null')).ok; } catch { gameOk = false; }
  const rules = text('rules.js');
  if (!gameOk || !checkSizes(files.map((f) => ({ path: f.path, bytes: f.bytes.byteLength }))).ok || (rules !== null && checkRules(rules).length > 0)) {
    await rm(dir, { recursive: true, force: true });
    return { ok: false, status: 502, error: 'keep-failed', childText: errorText({ code: 'bad-settings' }, null).shown };
  }
  const hashBefore = db.notebookHash();
  const bootBefore = await driver.bootId(working);
  const tRestore = Date.now();
  if ((await restoreWithRetry(world, working, pre)) !== 'ok' || !(await untilPlaying(world, working, bootBefore))) return failed();
  const msToPlaying = Date.now() - tRestore;
  let sameFiles = false;
  const made = await landFiles(world, s, working, files, b.sentence, b.id, {
    summary: b.summary, path: b.path, color: b.color, keys,
    verify: (state) => (sameFiles = sha(state, 'game.json') === sha(stateB, 'game.json') && sha(state, 'rules.js') === sha(stateB, 'rules.js')),
  }).catch(() => null);
  if (!made) return failed();
  await destroySpare(world, spare);
  db.setDot(b.id, { scope: 'files' });
  await world.deleteCheckpoint(working, pre);
  await reconcile(world, s, working);
  await rm(dir, { recursive: true, force: true });
  // The carry folder goes when nothing else is in it.
  await rmdir(join(world.dataDir, 'carry')).catch(() => undefined);
  await closePair(world, pair, 'kept-b');
  setOutcome(world, pair, 'kept-second');
  const bootAfter = await driver.bootId(working);
  const hashAfter = db.notebookHash();
  const ms = Date.now() - t0;
  const kept = files.map((f) => f.path);
  const moveId = db.insertMove({
    gameId: s.game.id, at: world.now(), fromDot: a.id, toDot: made.dot.id, how: 'button', ms, bootBefore, bootAfter, aheadSprite: null, checkpointId: pre,
    notebookBefore: hashBefore, notebookAfter: hashAfter, kept, whereRan: world.where,
  });
  const receipt = buildReceipt({
    moveId, how: 'button', fromDot: a.id, toDot: made.dot.id, sprite: working, checkpointId: pre, restored: true, switched: false, bootBefore, bootAfter, ms, msToPlaying,
    notebookHashBefore: hashBefore, notebookHashAfter: hashAfter, aheadSprite: null, kept, carryDot: made.dot.id, filesFrom: null, scope: 'machine', verdict: made.verdict, where: world.where,
  });
  session(world, s.scope).lastSentence = { text: b.sentence, as: 'change', dotId: made.dot.id };
  await file(made.dot);
  return { ok: true, kept: 'b', dot: made.dot, destroyed: spare, sameFiles, receipt, verdict: made.verdict };
}

/** Keeps neither way: the spare is destroyed and the game goes back to where it was. Null when no pair was open. */
export async function keepNeither(world: World, s: Scope, moveBack = true): Promise<MoveReceipt | null> {
  const { db } = world;
  const pair = db.openPair(s.game.id);
  if (!pair) return null;
  const a = pair.dotA !== null ? db.dot(pair.dotA) : null;
  await destroySpare(world, pair.forkSprite ?? `${s.sprite}-b`);
  if (pair.dotB !== null) db.setDot(pair.dotB, { scope: 'files' });
  if (pairMode(world, pair) === 'turns' && pair.dotB !== null && a) {
    // The one machine sits at way 2; the marker goes back to way 1 so an ordinary move can leave from it.
    db.setGame(s.game.id, { currentDot: pair.dotB });
  }
  await closePair(world, pair, 'dropped');
  setOutcome(world, pair, 'kept-neither');
  if (!moveBack || !a || a.parentDot === null) return null;
  const receipt = await moveLocked(world, s, { toDot: a.parentDot, how: 'button' });
  await world.deleteCheckpoint(s.sprite, preCheckpoint(a.id));
  return receipt;
}

/** The tidy tick: a pair nobody picked from for a day keeps Way 1 by itself, and an act says so. */
export async function tidyPairs(world: World): Promise<number> {
  let kept = 0;
  for (const pair of world.db.pairs()) {
    if (!autoKeepDue(pair, world.now())) continue;
    const game = world.db.game(pair.gameId);
    if (!game || game.alias !== world.alias) continue;
    const release = await world.lock('me', 'tidy', 60_000);
    if (!release) continue;
    try {
      const s: Scope = { scope: 'me', visitor: null, game, gameIds: [game.id], sprite: game.sprite, namespace: world.alias, counted: true };
      const still = world.db.openPair(game.id);
      if (!still || still.id !== pair.id) continue;
      const a = pair.dotA !== null ? world.db.dot(pair.dotA) : null;
      const done = a?.works ? await keepPair(world, s, 'a') : null;
      if (!done?.ok) await keepNeither(world, s);
      else world.db.insertAct({ at: world.now(), kind: 'both-ways', text: line('both-auto-kept'), because: line('both-auto-because'), dotId: pair.dotA, outcome: 'kept-first', gameId: game.id });
      kept += 1;
    } finally {
      release();
    }
  }
  return kept;
}
