// The rule path: the sentence shapes children ask for most, turned into a JSON patch by plain code.
// Source: hackathon/specs/builder.md sections 4.1 and 4.2. The shapes, word lists, slots and
// summaries are data in data/sentence-rules.json. Returns null when no shape matches, so the
// sentence goes on to the quick path.
import { errorText, line } from './childwords.js';
import { RANGES, SENTENCE_RULES } from './data.js';
import { filterOk } from './filter.js';
import { COLOR_NAMES, SHAPES, SPOKEN_COLORS, WORLD, checkGame, clamp, colorPartner, colorWord, toHex } from './game.js';
import { applyPatch, sameGame } from './patch.js';
import { NUMBER_PATTERN, capitalise, normalise, parseNumber, plainWords } from './text.js';
import type { Game, JsonPatch, JsonPatchOp, Shape, Thing, ThingKind, ThingMove } from './types.js';

export type RuleNote = 'at-limit' | 'no-room' | 'not-found' | 'needed' | 'full';

export interface RuleResult {
  /** 'R01' and so on; joined with '+' when a sentence held more than one part. */
  ruleId: string;
  /** Empty when `note` is set. */
  patch: JsonPatch;
  /** "What changed", in child words. */
  summary: string;
  /** True for colour, shape and size changes. */
  looks: boolean;
  /** 'hero' or a thing id, remembered for "it" in the next sentence. */
  target?: string;
  note?: RuleNote;
  /** Set with `note`. */
  childText?: string;
  /** The sentence as it was said, kept so `alternative` can build the second way. */
  sentence: string;
  /** The `lastTarget` the sentence was read with. */
  lastTarget?: string;
}

export interface RuleCtx { lastTarget?: string }

type Level = 'bit' | 'none' | 'lot' | 'way';
interface Mod { level: Level; max: boolean; factor: number | null; said: boolean }
interface Opts { alt: boolean }

interface Part {
  ruleId: string;
  patch: JsonPatch;
  summary: string;
  looks: boolean;
  target?: string;
  note?: RuleNote;
  childText?: string;
}

type Target =
  | { type: 'hero' }
  | { type: 'things'; idx: number[]; word: string }
  | { type: 'sky' }
  | { type: 'ground' }
  | { type: 'unknown'; word: string; known: boolean };

interface ShapeRow { shape: string; example: string; summary?: string; looks?: boolean; alt?: string | null; sameAs?: string; note?: string; template?: string }
interface NewThing { kind: string; shape: string; color: string; w: number; h: number; points?: number; where: string; letter: string; moves?: boolean; creature?: string }

const DATA = SENTENCE_RULES;
const SHAPE_ROWS: Readonly<Record<string, ShapeRow>> = DATA.shapes;
const NEW_THINGS: Readonly<Record<string, NewThing>> = DATA.newThings;
const NOUNS: Readonly<Record<string, string[]>> = DATA.nouns;
const KIND_WORDS: Readonly<Record<string, string[]>> = DATA.kindWords;
const PLAIN: Readonly<Record<string, string>> = DATA.plainWords;
const MODS = DATA.modifiers;
const DEFAULT_MOVE: ThingMove = DATA.defaultMove;

const COLOR_WORDS = [...Object.keys(SPOKEN_COLORS), ...COLOR_NAMES].sort((a, b) => b.length - a.length);
const ALL_NOUNS = Object.values(NOUNS).flat().sort((a, b) => b.length - a.length);
const ADJ_WORDS = [...DATA.foeWords, ...DATA.friendWords, ...COLOR_WORDS];

function expand(re: string): RegExp {
  const holes: Record<string, string> = {
    ...DATA.placeholders,
    N: NUMBER_PATTERN,
    COLOR: COLOR_WORDS.join('|'),
    SHAPE: SHAPES.filter((s) => s !== 'drawing').join('|'),
    NOUN: ALL_NOUNS.join('|'),
    ADJ: ADJ_WORDS.join('|'),
  };
  let out = re;
  for (let i = 0; i < 3; i += 1) out = out.replace(/\{([A-Z0-9]+)\}/gu, (whole, key: string) => holes[key] ?? whole);
  return new RegExp(out, 'u');
}

const PATTERNS = DATA.patterns.map((p) => ({ do: p.do, raw: (p as { raw?: boolean }).raw === true, re: expand(p.re) }));

/** The shape ids and their examples, for tests and the proof page. */
export const RULE_SHAPES: readonly { id: string; shape: string; example: string }[] =
  Object.entries(SHAPE_ROWS).map(([id, row]) => ({ id, shape: row.shape, example: row.example }));

// ---- small helpers -------------------------------------------------------------------------

function wordsRe(words: readonly string[]): RegExp {
  return new RegExp(`\\b(?:${words.join('|')})\\b`, 'gu');
}

const MAX_RE = /\bas (\w+) as (?:it can(?: go| be)?|possible|can be)\b/u;
const MOD_ORDER: readonly { level: Level; re: RegExp }[] = [
  { level: 'bit', re: wordsRe(MODS.bit.words) },
  { level: 'way', re: wordsRe(MODS.way.words) },
  { level: 'lot', re: wordsRe(MODS.lot.words) },
];
const TWICE_RE = wordsRe(MODS.twice.words);
const HALF_RE = wordsRe(MODS.half.words);
const LOTS_OF_RE = /\b(?:a lot of|lots of|loads of|tons of)\b/gu;

/** Takes the "how much" words out of a sentence and says what they were. */
function takeModifier(n: string): { text: string; mod: Mod } {
  const mod: Mod = { level: 'none', max: false, factor: null, said: false };
  let text = n.replace(LOTS_OF_RE, 'some');
  const max = MAX_RE.exec(text);
  if (max) {
    text = text.replace(MAX_RE, max[1] ?? '');
    mod.max = true;
    mod.said = true;
  }
  if (TWICE_RE.test(text)) { text = text.replace(TWICE_RE, ' '); mod.factor = MODS.twice.factor; mod.said = true; }
  TWICE_RE.lastIndex = 0;
  if (HALF_RE.test(text)) { text = text.replace(HALF_RE, ' '); mod.factor = MODS.half.factor; mod.said = true; }
  HALF_RE.lastIndex = 0;
  for (const m of MOD_ORDER) {
    m.re.lastIndex = 0;
    if (m.re.test(text)) {
      m.re.lastIndex = 0;
      text = text.replace(m.re, ' ');
      if (!mod.said) mod.level = m.level;
      mod.said = true;
    }
    m.re.lastIndex = 0;
  }
  return { text: text.replace(/ +/gu, ' ').trim(), mod };
}

/** "A different way" is the same change one strength up. Null when there is no stronger step. */
function bump(mod: Mod): Mod | null {
  if (mod.max || mod.factor !== null) return null;
  const next: Record<Level, Level> = { bit: 'none', none: 'lot', lot: 'way', way: 'lot' };
  return { ...mod, level: next[mod.level] };
}

function withWayWord(mod: Mod, word: string): Mod {
  return !mod.said && DATA.wayWords.includes(word) ? { ...mod, level: 'way' } : mod;
}

function scale(value: number, up: boolean, mod: Mod, min: number, max: number): number {
  if (mod.max) return up ? max : min;
  const f = mod.factor ?? (up ? MODS[mod.level].up : MODS[mod.level].down);
  return clamp(Math.round(value * f), min, max);
}

function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/gu, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}

function summaryOf(id: string, vars: Record<string, string | number>): string {
  return fill(SHAPE_ROWS[id]?.summary ?? line('default-summary'), vars);
}

function looksOf(id: string): boolean {
  return SHAPE_ROWS[id]?.looks === true;
}

function replace(path: string, value: unknown): JsonPatchOp {
  return { op: 'replace', path, value };
}

function singular(word: string): string[] {
  const out = [word];
  if (word.endsWith('ies')) out.push(`${word.slice(0, -3)}y`, word.slice(0, -1));
  else if (word.endsWith('s')) out.push(word.slice(0, -1));
  if (word.endsWith('es')) out.push(word.slice(0, -2));
  return out;
}

function kindOfWord(word: string): ThingKind | null {
  for (const [kind, words] of Object.entries(KIND_WORDS)) {
    if (singular(word).some((w) => words.includes(w))) return kind as ThingKind;
  }
  return null;
}

function isKnownNoun(word: string): boolean {
  const forms = singular(word);
  return kindOfWord(word) !== null || forms.some((w) => (SHAPES as readonly string[]).includes(w));
}

function resolve(phrase: string, game: Game, ctx: RuleCtx): Target {
  const word = phrase.replace(/^(the|my) /u, '').trim();
  if (word === 'it' || word === 'him' || word === 'her' || word === 'them') {
    const last = ctx.lastTarget;
    if (last !== undefined && last !== 'hero') {
      const i = game.things.findIndex((t) => t.id === last);
      if (i >= 0) return { type: 'things', idx: [i], word: thingWord(game.things[i]) };
    }
    return { type: 'hero' };
  }
  const forms = singular(word);
  if (forms.includes(game.hero.name.toLowerCase()) || forms.includes(game.hero.shape) || word === 'hero' || word === 'player') return { type: 'hero' };
  if (word === 'sky') return { type: 'sky' };
  if (word === 'ground' || word === 'floor') return { type: 'ground' };
  const kind = kindOfWord(word);
  const idx: number[] = [];
  game.things.forEach((t, i) => {
    if ((t.name !== undefined && forms.includes(t.name.toLowerCase())) || forms.includes(t.shape) || t.kind === kind) idx.push(i);
  });
  if (idx.length > 0) return { type: 'things', idx, word };
  return { type: 'unknown', word, known: !word.includes(' ') || kind !== null ? isKnownNoun(word) : false };
}

function thingWord(t: Thing | undefined): string {
  if (!t) return 'thing';
  return t.name?.toLowerCase() ?? (t.kind === 'decor' ? t.shape : t.kind === 'enemy' ? 'baddie' : t.kind);
}

function thingLabel(game: Game, idx: number[], word: string): { Name: string; is: string; moves: string; stays: string } {
  const many = idx.length > 1;
  const one = game.things[idx[0] ?? -1];
  const Name = !many && one?.name ? one.name : `The ${word}`;
  return { Name, is: many ? 'are' : 'is', moves: many ? 'move' : 'moves', stays: many ? 'stay' : 'stays' };
}

function note(ruleId: string, code: RuleNote, word: string, game: Game, who?: string, text?: string): Part {
  const childText = text ?? errorText({ code, word, ...(who !== undefined ? { who } : {}) }, game).shown;
  return { ruleId, patch: [], summary: '', looks: false, note: code, childText };
}

function notFound(ruleId: string, t: Target, game: Game): Part | null {
  return t.type === 'unknown' && t.known ? note(ruleId, 'not-found', t.word, game) : null;
}

/** Drops operations that change nothing. An empty result means the game is already like that. */
function prune(game: Game, patch: JsonPatch): JsonPatch {
  const out: JsonPatch = [];
  let g = game;
  for (const op of patch) {
    const next = applyPatch(g, [op]);
    if (!sameGame(next, g)) out.push(op);
    g = next;
  }
  return out;
}

function boxOverlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function nextId(game: Game, letter: string): string {
  const used = new Set(game.things.map((t) => t.id));
  for (let n = 1; ; n += 1) if (!used.has(`${letter}${n}`)) return `${letter}${n}`;
}

function cutRange(t: { x: number; y: number; w: number; h: number }, move: ThingMove): ThingMove {
  let room = move.range;
  if (move.dx === 1) room = Math.min(room, WORLD.width - t.x - t.w);
  if (move.dx === -1) room = Math.min(room, t.x);
  if (move.dy === 1) room = Math.min(room, WORLD.height - t.y - t.h);
  if (move.dy === -1) room = Math.min(room, t.y);
  return { ...move, range: Math.max(0, room) };
}

/** The free places for a new thing, in the order they are tried. */
export function freeSlots(game: Game, where: string, w: number, h: number, floats: boolean, fromEnd = false): { x: number; y: number }[] {
  const s = DATA.slots;
  let slots: { x: number; y: number }[];
  if (where === 'platform') slots = s.platform.map(([x, y]) => ({ x: x ?? 0, y: y ?? 0 }));
  else if (where === 'sky') slots = s.sky.map(([x, y]) => ({ x: x ?? 0, y: y ?? 0 }));
  else {
    const xs = fromEnd ? [...s.ground].sort((a, b) => b - a) : s.ground;
    slots = xs.map((x) => ({ x, y: WORLD.groundY - h - (floats ? s.coinFloat : 0) }));
  }
  const hero = { x: game.hero.x, y: game.hero.y, w: game.hero.size, h: game.hero.size };
  return slots.filter((p) => {
    const grown = { x: p.x - s.margin, y: p.y - s.margin, w: w + 2 * s.margin, h: h + 2 * s.margin };
    return p.x + w <= WORLD.width && p.y >= 0 && !boxOverlap(grown, hero) && !game.things.some((t) => boxOverlap(grown, t));
  });
}

// ---- the shapes ------------------------------------------------------------------------------

type Groups = Record<string, string | undefined>;
interface Call { g: Groups; game: Game; ctx: RuleCtx; mod: Mod; opts: Opts; original: string }
type Handler = (c: Call) => Part | null;

function done(ruleId: string, game: Game, patch: JsonPatch, vars: Record<string, string | number>, target: string | undefined, limit: { word: string; who?: string; text?: string }): Part {
  const real = prune(game, patch);
  if (real.length === 0) return note(ruleId, 'at-limit', limit.word, game, limit.who, limit.text);
  return { ruleId, patch: real, summary: summaryOf(ruleId, vars), looks: looksOf(ruleId), ...(target !== undefined ? { target } : {}) };
}

function isUp(word: string): boolean {
  return ['higher', 'jumpier', 'bouncier', 'high', 'faster', 'quicker', 'speedier', 'zoomier', 'fast', 'quick', 'speed up', 'speed',
    'bigger', 'larger', 'big', 'huge', 'giant', 'massive', 'wider', 'longer', 'taller', 'stronger', 'heavier', 'more', 'harder'].includes(word);
}

function strength(c: Call, word = ''): Mod | null {
  const mod = withWayWord(c.mod, word);
  return c.opts.alt ? bump(mod) : mod;
}

/**
 * Cuts a name or a message out of the sentence as it was said, so capital letters are kept.
 * `count` is how many normalised words the name holds. Empty when the filter refuses the raw words.
 */
function saidWords(original: string, count: number): string {
  const tokens = original.trim().replace(/[ ,]*\bplease[.!?]*$/iu, '').replace(/[.!?,;:"\u201c\u201d]+$/u, '').split(/\s+/u);
  const taken: string[] = [];
  let need = count;
  for (let i = tokens.length - 1; i >= 0 && need > 0; i -= 1) {
    const token = tokens[i] ?? '';
    taken.unshift(token);
    need -= Math.max(1, plainWords(normalise(token)).split(' ').filter((w) => w !== '').length);
  }
  const raw = taken.join(' ');
  if (!filterOk(raw)) return '';
  return capitalise(raw.replace(/[^\p{L}\p{N} '\-]/gu, '').replace(/ +/gu, ' ').trim());
}

function goodName(name: string, max: number): boolean {
  return name.length >= 1 && name.length <= max && filterOk(name);
}

function countWords(s: string): number {
  return s.split(' ').filter((w) => w !== '').length;
}

function colourOf(c: Call): string | null {
  const name = colorWord(c.g.color ?? '');
  if (name === null) return null;
  return c.opts.alt ? colorPartner(name) : name;
}

function heroSize(c: Call, word: string): Part | null {
  const mod = strength(c, word);
  if (!mod) return null;
  const hero = c.game.hero;
  const up = isUp(word);
  const id = (mod.factor ?? (up ? 2 : 0.5)) >= 1 ? 'R09' : 'R10';
  const size = scale(hero.size, up, mod, RANGES.hero.size.min, RANGES.hero.size.max);
  const y = clamp(hero.y + hero.size - size, 0, WORLD.groundY - size);
  const x = clamp(hero.x, 0, WORLD.width - size);
  return done(id, c.game, [replace('/hero/size', size), replace('/hero/y', y), replace('/hero/x', x)], { Name: hero.name }, 'hero', { word: PLAIN[word] ?? word });
}

function defaultMoveFor(t: Thing): ThingMove {
  return cutRange(t, { ...DEFAULT_MOVE });
}

function newThing(game: Game, noun: string, adjs: string[], extra: string, skip: number, alt: boolean): { thing: Thing; kindWord: string } | 'no-room' | 'full' | null {
  const base = NEW_THINGS[noun];
  if (!base) return null;
  if (game.things.length >= RANGES.things.max) return 'full';
  const foe = adjs.some((a) => DATA.foeWords.includes(a));
  const friend = adjs.some((a) => DATA.friendWords.includes(a));
  let kind = base.kind as ThingKind;
  let letter = base.letter;
  let w = base.w;
  let h = base.h;
  if (base.creature === 'friend' && foe) { kind = 'enemy'; letter = 'b'; w = 32; h = 32; }
  if (base.creature === 'foe' && friend) { kind = 'decor'; letter = 'd'; if (base.shape !== 'dragon') { w = 40; h = 40; } }
  const colourAdj = adjs.map((a) => colorWord(a)).find((a) => a !== null && a !== undefined);
  const slots = freeSlots(game, base.where, w, h, kind === 'coin', extra === 'at the end');
  const spot = slots[Math.min(skip, Math.max(0, slots.length - 1))];
  if (!spot || (skip > 0 && slots.length <= skip)) return 'no-room';
  const thing: Thing = {
    id: nextId(game, letter),
    kind,
    ...(base.creature ? { name: capitalise(base.shape) } : {}),
    shape: base.shape as Shape,
    color: colourAdj ?? base.color,
    x: spot.x, y: spot.y, w, h,
  };
  if (kind === 'enemy' || extra.startsWith('that')) {
    thing.move = alt && kind === 'enemy' ? cutRange(thing, { dx: 0, dy: -1, range: DEFAULT_MOVE.range, speed: DEFAULT_MOVE.speed }) : defaultMoveFor(thing);
  }
  if (base.points !== undefined && kind === 'coin') thing.points = base.points;
  const kindWord = kind === 'enemy' && !base.creature ? 'baddie' : base.creature || kind === 'decor' ? base.shape : kind;
  return { thing, kindWord };
}

const ADD_IDS: Readonly<Record<string, string>> = { coin: 'R28', platform: 'R30', enemy: 'R31', spike: 'R34', flag: 'R37', tree: 'R35', cloud: 'R36', star: 'R36', bird: 'R36' };

const HANDLERS: Readonly<Record<string, Handler>> = {
  'name-game': (c) => {
    const name = saidWords(c.original, countWords(c.g.name ?? ''));
    if (!goodName(name, RANGES.name.max)) return null;
    return done('R23', c.game, [replace('/name', name), replace('/text/title', name)], { New: name }, undefined, { word: 'named', text: line('already-like-that') });
  },

  'name-target': (c) => {
    const words = (c.g.rest ?? '').split(' ');
    for (let take = 1; take <= Math.min(4, words.length - 1); take += 1) {
      const t = resolve(words.slice(0, take).join(' '), c.game, c.ctx);
      if (t.type !== 'hero' && t.type !== 'things') continue;
      const name = saidWords(c.original, words.length - take);
      if (t.type === 'hero') {
        if (!goodName(name, RANGES.hero.nameMax)) return null;
        return done('R21', c.game, [replace('/hero/name', name)], { Old: c.game.hero.name, New: name }, 'hero', { word: 'named', text: line('already-like-that') });
      }
      if (!goodName(name, RANGES.things.nameMax)) return null;
      const i = t.idx[0] ?? 0;
      const thing = c.game.things[i];
      const op: JsonPatchOp = { op: thing?.name === undefined ? 'add' : 'replace', path: `/things/${i}/name`, value: name };
      return done('R22', c.game, [op], { Old: thing?.name ?? `The ${t.word}`, New: name }, thing?.id, { word: 'named', text: line('already-like-that') });
    }
    return null;
  },

  'say-win': (c) => {
    const words = saidWords(c.original, countWords(c.g.name ?? ''));
    if (!goodName(words, RANGES.text.max)) return null;
    return done('R53', c.game, [replace('/text/win', words)], { New: words }, undefined, { word: 'said', text: line('already-like-that') });
  },

  'say-lose': (c) => {
    const words = saidWords(c.original, countWords(c.g.name ?? ''));
    if (!goodName(words, RANGES.text.max)) return null;
    return done('R54', c.game, [replace('/text/lose', words)], { New: words }, undefined, { word: 'said', text: line('already-like-that') });
  },

  'win-coins': (c) => {
    const patch: JsonPatch = [replace('/rules/win', 'collect-all')];
    if (!c.game.things.some((t) => t.kind === 'coin')) {
      const made = newThing(c.game, 'coin', [], '', 0, false);
      if (made === 'no-room' || made === 'full') return note('R48', made, 'coin', c.game);
      if (made) patch.push({ op: 'add', path: '/things/-', value: made.thing });
    }
    return done('R48', c.game, patch, {}, undefined, { word: 'win', text: line('already-how-you-win') });
  },

  'win-flag': (c) => {
    const patch: JsonPatch = [replace('/rules/win', 'reach-flag')];
    if (!c.game.things.some((t) => t.kind === 'flag')) {
      const made = newThing(c.game, 'flag', [], '', 0, false);
      if (made === 'no-room' || made === 'full') return note('R49', made, 'flag', c.game);
      if (made) patch.push({ op: 'add', path: '/things/-', value: made.thing });
    }
    return done('R49', c.game, patch, {}, undefined, { word: 'win', text: line('already-how-you-win') });
  },

  'win-survive': (c) => {
    const said = c.g.n === undefined ? RANGES.rules.seconds.default : parseNumber(c.g.n);
    if (said === null) return null;
    const n = clamp(said, RANGES.rules.seconds.min, RANGES.rules.seconds.max);
    const patch: JsonPatch = [replace('/rules/win', 'survive'), { op: c.game.rules.seconds === undefined ? 'add' : 'replace', path: '/rules/seconds', value: n }];
    return done('R50', c.game, patch, { n }, undefined, { word: 'win', text: line('already-how-you-win') });
  },

  'touch-bounce': (c) => done('R51', c.game, [replace('/rules/touchEnemy', 'bounce')], { word: 'Baddies bounce you now.' }, undefined, { word: 'bouncy', text: line('already-like-that') }),
  'touch-nothing': (c) => done('R51', c.game, [replace('/rules/touchEnemy', 'nothing')], { word: 'Baddies can not hurt you now.' }, undefined, { word: 'soft', text: line('already-like-that') }),
  'touch-hurt': (c) => done('R51', c.game, [replace('/rules/touchEnemy', 'lose-life')], { word: 'Baddies hurt you now.' }, undefined, { word: 'hard', text: line('already-like-that') }),

  'coin-worth': (c) => {
    const coins = c.game.things.map((t, i) => ({ t, i })).filter((e) => e.t.kind === 'coin');
    if (coins.length === 0) return note('R52', 'not-found', 'coins', c.game);
    const r = RANGES.things.points;
    let value: (old: number) => number;
    if (c.g.n !== undefined) {
      if (c.opts.alt) return null;
      const n = parseNumber(c.g.n);
      if (n === null) return null;
      value = () => clamp(n, r.min, r.max);
    } else {
      const mod = strength(c);
      if (!mod) return null;
      const add = mod.max ? r.max : mod.level === 'way' ? 10 : MODS[mod.level].lives;
      value = (old) => (mod.factor !== null ? clamp(Math.round(old * mod.factor), r.min, r.max) : clamp(old + add, r.min, r.max));
    }
    const patch: JsonPatch = coins.map(({ t, i }) => ({ op: t.points === undefined ? 'add' : 'replace', path: `/things/${i}/points`, value: value(t.points ?? r.default) }));
    const first = coins[0];
    return done('R52', c.game, patch, { n: value(first?.t.points ?? r.default) }, first?.t.id, { word: 'much', who: 'A coin', text: line('already-like-that') });
  },

  harder: (c) => {
    const mod = strength(c);
    if (!mod) return null;
    const harder = c.g.dir === 'harder';
    const id = harder ? 'R55' : 'R56';
    const patch: JsonPatch = [];
    c.game.things.forEach((t, i) => {
      if (t.kind === 'enemy' && t.move) patch.push(replace(`/things/${i}/move/speed`, scale(t.move.speed, harder, mod, RANGES.things.move.speed.min, RANGES.things.move.speed.max)));
    });
    patch.push(replace('/hero/lives', clamp(c.game.hero.lives + (harder ? -1 : 1), RANGES.hero.lives.min, RANGES.hero.lives.max)));
    return done(id, c.game, patch, {}, undefined, { word: harder ? 'hard' : 'easy', who: 'The game' });
  },

  time: (c) => {
    if (c.game.rules.win !== 'survive') return null;
    const mod = strength(c);
    if (!mod) return null;
    const r = RANGES.rules.seconds;
    const now = c.game.rules.seconds ?? r.default;
    const n = scale(now, c.g.dir !== 'shorter', mod, r.min, r.max);
    const op: JsonPatchOp = { op: c.game.rules.seconds === undefined ? 'add' : 'replace', path: '/rules/seconds', value: n };
    return done('R57', c.game, [op], { n }, undefined, { word: c.g.dir === 'shorter' ? 'short' : 'long', who: 'The game' });
  },

  night: (c) => {
    let colour = c.g.when === 'night' || c.g.when === 'dark' ? 'night' : 'sky';
    if (c.opts.alt) colour = colour === 'night' ? 'navy' : 'cream';
    return done('R58', c.game, [replace('/world/sky', colour)], { word: c.g.when === 'night' || c.g.when === 'dark' ? 'night' : 'day' }, undefined, { word: c.g.when ?? 'dark', text: line('already-like-that') });
  },

  start: (c) => {
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    if (t.type !== 'hero') return notFound('R59', t, c.game);
    const size = c.game.hero.size;
    const x = c.g.place === 'on the left' ? 40 : c.g.place === 'in the middle' ? Math.round((WORLD.width - size) / 2) : WORLD.width - size - 40;
    return done('R59', c.game, [replace('/hero/x', clamp(x, 0, WORLD.width - size))], { Name: c.game.hero.name, word: c.g.place ?? '' }, 'hero', { word: 'there', text: line('already-like-that') });
  },

  floaty: (c) => {
    if (c.g.t !== undefined) {
      const t = resolve(c.g.t, c.game, c.ctx);
      if (t.type === 'unknown') return notFound('R27', t, c.game);
    }
    const r = RANGES.world.gravity;
    const g = clamp(Math.round(c.game.world.gravity * (c.opts.alt ? 0.25 : 0.5)), r.min, r.max);
    return done('R27', c.game, [replace('/world/gravity', g)], { word: 'slower' }, undefined, { word: 'floaty', who: 'The game' });
  },

  gravity: (c) => {
    if (c.g.t !== undefined) {
      const t = resolve(c.g.t, c.game, c.ctx);
      if (t.type !== 'hero') return notFound('R27', t, c.game);
    }
    const mod = strength(c);
    if (!mod) return null;
    const up = c.g.dir !== 'weaker';
    const r = RANGES.world.gravity;
    return done('R27', c.game, [replace('/world/gravity', scale(c.game.world.gravity, up, mod, r.min, r.max))], { word: up ? 'faster' : 'slower' }, undefined, { word: PLAIN[c.g.dir ?? ''] ?? 'heavy', who: 'The game' });
  },

  'lives-more': (c) => livesBy(c, true, 'R24'),
  'lives-less': (c) => livesBy(c, false, 'R26'),

  'lives-n': (c) => {
    if (c.opts.alt) return null;
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    if (t.type !== 'hero') return notFound('R25', t, c.game);
    const n = parseNumber(c.g.n ?? '');
    if (n === null) return null;
    const lives = clamp(n, RANGES.hero.lives.min, RANGES.hero.lives.max);
    return done('R25', c.game, [replace('/hero/lives', lives)], { Name: c.game.hero.name, n: lives }, 'hero', { word: 'many', text: line('already-like-that') });
  },

  sky: (c) => {
    const colour = colourOf(c);
    if (colour === null) return null;
    return done('R13', c.game, [replace('/world/sky', colour)], { colour }, undefined, { word: colour, text: line('already-like-that') });
  },

  ground: (c) => {
    const colour = colourOf(c);
    if (colour === null) return null;
    return done('R14', c.game, [replace('/world/ground', colour)], { colour }, undefined, { word: colour, text: line('already-like-that') });
  },

  colour: (c) => {
    const colour = colourOf(c);
    if (colour === null) return null;
    return paint(c, resolve(c.g.t ?? '', c.game, c.ctx), colour, colour, 'R12', 'R15');
  },

  'same-colour': (c) => {
    if (c.opts.alt) return null;
    const from = resolve(c.g.t2 ?? '', c.game, c.ctx);
    const source = from.type === 'hero' ? c.game.hero.color
      : from.type === 'sky' ? c.game.world.sky
      : from.type === 'ground' ? c.game.world.ground
      : from.type === 'things' ? c.game.things[from.idx[0] ?? 0]?.color : undefined;
    if (source === undefined) return notFound('R18', from, c.game);
    return paint(c, resolve(c.g.t ?? '', c.game, c.ctx), source, source.startsWith('#') ? 'that colour' : source, 'R18', 'R18');
  },

  shade: (c) => {
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    const darker = c.g.dir === 'darker';
    const step = c.opts.alt ? 2 : 1;
    const shade = (colour: string): string => {
      const hex = toHex(colour) ?? '#888888';
      const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      const out = ch.map((v) => (darker ? Math.round(v * (1 - 0.2 * step)) : Math.round(v + (255 - v) * 0.2 * step)));
      return `#${out.map((v) => clamp(v, 0, 255).toString(16).padStart(2, '0')).join('')}`;
    };
    const word = c.g.dir ?? 'darker';
    const limit = { word: PLAIN[word] ?? word };
    if (t.type === 'hero') return done('R17', c.game, [replace('/hero/color', shade(c.game.hero.color))], { Name: c.game.hero.name, is: 'is', word }, 'hero', limit);
    if (t.type === 'sky') return done('R17', c.game, [replace('/world/sky', shade(c.game.world.sky))], { Name: 'The sky', is: 'is', word }, undefined, { ...limit, who: 'The sky' });
    if (t.type === 'ground') return done('R17', c.game, [replace('/world/ground', shade(c.game.world.ground))], { Name: 'The ground', is: 'is', word }, undefined, { ...limit, who: 'The ground' });
    if (t.type !== 'things') return notFound('R17', t, c.game);
    const label = thingLabel(c.game, t.idx, t.word);
    const patch = t.idx.map((i) => replace(`/things/${i}/color`, shade(c.game.things[i]?.color ?? '#888888')));
    return done('R17', c.game, patch, { ...label, word }, c.game.things[t.idx[0] ?? 0]?.id, { ...limit, who: label.Name });
  },

  shape: (c) => {
    if (c.opts.alt) return null;
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    const shape = c.g.shape ?? '';
    if (t.type === 'hero') return done('R19', c.game, [replace('/hero/shape', shape)], { Name: c.game.hero.name, word: shape }, 'hero', { word: shape, text: line('already-like-that') });
    if (t.type !== 'things') return notFound('R20', t, c.game);
    const label = thingLabel(c.game, t.idx, t.word);
    const patch = t.idx.map((i) => replace(`/things/${i}/shape`, shape));
    return done('R20', c.game, patch, { ...label, word: shape }, c.game.things[t.idx[0] ?? 0]?.id, { word: shape, text: line('already-like-that') });
  },

  stop: (c) => {
    if (c.opts.alt) return null;
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    if (t.type !== 'things') return notFound('R44', t, c.game);
    const patch: JsonPatch = t.idx.filter((i) => c.game.things[i]?.move !== undefined).map((i) => ({ op: 'remove', path: `/things/${i}/move` }));
    const label = thingLabel(c.game, t.idx, t.word);
    return done('R44', c.game, patch, label, c.game.things[t.idx[0] ?? 0]?.id, { word: 'still', who: label.Name });
  },

  move: (c) => moving(c, c.opts.alt ? 'updown' : 'side'),
  updown: (c) => moving(c, c.opts.alt ? 'side' : 'updown'),

  speed: (c) => {
    const word = c.g.dir ?? '';
    const up = isUp(word);
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    const mod = strength(c, word);
    if (!mod) return null;
    const plain = PLAIN[word] ?? (up ? 'fast' : 'slow');
    if (t.type === 'hero') {
      const r = RANGES.hero.speed;
      return done(up ? 'R07' : 'R08', c.game, [replace('/hero/speed', scale(c.game.hero.speed, up, mod, r.min, r.max))], { Name: c.game.hero.name }, 'hero', { word: plain });
    }
    if (t.type !== 'things') return notFound('R41', t, c.game);
    const r = RANGES.things.move.speed;
    const patch: JsonPatch = t.idx.map((i) => {
      const thing = c.game.things[i];
      if (thing?.move) return replace(`/things/${i}/move/speed`, scale(thing.move.speed, up, mod, r.min, r.max));
      return { op: 'add', path: `/things/${i}/move`, value: thing ? defaultMoveFor(thing) : { ...DEFAULT_MOVE } };
    });
    const label = thingLabel(c.game, t.idx, t.word);
    return done('R41', c.game, patch, { ...label, word: up ? 'faster' : 'slower' }, c.game.things[t.idx[0] ?? 0]?.id, { word: plain, who: label.Name });
  },

  size: (c) => {
    const word = c.g.dir ?? '';
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    if (t.type === 'hero') return heroSize(c, word);
    if (t.type !== 'things') return notFound('R45', t, c.game);
    const mod = strength(c, word);
    if (!mod) return null;
    const up = isUp(word);
    const patch: JsonPatch = [];
    for (const i of t.idx) {
      const thing = c.game.things[i];
      if (!thing) continue;
      const w = scale(thing.w, up, mod, RANGES.things.w.min, RANGES.things.w.max);
      const h = scale(thing.h, up, mod, RANGES.things.h.min, RANGES.things.h.max);
      patch.push(replace(`/things/${i}/w`, w), replace(`/things/${i}/h`, h), replace(`/things/${i}/y`, clamp(thing.y + thing.h - h, 0, WORLD.height - h)), replace(`/things/${i}/x`, clamp(thing.x, 0, WORLD.width - w)));
    }
    const label = thingLabel(c.game, t.idx, t.word);
    const grows = (mod.factor ?? (up ? 2 : 0.5)) >= 1;
    return done('R45', c.game, patch, { ...label, word: grows ? 'bigger' : 'smaller' }, c.game.things[t.idx[0] ?? 0]?.id, { word: PLAIN[word] ?? word, who: label.Name });
  },

  stretch: (c) => {
    const word = c.g.dir ?? '';
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    if (t.type !== 'things') return notFound('R46', t, c.game);
    const mod = strength(c, word);
    if (!mod) return null;
    const up = isUp(word);
    const wide = word === 'wider' || word === 'longer' || word === 'narrower';
    const patch: JsonPatch = [];
    for (const i of t.idx) {
      const thing = c.game.things[i];
      if (!thing) continue;
      if (wide) {
        const w = scale(thing.w, up, mod, RANGES.things.w.min, RANGES.things.w.max);
        patch.push(replace(`/things/${i}/w`, w), replace(`/things/${i}/x`, clamp(thing.x, 0, WORLD.width - w)));
      } else {
        const h = scale(thing.h, up, mod, RANGES.things.h.min, RANGES.things.h.max);
        patch.push(replace(`/things/${i}/h`, h), replace(`/things/${i}/y`, clamp(thing.y + thing.h - h, 0, WORLD.height - h)));
      }
    }
    const label = thingLabel(c.game, t.idx, t.word);
    return done('R46', c.game, patch, { ...label, word }, c.game.things[t.idx[0] ?? 0]?.id, { word: PLAIN[word] ?? word, who: label.Name });
  },

  nudge: (c) => nudge(c, c.g.dir ?? 'up'),

  jump: (c) => {
    const word = c.g.dir ?? '';
    const t = resolve(c.g.t ?? 'it', c.game, c.g.t === undefined ? {} : c.ctx);
    if (t.type !== 'hero') return notFound('R01', t, c.game);
    const mod = strength(c, word);
    if (!mod) return null;
    const up = isUp(word);
    const r = RANGES.hero.jump;
    return done(up ? 'R01' : 'R02', c.game, [replace('/hero/jump', scale(c.game.hero.jump, up, mod, r.min, r.max))], { Name: c.game.hero.name }, 'hero', { word: PLAIN[word] ?? word });
  },

  higher: (c) => {
    const word = c.g.dir ?? '';
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    if (t.type === 'hero') return word === 'jumpier' || word === 'bouncier' ? (HANDLERS.jump?.(c) ?? null) : null;
    return nudge(c, isUp(word) ? 'up' : 'down');
  },

  remove: (c) => {
    if (c.opts.alt) return null;
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    if (t.type !== 'things') return notFound('R38', t, c.game);
    const id = c.g.all !== undefined ? 'R39' : 'R38';
    const gone = new Set(t.idx);
    const left = c.game.things.filter((_, i) => !gone.has(i));
    const win = c.game.rules.win;
    if (win === 'reach-flag' && !left.some((x) => x.kind === 'flag')) return note('R40', 'needed', 'flag', c.game);
    if (win === 'collect-all' && !left.some((x) => x.kind === 'coin')) return note('R40', 'needed', 'coin', c.game);
    const patch: JsonPatch = [...t.idx].sort((a, b) => b - a).map((i) => ({ op: 'remove', path: `/things/${i}` }));
    return { ruleId: id, patch, summary: summaryOf(id, { word: t.word, is: t.idx.length > 1 ? 'are' : 'is' }), looks: false };
  },

  add: (c) => {
    const verb = c.g.verb;
    const count = c.g.count;
    if (verb === undefined && count === undefined) return null;
    const noun = Object.entries(NOUNS).find(([, words]) => words.includes(c.g.noun ?? ''))?.[0];
    if (noun === undefined) return null;
    const plural = (c.g.noun ?? '').endsWith('s');
    let n = 1;
    if (count === 'some') n = 3;
    else if (count === 'more') n = 2;
    else if (count !== undefined && !['a', 'an', 'another', 'one more'].includes(count)) {
      const parsed = parseNumber(count);
      if (parsed === null || parsed < 1 || parsed > 20) return null;
      n = parsed;
    }
    if (n === 1 && plural && count !== undefined && ['a', 'an', 'another'].includes(count)) return null;
    const adjs = (c.g.adj ?? '').trim().split(' ').filter((a) => a !== '');
    const extra = (c.g.extra ?? '').trim();
    let g = c.game;
    const patch: JsonPatch = [];
    let firstId: string | undefined;
    let kindWord = noun;
    for (let i = 0; i < n; i += 1) {
      const made = newThing(g, noun, adjs, extra, c.opts.alt && i === 0 ? 1 : 0, c.opts.alt);
      if (made === null) return null;
      if (made === 'no-room' || made === 'full') {
        if (patch.length === 0) return note(ADD_IDS[noun] ?? 'R32', made, noun, c.game);
        break;
      }
      const op: JsonPatchOp = { op: 'add', path: '/things/-', value: made.thing };
      patch.push(op);
      g = applyPatch(g, [op]);
      firstId ??= made.thing.id;
      kindWord = made.kindWord;
    }
    const base = NEW_THINGS[noun];
    const friendly = adjs.some((a) => DATA.friendWords.includes(a));
    const id = patch.length > 1 ? 'R29' : base?.creature ? (friendly ? 'R33' : 'R32') : ADD_IDS[noun] ?? 'R32';
    return { ruleId: id, patch, summary: summaryOf(id, { kind: kindWord, n: patch.length }), looks: false, ...(firstId !== undefined ? { target: firstId } : {}) };
  },
};

function livesBy(c: Call, up: boolean, id: string): Part | null {
  if (c.g.t !== undefined) {
    const t = resolve(c.g.t, c.game, c.ctx);
    if (t.type !== 'hero') return notFound(id, t, c.game);
  }
  const mod = strength(c);
  if (!mod) return null;
  const r = RANGES.hero.lives;
  const now = c.game.hero.lives;
  let lives: number;
  if (mod.max || mod.level === 'way') lives = up ? r.max : r.min;
  else if (mod.factor !== null) lives = Math.round(now * mod.factor);
  else lives = now + (up ? 1 : -1) * MODS[mod.level].lives;
  lives = clamp(lives, r.min, r.max);
  return done(id, c.game, [replace('/hero/lives', lives)], { Name: c.game.hero.name, n: lives }, 'hero', { word: up ? 'many' : 'few', text: up ? `${c.game.hero.name} already has the most lives.` : `${c.game.hero.name} needs one life to play.` });
}

function paint(c: Call, t: Target, value: string, colourWordSaid: string, heroId: string, thingId: string): Part | null {
  const limit = { word: colourWordSaid, text: line('already-like-that') };
  if (t.type === 'hero') return done(heroId, c.game, [replace('/hero/color', value)], { Name: c.game.hero.name, is: 'is', colour: colourWordSaid }, 'hero', limit);
  if (t.type === 'sky') return done(heroId === 'R18' ? 'R18' : 'R13', c.game, [replace('/world/sky', value)], { Name: 'The sky', is: 'is', colour: colourWordSaid }, undefined, limit);
  if (t.type === 'ground') return done(heroId === 'R18' ? 'R18' : 'R14', c.game, [replace('/world/ground', value)], { Name: 'The ground', is: 'is', colour: colourWordSaid }, undefined, limit);
  if (t.type !== 'things') return notFound(thingId, t, c.game);
  const label = thingLabel(c.game, t.idx, t.word);
  return done(thingId, c.game, t.idx.map((i) => replace(`/things/${i}/color`, value)), { ...label, colour: colourWordSaid }, c.game.things[t.idx[0] ?? 0]?.id, limit);
}

function moving(c: Call, way: 'side' | 'updown'): Part | null {
  const t = resolve(c.g.t ?? '', c.game, c.ctx);
  const id = way === 'side' ? 'R42' : 'R43';
  if (t.type !== 'things') return notFound(id, t, c.game);
  const patch: JsonPatch = [];
  for (const i of t.idx) {
    const thing = c.game.things[i];
    if (!thing) continue;
    const speed = thing.move?.speed ?? DEFAULT_MOVE.speed;
    const want: ThingMove = cutRange(thing, way === 'side' ? { dx: 1, dy: 0, range: DEFAULT_MOVE.range, speed } : { dx: 0, dy: -1, range: DEFAULT_MOVE.range, speed });
    if (thing.move && ((way === 'side' && thing.move.dx !== 0 && thing.move.dy === 0) || (way === 'updown' && thing.move.dy !== 0 && thing.move.dx === 0))) continue;
    patch.push({ op: thing.move ? 'replace' : 'add', path: `/things/${i}/move`, value: want });
  }
  const label = thingLabel(c.game, t.idx, t.word);
  return done(id, c.game, patch, label, c.game.things[t.idx[0] ?? 0]?.id, { word: 'moving', text: line('already-like-that') });
}

function nudge(c: Call, dir: string): Part | null {
  const t = resolve(c.g.t ?? '', c.game, c.ctx);
  if (t.type !== 'things') return notFound('R47', t, c.game);
  const mod = strength(c);
  if (!mod) return null;
  const px = mod.max ? 1000 : mod.factor !== null ? Math.round(MODS.none.px * mod.factor) : MODS[mod.level].px;
  const patch: JsonPatch = [];
  for (const i of t.idx) {
    const thing = c.game.things[i];
    if (!thing) continue;
    if (dir === 'up') patch.push(replace(`/things/${i}/y`, clamp(thing.y - px, 0, WORLD.height - thing.h)));
    else if (dir === 'down') patch.push(replace(`/things/${i}/y`, clamp(thing.y + px, 0, Math.max(thing.y, WORLD.groundY - thing.h))));
    else if (dir === 'left') patch.push(replace(`/things/${i}/x`, clamp(thing.x - px, 0, WORLD.width - thing.w)));
    else patch.push(replace(`/things/${i}/x`, clamp(thing.x + px, 0, WORLD.width - thing.w)));
  }
  const label = thingLabel(c.game, t.idx, t.word);
  return done('R47', c.game, patch, { ...label, word: dir }, c.game.things[t.idx[0] ?? 0]?.id, { word: PLAIN[dir] ?? dir, who: label.Name });
}

// ---- reading a sentence ----------------------------------------------------------------------

function tryPart(n: string, original: string, game: Game, ctx: RuleCtx, opts: Opts): Part | null {
  const plain = plainWords(n);
  const { text, mod } = takeModifier(plain);
  for (const p of PATTERNS) {
    const m = p.re.exec(p.raw ? plain : text);
    if (!m) continue;
    const g: Groups = m.groups ?? {};
    if ([g.t, g.t2].some((t) => t !== undefined && / (and|then) /u.test(` ${t} `))) continue;
    const handler = HANDLERS[p.do];
    const part = handler ? handler({ g, game, ctx, mod, opts, original }) : null;
    if (part) return part;
  }
  return null;
}

function splitParts(n: string): string[] {
  return n.split(/,? (?:and then|and|then) /u).map((p) => p.trim()).filter((p) => p !== '');
}

function originalPart(original: string, index: number, count: number): string {
  if (count === 1) return original;
  const pieces = original.split(/,?\s+(?:and then|and|then)\s+/iu);
  return pieces.length === count ? (pieces[index] ?? original) : original;
}

function read(sentence: string, game: Game, ctx: RuleCtx, opts: Opts): RuleResult | null {
  const n = normalise(sentence);
  if (n === '') return null;
  const keep = { sentence, ...(ctx.lastTarget !== undefined ? { lastTarget: ctx.lastTarget } : {}) };

  let parts: Part[] | null = null;
  const whole = tryPart(n, sentence, game, ctx, opts);
  if (whole) parts = [whole];
  else {
    const pieces = splitParts(n);
    if (pieces.length < 2 || pieces.length > 3) return null;
    if (opts.alt) return null;
    parts = [];
    let g = game;
    let c = ctx;
    for (const [i, piece] of pieces.entries()) {
      const original = originalPart(sentence, i, pieces.length);
      const part = tryPart(piece, original, g, c, opts)
        ?? (i > 0 ? tryPart(`make it ${piece}`, original, g, c, opts) ?? tryPart(`make ${piece}`, original, g, c, opts) : null);
      if (!part) return null;
      parts.push(part);
      if (part.patch.length > 0) g = applyPatch(g, part.patch);
      if (part.target !== undefined) c = { lastTarget: part.target };
    }
  }

  const made = parts.filter((p) => p.note === undefined);
  if (made.length === 0) {
    const first = parts[0];
    if (!first) return null;
    return { ruleId: first.ruleId, patch: [], summary: '', looks: false, ...(first.note ? { note: first.note } : {}), ...(first.childText !== undefined ? { childText: first.childText } : {}), ...keep };
  }
  const patch = made.flatMap((p) => p.patch);
  const before = checkGame(game);
  if (before.ok) {
    let after: Game;
    try { after = applyPatch(game, patch); } catch { return null; }
    if (!checkGame(after).ok) return null;
  }
  const target = [...made].reverse().find((p) => p.target !== undefined)?.target;
  return {
    ruleId: made.map((p) => p.ruleId).join('+'),
    patch,
    summary: made.map((p) => p.summary).join(' '),
    looks: made.every((p) => p.looks),
    ...(target !== undefined ? { target } : {}),
    ...keep,
  };
}

/** Reads a sentence against the shapes. A patch, a note that says why nothing was done, or null. */
export function rulePath(sentence: string, game: Game, ctx: RuleCtx = {}): RuleResult | null {
  return read(sentence, game, ctx, { alt: false });
}

/**
 * The rule path's own second way for "a different way": the same change one strength up,
 * the colour's partner, the next free place, or the other direction. Null when there is none.
 */
export function alternative(result: RuleResult, game: Game): RuleResult | null {
  if (result.note !== undefined || result.ruleId.includes('+')) return null;
  const alt = SHAPE_ROWS[result.ruleId]?.alt;
  if (alt === undefined || alt === null) return null;
  const other = read(result.sentence, game, result.lastTarget !== undefined ? { lastTarget: result.lastTarget } : {}, { alt: true });
  if (!other || other.note !== undefined || JSON.stringify(other.patch) === JSON.stringify(result.patch)) return null;
  return other;
}

/** 'hero' or a thing's id for a word a child used ("the baddie", "my cat"); null when the game has no such thing. */
export function targetId(phrase: string, game: Game, ctx: RuleCtx = {}): string | null {
  const t = resolve(phrase.toLowerCase().trim(), game, ctx);
  if (t.type === 'hero') return 'hero';
  if (t.type === 'things') return game.things[t.idx[0] ?? -1]?.id ?? null;
  return null;
}
