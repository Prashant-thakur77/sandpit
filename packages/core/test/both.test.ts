import { describe, expect, it } from 'vitest';
import { autoKeepDue, canKeep, chooseMode, differs, guestBothAllowed, pairBudget, pairOutcome, spareFor, spareName } from '../src/both.js';
import { alternative, rulePath } from '../src/rulepath.js';
import { cat } from './fixtures.js';

describe('both ways', () => {
  it('uses the spare machine when there is room, takes turns when there is none, and waits for a night offer', () => {
    expect(spareName('pit-sample')).toBe('pit-sample-b');
    expect(spareFor(['line', 'pit-sample'], 8, 'pit-sample')).toEqual({ use: 'pit-sample-b' });
    expect(spareFor(['line', 'pit-sample', 'pit-sample-b'], 8, 'pit-sample')).toEqual({ use: 'pit-sample-b' });
    expect(spareFor(['line', 'pit-sample'], 3, 'pit-sample')).toEqual({ use: 'pit-sample-b' });
    expect(spareFor(['line', 'pit-sample', 'pit-sample-ahead'], 3, 'pit-sample')).toEqual({ wait: 'no-spare' });
    expect(spareFor(['pit-sample', 'guest-1'], 3, 'pit-sample')).toEqual({ wait: 'no-spare' });
    expect(spareFor(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], 8, 'pit-sample')).toEqual({ wait: 'no-spare' });
    expect(spareFor(['pit-sample'], 8, 'pit-sample', true)).toEqual({ wait: 'spare-busy' });
    expect(chooseMode({ use: 'pit-sample-b' })).toBe('two');
    expect(chooseMode({ wait: 'no-spare' })).toBe('turns');
    expect(chooseMode({ wait: 'spare-busy' })).toBe('blocked');
  });

  it('says two projects differ when the settings or the rules differ', () => {
    const a = cat();
    const b = cat();
    expect(differs(a, null, b, null)).toBe(false);
    expect(differs(a, 'x', b, 'x')).toBe(false);
    b.hero.color = 'violet';
    expect(differs(a, null, b, null)).toBe(true);
    expect(differs(a, 'x', a, 'y')).toBe(true);
  });

  it('lets a way be kept when its dot works and the pair is ready', () => {
    const dots = [{ id: 4, works: true }, { id: 5, works: false }];
    const pair = { dotA: 4, dotB: 5, status: 'ready' as const };
    expect(canKeep(pair, dots, 'a')).toBe(true);
    expect(canKeep(pair, dots, 'b')).toBe(false);
    expect(canKeep({ ...pair, status: 'building' }, dots, 'a')).toBe(false);
    expect(canKeep({ ...pair, dotB: null }, dots, 'b')).toBe(false);
  });

  it('has a wall limit per mode and keeps Way 1 after a day', () => {
    expect(pairBudget('two')).toBe(150);
    expect(pairBudget('turns')).toBe(210);
    const pair = { createdAt: '2026-12-29T10:00:00.000Z', status: 'ready' as const };
    expect(autoKeepDue(pair, '2026-12-30T09:59:59.000Z')).toBe(false);
    expect(autoKeepDue(pair, '2026-12-30T10:00:00.000Z')).toBe(true);
    expect(autoKeepDue({ ...pair, status: 'kept-a' }, '2026-12-31T10:00:00.000Z')).toBe(false);
  });

  it('closes the pair when neither way works and shows one way when there is no second', () => {
    expect(pairOutcome(true, true)).toBe('pick');
    expect(pairOutcome(false, true)).toBe('pick');
    expect(pairOutcome(false, false)).toBe('both-broken');
    expect(pairOutcome(true, null)).toBe('one-way');
    expect(guestBothAllowed(8)).toBe(true);
    expect(guestBothAllowed(3)).toBe(false);
  });

  it('makes a second way by the fixed table: a stronger step, a partner colour, or none', () => {
    const game = cat();
    const jump = rulePath('make the cat jump higher', game);
    const jumpB = jump ? alternative(jump, game) : null;
    expect(jump?.patch).toEqual([{ op: 'replace', path: '/hero/jump', value: 650 }]);
    expect(jumpB?.patch).toEqual([{ op: 'replace', path: '/hero/jump', value: 780 }]);
    const sky = rulePath('make the sky pink', game);
    expect(sky ? alternative(sky, game)?.patch : null).toEqual([{ op: 'replace', path: '/world/sky', value: 'cream' }]);
    const robot = rulePath('turn the cat into a robot', game);
    expect(robot ? alternative(robot, game) : 'none').toBeNull();
  });
});
