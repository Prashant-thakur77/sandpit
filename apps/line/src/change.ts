// One sentence, start to finish: filter, sort, budget, save, change, play-test, save, dot.
// The order of work is hackathon/specs/contracts.md section 8; every decision is made by packages/core.
import {
  FILTER_HEARD_TEXT, MAX_OPS_MODEL, actText, activeOrder, afterModel, budgetFor, causeOfSchemaErrors, causeOfVerdict, checkFilter, checkPatch,
  cost, createMeter, deletePreCheckpoint, dotCheckpoint, dotColor, errorText, guestMay, guestSentence, lastWorkingBefore, line, preCheckpoint,
  quickPrompt, parseQuickAnswer, readBack, reviewFor, rulePath, shouldGoBack, sortAs, sortSentence, sorterPrompt, stepText, summarise, viewDots,
} from '@sandpit/core';
import type { Category, ChangePath, ErrorCause, Game, JsonPatch, OrderKey, PlaytestVerdict, SayEvent, SortCtx, SortResult } from '@sandpit/core';
import { validateGame } from '@sandpit/kit/schema';
import type { DotFull } from './db.js';
import { MoveError, dropAhead, memoryGoBack, moveLocked, reconcile, targetDot } from './moves.js';
import { PitError } from './pit.js';
import { currentDot, gameSha, lineDots, pitState, playtest, readGame } from './scope.js';
import type { Scope } from './scope.js';
import type { World } from './world.js';

export type Emit = (ev: SayEvent) => void;
export interface SayInput { text: string; heardRaw?: string; as?: Category; choice?: number }

const QUICK_MODEL = 'claude-haiku-5-5';
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Session { lastSentence?: { text: string; as: Category; dotId?: number }; lastTarget?: string; lastFiredOrder?: string }
const sessions = new WeakMap<World, Map<string, Session>>();
function session(world: World, scope: string): Session {
  let map = sessions.get(world);
  if (!map) sessions.set(world, (map = new Map()));
  let one = map.get(scope);
  if (!one) map.set(scope, (one = {}));
  return one;
}

function modelText(content: unknown[]): string {
  return content.map((block) => (typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text' ? String((block as { text?: unknown }).text ?? '') : '')).join('');
}

function words(world: World): string[] {
  return (world.db.notebook().words as { word: string; crossed_at: string | null }[]).filter((w) => w.crossed_at === null).map((w) => w.word);
}

function childError(cause: ErrorCause, game: Game | null): string {
  return errorText(cause, game).shown;
}

/** Files a working dot: memory, then the playable into the family folder. Each try is recorded. */
export async function fileDot(world: World, s: Scope, dot: DotFull, playable: Uint8Array | null): Promise<void> {
  const record: { memory: { tries: number; ok: boolean }; folder: { tries: number; ok: boolean; error?: string } } = { memory: { tries: 0, ok: false }, folder: { tries: 0, ok: false } };
  for (let i = 0; i < 3 && !record.memory.ok; i += 1) {
    record.memory.tries += 1;
    try {
      await world.connectors.memory.upsert(s.namespace, {
        id: `${s.namespace}-${dot.id}`, dotId: dot.id, sentence: dot.sentence, summary: dot.summary, caption: dot.caption,
        sprite: dot.holderSprite, checkpoint: dot.checkpointId, game: s.game.name, at: dot.createdAt,
      });
      world.db.setDot(dot.id, { indexed: true });
      record.memory.ok = true;
    } catch {
      await sleep(100 * (i + 1));
    }
  }
  if (playable === null) record.folder.error = 'not-packed';
  for (let i = 0; i < 3 && !record.folder.ok && playable !== null; i += 1) {
    record.folder.tries += 1;
    try {
      const filed = await world.connectors.folder.fileDot(s.game.name, dot.id, dot.sentence, playable);
      world.db.setDot(dot.id, { folderFileId: filed.fileId, folderVersion: filed.version });
      record.folder.ok = true;
    } catch (err) {
      record.folder.error = err instanceof Error ? err.name : 'failed';
      await sleep(100 * (i + 1));
    }
  }
  // What is still missing is retried by the nightly tidy-up and shown as "not filed yet".
  world.db.kvSet(`filing:${dot.id}`, JSON.stringify(record));
}

async function checkpointWithRetry(world: World, sprite: string, id: string, comment: string, tries: number): Promise<boolean> {
  for (let i = 0; i < tries; i += 1) {
    try {
      await world.checkpoint(sprite, id, comment);
      return true;
    } catch {
      if (i + 1 < tries) await sleep(world.driver.kind === 'local' ? 100 : 1000);
    }
  }
  return false;
}

export interface ChangeResult { dot: DotFull | null; error?: string }

/**
 * Makes one change. The caller holds the scope's lock.
 * Steps 3 to 9 of the order of work; the sentence has already passed the filter and the sorter.
 */
export async function changeLocked(world: World, s: Scope, sentence: string, heardRaw: string | null, emit: Emit): Promise<ChangeResult> {
  const t0 = Date.now();
  const { db, pit } = world;
  const sess = session(world, s.scope);
  const steps: string[] = [];
  const step = (text: string) => {
    if (steps[steps.length - 1] === text) return;
    steps.push(text);
    emit({ type: 'step', text });
  };
  const stop = (childText: string): ChangeResult => {
    emit({ type: 'error', childText });
    return { dot: null, error: childText };
  };

  // 3. Budget for this scope.
  if (s.visitor && s.counted) {
    const visitor = db.visitor(s.visitor.id) ?? s.visitor;
    const may = guestMay('change', visitor, world.now());
    if (!may.ok) return stop(may.childText);
  }
  const budget = budgetFor(s.visitor ? 'guest' : 'me');
  const meter = createMeter(budget);
  const model = world.connectors.model;
  const hasModel = model.available();

  const read = await readGame(world, s.sprite);
  if (!read.state) return stop(childError({ code: 'pit-unreachable' }, read.game));
  if (!read.valid || !read.game) {
    const verdict = await playtest(world, s.sprite);
    return stop(childError(causeOfVerdict(verdict) ?? { code: 'bad-settings' }, read.game));
  }
  const game = read.game;
  const drawings = read.state.files.map((f) => f.path).filter((p) => p.startsWith('drawings/'));

  // The rule path is plain code, so what it will do is known before anything is saved.
  const rule = rulePath(sentence, game, sess.lastTarget !== undefined ? { lastTarget: sess.lastTarget } : {});
  if (rule?.note !== undefined) {
    return stop(rule.childText ?? childError({ code: rule.note }, game));
  }
  if (!rule && !hasModel) return stop(childError({ code: 'no-model' }, game));

  // 4. Save before the change.
  const id = db.nextDotId();
  const pre = preCheckpoint(id);
  step(stepText({ kind: 'phase', name: 'pre-checkpoint' }));
  if (!(await checkpointWithRetry(world, s.sprite, pre, `before: ${sentence.slice(0, 100)}`, 1))) return stop(childError({ code: 'checkpoint-failed' }, game));
  const undo = async (childText: string): Promise<ChangeResult> => {
    // Nothing was changed, so the save taken for it is not needed.
    await world.deleteCheckpoint(s.sprite, pre).catch(() => false);
    return stop(childText);
  };

  // 5. The path: rule, then quick, then builder.
  let path: ChangePath | null = null;
  let patch: JsonPatch | null = null;
  let summary = '';
  let failure: ErrorCause | null = null;
  try {
    if (rule) {
      step(stepText({ kind: 'phase', name: 'rule-matched' }));
      const applied = await pit.apply(s.sprite, rule.patch, sentence, id);
      if (applied.ok) {
        path = 'rule';
        patch = rule.patch;
        summary = rule.summary;
        if (rule.target !== undefined) sess.lastTarget = rule.target;
      } else {
        failure = applied.code === 'schema' || applied.code === 'bad-settings' ? causeOfSchemaErrors(applied.errors ?? []) : { code: (applied.code as ErrorCause['code'] | undefined) ?? 'not-built' };
        if (applied.code === 'no-game' || applied.code === 'kit-missing' || applied.code === 'tool-broken' || applied.code === 'not-built') {
          const cause = causeOfVerdict(await playtest(world, s.sprite));
          return await undo(childError(cause ?? { code: 'not-built' }, game));
        }
      }
    }
    if (path === null && hasModel) {
      step(stepText({ kind: 'phase', name: 'quick-chosen' }));
      const prompt = quickPrompt(sentence, game, read.state.hasRules, words(world));
      const quickModel = world.env.SANDPIT_MODEL_QUICK || QUICK_MODEL;
      try {
        const started = Date.now();
        const answer = await model.message({ model: quickModel, system: prompt.system, messages: [{ role: 'user', content: prompt.user }], max_tokens: prompt.maxTokens, timeoutMs: prompt.timeoutMs, retry: false });
        meter.turn((Date.now() - started) / 1000, cost(quickModel, answer.usage));
        const quick = parseQuickAnswer(modelText(answer.content));
        if (quick.kind === 'patch') {
          const checked = checkPatch(quick.patch, game, { maxOps: MAX_OPS_MODEL, drawings, validate: validateGame });
          if (checked.ok) {
            const applied = await pit.apply(s.sprite, checked.patch, sentence, id);
            if (applied.ok) {
              path = 'quick';
              patch = checked.patch;
              summary = quick.summary;
            }
          }
        }
      } catch { /* the builder is tried next */ }
    }
    if (path === null && hasModel && meter.over() === null) {
      step(stepText({ kind: 'phase', name: 'builder-start' }));
      const done = await pit.build(s.sprite, { sentence, dotId: id, budget: meter.left(), notebookWords: words(world) }, (ev) => { if (ev.type === 'step') step(ev.text); });
      for (let i = 0; i < done.turns; i += 1) meter.turn(done.seconds / Math.max(1, done.turns), done.usd / Math.max(1, done.turns));
      path = 'builder';
      summary = done.summary;
    }
  } catch (err) {
    if (!(err instanceof PitError)) throw err;
    return await undo(childError({ code: 'pit-unreachable' }, game));
  }
  if (path === null) return undo(childError(failure ?? { code: 'no-model' }, game));

  // 6. The play-test decides whether it works. A failed rule or quick change gets the builder once.
  step(stepText({ kind: 'phase', name: 'playtest' }));
  let verdict = await playtest(world, s.sprite);
  if (!verdict.works && path !== 'builder' && hasModel && meter.over() === null) {
    step(stepText({ kind: 'phase', name: 'takeover' }));
    try {
      const done = await pit.build(s.sprite, { sentence, dotId: id, budget: meter.left(), notebookWords: words(world) }, (ev) => { if (ev.type === 'step') step(ev.text); });
      for (let i = 0; i < done.turns; i += 1) meter.turn(done.seconds / Math.max(1, done.turns), done.usd / Math.max(1, done.turns));
      path = 'builder';
      if (done.summary !== '') summary = done.summary;
    } catch { /* the verdict below says what is true */ }
    verdict = await playtest(world, s.sprite);
  }

  // 7. Save the result. With no save there is no dot: the machine goes back to how it was.
  const checkpointId = dotCheckpoint(id);
  if (!(await checkpointWithRetry(world, s.sprite, checkpointId, sentence.slice(0, 100), 3))) {
    try { await world.driver.restore(s.sprite, pre); } catch { /* reported as not saved either way */ }
    return stop(childError({ code: 'dot-not-saved' }, game));
  }
  step(stepText({ kind: 'phase', name: 'd-checkpoint' }));
  if (deletePreCheckpoint({ works: verdict.works })) await world.deleteCheckpoint(s.sprite, pre).catch(() => false);

  const after = await pitState(world, s.sprite);
  const before = lineDots(world, s);
  const parent = currentDot(world, s);
  if (summary === '') summary = patch ? summarise(patch, game) : line('default-summary');
  const used = meter.used();
  const dot = db.tx(() => {
    const made = db.insertDot({
      id, gameId: s.game.id, seq: Math.max(0, ...before.map((d) => d.seq)) + 1, kind: 'change', sentence, heardRaw, path, summary,
      works: verdict.works, verdict, holderSprite: s.sprite, checkpointId, scope: 'machine', parentDot: parent?.id ?? null, createdAt: world.now(),
      msTotal: Date.now() - t0, usd: used.usd, steps, color: dotColor(sentence, patch), whereRan: world.where,
    });
    db.setGame(s.game.id, { currentDot: id });
    db.kvSet(`at:${s.sprite}`, String(id));
    const sha = gameSha(after);
    if (sha) db.kvSet(`sha:${id}`, sha);
    if (s.visitor && s.counted) {
      const v = db.visitor(s.visitor.id);
      if (v) db.setVisitor(v.id, { changes: v.changes + 1, usd: v.usd + used.usd, lastSeenAt: world.now() });
    }
    return made;
  });
  sess.lastSentence = { text: sentence, as: 'change', dotId: id };

  // The child has started a new branch: a machine that held the old future is let go.
  await dropAhead(world, s);
  await reconcile(world, s, s.sprite);

  const view = viewDots([dot], id)[0];
  if (view) emit({ type: 'dot', dot: view });

  if (!verdict.works) {
    // 8. Broken. The dot says so; the standing order decides whether to go back.
    emit({ type: 'error', childText: childError(causeOfVerdict(verdict) ?? { code: 'bad-settings', brokenDot: true }, game) });
    if (s.scope === 'me') {
      const orders = db.orders();
      const order = activeOrder(orders, 'go-back-when-broken');
      const target = shouldGoBack(orders, verdict, lastWorkingBefore(lineDots(world, s), id));
      if (order && target !== null) {
        const receipt = await moveLocked(world, s, { toDot: target, how: 'order' });
        const words = actText('went-back', { said: order.said });
        db.insertAct({ at: world.now(), kind: 'went-back', text: words?.text ?? '', because: words?.because ?? '', becauseRef: `orders:${order.id}`, dotId: id, moveId: receipt.moveId, outcome: receipt.verdict.works ? 'works' : 'broken', gameId: s.game.id });
        sess.lastFiredOrder = 'go-back-when-broken';
        emit({ type: 'step', text: line('order-went-back') });
        emit({ type: 'moved', move: receipt });
      } else if (order) {
        emit({ type: 'step', text: line('order-no-older') });
      }
    }
    return { dot };
  }

  // 9. It works. The playable is packed now, while the machine is at this dot; filing goes on after the answer.
  const playable = await pit.pack(s.sprite).catch(() => null);
  world.background(fileDot(world, s, dot, playable));
  return { dot };
}

async function sortWithModel(world: World, text: string, ctx: SortCtx, candidates: Category[]): Promise<SortResult> {
  const model = world.connectors.model;
  if (!model.available()) return reviewFor(text, ctx, candidates);
  const prompt = sorterPrompt(text, ctx, candidates);
  try {
    const answer = await model.message({ model: world.env.SANDPIT_MODEL_QUICK || QUICK_MODEL, system: prompt.system, messages: [{ role: 'user', content: prompt.user }], max_tokens: prompt.maxTokens, timeoutMs: prompt.timeoutMs, retry: false });
    return afterModel(text, ctx, candidates, modelText(answer.content));
  } catch {
    return reviewFor(text, ctx, candidates);
  }
}

interface PendingOrder { key: OrderKey; off: boolean; said: string; at: string }

/** `POST /api/say`: one sentence in, a stream of events out. Never throws; the last event is `done`. */
export async function say(world: World, s: Scope, input: SayInput, emit: Emit): Promise<void> {
  const { db } = world;
  const text = input.text ?? '';
  try {
    // 1. The filter comes before everything, and a refused sentence is not kept or shown.
    const filtered = checkFilter(text);
    if (!filtered.ok) {
      emit({ type: 'heard', text: FILTER_HEARD_TEXT });
      emit({ type: 'refused', why: filtered.childText });
      if (s.scope === 'me') {
        const words = actText('said-no', { why: 'personal-detail' });
        db.insertAct({ at: world.now(), kind: 'said-no', text: words?.text ?? '', because: words?.because ?? '', gameId: s.game.id });
      }
      return;
    }
    emit({ type: 'heard', text });

    // One change at a time: a second sentence waits for the one at work.
    const release = await world.lock(s.scope, 'say', 90_000);
    if (!release) {
      emit({ type: 'error', childText: errorText({ code: 'busy' }, null).shown });
      return;
    }
    try {
      // 2. Sort. Rules lead; a model is asked when the rules are unsure; still unsure is a review.
      const sess = session(world, s.scope);
      const read = await readGame(world, s.sprite);
      const dots = lineDots(world, s);
      const current = currentDot(world, s);
      const pendingKey = `pending:${s.scope}`;
      const pending = db.kvJson<PendingOrder>(pendingKey);
      const pendingLive = pending !== null && Date.now() - Date.parse(pending.at) < 120_000;
      if (!read.game) {
        emit({ type: 'error', childText: errorText({ code: 'pit-unreachable' }, null).shown });
        return;
      }
      const ctx: SortCtx = {
        game: read.game, notebookWords: words(world), hasAhead: current !== null && dots.some((d) => d.seq > current.seq), pairOpen: false, pendingYesNo: pendingLive,
        ...(sess.lastSentence ? { lastSentence: sess.lastSentence } : {}), ...(sess.lastFiredOrder ? { lastFiredOrder: sess.lastFiredOrder } : {}),
      };
      let sorted = input.as ? sortAs(text, input.as, ctx) : sortSentence(text, ctx);
      if (sorted.kind === 'unsure') sorted = await sortWithModel(world, text, ctx, sorted.candidates);

      if (sorted.kind === 'empty') { emit({ type: 'error', childText: line('review-hint') }); return; }
      if (sorted.kind === 'too-long') { emit({ type: 'error', childText: sorted.childText }); return; }
      if (sorted.kind === 'review') { emit({ type: 'review', question: sorted.question, options: sorted.options }); return; }
      if (sorted.kind === 'answer') {
        db.kvDel(pendingKey);
        if (pending && sorted.yes) {
          const have = activeOrder(db.orders(), pending.key);
          if (pending.off && have) db.raw.prepare('UPDATE orders SET crossed_at = ? WHERE id = ?').run(world.now(), have.id);
          else if (!pending.off && !have) db.insertOrder(pending.key, pending.said, world.now());
          emit({ type: 'step', text: line(!pending.off && have ? 'order-already' : 'order-yes') });
        } else {
          emit({ type: 'step', text: line('order-no') });
        }
        return;
      }
      if (sorted.kind !== 'sorted') { emit({ type: 'error', childText: line('review-hint') }); return; }
      const slots = sorted.slots;
      emit({ type: 'sorted', as: slots.as, why: sorted.why });

      if (s.visitor) {
        const may = guestSentence(slots.as);
        if (!may.allowed) {
          emit({ type: 'refused', why: may.answer === 'guest-line' ? may.childText : line('not-a-game-thing') });
          return;
        }
      }

      switch (slots.as) {
        case 'change':
          await changeLocked(world, s, slots.text, input.heardRaw ?? null, emit);
          return;
        case 'say-again': {
          const again = slots.which.kind === 'phrase' ? slots.which.phrase : sess.lastSentence?.text;
          if (!again) { emit({ type: 'error', childText: line('review-hint') }); return; }
          await changeLocked(world, s, again, input.heardRaw ?? null, emit);
          return;
        }
        case 'go-back': {
          if (slots.target.kind === 'memory') {
            await memoryGoBack(world, s, slots.target.phrase, slots.keep, emit);
            return;
          }
          const to = targetDot(world, s, slots.target);
          if (to.dotId === null) { emit({ type: 'step', text: to.childText ?? line('move-no-dot') }); return; }
          const receipt = await moveLocked(world, s, { toDot: to.dotId, how: 'pull', keep: slots.keep }, (t) => emit({ type: 'step', text: t }));
          sess.lastSentence = { text, as: 'go-back' };
          emit({ type: 'step', text: line('moved-back') });
          emit({ type: 'moved', move: receipt });
          return;
        }
        case 'forward': {
          const to = targetDot(world, s, slots.target);
          if (to.dotId === null) { emit({ type: 'step', text: to.childText ?? line('at-newest') }); return; }
          const receipt = await moveLocked(world, s, { toDot: to.dotId, how: 'forward' }, (t) => emit({ type: 'step', text: t }));
          emit({ type: 'step', text: line('moved-forward') });
          emit({ type: 'moved', move: receipt });
          return;
        }
        case 'standing-order': {
          const order: PendingOrder = { key: slots.key, off: slots.off, said: text, at: world.now() };
          db.kvSet(pendingKey, JSON.stringify(order));
          emit({ type: 'order', key: slots.key, readBack: readBack(slots.key, slots.off) });
          return;
        }
        case 'later': {
          const made = db.raw.prepare("INSERT INTO parked (game_id, sentence, created_at, status) VALUES (?, ?, ?, 'waiting')").run(s.game.id, slots.payload, world.now());
          emit({ type: 'parked', id: Number(made.lastInsertRowid) });
          return;
        }
        case 'not-a-game-thing':
          emit({ type: 'refused', why: line('not-a-game-thing') });
          return;
        case 'both-ways':
          emit({ type: 'error', childText: line('both-busy') });
          return;
        default:
          // Asking a grown-up and drawings are not built yet.
          emit({ type: 'error', childText: line('review-hint') });
      }
    } finally {
      release();
    }
  } catch (err) {
    emit({ type: 'error', childText: err instanceof MoveError ? err.childText : errorText({ code: 'pit-unreachable' }, null).shown });
  } finally {
    emit({ type: 'done' });
  }
}
