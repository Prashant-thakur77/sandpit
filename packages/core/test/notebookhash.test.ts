import { describe, expect, it } from 'vitest';
import { canonicalJson, notebookCanonical, notebookHash, sha256Hex, shortHash } from '../src/notebookhash.js';
import { dotColor, fnv1a } from '../src/dotcolor.js';
import { COLORS } from '../src/game.js';
import { SAMPLE_SENTENCES } from './fixtures.js';

const tables = () => ({
  words: [{ word: 'Zorblax', source: 'named', crossedAt: null }, { word: 'Blob', source: 'fixed', crossedAt: null }],
  orders: [{ id: 2, key: 'read-aloud', crossedAt: null }, { id: 1, key: 'go-back-when-broken', crossedAt: '2026-12-29T10:00:00.000Z' }],
  parked: [{ id: 1, sentence: 'add a dragon', status: 'waiting' }],
});

describe('notebook hash', () => {
  it('canonical JSON sorts keys, keeps nulls and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: [null, undefined, { z: 'x', y: undefined }] })).toBe('{"a":[null,null,{"z":"x"}],"b":1}');
    expect(canonicalJson('a"b')).toBe('"a\\"b"');
    expect(canonicalJson(NaN)).toBe('null');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson({})).toBe('{}');
  });

  it('sha256 gives the known digests', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('notebook test 9: the same Notebook gives the same hash whatever the row or key order', () => {
    const a = tables();
    const b = tables();
    b.words.reverse();
    b.orders.reverse();
    b.orders = b.orders.map((o) => ({ crossedAt: o.crossedAt, key: o.key, id: o.id }));
    expect(notebookHash(a)).toBe(notebookHash(b));
    expect(notebookHash(a)).toMatch(/^[0-9a-f]{64}$/u);
    expect(notebookCanonical(a).startsWith('{"orders":[{"crossedAt":"2026-12-29T10:00:00.000Z","id":1,')).toBe(true);
  });

  it('any change to the Notebook changes the hash', () => {
    const base = notebookHash(tables());
    const crossed = tables();
    crossed.orders[0] = { id: 2, key: 'read-aloud', crossedAt: '2026-12-30T10:00:00.000Z' };
    const added = tables();
    added.words.push({ word: 'Wobble', source: 'named', crossedAt: null });
    const parked = tables();
    parked.parked = [];
    const hashes = [base, notebookHash(crossed), notebookHash(added), notebookHash(parked)];
    expect(new Set(hashes).size).toBe(4);
  });

  it('an empty Notebook has a hash too', () => {
    expect(notebookHash({ words: [], orders: [], parked: [] })).toBe(sha256Hex('{"orders":[],"parked":[],"words":[]}'));
  });

  it('the short form is the 8 leading characters', () => {
    expect(shortHash('3fa9c1d2e5b6a7')).toBe('3fa9c1d2');
    expect(shortHash('sha256:3fa9c1d2e5b6a7')).toBe('3fa9c1d2');
  });
});

describe('dot colour (L22)', () => {
  it('fnv1a gives the known values', () => {
    expect(fnv1a('')).toBe(0x811c9dc5);
    expect(fnv1a('a')).toBe(0xe40c292c);
    expect(fnv1a('foobar')).toBe(0xbf9cf968);
  });

  it.each([
    ['make the cat purple', '#9c36b5'], ['make the sky pink', '#ff7eb6'], ['make the sky dark blue', '#1b2a6b'], ['make it gray', '#868e96'],
    ['make the ground green', '#2f9e44'], ['Make The Cat PURPLE!', '#9c36b5'], ['make the cat light green', '#94d82d'],
    ['paint the sky', '#8fd3ff'],
  ])('"%s" is %s', (sentence, hex) => {
    expect(dotColor(sentence)).toBe(hex);
  });

  it('with no colour word, a colour the patch sets is used', () => {
    expect(dotColor('make it spooky', [{ op: 'replace', path: '/world/sky', value: 'night' }])).toBe('#151a3a');
    expect(dotColor('make it nice', [{ op: 'replace', path: '/hero/jump', value: 600 }, { op: 'replace', path: '/things/2/color', value: '#ABCDEF' }])).toBe('#abcdef');
    expect(dotColor('add a baddie', [{ op: 'add', path: '/things/-', value: { id: 'b2', color: 'teal' } }])).toBe('#0c8599');
    expect(dotColor('take it away', [{ op: 'remove', path: '/things/2/color' }])).toBe(dotColor('take it away'));
  });

  it('the colour word in the sentence wins over the patch', () => {
    expect(dotColor('make the cat purple', [{ op: 'replace', path: '/hero/color', value: 'violet' }])).toBe('#9c36b5');
  });

  it('with neither, the same sentence gives the same one of the 24 colours every time', () => {
    const hexes = Object.values(COLORS);
    for (const s of [...SAMPLE_SENTENCES, 'add a dog that walks', 'make it jump higher', '', 'x']) {
      expect(hexes).toContain(dotColor(s));
      expect(dotColor(s)).toBe(dotColor(s));
    }
    expect(dotColor('add a dog that walks')).toBe(hexes[fnv1a('add a dog that walks') % 24]);
  });

  it('does not read a colour inside another word', () => {
    expect(dotColor('add a redwood tree')).toBe(Object.values(COLORS)[fnv1a('add a redwood tree') % 24]);
  });
});
