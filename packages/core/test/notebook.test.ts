import { describe, expect, it } from 'vitest';
import { filterOk } from '../src/filter.js';
import { isCrossTable, openerDue, orderMeaning, parkedLabel, purgePlan, sampleNotebook, staysView, undoOk, undoUntil } from '../src/notebook.js';

const NOW = '2026-12-29T18:00:00.000Z';
const ago = (minutes: number): string => new Date(Date.parse(NOW) - minutes * 60000).toISOString();

describe('the Notebook', () => {
  it('knows the five things that can be crossed out', () => {
    for (const t of ['words', 'orders', 'parked', 'habits', 'games']) expect(isCrossTable(t)).toBe(true);
    expect(isCrossTable('acts')).toBe(false);
    expect(isCrossTable(7)).toBe(false);
  });

  it('offers undo for ten minutes', () => {
    expect(undoOk(ago(9), NOW)).toBe(true);
    expect(undoOk(ago(10), NOW)).toBe(false);
    expect(undoOk(null, NOW)).toBe(false);
    expect(undoUntil('2026-12-29T18:00:00.000Z')).toBe('2026-12-29T18:10:00.000Z');
  });

  it('purges what was crossed out more than ten minutes ago', () => {
    const plan = purgePlan({
      words: [{ word: 'Zorp', crossedAt: ago(11) }, { word: 'Flibbet', crossedAt: ago(9) }, { word: 'Cat', crossedAt: null }],
      orders: [{ id: 1, crossedAt: ago(30) }, { id: 2, crossedAt: null }],
      parked: [
        { id: 1, status: 'crossed', nightDot: null, crossedAt: ago(12) },
        { id: 2, status: 'crossed', nightDot: 9, crossedAt: ago(12) },
        { id: 3, status: 'crossed', nightDot: null, crossedAt: ago(2) },
        { id: 4, status: 'waiting', nightDot: null, crossedAt: null },
      ],
    }, NOW);
    expect(plan).toEqual({ words: ['Zorp'], orders: [1], parkedDelete: [1], parkedBlank: [2] });
  });

  it('has child words for an idea and the meaning of an order', () => {
    expect(parkedLabel('waiting')).toBe('waiting');
    expect(parkedLabel('tried')).toBe('I tried it');
    expect(orderMeaning('go-back-when-broken')).not.toBe('');
    expect(orderMeaning('nothing')).toBe('');
  });

  it('makes an opener after half an hour of quiet, once', () => {
    expect(openerDue(null, null, NOW)).toBe(true);
    expect(openerDue(ago(29), null, NOW)).toBe(false);
    expect(openerDue(ago(31), null, NOW)).toBe(true);
    expect(openerDue(ago(120), ago(5), NOW)).toBe(false);
  });

  it('has a sample for guests that passes the filter', () => {
    const sample = sampleNotebook();
    expect(sample.words.map((w) => w.word)).toEqual(['Zorp', 'Flibbet', 'Catzilla']);
    expect(sample.words.every((w) => w.source === 'sample')).toBe(true);
    expect(sample.orders[0]?.key).toBe('go-back-when-broken');
    expect(sample.parked.map((p) => p.sentence)).toEqual(['add a dragon', 'make it snow']);
    for (const text of [...sample.words.map((w) => w.word), ...sample.parked.map((p) => p.sentence), ...sample.orders.map((o) => o.said)]) expect(filterOk(text)).toBe(true);
  });

  it('shows the hashes of the newest restore', () => {
    expect(staysView(null)).toBeNull();
    expect(staysView({ id: 9, notebookBefore: 'sha256:3fa9c1d2aaaa', notebookAfter: 'sha256:3fa9c1d2aaaa' })).toEqual({ before: '3fa9c1d2', after: '3fa9c1d2', same: true, pitNotebookFiles: 0, moveId: 9 });
    expect(staysView({ id: 9, notebookBefore: 'sha256:aaaaaaaa11', notebookAfter: 'sha256:bbbbbbbb22' })?.same).toBe(false);
  });
});
