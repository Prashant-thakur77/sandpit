import { describe, expect, it } from 'vitest';
import { GUEST_QUEUE_MAX, GUEST_REQUESTS_PER_MINUTE, mayTakeFork, queueHasRoom, GUEST_DAILY_USD, VISITOR_BUDGET, aboutSeconds, allowedKind, budgetLeft, guestMay, guestScopeOk, guestSentence, liveState, queuePlace, visitLimit } from '../src/guestlimits.js';
import type { LiveInput, Visitor } from '../src/guestlimits.js';
import { sortSentence } from '../src/sorter.js';
import { CATEGORIES } from '../src/types.js';
import { SAMPLE_SENTENCES, at, cat } from './fixtures.js';

const visitor = (over: Partial<Visitor> = {}): Visitor => ({ startedAt: at(0), changes: 0, wrecks: 0, usd: 0, ...over });
const live = (over: Partial<LiveInput> = {}): LiveInput => ({ driver: 'sprites', maxSprites: 10, forkAnswers: true, guestUsdToday: 0, visitsLastHour: 0, queueLength: 0, ...over });

describe('guest limits', () => {
  it('the visitor budget is 8 changes, 3 wrecks, 10 minutes and 0.40', () => {
    expect(VISITOR_BUDGET).toEqual({ changes: 8, wrecks: 3, seconds: 600, usd: 0.4 });
    expect(GUEST_DAILY_USD).toBe(5);
  });

  it('what is left', () => {
    expect(budgetLeft(visitor(), at(0))).toEqual({ changes: 8, wrecks: 3, seconds: 600, usd: 0.4, blocked: null });
    expect(budgetLeft(visitor({ changes: 3, wrecks: 1, usd: 0.1 }), at(4))).toEqual({ changes: 5, wrecks: 2, seconds: 360, usd: 0.3, blocked: null });
    expect(budgetLeft(visitor({ changes: 20, wrecks: 9, usd: 3 }), at(60))).toEqual({ changes: 0, wrecks: 0, seconds: 0, usd: 0, blocked: 'time' });
  });

  it.each([
    [visitor({ changes: 8 }), 'changes'], [visitor({ wrecks: 3 }), 'wrecks'], [visitor({ usd: 0.4 }), 'spend'], [visitor({ changes: 7, wrecks: 2, usd: 0.39 }), null],
  ] as const)('%j is blocked by %s', (v, blocked) => {
    expect(budgetLeft(v, at(1)).blocked).toBe(blocked);
  });

  it('the eighth change is allowed and the ninth is not', () => {
    expect(guestMay('change', visitor({ changes: 7 }), at(1))).toEqual({ ok: true });
    expect(guestMay('change', visitor({ changes: 8 }), at(1))).toEqual({ ok: false, childText: 'You have used all your goes. Thanks for playing!' });
  });

  it('the third wreck is allowed and the fourth is not', () => {
    expect(guestMay('wreck', visitor({ wrecks: 2 }), at(1))).toEqual({ ok: true });
    expect(guestMay('wreck', visitor({ wrecks: 3 }), at(1))).toEqual({ ok: false, childText: 'You have used your 3 wrecks.' });
  });

  it('with the spend used up, changes stop and going back still works', () => {
    const v = visitor({ usd: 0.4 });
    expect(guestMay('change', v, at(1))).toEqual({ ok: false, childText: 'You have used the building budget for this visit. You can still go back.' });
    expect(guestMay('move', v, at(1))).toEqual({ ok: true });
    expect(guestMay('wreck', v, at(1))).toEqual({ ok: true });
    expect(guestMay('move', visitor({ changes: 8, wrecks: 3 }), at(1))).toEqual({ ok: true });
  });

  it('after 10 minutes, or once the visit ended, nothing is allowed', () => {
    expect(guestMay('move', visitor(), at(9)).ok).toBe(true);
    for (const action of ['change', 'wreck', 'move'] as const) {
      expect(guestMay(action, visitor(), at(10))).toEqual({ ok: false, childText: 'Your time is up.' });
      expect(guestMay(action, visitor({ endedAt: at(2) }), at(3))).toEqual({ ok: false, childText: 'Your time is up.' });
    }
  });

  it('a guest may change the game, go back, go forward, try both ways and say it again', () => {
    expect(CATEGORIES.filter(allowedKind)).toEqual(['change', 'go-back', 'both-ways', 'say-again', 'forward']);
  });

  it.each(['later', 'standing-order', 'ask-grown-up', 'drawing'] as const)('a guest %s sentence gets the guest line', (kind) => {
    expect(guestSentence(kind)).toEqual({ allowed: false, answer: 'guest-line', childText: 'This one is for your own sandpit. Here you can change the game, go back, and try both ways.' });
  });

  it('other guest sentences', () => {
    expect(guestSentence('change')).toEqual({ allowed: true });
    expect(guestSentence('not-a-game-thing')).toEqual({ allowed: false, answer: 'not-a-game-thing' });
  });

  it('all 12 sample sentences sort as a change a guest may make', () => {
    const ctx = { game: cat(), notebookWords: [], hasAhead: false, pairOpen: false, pendingYesNo: false };
    for (const s of SAMPLE_SENTENCES) {
      const r = sortSentence(s, ctx);
      expect(r.kind === 'sorted' ? r.slots.as : r.kind, s).toBe('change');
    }
  });

  it('a guest request may name its own visit and nothing else', () => {
    expect(guestScopeOk('v-abc', 'v-abc')).toBe(true);
    expect(guestScopeOk('v-abc-git', 'v-abc')).toBe(true);
    expect(guestScopeOk('me', 'v-abc')).toBe(false);
    expect(guestScopeOk('v-other', 'v-abc')).toBe(false);
    expect(guestScopeOk('', '')).toBe(false);
  });

  it.each([
    [live(), 'live'], [live({ driver: 'local' }), 'stand-in'], [live({ maxSprites: 3 }), 'recording'], [live({ maxSprites: 4 }), 'live'],
    [live({ forkAnswers: false }), 'recording'], [live({ guestUsdToday: 5 }), 'recording'], [live({ guestUsdToday: 4.99 }), 'live'],
    [live({ visitsLastHour: 61 }), 'recording'], [live({ visitsLastHour: 60 }), 'live'], [live({ queueLength: 10 }), 'recording'], [live({ queueLength: 9 }), 'live'],
  ] as const)('%j is %s', (input, state) => {
    expect(liveState(input)).toBe(state);
  });

  it('queue place and the wait', () => {
    expect(queuePlace(['a', 'b', 'c'], 'a')).toBe(1);
    expect(queuePlace(['a', 'b', 'c'], 'c')).toBe(3);
    expect(queuePlace(['a'], 'z')).toBe(0);
    const open = [{ startedAt: at(0) }, { startedAt: at(3) }];
    expect(aboutSeconds(1, open, at(4))).toBe(360);
    expect(aboutSeconds(2, open, at(4))).toBe(360);
    expect(aboutSeconds(3, open, at(4))).toBe(960);
    expect(aboutSeconds(0, open, at(4))).toBe(0);
    expect(aboutSeconds(1, [], at(4))).toBe(0);
    expect(aboutSeconds(1, [{ startedAt: at(0) }], at(30))).toBe(0);
  });

  it('3 visits an hour and 10 a day for one address', () => {
    const now = 100 * 3600000;
    const ago = (minutes: number) => now - minutes * 60000;
    expect(visitLimit([], now)).toEqual({ ok: true });
    expect(visitLimit([ago(5), ago(20)], now)).toEqual({ ok: true });
    expect(visitLimit([ago(5), ago(20), ago(59)], now)).toEqual({ ok: false, why: 'hour' });
    expect(visitLimit([ago(5), ago(20), ago(60)], now)).toEqual({ ok: true });
    const day = Array.from({ length: 10 }, (_, i) => ago(90 + i * 120));
    expect(visitLimit(day, now)).toEqual({ ok: false, why: 'day' });
    expect(visitLimit(day.slice(1), now)).toEqual({ ok: true });
    expect(visitLimit(Array.from({ length: 10 }, (_, i) => ago(24 * 60 + i)), now)).toEqual({ ok: true });
  });
});

describe('guest queue and request limits', () => {
  it('gives a free fork to the head of the queue and to nobody behind it', () => {
    expect(mayTakeFork([], 'new')).toBe(true);
    expect(mayTakeFork(['a', 'b'], 'a')).toBe(true);
    expect(mayTakeFork(['a', 'b'], 'b')).toBe(false);
    expect(mayTakeFork(['a'], 'new')).toBe(false);
  });
  it('closes the queue at its limit', () => {
    expect(queueHasRoom(0)).toBe(true);
    expect(queueHasRoom(GUEST_QUEUE_MAX - 1)).toBe(true);
    expect(queueHasRoom(GUEST_QUEUE_MAX)).toBe(false);
  });
  it('leaves room for a page that polls', () => {
    expect(GUEST_REQUESTS_PER_MINUTE).toBeGreaterThanOrEqual(60);
  });
});
