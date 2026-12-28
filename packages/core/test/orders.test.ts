import { describe, expect, it } from 'vitest';
import { ORDERS, ORDER_KEYS, active, isBig, isLooksChange, isOrderKey, matchOrder, matchSetting, orderDef, orderOfOrders, readBack, shouldFire, shouldGoBack } from '../src/orders.js';
import type { OrderEvent } from '../src/orders.js';
import type { OrderKey, OrderRow } from '../src/types.js';
import { SAMPLE_SENTENCES, at } from './fixtures.js';

const row = (key: string, crossed = false, id = 1): OrderRow => ({ id, key, said: 'x', createdAt: at(0), crossedAt: crossed ? at(5) : null });
const all = (crossed = false): OrderRow[] => ORDER_KEYS.map((k, i) => row(k, crossed, i + 1));
const EVENTS: OrderEvent[] = [
  { kind: 'dot-made', works: true }, { kind: 'dot-made', works: false },
  { kind: 'before-change', looks: true, big: false }, { kind: 'before-change', looks: false, big: true },
  { kind: 'before-change', looks: true, big: true }, { kind: 'before-change', looks: false, big: false },
  { kind: 'review-shown' }, { kind: 'night-start' },
];

describe('orders: the fixed list', () => {
  it('is the five orders of the plan', () => {
    expect(ORDER_KEYS).toEqual(['go-back-when-broken', 'both-ways-for-looks', 'read-aloud', 'no-night-changes', 'ask-before-big-changes']);
    for (const o of ORDERS) {
      expect(o.source).toContain('PLAN.md');
      expect(o.readBack.endsWith('Is that right?')).toBe(true);
      expect(o.offReadBack.endsWith('?')).toBe(true);
    }
  });

  it('notebook test 1: the sentence that sets each order', () => {
    expect(matchSetting('When it breaks, go back for me!')).toBe('go-back-when-broken');
    expect(matchSetting('always show me both ways when I change colours')).toBe('both-ways-for-looks');
    expect(matchSetting('Read it out loud')).toBe('read-aloud');
    expect(matchSetting("Don't change my game overnight")).toBe('no-night-changes');
    expect(matchSetting('ask me before big changes')).toBe('ask-before-big-changes');
  });

  const examples = ORDERS.flatMap((o) => o.patterns.map((p) => [o.key, p.example] as [string, string]));
  it.each(examples)('%s is set by its example "%s"', (key, example) => {
    expect(matchSetting(example)).toBe(key);
    expect(matchOrder(example).hit).toMatchObject({ key, off: false });
  });

  it.each([...SAMPLE_SENTENCES, 'go back', 'go back to when it broke', 'make it break', 'read the sign', 'ask grandma', 'add a night sky', 'show me both', 'big changes please'])('"%s" sets no order', (s) => {
    expect(matchSetting(s)).toBeNull();
    expect(matchOrder(s).hit).toBeNull();
  });

  it('notebook test 2: a rule the list does not hold is no order, though it sounds like one', () => {
    expect(matchOrder('always add a coin when I jump')).toEqual({ hit: null, weak: true });
    expect(matchOrder('never let the cat fall')).toEqual({ hit: null, weak: true });
    expect(matchOrder('add a coin')).toEqual({ hit: null, weak: false });
  });

  it.each([
    ['stop reading', 'read-aloud'], ["don't talk", 'read-aloud'], ['no more talking', 'read-aloud'],
    ['stop going back for me', 'go-back-when-broken'], ["don't go back on your own", 'go-back-when-broken'],
    ['stop showing me both ways', 'both-ways-for-looks'], ['do not do two ways', 'both-ways-for-looks'],
    ['you can change my game at night', 'no-night-changes'], ["it's ok to work on it overnight", 'no-night-changes'],
    ['stop asking me first', 'ask-before-big-changes'], ["you don't have to ask", 'ask-before-big-changes'],
  ])('"%s" switches %s off', (s, key) => {
    expect(matchOrder(s).hit).toMatchObject({ key, off: true });
  });

  it('stop doing that switches off the order that fired last, and nothing when none did', () => {
    expect(matchOrder('stop doing that', { lastFiredOrder: 'read-aloud' }).hit).toMatchObject({ key: 'read-aloud', off: true, id: 'S13' });
    expect(matchOrder('stop that', { lastFiredOrder: 'both-ways-for-looks' }).hit?.key).toBe('both-ways-for-looks');
    expect(matchOrder('stop doing that').hit).toBeNull();
    expect(matchOrder('stop doing that', { lastFiredOrder: 'made-up' }).hit).toBeNull();
  });

  it('read-backs', () => {
    expect(readBack('go-back-when-broken')).toBe('When a change breaks your game, I will go back to the last one that worked. I will tell you each time. Is that right?');
    expect(readBack('read-aloud', true)).toBe('Stop reading things out loud?');
    expect(readBack('ask-before-big-changes')).toBe('Before a big change, I will ask you. Is that right?');
  });

  it('knows its keys', () => {
    expect(isOrderKey('read-aloud')).toBe(true);
    expect(isOrderKey('read')).toBe(false);
    expect(orderDef('read-aloud').act).toBe('read-aloud');
    expect(() => orderDef('nope' as OrderKey)).toThrow();
  });
});

describe('orders: firing', () => {
  it('notebook test 3: a set order fires on its event', () => {
    expect(shouldFire('go-back-when-broken', { kind: 'dot-made', works: false }, all())).toBe(true);
    expect(shouldFire('go-back-when-broken', { kind: 'dot-made', works: true }, all())).toBe(false);
    expect(shouldFire('both-ways-for-looks', { kind: 'before-change', looks: true, big: false }, all())).toBe(true);
    expect(shouldFire('both-ways-for-looks', { kind: 'before-change', looks: false, big: true }, all())).toBe(false);
    expect(shouldFire('read-aloud', { kind: 'dot-made', works: true }, all())).toBe(true);
    expect(shouldFire('read-aloud', { kind: 'review-shown' }, all())).toBe(true);
    expect(shouldFire('read-aloud', { kind: 'night-start' }, all())).toBe(false);
    expect(shouldFire('no-night-changes', { kind: 'night-start' }, all())).toBe(true);
    expect(shouldFire('no-night-changes', { kind: 'dot-made', works: false }, all())).toBe(false);
    expect(shouldFire('ask-before-big-changes', { kind: 'before-change', looks: false, big: true }, all())).toBe(true);
    expect(shouldFire('ask-before-big-changes', { kind: 'before-change', looks: true, big: false }, all())).toBe(false);
  });

  const grid = ORDER_KEYS.flatMap((k) => EVENTS.map((e) => [k, e] as [OrderKey, OrderEvent]));
  it.each(grid)('notebook test 4: crossed-out %s never fires on %j', (key, event) => {
    expect(shouldFire(key, event, all(true))).toBe(false);
  });

  it.each(grid)('%s never fires on %j when no order is set', (key, event) => {
    expect(shouldFire(key, event, [])).toBe(false);
  });

  it('an order set again after being crossed out fires again; another order being set changes nothing', () => {
    const rows = [row('go-back-when-broken', true, 1), row('go-back-when-broken', false, 2)];
    expect(shouldFire('go-back-when-broken', { kind: 'dot-made', works: false }, rows)).toBe(true);
    expect(active(rows, 'go-back-when-broken')?.id).toBe(2);
    expect(shouldFire('go-back-when-broken', { kind: 'dot-made', works: false }, [row('read-aloud')])).toBe(false);
    expect(active([row('read-aloud', true)], 'read-aloud')).toBeNull();
  });

  it('shouldGoBack gives the last working dot when the order is on and the game broke', () => {
    const on = [row('go-back-when-broken')];
    expect(shouldGoBack(on, { works: false }, 4)).toBe(4);
    expect(shouldGoBack(on, { works: true }, 4)).toBeNull();
    expect(shouldGoBack(on, { works: false }, null)).toBeNull();
    expect(shouldGoBack([], { works: false }, 4)).toBeNull();
    expect(shouldGoBack([row('go-back-when-broken', true)], { works: false }, 4)).toBeNull();
  });

  it('a looks change is a looks rule, or a patch that touches colours, shapes, sizes and drawings alone', () => {
    expect(isLooksChange({ looks: true }, null)).toBe(true);
    expect(isLooksChange({ category: 'looks' }, null)).toBe(true);
    expect(isLooksChange({ looks: false }, [{ op: 'replace', path: '/hero/color', value: 'red' }])).toBe(false);
    expect(isLooksChange(null, [{ op: 'replace', path: '/hero/color', value: 'red' }, { op: 'replace', path: '/world/sky', value: 'pink' }])).toBe(true);
    expect(isLooksChange(null, [{ op: 'replace', path: '/things/3/shape', value: 'star' }, { op: 'add', path: '/hero/drawing', value: 'drawings/a.png' }])).toBe(true);
    expect(isLooksChange(null, [{ op: 'replace', path: '/hero/color', value: 'red' }, { op: 'replace', path: '/hero/jump', value: 600 }])).toBe(false);
    expect(isLooksChange(null, [{ op: 'replace', path: '/world/gravity', value: 600 }])).toBe(false);
    expect(isLooksChange(null, [])).toBe(false);
    expect(isLooksChange(null, null)).toBe(false);
  });

  it('a big change is the builder path, or a quick patch over 5 operations or with a remove', () => {
    const ops = (n: number) => Array.from({ length: n }, () => ({ op: 'replace' as const, path: '/hero/jump', value: 1 }));
    expect(isBig('builder', null)).toBe(true);
    expect(isBig('quick', ops(5))).toBe(false);
    expect(isBig('quick', ops(6))).toBe(true);
    expect(isBig('quick', [{ op: 'remove', path: '/things/0' }])).toBe(true);
    expect(isBig('quick', null)).toBe(false);
    expect(isBig('rule', ops(40))).toBe(false);
    expect(isBig('rule', [{ op: 'remove', path: '/things/0' }])).toBe(false);
  });

  it('asking comes before making two ways', () => {
    expect(orderOfOrders(['both-ways-for-looks', 'ask-before-big-changes'])).toEqual(['ask-before-big-changes', 'both-ways-for-looks']);
    expect(orderOfOrders(['read-aloud', 'go-back-when-broken'])).toEqual(['go-back-when-broken', 'read-aloud']);
    expect(orderOfOrders([])).toEqual([]);
  });
});
