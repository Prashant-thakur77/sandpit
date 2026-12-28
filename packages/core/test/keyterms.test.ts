import { describe, expect, it } from 'vitest';
import { filterOk } from '../src/filter.js';
import { KEYTERM_MAX, KEYTERM_TOKEN_CAP, acceptWord, estimateTokens, selectKeyterms } from '../src/keyterms.js';
import type { WordRow } from '../src/keyterms.js';
import { at, cat } from './fixtures.js';

const w = (word: string, over: Partial<WordRow> = {}): WordRow => ({ word, source: 'named', createdAt: at(0), crossedAt: null, ...over });
const yes = () => true;

describe('keyterms', () => {
  it('H1 words the child crossed out are never sent', () => {
    const r = selectKeyterms([w('Zorblax'), w('Wobble', { crossedAt: at(3) })], null, yes);
    expect(r.terms).toEqual(['Zorblax']);
    expect(r.dropped).toEqual([{ word: 'Wobble', why: 'crossed' }]);
  });

  it('H2 a word the filter refuses is never sent', () => {
    const r = selectKeyterms([w('Zorblax'), w('sam@example.com'), w('my name is Sam')], null, filterOk);
    expect(r.terms).toEqual(['Zorblax']);
    expect(r.dropped.map((d) => d.why)).toEqual(['shape', 'filter']);
  });

  it('H3 at most 100 terms', () => {
    const r = selectKeyterms(Array.from({ length: 130 }, (_, i) => w(`w${i}`)), null, yes);
    expect(r.terms.length).toBe(KEYTERM_MAX);
    expect(r.dropped.filter((d) => d.why === 'over-100').length).toBe(30);
  });

  it('H4 the token estimate stays under the cap', () => {
    const r = selectKeyterms(Array.from({ length: 100 }, (_, i) => w(`abcdefghijklmnopqrst${String(i).padStart(3, '0')}`)), null, yes);
    expect(r.tokens).toBeLessThanOrEqual(KEYTERM_TOKEN_CAP);
    expect(r.terms.length).toBe(56);
    expect(r.dropped.every((d) => d.why === 'over-tokens')).toBe(true);
    expect(r.tokens).toBe(r.terms.reduce((s, t) => s + estimateTokens(t), 0));
  });

  it('a short word still fits after a long one was dropped for tokens', () => {
    const rows = [...Array.from({ length: 56 }, (_, i) => w(`abcdefghijklmnopqrst${String(i).padStart(3, '0')}`)), w('abcdefghijklmnopqrstuvw'), w('ok')];
    const r = selectKeyterms(rows, null, yes);
    expect(r.terms.at(-1)).toBe('ok');
    expect(r.dropped).toEqual([{ word: 'abcdefghijklmnopqrstuvw', why: 'over-tokens' }]);
  });

  it('H5 order: names in the game, then named words newest first, then sample, then fixed', () => {
    const rows = [w('robot', { source: 'fixed' }), w('Sprocket', { source: 'sample' }), w('Old', { createdAt: at(1) }), w('New', { createdAt: at(9) }), w('blob', { source: 'fixed' }), w('cat', { source: 'sample' })];
    expect(selectKeyterms(rows, cat(), yes).terms).toEqual(['cat', 'blob', 'New', 'Old', 'Sprocket', 'robot']);
  });

  it('H6 duplicates are sent once, whatever the case', () => {
    const r = selectKeyterms([w('Zorblax'), w('zorblax'), w(' Zorblax ')], null, yes);
    expect(r.terms).toEqual(['Zorblax']);
    expect(r.dropped.map((d) => d.why)).toEqual(['duplicate', 'duplicate']);
  });

  it.each(['', '   ', 'a'.repeat(41), 'one two three four five', 'semi;colon', 'new\nline?', '<b>'])('a badly shaped word is dropped: %j', (word) => {
    expect(selectKeyterms([w(word)], null, yes)).toEqual({ terms: [], tokens: 0, dropped: [{ word, why: 'shape' }] });
  });

  it.each([["Mr Wobble's", 4], ['cat', 1], ['a', 1], ['Zorblax', 3], ['one two three four', 6], ['  spaced   out ', 3], ['', 0]] as [string, number][])('estimateTokens(%j) is %i', (term, n) => {
    expect(estimateTokens(term)).toBe(n);
  });

  it('nothing in, nothing out', () => {
    expect(selectKeyterms([], cat(), yes)).toEqual({ terms: [], tokens: 0, dropped: [] });
  });
});

describe('acceptWord', () => {
  it('takes a new word, tidied', () => {
    expect(acceptWord('  Zorblax  the  Great ', [], filterOk)).toEqual({ ok: true, word: 'Zorblax the Great', isNew: true });
  });

  it('gives back the word already in the Notebook when the case differs', () => {
    expect(acceptWord('zorblax', ['Wobble', 'Zorblax'], filterOk)).toEqual({ ok: true, word: 'Zorblax', isNew: false });
  });

  it.each([
    ['', 'empty'], ['   ', 'empty'], ['a'.repeat(25), 'too-long'], ['sam@example.com', 'bad-chars'], ['hi!', 'bad-chars'], ['<script>', 'bad-chars'],
    ['my name is Sam', 'filter'], ['I am 9', 'filter'],
  ])('refuses %j as %s', (word, why) => {
    expect(acceptWord(word, [], filterOk)).toEqual({ ok: false, why });
  });

  it('takes a word of exactly 24 characters', () => {
    expect(acceptWord('a'.repeat(24), [], filterOk).ok).toBe(true);
  });
});
