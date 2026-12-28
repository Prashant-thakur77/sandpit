// Both ways: which mode a pair runs in, whether two projects differ, which way may be kept.
// Source: hackathon/specs/both-ways.md sections 2.2, 4.1 and 4.3. The child picks; code never does.
import { canonicalJson } from './notebookhash.js';
import { turnTaking } from './plan.js';

export type PairMode = 'two' | 'turns';
export type Spare = { use: string } | { wait: 'spare-busy' | 'no-spare' };

export interface PairRow {
  id: number;
  gameId: number;
  sentence: string;
  dotA: number | null;
  dotB: number | null;
  forkSprite: string | null;
  status: 'building' | 'ready' | 'kept-a' | 'kept-b' | 'dropped';
  createdAt: string;
}

export const PAIR_WALL_SECONDS: Readonly<Record<PairMode, number>> = { two: 150, turns: 210 };
export const PAIR_AUTO_KEEP_MS = 24 * 60 * 60 * 1000;
export const PAIR_IDLE_STOP_MS = 10 * 60 * 1000;

/** The name of the spare machine a pit forks onto. */
export function spareName(pit: string): string {
  return `${pit}-b`;
}

/**
 * Which machine a second way (or a night attempt) may use. In turn-taking mode there is one
 * spare place, and an "ahead" machine or a guest fork holds it. A stale spare of the same name
 * does not count: it is destroyed before the fork.
 */
export function spareFor(existing: readonly string[], maxSprites: number, pit: string, nightOfferWaiting = false): Spare {
  if (nightOfferWaiting) return { wait: 'spare-busy' };
  const spare = spareName(pit);
  const others = existing.filter((name) => name !== spare);
  if (turnTaking(maxSprites)) {
    const extra = others.filter((name) => name !== pit && name !== 'line');
    return extra.length > 0 ? { wait: 'no-spare' } : { use: spare };
  }
  return others.length >= maxSprites ? { wait: 'no-spare' } : { use: spare };
}

export function chooseMode(spare: Spare): PairMode | 'blocked' {
  if ('use' in spare) return 'two';
  return spare.wait === 'spare-busy' ? 'blocked' : 'turns';
}

/** True when way B is a different project from way A: the settings or the rules are not the same. */
export function differs(gameA: unknown, rulesA: string | null, gameB: unknown, rulesB: string | null): boolean {
  return canonicalJson(gameA) !== canonicalJson(gameB) || (rulesA ?? '') !== (rulesB ?? '');
}

/** A way may be kept when its dot exists and its play-test said it works. */
export function canKeep(pair: Pick<PairRow, 'dotA' | 'dotB' | 'status'>, dots: readonly { id: number; works: boolean }[], which: 'a' | 'b'): boolean {
  if (pair.status !== 'ready') return false;
  const id = which === 'a' ? pair.dotA : pair.dotB;
  if (id === null) return false;
  return dots.find((d) => d.id === id)?.works === true;
}

/** The wall limit, in seconds, from the sorted sentence to dot B. */
export function pairBudget(mode: PairMode): number {
  return PAIR_WALL_SECONDS[mode];
}

/** True 24 hours after the pair was opened: the Line then keeps Way 1 by itself. */
export function autoKeepDue(pair: Pick<PairRow, 'createdAt' | 'status'>, now: string): boolean {
  return pair.status === 'ready' && Date.parse(now) - Date.parse(pair.createdAt) >= PAIR_AUTO_KEEP_MS;
}

/** What a finished pair does next, from the two play-tests. */
export function pairOutcome(aWorks: boolean, bWorks: boolean | null): 'pick' | 'one-way' | 'both-broken' {
  if (bWorks === null) return 'one-way';
  return !aWorks && !bWorks ? 'both-broken' : 'pick';
}

/** Guests get both ways on their own spare, and not at all while the Line takes turns. */
export function guestBothAllowed(maxSprites: number): boolean {
  return !turnTaking(maxSprites);
}
