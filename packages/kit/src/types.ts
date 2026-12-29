// Shared shapes of the game format, the simulation and the play-test.

export const SHAPES = [
  'cat', 'dog', 'robot', 'blob', 'dragon', 'bird', 'fish', 'star',
  'box', 'ball', 'tree', 'cloud', 'coin', 'flag', 'spike', 'drawing',
  'ghost', 'heart', 'rocket', 'mushroom', 'crown', 'snowman', 'frog', 'bunny', 'bee',
  'flower', 'apple', 'sun', 'moon', 'rock', 'gem', 'house', 'sign',
] as const;
export type Shape = (typeof SHAPES)[number];

// A pit is a hole in the ground. A bouncer is the ball of a bounce game.
export const KINDS = ['platform', 'coin', 'enemy', 'flag', 'spike', 'decor', 'pit', 'bouncer'] as const;
export type Kind = (typeof KINDS)[number];

export const WINS = ['reach-flag', 'collect-all', 'survive', 'score'] as const;
export type Win = (typeof WINS)[number];

export const TOUCH_ENEMY = ['lose-life', 'bounce', 'nothing'] as const;
export type TouchEnemy = (typeof TOUCH_ENEMY)[number];

export const SOUND_NAMES = ['jump', 'coin', 'hurt', 'win', 'lose'] as const;
export type SoundName = (typeof SOUND_NAMES)[number];

// How the game plays. A game with no mode is a run and jump game.
export const MODES = ['runner', 'catcher', 'bounce'] as const;
export type Mode = (typeof MODES)[number];

export const WEATHERS = ['rain', 'snow', 'stars'] as const;
export type Weather = (typeof WEATHERS)[number];

export const SCENES = ['beach', 'forest', 'space', 'city', 'snow'] as const;
export type Scene = (typeof SCENES)[number];

export const TUNES = ['happy', 'calm', 'spooky'] as const;
export type Tune = (typeof TUNES)[number];

// Sound made in the browser. With no audio block the sounds are on and the music is off.
export interface AudioSettings {
  on?: boolean;
  music?: boolean;
  tune?: Tune;
  pitch?: Partial<Record<SoundName, number>>;
}

export type Color = string;

export interface Move {
  dx: number;
  dy: number;
  range: number;
  speed: number;
}

export interface Thing {
  id: string;
  kind: Kind;
  name?: string;
  shape: Shape;
  color: Color;
  x: number;
  y: number;
  w: number;
  h: number;
  move?: Move;
  points?: number;
  drawing?: string;
  // A few words, shown on a sign.
  text?: string;
}

export interface World {
  width: 800;
  height: 450;
  sky: Color;
  ground: Color;
  gravity: number;
  weather?: Weather;
  scene?: Scene;
  // How fast the game itself goes: the run, the fall or the ball. Pixels a second.
  pace?: number;
  // How much the pace grows each second.
  grow?: number;
}

export interface Game {
  version: 1;
  name: string;
  mode?: Mode;
  world: World;
  hero: {
    name: string;
    shape: Shape;
    color: Color;
    size: number;
    speed: number;
    jump: number;
    lives: number;
    drawing?: string;
    x: number;
    y: number;
  };
  things: Thing[];
  rules: { win: Win; seconds?: number; touchEnemy: TouchEnemy; goal?: number; timer?: number };
  text: { title: string; win: string; lose: string };
  sounds?: Partial<Record<SoundName, string>>;
  audio?: AudioSettings;
  packages?: string[];
}

export type KeyName = 'left' | 'right' | 'jump';

// One recorded key press or release. t is milliseconds from the start of the game.
export interface KeyEvent {
  t: number;
  key: KeyName;
  down: boolean;
}
export type KeyScript = KeyEvent[];

export interface Input {
  left: boolean;
  right: boolean;
  jump: boolean;
}

export interface HeroState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  onGround: boolean;
  facing: 1 | -1;
  hurtTimer: number;
}

export interface SimState {
  hero: HeroState;
  things: Thing[];
  score: number;
  lives: number;
  time: number;
  won: boolean;
  lost: boolean;
  said: string | null;
  vars: Record<string, unknown>;
}

export type SimEvent = SoundName;

// Counts of what happened in a run, for the play-test. Not part of the state.
export interface SimStats {
  falls: number;
  hits: number;
  caught: number;
  missed: number;
  passed: number;
  bounces: number;
  drops: number;
}

export interface RulesApi {
  spawn(thing: unknown): void;
  remove(id: string): void;
  say(text: string): void;
  random(): number;
  use(name: string): unknown;
}

// What rules.js exports.
export interface RulesModule {
  tick?: (state: SimState, input: Input, dt: number, api: RulesApi) => void;
  setup?: (state: SimState, api: RulesApi) => void;
}

export type VerdictReason =
  | 'ok'
  | 'no-game'
  | 'bad-settings'
  | 'rules-error'
  | 'threw'
  | 'hero-stuck'
  | 'nothing-changed'
  | 'not-built'
  | 'nothing-to-see'
  | 'no-score'
  | 'cannot-win'
  | 'falls-forever';

// One thing the play-test looked at, in plain words.
export interface PlaytestCheck {
  id: string;
  // What was checked.
  name: string;
  // What was seen.
  seen: string;
  ok: boolean;
  // True when a failed check makes the verdict "broken". Other checks are notes.
  decides: boolean;
}

export interface PlaytestVerdict {
  works: boolean;
  reason: VerdictReason;
  detail?: string;
  // What the play-test checked and saw. Set once the game could be run.
  checks?: PlaytestCheck[];
  movedPx: number;
  hashChanges: number;
  ms: number;
  checkedBuild: boolean;
}

export const WORLD_W = 800;
export const WORLD_H = 450;
export const GROUND_Y = 410;
export const MAX_THINGS = 80;
export const STEP = 1 / 60;
export const PACE_MIN = 40;
export const PACE_MAX = 600;
export const DEFAULT_PACE: Record<Mode, number> = { runner: 200, catcher: 140, bounce: 260 };
export const DEFAULT_GROW: Record<Mode, number> = { runner: 4, catcher: 2, bounce: 2 };
export const DEFAULT_GOAL = 10;
