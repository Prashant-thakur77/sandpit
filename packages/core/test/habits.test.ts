import { beforeEach, describe, expect, it } from 'vitest';
import { HABIT_KEYS, HABIT_MIN_SAMPLE, computeHabits, sessions, targetOf } from '../src/habits.js';
import type { HabitInput } from '../src/habits.js';
import type { DotRow, MoveRow, ParkedRow } from '../src/types.js';
import { at, cat, dot, move, parkedRow, resetIds } from './fixtures.js';

const input = (over: Partial<HabitInput> = {}): HabitInput => ({ dots: [], moves: [], parked: [], game: cat(), currentDot: null, crossed: [], now: at(10000), ...over });
const habit = (i: HabitInput, key: string) => computeHabits(i).shown.find((h) => h.key === key);

beforeEach(() => resetIds());

describe('habits', () => {
  it('with nothing counted, every habit is "not enough yet" and none is shown', () => {
    const r = computeHabits(input());
    expect(r.shown).toEqual([]);
    expect(r.notEnough).toEqual(HABIT_KEYS);
    expect(HABIT_MIN_SAMPLE).toBe(5);
  });

  it('notebook test 5: small changes, 4 of 5, shown with its count; 4 dots is not enough', () => {
    const dots = [dot({ path: 'rule' }), dot({ path: 'quick' }), dot({ path: 'rule' }), dot({ path: 'rule' }), dot({ path: 'builder' })];
    expect(habit(input({ dots }), 'small-changes')).toEqual({ key: 'small-changes', text: 'Most of your changes are small ones: 4 of 5.', k: 4, n: 5, refs: { dots: [1, 2, 3, 4, 5], moves: [] } });
    const four = computeHabits(input({ dots: dots.slice(0, 4) }));
    expect(four.shown.find((h) => h.key === 'small-changes')).toBeUndefined();
    expect(four.notEnough).toContain('small-changes');
  });

  it('small changes: mostly big says so, and an even split says nothing', () => {
    const big = [dot({ path: 'builder' }), dot({ path: 'builder' }), dot({ path: 'builder' }), dot({ path: 'builder' }), dot({ path: 'rule' })];
    expect(habit(input({ dots: big }), 'small-changes')?.text).toBe('Most of your changes are big ones: 4 of 5.');
    resetIds();
    const even = Array.from({ length: 10 }, (_, i) => dot({ path: i < 5 ? 'rule' : 'builder' }));
    const r = computeHabits(input({ dots: even }));
    expect(r.shown.find((h) => h.key === 'small-changes')).toBeUndefined();
    expect(r.notEnough).not.toContain('small-changes');
  });

  it('small changes leaves out start, night and carry dots', () => {
    const dots = [dot({ kind: 'start', path: null }), dot({ kind: 'night', path: 'builder' }), dot({ kind: 'carry', path: null }), dot(), dot(), dot(), dot()];
    expect(computeHabits(input({ dots })).notEnough).toContain('small-changes');
  });

  it('notebook test 6: goes back by saying it', () => {
    const moves: MoveRow[] = [1, 2, 3, 4, 5].map((id) => move({ id, how: id <= 4 ? 'memory' : 'pull' }));
    expect(habit(input({ moves }), 'goes-back-by-saying')).toMatchObject({ text: 'You go back by saying it 4 of 5 times.', k: 4, n: 5, refs: { moves: [1, 2, 3, 4, 5] } });
    const pulls = [1, 2, 3, 4, 5].map((id) => move({ id, how: id <= 4 ? 'pull' : 'memory' }));
    expect(habit(input({ moves: pulls }), 'goes-back-by-saying')?.text).toBe('You go back by pulling the line 4 of 5 times.');
  });

  it('moves made by an order, a guest reset or going forward are not counted as going back', () => {
    const moves: MoveRow[] = [...[1, 2, 3, 4].map((id) => move({ id, how: 'memory' })), move({ id: 5, how: 'order' }), move({ id: 6, how: 'forward' }), move({ id: 7, how: 'guest-reset' })];
    expect(computeHabits(input({ moves })).notEnough).toContain('goes-back-by-saying');
  });

  it('notebook test 7: says later counts this week, and a crossed-out idea is not counted', () => {
    const now = at(8 * 24 * 60);
    const parked: ParkedRow[] = [
      parkedRow({ id: 1, createdAt: at(0) }), parkedRow({ id: 2, createdAt: at(2 * 24 * 60) }), parkedRow({ id: 3, createdAt: at(3 * 24 * 60) }),
      parkedRow({ id: 4, createdAt: at(4 * 24 * 60) }), parkedRow({ id: 5, createdAt: at(5 * 24 * 60), status: 'tried' }), parkedRow({ id: 6, createdAt: at(6 * 24 * 60), status: 'crossed' }),
    ];
    expect(habit(input({ parked, now }), 'says-later')).toMatchObject({ text: 'You said "later" 4 times this week.', k: 4, n: 5 });
    expect(computeHabits(input({ parked: parked.slice(0, 4), now })).notEnough).toContain('says-later');
  });

  it('says later shows nothing when none was this week', () => {
    const parked = [1, 2, 3, 4, 5].map((id) => parkedRow({ id, createdAt: at(id) }));
    const r = computeHabits(input({ parked, now: at(30 * 24 * 60) }));
    expect(r.shown.find((h) => h.key === 'says-later')).toBeUndefined();
    expect(r.notEnough).not.toContain('says-later');
  });

  it('notebook test 8: a crossed-out habit is not shown and not listed', () => {
    const dots = [dot(), dot(), dot(), dot(), dot()];
    const r = computeHabits(input({ dots, crossed: ['small-changes'] }));
    expect(r.shown.find((h) => h.key === 'small-changes')).toBeUndefined();
    expect(r.notEnough).not.toContain('small-changes');
    expect(computeHabits(input({ crossed: [...HABIT_KEYS] }))).toEqual({ shown: [], notEnough: [] });
  });

  it('favourite thing: the thing changed most, when it leads by two', () => {
    const s = ['make the cat purple', 'make the cat bigger', 'make the cat jump higher', 'the cat should be faster', 'make the sky pink', 'add a dragon'];
    const dots = s.map((sentence) => dot({ sentence }));
    expect(habit(input({ dots }), 'favourite-thing')).toMatchObject({ text: 'You change the cat the most: 4 of 5.', k: 4, n: 5, refs: { dots: [1, 2, 3, 4] } });
  });

  it('favourite thing says nothing when two things are close', () => {
    const s = ['make the cat purple', 'make the cat bigger', 'make the cat faster', 'make the sky pink', 'make the sky red', 'the ground is green'];
    const r = computeHabits(input({ dots: s.map((sentence) => dot({ sentence })) }));
    expect(r.shown.find((h) => h.key === 'favourite-thing')).toBeUndefined();
    expect(r.notEnough).not.toContain('favourite-thing');
  });

  it('targetOf finds the earliest thing a sentence names', () => {
    expect(targetOf('make the sky match the cat', cat())).toBe('sky');
    expect(targetOf('Make the CAT purple!', cat())).toBe('cat');
    expect(targetOf('make the blob slow', cat())).toBe('blob');
    expect(targetOf('scatter the catalogue', cat())).toBeNull();
    expect(targetOf('make it faster', cat())).toBeNull();
  });

  it('after a broken one: going back 3 of 5', () => {
    const dots: DotRow[] = [dot({ id: 1 })];
    const moves: MoveRow[] = [];
    for (let i = 0; i < 5; i += 1) {
      const id = 2 + i * 2;
      dots.push(dot({ id, works: false, createdAt: at(id * 10) }));
      if (i < 3) moves.push(move({ id: i + 1, how: 'pull', fromDot: id, toDot: 1, at: at(id * 10 + 1) }));
      dots.push(dot({ id: id + 1, createdAt: at(id * 10 + 5) }));
    }
    expect(habit(input({ dots, moves }), 'after-broken-goes-back')).toMatchObject({ text: 'After a broken one, you go back 3 of 5 times.', k: 3, n: 5, refs: { dots: [2, 4, 6, 8, 10], moves: [1, 2, 3] } });
  });

  it('after a broken one: carrying on, and a go-back made by the order is left out', () => {
    const dots: DotRow[] = [dot({ id: 1 })];
    const moves: MoveRow[] = [];
    for (let i = 0; i < 6; i += 1) {
      const id = 2 + i * 2;
      dots.push(dot({ id, works: false, createdAt: at(id * 10) }));
      if (i === 0) moves.push(move({ id: 1, how: 'order', fromDot: id, toDot: 1, at: at(id * 10 + 1) }));
      dots.push(dot({ id: id + 1, createdAt: at(id * 10 + 5) }));
    }
    expect(habit(input({ dots, moves }), 'after-broken-goes-back')).toMatchObject({ text: 'After a broken one, you keep going 5 of 5 times.', k: 0, n: 5 });
  });

  it('keeps Way 1 of both ways', () => {
    const dots: DotRow[] = [dot({ id: 1 })];
    for (let i = 0; i < 5; i += 1) {
      const a = 10 + i * 10;
      const parent = i === 0 ? 1 : a - 8;
      dots.push(dot({ id: a, kind: 'both-a', parentDot: parent }), dot({ id: a + 1, kind: 'both-b', parentDot: parent }));
      if (i < 4) dots.push(dot({ id: a + 2, parentDot: a }));
      else dots.push(dot({ id: a + 2, kind: 'carry', parentDot: a + 1 }));
    }
    expect(habit(input({ dots }), 'keeps-first-of-both')).toMatchObject({ text: 'When I make it two ways, you keep Way 1 4 of 5 times.', k: 4, n: 5 });
  });

  it('a pair with no pick yet is not counted', () => {
    const dots = [dot({ id: 1 }), dot({ id: 2, kind: 'both-a', parentDot: 1 }), dot({ id: 3, kind: 'both-b', parentDot: 1 })];
    expect(computeHabits(input({ dots })).notEnough).toContain('keeps-first-of-both');
  });

  it('sessions: runs with no gap of 30 minutes; the run still going is left out', () => {
    const dots = [dot({ createdAt: at(0) }), dot({ createdAt: at(10) }), dot({ createdAt: at(39) }), dot({ createdAt: at(100) }), dot({ createdAt: at(129) })];
    expect(sessions(dots, [], at(140))).toEqual([3]);
    expect(sessions(dots, [], at(159))).toEqual([3, 2]);
    expect(sessions(dots, [parkedRow({ id: 1, createdAt: at(60) })], at(500))).toEqual([4, 2]);
    expect(sessions([], [], at(0))).toEqual([]);
  });

  it('session length: the middle count of five sessions', () => {
    const dots: DotRow[] = [];
    [1, 2, 3, 4, 6].forEach((count, s) => { for (let i = 0; i < count; i += 1) dots.push(dot({ createdAt: at(s * 100 + i) })); });
    expect(habit(input({ dots }), 'session-length')).toMatchObject({ text: 'You usually say about 3 things each time.', k: 3, n: 5 });
  });

  it('no habit is about speed, time of day, mistakes or mood', () => {
    const dots = Array.from({ length: 12 }, (_, i) => dot({ works: i % 3 !== 0, createdAt: at(i * 100) }));
    const moves = [1, 2, 3, 4, 5].map((id) => move({ id, how: 'memory', at: at(5000 + id) }));
    for (const h of computeHabits(input({ dots, moves })).shown) expect(h.text).not.toMatch(/fast|slow|quick|late|early|morning|night|mistake|wrong|sad|happy|angry|bad/iu);
  });
});
