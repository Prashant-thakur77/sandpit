// Budgets: how many turns, seconds and how much spend one change may use, and the meter that counts them.
// Source: hackathon/specs/builder.md section 3. Prices live in data/prices.json; a price that
// is not filled in gives a cost of null, and a turn is then charged an even share of the budget.
import { BUDGET_DATA, PRICE_DATA } from './data.js';
import type { Budget, Used } from './types.js';

export type { Budget, Used } from './types.js';
export type BudgetScope = 'me' | 'guest';
export type OverReason = 'budget-turns' | 'budget-seconds' | 'budget-usd';

export interface Price { in_per_mtok: number | null; out_per_mtok: number | null; source: string | null; checked: string | null }
export type PriceTable = Readonly<Record<string, Price>>;
export interface Usage { input_tokens: number; output_tokens: number }

export const PRICES: PriceTable = PRICE_DATA.models;

/** The budget for one change. */
export function budgetFor(scope: BudgetScope): Budget {
  return { ...BUDGET_DATA.perChange[scope] };
}

function money(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** What is left, never below zero. */
export function left(b: Budget, u: Used): Budget {
  return {
    turns: Math.max(0, b.turns - u.turns),
    seconds: Math.max(0, b.seconds - u.seconds),
    usd: Math.max(0, money(b.usd - u.usd)),
  };
}

/** Null while there is budget left; else the limit that was reached, turns before seconds before spend. */
export function over(b: Budget, u: Used): OverReason | null {
  if (u.turns >= b.turns) return 'budget-turns';
  if (u.seconds >= b.seconds) return 'budget-seconds';
  if (money(u.usd) >= b.usd) return 'budget-usd';
  return null;
}

/** The price entry for a model, or null when the model is not listed or its prices are not filled in. */
export function priceOf(model: string, prices: PriceTable = PRICES): { inPerMTok: number; outPerMTok: number } | null {
  if (!Object.hasOwn(prices, model)) return null;
  const p = prices[model];
  if (!p || typeof p.in_per_mtok !== 'number' || typeof p.out_per_mtok !== 'number') return null;
  return { inPerMTok: p.in_per_mtok, outPerMTok: p.out_per_mtok };
}

/** The cost of one model call in US dollars, or null when the price is not known. */
export function cost(model: string, usage: Usage, prices: PriceTable = PRICES): number | null {
  const p = priceOf(model, prices);
  if (!p) return null;
  return money((usage.input_tokens * p.inPerMTok + usage.output_tokens * p.outPerMTok) / 1e6);
}

/** True when the price was read from the provider's page and dated. Until then every cost is an estimate. */
export function priceChecked(model: string, prices: PriceTable = PRICES): boolean {
  return Object.hasOwn(prices, model) && typeof prices[model]?.checked === 'string' && priceOf(model, prices) !== null;
}

/** What one turn is charged: its cost, or an even share of the budget when the cost is not known. */
export function chargeFor(b: Budget, turnCost: number | null): number {
  return turnCost ?? money(b.usd / b.turns);
}

export interface Meter {
  /** Counts one model call. `seconds` is how long it and its tools took. */
  turn(seconds: number, turnCost: number | null): void;
  /** Counts time that passed with no model call. */
  wait(seconds: number): void;
  used(): Used;
  left(): Budget;
  over(): OverReason | null;
  /** False when any turn was charged a share because its price was not known. */
  measured(): boolean;
}

/** A meter for one change. The caller hands in the time; the meter reads no clock. */
export function createMeter(budget: Budget, start: Used = { turns: 0, seconds: 0, usd: 0 }): Meter {
  const u: Used = { ...start };
  let measured = true;
  return {
    turn(seconds, turnCost) {
      u.turns += 1;
      u.seconds += Math.max(0, seconds);
      u.usd = money(u.usd + chargeFor(budget, turnCost));
      if (turnCost === null) measured = false;
    },
    wait(seconds) { u.seconds += Math.max(0, seconds); },
    used: () => ({ ...u }),
    left: () => left(budget, u),
    over: () => over(budget, u),
    measured: () => measured,
  };
}
