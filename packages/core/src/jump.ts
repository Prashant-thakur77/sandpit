// The jump rule: is a memory search clear enough to go straight to a dot, or does the child pick?
// Source: hackathon/specs/memory.md section 4. Thresholds are data in data/jump.json.
// Starting values. The even-numbered outside phrases never produced a jump under them, so they were left unchanged.
import { JUMP_DATA } from './data.js';
import type { MemoryHit } from './types.js';

export const JUMP = {
  K: JUMP_DATA.K,
  MARGIN: JUMP_DATA.MARGIN,
  FLOOR: JUMP_DATA.FLOOR,
  AGREE_TOP: JUMP_DATA.AGREE_TOP,
  AGREE_MIN: JUMP_DATA.AGREE_MIN,
  MAX_OPTIONS: JUMP_DATA.MAX_OPTIONS,
  SINGLE_LEAD: JUMP_DATA.SINGLE_LEAD,
} as const;

export type JumpThresholds = typeof JUMP;
export type JumpHit = Pick<MemoryHit, 'score' | 'ranks'> & { dotId?: number };

export type JumpDecision =
  | { kind: 'jump'; dotId: number; margin: number; agree: number; why: 'clear-lead' }
  | { kind: 'review'; options: number[]; why: 'close' | 'one-way-only' | 'broken' }
  | { kind: 'none'; why: 'no-hits' | 'below-floor' };

const FRAMES = [...JUMP_DATA.frames].sort((a, b) => b.length - a.length);
const STOP = new Set(JUMP_DATA.stopWords);

/** The words of a go-back phrase that are worth searching for. */
export function cleanPhrase(phrase: string): string {
  const lower = phrase.toLowerCase().replace(/\s+/gu, ' ').trim();
  let rest = lower;
  for (const frame of FRAMES) {
    if (rest === frame || rest.startsWith(`${frame} `)) { rest = rest.slice(frame.length).trim(); break; }
  }
  const words = rest.split(' ').filter((w) => w !== '' && !STOP.has(w));
  return words.length === 0 ? lower : words.join(' ');
}

function options(hits: readonly JumpHit[], max: number): number[] {
  return hits.slice(0, max).map((h) => h.dotId).filter((id): id is number => id !== undefined);
}

/** Jump, show up to three to pick from, or say nothing was found. Hits are best first. */
export function decide(hits: readonly JumpHit[], t: JumpThresholds = JUMP): JumpDecision {
  const top = hits[0];
  if (!top) return { kind: 'none', why: 'no-hits' };
  if (top.score < t.FLOOR) return { kind: 'none', why: 'below-floor' };
  const agree = Object.values(top.ranks).filter((r) => typeof r === 'number' && r <= t.AGREE_TOP).length;
  if (agree < t.AGREE_MIN) return { kind: 'review', options: options(hits, t.MAX_OPTIONS), why: 'one-way-only' };
  const margin = top.score - (hits[1]?.score ?? 0);
  if (margin < t.MARGIN) return { kind: 'review', options: options(hits, t.MAX_OPTIONS), why: 'close' };
  if (top.dotId === undefined) return { kind: 'review', options: [], why: 'close' };
  return { kind: 'jump', dotId: top.dotId, margin, agree, why: 'clear-lead' };
}

/** A jump to a broken dot is turned into a review, so the child confirms. */
export function confirmIfBroken(decision: JumpDecision, works: (dotId: number) => boolean): JumpDecision {
  if (decision.kind === 'jump' && !works(decision.dotId)) return { kind: 'review', options: [decision.dotId], why: 'broken' };
  return decision;
}

/** The rule for the single-mode arms of the comparison table (keyword alone, dense alone). */
export function decideSingle(hits: readonly { dotId: number; score: number }[], t: JumpThresholds = JUMP):
  | { kind: 'jump'; dotId: number } | { kind: 'review'; options: number[] } | { kind: 'none' } {
  const top = hits[0];
  if (!top) return { kind: 'none' };
  const second = hits[1];
  if (!second || top.score - second.score >= t.SINGLE_LEAD * top.score) return { kind: 'jump', dotId: top.dotId };
  return { kind: 'review', options: hits.slice(0, t.MAX_OPTIONS).map((h) => h.dotId) };
}
