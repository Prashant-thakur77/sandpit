import { describe, expect, it } from 'vitest';
import { recoverPlan } from '../src/recover.js';
import type { RecoverInput } from '../src/recover.js';

const base: RecoverInput = {
  sprites: ['pit-sample', 'guest-1'],
  games: [{ id: 1, sprite: 'pit-sample' }],
  dots: [{ id: 1, gameId: 1, scope: 'machine', holderSprite: 'pit-sample' }],
  pending: [], openVisitors: [], others: [], pairs: [],
};
const change = { scope: 'me', sprite: 'pit-sample', gameId: 1, dotId: 5, sentence: 'make the cat fly', at: '2026-12-29T10:00:00Z' };

describe('recoverPlan', () => {
  it('does nothing when the database and the machines agree', () => {
    expect(recoverPlan(base)).toEqual([]);
  });

  it('marks a half-finished change broken, and forgets one whose machine is gone or whose dot was saved', () => {
    expect(recoverPlan({ ...base, pending: [change] })).toEqual([{ kind: 'mark-broken', change }]);
    expect(recoverPlan({ ...base, sprites: ['guest-1'], dots: [], pending: [change] })).toEqual([{ kind: 'forget-change', change }]);
    const saved = { ...base, dots: [...base.dots, { id: 5, gameId: 1, scope: 'machine' as const, holderSprite: 'pit-sample' }], pending: [change] };
    expect(recoverPlan(saved)).toEqual([{ kind: 'forget-change', change }]);
  });

  it('turns dots of a missing machine into folder-kept dots and forgets the machine', () => {
    const plan = recoverPlan({
      ...base,
      dots: [...base.dots, { id: 2, gameId: 1, scope: 'machine', holderSprite: 'pit-sample-ahead' }, { id: 3, gameId: 1, scope: 'files', holderSprite: 'pit-sample-ahead' }],
      others: [{ gameId: 1, key: 'ahead', sprite: 'pit-sample-ahead' }],
    });
    expect(plan).toEqual([
      { kind: 'files-only', dotIds: [2], sprite: 'pit-sample-ahead' },
      { kind: 'forget-other', gameId: 1, key: 'ahead', sprite: 'pit-sample-ahead' },
    ]);
  });

  it('ends every open visit and puts back a fork that still exists', () => {
    const plan = recoverPlan({ ...base, openVisitors: [{ id: 'a', fork: 'guest-1' }, { id: 'b', fork: '' }, { id: 'c', fork: 'guest-2' }] });
    expect(plan).toEqual([
      { kind: 'end-visit', visitorId: 'a', fork: 'guest-1', restore: true },
      { kind: 'end-visit', visitorId: 'b', fork: '', restore: false },
      { kind: 'end-visit', visitorId: 'c', fork: 'guest-2', restore: false },
    ]);
  });

  it('drops a pair that was still building, and a ready pair whose machine is gone', () => {
    const plan = recoverPlan({
      ...base, sprites: ['pit-sample', 'pit-sample-b'],
      pairs: [{ id: 1, forkSprite: 'pit-sample-b', status: 'building' }, { id: 2, forkSprite: 'pit-other-b', status: 'ready' }, { id: 3, forkSprite: 'pit-sample-b', status: 'ready' }, { id: 4, forkSprite: null, status: 'kept-a' }],
    });
    expect(plan).toEqual([{ kind: 'drop-pair', pairId: 1, destroy: 'pit-sample-b' }, { kind: 'drop-pair', pairId: 2, destroy: null }]);
  });
});
