import { describe, expect, it } from 'vitest';
import { naturalBreakage } from '../src/natural.js';
import type { NaturalDot, NaturalMove } from '../src/natural.js';

const dot = (id: number, path: string | null, works: boolean, gameId = 1): NaturalDot => ({ id, gameId, seq: id, path, works });
const move = (id: number, fromDot: number | null, toDot: number, how: string, gameId = 1): NaturalMove => ({ id, gameId, fromDot, toDot, how });

describe('naturalBreakage', () => {
  it('counts nothing on an empty line', () => {
    expect(naturalBreakage([], [])).toEqual({ builderChanges: 0, broke: 0, byOrder: 0, byHand: 0, byLaterDot: 0, notRecovered: 0, breaks: [] });
  });

  it('counts builder dots alone, and broken ones among them', () => {
    const got = naturalBreakage([dot(1, null, true), dot(2, 'rule', false), dot(3, 'quick', true), dot(4, 'builder', true), dot(5, 'builder', false)], []);
    expect(got.builderChanges).toBe(2);
    expect(got.broke).toBe(1);
    expect(got.notRecovered).toBe(1);
    expect(got.breaks).toEqual([{ dotId: 5, gameId: 1, recovery: 'none' }]);
  });

  it('tells a restore by order from one made by hand', () => {
    const dots = [dot(1, null, true), dot(2, 'builder', false), dot(3, 'builder', false), dot(4, 'builder', false)];
    const moves = [move(1, 2, 1, 'order'), move(2, 3, 1, 'pull'), move(3, 4, 1, 'button')];
    const got = naturalBreakage(dots, moves);
    expect(got).toMatchObject({ builderChanges: 3, broke: 3, byOrder: 1, byHand: 2, byLaterDot: 0, notRecovered: 0 });
  });

  it('counts a go-back by memory as made by hand', () => {
    expect(naturalBreakage([dot(1, null, true), dot(2, 'builder', false)], [move(1, 2, 1, 'memory')]).byHand).toBe(1);
  });

  it('takes the earliest move away from the broken dot', () => {
    const dots = [dot(1, null, true), dot(2, 'builder', false)];
    expect(naturalBreakage(dots, [move(7, 2, 1, 'pull'), move(3, 2, 1, 'order')]).breaks[0]?.recovery).toBe('order');
  });

  it('counts a later working dot when nothing was restored', () => {
    const got = naturalBreakage([dot(1, null, true), dot(2, 'builder', false), dot(3, 'builder', true)], []);
    expect(got).toMatchObject({ builderChanges: 2, broke: 1, byLaterDot: 1, notRecovered: 0 });
  });

  it('does not count a move to a broken dot, a move forward, a guest reset or another game', () => {
    const dots = [dot(1, null, false), dot(2, 'builder', false), dot(9, null, true, 2), dot(10, 'builder', true, 2)];
    const moves = [move(1, 2, 1, 'pull'), move(2, 2, 9, 'pull'), move(3, 2, 1, 'forward'), move(4, 2, 1, 'guest-reset'), move(5, 2, 9, 'order', 2)];
    const got = naturalBreakage(dots, moves);
    expect(got).toMatchObject({ builderChanges: 2, broke: 1, byOrder: 0, byHand: 0, byLaterDot: 0, notRecovered: 1 });
  });

  it('adds up: every broken change has one recovery', () => {
    const dots = [dot(1, null, true), dot(2, 'builder', false), dot(3, 'builder', false), dot(4, 'builder', true), dot(5, 'builder', false)];
    const got = naturalBreakage(dots, [move(1, 2, 1, 'order')]);
    expect(got.byOrder + got.byHand + got.byLaterDot + got.notRecovered).toBe(got.broke);
    expect(got.breaks.map((b) => b.recovery)).toEqual(['order', 'later-dot', 'none']);
  });
});
