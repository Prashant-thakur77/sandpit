// One sentence, start to finish: filter, sort, budget, save, change, play-test, save, dot.
// The order of work is the contracts spec section 8; every decision is made by packages/core.
import {
  FILTER_HEARD_TEXT, MAX_OPS_MODEL, acceptWord, actText, activeOrder, afterModel, budgetFor, causeOfSchemaErrors, causeOfVerdict, checkFilter, checkPatch,
  consentAllows, cost, createMeter, deletePreCheckpoint, dotCheckpoint, dotColor, errorText, filterOk, guestMay, guestSentence, isBig, isLooksChange,
  lastWorkingBefore, line, parseQuickAnswer, pathWhy, preCheckpoint, publishAsk, quickPrompt, readBack, reviewFor, rulePath, sameGame, shouldFire, shouldGoBack,
  siteAsk, sortAs, sortSentence, sorterPrompt, stepText, summarise, tellRateWait, viewDots,
} from '@sandpit/core';
import type {
  Category, ChangePath, DotKind, ErrorCause, Game, JsonPatch, Meter, OrderKey, OrderRow, PendingChange, PlaytestVerdict, RuleResult, SayEvent, SortCtx, SortResult,
} from '@sandpit/core';
import { validateGame } from '@sandpit/kit/schema';
import { bothWays, keepNeither, keepPair } from './both.js';
import type { DotFull } from './db.js';
import { useDrawing } from './folder.js';
import { MoveError, dropAhead, memoryGoBack, moveLocked, reconcile, targetDot } from './moves.js';
import { PitError } from './pit.js';
import type { PitState } from './pit.js';
import { currentDot, gameSha, lineDots, pitState, playtest, readGame, rememberDot } from './scope.js';
import type { Scope } from './scope.js';
import { speakable } from './spoken.js';
import type { World } from './world.js';

export type Emit = (ev: SayEvent) => void;
export interface SayInput { text: string; heardRaw?: string; as?: Category; choice?: number }

export const QUICK_MODEL = 'claude-haiku-5-5';
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export interface Session { lastSentence?: { text: string; as: Category; dotId?: number }; lastTarget?: string; lastFiredOrder?: string; readAloudAct?: boolean }
const sessions = new WeakMap<World, Map<string, Session>>();
export function session(world: World, scope: string): Session {
  let map = sessions.get(world);
  if (!map) sessions.set(world, (map = new Map()));
  let one = map.get(scope);
  if (!one) map.set(scope, (one = {}));
  return one;
}

export function modelText(content: unknown[]): string {
  return content.map((block) => (typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text' ? String((block as { text?: unknown }).text ?? '') : '')).join('');
}

/** The child's words that are not crossed out. Guests have none of them. */
export function activeWords(world: World, s?: Scope): string[] {
  if (s?.visitor) return [];
  return world.db.wordRows().filter((w) => w.crossedAt === null).map((w) => w.word);
}

function childError(cause: ErrorCause, game: Game | null): string {
  return errorText(cause, game).shown;
}

/** Files a working dot: memory, then the playable into the family folder. Each try is recorded. */
export async function fileDot(world: World, s: Scope, dot: DotFull, playable: Uint8Array | null): Promise<void> {
  const record: { memory: { tries: number; ok: boolean }; folder: { tries: number; ok: boolean; error?: string } } = { memory: { tries: 0, ok: false }, folder: { tries: 0, ok: false } };
  for (let i = 0; i < 3 && !record.memory.ok; i += 1) {
    record.memory.tries += 1;
    const t0 = Date.now();
    try {
      await world.connectors.memory.upsert(s.namespace, {
        id: `${s.namespace}-${dot.id}`, dotId: dot.id, sentence: dot.sentence, summary: dot.summary, caption: dot.caption,
        sprite: dot.holderSprite, checkpoint: dot.checkpointId, game: s.game.name, at: dot.createdAt,
      });
      world.db.setDot(dot.id, { indexed: true });
      record.memory.ok = true;
      world.events.emit({ kind: 'memory', dotId: dot.id, phase: 'after', ms: Date.now() - t0, text: 'Wrote the dot into memory, so it can be found by what was said.', data: { op: 'upsert' } });
    } catch {
      world.events.emit({ kind: 'memory', dotId: dot.id, phase: 'after', ms: Date.now() - t0, ok: false, text: 'The dot could not be written into memory. It will be tried again.', data: { op: 'upsert', tries: record.memory.tries } });
      await sleep(100 * (i + 1));
    }
  }
  if (playable === null) record.folder.error = 'not-packed';
  for (let i = 0; i < 3 && !record.folder.ok && playable !== null; i += 1) {
    record.folder.tries += 1;
    const t0 = Date.now();
    try {
      const filed = await world.connectors.folder.fileDot(s.game.name, dot.id, dot.sentence, playable);
      world.db.setDot(dot.id, { folderFileId: filed.fileId, folderVersion: filed.version });
      record.folder.ok = true;
      world.events.emit({ kind: 'folder', dotId: dot.id, phase: 'after', ms: Date.now() - t0, text: `Put the playable game in the family folder as version ${filed.version}.`, data: { op: 'upload', version: filed.version, bytes: playable.byteLength } });
    } catch (err) {
      world.events.emit({ kind: 'folder', dotId: dot.id, phase: 'after', ms: Date.now() - t0, ok: false, text: 'The upload to the family folder failed. It will be tried again.', data: { op: 'upload', tries: record.folder.tries } });
      record.folder.error = err instanceof Error ? err.name : 'failed';
      await sleep(100 * (i + 1));
    }
  }
  // A copy of this dot's game stays on the Line, so two dots can be played side by side.
  if (playable !== null) world.keepDotPlayable(dot.id, playable);
  // The Line keeps its own copy of the child's newest working game, for the watch page.
  if (playable !== null && s.scope === 'me') await world.keepPlayable(s.game.id, dot.id, playable).catch(() => undefined);
  // What is still missing is retried by the nightly tidy-up and shown as "not filed yet".
  world.db.kvSet(`filing:${dot.id}`, JSON.stringify(record));
}

/** Says so when the next save has to queue for more than two seconds, so the wait is never blank. */
export function tellWait(world: World, step: (text: string) => void): void {
  if (tellRateWait(world.limiter.waitMs())) step(stepText({ kind: 'phase', name: 'rate-wait' }));
}

export async function checkpointWithRetry(world: World, sprite: string, id: string, comment: string, tries: number): Promise<boolean> {
  for (let i = 0; i < tries; i += 1) {
    try {
      await world.checkpoint(sprite, id, comment);
      return true;
    } catch (err) {
      // The caller turns a false into child words; the reason is kept here for the grown-up.
      console.error(`checkpoint ${id} on ${sprite} failed (try ${i + 1} of ${tries}): ${err instanceof Error ? err.message.slice(0, 200) : 'unknown error'}`);
      if (i + 1 < tries) await sleep(world.driver.kind === 'local' ? 100 : 1000);
    }
  }
  return false;
}

/** The spend of one change: the meter, and whether every turn had a known price. */
export interface Spend { meter: Meter; measured: boolean }

export function newSpend(s: Scope): Spend {
  return { meter: createMeter(budgetFor(s.visitor ? 'guest' : 'me')), measured: true };
}

export interface QuickTry { patch: JsonPatch | null; game: Game | null; summary: string }

/** The one call of the quick path. The answer is read strictly and the patch is checked; nothing is applied here. */
export async function quickTry(world: World, sentence: string, game: Game, hasRules: boolean, drawings: string[], words: string[], lines: string[], spend: Spend): Promise<QuickTry> {
  const none: QuickTry = { patch: null, game: null, summary: '' };
  const model = world.connectors.model;
  const prompt = quickPrompt(sentence, game, hasRules, words, lines);
  const quickModel = world.env.SANDPIT_MODEL_QUICK || QUICK_MODEL;
  try {
    const started = Date.now();
    const answer = await model.message({ model: quickModel, system: prompt.system, messages: [{ role: 'user', content: prompt.user }], max_tokens: prompt.maxTokens, timeoutMs: prompt.timeoutMs, retry: false });
    const turnCost = cost(quickModel, answer.usage, world.prices);
    if (turnCost === null) spend.measured = false;
    spend.meter.turn((Date.now() - started) / 1000, turnCost);
    const quick = parseQuickAnswer(modelText(answer.content));
    if (quick.kind !== 'patch') return none;
    const checked = checkPatch(quick.patch, game, { maxOps: MAX_OPS_MODEL, drawings, validate: validateGame });
    return checked.ok ? { patch: checked.patch, game: checked.game, summary: quick.summary } : none;
  } catch {
    spend.meter.turn(0, null);
    spend.measured = false;
    return none;
  }
}

export interface BuildInput {
  sprite: string;
  sentence: string;
  dotId: number;
  game: Game;
  hasRules: boolean;
  drawings: string[];
  words: string[];
  /** The rule path's patch, when the sentence matched a rule. */
  rule: Pick<RuleResult, 'patch' | 'summary'> | null;
  /** A quick answer that was already asked for. */
  quick?: QuickTry;
  /** Lines added to the quick prompt (a different way). */
  quickLines?: string[];
  /** A quick answer that gives this very game is not a different way. */
  notSameAs?: Game;
  /** What the builder is told, when it is not the sentence alone. */
  builderSentence?: string;
  step: (text: string) => void;
  /** A builder step could not reach a host the policy does not allow. */
  onBlocked?: (host: string) => void;
  spend: Spend;
}

export type BuildResult =
  | { ok: true; path: ChangePath; patch: JsonPatch | null; summary: string; verdict: PlaytestVerdict }
  | { ok: false; cause: ErrorCause; same?: boolean };

/**
 * Steps 5 and 6 on one machine: rule, then quick, then builder; the play-test; and the builder once
 * more after a failed rule or quick change when the budget allows. Throws PitError when the pit is gone.
 */
export async function buildOn(world: World, input: BuildInput): Promise<BuildResult> {
  const { pit } = world;
  const { sprite, sentence, dotId, game, step, spend } = input;
  const hasModel = world.connectors.model.available();
  let path: ChangePath | null = null;
  let patch: JsonPatch | null = null;
  let summary = '';
  let failure: ErrorCause | null = null;
  const tPath = Date.now();
  const told = (took: ChangePath | null, tookOver = false): void => {
    world.events.emit({
      kind: 'path', sprite, dotId, phase: 'change', ms: Date.now() - tPath, ok: took !== null,
      text: took === null ? 'No path could make this change.' : `Path: ${took}. ${pathWhy(took, { ruleMatched: input.rule !== null, hasModel, tookOver })}`,
      data: { path: took, why: took === null ? '' : pathWhy(took, { ruleMatched: input.rule !== null, hasModel, tookOver }), takeover: tookOver },
    });
  };

  const builder = async (): Promise<void> => {
    const done = await pit.build(sprite, { sentence: (input.builderSentence ?? sentence).slice(0, 200), dotId, budget: spend.meter.left(), notebookWords: input.words }, (ev) => {
      if (ev.type === 'step') { step(ev.text); world.events.emit({ kind: 'builder-turn', sprite, dotId, phase: 'change', text: ev.text }); }
      else if (ev.type === 'tool') world.events.emit({ kind: 'builder-turn', sprite, dotId, phase: 'change', ms: ev.ms, text: `The builder used its ${ev.name} tool.`, data: { tool: ev.name } });
      else if (ev.type === 'blocked' && typeof ev.host === 'string') input.onBlocked?.(ev.host);
    });
    world.events.emit({
      kind: 'builder-turn', sprite, dotId, phase: 'change', ms: done.seconds * 1000, ok: done.ok,
      text: done.ok ? `The builder finished in ${done.turns} turns.` : `The builder stopped after ${done.turns} turns${done.reason ? `: ${done.reason}` : ''}.`,
      data: { turns: done.turns, usd: done.measured === false ? null : done.usd, reason: done.reason ?? null },
    });
    for (let i = 0; i < done.turns; i += 1) spend.meter.turn(done.seconds / Math.max(1, done.turns), done.usd / Math.max(1, done.turns));
    if (done.measured === false) spend.measured = false;
    if (!done.ok) {
      // A builder that stopped early counts as a change only when it left the project different.
      const after = await pitState(world, sprite);
      const changed = JSON.stringify(after?.files ?? null) !== JSON.stringify(startFiles);
      if (!changed) {
        const reason = done.reason ?? '';
        failure = { code: reason === 'budget-turns' || reason === 'budget-seconds' || reason === 'budget-usd' || reason === 'no-model' ? reason : 'no-model' } as ErrorCause;
        return;
      }
    }
    path = 'builder';
    if (done.summary !== '') summary = done.summary;
  };
  const startFiles = (await pitState(world, sprite))?.files ?? null;

  if (input.rule) {
    step(stepText({ kind: 'phase', name: 'rule-matched' }));
    const applied = await pit.apply(sprite, input.rule.patch, sentence, dotId);
    if (applied.ok) {
      path = 'rule';
      patch = input.rule.patch;
      summary = input.rule.summary;
    } else {
      failure = applied.code === 'schema' || applied.code === 'bad-settings' ? causeOfSchemaErrors(applied.errors ?? []) : { code: (applied.code as ErrorCause['code'] | undefined) ?? 'not-built' };
      if (applied.code === 'no-game' || applied.code === 'kit-missing' || applied.code === 'tool-broken' || applied.code === 'not-built') {
        return { ok: false, cause: causeOfVerdict(await playtest(world, sprite)) ?? { code: 'not-built' } };
      }
    }
  }
  if (path === null && hasModel) {
    step(stepText({ kind: 'phase', name: 'quick-chosen' }));
    const lines = input.quickLines ?? [];
    let quick = input.quick ?? await quickTry(world, sentence, game, input.hasRules, input.drawings, input.words, lines, spend);
    if (quick.patch && input.notSameAs && sameGame(quick.game, input.notSameAs)) {
      quick = await quickTry(world, sentence, game, input.hasRules, input.drawings, input.words, [...lines, 'Your last answer was the same as the other one.'], spend);
      if (quick.patch && sameGame(quick.game, input.notSameAs)) return { ok: false, cause: { code: 'no-model' }, same: true };
    }
    if (quick.patch) {
      const applied = await pit.apply(sprite, quick.patch, sentence, dotId);
      if (applied.ok) {
        path = 'quick';
        patch = quick.patch;
        summary = quick.summary;
      }
    }
  }
  if (path === null && hasModel && spend.meter.over() === null) {
    step(stepText({ kind: 'phase', name: 'builder-start' }));
    await builder();
  }
  if (path === null) { told(null); return { ok: false, cause: failure ?? { code: hasModel ? 'budget-turns' : 'no-model' } }; }
  told(path);

  // 6. The play-test decides whether it works. A failed rule or quick change gets the builder once.
  step(stepText({ kind: 'phase', name: 'playtest' }));
  let verdict = await playtest(world, sprite);
  if (!verdict.works && (path as ChangePath) !== 'builder' && hasModel && spend.meter.over() === null) {
    step(stepText({ kind: 'phase', name: 'takeover' }));
    const tOver = Date.now();
    try {
      await builder();
    } catch { /* the verdict below says what is true */ }
    world.events.emit({ kind: 'path', sprite, dotId, phase: 'change', ms: Date.now() - tOver, text: `The play-test failed, so the builder had one more go. ${pathWhy(path as ChangePath, { ruleMatched: input.rule !== null, hasModel, tookOver: true })}`, data: { path, why: pathWhy(path as ChangePath, { ruleMatched: input.rule !== null, hasModel, tookOver: true }), takeover: true } });
    verdict = await playtest(world, sprite);
  }
  return { ok: true, path: path as ChangePath, patch, summary, verdict };
}

export interface DotSpec {
  id: number; kind: DotKind; sentence: string; heardRaw: string | null; path: ChangePath | null; patch: JsonPatch | null; summary: string;
  verdict: PlaytestVerdict; steps: string[]; t0: number; spend: Spend | null; sprite: string; parent: number | null;
  /** False for the second way of a pair, which lives on its own machine until it is kept. */
  current: boolean;
}

/** Step 7: saves the machine as `d<id>` and writes the dot. Null when the save could not be taken. */
export async function saveDot(world: World, s: Scope, spec: DotSpec): Promise<DotFull | null> {
  const { db } = world;
  const checkpointId = dotCheckpoint(spec.id);
  const tSave = Date.now();
  const saved = await checkpointWithRetry(world, spec.sprite, checkpointId, spec.sentence.slice(0, 100), 3);
  world.events.emit({ kind: 'save-after', sprite: spec.sprite, dotId: spec.id, phase: 'save-after', ms: Date.now() - tSave, ok: saved, text: saved ? `Saved the whole machine as ${checkpointId}, after the change.` : 'The save after the change could not be taken, so there is no dot.', data: { save: checkpointId } });
  if (!saved) return null;
  const after = await pitState(world, spec.sprite);
  const before = lineDots(world, s);
  const used = spec.spend?.meter.used() ?? { turns: 0, seconds: 0, usd: 0 };
  const measured = spec.spend?.measured ?? true;
  const dot = db.tx(() => {
    rememberDot(world, spec.id, after);
    const made = db.insertDot({
      id: spec.id, gameId: s.game.id, seq: Math.max(0, ...before.map((d) => d.seq)) + 1, kind: spec.kind, sentence: spec.sentence, heardRaw: spec.heardRaw, path: spec.path,
      summary: spec.summary, works: spec.verdict.works, verdict: spec.verdict, holderSprite: spec.sprite, checkpointId, scope: 'machine', parentDot: spec.parent,
      createdAt: world.now(), msTotal: Date.now() - spec.t0, usd: measured ? used.usd : 0, steps: spec.steps, color: dotColor(spec.sentence, spec.patch), whereRan: world.where,
    });
    if (spec.current) {
      db.setGame(s.game.id, { currentDot: spec.id });
      db.kvSet(`at:${spec.sprite}`, String(spec.id));
    }
    const sha = gameSha(after);
    if (sha) db.kvSet(`sha:${spec.id}`, sha);
    // The cost is a number when every turn had a known price, and null when it was not measured.
    db.kvSet(`cost:${spec.id}`, JSON.stringify({ usd: measured ? used.usd : null, turns: used.turns, seconds: Math.round(used.seconds * 10) / 10 }));
    if (s.visitor && s.counted) {
      const v = db.visitor(s.visitor.id);
      if (v) db.setVisitor(v.id, { changes: v.changes + 1, usd: v.usd + used.usd, lastSeenAt: world.now() });
    }
    return made;
  });
  world.events.emit({
    kind: 'dot', sprite: spec.sprite, dotId: dot.id, phase: 'after', ms: dot.msTotal, ok: dot.works,
    text: `Dot ${dot.seq}${dot.works ? '' : ' (broken)'}: ${dot.sentence}`,
    data: { seq: dot.seq, path: dot.path, usd: measured ? used.usd : null, turns: used.turns, works: dot.works },
  });
  return dot;
}

/**
 * Raises a `site` request for a host a builder step was blocked from (grown-ups.md 2.5), once a host.
 * The child is told; the change carries on without the site or fails as it would.
 */
export function askSite(world: World, s: Scope, host: string, dotId: number, step: (text: string) => void, emit: Emit): number | null {
  if (siteAsk(host, world.db.approvals()) !== 'ask') return null;
  const approvalId = world.db.insertApproval({ kind: 'site', payload: { host: host.toLowerCase(), dotId, why: 'the builder tried to reach it' }, at: world.now(), gameId: s.game.id });
  emit({ type: 'asked', approvalId });
  step(line('site-asked'));
  return approvalId;
}

export interface ChangePlan { state: PitState; game: Game; rule: RuleResult | null; quick?: QuickTry; spend: Spend; drawings: string[] }
export interface ChangeOpts {
  kind?: DotKind; keepPre?: boolean; plan?: ChangePlan;
  /** False when setup builds a sample line: no save is taken before the change, and a failed one goes back to the dot before it. */
  pre?: boolean;
  /** Awaited before each save. Setup waits here until the limiter has room to spare. */
  beforeSave?: () => Promise<void>;
}
export interface ChangeResult { dot: DotFull | null; error?: string; plan?: ChangePlan; patch?: JsonPatch | null }

/**
 * Reads the machine and works out what the rule path would do, with no call that changes anything.
 * With `ask` a quick answer is fetched too, so code can tell a big change or a looks change before it starts.
 */
export async function planChange(world: World, s: Scope, sentence: string, ask = false): Promise<ChangePlan | { error: string }> {
  const sess = session(world, s.scope);
  const read = await readGame(world, s.sprite);
  if (!read.state) return { error: childError({ code: 'pit-unreachable' }, read.game) };
  if (!read.valid || !read.game) {
    const verdict = await playtest(world, s.sprite);
    return { error: childError(causeOfVerdict(verdict) ?? { code: 'bad-settings' }, read.game) };
  }
  const drawings = read.state.files.map((f) => f.path).filter((p) => p.startsWith('drawings/'));
  // The rule path is plain code, so what it will do is known before anything is saved.
  const rule = rulePath(sentence, read.game, sess.lastTarget !== undefined ? { lastTarget: sess.lastTarget } : {});
  const plan: ChangePlan = { state: read.state, game: read.game, rule, spend: newSpend(s), drawings };
  if (ask && !rule && world.connectors.model.available()) plan.quick = await quickTry(world, sentence, read.game, read.state.hasRules, drawings, activeWords(world, s), [], plan.spend);
  return plan;
}

function pendingKey(sprite: string): string {
  return `changing:${sprite}`;
}

/**
 * Makes one change. The caller holds the scope's lock.
 * Steps 3 to 9 of the order of work; the sentence has already passed the filter and the sorter.
 */
export async function changeLocked(world: World, s: Scope, sentence: string, heardRaw: string | null, emit: Emit, opts: ChangeOpts = {}): Promise<ChangeResult> {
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
  const tBudget = Date.now();
  if (s.visitor && s.counted) {
    const visitor = db.visitor(s.visitor.id) ?? s.visitor;
    const may = guestMay('change', visitor, world.now());
    if (!may.ok) {
      world.events.emit({ kind: 'budget', phase: 'budget', ms: Date.now() - tBudget, ok: false, text: 'The visit has used up what it may do, so the change did not start.' });
      return stop(may.childText);
    }
  }
  const allowed = budgetFor(s.visitor ? 'guest' : 'me');
  world.events.emit({ kind: 'budget', phase: 'budget', ms: Date.now() - tBudget, text: `This change may use up to ${allowed.turns} model turns, ${allowed.seconds} seconds and ${allowed.usd} US dollars.`, data: { turns: allowed.turns, seconds: allowed.seconds, usd: allowed.usd } });
  const planned = opts.plan ?? await planChange(world, s, sentence);
  if ('error' in planned) return stop(planned.error);
  const { game, rule, spend } = planned;
  const hasModel = world.connectors.model.available();
  // A sentence with more than one meaning: nothing is changed, and the meanings are shown as buttons to pick from.
  if (rule?.review && rule.review.options.length > 0) {
    world.events.emit({ kind: 'path', phase: 'change', ok: true, text: 'The sentence could mean more than one thing, so a choice was shown. Nothing was changed.', data: { review: true, options: rule.review.options.length } });
    emit({ type: 'review', question: rule.review.question, options: rule.review.options.map((o) => ({ label: o.label, say: { text: o.say, as: 'change' } })) });
    return { dot: null, error: rule.review.question };
  }
  if (rule?.note !== undefined) return stop(rule.childText ?? childError({ code: rule.note }, game));
  if (!rule && !hasModel) return stop(childError({ code: 'no-model' }, game));

  // 4. Save before the change.
  const id = db.nextDotId();
  world.events.setDot(id);
  const pre = preCheckpoint(id);
  const takePre = opts.pre !== false;
  if (takePre) {
    await opts.beforeSave?.();
    step(stepText({ kind: 'phase', name: 'pre-checkpoint' }));
    tellWait(world, step);
    const tPre = Date.now();
    const savedPre = await checkpointWithRetry(world, s.sprite, pre, `before: ${sentence.slice(0, 100)}`, 1);
    world.events.emit({ kind: 'save-before', phase: 'save-before', ms: Date.now() - tPre, ok: savedPre, text: savedPre ? `Saved the whole machine as ${pre}, before the change.` : 'The save before the change could not be taken, so the change did not start.', data: { save: pre } });
    if (!savedPre) return stop(childError({ code: 'checkpoint-failed' }, game));
  }
  // A change that is cut short is found by this note when the Line starts again.
  db.kvSet(pendingKey(s.sprite), JSON.stringify({ scope: s.scope, sprite: s.sprite, gameId: s.game.id, dotId: id, sentence, at: world.now() } satisfies PendingChange));
  const undo = async (childText: string): Promise<ChangeResult> => {
    // Nothing was changed, so the save taken for it is not needed.
    if (takePre) await world.deleteCheckpoint(s.sprite, pre);
    db.kvDel(pendingKey(s.sprite));
    return stop(childText);
  };

  // 5 and 6. The path, then the play-test.
  let built;
  try {
    built = await buildOn(world, {
      sprite: s.sprite, sentence, dotId: id, game, hasRules: planned.state.hasRules, drawings: planned.drawings, words: activeWords(world, s), rule,
      ...(planned.quick ? { quick: planned.quick } : {}), step, spend,
      // A site the builder could not reach is put to the grown-up. Guests and setup never raise a request.
      ...(s.scope === 'me' ? { onBlocked: (host: string) => { askSite(world, s, host, id, step, emit); } } : {}),
    });
  } catch (err) {
    if (!(err instanceof PitError)) { db.kvDel(pendingKey(s.sprite)); throw err; }
    return undo(childError({ code: 'pit-unreachable' }, game));
  }
  if (!built.ok) return undo(childError(built.cause, game));
  const { verdict, patch, path } = built;
  if (path === 'rule' && rule?.target !== undefined) sess.lastTarget = rule.target;

  // 7. Save the result. With no save there is no dot: the machine goes back to how it was.
  const parent = currentDot(world, s);
  const summary = built.summary !== '' ? built.summary : patch ? summarise(patch, game) : line('default-summary');
  await opts.beforeSave?.();
  tellWait(world, step);
  const dot = await saveDot(world, s, { id, kind: opts.kind ?? 'change', sentence, heardRaw, path, patch, summary, verdict, steps, t0, spend, sprite: s.sprite, parent: parent?.id ?? null, current: true });
  if (!dot) {
    const back = takePre ? pre : parent?.holderSprite === s.sprite ? parent.checkpointId : null;
    try { if (back !== null) await world.driver.restore(s.sprite, back); } catch { /* reported as not saved either way */ }
    db.kvDel(pendingKey(s.sprite));
    return stop(childError({ code: 'dot-not-saved' }, game));
  }
  db.kvDel(pendingKey(s.sprite));
  step(stepText({ kind: 'phase', name: 'd-checkpoint' }));
  db.setDot(id, { steps });
  if (takePre && opts.keepPre !== true && deletePreCheckpoint({ works: verdict.works })) await world.deleteCheckpoint(s.sprite, pre);
  db.kvSet(`how:${id}`, JSON.stringify({ before: game, lastTarget: rule?.lastTarget ?? null, patch, path }));
  sess.lastSentence = { text: sentence, as: 'change', dotId: id };

  // A name the child gave is a word to listen for.
  if (s.scope === 'me' && patch) {
    for (const op of patch) {
      if (!op.path.endsWith('/name') || typeof op.value !== 'string') continue;
      const ok = acceptWord(op.value, db.wordRows().map((w) => w.word), filterOk);
      if (ok.ok && ok.isNew) db.insertWord(ok.word, 'named', world.now());
    }
  }

  // The child has started a new branch: a machine that held the old future is let go.
  await dropAhead(world, s);
  await reconcile(world, s, s.sprite);

  const view = viewDots([dot], id)[0];
  if (view) emit({ type: 'dot', dot: view });
  const result: ChangeResult = { dot, plan: planned, patch };

  if (!verdict.works) {
    // 8. Broken. The dot says so; the standing order decides whether to go back.
    emit({ type: 'error', childText: childError(causeOfVerdict(verdict) ?? { code: 'bad-settings', brokenDot: true }, game) });
    if (s.scope === 'me' && opts.kind === undefined) {
      const orders = db.orders();
      const order = activeOrder(orders, 'go-back-when-broken');
      const target = shouldGoBack(orders, verdict, lastWorkingBefore(lineDots(world, s), id));
      if (order && target !== null) {
        const receipt = await moveLocked(world, s, { toDot: target, how: 'order' });
        const words = actText('went-back', { said: order.said });
        db.insertAct({ at: world.now(), kind: 'went-back', text: words?.text ?? '', because: words?.because ?? '', becauseRef: `orders:${order.id}`, dotId: id, moveId: receipt.moveId, outcome: receipt.verdict.works ? 'kept' : 'broken', gameId: s.game.id });
        sess.lastFiredOrder = 'go-back-when-broken';
        emit({ type: 'step', text: line('order-went-back') });
        emit({ type: 'moved', move: receipt });
      } else if (order) {
        emit({ type: 'step', text: line('order-no-older') });
      }
    }
    return result;
  }

  // The order to read aloud: the summary may be spoken, and one act a session says so.
  if (s.scope === 'me') {
    const orders = db.orders();
    const aloud = activeOrder(orders, 'read-aloud');
    if (aloud && shouldFire('read-aloud', { kind: 'dot-made', works: true }, orders)) {
      speakable(world, s.scope, dot.summary);
      if (!sess.readAloudAct) {
        const words = actText('read-aloud', { said: aloud.said });
        db.insertAct({ at: world.now(), kind: 'read-aloud', text: words?.text ?? '', because: words?.because ?? '', becauseRef: `orders:${aloud.id}`, gameId: s.game.id });
        sess.readAloudAct = true;
      }
    }
  }

  // 9. It works. The playable is packed now, while the machine is at this dot; filing goes on after the answer.
  if (opts.kind === undefined || opts.kind === 'change' || opts.kind === 'drawing') {
    const playable = await pit.pack(s.sprite).catch(() => null);
    world.background(fileDot(world, s, dot, playable));
  }
  return result;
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

type Pending =
  | { kind: 'order'; key: OrderKey; off: boolean; said: string; at: string }
  | { kind: 'big'; sentence: string; order: number; said: string; at: string }
  | { kind: 'drawing'; target: string | null; said: string; at: string };

function yesNo(text: string, as: Category): unknown[] {
  return [{ label: line('answer-yes'), say: { text, as }, choice: 0 }, { label: line('answer-no'), say: { text, as }, choice: 1 }];
}

/** A change, with the two orders that act before it starts: ask before a big one, and two ways for looks. */
async function changeWithOrders(world: World, s: Scope, sentence: string, heardRaw: string | null, emit: Emit, confirmed: boolean): Promise<void> {
  const { db } = world;
  if (s.scope !== 'me') { await changeLocked(world, s, sentence, heardRaw, emit); return; }
  const orders = db.orders();
  const ask = activeOrder(orders, 'ask-before-big-changes');
  const two = activeOrder(orders, 'both-ways-for-looks');
  if (!ask && !two) { await changeLocked(world, s, sentence, heardRaw, emit); return; }
  const plan = await planChange(world, s, sentence, true);
  if ('error' in plan) { emit({ type: 'error', childText: plan.error }); return; }
  if (plan.rule?.note !== undefined) { await changeLocked(world, s, sentence, heardRaw, emit, { plan }); return; }
  const patch = plan.rule?.patch ?? plan.quick?.patch ?? null;
  const path: ChangePath = plan.rule ? 'rule' : patch ? 'quick' : 'builder';
  const hasModel = world.connectors.model.available();
  // Asking comes before making two ways.
  if (ask && !confirmed && (plan.rule !== null || hasModel) && shouldFire('ask-before-big-changes', { kind: 'before-change', looks: false, big: isBig(path, patch) }, orders)) {
    db.kvSet(`pending:${s.scope}`, JSON.stringify({ kind: 'big', sentence, order: ask.id, said: ask.said, at: world.now() } satisfies Pending));
    session(world, s.scope).lastFiredOrder = 'ask-before-big-changes';
    emit({ type: 'review', question: line('big-change'), options: yesNo(sentence, 'change') });
    return;
  }
  const looks = plan.rule ? isLooksChange({ looks: plan.rule.looks }, plan.rule.patch) : isLooksChange(null, patch);
  if (two && shouldFire('both-ways-for-looks', { kind: 'before-change', looks, big: false }, orders)) {
    session(world, s.scope).lastFiredOrder = 'both-ways-for-looks';
    await bothWays(world, s, sentence, heardRaw, emit, { order: two, plan });
    return;
  }
  await changeLocked(world, s, sentence, heardRaw, emit, { plan });
}

function setOrder(world: World, pending: Extract<Pending, { kind: 'order' }>): 'order-yes' | 'order-already' {
  const { db } = world;
  const have = activeOrder(db.orders(), pending.key);
  if (pending.off && have) db.raw.prepare('UPDATE orders SET crossed_at = ? WHERE id = ?').run(world.now(), have.id);
  else if (!pending.off && !have) db.insertOrder(pending.key, pending.said, world.now());
  return !pending.off && have ? 'order-already' : 'order-yes';
}

/** `POST /api/say`: one sentence in, a stream of events out. Never throws; the last event is `done`. */
export function say(world: World, s: Scope, input: SayInput, send: Emit): Promise<void> {
  // Every step of this sentence is written to the feed as one run.
  return world.events.within({ scope: s.scope, sprite: s.sprite }, () => sayRun(world, s, input, send));
}

async function sayRun(world: World, s: Scope, input: SayInput, send: Emit): Promise<void> {
  const { db } = world;
  const text = input.text ?? '';
  // Lines that may be read aloud are noted as they go out.
  const emit: Emit = (ev) => {
    if (ev.type === 'error') speakable(world, s.scope, ev.childText);
    else if (ev.type === 'refused') speakable(world, s.scope, ev.why);
    else if (ev.type === 'order') speakable(world, s.scope, ev.readBack);
    else if (ev.type === 'review' && s.scope === 'me' && activeOrder(db.orders(), 'read-aloud')) speakable(world, s.scope, ev.question);
    send(ev);
  };
  const act = (textLine: string): void => {
    speakable(world, s.scope, textLine);
    emit({ type: 'step', text: textLine });
  };
  try {
    // A parent who took consent back has switched Sandpit off for the child.
    if (s.scope === 'me' && !consentAllows(db.approvals())) {
      emit({ type: 'refused', why: line('consent-off') });
      return;
    }
    // 1. The filter comes before everything, and a refused sentence is not kept or shown.
    const tFilter = Date.now();
    const filtered = checkFilter(text);
    world.events.emit({ kind: 'sentence', phase: 'filter', text: filtered.ok ? text : FILTER_HEARD_TEXT, data: { typed: input.heardRaw === undefined } });
    world.events.emit({ kind: 'filter', phase: 'filter', ms: Date.now() - tFilter, ok: filtered.ok, text: filtered.ok ? 'No personal detail was found in it.' : 'A personal detail was found. The sentence was not kept.' });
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
      const tSort = Date.now();
      const sess = session(world, s.scope);
      const read = await readGame(world, s.sprite);
      const dots = lineDots(world, s);
      const current = currentDot(world, s);
      const key = `pending:${s.scope}`;
      const pending = db.kvJson<Pending>(key);
      const pendingLive = pending !== null && Date.parse(world.now()) - Date.parse(pending.at) < 120_000;
      if (pending && !pendingLive) db.kvDel(key);
      if (!read.game) {
        emit({ type: 'error', childText: errorText({ code: 'pit-unreachable' }, null).shown });
        return;
      }
      const pair = db.openPair(s.game.id);
      const ctx: SortCtx = {
        game: read.game, notebookWords: activeWords(world, s), hasAhead: current !== null && dots.some((d) => d.seq > current.seq && d.kind !== 'both-b'), pairOpen: pair?.status === 'ready', pendingYesNo: pendingLive,
        ...(sess.lastSentence ? { lastSentence: sess.lastSentence } : {}), ...(sess.lastFiredOrder ? { lastFiredOrder: sess.lastFiredOrder } : {}),
      };
      // A tap on Yes or No answers what was asked, whatever words the page sends with it.
      let sorted: SortResult = pendingLive && typeof input.choice === 'number'
        ? { kind: 'answer', yes: input.choice === 0 }
        : input.as ? sortAs(text, input.as, ctx) : sortSentence(text, ctx);
      const askedModel = sorted.kind === 'unsure';
      if (sorted.kind === 'unsure') sorted = await sortWithModel(world, text, ctx, sorted.candidates);
      world.events.emit({
        kind: 'sort', phase: 'sort', ms: Date.now() - tSort, ok: sorted.kind !== 'empty' && sorted.kind !== 'too-long',
        text: sorted.kind === 'sorted' ? `Sorted as "${sorted.slots.as}" (${sorted.why}).` : sorted.kind === 'review' ? 'Code was not sure what was meant, so it asked.' : sorted.kind === 'answer' ? `Read as the answer ${sorted.yes ? 'yes' : 'no'} to what was asked.` : sorted.kind === 'pick' ? 'Read as a pick between the two ways.' : 'The sentence could not be sorted.',
        data: { as: sorted.kind === 'sorted' ? sorted.slots.as : sorted.kind, by: askedModel ? 'rules, then a model' : 'rules' },
      });

      if (sorted.kind === 'empty') { emit({ type: 'error', childText: line('review-hint') }); return; }
      if (sorted.kind === 'too-long') { emit({ type: 'error', childText: sorted.childText }); return; }
      if (sorted.kind === 'review') { emit({ type: 'review', question: sorted.question, options: sorted.options }); return; }
      if (sorted.kind === 'pick') {
        if (sorted.keep === 'neither') {
          const receipt = await keepNeither(world, s);
          act(line('kept-neither'));
          if (receipt) emit({ type: 'moved', move: receipt });
          return;
        }
        const kept = await keepPair(world, s, sorted.keep);
        if (!kept.ok) { emit({ type: 'error', childText: kept.childText }); return; }
        act(line(sorted.keep === 'a' ? 'kept-way-1' : 'kept-way-2'));
        const view = viewDots([kept.dot], kept.dot.id)[0];
        if (view) emit({ type: 'dot', dot: view });
        return;
      }
      if (sorted.kind === 'answer') {
        db.kvDel(key);
        if (!pending) { emit({ type: 'error', childText: line('review-hint') }); return; }
        if (pending.kind === 'order') {
          emit({ type: 'step', text: line(sorted.yes ? setOrder(world, pending) : 'order-no') });
          return;
        }
        if (pending.kind === 'big') {
          const words = actText('asked-first', { said: pending.said });
          const actId = db.insertAct({ at: world.now(), kind: 'asked-first', text: words?.text ?? '', because: words?.because ?? '', becauseRef: `orders:${pending.order}`, outcome: sorted.yes ? 'yes' : 'no', gameId: s.game.id });
          if (!sorted.yes) { emit({ type: 'step', text: line('big-change-no') }); return; }
          emit({ type: 'sorted', as: 'change', why: 'asked-first' });
          await changeWithOrders(world, s, pending.sentence, input.heardRaw ?? null, (ev) => {
            if (ev.type === 'dot') db.raw.prepare('UPDATE acts SET dot_id = ? WHERE id = ?').run(ev.dot.id, actId);
            emit(ev);
          }, true);
          return;
        }
        if (!sorted.yes) { emit({ type: 'step', text: line('order-no') }); return; }
        await useDrawing(world, s, pending.target ?? undefined, pending.said, input.heardRaw ?? null, emit, true);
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
          await changeWithOrders(world, s, slots.text, input.heardRaw ?? null, emit, false);
          return;
        case 'say-again': {
          const again = slots.which.kind === 'phrase' ? slots.which.phrase : sess.lastSentence?.text;
          if (!again) { emit({ type: 'error', childText: line('review-hint') }); return; }
          await changeLocked(world, s, again, input.heardRaw ?? null, emit);
          return;
        }
        case 'go-back': {
          // Going back while two ways wait is keeping neither.
          if (pair) await keepNeither(world, s, false);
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
          // Nothing is stored before the yes.
          db.kvSet(key, JSON.stringify({ kind: 'order', key: slots.key, off: slots.off, said: text, at: world.now() } satisfies Pending));
          emit({ type: 'order', key: slots.key, readBack: readBack(slots.key, slots.off) });
          return;
        }
        case 'later': {
          const made = db.raw.prepare("INSERT INTO parked (game_id, sentence, created_at, status) VALUES (?, ?, ?, 'waiting')").run(s.game.id, slots.payload, world.now());
          emit({ type: 'parked', id: Number(made.lastInsertRowid) });
          emit({ type: 'step', text: line('parked-saved') });
          return;
        }
        case 'not-a-game-thing':
          emit({ type: 'refused', why: line('not-a-game-thing') });
          return;
        case 'both-ways': {
          // "A different way" right after a change makes the second way of that change.
          const last = sess.lastSentence?.dotId !== undefined ? db.dot(sess.lastSentence.dotId) : null;
          const existing = last && last.id === current?.id && last.works && last.kind === 'change' && last.sentence === slots.payload ? last : null;
          await bothWays(world, s, slots.payload, input.heardRaw ?? null, emit, existing ? { existing } : {});
          return;
        }
        case 'ask-grown-up': {
          const alias = s.game.alias;
          const asked = publishAsk(alias, db.approvals());
          if (asked === 'already-asked') { act(line('already-asked')); return; }
          if (asked === 'already-yes') { act(line('grown-up-already-yes')); return; }
          const approvalId = db.insertApproval({ kind: 'publish', payload: { alias, gameId: s.game.id, gameName: s.game.name, askedAtDot: current?.id ?? null }, at: world.now(), gameId: s.game.id });
          const words = actText('asked-grown-up', { sentence: text });
          db.insertAct({ at: world.now(), kind: 'asked-grown-up', text: words?.text ?? '', because: words?.because ?? '', becauseRef: `approvals:${approvalId}`, dotId: current?.id ?? null, gameId: s.game.id });
          emit({ type: 'asked', approvalId });
          act(line('asking-grown-up'));
          return;
        }
        case 'drawing': {
          const again = await useDrawing(world, s, slots.target, text, input.heardRaw ?? null, emit, false);
          if (again === 'ask') {
            db.kvSet(key, JSON.stringify({ kind: 'drawing', target: slots.target ?? null, said: text, at: world.now() } satisfies Pending));
            emit({ type: 'review', question: line('drawing-used'), options: yesNo(text, 'drawing') });
          }
          return;
        }
        default:
          emit({ type: 'error', childText: line('review-hint') });
      }
    } finally {
      release();
    }
  } catch (err) {
    emit({ type: 'error', childText: err instanceof MoveError ? err.childText : errorText({ code: 'pit-unreachable' }, null).shown });
  } finally {
    send({ type: 'done' });
  }
}

export type { OrderRow };
