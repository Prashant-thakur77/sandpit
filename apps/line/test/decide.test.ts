import { describe, expect, it } from 'vitest';
import { afterDestroyPlan, needsAhead, planMove, reconcilePlan, turnTaking } from '../src/decide/planMove.js';
import type { AheadInput, MoveInput, PlanDot } from '../src/decide/planMove.js';

const all: AheadInput = { forwardMode: 'ahead', scopeIsMe: true, maxSprites: 8, otherMachine: false, targetOlder: true, currentIsNewestHere: true, currentWorks: true, forkDepth: 1 };

function dot(id: number, extra: Partial<PlanDot> = {}): PlanDot {
  return { id, seq: id, works: true, scope: 'machine', holderSprite: 'pit-sample', hasFolderFile: true, ...extra };
}

function input(extra: Partial<MoveInput> = {}): MoveInput {
  const dots = [dot(1), dot(2), dot(3)];
  return {
    target: dots[1] ?? null, current: dots[2] ?? null, working: 'pit-sample', workingAt: 3, dirty: false, how: 'pull', dots,
    ahead: { forwardMode: 'ahead', scopeIsMe: true, maxSprites: 8, otherMachine: false, forkDepth: 1 },
    ...extra,
  };
}

describe('needsAhead', () => {
  it('is true when every condition holds', () => {
    expect(needsAhead(all)).toBe(true);
  });

  it('is false when any one condition fails', () => {
    const broken: Partial<AheadInput>[] = [
      { forwardMode: 'restore' }, { scopeIsMe: false }, { maxSprites: 3 }, { otherMachine: true },
      { targetOlder: false }, { currentIsNewestHere: false }, { currentWorks: false }, { forkDepth: 9 },
    ];
    for (const change of broken) expect(needsAhead({ ...all, ...change })).toBe(false);
  });

  it('takes turns at three Sprites or fewer', () => {
    expect(turnTaking(3)).toBe(true);
    expect(turnTaking(8)).toBe(false);
  });
});

describe('planMove', () => {
  it('forks the newest dot before a pull back that leaves it behind', () => {
    expect(planMove(input())).toEqual({ kind: 'restore', forkAhead: true, filesOnly: [] });
  });

  it('does not fork for a guest', () => {
    const plan = planMove(input({ ahead: { forwardMode: 'ahead', scopeIsMe: false, maxSprites: 8, otherMachine: false, forkDepth: 1 } }));
    expect(plan).toEqual({ kind: 'restore', forkAhead: false, filesOnly: [] });
  });

  it('does not fork when another machine already exists', () => {
    const plan = planMove(input({ ahead: { forwardMode: 'ahead', scopeIsMe: true, maxSprites: 8, otherMachine: true, forkDepth: 1 } }));
    expect(plan).toEqual({ kind: 'restore', forkAhead: false, filesOnly: [] });
  });

  it('with three Sprites skips the fork and keeps the newer dots in the folder alone', () => {
    const plan = planMove(input({ target: dot(1), ahead: { forwardMode: 'ahead', scopeIsMe: true, maxSprites: 3, otherMachine: false, forkDepth: 1 } }));
    expect(plan).toEqual({ kind: 'restore', forkAhead: false, filesOnly: [2, 3] });
  });

  it('does not fork when the newest dot is broken or the machine is not at it', () => {
    const dots = [dot(1), dot(2), dot(3, { works: false })];
    expect(planMove(input({ dots, current: dots[2] ?? null }))).toMatchObject({ kind: 'restore', forkAhead: false });
    expect(planMove(input({ workingAt: 2 }))).toMatchObject({ kind: 'restore', forkAhead: false });
  });

  it('stays put for a pull to the current dot when nothing is wrong, and restores when the machine is dirty', () => {
    expect(planMove(input({ target: dot(3) }))).toEqual({ kind: 'stay' });
    expect(planMove(input({ target: dot(3), dirty: true }))).toEqual({ kind: 'restore', forkAhead: false, filesOnly: [] });
    expect(planMove(input({ target: dot(3), how: 'button' }))).toEqual({ kind: 'restore', forkAhead: false, filesOnly: [] });
  });

  it('switches machines for a dot held on the other one', () => {
    expect(planMove(input({ target: dot(3, { holderSprite: 'pit-sample-ahead' }), current: dot(2) }))).toEqual({ kind: 'switch', to: 'pit-sample-ahead' });
  });

  it('brings files back for a folder-kept dot, and says too old when it was never filed', () => {
    expect(planMove(input({ target: dot(2, { scope: 'files' }) }))).toEqual({ kind: 'files' });
    expect(planMove(input({ target: dot(2, { scope: 'files', hasFolderFile: false }) }))).toEqual({ kind: 'error', code: 'too-old' });
    expect(planMove(input({ target: null }))).toEqual({ kind: 'error', code: 'no-dot' });
  });
});

describe('reconcilePlan and afterDestroyPlan', () => {
  const dots = [
    { id: 1, holderSprite: 'pit-sample', scope: 'machine' as const, checkpointId: 'golden' },
    { id: 2, holderSprite: 'pit-sample', scope: 'machine' as const, checkpointId: 'd2' },
    { id: 3, holderSprite: 'pit-sample-ahead', scope: 'machine' as const, checkpointId: 'd3' },
  ];

  it('turns a machine dot whose checkpoint is gone into a folder-kept dot', () => {
    expect(reconcilePlan(dots, 'pit-sample', ['golden'])).toEqual([2]);
    expect(reconcilePlan(dots, 'pit-sample', ['golden', 'd2'])).toEqual([]);
  });

  it('hands the dots of a destroyed machine to the working one when it still lists them', () => {
    expect(afterDestroyPlan(dots, 'pit-sample-ahead', ['golden', 'd2', 'd3'])).toEqual([{ id: 3, scope: 'machine' }]);
    expect(afterDestroyPlan(dots, 'pit-sample-ahead', ['golden', 'd2'])).toEqual([{ id: 3, scope: 'files' }]);
  });
});
