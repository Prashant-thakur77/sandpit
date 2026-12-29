// Small facts about a game that decision code needs: colours, shapes and a range check.
// The ranges come from data/ranges.json, mirrored from the kit spec section 3.1.
// The kit's validateGame is the authority; checkGame here is the same list of rules in plain code,
// so the rule path can stay inside the ranges without importing the kit.
import { COLOR_DATA, RANGES } from './data.js';
import type { Game, Shape, Thing, ThingKind, ValidateResult } from './types.js';

export const COLORS: Readonly<Record<string, string>> = COLOR_DATA.colors;
export const COLOR_NAMES: readonly string[] = Object.keys(COLOR_DATA.colors);
export const COLOR_PAIRS: readonly (readonly string[])[] = COLOR_DATA.pairs;
/** Words a child may say for a colour that are stored under another name. */
export const SPOKEN_COLORS: Readonly<Record<string, string>> = COLOR_DATA.spoken;
export const SHAPES: readonly Shape[] = RANGES.shapes as Shape[];
export const KINDS: readonly ThingKind[] = RANGES.kinds as ThingKind[];
export const WORLD = { width: RANGES.world.width, height: RANGES.world.height, groundY: RANGES.world.groundY } as const;

const HEX = /^#[0-9a-fA-F]{6}$/u;

export function isColor(value: unknown): value is string {
  return typeof value === 'string' && (Object.hasOwn(COLORS, value) || HEX.test(value));
}

/** The hex for a colour name, or the `#rrggbb` itself in lower case. Null for anything else. */
export function toHex(color: string): string | null {
  if (Object.hasOwn(COLORS, color)) return COLORS[color] ?? null;
  return HEX.test(color) ? color.toLowerCase() : null;
}

/** The stored colour name for a spoken colour word ("gray" gives "grey"); null when it is not one. */
export function colorWord(word: string): string | null {
  const w = word.toLowerCase().trim();
  if (Object.hasOwn(COLORS, w)) return w;
  return Object.hasOwn(SPOKEN_COLORS, w) ? SPOKEN_COLORS[w] ?? null : null;
}

export function colorPartner(name: string): string | null {
  for (const pair of COLOR_PAIRS) {
    if (pair[0] === name) return pair[1] ?? null;
    if (pair[1] === name) return pair[0] ?? null;
  }
  return null;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function inRange(errors: string[], label: string, v: unknown, min: number, max: number, whole = false): void {
  if (!isNum(v) || v < min || v > max || (whole && !Number.isInteger(v))) {
    errors.push(`${label} must be ${whole ? 'a whole number ' : ''}${min} to ${max}`);
  }
}

function text(errors: string[], label: string, v: unknown, min: number, max: number): void {
  if (typeof v !== 'string' || v.length < min || v.length > max) errors.push(`${label} must be ${min} to ${max} characters`);
}

const DRAWING = /^drawings\/[a-z0-9][a-z0-9._-]{0,63}\.png$/u;
const THING_ID = /^[a-z][a-z0-9-]{0,23}$/u;

function overlaps(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Where a moving thing is at the far end of its range. */
export function moveEnd(t: Thing): { x: number; y: number } {
  if (!t.move) return { x: t.x, y: t.y };
  return { x: t.x + t.move.dx * t.move.range, y: t.y + t.move.dy * t.move.range };
}

/**
 * Checks a game against the ranges and the cross-field rules of the settings schema.
 * Error strings for the cross-field rules are the kit's own, word for word.
 */
export function checkGame(input: unknown): ValidateResult {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ok: false, errors: ['game must be an object'] };
  const g = input as Partial<Game>;
  if (g.version !== 1) errors.push('version must be 1');
  text(errors, 'name', g.name, RANGES.name.min, RANGES.name.max);

  const world = g.world;
  if (typeof world !== 'object' || world === null) errors.push('world is missing');
  else {
    if (world.width !== RANGES.world.width) errors.push('world.width must be 800');
    if (world.height !== RANGES.world.height) errors.push('world.height must be 450');
    if (!isColor(world.sky)) errors.push('world.sky must be a colour');
    if (!isColor(world.ground)) errors.push('world.ground must be a colour');
    inRange(errors, 'world.gravity', world.gravity, RANGES.world.gravity.min, RANGES.world.gravity.max);
    if (world.weather !== undefined && !(RANGES.weathers as string[]).includes(world.weather)) errors.push('world.weather is not a kind of weather');
    if (world.scene !== undefined && !(RANGES.scenes as string[]).includes(world.scene)) errors.push('world.scene is not a scene');
    if (world.pace !== undefined) inRange(errors, 'world.pace', world.pace, RANGES.world.pace.min, RANGES.world.pace.max);
    if (world.grow !== undefined) inRange(errors, 'world.grow', world.grow, RANGES.world.grow.min, RANGES.world.grow.max);
  }
  if (g.mode !== undefined && !(RANGES.modes as string[]).includes(g.mode)) errors.push('mode is not a kind of game');

  const hero = g.hero;
  if (typeof hero !== 'object' || hero === null) errors.push('hero is missing');
  else {
    text(errors, 'hero.name', hero.name, 1, RANGES.hero.nameMax);
    if (!SHAPES.includes(hero.shape)) errors.push('hero.shape must be one of the shapes');
    if (!isColor(hero.color)) errors.push('hero.color must be a colour');
    inRange(errors, 'hero.size', hero.size, RANGES.hero.size.min, RANGES.hero.size.max);
    inRange(errors, 'hero.speed', hero.speed, RANGES.hero.speed.min, RANGES.hero.speed.max);
    inRange(errors, 'hero.jump', hero.jump, RANGES.hero.jump.min, RANGES.hero.jump.max);
    inRange(errors, 'hero.lives', hero.lives, RANGES.hero.lives.min, RANGES.hero.lives.max, true);
    if (isNum(hero.size)) {
      inRange(errors, 'hero.x', hero.x, 0, RANGES.world.width - hero.size);
      inRange(errors, 'hero.y', hero.y, 0, RANGES.world.groundY - hero.size);
    }
    if (hero.drawing !== undefined && !(typeof hero.drawing === 'string' && DRAWING.test(hero.drawing))) errors.push('hero.drawing must be drawings/<file>.png');
    if (hero.shape === 'drawing' && hero.drawing === undefined) errors.push('hero needs a drawing file');
  }

  const things = g.things;
  if (!Array.isArray(things)) errors.push('things must be a list');
  else {
    if (things.length > RANGES.things.max) errors.push(`things must hold 0 to ${RANGES.things.max} items`);
    const seen = new Set<string>();
    things.forEach((t: Thing, i) => {
      const label = `things[${i}]`;
      if (typeof t !== 'object' || t === null) { errors.push(`${label} must be an object`); return; }
      if (typeof t.id !== 'string' || !THING_ID.test(t.id)) errors.push(`${label}.id must be a short slug`);
      else if (seen.has(t.id)) errors.push(`thing id ${t.id} is used twice`);
      else seen.add(t.id);
      if (!KINDS.includes(t.kind)) errors.push(`${label}.kind is not a kind`);
      if (t.name !== undefined) text(errors, `${label}.name`, t.name, 1, RANGES.things.nameMax);
      if (!SHAPES.includes(t.shape)) errors.push(`${label}.shape must be one of the shapes`);
      if (!isColor(t.color)) errors.push(`${label}.color must be a colour`);
      inRange(errors, `${label}.w`, t.w, RANGES.things.w.min, RANGES.things.w.max);
      inRange(errors, `${label}.h`, t.h, RANGES.things.h.min, RANGES.things.h.max);
      if (!isNum(t.x) || !isNum(t.y) || !isNum(t.w) || !isNum(t.h) || t.x < 0 || t.y < 0 || t.x + t.w > RANGES.world.width || t.y + t.h > RANGES.world.height) {
        errors.push(`${label} must be inside the world`);
      }
      if (t.points !== undefined) inRange(errors, `${label}.points`, t.points, RANGES.things.points.min, RANGES.things.points.max, true);
      if (t.text !== undefined) text(errors, `${label}.text`, t.text, 1, RANGES.things.textMax);
      if (t.drawing !== undefined && !(typeof t.drawing === 'string' && DRAWING.test(t.drawing))) errors.push(`${label}.drawing must be drawings/<file>.png`);
      if (t.shape === 'drawing' && t.drawing === undefined) errors.push(`${t.id} needs a drawing file`);
      if (t.move !== undefined) {
        const m = t.move;
        if (typeof m !== 'object' || m === null) { errors.push(`${label}.move must be an object`); return; }
        const unit = (v: unknown) => v === -1 || v === 0 || v === 1;
        if (!unit(m.dx) || !unit(m.dy) || (m.dx === 0 && m.dy === 0)) errors.push(`${label}.move must go one way`);
        inRange(errors, `${label}.move.range`, m.range, RANGES.things.move.range.min, RANGES.things.move.range.max);
        inRange(errors, `${label}.move.speed`, m.speed, RANGES.things.move.speed.min, RANGES.things.move.speed.max);
        if (isNum(m.range) && isNum(t.x) && isNum(t.y) && isNum(t.w) && isNum(t.h)) {
          const end = moveEnd(t);
          if (end.x < 0 || end.y < 0 || end.x + t.w > RANGES.world.width || end.y + t.h > RANGES.world.height) {
            errors.push(`thing ${t.id} moves out of the world`);
          }
        }
      }
    });
    if (typeof hero === 'object' && hero !== null && isNum(hero.x) && isNum(hero.y) && isNum(hero.size)) {
      const box = { x: hero.x, y: hero.y, w: hero.size, h: hero.size };
      for (const t of things) {
        if (t && t.kind === 'platform' && isNum(t.x) && isNum(t.y) && isNum(t.w) && isNum(t.h) && overlaps(box, t)) errors.push(`hero starts inside ${t.id}`);
      }
    }
  }

  const rules = g.rules;
  if (typeof rules !== 'object' || rules === null) errors.push('rules is missing');
  else {
    if (!(RANGES.wins as string[]).includes(rules.win)) errors.push('rules.win is not a way to win');
    if (!(RANGES.touchEnemy as string[]).includes(rules.touchEnemy)) errors.push('rules.touchEnemy is not known');
    if (rules.seconds !== undefined) inRange(errors, 'rules.seconds', rules.seconds, RANGES.rules.seconds.min, RANGES.rules.seconds.max);
    if (rules.goal !== undefined) inRange(errors, 'rules.goal', rules.goal, RANGES.rules.goal.min, RANGES.rules.goal.max, true);
    if (rules.timer !== undefined) inRange(errors, 'rules.timer', rules.timer, RANGES.rules.timer.min, RANGES.rules.timer.max);
    if (Array.isArray(things)) {
      if (rules.win === 'reach-flag' && !things.some((t) => t?.kind === 'flag')) errors.push('win reach-flag needs a flag');
      if (rules.win === 'collect-all' && !things.some((t) => t?.kind === 'coin')) errors.push('win collect-all needs a coin');
    }
  }

  const words = g.text;
  if (typeof words !== 'object' || words === null) errors.push('text is missing');
  else {
    text(errors, 'text.title', words.title, 0, RANGES.text.max);
    text(errors, 'text.win', words.win, 0, RANGES.text.max);
    text(errors, 'text.lose', words.lose, 0, RANGES.text.max);
  }

  const audio = g.audio;
  if (audio !== undefined) {
    if (typeof audio !== 'object' || audio === null) errors.push('audio must be an object');
    else {
      if (audio.on !== undefined && typeof audio.on !== 'boolean') errors.push('audio.on must be true or false');
      if (audio.music !== undefined && typeof audio.music !== 'boolean') errors.push('audio.music must be true or false');
      if (audio.tune !== undefined && !(RANGES.tunes as string[]).includes(audio.tune)) errors.push('audio.tune is not a tune');
      if (audio.pitch !== undefined) {
        if (typeof audio.pitch !== 'object' || audio.pitch === null) errors.push('audio.pitch must be an object');
        else {
          for (const [name, value] of Object.entries(audio.pitch)) {
            if (!(RANGES.sounds as string[]).includes(name)) errors.push(`audio.pitch.${name} is not a sound`);
            else inRange(errors, `audio.pitch.${name}`, value, RANGES.audio.pitch.min, RANGES.audio.pitch.max);
          }
        }
      }
    }
  }

  return errors.length === 0 ? { ok: true, game: input as Game } : { ok: false, errors };
}

/** The words that name things in this game: hero, things, kinds. Lower case, no repeats. */
export function gameNouns(game: Game): string[] {
  const out = new Set<string>();
  out.add(game.hero.name.toLowerCase());
  out.add(game.hero.shape);
  for (const t of game.things) {
    if (t.name) out.add(t.name.toLowerCase());
    out.add(t.shape);
    out.add(t.kind);
  }
  return [...out];
}
