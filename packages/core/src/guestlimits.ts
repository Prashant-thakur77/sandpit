// Guests: the per-visitor budget and the rule that guest requests are game changes and nothing else.
// Source: hackathon/specs/guest.md sections 2.3, 2.4, 2.9 and 4. Guests never reach the child's Sprite or Notebook.
import { line } from './childwords.js';
import { BUDGET_DATA } from './data.js';
import type { Category } from './types.js';

export interface Visitor { startedAt: string; changes: number; wrecks: number; usd: number; endedAt?: string | null }
export type Blocked = null | 'changes' | 'wrecks' | 'time' | 'spend';
export interface VisitorLeft { changes: number; wrecks: number; seconds: number; usd: number; blocked: Blocked }

export const VISITOR_BUDGET = BUDGET_DATA.perVisitor;
export const GUEST_DAILY_USD = 5;
export const GUEST_VISITS_PER_HOUR_ALL = 60;
export const GUEST_QUEUE_MAX = 10;

const GUEST_KINDS: readonly Category[] = ['change', 'go-back', 'forward', 'both-ways', 'say-again'];

/** What a visitor has left. `blocked` names the limit reached; changes come before wrecks, time and spend. */
export function budgetLeft(visitor: Visitor, now: string): VisitorLeft {
  const elapsed = Math.max(0, Math.floor((Date.parse(now) - Date.parse(visitor.startedAt)) / 1000));
  const left = {
    changes: Math.max(0, VISITOR_BUDGET.changes - visitor.changes),
    wrecks: Math.max(0, VISITOR_BUDGET.wrecks - visitor.wrecks),
    seconds: Math.max(0, VISITOR_BUDGET.seconds - elapsed),
    usd: Math.max(0, Math.round((VISITOR_BUDGET.usd - visitor.usd) * 1e6) / 1e6),
  };
  let blocked: Blocked = null;
  if (left.seconds === 0) blocked = 'time';
  else if (left.changes === 0) blocked = 'changes';
  else if (left.wrecks === 0) blocked = 'wrecks';
  else if (left.usd === 0) blocked = 'spend';
  return { ...left, blocked };
}

export type GuestAction = 'change' | 'wreck' | 'move';

/** May the visitor do this now? Going back is free and is never blocked while the visit is open. */
export function guestMay(action: GuestAction, visitor: Visitor, now: string): { ok: true } | { ok: false; childText: string } {
  const left = budgetLeft(visitor, now);
  if (left.seconds === 0 || (visitor.endedAt !== undefined && visitor.endedAt !== null)) return { ok: false, childText: line('guest-time-up') };
  if (action === 'move') return { ok: true };
  if (action === 'wreck') return left.wrecks > 0 ? { ok: true } : { ok: false, childText: line('guest-wrecks-used') };
  if (left.changes === 0) return { ok: false, childText: 'You have used all your goes. Thanks for playing!' };
  if (left.usd === 0) return { ok: false, childText: line('guest-spend-used') };
  return { ok: true };
}

/** A guest may change the game, go back, go forward, try both ways and say it again. Nothing else. */
export function allowedKind(kind: Category): boolean {
  return GUEST_KINDS.includes(kind);
}

/**
 * What a guest's sorted sentence may do. `not-a-game-thing` answers as for the child;
 * the Notebook, standing orders, the grown-up and the family's drawings are not for guests.
 */
export function guestSentence(kind: Category): { allowed: true } | { allowed: false; answer: 'not-a-game-thing' } | { allowed: false; answer: 'guest-line'; childText: string } {
  if (allowedKind(kind)) return { allowed: true };
  if (kind === 'not-a-game-thing') return { allowed: false, answer: 'not-a-game-thing' };
  return { allowed: false, answer: 'guest-line', childText: line('guest-not-allowed-long') };
}

/** The scopes a guest request may name: its own visit, and that visit's git twin. Never `me`. */
export function guestScopeOk(scope: string, visitorId: string): boolean {
  return visitorId !== '' && (scope === visitorId || scope === `${visitorId}-git`);
}

export interface LiveInput {
  driver: 'local' | 'sprites';
  maxSprites: number;
  /** False when no guest fork answered its health check within 20 s of a start. */
  forkAnswers: boolean;
  guestUsdToday: number;
  visitsLastHour: number;
  queueLength: number;
}

export function liveState(input: LiveInput): 'live' | 'recording' | 'stand-in' {
  if (input.driver === 'local') return 'stand-in';
  if (input.maxSprites <= 3 || !input.forkAnswers || input.guestUsdToday >= GUEST_DAILY_USD || input.visitsLastHour > GUEST_VISITS_PER_HOUR_ALL || input.queueLength >= GUEST_QUEUE_MAX) return 'recording';
  return 'live';
}

/** 1 for the head of the queue; 0 when the visitor is not waiting. */
export function queuePlace(queue: readonly string[], visitorId: string): number {
  return queue.indexOf(visitorId) + 1;
}

/** The wait: what is left of the visit that ends soonest, plus 600 s for each further pair of places. */
export function aboutSeconds(place: number, openVisits: readonly { startedAt: string }[], now: string): number {
  if (place < 1) return 0;
  const lefts = openVisits.map((v) => Math.max(0, VISITOR_BUDGET.seconds - Math.floor((Date.parse(now) - Date.parse(v.startedAt)) / 1000)));
  const soonest = lefts.length > 0 ? Math.min(...lefts) : 0;
  return soonest + Math.floor((place - 1) / 2) * VISITOR_BUDGET.seconds;
}

/** At most 3 visits an hour and 10 a day per address key. `history` holds start times in milliseconds. */
export function visitLimit(history: readonly number[], now: number): { ok: boolean; why?: 'hour' | 'day' } {
  const hour = history.filter((t) => now - t < 3600000 && t <= now).length;
  const day = history.filter((t) => now - t < 86400000 && t <= now).length;
  if (hour >= BUDGET_DATA.visits.perHour) return { ok: false, why: 'hour' };
  if (day >= BUDGET_DATA.visits.perDay) return { ok: false, why: 'day' };
  return { ok: true };
}

/** Requests a visitor may send in a minute, counting the page's own polling. One more is answered 429. */
export const GUEST_REQUESTS_PER_MINUTE = 120;

/** A free fork goes to the head of the queue: a visitor further back waits, and a visitor who never queued takes it only when nobody waits. */
export function mayTakeFork(queue: readonly string[], visitorId: string): boolean {
  return queue.length === 0 || queue[0] === visitorId;
}

/** May one more visitor join the queue? */
export function queueHasRoom(queueLength: number): boolean {
  return queueLength < GUEST_QUEUE_MAX;
}
