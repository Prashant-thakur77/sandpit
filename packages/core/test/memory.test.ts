import { describe, expect, it } from 'vitest';
import jumpData from '../data/jump.json' with { type: 'json' };
import { JUMP, cleanPhrase, confirmIfBroken, decide, decideSingle } from '../src/jump.js';
import type { JumpHit } from '../src/jump.js';
import { rrf } from '../src/rrf.js';

const hit = (dotId: number, score: number, ranks: JumpHit['ranks']): JumpHit => ({ dotId, score, ranks });

describe('rrf', () => {
  it('adds 1 / (60 + rank) over the clauses that hold a dot', () => {
    const r = rrf({ dense: [1, 2, 3], sparse: [2, 1], keyword: [2] });
    expect(r.map((h) => h.id)).toEqual([2, 1, 3]);
    expect(r[0]?.score).toBeCloseTo(1 / 62 + 1 / 61 + 1 / 61, 12);
    expect(r[0]?.ranks).toEqual({ dense: 2, sparse: 1, keyword: 1 });
    expect(r[1]?.score).toBeCloseTo(1 / 61 + 1 / 62, 12);
    expect(r[2]).toEqual({ id: 3, score: 1 / 63, ranks: { dense: 3 } });
  });

  it('a dot at rank 1 in three clauses beats a dot at rank 1 in one', () => {
    expect(rrf({ dense: [7, 9], sparse: [7], keyword: [9, 7] })[0]?.id).toBe(7);
  });

  it('on a tie the newer dot comes before the older', () => {
    expect(rrf({ dense: [4], sparse: [8] }).map((h) => h.id)).toEqual([8, 4]);
  });

  it('on a tied score the better single rank wins', () => {
    const r = rrf({ a: [1, 2], b: [2, 1] });
    expect(r.map((h) => h.id)).toEqual([2, 1]);
    expect(r[0]?.score).toBeCloseTo(r[1]?.score ?? 0, 12);
  });

  it('a dot listed twice in one clause counts once, at its better rank', () => {
    expect(rrf({ dense: [5, 5, 6] })).toEqual([{ id: 5, score: 1 / 61, ranks: { dense: 1 } }, { id: 6, score: 1 / 62, ranks: { dense: 2 } }]);
  });

  it('takes another k, and gives nothing for nothing', () => {
    expect(rrf({ dense: [1] }, 10)[0]?.score).toBe(1 / 11);
    expect(rrf({})).toEqual([]);
    expect(rrf({ dense: [], sparse: [] })).toEqual([]);
  });
});

describe('jump rule', () => {
  const two = 2 / 61;

  it('the thresholds are the data file', () => {
    expect(JUMP).toEqual({ K: 60, MARGIN: 0.0015, FLOOR: 0.017, AGREE_TOP: 3, AGREE_MIN: 2, MAX_OPTIONS: 3, SINGLE_LEAD: 0.15 });
    expect(jumpData.source).toContain('not tuned yet');
  });

  it('no hits: nothing found', () => {
    expect(decide([])).toEqual({ kind: 'none', why: 'no-hits' });
  });

  it('a top hit found by one clause alone is below the floor', () => {
    expect(decide([hit(3, 1 / 61, { dense: 1 })])).toEqual({ kind: 'none', why: 'below-floor' });
  });

  it('a clear lead with two clauses agreeing jumps', () => {
    const d = decide([hit(3, two, { dense: 1, sparse: 1 }), hit(4, 1 / 62, { keyword: 2 })]);
    expect(d).toMatchObject({ kind: 'jump', dotId: 3, agree: 2, why: 'clear-lead' });
    expect(d.kind === 'jump' ? d.margin : 0).toBeCloseTo(two - 1 / 62, 12);
  });

  it('a single hit that two clauses agree on jumps', () => {
    expect(decide([hit(9, two, { dense: 1, keyword: 1 })]).kind).toBe('jump');
  });

  it('two hits that are close are shown to pick from', () => {
    const d = decide([hit(3, two, { dense: 1, sparse: 1 }), hit(4, two - 0.001, { dense: 2, sparse: 2 }), hit(5, 0.02, { dense: 3 }), hit(6, 0.018, { dense: 4 })]);
    expect(d).toEqual({ kind: 'review', options: [3, 4, 5], why: 'close' });
  });

  it('a lead of the margin or more jumps; a hair less does not', () => {
    const ranks = { dense: 1, sparse: 1 };
    expect(decide([hit(3, 0.03, ranks), hit(4, 0.028, ranks)]).kind).toBe('jump');
    expect(decide([hit(3, 0.03, ranks), hit(4, 0.0286, ranks)]).kind).toBe('review');
  });

  it('a top hit that one clause puts high and the others do not is shown, not jumped to', () => {
    const d = decide([hit(3, 1 / 61 + 1 / 65, { dense: 1, keyword: 5 }), hit(4, 0.01, { sparse: 1 })]);
    expect(d).toEqual({ kind: 'review', options: [3, 4], why: 'one-way-only' });
  });

  it('agreement counts ranks 1 to 3', () => {
    expect(decide([hit(3, 0.031, { dense: 3, sparse: 3 })]).kind).toBe('jump');
    expect(decide([hit(3, 0.031, { dense: 3, sparse: 4 })]).kind).toBe('review');
  });

  it('never jumps without a dot id', () => {
    expect(decide([{ score: two, ranks: { dense: 1, sparse: 1 } }])).toEqual({ kind: 'review', options: [], why: 'close' });
  });

  it('a jump to a broken dot asks before going', () => {
    const jump = decide([hit(3, two, { dense: 1, sparse: 1 })]);
    expect(confirmIfBroken(jump, () => false)).toEqual({ kind: 'review', options: [3], why: 'broken' });
    expect(confirmIfBroken(jump, () => true)).toBe(jump);
    const none = decide([]);
    expect(confirmIfBroken(none, () => false)).toBe(none);
  });

  it('other thresholds can be handed in', () => {
    const loose = { ...JUMP, FLOOR: 0.01, AGREE_MIN: 1 };
    expect(decide([hit(3, 1 / 61, { dense: 1 })], loose).kind).toBe('jump');
  });

  it('single-mode rule: jump on a lead of 15 in 100 of the top score', () => {
    expect(decideSingle([])).toEqual({ kind: 'none' });
    expect(decideSingle([{ dotId: 1, score: 0.4 }])).toEqual({ kind: 'jump', dotId: 1 });
    expect(decideSingle([{ dotId: 1, score: 1 }, { dotId: 2, score: 0.8 }])).toEqual({ kind: 'jump', dotId: 1 });
    expect(decideSingle([{ dotId: 1, score: 1 }, { dotId: 2, score: 0.9 }, { dotId: 3, score: 0.5 }, { dotId: 4, score: 0.4 }])).toEqual({ kind: 'review', options: [1, 2, 3] });
  });

  it.each([
    ['go back to when the cat was purple', 'cat purple'], ['the one with the dragon', 'dragon'], ['Go back to the purple one', 'purple one'],
    ['make it like when it had a big sky', 'big sky'], ['when it was', 'when it was'], ['  Purple   Cat ', 'purple cat'], ['the one where there was lava', 'lava'],
    ['whenever', 'whenever'],
  ])('cleanPhrase("%s") is "%s"', (phrase, clean) => {
    expect(cleanPhrase(phrase)).toBe(clean);
  });
});
