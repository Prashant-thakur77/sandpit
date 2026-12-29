// The quick path: one model call that answers with a JSON patch, and the strict reading of that answer.
// Source: the builder spec section 4.4. The patch is then checked by patch.ts; the
// model's summary is shown and nothing reads it as a decision.
import { line } from './childwords.js';
import { RANGES } from './data.js';
import { filterOk } from './filter.js';
import { COLOR_NAMES, SHAPES } from './game.js';
import { ALLOWED_PATHS, MAX_OPS_MODEL } from './patch.js';
import type { Game } from './types.js';

export interface QuickPrompt { system: string; user: string; maxTokens: number; timeoutMs: number }

export type QuickAnswer =
  | { kind: 'patch'; patch: unknown[]; summary: string }
  | { kind: 'builder'; why: 'needs-rules' | 'not-sure' | 'unreadable' };

export const QUICK_SUMMARY_MAX = 80;

function schemaText(): string {
  const r = RANGES;
  return [
    `name: text ${r.name.min} to ${r.name.max} characters`,
    `mode: not set for a run and jump game, or one of ${r.modes.join(', ')}. It can not be changed`,
    `world.sky, world.ground: a colour; world.gravity: ${r.world.gravity.min} to ${r.world.gravity.max}; world.weather (optional): ${r.weathers.join(', ')}; world.scene (optional): ${r.scenes.join(', ')}; world.pace (optional, how fast a ${r.modes.join(', ')} game goes): ${r.world.pace.min} to ${r.world.pace.max}; world.grow (optional, pace gained each second): ${r.world.grow.min} to ${r.world.grow.max}`,
    `hero.name: text 1 to ${r.hero.nameMax}; hero.shape: a shape; hero.color: a colour; hero.size: ${r.hero.size.min} to ${r.hero.size.max}; hero.speed: ${r.hero.speed.min} to ${r.hero.speed.max}; hero.jump: ${r.hero.jump.min} to ${r.hero.jump.max}; hero.lives: whole number ${r.hero.lives.min} to ${r.hero.lives.max}; hero.x, hero.y: inside the world and above the ground`,
    `things: 0 to ${r.things.max} items, each { id (short slug, unique), kind (${r.kinds.join(', ')}), name (optional, 1 to ${r.things.nameMax}), shape, color, x, y, w (${r.things.w.min} to ${r.things.w.max}), h (${r.things.h.min} to ${r.things.h.max}), move (optional { dx, dy each -1, 0 or 1 and not both 0; range ${r.things.move.range.min} to ${r.things.move.range.max}; speed ${r.things.move.speed.min} to ${r.things.move.speed.max} }), points (optional whole number ${r.things.points.min} to ${r.things.points.max}), text (optional, the words on a sign, 1 to ${r.things.textMax}) }, wholly inside the world. A pit is a hole in the ground. A bouncer is the ball of a bounce game`,
    `rules.win: ${r.wins.join(', ')}; rules.seconds: ${r.rules.seconds.min} to ${r.rules.seconds.max}, used when win is survive; rules.goal: whole number ${r.rules.goal.min} to ${r.rules.goal.max}, used when win is score; rules.timer (optional, seconds until the game is lost): ${r.rules.timer.min} to ${r.rules.timer.max}; rules.touchEnemy: ${r.touchEnemy.join(', ')}`,
    `audio (optional): { on (false turns every sound off), music (true or false), tune (${r.tunes.join(', ')}), pitch ({ ${r.sounds.join(', ')} each ${r.audio.pitch.min} to ${r.audio.pitch.max} }) }`,
    `text.title, text.win, text.lose: text up to ${r.text.max} characters`,
    'A win of reach-flag needs a flag. A win of collect-all needs a coin. The hero must not start inside a platform.',
  ].join('\n');
}

/** The one call of the quick path. */
export function quickPrompt(sentence: string, game: Game, hasRules: boolean, notebookWords: readonly string[], extraUserLines: readonly string[] = []): QuickPrompt {
  const paths = ALLOWED_PATHS.map((p) => `${p.pattern.source.replace(/\\\//gu, '/')} : ${p.ops.join(', ')}`).join('\n');
  const system = [
    'You change a small game by editing its settings. A child asked for one change. Output one JSON object and nothing else.',
    'The settings:',
    schemaText(),
    `The ${SHAPES.length} shapes: ${SHAPES.join(', ')}.`,
    `The 24 colours: ${COLOR_NAMES.join(', ')}. A colour may also be #rrggbb.`,
    `The world is ${RANGES.world.width} by ${RANGES.world.height}. The ground top is at y ${RANGES.world.groundY}. y grows downward. Jump height is jump squared over twice gravity.`,
    'You answer with a JSON Patch. The allowed paths and operations:',
    paths,
    `At most ${MAX_OPS_MODEL} operations.`,
    'Change as little as you can to do what the sentence asks. Keep every id. Put new things where they do not overlap others. Do not write names of real people or places.',
    'If the change needs new behaviour that settings cannot express (for example shooting, flying, a timer that spawns things), answer with patch null.',
    `Output shape: {"patch":[...],"summary":"<one short sentence a child of 8 can read, at most ${QUICK_SUMMARY_MAX} characters>"} or {"patch":null,"why":"needs-rules"} or {"patch":null,"why":"not-sure"}`,
  ].join('\n');
  const user = [
    `game.json: ${JSON.stringify(game)}`,
    `rules.js exists: ${hasRules ? 'yes' : 'no'}`,
    `The child's own words (for spelling): ${notebookWords.join(', ') || 'none'}`,
    `The sentence: ${JSON.stringify(sentence)}`,
    ...extraUserLines,
  ].join('\n');
  return { system, user, maxTokens: 800, timeoutMs: 12000 };
}

/** The lines added to the quick prompt when a second way is asked for. Source: the both-ways spec 4.2. */
export function differentWayLines(summaryA: string, patchA: unknown): string[] {
  return [
    `Another builder already did it this way: ${JSON.stringify(summaryA)}. Its patch was: ${JSON.stringify(patchA)}.`,
    'Do the same sentence a different way. The child will pick between the two.',
    'Your patch must not equal that patch, and must still do what the sentence asks.',
  ];
}

/** A summary that is missing, too long or refused by the filter is replaced by the default line. */
export function safeSummary(summary: unknown): string {
  if (typeof summary !== 'string') return line('default-summary');
  const s = summary.trim();
  if (s === '' || s.length > QUICK_SUMMARY_MAX || !filterOk(s)) return line('default-summary');
  return s;
}

/** Reads the model's answer. Anything that is not exactly one of the three shapes sends the change to the builder. */
export function parseQuickAnswer(raw: string): QuickAnswer {
  const unreadable: QuickAnswer = { kind: 'builder', why: 'unreadable' };
  let v: unknown;
  try { v = JSON.parse(raw.trim()); } catch { return unreadable; }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return unreadable;
  const o = v as Record<string, unknown>;
  if (!Object.hasOwn(o, 'patch')) return unreadable;
  if (Object.keys(o).some((k) => k !== 'patch' && k !== 'summary' && k !== 'why')) return unreadable;
  if (o.patch === null) {
    if (Object.hasOwn(o, 'summary')) return unreadable;
    return { kind: 'builder', why: o.why === 'needs-rules' ? 'needs-rules' : o.why === 'not-sure' ? 'not-sure' : 'unreadable' };
  }
  if (!Array.isArray(o.patch) || Object.hasOwn(o, 'why')) return unreadable;
  return { kind: 'patch', patch: o.patch, summary: safeSummary(o.summary) };
}
