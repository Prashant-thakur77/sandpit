// How a move along the line is done: restore here, switch to the other machine, or bring files back.
// Pure decisions for apps/line/src/moves.ts, from hackathon/specs/line.md sections 2.4 to 2.6 and 4.2.
// These belong in packages/core (core/line.ts planMove and needsAhead) and can move there as they are.

export type ForwardMode = 'ahead' | 'restore';

export interface PlanDot {
  id: number;
  seq: number;
  works: boolean;
  scope: 'machine' | 'files';
  holderSprite: string;
  hasFolderFile: boolean;
}

export interface AheadInput {
  forwardMode: ForwardMode;
  /** True for the child's own line. Guests, wreck forks and the night shift never get an ahead machine. */
  scopeIsMe: boolean;
  maxSprites: number;
  /** A second machine (ahead or behind) already exists for this game. */
  otherMachine: boolean;
  /** The target is older than the current dot. */
  targetOlder: boolean;
  /** The current dot is the newest dot held on the working machine, and the machine is at it. */
  currentIsNewestHere: boolean;
  currentWorks: boolean;
  /** How deep the new fork would sit in its chain of forks. */
  forkDepth: number;
}

export const MAX_FORK_DEPTH = 8;
/** At or under this many Sprites the Line takes turns: no ahead machine is made. */
export const TURN_TAKING_SPRITES = 3;

export function turnTaking(maxSprites: number): boolean {
  return maxSprites <= TURN_TAKING_SPRITES;
}

/** Fork the newest dot onto its own machine before a restore? Yes when every condition holds. */
export function needsAhead(input: AheadInput): boolean {
  return input.forwardMode === 'ahead'
    && input.scopeIsMe
    && !turnTaking(input.maxSprites)
    && !input.otherMachine
    && input.targetOlder
    && input.currentIsNewestHere
    && input.currentWorks
    && input.forkDepth <= MAX_FORK_DEPTH;
}

export interface MoveInput {
  target: PlanDot | null;
  current: PlanDot | null;
  /** The working machine. */
  working: string;
  /** The dot the working machine is at. */
  workingAt: number | null;
  /** The machine was wrecked since its last restore, or its fresh play-test failed. */
  dirty: boolean;
  how: 'pull' | 'memory' | 'order' | 'button' | 'forward' | 'guest-reset';
  /** Every dot of the line, for the dots a restore leaves behind. */
  dots: readonly PlanDot[];
  ahead: Omit<AheadInput, 'targetOlder' | 'currentIsNewestHere' | 'currentWorks'>;
}

export type MovePlan =
  | { kind: 'error'; code: 'no-dot' | 'too-old' }
  /** Already there and nothing is wrong: no restore. */
  | { kind: 'stay' }
  | { kind: 'restore'; forkAhead: boolean; filesOnly: number[] }
  | { kind: 'switch'; to: string }
  | { kind: 'files' };

/** What a move does, as data. The executor runs it. */
export function planMove(input: MoveInput): MovePlan {
  const { target, current } = input;
  if (!target) return { kind: 'error', code: 'no-dot' };
  if (target.scope === 'files') return target.hasFolderFile ? { kind: 'files' } : { kind: 'error', code: 'too-old' };
  if (target.holderSprite !== input.working) return { kind: 'switch', to: target.holderSprite };
  const same = current !== null && current.id === target.id;
  if (same && !input.dirty && (input.how === 'pull' || input.how === 'memory' || input.how === 'forward')) return { kind: 'stay' };
  const targetOlder = current !== null && target.seq < current.seq;
  const newestHere = current !== null && input.workingAt === current.id
    && !input.dots.some((d) => d.holderSprite === input.working && d.scope === 'machine' && d.seq > current.seq);
  const forkAhead = needsAhead({ ...input.ahead, targetOlder, currentIsNewestHere: newestHere, currentWorks: current?.works ?? false });
  // Taking turns: with no spare machine the dots a restore leaves behind are kept in the folder alone.
  const filesOnly = !forkAhead && input.ahead.scopeIsMe && turnTaking(input.ahead.maxSprites) && targetOlder
    ? input.dots.filter((d) => d.seq > target.seq && d.scope === 'machine' && d.holderSprite === input.working).map((d) => d.id)
    : [];
  return { kind: 'restore', forkAhead, filesOnly };
}

/** After a list of checkpoints is read: the machine dots whose checkpoint is no longer listed become folder-kept. */
export function reconcilePlan(dots: readonly { id: number; holderSprite: string; scope: 'machine' | 'files'; checkpointId: string }[], sprite: string, listed: readonly string[]): number[] {
  return dots.filter((d) => d.holderSprite === sprite && d.scope === 'machine' && !listed.includes(d.checkpointId)).map((d) => d.id);
}

/** After a machine is destroyed: each dot it held goes to the working machine when that still lists its checkpoint, else to files. */
export function afterDestroyPlan(dots: readonly { id: number; holderSprite: string; checkpointId: string }[], destroyed: string, listedOnWorking: readonly string[]): { id: number; scope: 'machine' | 'files' }[] {
  return dots.filter((d) => d.holderSprite === destroyed).map((d) => ({ id: d.id, scope: listedOnWorking.includes(d.checkpointId) ? 'machine' as const : 'files' as const }));
}
