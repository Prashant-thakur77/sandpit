// @sandpit/kit/schema: the game format and the helpers that need no bundler and no file access.

export {
  GameSchema, ThingSchema, ColorSchema, ShapeSchema, KeyScriptSchema, SettingsSchema,
  validateGame, validateThing, issueLines,
} from './gameschema.js';
export type { ValidateResult, PitSettings } from './gameschema.js';
export { COLORS, COLOR_NAMES, COLOR_PAIRS, toHex, isColor, normalizeColor, shade, tint } from './colors.js';
export type { ColorName } from './colors.js';
export { BANNED_TOKENS, MAX_RULES_BYTES, checkRules } from './rulescheck.js';
export { PackError, unpackPlayable, encodeSource } from './source.js';
export type { PackErrorCode, SourceBlock, Unpacked } from './source.js';
export {
  SHAPES, KINDS, WINS, TOUCH_ENEMY, SOUND_NAMES, WORLD_W, WORLD_H, GROUND_Y, MAX_THINGS, STEP,
  MODES, WEATHERS, SCENES, TUNES, PACE_MIN, PACE_MAX, DEFAULT_PACE, DEFAULT_GROW, DEFAULT_GOAL,
} from './types.js';
export type {
  AudioSettings, Mode, PlaytestCheck, Scene, SimStats, Tune, Weather, World,
  Color, Game, HeroState, Input, KeyEvent, KeyName, KeyScript, Kind, Move, PlaytestVerdict, RulesApi,
  RulesModule, Shape, SimEvent, SimState, SoundName, Thing, TouchEnemy, VerdictReason, Win,
} from './types.js';
