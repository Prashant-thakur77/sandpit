// The settings schema for game.json, with every range, default and cross-field check.

import { z } from 'zod';
import { normalizeColor } from './colors.js';
import {
  DEFAULT_GOAL, GROUND_Y, KINDS, MAX_THINGS, MODES, PACE_MAX, PACE_MIN, SCENES, SHAPES, SOUND_NAMES, TOUCH_ENEMY,
  TUNES, WEATHERS, WINS, WORLD_H, WORLD_W,
} from './types.js';
import type { Game, KeyScript, Thing } from './types.js';

// An issue whose message is shown as written, with no path in front.
function exact(ctx: z.RefinementCtx, message: string): void {
  ctx.addIssue({ code: z.ZodIssueCode.custom, message, params: { exact: true } });
}

const num = (min: number, max: number) => z.number().finite().min(min).max(max);

export const ColorSchema = z.string().transform((value, ctx) => {
  const color = normalizeColor(value);
  if (color === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `"${value}" is not a colour` });
    return z.NEVER;
  }
  return color;
});

export const ShapeSchema = z.enum(SHAPES);

const DrawingPath = z
  .string()
  .regex(/^drawings\/[a-z0-9][a-z0-9._-]{0,59}\.png$/, 'must look like drawings/<file>.png');

const SoundPath = z
  .string()
  .regex(/^sounds\/[a-z0-9][a-z0-9._-]{0,59}\.wav$/, 'must look like sounds/<file>.wav');

const Step = z.union([z.literal(-1), z.literal(0), z.literal(1)]);

const MoveSchema = z
  .object({ dx: Step, dy: Step, range: num(0, 600), speed: num(0, 400) })
  .strict();

const ThingObject = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,23}$/, 'must be a short lower case word'),
    kind: z.enum(KINDS),
    name: z.string().min(1).max(24).optional(),
    shape: ShapeSchema,
    color: ColorSchema,
    x: num(0, WORLD_W),
    y: num(0, WORLD_H),
    w: num(8, WORLD_W),
    h: num(8, WORLD_H),
    move: MoveSchema.optional(),
    points: z.number().int().min(0).max(100).optional(),
    drawing: DrawingPath.optional(),
    text: z.string().min(1).max(24).optional(),
  })
  .strict();

function insideWorld(x: number, y: number, w: number, h: number): boolean {
  return x >= 0 && y >= 0 && x + w <= WORLD_W && y + h <= WORLD_H;
}

// One thing: used for game.json and for api.spawn in rules.js.
export const ThingSchema: z.ZodType<Thing, z.ZodTypeDef, unknown> = ThingObject.transform((raw) => {
  const thing: Thing = { ...raw };
  if (thing.kind === 'coin' && thing.points === undefined) thing.points = 1;
  for (const key of Object.keys(thing) as (keyof Thing)[]) {
    if (thing[key] === undefined) delete thing[key];
  }
  return thing;
}).superRefine((thing, ctx) => {
  if (!insideWorld(thing.x, thing.y, thing.w, thing.h)) exact(ctx, `thing ${thing.id} is outside the world`);
  const move = thing.move;
  if (move) {
    if (move.dx === 0 && move.dy === 0) {
      exact(ctx, `thing ${thing.id} needs a way to move`);
    } else if (!insideWorld(thing.x + move.dx * move.range, thing.y + move.dy * move.range, thing.w, thing.h)) {
      exact(ctx, `thing ${thing.id} moves out of the world`);
    }
  }
  if (thing.shape === 'drawing' && !thing.drawing) exact(ctx, `${thing.id} needs a drawing file`);
});

const WorldSchema = z
  .object({
    width: z.literal(800).default(800),
    height: z.literal(450).default(450),
    sky: ColorSchema.default('sky'),
    ground: ColorSchema.default('sand'),
    gravity: num(200, 3000).default(1400),
    weather: z.enum(WEATHERS).optional(),
    scene: z.enum(SCENES).optional(),
    pace: num(PACE_MIN, PACE_MAX).optional(),
    grow: num(0, 30).optional(),
  })
  .strict();

const HeroSchema = z
  .object({
    name: z.string().min(1).max(24),
    shape: ShapeSchema.default('cat'),
    color: ColorSchema.default('orange'),
    size: num(16, 160).default(48),
    speed: num(40, 600).default(220),
    jump: num(0, 1200).default(520),
    lives: z.number().int().min(1).max(9).default(3),
    drawing: DrawingPath.optional(),
    x: z.number().finite().default(40),
    y: z.number().finite().optional(),
  })
  .strict();

const RulesSchema = z
  .object({
    win: z.enum(WINS).default('reach-flag'),
    seconds: num(5, 600).optional(),
    touchEnemy: z.enum(TOUCH_ENEMY).default('lose-life'),
    goal: z.number().int().min(1).max(999).optional(),
    timer: num(5, 600).optional(),
  })
  .strict();

const TextSchema = z
  .object({
    title: z.string().max(60).optional(),
    win: z.string().max(60).default('You win!'),
    lose: z.string().max(60).default('Try again!'),
  })
  .strict();

const soundShape = Object.fromEntries(SOUND_NAMES.map((name) => [name, SoundPath.optional()])) as Record<
  (typeof SOUND_NAMES)[number],
  z.ZodOptional<typeof SoundPath>
>;

const pitchShape = Object.fromEntries(SOUND_NAMES.map((name) => [name, num(0.5, 2).optional()])) as Record<
  (typeof SOUND_NAMES)[number],
  z.ZodOptional<z.ZodNumber>
>;

const AudioSchema = z
  .object({
    on: z.boolean().optional(),
    music: z.boolean().optional(),
    tune: z.enum(TUNES).optional(),
    pitch: z.object(pitchShape).strict().optional(),
  })
  .strict();

const PackageName = z
  .string()
  .max(100)
  .regex(/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/, 'must be a package name');

const GameObject = z
  .object({
    version: z.literal(1),
    name: z.string().min(1).max(40),
    mode: z.enum(MODES).optional(),
    world: WorldSchema.default({}),
    hero: HeroSchema,
    things: z.array(ThingSchema).max(MAX_THINGS).default([]),
    rules: RulesSchema.default({}),
    text: TextSchema.default({}),
    sounds: z.object(soundShape).strict().optional(),
    audio: AudioSchema.optional(),
    packages: z.array(PackageName).max(12).optional(),
  })
  .strict();

function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export const GameSchema: z.ZodType<Game, z.ZodTypeDef, unknown> = GameObject.transform((raw) => {
  const hero: Game['hero'] = { ...raw.hero, y: raw.hero.y ?? GROUND_Y - raw.hero.size };
  if (hero.drawing === undefined) delete hero.drawing;
  const rules: Game['rules'] = { ...raw.rules };
  if (rules.seconds === undefined) {
    if (rules.win === 'survive') rules.seconds = 30;
    else delete rules.seconds;
  }
  if (rules.goal === undefined) {
    if (rules.win === 'score') rules.goal = DEFAULT_GOAL;
    else delete rules.goal;
  }
  if (rules.timer === undefined) delete rules.timer;
  const world: Game['world'] = { ...raw.world };
  for (const key of ['weather', 'scene', 'pace', 'grow'] as const) {
    if (world[key] === undefined) delete world[key];
  }
  const game: Game = {
    version: 1,
    name: raw.name,
    ...(raw.mode !== undefined ? { mode: raw.mode } : {}),
    world,
    hero,
    things: raw.things,
    rules,
    text: { title: raw.text.title ?? raw.name, win: raw.text.win, lose: raw.text.lose },
  };
  if (raw.sounds) {
    const sounds: NonNullable<Game['sounds']> = {};
    for (const name of SOUND_NAMES) {
      const path = raw.sounds[name];
      if (path !== undefined) sounds[name] = path;
    }
    game.sounds = sounds;
  }
  if (raw.audio) {
    const audio: NonNullable<Game['audio']> = {};
    if (raw.audio.on !== undefined) audio.on = raw.audio.on;
    if (raw.audio.music !== undefined) audio.music = raw.audio.music;
    if (raw.audio.tune !== undefined) audio.tune = raw.audio.tune;
    if (raw.audio.pitch) {
      const pitch: NonNullable<NonNullable<Game['audio']>['pitch']> = {};
      for (const name of SOUND_NAMES) {
        const value = raw.audio.pitch[name];
        if (value !== undefined) pitch[name] = value;
      }
      audio.pitch = pitch;
    }
    game.audio = audio;
  }
  if (raw.packages) game.packages = raw.packages;
  return game;
}).superRefine((game, ctx) => {
  const hero = game.hero;
  const maxX = WORLD_W - hero.size;
  const maxY = GROUND_Y - hero.size;
  if (hero.x < 0 || hero.x > maxX) exact(ctx, `hero.x: must be between 0 and ${maxX}`);
  if (hero.y < 0 || hero.y > maxY) exact(ctx, `hero.y: must be between 0 and ${maxY}`);
  if (hero.shape === 'drawing' && !hero.drawing) exact(ctx, 'hero needs a drawing file');

  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const thing of game.things) {
    if (seen.has(thing.id) && !twice.has(thing.id)) {
      twice.add(thing.id);
      exact(ctx, `thing id ${thing.id} is used twice`);
    }
    seen.add(thing.id);
  }

  if (game.rules.win === 'reach-flag' && !game.things.some((t) => t.kind === 'flag')) {
    exact(ctx, 'win reach-flag needs a flag');
  }
  if (game.rules.win === 'collect-all' && !game.things.some((t) => t.kind === 'coin')) {
    exact(ctx, 'win collect-all needs a coin');
  }

  const box = { x: hero.x, y: hero.y, w: hero.size, h: hero.size };
  for (const thing of game.things) {
    if (thing.kind === 'platform' && overlaps(box, thing)) exact(ctx, `hero starts inside ${thing.id}`);
  }

  if (game.packages && new Set(game.packages).size !== game.packages.length) {
    exact(ctx, 'packages: a name is listed twice');
  }
});

function pathText(path: (string | number)[]): string {
  let out = '';
  for (const part of path) {
    if (typeof part === 'number') out += `[${part}]`;
    else out += out === '' ? part : `.${part}`;
  }
  return out;
}

// Turns zod issues into short lines such as "hero.jump: Number must be less than or equal to 1200".
export function issueLines(error: z.ZodError): string[] {
  const lines: string[] = [];
  const add = (issue: z.ZodIssue): void => {
    if (issue.code === z.ZodIssueCode.invalid_union) {
      const where = pathText(issue.path);
      lines.push(where ? `${where}: is not one of the allowed values` : 'is not one of the allowed values');
      return;
    }
    const isExact = issue.code === z.ZodIssueCode.custom && issue.params?.['exact'] === true;
    const where = pathText(issue.path);
    if (issue.code === z.ZodIssueCode.invalid_enum_value) {
      const hint = issue.options.length <= 6 ? ` (use ${issue.options.join(', ')})` : '';
      lines.push(`${where}: "${String(issue.received)}" is not allowed${hint}`);
      return;
    }
    lines.push(isExact || where === '' ? issue.message : `${where}: ${issue.message}`);
  };
  for (const issue of error.issues) add(issue);
  return [...new Set(lines)];
}

export type ValidateResult = { ok: true; game: Game } | { ok: false; errors: string[] };

// Checks a parsed game.json and fills the defaults.
export function validateGame(json: unknown): ValidateResult {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    return { ok: false, errors: ['game.json must be an object'] };
  }
  const result = GameSchema.safeParse(json);
  if (result.success) return { ok: true, game: result.data };
  return { ok: false, errors: issueLines(result.error) };
}

export function validateThing(json: unknown): { ok: true; thing: Thing } | { ok: false; errors: string[] } {
  const result = ThingSchema.safeParse(json);
  if (result.success) return { ok: true, thing: result.data };
  return { ok: false, errors: issueLines(result.error) };
}

// A recorded key script: at most 2000 events inside 60 seconds.
export const KeyScriptSchema: z.ZodType<KeyScript, z.ZodTypeDef, unknown> = z
  .array(
    z
      .object({
        t: z.number().finite().min(0).max(60000),
        key: z.enum(['left', 'right', 'jump']),
        down: z.boolean(),
      })
      .strict(),
  )
  .max(2000);

export interface PitSettings {
  version: 1;
  gameDir: string;
  seed: number;
}

// The settings file at ~/.config/sandpit/pit.json.
export const SettingsSchema: z.ZodType<PitSettings, z.ZodTypeDef, unknown> = z
  .object({
    version: z.literal(1),
    gameDir: z.string().min(1).default('game'),
    seed: z.number().int().min(0).max(0xffffffff).default(1),
  })
  .passthrough();
