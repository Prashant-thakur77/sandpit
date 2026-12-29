// The sentence sorter: which of ten things a sentence is. Rules decide; a model helps only when
// the rules are unsure, and its answer can never by itself cause a restore, a forward move,
// a standing order or a request to the grown-up. When unsure the result is a review, never a guess.
// Source: the sorter spec. Patterns are data in data/sorter-rules.json and data/orders.json.
import { line, reviewLabel } from './childwords.js';
import { RANGES, SORTER_EXAMPLES, SORTER_RULES } from './data.js';
import { COLOR_NAMES, SHAPES } from './game.js';
import { matchOrder } from './orders.js';
import { rulePath, targetId } from './rulepath.js';
import { MAX_SENTENCE, capitalise, hasWholeWord, normalise, parseNumber, plainWords } from './text.js';
import { CATEGORIES } from './types.js';
import type { Category, Game, OrderKey } from './types.js';

export type { Category } from './types.js';

export interface SortCtx {
  /** The current game.json, for game words. */
  game: Game;
  /** The words table, not crossed out. */
  notebookWords: string[];
  /** The sentence before this one in the session. */
  lastSentence?: { text: string; as: Category; dotId?: number };
  /** Dots exist ahead of the current marker. */
  hasAhead: boolean;
  /** A both-ways pair is waiting for a pick. */
  pairOpen: boolean;
  /** A read-back or a yes/no question was sent in the last 2 minutes. */
  pendingYesNo: boolean;
  /** Key of the standing order that fired most recently in this session. */
  lastFiredOrder?: string;
  /** from_dot of the newest move, if it was made in the last 2 minutes. */
  lastMoveFrom?: number;
}

export type KeepWord = 'drawings' | 'rules' | 'settings';
export type GoBackTarget =
  | { kind: 'previous' } | { kind: 'steps'; n: number } | { kind: 'last-working' }
  | { kind: 'memory'; phrase: string } | { kind: 'dot'; id: number };

export type Slots =
  | { as: 'change'; text: string }
  | { as: 'go-back'; target: GoBackTarget; keep: KeepWord[] }
  | { as: 'forward'; target: { kind: 'next' } | { kind: 'newest' } }
  | { as: 'both-ways'; payload: string }
  | { as: 'later'; payload: string }
  | { as: 'standing-order'; key: OrderKey; off: boolean }
  | { as: 'ask-grown-up'; kind: 'publish'; who: string }
  | { as: 'drawing'; target?: string }
  | { as: 'say-again'; which: { kind: 'last' } | { kind: 'phrase'; phrase: string } }
  | { as: 'not-a-game-thing' };

export interface ReviewOption {
  label: string;
  /** What the page sends to `POST /api/say` when this is picked. */
  say?: { text: string; as: Category };
  /** Set on the two "Keep Way" options, which call `POST /api/both/keep`. */
  keep?: 'a' | 'b';
}

export type SortResult =
  | { kind: 'sorted'; slots: Slots; why: string }
  | { kind: 'unsure'; candidates: Category[] }
  | { kind: 'answer'; yes: boolean }
  | { kind: 'pick'; keep: 'a' | 'b' | 'neither' }
  | { kind: 'review'; question: string; options: ReviewOption[] }
  | { kind: 'too-long'; childText: string }
  | { kind: 'empty' };

interface RuleRow {
  id: string; category: string; pattern: string; flags: string; source: string;
  weak?: boolean; candidates?: string[]; needs?: string; target?: string | number; who?: number; phrase?: number;
}

const D = SORTER_RULES;
const RULES = (D.rules as RuleRow[]).map((r) => ({ ...r, category: r.category as Category, re: new RegExp(r.pattern.replace(/\{PERSON\}/gu, D.person), r.flags) }));
const PRECEDENCE = D.precedence as Category[];
const C1 = RULES.find((r) => r.id === 'C1')?.re ?? /^$/u;
const KEEP = D.keep.map((k) => ({ re: new RegExp(k.pattern, 'u'), keep: k.keep as KeepWord }));
const RE = {
  one: new RegExp(D.steps.one, 'u'),
  many: new RegExp(D.steps.many, 'u'),
  when: new RegExp(D.memory.when, 'u'),
  theOne: new RegExp(D.memory.one, 'u'),
  yes: new RegExp(D.yes, 'u'),
  no: new RegExp(D.no, 'u'),
  pickA: new RegExp(D.pick.a, 'u'),
  pickB: new RegExp(D.pick.b, 'u'),
  pickNeither: new RegExp(D.pick.neither, 'u'),
  bothCut: new RegExp(D.bothPayload.cut, 'u'),
  bothLead: new RegExp(D.bothPayload.lead, 'u'),
  bothEmpty: new RegExp(D.bothPayload.empty, 'u'),
  laterLead: new RegExp(D.laterPayload.lead, 'u'),
  laterEmpty: new RegExp(D.laterPayload.empty, 'u'),
  drawingTarget: new RegExp(D.drawingTarget, 'gu'),
};

const DANGEROUS: readonly Category[] = ['go-back', 'forward', 'standing-order', 'ask-grown-up'];
const HOLD_FOR_PAIR: readonly Category[] = ['change', 'later', 'both-ways', 'say-again'];
const LAST_WORKING = 'go back to the last one that worked';

export { normalise } from './text.js';

/** True when the sentence holds a word from this game or from making games. */
export function hasGameWord(n: string, ctx: Pick<SortCtx, 'game' | 'notebookWords'>): boolean {
  // A shape whose name is an everyday word ("moon", "house") counts only when this game holds one.
  const everyday: readonly string[] = RANGES.everydayShapes;
  const words = new Set<string>([...D.gameWords, ...SHAPES.filter((shape) => !everyday.includes(shape)), ...COLOR_NAMES, ctx.game.hero.name, ctx.game.hero.shape, ...ctx.notebookWords]);
  for (const t of ctx.game.things) {
    if (t.name) words.add(t.name);
    words.add(t.kind);
    words.add(t.shape);
  }
  for (const w of words) if (hasWholeWord(n, w)) return true;
  return false;
}

interface Found {
  n: string;
  plain: string;
  matched: Map<Category, RuleRow[]>;
  weak: Category[];
  gameWord: boolean;
  notGameWithGameWord: boolean;
  order: { key: OrderKey; off: boolean; id: string; text: string } | null;
  g10: boolean;
}

function find(text: string, ctx: SortCtx): Found {
  const n = normalise(text);
  const plain = plainWords(n);
  const gameWord = hasGameWord(n, ctx);
  const matched = new Map<Category, RuleRow[]>();
  const weak: Category[] = [];
  let notGameWithGameWord = false;
  let g10 = false;
  const hit = (cat: Category, row: RuleRow) => matched.set(cat, [...(matched.get(cat) ?? []), row]);

  for (const row of RULES) {
    if (!row.re.test(n) && !row.re.test(plain)) continue;
    if (row.needs === 'lastMoveFrom' && ctx.lastMoveFrom === undefined) continue;
    if (row.needs === 'gameWord' && !gameWord) continue;
    if (row.needs === 'gameWordOrIt' && !gameWord && !/\bit\b/u.test(n)) continue;
    if (row.weak) {
      if (row.id === 'G10') g10 = true;
      for (const c of (row.candidates ?? []) as Category[]) if (!weak.includes(c)) weak.push(c);
      continue;
    }
    if (row.category === 'not-a-game-thing' && gameWord) { notGameWithGameWord = true; continue; }
    hit(row.category, row);
  }
  if (!matched.has('change') && rulePath(text, ctx.game) !== null) {
    hit('change', { id: 'C6', category: 'change', pattern: '', flags: 'u', source: 'the sorter spec section 4.3, row C6' });
  }

  const orders = matchOrder(n, ctx.lastFiredOrder !== undefined ? { lastFiredOrder: ctx.lastFiredOrder } : {});
  if (orders.hit) hit('standing-order', { id: orders.hit.id, category: 'standing-order', pattern: '', flags: 'u', source: 'data/orders.json' });
  else if (orders.weak) for (const c of ['standing-order', 'change'] as Category[]) if (!weak.includes(c)) weak.push(c);

  return { n, plain, matched, weak, gameWord, notGameWithGameWord, order: orders.hit, g10 };
}

function inOrder(cats: Iterable<Category>): Category[] {
  return [...cats].sort((a, b) => PRECEDENCE.indexOf(a) - PRECEDENCE.indexOf(b));
}

function same(set: Set<Category>, ...cats: Category[]): boolean {
  return set.size === cats.length && cats.every((c) => set.has(c));
}

/** The table of sorter.md 4.4: one category, or the candidates when it cannot tell. */
function choose(f: Found): { as: Category } | { unsure: Category[] } {
  const set = new Set(f.matched.keys());

  if (set.has('standing-order') && f.order) {
    const others = [...set].filter((c) => c !== 'standing-order');
    if (others.every((c) => c === 'go-back' || c === 'both-ways' || c === 'later' || c === 'change')) {
      const left = f.plain.replace(f.order.text, ' ').replace(/ +/gu, ' ').trim().replace(/^(and|then) /u, '');
      return C1.test(left) ? { unsure: ['standing-order', 'change'] } : { as: 'standing-order' };
    }
  }

  if (set.size === 1) return { as: [...set][0] as Category };
  if (set.size === 0) {
    if (f.weak.length > 0) return { unsure: f.weak };
    if (f.notGameWithGameWord) return { unsure: ['change', 'not-a-game-thing'] };
    return { unsure: f.gameWord ? ['change'] : [] };
  }
  if (same(set, 'later', 'change') || same(set, 'later', 'both-ways') || same(set, 'later', 'both-ways', 'change')) return { as: 'later' };
  if (same(set, 'both-ways', 'change')) return { as: 'both-ways' };
  if (same(set, 'forward', 'go-back') || same(set, 'forward', 'change') || same(set, 'forward', 'go-back', 'change')) return { as: 'forward' };
  if (same(set, 'ask-grown-up', 'change') || same(set, 'ask-grown-up', 'not-a-game-thing')) return { as: 'ask-grown-up' };
  if (same(set, 'go-back', 'change')) return { as: 'go-back' };
  if (same(set, 'drawing', 'change')) return { as: 'drawing' };
  if (same(set, 'say-again', 'change')) return { as: 'change' };
  return { unsure: inOrder(set).slice(0, 3) };
}

// ---- slots -----------------------------------------------------------------------------------

function goBackSlots(f: Found, ctx: SortCtx): Slots {
  let n = f.plain;
  const keep: KeepWord[] = [];
  for (const k of KEEP) {
    if (k.re.test(n)) {
      keep.push(k.keep);
      n = n.replace(k.re, ' ').replace(/ +/gu, ' ').trim();
    }
  }
  const ids = new Set((f.matched.get('go-back') ?? []).map((r) => r.id));
  let target: GoBackTarget = { kind: 'previous' };
  const many = RE.many.exec(n);
  const when = RE.when.exec(n);
  const theOne = RE.theOne.exec(n);
  if (ids.has('G6') || /\bthe last one that worked\b|\bwhen it( still)? worked\b/u.test(n)) target = { kind: 'last-working' };
  else if (RE.one.test(n)) target = { kind: 'steps', n: 1 };
  else if (many) target = { kind: 'steps', n: parseNumber(many[1] ?? '') ?? 1 };
  else if (when && (when[1] ?? '').trim() !== '') target = { kind: 'memory', phrase: (when[1] ?? '').trim() };
  else if (ids.has('G11') && ctx.lastMoveFrom !== undefined) target = { kind: 'dot', id: ctx.lastMoveFrom };
  else if (theOne && !D.memory.notOne.includes((theOne[1] ?? '').trim())) target = { kind: 'memory', phrase: (theOne[1] ?? '').trim() };
  return { as: 'go-back', target, keep };
}

function bothPayload(f: Found): string {
  let p = f.n.replace(RE.bothCut, ' ').replace(/ +/gu, ' ').trim();
  p = p.replace(RE.bothLead, '').trim();
  if (RE.bothEmpty.test(plainWords(p))) return '';
  return p.split(' ').length < 2 ? '' : p;
}

function laterPayload(f: Found): string {
  let p = f.n;
  for (const row of RULES) {
    if (row.category !== 'later') continue;
    p = p.replace(row.re, ' ');
  }
  p = p.replace(/ +/gu, ' ').trim().replace(RE.laterLead, '').replace(/^[:, ]+|[:, ]+$/gu, '').trim();
  return RE.laterEmpty.test(p) ? '' : p;
}

function whoOf(f: Found): string {
  for (const row of RULES) {
    if (row.category !== 'ask-grown-up' || row.who === undefined) continue;
    const m = row.re.exec(f.plain);
    const who = m?.[row.who];
    if (who) return capitalise(who);
  }
  return 'someone';
}

function drawingTarget(f: Found, ctx: SortCtx): string | undefined {
  const words: string[] = [];
  for (const row of RULES) {
    if (row.category !== 'drawing' || typeof row.target !== 'number') continue;
    const m = row.re.exec(f.plain);
    const w = m?.[row.target];
    if (w) words.push(w);
  }
  for (const m of f.plain.matchAll(RE.drawingTarget)) if (m[1]) words.push(m[1]);
  for (const w of words) {
    const id = targetId(w, ctx.game);
    if (id !== null) return id;
  }
  return undefined;
}

function sayAgainSlots(f: Found): Slots {
  for (const row of RULES) {
    if (row.category !== 'say-again' || row.phrase === undefined) continue;
    const m = row.re.exec(f.plain);
    const phrase = m?.[row.phrase]?.trim();
    if (phrase) return { as: 'say-again', which: { kind: 'phrase', phrase } };
  }
  return { as: 'say-again', which: { kind: 'last' } };
}

function reviewNothing(question: string): SortResult {
  return { kind: 'review', question, options: [] };
}

function lastChange(ctx: SortCtx): string | null {
  return ctx.lastSentence && ctx.lastSentence.as === 'change' ? ctx.lastSentence.text : null;
}

/** Builds the slots for a category that is already decided, then applies the context rules. */
function finish(text: string, f: Found, ctx: SortCtx, as: Category, why: string, payload?: string): SortResult {
  let slots: Slots;
  switch (as) {
    case 'change': slots = { as, text }; break;
    case 'go-back': slots = goBackSlots(f, ctx); break;
    case 'forward': {
      const newest = (f.matched.get('forward') ?? []).some((r) => r.target === 'newest');
      slots = { as, target: { kind: newest ? 'newest' : 'next' } };
      break;
    }
    case 'both-ways': {
      const p = payload ?? bothPayload(f);
      if (p === '' && lastChange(ctx) === null) return ctx.pairOpen ? pairReview() : reviewNothing(line('review-both'));
      slots = { as, payload: p };
      break;
    }
    case 'later': {
      let p = payload ?? laterPayload(f);
      if (p === '') p = lastChange(ctx) ?? '';
      if (p === '') return ctx.pairOpen ? pairReview() : reviewNothing(line('review-later'));
      slots = { as, payload: p };
      break;
    }
    case 'standing-order': {
      if (!f.order) return reviewFor(text, ctx, ['standing-order']);
      slots = { as, key: f.order.key, off: f.order.off };
      break;
    }
    case 'ask-grown-up': slots = { as, kind: 'publish', who: whoOf(f) }; break;
    case 'drawing': {
      const target = drawingTarget(f, ctx);
      slots = target !== undefined ? { as, target } : { as };
      break;
    }
    case 'say-again': slots = sayAgainSlots(f); break;
    default: slots = { as: 'not-a-game-thing' };
  }
  if (ctx.pairOpen && HOLD_FOR_PAIR.includes(as)) return pairReview();
  const id = why !== '' ? why : (f.matched.get(as)?.[0]?.id ?? as);
  return { kind: 'sorted', slots, why: id };
}

function pairReview(): SortResult {
  return {
    kind: 'review',
    question: line('review-pair'),
    options: [{ label: line('keep-way-1'), keep: 'a' }, { label: line('keep-way-2'), keep: 'b' }],
  };
}

// ---- the three entry points --------------------------------------------------------------------

/** Sorts one sentence by the rules alone. Pure. */
export function sortSentence(text: string, ctx: SortCtx): SortResult {
  const n = normalise(text);
  if (n === '') return { kind: 'empty' };
  if (n.length > MAX_SENTENCE) return { kind: 'too-long', childText: line('too-long') };

  if (ctx.pendingYesNo) {
    if (RE.yes.test(n)) return { kind: 'answer', yes: true };
    if (RE.no.test(n)) return { kind: 'answer', yes: false };
  }
  if (ctx.pairOpen) {
    if (RE.pickNeither.test(n)) return { kind: 'pick', keep: 'neither' };
    if (RE.pickA.test(n)) return { kind: 'pick', keep: 'a' };
    if (RE.pickB.test(n)) return { kind: 'pick', keep: 'b' };
  }

  const f = find(text, ctx);
  const choice = choose(f);
  if ('unsure' in choice) return { kind: 'unsure', candidates: choice.unsure };
  return finish(text, f, ctx, choice.as, '');
}

/** Sorts a sentence into a category the child picked from a review. The sorter's own choice is skipped. */
export function sortAs(text: string, as: Category, ctx: SortCtx): SortResult {
  const n = normalise(text);
  if (n === '') return { kind: 'empty' };
  if (n.length > MAX_SENTENCE) return { kind: 'too-long', childText: line('too-long') };
  const f = find(text, ctx);
  if (as === 'later' && laterPayload(f) === '' && lastChange(ctx) === null) return { kind: 'sorted', slots: { as, payload: n }, why: 'picked' };
  if (as === 'both-ways' && bothPayload(f) === '' && lastChange(ctx) === null && f.matched.get('both-ways') === undefined) return { kind: 'sorted', slots: { as, payload: n }, why: 'picked' };
  return finish(text, f, { ...ctx, pairOpen: false }, as, 'picked');
}

/**
 * The review shown when the sorter cannot tell: the candidates as buttons, at most three.
 * With no candidates: "Change the game" when the sentence holds a game word, plus "Save it for later".
 */
export function reviewFor(text: string, ctx: SortCtx, candidates: readonly Category[]): SortResult {
  const f = find(text, ctx);
  const options: ReviewOption[] = [];
  for (const c of candidates) {
    if (options.length >= 3) break;
    const label = reviewLabel(c);
    if (label === null || options.some((o) => o.say?.as === c)) continue;
    if (c === 'go-back' && f.g10 && !f.matched.has('go-back')) options.push({ label: capitalise(LAST_WORKING), say: { text: LAST_WORKING, as: 'go-back' } });
    else options.push({ label, say: { text, as: c } });
  }
  if (options.length === 0) {
    if (f.gameWord) options.push({ label: reviewLabel('change') ?? '', say: { text, as: 'change' } });
    if (!candidates.includes('not-a-game-thing') || !f.gameWord) options.push({ label: reviewLabel('later') ?? '', say: { text, as: 'later' } });
  }
  return { kind: 'review', question: line('review-default'), options };
}

export interface ModelAnswer { as: Category | 'unsure'; second: Category | null; payload: string }

function isCategory(v: unknown): v is Category {
  return typeof v === 'string' && (CATEGORIES as readonly string[]).includes(v);
}

/** Reads the model's answer. Anything that is not exactly the asked-for JSON object counts as unsure. */
export function parseSorterAnswer(raw: string): ModelAnswer {
  const unsure: ModelAnswer = { as: 'unsure', second: null, payload: '' };
  let v: unknown;
  try { v = JSON.parse(raw.trim()); } catch { return unsure; }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return unsure;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== 3 || !['as', 'second', 'payload'].every((k) => keys.includes(k))) return unsure;
  if (!(o.as === 'unsure' || isCategory(o.as))) return unsure;
  if (!(o.second === null || isCategory(o.second))) return unsure;
  if (typeof o.payload !== 'string') return unsure;
  return { as: o.as, second: o.second === o.as ? null : o.second, payload: o.payload };
}

/** What code does with the model's answer. A model answer never moves the line, sets a rule or asks the grown-up. */
export function afterModel(text: string, ctx: SortCtx, unsure: readonly Category[], raw: string): SortResult {
  const n = normalise(text);
  if (n === '') return { kind: 'empty' };
  const answer = parseSorterAnswer(raw);
  if (answer.as === 'unsure') return reviewFor(text, ctx, unsure);
  if (answer.second !== null) return reviewFor(text, ctx, [answer.as, answer.second]);
  const f = find(text, ctx);
  if (DANGEROUS.includes(answer.as)) {
    return reviewFor(text, ctx, f.gameWord || answer.as === 'go-back' ? [answer.as, 'change'] : [answer.as]);
  }
  const said = normalise(answer.payload);
  const payload = said !== '' && n.includes(said) ? said : undefined;
  return finish(text, f, ctx, answer.as, 'model', answer.as === 'later' || answer.as === 'both-ways' ? payload : undefined);
}

export interface SorterPrompt { system: string; user: string; maxTokens: number; timeoutMs: number }

/** The one model call made when the rules are unsure. */
export function sorterPrompt(text: string, ctx: SortCtx, candidates: readonly Category[]): SorterPrompt {
  const meanings: Record<string, string> = D.model.meanings;
  const examples = SORTER_EXAMPLES.examples;
  const cats = CATEGORIES.map((c) => {
    const two = examples.filter((e) => e.category === c).slice(0, 2).map((e) => `"${e.text}"`).join(', ');
    return `- ${c}: ${meanings[c] ?? ''}. For example ${two}.`;
  });
  const things = ctx.game.things.map((t) => `${t.name ?? t.shape} (${t.shape}, ${t.kind})`);
  const system = [
    'You sort one sentence said by a child who is making a small game. You do not answer the child. You output one JSON object and nothing else.',
    'The categories:',
    ...cats,
    `The game's nouns: the hero ${ctx.game.hero.name} (${ctx.game.hero.shape}); things: ${things.join(', ') || 'none'}; the child's own words: ${ctx.notebookWords.join(', ') || 'none'}. A sentence about one of these is about the game.`,
    'If the sentence could be two categories, put the more likely in `as` and the other in `second`. If it is one, `second` is null. `payload` is the part of the sentence that says what to build, copied word for word, or an empty string. Never invent words that are not in the sentence. If you cannot tell, use `unsure`.',
    'Output shape, exactly: {"as":"<category or unsure>","second":<"category" or null>,"payload":"<string>"}',
  ].join('\n');
  const user = `"${normalise(text)}"\ncandidates: ${JSON.stringify(candidates)}`;
  return { system, user, maxTokens: D.model.maxTokens, timeoutMs: D.model.timeoutMs };
}
