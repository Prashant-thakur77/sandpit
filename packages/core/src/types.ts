// Shared shapes from the contracts spec. Types only: nothing here runs.

export type Color = string;

export type Shape =
  | 'cat' | 'dog' | 'robot' | 'blob' | 'dragon' | 'bird' | 'fish' | 'star'
  | 'box' | 'ball' | 'tree' | 'cloud' | 'coin' | 'flag' | 'spike' | 'drawing'
  | 'ghost' | 'heart' | 'rocket' | 'mushroom' | 'crown' | 'snowman' | 'frog' | 'bunny' | 'bee'
  | 'flower' | 'apple' | 'sun' | 'moon' | 'rock' | 'gem' | 'house' | 'sign';

/** A pit is a hole in the ground. A bouncer is the ball of a bounce game. */
export type ThingKind = 'platform' | 'coin' | 'enemy' | 'flag' | 'spike' | 'decor' | 'pit' | 'bouncer';
export type WinRule = 'reach-flag' | 'collect-all' | 'survive' | 'score';
/** How the game plays. A game with no mode is a run and jump game. */
export type GameMode = 'runner' | 'catcher' | 'bounce';
export type Weather = 'rain' | 'snow' | 'stars';
export type Scene = 'beach' | 'forest' | 'space' | 'city' | 'snow';
export type Tune = 'happy' | 'calm' | 'spooky';
export interface AudioSettings { on?: boolean; music?: boolean; tune?: Tune; pitch?: Partial<Record<SoundName, number>> }
export type TouchEnemy = 'lose-life' | 'bounce' | 'nothing';
export type SoundName = 'jump' | 'coin' | 'hurt' | 'win' | 'lose';

export interface ThingMove { dx: number; dy: number; range: number; speed: number }

export interface Thing {
  id: string;
  kind: ThingKind;
  name?: string;
  shape: Shape;
  color: Color;
  x: number; y: number; w: number; h: number;
  move?: ThingMove;
  points?: number;
  drawing?: string;
  /** A few words, shown on a sign. */
  text?: string;
}

export interface Game {
  version: 1;
  name: string;
  mode?: GameMode;
  world: { width: 800; height: 450; sky: Color; ground: Color; gravity: number; weather?: Weather; scene?: Scene; pace?: number; grow?: number };
  hero: {
    name: string; shape: Shape; color: Color; size: number; speed: number;
    jump: number; lives: number; drawing?: string; x: number; y: number;
  };
  things: Thing[];
  rules: { win: WinRule; seconds?: number; touchEnemy: TouchEnemy; goal?: number; timer?: number };
  text: { title: string; win: string; lose: string };
  sounds?: Partial<Record<SoundName, string>>;
  audio?: AudioSettings;
  packages?: string[];
}

export type JsonPatchOp = { op: 'add' | 'replace' | 'remove'; path: string; value?: unknown };
export type JsonPatch = JsonPatchOp[];

/** What a game checker hands back. The kit's validateGame has this shape. */
export type ValidateResult = { ok: true; game?: Game } | { ok: false; errors: string[] };
export type ValidateGame = (game: unknown) => ValidateResult;

export type VerdictReason =
  | 'ok' | 'no-game' | 'bad-settings' | 'rules-error' | 'threw'
  | 'hero-stuck' | 'nothing-changed' | 'not-built'
  | 'nothing-to-see' | 'no-score' | 'cannot-win' | 'falls-forever';

/** One thing the play-test looked at, in plain words. `decides` is true when a failure breaks the verdict. */
export interface PlaytestCheck { id: string; name: string; seen: string; ok: boolean; decides: boolean }

export interface PlaytestVerdict {
  works: boolean;
  reason: VerdictReason;
  detail?: string;
  checks?: PlaytestCheck[];
  movedPx: number;
  hashChanges: number;
  ms: number;
  checkedBuild: boolean;
}

export type Key = 'left' | 'right' | 'jump';
export interface KeyEvent { t: number; key: Key; down: boolean }
export type KeyScript = KeyEvent[];
export const KEY_SCRIPT_MAX_ENTRIES = 2000;
export const KEY_SCRIPT_MAX_MS = 60000;

export type Where = 'laptop stand-in' | 'sprites';
export type EvidenceWhere = 'laptop stand-in' | 'wreck fork' | 'guest fork' | 'child sprite';

export interface SpriteInfo {
  name: string;
  labels: string[];
  status: 'running' | 'stopped' | 'suspended' | 'unknown';
  createdAt: string;
  forkOf?: { sprite: string; checkpoint: string };
}
export interface CheckpointInfo { id: string; comment?: string; createdAt: string }
export interface ExecResult { code: number; stdout: string; stderr: string; ms: number; timedOut: boolean }
export interface OpReceipt { ms: number; where: Where; requestId?: string }

export interface DotDoc {
  id: string;
  dotId: number;
  sentence: string;
  summary: string;
  caption: string;
  sprite: string;
  checkpoint: string;
  game: string;
  at: string;
}

export interface MemoryHit {
  dotId: number;
  fusedRank: number;
  ranks: { dense?: number; sparse?: number; keyword?: number };
  score: number;
}

export interface FolderVersion { fileId: string; name: string; version: number; at: string; bytes: number }

export type Category =
  | 'change' | 'go-back' | 'both-ways' | 'later' | 'standing-order'
  | 'ask-grown-up' | 'drawing' | 'say-again' | 'forward' | 'not-a-game-thing';

export const CATEGORIES: readonly Category[] = [
  'change', 'go-back', 'both-ways', 'later', 'standing-order',
  'ask-grown-up', 'drawing', 'say-again', 'forward', 'not-a-game-thing',
];

export type OrderKey =
  | 'go-back-when-broken' | 'both-ways-for-looks' | 'read-aloud'
  | 'no-night-changes' | 'ask-before-big-changes';

export type DotKind = 'start' | 'change' | 'both-a' | 'both-b' | 'night' | 'drawing' | 'carry';
export type ChangePath = 'rule' | 'quick' | 'builder';
export type DotScope = 'machine' | 'files';
export type MoveHow = 'pull' | 'memory' | 'order' | 'button' | 'forward' | 'guest-reset';
export type ParkedStatus = 'waiting' | 'tried' | 'kept' | 'binned' | 'crossed';
export type ApprovalKind = 'consent' | 'publish' | 'site' | 'delete-all';

/** One row of `dots`, with the columns decision code reads. */
export interface DotRow {
  id: number;
  gameId: number;
  seq: number;
  kind: DotKind;
  sentence: string;
  path: ChangePath | null;
  summary?: string;
  works: boolean;
  holderSprite?: string;
  checkpointId?: string;
  scope?: DotScope;
  parentDot: number | null;
  createdAt: string;
  color?: string;
  folderFileId?: string | null;
  folderVersion?: number | null;
}

export interface MoveRow {
  id: number;
  gameId: number;
  at: string;
  fromDot: number | null;
  toDot: number;
  how: MoveHow;
}

export interface ParkedRow {
  id: number;
  gameId: number;
  sentence: string;
  createdAt: string;
  status: ParkedStatus;
  nightDot: number | null;
}

export interface OrderRow { id: number; key: string; said: string; createdAt: string; crossedAt: string | null }
export interface WordRow { word: string; source: 'fixed' | 'named' | 'sample'; createdAt: string; crossedAt: string | null }

export interface ApprovalRow {
  id: number;
  kind: ApprovalKind;
  payload: string | Record<string, unknown>;
  raisedAt: string;
  decidedAt: string | null;
  decision: 'yes' | 'no' | null;
}

export interface DotView {
  id: number;
  seq: number;
  kind: DotKind;
  sentence: string;
  summary: string;
  works: boolean;
  scope: DotScope;
  holder: string;
  createdAt: string;
  color: string;
  path: ChangePath | null;
  folderVersion: number | null;
  isCurrent: boolean;
  isAhead: boolean;
}

export interface Budget { turns: number; seconds: number; usd: number }
export interface Used { turns: number; seconds: number; usd: number }

export interface MoveReceipt {
  moveId: number;
  how: MoveHow;
  fromDot: number | null;
  toDot: number;
  sprite: string;
  checkpointId: string;
  restored: boolean;
  switched: boolean;
  bootBefore: string;
  bootAfter: string;
  bootChanged: boolean;
  ms: number;
  seconds: number;
  msToPlaying: number;
  notebookHashBefore: string;
  notebookHashAfter: string;
  notebookUnchanged: boolean;
  aheadSprite: string | null;
  kept: string[];
  carryDot: number | null;
  filesFrom: number | null;
  scope: DotScope;
  verdict: PlaytestVerdict;
  where: Where;
}

/** Events of `POST /api/say`, as a stream. */
export type SayEvent =
  | { type: 'heard'; text: string }
  | { type: 'sorted'; as: Category; why: string }
  | { type: 'step'; text: string }
  | { type: 'review'; question: string; options: unknown[] }
  | { type: 'dot'; dot: DotView }
  | { type: 'moved'; move: unknown }
  | { type: 'asked'; approvalId: number }
  | { type: 'parked'; id: number }
  | { type: 'order'; key: OrderKey; readBack: string }
  | { type: 'refused'; why: string }
  | { type: 'error'; childText: string }
  | { type: 'done' };
