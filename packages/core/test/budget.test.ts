import { describe, expect, it } from 'vitest';
import prices from '../data/prices.json' with { type: 'json' };
import { PRICES, budgetFor, chargeFor, cost, createMeter, left, over, priceChecked, priceOf } from '../src/budget.js';
import type { PriceTable } from '../src/budget.js';

const table: PriceTable = { 'model-a': { in_per_mtok: 2, out_per_mtok: 10, source: 'page', checked: '2026-01-01' }, 'model-b': { in_per_mtok: 2, out_per_mtok: null, source: null, checked: null }, 'model-c': { in_per_mtok: 1, out_per_mtok: 1, source: null, checked: null } };

describe('budget', () => {
  it('the budgets for one change', () => {
    expect(budgetFor('me')).toEqual({ turns: 8, seconds: 90, usd: 0.15 });
    expect(budgetFor('guest')).toEqual({ turns: 6, seconds: 60, usd: 0.08 });
    const b = budgetFor('me');
    b.turns = 99;
    expect(budgetFor('me').turns).toBe(8);
  });

  it('B17 over: 7 of 8 turns is not over, 8 of 8 is', () => {
    const b = budgetFor('me');
    expect(over(b, { turns: 7, seconds: 10, usd: 0.01 })).toBeNull();
    expect(over(b, { turns: 8, seconds: 10, usd: 0.01 })).toBe('budget-turns');
  });

  it.each([
    [{ turns: 0, seconds: 0, usd: 0 }, null],
    [{ turns: 1, seconds: 89.9, usd: 0.149999 }, null],
    [{ turns: 1, seconds: 90, usd: 0 }, 'budget-seconds'],
    [{ turns: 1, seconds: 500, usd: 0 }, 'budget-seconds'],
    [{ turns: 1, seconds: 0, usd: 0.15 }, 'budget-usd'],
    [{ turns: 1, seconds: 0, usd: 0.1 + 0.05 }, 'budget-usd'],
    [{ turns: 9, seconds: 99, usd: 9 }, 'budget-turns'],
    [{ turns: 1, seconds: 99, usd: 9 }, 'budget-seconds'],
  ])('over(%j) is %s', (used, reason) => {
    expect(over(budgetFor('me'), used)).toBe(reason);
  });

  it('B18 left never goes below zero', () => {
    expect(left(budgetFor('me'), { turns: 3, seconds: 40.5, usd: 0.05 })).toEqual({ turns: 5, seconds: 49.5, usd: 0.1 });
    expect(left(budgetFor('me'), { turns: 30, seconds: 400, usd: 5 })).toEqual({ turns: 0, seconds: 0, usd: 0 });
  });

  it('cost is null for every model in the shipped table, because no price is filled in', () => {
    expect(Object.keys(prices.models).length).toBeGreaterThan(0);
    for (const [model, p] of Object.entries(prices.models)) {
      expect(p).toEqual({ in_per_mtok: null, out_per_mtok: null, source: null, checked: null });
      expect(cost(model, { input_tokens: 1000, output_tokens: 1000 })).toBeNull();
      expect(priceOf(model)).toBeNull();
      expect(priceChecked(model)).toBe(false);
    }
    expect(PRICES).toEqual(prices.models);
  });

  it('cost is null for a model that is not listed, or with half a price', () => {
    expect(cost('nope', { input_tokens: 1, output_tokens: 1 }, table)).toBeNull();
    expect(cost('model-b', { input_tokens: 1, output_tokens: 1 }, table)).toBeNull();
    expect(cost('toString', { input_tokens: 1, output_tokens: 1 }, table)).toBeNull();
  });

  it('cost is tokens times the price per million when the table has one', () => {
    expect(cost('model-a', { input_tokens: 1_000_000, output_tokens: 0 }, table)).toBe(2);
    expect(cost('model-a', { input_tokens: 1500, output_tokens: 300 }, table)).toBe(0.006);
    expect(cost('model-a', { input_tokens: 0, output_tokens: 0 }, table)).toBe(0);
    expect(priceOf('model-a', table)).toEqual({ inPerMTok: 2, outPerMTok: 10 });
  });

  it('a price counts as checked only with a date', () => {
    expect(priceChecked('model-a', table)).toBe(true);
    expect(priceChecked('model-c', table)).toBe(false);
    expect(priceChecked('model-b', table)).toBe(false);
  });

  it('a turn with no known cost is charged an even share of the budget', () => {
    expect(chargeFor(budgetFor('me'), null)).toBe(0.01875);
    expect(chargeFor(budgetFor('guest'), null)).toBe(0.013333);
    expect(chargeFor(budgetFor('me'), 0.02)).toBe(0.02);
    expect(chargeFor(budgetFor('me'), 0)).toBe(0);
  });
});

describe('meter', () => {
  it('counts turns, seconds and spend', () => {
    const m = createMeter(budgetFor('me'));
    m.turn(4, 0.01);
    m.turn(6.5, 0.02);
    m.wait(2);
    expect(m.used()).toEqual({ turns: 2, seconds: 12.5, usd: 0.03 });
    expect(m.left()).toEqual({ turns: 6, seconds: 77.5, usd: 0.12 });
    expect(m.over()).toBeNull();
    expect(m.measured()).toBe(true);
  });

  it('stops at eight turns', () => {
    const m = createMeter(budgetFor('me'));
    for (let i = 0; i < 7; i += 1) m.turn(1, 0.001);
    expect(m.over()).toBeNull();
    m.turn(1, 0.001);
    expect(m.over()).toBe('budget-turns');
  });

  it('stops on time and on spend', () => {
    const t = createMeter(budgetFor('guest'));
    t.turn(30, 0);
    t.wait(30);
    expect(t.over()).toBe('budget-seconds');
    const s = createMeter(budgetFor('guest'));
    s.turn(1, 0.05);
    s.turn(1, 0.03);
    expect(s.over()).toBe('budget-usd');
  });

  it('with no price, eight turns use the whole spend and the meter says it was not measured', () => {
    const m = createMeter(budgetFor('me'));
    for (let i = 0; i < 8; i += 1) m.turn(1, null);
    expect(m.measured()).toBe(false);
    expect(m.used().usd).toBe(0.15);
    expect(m.left().usd).toBe(0);
  });

  it('ignores time that runs backwards, starts from a given count, and hands out copies', () => {
    const m = createMeter(budgetFor('me'), { turns: 2, seconds: 10, usd: 0.02 });
    m.turn(-5, 0);
    m.wait(-5);
    const u = m.used();
    expect(u).toEqual({ turns: 3, seconds: 10, usd: 0.02 });
    u.turns = 0;
    expect(m.used().turns).toBe(3);
  });
});
