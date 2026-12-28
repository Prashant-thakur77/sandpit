import { describe, expect, it } from 'vitest';
import { rrf } from '../src/index.js';

describe('rrf', () => {
  it('hand-worked example: a=[1,2,3], b=[3,1], k=60', () => {
    // 1: 1/61 + 1/62 = 0.032522; 3: 1/63 + 1/61 = 0.032266; 2: 1/62 = 0.016129
    const out = rrf({ a: [1, 2, 3], b: [3, 1] }, 60);
    expect(out.map((h) => h.id)).toEqual([1, 3, 2]);
    expect(out[0]?.score).toBeCloseTo(1 / 61 + 1 / 62, 12);
    expect(out[1]?.score).toBeCloseTo(1 / 63 + 1 / 61, 12);
    expect(out[2]?.score).toBeCloseTo(1 / 62, 12);
    expect(out[0]?.ranks).toEqual({ a: 1, b: 2 });
    expect(out[1]?.ranks).toEqual({ a: 3, b: 1 });
    expect(out[2]?.ranks).toEqual({ a: 2 });
  });

  it('three lists agreeing on the first give 3/61', () => {
    const out = rrf({ a: [1, 2, 3], b: [1, 3, 2], c: [1, 2, 3] });
    expect(out[0]?.id).toBe(1);
    expect(out[0]?.score.toFixed(5)).toBe('0.04918');
    expect(out[0]?.ranks).toEqual({ a: 1, b: 1, c: 1 });
  });

  it('a tie goes to the larger id', () => {
    const out = rrf({ a: [5], b: [7] });
    expect(out.map((h) => h.id)).toEqual([7, 5]);
    expect(out[0]?.score).toBeCloseTo(1 / 61, 12);
  });

  it('a different k changes the scores', () => {
    expect(rrf({ a: [4] }, 0)[0]?.score).toBe(1);
  });

  it('a repeated id in one list counts once, and empty lists give nothing', () => {
    expect(rrf({ a: [2, 2, 3] }).map((h) => [h.id, h.ranks.a])).toEqual([[2, 1], [3, 2]]);
    expect(rrf({ a: [], b: [] })).toEqual([]);
  });
});
