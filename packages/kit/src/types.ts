// Shared shapes of the game format, the simulation and the play-test.

export const SHAPES = [
  'cat', 'dog', 'robot', 'blob', 'dragon', 'bird', 'fish', 'star',
  'box', 'ball', 'tree', 'cloud', 'coin', 'flag', 'spike', 'drawing',
] as const;
export type Shape = (typeof SHAPES)[number];

export const KINDS = ['platform', 'coin', 'enemy', 'flag', 'spike', 'decor'] as const;
export type Kind = (typeof KINDS)[number];

export const WINS = ['reach-flag', 'collect-all', 'survive'] as const;
export type Win = (typeof WINS)[number];

export const TOUCH_ENEMY = ['lose-life', 'bounce', 'nothing'] as const;
export type TouchEnemy = (typeof TOUCH_ENEMY)[number];

export const SOUND_NAMES = ['jump', 'coin', 'hurt', 'win', 'lose'] as const;
export type SoundName = (typeof SOUND_NAMES)[number];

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
}

export interface Game {
  version: 1;
  name: string;
  world: { width: 800; height: 450; sky: Color; ground: Color; gravity: number };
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
  rules: { win: Win; seconds?: number; touchEnemy: TouchEnemy };
  text: { title: string; win: string; lose: string };
  sounds?: Partial<Record<SoundName, string>>;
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
  | 'not-built';

export interface PlaytestVerdict {
  works: boolean;
  reason: VerdictReason;
  detail?: string;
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
