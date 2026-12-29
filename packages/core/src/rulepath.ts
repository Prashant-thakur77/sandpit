// The rule path: the sentence shapes children ask for most, turned into a JSON patch by plain code.
// Source: the builder spec sections 4.1 and 4.2. The shapes, word lists, slots and
// summaries are data in data/sentence-rules.json. Returns null when no shape matches, so the
// sentence goes on to the quick path. The shapes for weather, scenes, signs, timers, goals,
// the pace of a game and sound are data in data/sentence-rules-more.json. A sentence with two
// meanings gives a choice (a review), never a guess.
import { errorText, line } from './childwords.js';
import { RANGES, SENTENCE_RULES, SENTENCE_RULES_MORE } from './data.js';
import { filterOk } from './filter.js';
import { COLOR_NAMES, SHAPES, SPOKEN_COLORS, WORLD, checkGame, clamp, colorPartner, colorWord, toHex } from './game.js';
import { applyPatch, sameGame } from './patch.js';
import { NUMBER_PATTERN, capitalise, normalise, parseNumber, plainWords } from './text.js';
import type { Game, GameMode, JsonPatch, JsonPatchOp, Shape, SoundName, Thing, ThingKind, ThingMove } from './types.js';

export type RuleNote = 'at-limit' | 'no-room' | 'not-found' | 'needed' | 'full' | 'unclear';

/** A choice for the child: the question and what each button says back. */
export interface RuleReview { question: string; options: { label: string; say: string }[] }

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
  /** Set when the sentence has more than one meaning. `note` is then 'unclear' and nothing is changed. */
  review?: RuleReview;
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
  review?: RuleReview;
}

type Target =
  | { type: 'hero' }
  | { type: 'things'; idx: number[]; word: string }
  | { type: 'sky' }
  | { type: 'ground' }
  | { type: 'unknown'; word: string; known: boolean };

interface ShapeRow { shape: string; example: string; summary?: string; looks?: boolean; alt?: string | null; sameAs?: string; note?: string; template?: string }
interface NewThing { kind: string; shape: string; color: string; w: number; h: number; points?: number; where: string; letter: string; moves?: boolean; creature?: string; updown?: boolean }

const DATA = SENTENCE_RULES;
const MORE = SENTENCE_RULES_MORE;
const SHAPE_ROWS: Readonly<Record<string, ShapeRow>> = { ...DATA.shapes, ...(MORE.shapes as Record<string, ShapeRow>) };
const NEW_THINGS: Readonly<Record<string, NewThing>> = { ...DATA.newThings, ...(MORE.newThings as Record<string, NewThing>) };
const NOUNS: Readonly<Record<string, string[]>> = { ...DATA.nouns, ...MORE.nouns };
const KIND_WORDS: Readonly<Record<string, string[]>> = { ...DATA.kindWords, ...MORE.kindWords };
const MORE_NOUNS: ReadonlySet<string> = new Set(Object.keys(MORE.newThings));
const COUNT_WORDS: Readonly<Record<string, number>> = MORE.countWords;
const MISSPELT: Readonly<Record<string, string>> = MORE.misspellings;
const SCENE_WORDS: Readonly<Record<string, string>> = MORE.sceneWords;
const WEATHER_WORDS: Readonly<Record<string, string>> = MORE.weatherWords;
const TUNE_WORDS: Readonly<Record<string, string>> = MORE.tuneWords;
const SOUND_WORDS: Readonly<Record<string, string>> = MORE.soundWords;
const TEXTS: Readonly<Record<string, string>> = MORE.texts;
const byLength = (words: readonly string[]): string => [...words].sort((a, b) => b.length - a.length).join('|');
const PLAIN: Readonly<Record<string, string>> = DATA.plainWords;
const MODS = DATA.modifiers;
const DEFAULT_MOVE: ThingMove = DATA.defaultMove;

const COLOR_WORDS = [...Object.keys(SPOKEN_COLORS), ...COLOR_NAMES].sort((a, b) => b.length - a.length);
const ALL_NOUNS = Object.values(NOUNS).flat().sort((a, b) => b.length - a.length);
const ADJ_WORDS = [...DATA.foeWords, ...DATA.friendWords, ...COLOR_WORDS];

function expand(re: string): RegExp {
  const holes: Record<string, string> = {
    ...DATA.placeholders,
    ...MORE.placeholders,
    SCENE: byLength(Object.keys(SCENE_WORDS)),
    TUNE: byLength(Object.keys(TUNE_WORDS)),
    SOUNDWORD: byLength(Object.keys(SOUND_WORDS)),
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

// The newer shapes are tried first: they are narrower, and each one that does not fit hands on.
const PATTERNS = [...MORE.patterns, ...DATA.patterns].map((p) => ({ do: p.do, raw: (p as { raw?: boolean }).raw === true, re: expand(p.re) }));
const LEAD_INS = MORE.leadIns.map((l) => ({ re: new RegExp(l.re, 'u'), to: l.to }));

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
  let text = n.replace(LOTS_OF_RE, 'many');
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
  if (MORE.heroWords.includes(word) || MORE.heroWords.includes(phrase.trim())) return { type: 'hero' };
  if (word === 'it' || word === 'him' || word === 'her' || word === 'them' || Object.hasOwn(MORE.pronouns, word)) {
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
  return t.name?.toLowerCase() ?? (t.kind === 'decor' ? t.shape : t.kind === 'enemy' ? 'baddie' : t.kind === 'pit' ? 'hole' : t.kind === 'bouncer' ? 'ball' : t.kind);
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
  const pairs = (list: readonly (readonly number[])[]): { x: number; y: number }[] => list.map(([x, y]) => ({ x: x ?? 0, y: y ?? 0 }));
  if (where === 'platform') slots = s.platform.map(([x, y]) => ({ x: x ?? 0, y: y ?? 0 }));
  else if (where === 'sky') slots = s.sky.map(([x, y]) => ({ x: x ?? 0, y: y ?? 0 }));
  else if (where === 'drop') slots = pairs(MORE.slots.drop);
  else if (where === 'high') slots = pairs(MORE.slots.high);
  else if (where === 'ball') slots = pairs(MORE.slots.ball);
  else if (where === 'pit') slots = s.ground.map((x) => ({ x, y: WORLD.groundY }));
  else if (where === 'runner') slots = MORE.slots.runner.map((x) => ({ x, y: WORLD.groundY - h - (floats ? s.coinFloat : 0) }));
  else {
    const xs = fromEnd ? [...s.ground].sort((a, b) => b - a) : s.ground;
    slots = xs.map((x) => ({ x, y: WORLD.groundY - h - (floats ? s.coinFloat : 0) }));
  }
  const hero = { x: game.hero.x, y: game.hero.y, w: game.hero.size, h: game.hero.size };
  return slots.filter((p) => {
    const grown = { x: p.x - s.margin, y: p.y - s.margin, w: w + 2 * s.margin, h: h + 2 * s.margin };
    return p.x + w <= WORLD.width && p.y >= 0 && p.y + h <= WORLD.height && !boxOverlap(grown, hero) && !game.things.some((t) => boxOverlap(grown, t));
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
function saidWords(original: string, count: number, skip = 0): string {
  const tokens = original.trim().replace(/[ ,]*\bplease[.!?]*$/iu, '').replace(/[.!?,;:"\u201c\u201d]+$/u, '').split(/\s+/u);
  // `skip` words at the end are not part of the name ("say well done when I win").
  let drop = skip;
  while (drop > 0 && tokens.length > 0) {
    const token = tokens.pop() ?? '';
    drop -= Math.max(1, plainWords(normalise(token)).split(' ').filter((w) => w !== '').length);
  }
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
  const mode = game.mode;
  const modeKinds: Readonly<Record<string, Record<string, string>>> = MORE.modeKinds;
  const swap = mode ? modeKinds[mode]?.[noun] : undefined;
  // In a bounce game "a ball" is the ball you bounce.
  const base = swap === 'bouncer' ? NEW_THINGS.bouncer : NEW_THINGS[noun];
  if (!base) return null;
  if (game.things.length >= RANGES.things.max) return 'full';
  const foe = adjs.some((a) => DATA.foeWords.includes(a));
  const friend = adjs.some((a) => DATA.friendWords.includes(a));
  let kind = base.kind as ThingKind;
  let letter = base.letter;
  if (swap === 'enemy') { kind = 'enemy'; letter = 'b'; }
  // In a bounce game the stars are what the ball hits for points.
  if (swap === 'coin') { kind = 'coin'; letter = 'c'; }
  let w = base.w;
  let h = base.h;
  if (base.creature === 'friend' && foe) { kind = 'enemy'; letter = 'b'; w = 32; h = 32; }
  if (base.creature === 'foe' && friend) { kind = 'decor'; letter = 'd'; if (base.shape !== 'dragon') { w = 40; h = 40; } }
  const colourAdj = adjs.map((a) => colorWord(a)).find((a) => a !== null && a !== undefined);
  let where = base.where;
  const drops = kind === 'coin' || kind === 'enemy' || kind === 'spike';
  if (mode === 'runner' && where === 'ground') where = 'runner';
  else if (mode === 'catcher' && drops) where = 'drop';
  else if (mode === 'bounce' && kind === 'coin') where = 'high';
  const slots = freeSlots(game, where, w, h, kind === 'coin', extra === 'at the end');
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
  // In a runner the world carries things along and in a catcher they fall, so a baddie there needs no walk of its own.
  const walks = kind === 'enemy' && mode !== 'runner' && mode !== 'catcher';
  const upDown = base.updown === true || extra.includes('up and down');
  if (kind !== 'pit' && kind !== 'bouncer' && (walks || extra.startsWith('that') || base.updown === true)) {
    thing.move = upDown || (alt && kind === 'enemy') ? cutRange(thing, { dx: 0, dy: -1, range: DEFAULT_MOVE.range, speed: DEFAULT_MOVE.speed }) : defaultMoveFor(thing);
    if (thing.move.range <= 0) delete thing.move;
  }
  if (base.points !== undefined && kind === 'coin') thing.points = base.points;
  else if (swap === 'coin') thing.points = RANGES.things.points.default;
  const newer = MORE_NOUNS.has(noun) || swap !== undefined;
  const kindWord = swap === 'bouncer' ? 'ball' : newer ? (noun === 'pit' ? 'hole' : noun) : kind === 'enemy' && !base.creature ? 'baddie' : base.creature || kind === 'decor' ? base.shape : kind;
  return { thing, kindWord };
}

const ADD_IDS: Readonly<Record<string, string>> = { coin: 'R28', platform: 'R30', enemy: 'R31', spike: 'R34', flag: 'R37', tree: 'R35', cloud: 'R36', star: 'R36', bird: 'R36', ...MORE.addIds };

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
    if (c.game.rules.win !== 'survive') return timerBy(c);
    const mod = strength(c);
    if (!mod) return null;
    const r = RANGES.rules.seconds;
    const now = c.game.rules.seconds ?? r.default;
    const down = c.g.dir === 'shorter' || c.g.dir === 'less';
    const n = scale(now, !down, mod, r.min, r.max);
    const op: JsonPatchOp = { op: c.game.rules.seconds === undefined ? 'add' : 'replace', path: '/rules/seconds', value: n };
    return done('R57', c.game, [op], { n }, undefined, { word: down ? 'short' : 'long', who: 'The game' });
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
    if (c.g.t !== undefined) {
      const t = resolve(c.g.t, c.game, c.ctx);
      if (t.type !== 'hero') return notFound('R25', t, c.game);
    }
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
    const turned = done('R20', c.game, patch, { ...label, word: shape }, c.game.things[t.idx[0] ?? 0]?.id, { word: shape, text: line('already-like-that') });
    // More than one: "The coins are gems now."
    if (t.idx.length > 1 && turned.note === undefined) turned.summary = `${label.Name} are ${NOUNS[shape]?.[0] ?? `${shape}s`} now.`;
    return turned;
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
    if (noun === 'sign') return reviewPart('sign', c.game);
    let n = 1;
    if (count !== undefined && Object.hasOwn(COUNT_WORDS, count)) n = COUNT_WORDS[count] ?? 1;
    else if (count !== undefined && !['a', 'an', 'another', 'one more'].includes(count)) {
      const parsed = parseNumber(count.replace(/ more$/u, ''));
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
    const first = patch[0]?.value as Thing | undefined;
    const newer = MORE_NOUNS.has(noun) || kindWord !== noun;
    const id = patch.length > 1 ? 'R29'
      : first?.kind === 'bouncer' ? 'R65'
      : first?.move !== undefined && first.kind === 'platform' ? 'R64'
      : MORE_NOUNS.has(noun) ? ADD_IDS[noun] ?? 'R62'
      : base?.creature ? (friendly ? 'R33' : 'R32') : ADD_IDS[noun] ?? 'R32';
    // The newer nouns keep their own plural ("snowmen", "bunnies").
    const many = MORE_NOUNS.has(noun) && kindWord !== 'ball' ? (NOUNS[noun]?.[0] ?? `${kindWord}s`) : `${kindWord}s`;
    const summary = patch.length > 1 && newer
      ? fill((SHAPE_ROWS.R29?.summary ?? '').replace('{kind}s', '{many}'), { many, n: patch.length })
      : summaryOf(id, { kind: kindWord, n: patch.length });
    return { ruleId: id, patch, summary, looks: false, ...(firstId !== undefined ? { target: firstId } : {}) };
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

// ---- weather, scenes, signs, timers, goals, pace and sound --------------------------------------

/** A choice instead of a guess. The words and the buttons come from the data file. */
function reviewPart(key: keyof typeof MORE.reviews, game: Game, vars: Record<string, string> = {}): Part {
  const row = MORE.reviews[key];
  const all = { Name: game.hero.name, name: game.hero.name.toLowerCase(), ...vars };
  const review: RuleReview = {
    question: fill(row.question, all),
    options: row.options.map((o) => ({ label: fill(o.label, all), say: fill(o.say, all) })),
  };
  const says = review.options.map((o) => `"${o.say}"`);
  const list = says.length > 1 ? `${says.slice(0, -1).join(', ')} ${TEXTS.or} ${says[says.length - 1] ?? ''}` : says.join('');
  return { ruleId: 'R84', patch: [], summary: '', looks: false, note: 'unclear', childText: `${review.question} ${TEXTS.say} ${list}.`, review };
}

function textNote(ruleId: string, key: string, game: Game, vars: Record<string, string | number> = {}): Part {
  return note(ruleId, 'at-limit', '', game, undefined, fill(TEXTS[key] ?? line('already-like-that'), vars));
}

/** An optional setting is added when it is not there yet and replaced when it is. */
function put(path: string, has: boolean, value: unknown): JsonPatchOp {
  return { op: has ? 'replace' : 'add', path, value };
}

const already = (): { word: string; text: string } => ({ word: 'that', text: line('already-like-that') });

interface AudioSet { on?: boolean; music?: boolean; tune?: string; pitch?: Record<string, number> }

function audioOps(game: Game, set: AudioSet): JsonPatch {
  const audio = game.audio;
  if (!audio) return [{ op: 'add', path: '/audio', value: set }];
  const ops: JsonPatch = [];
  if (set.on !== undefined) ops.push(put('/audio/on', audio.on !== undefined, set.on));
  if (set.music !== undefined) ops.push(put('/audio/music', audio.music !== undefined, set.music));
  if (set.tune !== undefined) ops.push(put('/audio/tune', audio.tune !== undefined, set.tune));
  if (set.pitch) {
    if (!audio.pitch) ops.push({ op: 'add', path: '/audio/pitch', value: set.pitch });
    else for (const [name, value] of Object.entries(set.pitch)) ops.push(put(`/audio/pitch/${name}`, audio.pitch[name as SoundName] !== undefined, value));
  }
  return ops;
}

const soundIsOn = (game: Game): boolean => game.audio?.on !== false;
const musicIsOn = (game: Game): boolean => soundIsOn(game) && game.audio?.music === true;

function soundSwitch(c: Call, on: boolean): Part | null {
  if (c.opts.alt) return null;
  if (soundIsOn(c.game) === on) return textNote('R80', 'already', c.game);
  return done('R80', c.game, audioOps(c.game, { on }), { word: on ? 'The sound is on now.' : 'The sound is off now.' }, undefined, already());
}

function musicSwitch(c: Call, on: boolean): Part | null {
  if (c.opts.alt) return null;
  if (musicIsOn(c.game) === on) return textNote('R81', 'already', c.game);
  // Music needs the sound to be on.
  const set: AudioSet = on ? { ...(soundIsOn(c.game) ? {} : { on: true }), music: true } : { music: false };
  return done('R81', c.game, audioOps(c.game, set), { word: on ? 'The music is on now.' : 'The music is off now.' }, undefined, already());
}

function pitchBy(c: Call, names: SoundName[], who: string): Part | null {
  const word = c.g.dir ?? '';
  const up = MORE.pitchWords.up.includes(word);
  const mod = strength(c);
  if (!mod) return null;
  const r = RANGES.audio.pitch;
  const f = mod.max ? null : mod.factor ?? (up ? MODS[mod.level].up : MODS[mod.level].down);
  const pitch: Record<string, number> = {};
  let changed = false;
  for (const name of names) {
    const now = c.game.audio?.pitch?.[name] ?? r.default;
    const next = f === null ? (up ? r.max : r.min) : clamp(Math.round(now * f * 100) / 100, r.min, r.max);
    if (next !== now) changed = true;
    pitch[name] = next;
  }
  if (!changed) return note('R83', 'at-limit', up ? 'high' : 'low', c.game, who);
  return done('R83', c.game, audioOps(c.game, { pitch }), { Name: who, word: up ? (names.length > 1 ? 'are higher' : 'is higher') : (names.length > 1 ? 'are lower' : 'is lower') }, undefined, { word: up ? 'high' : 'low', who });
}

function paceBy(c: Call, word: string): Part | null {
  const mode = c.game.mode;
  if (!mode) return null;
  const mod = strength(c, word);
  if (!mod) return null;
  const up = isUp(word);
  const r = RANGES.world.pace;
  const now = c.game.world.pace ?? r[mode];
  const pace = scale(now, up, mod, r.min, r.max);
  if (pace === now) return note('R78', 'at-limit', up ? 'fast' : 'slow', c.game, 'The game');
  return done('R78', c.game, [put('/world/pace', c.game.world.pace !== undefined, pace)], { word: up ? 'faster' : 'slower' }, undefined, { word: up ? 'fast' : 'slow', who: 'The game' });
}

function timerBy(c: Call): Part | null {
  const now = c.game.rules.timer;
  if (now === undefined) return null;
  const mod = strength(c);
  if (!mod) return null;
  const down = c.g.dir === 'shorter' || c.g.dir === 'less';
  const r = RANGES.rules.timer;
  const n = scale(now, !down, mod, r.min, r.max);
  return done('R74', c.game, [replace('/rules/timer', n)], { n }, undefined, { word: down ? 'short' : 'long', who: 'The timer' });
}

function gravityBy(c: Call, word: string): Part | null {
  const words = MORE.gravityWords;
  const r = RANGES.world.gravity;
  if (words.none.includes(word)) {
    return done('R27', c.game, [replace('/world/gravity', r.min)], { word: 'slower' }, undefined, { word: 'floaty', who: 'The game' });
  }
  const up = words.up.includes(word);
  if (!up && !words.down.includes(word)) return null;
  const mod = strength(c);
  if (!mod) return null;
  return done('R27', c.game, [replace('/world/gravity', scale(c.game.world.gravity, up, mod, r.min, r.max))], { word: up ? 'faster' : 'slower' }, undefined, { word: up ? 'heavy' : 'floaty', who: 'The game' });
}

function message(c: Call, which: 'win' | 'lose', skip: number): Part | null {
  const words = saidWords(c.original, countWords(c.g.name ?? ''), skip);
  if (!goodName(words, RANGES.text.max)) return null;
  const id = which === 'win' ? 'R53' : 'R54';
  return done(id, c.game, [replace(`/text/${which}`, words)], { New: words }, undefined, { word: 'said', text: line('already-like-that') });
}

/** Takes things away, unless the game is won with them. */
function takeAway(c: Call, id: string, idx: number[], word: string, vars: Record<string, string | number>): Part {
  const gone = new Set(idx);
  const left = c.game.things.filter((_, i) => !gone.has(i));
  const win = c.game.rules.win;
  if (win === 'reach-flag' && !left.some((x) => x.kind === 'flag')) return note('R40', 'needed', 'flag', c.game);
  if (win === 'collect-all' && !left.some((x) => x.kind === 'coin')) return note('R40', 'needed', 'coin', c.game);
  const patch: JsonPatch = [...idx].sort((a, b) => b - a).map((i) => ({ op: 'remove', path: `/things/${i}` }));
  return { ruleId: id, patch, summary: summaryOf(id, { word, ...vars }), looks: false };
}

function nounOf(word: string): string | undefined {
  const forms = singular(word);
  return Object.entries(NOUNS).find(([, words]) => forms.some((f) => words.includes(f)))?.[0];
}

/** "... says hi and make it rain" is two changes, not a long message: the sentence is read in parts instead. */
const SECOND_CHANGE = / (?:and|then) (?:make|add|put|turn|give|change|set|remove|play|stop|let|call|paint|move) /u;

const MORE_HANDLERS: Readonly<Record<string, Handler>> = {
  'sign-add': (c) => {
    if (c.opts.alt || SECOND_CHANGE.test(` ${c.g.name ?? ''} `)) return null;
    const words = saidWords(c.original, countWords(c.g.name ?? ''));
    if (!goodName(words, RANGES.things.textMax)) return null;
    const made = newThing(c.game, 'sign', [], '', 0, false);
    if (made === null) return null;
    if (made === 'no-room' || made === 'full') return note('R67', made, 'sign', c.game);
    made.thing.text = words;
    return { ruleId: 'R67', patch: [{ op: 'add', path: '/things/-', value: made.thing }], summary: summaryOf('R67', { New: words }), looks: looksOf('R67'), target: made.thing.id };
  },

  'sign-say': (c) => {
    if (c.opts.alt || SECOND_CHANGE.test(` ${c.g.name ?? ''} `)) return null;
    const words = saidWords(c.original, countWords(c.g.name ?? ''));
    if (!goodName(words, RANGES.things.textMax)) return null;
    const signs = c.game.things.map((t, i) => ({ t, i })).filter((e) => e.t.shape === 'sign');
    if (signs.length === 0) return textNote('R68', 'no-sign', c.game);
    const one = signs.length === 1 ? signs[0] : signs.find((e) => e.t.id === c.ctx.lastTarget);
    if (!one) return { ...textNote('R68', 'many-signs', c.game), note: 'unclear' };
    return done('R68', c.game, [put(`/things/${one.i}/text`, one.t.text !== undefined, words)], { New: words }, one.t.id, already());
  },

  'sign-ask': (c) => reviewPart('sign', c.game),
  'say-win-tail': (c) => message(c, 'win', 3),
  'say-lose-tail': (c) => message(c, 'lose', 3),

  weather: (c) => {
    if (c.opts.alt) return null;
    const kind = WEATHER_WORDS[c.g.w ?? ''];
    if (kind === undefined) return null;
    const look = (MORE.weatherLook as Record<string, { word: string; sky?: string }>)[kind];
    const patch: JsonPatch = [put('/world/weather', c.game.world.weather !== undefined, kind)];
    if (look?.sky !== undefined) patch.push(replace('/world/sky', look.sky));
    return done('R66', c.game, patch, { word: look?.word ?? kind }, undefined, already());
  },

  'weather-snowy': (c) => reviewPart('snowy', c.game),
  'weather-ask': (c) => reviewPart('weather', c.game),

  'weather-off': (c) => {
    if (c.opts.alt) return null;
    if (c.game.world.weather === undefined) return textNote('R69', 'already', c.game);
    return { ruleId: 'R69', patch: [{ op: 'remove', path: '/world/weather' }], summary: summaryOf('R69', {}), looks: looksOf('R69') };
  },

  scene: (c) => {
    if (c.opts.alt) return null;
    const scene = SCENE_WORDS[c.g.scene ?? ''];
    if (scene === undefined) return null;
    const look = (MORE.sceneLook as Record<string, { sky: string; ground: string; word: string }>)[scene];
    if (!look) return null;
    const patch: JsonPatch = [put('/world/scene', c.game.world.scene !== undefined, scene), replace('/world/sky', look.sky), replace('/world/ground', look.ground)];
    return done('R70', c.game, patch, { word: look.word }, undefined, already());
  },

  'scene-off': (c) => {
    if (c.opts.alt) return null;
    if (c.game.world.scene === undefined) return textNote('R71', 'already', c.game);
    return { ruleId: 'R71', patch: [{ op: 'remove', path: '/world/scene' }], summary: summaryOf('R71', {}), looks: looksOf('R71') };
  },

  'scene-ask': (c) => reviewPart('scene', c.game),

  'timer-set': (c) => {
    if (c.opts.alt) return null;
    const said = parseNumber(c.g.n ?? '');
    if (said === null) return null;
    if (c.game.rules.win === 'survive') return textNote('R72', 'survive-timer', c.game);
    const r = RANGES.rules.timer;
    const n = clamp((c.g.unit ?? '').startsWith('m') ? said * 60 : said, r.min, r.max);
    return done('R72', c.game, [put('/rules/timer', c.game.rules.timer !== undefined, n)], { n }, undefined, already());
  },

  'timer-ask': (c) => (c.game.rules.win === 'survive' ? textNote('R72', 'survive-timer', c.game) : reviewPart('timer', c.game)),

  'timer-off': (c) => {
    if (c.opts.alt) return null;
    if (c.game.rules.timer === undefined) return textNote('R73', 'no-timer', c.game);
    return { ruleId: 'R73', patch: [{ op: 'remove', path: '/rules/timer' }], summary: summaryOf('R73', {}), looks: false };
  },

  'gravity-word': (c) => gravityBy(c, c.g.gw ?? ''),

  fall: (c) => {
    const word = c.g.gw ?? '';
    // In a catcher "things fall faster" is the pace of the game.
    if (c.game.mode === 'catcher') return paceBy(c, word.replace(/ly$/u, ''));
    if (c.g.t !== undefined) {
      const t = resolve(c.g.t, c.game, c.ctx);
      if (t.type !== 'hero') return notFound('R27', t, c.game);
    }
    return gravityBy(c, word);
  },

  pace: (c) => paceBy(c, c.g.dir ?? ''),
  'pace-ball': (c) => (c.game.mode === 'bounce' ? paceBy(c, c.g.dir ?? '') : null),

  'pace-or-hero': (c) => {
    // In a runner, a catcher or a bounce game "it" may be the hero or the game itself.
    if (!c.game.mode || c.ctx.lastTarget !== undefined || c.opts.alt) return null;
    return reviewPart('speed', c.game, { dir: isUp(c.g.dir ?? '') ? 'faster' : 'slower' });
  },

  'grow-off': (c) => {
    if (!c.game.mode || c.opts.alt) return null;
    return done('R79', c.game, [put('/world/grow', c.game.world.grow !== undefined, 0)], { word: 'The game keeps one speed now.' }, undefined, already());
  },

  grow: (c) => {
    const mode = c.game.mode;
    if (!mode || c.opts.alt) return null;
    const up = ['faster', 'quicker', 'more'].includes(c.g.dir ?? '');
    const r = RANGES.world.grow;
    const now = c.game.world.grow ?? MORE.growDefault[mode];
    const next = clamp(up ? Math.max(1, now * 2) : Math.floor(now / 2), r.min, r.max);
    return done('R79', c.game, [put('/world/grow', c.game.world.grow !== undefined, next)], { word: up ? 'The game speeds up more now.' : 'The game speeds up less now.' }, undefined, { word: up ? 'fast' : 'slow', who: 'The game' });
  },

  'win-score': (c) => {
    if (c.opts.alt) return null;
    const said = parseNumber(c.g.n ?? '');
    if (said === null) return null;
    const r = RANGES.rules.goal;
    const n = clamp(said, r.min, r.max);
    if (!c.game.mode) {
      // In a run and jump game the coins are all the points there are.
      const sum = c.game.things.reduce((total, t) => total + (t.kind === 'coin' ? t.points ?? 1 : 0), 0);
      if (sum < n) return textNote('R75', 'few-points', c.game, { sum });
    }
    const patch: JsonPatch = [replace('/rules/win', 'score'), put('/rules/goal', c.game.rules.goal !== undefined, n)];
    return done('R75', c.game, patch, { n }, undefined, { word: 'win', text: line('already-how-you-win') });
  },

  'count-set': (c) => {
    if (c.opts.alt) return null;
    const n = parseNumber(c.g.n ?? '');
    if (n === null || n > 20) return null;
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    if (t.type !== 'things') {
      // None yet: "only 2 ghosts" adds two.
      const noun = nounOf(c.g.t ?? '');
      if (t.type !== 'unknown' || noun === undefined || n === 0) return notFound('R76', t, c.game);
      return HANDLERS.add?.({ ...c, g: { verb: 'add', count: String(n), noun: n === 1 ? (NOUNS[noun]?.[1] ?? noun) : (NOUNS[noun]?.[0] ?? noun) } }) ?? null;
    }
    const have = t.idx.length;
    const vars = { n, are: n === 1 ? 'is' : 'are' };
    if (n === have) return textNote('R76', 'already', c.game);
    if (n < have) return takeAway(c, 'R76', t.idx.slice(n), t.word, vars);
    const noun = nounOf(t.word);
    if (noun === undefined) return null;
    let g = c.game;
    const patch: JsonPatch = [];
    for (let i = have; i < n; i += 1) {
      const made = newThing(g, noun, [], '', 0, false);
      if (made === null) return null;
      if (made === 'no-room' || made === 'full') {
        if (patch.length === 0) return note('R76', made, noun, c.game);
        break;
      }
      const op: JsonPatchOp = { op: 'add', path: '/things/-', value: made.thing };
      patch.push(op);
      g = applyPatch(g, [op]);
    }
    const now = have + patch.length;
    return { ruleId: 'R76', patch, summary: summaryOf('R76', { word: t.word, n: now, are: now === 1 ? 'is' : 'are' }), looks: false };
  },

  fewer: (c) => {
    if (c.opts.alt) return null;
    const t = resolve(c.g.t ?? '', c.game, c.ctx);
    if (t.type !== 'things') return notFound('R77', t, c.game);
    return takeAway(c, 'R77', t.idx.slice(-1), t.word, {});
  },

  'add-moving': (c) => HANDLERS.add?.({ ...c, g: { ...c.g, verb: c.g.verb ?? 'add', extra: ' that moves' } }) ?? null,

  'sound-off': (c) => soundSwitch(c, false),
  'sound-on': (c) => soundSwitch(c, true),
  'sound-switch': (c) => soundSwitch(c, c.g.on !== 'off'),
  'music-on': (c) => musicSwitch(c, true),
  'music-off': (c) => musicSwitch(c, false),
  'music-switch': (c) => musicSwitch(c, c.g.on !== 'off'),

  tune: (c) => {
    if (c.opts.alt) return null;
    const tune = TUNE_WORDS[c.g.tune ?? ''];
    if (tune === undefined) return null;
    if (musicIsOn(c.game) && (c.game.audio?.tune ?? 'happy') === tune) return textNote('R82', 'already', c.game);
    const set: AudioSet = { ...(soundIsOn(c.game) ? {} : { on: true }), music: true, tune };
    return done('R82', c.game, audioOps(c.game, set), { word: tune }, undefined, already());
  },

  'tune-ask': (c) => reviewPart('tune', c.game),

  pitch: (c) => {
    const name = SOUND_WORDS[c.g.s ?? ''] as SoundName | undefined;
    if (name === undefined) return null;
    return pitchBy(c, [name], `The ${name} sound`);
  },

  'pitch-all': (c) => pitchBy(c, RANGES.sounds as SoundName[], 'The sounds'),
};

// ---- reading a sentence ----------------------------------------------------------------------

function tryPart(n: string, original: string, game: Game, ctx: RuleCtx, opts: Opts): Part | null {
  const fixed = respell(n, game);
  const direct = tryShapes(fixed, original, game, ctx, opts);
  if (direct) return direct;
  // "I want the cat to be bigger" and "can it snow" are read as "make ...".
  const said = plainWords(fixed);
  for (const lead of LEAD_INS) {
    if (!lead.re.test(said)) continue;
    let again = said.replace(lead.re, lead.to);
    for (const fix of MORE.leadFix) again = again.replace(new RegExp(fix.re, 'u'), (_whole, word: string) => (fix.to as Record<string, string>)[word] ?? _whole);
    if (again === said) continue;
    const part = tryShapes(again, original, game, ctx, opts);
    if (part) return part;
  }
  return null;
}

/** Common misspellings of the nouns, put right. A word that names something in this game is left alone. */
function respell(n: string, game: Game): string {
  const names = new Set<string>();
  for (const name of [game.hero.name, ...game.things.map((t) => t.name ?? '')]) for (const w of name.toLowerCase().split(' ')) names.add(w);
  return n.split(' ').map((word) => {
    if (names.has(word)) return word;
    if (Object.hasOwn(MISSPELT, word)) return MISSPELT[word] ?? word;
    if (word.endsWith('s') && Object.hasOwn(MISSPELT, word.slice(0, -1))) return `${MISSPELT[word.slice(0, -1)] ?? ''}s`;
    return word;
  }).join(' ');
}

function tryShapes(n: string, original: string, game: Game, ctx: RuleCtx, opts: Opts): Part | null {
  const plain = plainWords(n);
  const { text, mod } = takeModifier(plain);
  for (const p of PATTERNS) {
    const m = p.re.exec(p.raw ? plain : text);
    if (!m) continue;
    const g: Groups = m.groups ?? {};
    if ([g.t, g.t2].some((t) => t !== undefined && / (and|then) /u.test(` ${t} `))) continue;
    const handler = HANDLERS[p.do] ?? MORE_HANDLERS[p.do];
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
  // A part with two meanings stops the whole sentence: the child picks first, nothing is half done.
  const asked = parts.find((p) => p.review !== undefined);
  if (made.length === 0 || asked) {
    const first = asked ?? parts[0];
    if (!first) return null;
    return { ruleId: first.ruleId, patch: [], summary: '', looks: false, ...(first.note ? { note: first.note } : {}), ...(first.childText !== undefined ? { childText: first.childText } : {}), ...(first.review ? { review: first.review } : {}), ...keep };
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
