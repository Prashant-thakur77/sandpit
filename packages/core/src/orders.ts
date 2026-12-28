// Standing orders: the fixed list, the sentences that set each, and when code fires them.
// Source: hackathon/specs/notebook.md section 4.1 and hackathon/specs/sorter.md section 4.3,
// held as one list in data/orders.json. A sentence that matches none of these is never an order.
import { ORDER_DATA } from './data.js';
import type { ChangePath, JsonPatch, OrderKey, OrderRow, PlaytestVerdict } from './types.js';

export interface OrderDef {
  key: OrderKey;
  /** The order in a few words, for the list of rules the agent knows. */
  short: string;
  patterns: { re: string; example: string }[];
  readBack: string;
  offReadBack: string;
  meaning: string;
  fires: string;
  act: string;
  source: string;
}

export interface OrderHit { key: OrderKey; off: boolean; id: string; text: string }

export const ORDERS: readonly OrderDef[] = ORDER_DATA.orders as OrderDef[];
export const ORDER_KEYS: readonly OrderKey[] = ORDERS.map((o) => o.key);

interface SorterRow { id: string; key: string | null; off: boolean; pattern: string; weak?: boolean; needs?: string; source: string }
const SORTER_ROWS: readonly SorterRow[] = ORDER_DATA.sorterRows;

const SETTING = ORDERS.map((o) => ({ key: o.key, res: o.patterns.map((p) => new RegExp(p.re, 'u')) }));
const ROWS = SORTER_ROWS.map((r) => ({ ...r, re: new RegExp(r.pattern, 'u') }));

function plain(sentence: string): string {
  return sentence.normalize('NFKC').toLowerCase().replace(/[\u2018\u2019]/gu, "'").replace(/[^a-z0-9' -]/gu, ' ').replace(/ +/gu, ' ').trim();
}

export function isOrderKey(key: string): key is OrderKey {
  return (ORDER_KEYS as readonly string[]).includes(key);
}

export function orderDef(key: OrderKey): OrderDef {
  const def = ORDERS.find((o) => o.key === key);
  if (!def) throw new Error(`no such order ${key}`);
  return def;
}

/** The order a sentence sets, by the fixed setting patterns. Null when it sets none. */
export function matchSetting(sentence: string): OrderKey | null {
  const s = plain(sentence);
  for (const o of SETTING) if (o.res.some((re) => re.test(s))) return o.key;
  return null;
}

/**
 * Every way a sentence names an order: the sorter's rows (switching off comes before switching on)
 * and then the setting patterns. `weak` is true when the sentence only sounds like a rule.
 */
export function matchOrder(sentence: string, ctx: { lastFiredOrder?: string } = {}): { hit: OrderHit | null; weak: boolean } {
  const s = plain(sentence);
  const sorted = [...ROWS].sort((a, b) => Number(b.off) - Number(a.off));
  for (const row of sorted) {
    if (row.weak) continue;
    const m = row.re.exec(s);
    if (!m) continue;
    if (row.needs === 'lastFiredOrder') {
      if (ctx.lastFiredOrder !== undefined && isOrderKey(ctx.lastFiredOrder)) return { hit: { key: ctx.lastFiredOrder, off: true, id: row.id, text: m[0] }, weak: false };
      continue;
    }
    if (row.key !== null && isOrderKey(row.key)) return { hit: { key: row.key, off: row.off, id: row.id, text: m[0] }, weak: false };
  }
  for (const o of SETTING) {
    for (const re of o.res) {
      const m = re.exec(s);
      if (m) return { hit: { key: o.key, off: false, id: 'O', text: m[0] }, weak: false };
    }
  }
  return { hit: null, weak: ROWS.some((r) => r.weak === true && r.re.test(s)) };
}

/** What is read back before an order counts, or before one is switched off. */
export function readBack(key: OrderKey, off = false): string {
  const def = orderDef(key);
  return off ? def.offReadBack : def.readBack;
}

/** The order's row when it is set and not crossed out. A crossed-out order is never active. */
export function active(orders: readonly OrderRow[], key: OrderKey): OrderRow | null {
  return orders.find((o) => o.key === key && o.crossedAt === null) ?? null;
}

export type OrderEvent =
  | { kind: 'dot-made'; works: boolean }
  | { kind: 'before-change'; looks: boolean; big: boolean }
  | { kind: 'review-shown' }
  | { kind: 'night-start' };

/** Does this order fire for this event? Never when the order is not set or is crossed out. */
export function shouldFire(orderKey: OrderKey, event: OrderEvent, orders: readonly OrderRow[]): boolean {
  if (active(orders, orderKey) === null) return false;
  switch (orderKey) {
    case 'go-back-when-broken': return event.kind === 'dot-made' && !event.works;
    case 'both-ways-for-looks': return event.kind === 'before-change' && event.looks;
    case 'read-aloud': return event.kind === 'dot-made' || event.kind === 'review-shown';
    case 'no-night-changes': return event.kind === 'night-start';
    case 'ask-before-big-changes': return event.kind === 'before-change' && event.big;
    default: return false;
  }
}

/**
 * The dot to go back to when a change broke the game and the order is active.
 * Null when the order is off, the play-test works, or there is no older working dot.
 */
export function shouldGoBack(orders: readonly OrderRow[], verdict: Pick<PlaytestVerdict, 'works'>, lastWorkingDot: number | null): number | null {
  if (!shouldFire('go-back-when-broken', { kind: 'dot-made', works: verdict.works }, orders)) return null;
  return lastWorkingDot;
}

const LOOKS_PATHS = [/^\/hero\/(color|shape|size|drawing)$/u, /^\/world\/(sky|ground)$/u, /^\/things\/\d+\/(color|shape|drawing)$/u];

/** A looks change: a rule shape marked as looks, or a patch whose every path is a colour, shape, size or drawing. */
export function isLooksChange(ruleShape: { looks?: boolean; category?: string } | null, patch: JsonPatch | null): boolean {
  if (ruleShape) return ruleShape.looks === true || ruleShape.category === 'looks';
  if (!patch || patch.length === 0) return false;
  return patch.every((op) => LOOKS_PATHS.some((re) => re.test(op.path)));
}

/** A big change: the builder path, or a quick patch with more than 5 operations or any remove. */
export function isBig(path: ChangePath, patch: JsonPatch | null): boolean {
  if (path === 'builder') return true;
  if (path === 'quick' && patch) return patch.length > 5 || patch.some((op) => op.op === 'remove');
  return false;
}

/** When two orders meet on one change, asking comes before making two ways. */
export function orderOfOrders(fired: readonly OrderKey[]): OrderKey[] {
  const rank: OrderKey[] = ['ask-before-big-changes', 'both-ways-for-looks', 'go-back-when-broken', 'read-aloud', 'no-night-changes'];
  return [...fired].sort((a, b) => rank.indexOf(a) - rank.indexOf(b));
}
