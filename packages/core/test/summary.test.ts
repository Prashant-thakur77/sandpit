import { describe, expect, it } from 'vitest';
import colors from '../data/colors.json' with { type: 'json' };
import ranges from '../data/ranges.json' with { type: 'json' };
import * as data from '../src/data.js';
import * as core from '../src/index.js';
import { COLORS, COLOR_NAMES, SHAPES, checkGame, clamp, colorPartner, colorWord, gameNouns, isColor, moveEnd, toHex } from '../src/game.js';
import { applyPatch } from '../src/patch.js';
import { QUICK_SUMMARY_MAX, differentWayLines, parseQuickAnswer, quickPrompt, safeSummary } from '../src/quickpath.js';
import { rulePath } from '../src/rulepath.js';
import { SUMMARY_MAX, summarise } from '../src/summary.js';
import { hasWholeWord, parseNumber, plainWords } from '../src/text.js';
import type { Game, JsonPatch } from '../src/types.js';
import { SAMPLE_SENTENCES, cat, maze, space } from './fixtures.js';

const coin = (id: string) => ({ id, kind: 'coin', shape: 'coin', color: 'gold', x: 300, y: 100, w: 24, h: 24, points: 1 });

describe('summarise', () => {
  it.each([
    [[{ op: 'replace', path: '/hero/color', value: 'purple' }], 'The cat colour changed from orange to purple.'],
    [[{ op: 'replace', path: '/hero/jump', value: 650 }], 'The cat jump changed from 520 to 650.'],
    [[{ op: 'replace', path: '/world/sky', value: 'pink' }], 'The sky changed from sky to pink.'],
    [[{ op: 'replace', path: '/world/ground', value: 'green' }], 'The ground changed from sand to green.'],
    [[{ op: 'replace', path: '/world/gravity', value: 700 }], 'Things fall slower now.'],
    [[{ op: 'replace', path: '/world/gravity', value: 2000 }], 'Things fall faster now.'],
    [[{ op: 'add', path: '/things/-', value: coin('c4') }], 'There is a new coin.'],
    [[{ op: 'add', path: '/things/-', value: coin('c4') }, { op: 'add', path: '/things/-', value: coin('c5') }, { op: 'add', path: '/things/-', value: coin('c6') }], 'There are 3 new coins.'],
    [[{ op: 'add', path: '/things/-', value: coin('c4') }, { op: 'add', path: '/things/-', value: { ...coin('b2'), kind: 'enemy' } }], 'There are 2 new things.'],
    [[{ op: 'remove', path: '/things/5' }], 'The blob is gone.'],
    [[{ op: 'remove', path: '/things/7' }], 'The tree is gone.'],
    [[{ op: 'remove', path: '/things/5/move' }], 'Blob stays still now.'],
    [[{ op: 'add', path: '/things/7/move', value: { dx: 1, dy: 0, range: 20, speed: 20 } }], 'The tree moves now.'],
    [[{ op: 'replace', path: '/things/5/move/speed', value: 120 }], 'Blob moves in a new way now.'],
    [[{ op: 'replace', path: '/things/5/color', value: 'red' }], 'Blob colour changed from green to red.'],
    [[{ op: 'add', path: '/things/6/name', value: 'Goal' }], 'The flag name is Goal now.'],
    [[{ op: 'add', path: '/hero/drawing', value: 'drawings/a.png' }], 'Cat uses your drawing now.'],
    [[{ op: 'remove', path: '/hero/drawing' }], 'Cat does not use a drawing now.'],
    [[{ op: 'replace', path: '/rules/win', value: 'collect-all' }], 'You win by getting all the coins now.'],
    [[{ op: 'replace', path: '/rules/win', value: 'survive' }, { op: 'add', path: '/rules/seconds', value: 30 }], 'You win by staying alive now. The game lasts 30 seconds now.'],
    [[{ op: 'replace', path: '/rules/touchEnemy', value: 'bounce' }], 'Baddies bounce you now.'],
    [[{ op: 'replace', path: '/rules/touchEnemy', value: 'nothing' }], 'Baddies can not hurt you now.'],
    [[{ op: 'replace', path: '/name', value: 'Cat Dash' }, { op: 'replace', path: '/text/title', value: 'Cat Dash' }], 'The game is called Cat Dash now.'],
    [[{ op: 'replace', path: '/text/win', value: 'Hooray!' }], 'When you win it says "Hooray!" now.'],
    [[{ op: 'replace', path: '/text/title', value: 'x' }], 'I changed your game.'],
    [[], 'I changed your game.'],
  ] as [JsonPatch, string][])('%j', (patch, text) => {
    expect(summarise(patch, cat())).toBe(text);
  });

  it('names the right thing after a remove moved the list up', () => {
    expect(summarise([{ op: 'remove', path: '/things/7' }, { op: 'remove', path: '/things/7' }], cat())).toBe('The tree is gone. The cloud is gone.');
  });

  it('is never over 80 characters and never empty, for every rule-path patch of the sample sentences', () => {
    for (const game of [cat(), space(), maze()]) for (const s of SAMPLE_SENTENCES) {
      const r = rulePath(s, game);
      if (!r || !r.patch) continue;
      const text = summarise(r.patch, game);
      expect(text.length, s).toBeGreaterThan(0);
      expect(text.length, s).toBeLessThanOrEqual(SUMMARY_MAX);
      expect(text, s).not.toMatch(/undefined|\[object/u);
    }
  });

  it('a long patch keeps to the sentences that fit', () => {
    const patch: JsonPatch = [0, 1, 2, 3, 4].map((i) => ({ op: 'replace', path: `/things/${i}/color`, value: 'red' }));
    const text = summarise(patch, cat());
    expect(text.length).toBeLessThanOrEqual(80);
    expect(text.startsWith('The platform colour changed from brown to red.')).toBe(true);
  });
});

describe('quick path', () => {
  it('the prompt holds the settings, the allowed paths, the game and the sentence', () => {
    const p = quickPrompt('make the cat sparkle', cat(), false, ['Zorblax']);
    expect(p.system).toContain('hero.jump: 0 to 1200');
    expect(p.system).toContain('At most 12 operations.');
    expect(p.system).toContain('/world/(sky|ground|gravity)');
    for (const c of COLOR_NAMES) expect(p.system).toContain(c);
    for (const s of SHAPES) expect(p.system).toContain(s);
    expect(p.user).toContain('"name":"Cat Game"');
    expect(p.user).toContain('rules.js exists: no');
    expect(p.user).toContain("The child's own words (for spelling): Zorblax");
    expect(p.user).toContain('The sentence: "make the cat sparkle"');
    expect([p.maxTokens, p.timeoutMs]).toEqual([800, 12000]);
    expect(quickPrompt('x', cat(), true, []).user).toContain('rules.js exists: yes');
    expect(quickPrompt('x', cat(), true, []).user).toContain('(for spelling): none');
  });

  it('a second way adds three lines about the way already made', () => {
    const lines = differentWayLines('The sky is pink now.', [{ op: 'replace', path: '/world/sky', value: 'pink' }]);
    expect(lines.length).toBe(3);
    expect(lines[0]).toContain('"The sky is pink now."');
    expect(quickPrompt('x', cat(), false, [], lines).user.endsWith(lines[2] ?? '')).toBe(true);
  });

  it('reads a patch answer', () => {
    expect(parseQuickAnswer(' {"patch":[{"op":"replace","path":"/hero/jump","value":600}],"summary":"The cat jumps higher now."} ')).toEqual({
      kind: 'patch', patch: [{ op: 'replace', path: '/hero/jump', value: 600 }], summary: 'The cat jumps higher now.',
    });
  });

  it('reads the two ways of handing over to the builder', () => {
    expect(parseQuickAnswer('{"patch":null,"why":"needs-rules"}')).toEqual({ kind: 'builder', why: 'needs-rules' });
    expect(parseQuickAnswer('{"patch":null,"why":"not-sure"}')).toEqual({ kind: 'builder', why: 'not-sure' });
  });

  it.each([
    'Sure! Here is the patch', '', '[]', 'null', '"patch"', '{"summary":"x"}', '{"patch":{},"summary":"x"}', '{"patch":null}', '{"patch":null,"why":"because"}',
    '{"patch":null,"why":"not-sure","summary":"x"}', '{"patch":[],"why":"not-sure"}', '{"patch":[],"summary":"x","extra":1}', '```json\n{"patch":[]}\n```', '{"patch":[]',
  ])('anything else goes to the builder: %s', (raw) => {
    expect(parseQuickAnswer(raw)).toEqual({ kind: 'builder', why: 'unreadable' });
  });

  it('a summary that is missing, too long or holds a personal detail becomes the default line', () => {
    expect(safeSummary('  The cat is purple now. ')).toBe('The cat is purple now.');
    expect(safeSummary(undefined)).toBe('I changed your game.');
    expect(safeSummary(7)).toBe('I changed your game.');
    expect(safeSummary('  ')).toBe('I changed your game.');
    expect(safeSummary('x'.repeat(QUICK_SUMMARY_MAX))).toBe('x'.repeat(80));
    expect(safeSummary('x'.repeat(81))).toBe('I changed your game.');
    expect(safeSummary('My name is Sam and I made it purple.')).toBe('I changed your game.');
    expect(parseQuickAnswer('{"patch":[]}')).toEqual({ kind: 'patch', patch: [], summary: 'I changed your game.' });
  });
});

describe('game facts and data', () => {
  it('has the 24 colours, 12 pairs and 33 shapes', () => {
    expect(COLOR_NAMES.length).toBe(24);
    expect(colors.pairs.length).toBe(12);
    expect(new Set(colors.pairs.flat())).toEqual(new Set(COLOR_NAMES));
    expect(SHAPES.length).toBe(33);
    expect(new Set(SHAPES).size).toBe(33);
    for (const hex of Object.values(COLORS)) expect(hex).toMatch(/^#[0-9a-f]{6}$/u);
  });

  it('the ranges file names the kit spec as its source', () => {
    expect(JSON.stringify(ranges)).toContain('the kit spec');
    expect(colors.source).toContain('the kit spec');
  });

  it('colour helpers', () => {
    expect(isColor('purple')).toBe(true);
    expect(isColor('#A1b2C3')).toBe(true);
    expect(isColor('#abc')).toBe(false);
    expect(isColor('toString')).toBe(false);
    expect(isColor(7)).toBe(false);
    expect(toHex('purple')).toBe('#9c36b5');
    expect(toHex('#A1B2C3')).toBe('#a1b2c3');
    expect(toHex('sparkly')).toBeNull();
    expect(colorWord('Gray')).toBe('grey');
    expect(colorWord('dark blue')).toBe('navy');
    expect(colorWord('pink')).toBe('pink');
    expect(colorWord('sparkly')).toBeNull();
    expect(colorPartner('red')).toBe('rose');
    expect(colorPartner('rose')).toBe('red');
    expect(colorPartner('sparkly')).toBeNull();
    for (const c of COLOR_NAMES) expect(colorPartner(colorPartner(c) ?? '')).toBe(c);
  });

  it('small helpers', () => {
    expect([clamp(5, 0, 10), clamp(-1, 0, 10), clamp(11, 0, 10)]).toEqual([5, 0, 10]);
    expect(moveEnd(cat().things[5] as Game['things'][number])).toEqual({ x: 640, y: 378 });
    expect(moveEnd(cat().things[0] as Game['things'][number])).toEqual({ x: 200, y: 330 });
    expect(gameNouns(cat())).toEqual(['cat', 'box', 'platform', 'coin', 'blob', 'enemy', 'flag', 'tree', 'decor', 'cloud']);
    expect(hasWholeWord('make the cats red', 'cat')).toBe(true);
    expect(hasWholeWord('scatter it', 'cat')).toBe(false);
    expect(hasWholeWord('x', '')).toBe(false);
    expect([parseNumber('three'), parseNumber('12'), parseNumber('twenty'), parseNumber('lots'), parseNumber('12345')]).toEqual([3, 12, 20, null, null]);
    expect(plainWords('later: add a dragon, please')).toBe('later add a dragon please');
  });

  it.each([
    ['not an object', 7, 'game must be an object'],
    ['a list', [], 'game must be an object'],
    ['version 2', { ...cat(), version: 2 }, 'version must be 1'],
    ['no hero', { ...cat(), hero: undefined }, 'hero is missing'],
    ['things not a list', { ...cat(), things: {} }, 'things must be a list'],
    ['too many things', { ...cat(), things: Array.from({ length: ranges.things.max + 1 }, (_, i) => ({ id: `d${i}x`, kind: 'decor', shape: 'star', color: 'white', x: 10, y: 10, w: 8, h: 8 })) }, `things must hold 0 to ${ranges.things.max} items`],
    ['a repeated id', { ...cat(), things: [...cat().things, cat().things[8]] }, 'thing id d2 is used twice'],
    ['a bad id', { ...cat(), things: [{ ...cat().things[0], id: 'P 1' }, ...cat().things.slice(1)] }, 'things[0].id must be a short slug'],
    ['a thing outside the world', { ...cat(), things: [{ ...cat().things[8], x: 750 }, ...cat().things.slice(0, 8)] }, 'things[0] must be inside the world'],
    ['a move that goes nowhere', { ...cat(), things: [{ ...cat().things[8], move: { dx: 0, dy: 0, range: 10, speed: 10 } }, ...cat().things.slice(0, 8)] }, 'things[0].move must go one way'],
    ['a drawing shape with no file', { ...cat(), hero: { ...cat().hero, shape: 'drawing' } }, 'hero needs a drawing file'],
    ['a drawing outside drawings/', { ...cat(), hero: { ...cat().hero, drawing: '../a.png' } }, 'hero.drawing must be drawings/<file>.png'],
    ['collect-all with no coin', { ...cat(), rules: { win: 'collect-all', touchEnemy: 'bounce' }, things: cat().things.filter((t) => t.kind !== 'coin') }, 'win collect-all needs a coin'],
    ['survive with 2 seconds', { ...cat(), rules: { win: 'survive', seconds: 2, touchEnemy: 'bounce' } }, `rules.seconds must be ${ranges.rules.seconds.min} to ${ranges.rules.seconds.max}`],
    ['a world of another size', { ...cat(), world: { ...cat().world, width: 900 } }, 'world.width must be 800'],
    ['no text', { ...cat(), text: null }, 'text is missing'],
  ] as [string, unknown, string][])('checkGame refuses %s', (_name, game, error) => {
    const r = checkGame(game);
    expect(r.ok).toBe(false);
    expect(r.ok ? [] : r.errors).toContain(error);
  });

  it('every rule-path patch of the sample sentences leaves a game inside the ranges', () => {
    let patches = 0;
    for (const make of [cat, space, maze]) for (const s of SAMPLE_SENTENCES) {
      const r = rulePath(s, make());
      if (!r || !r.patch) continue;
      patches += 1;
      expect(checkGame(applyPatch(make(), r.patch)), s).toMatchObject({ ok: true });
    }
    expect(patches).toBeGreaterThanOrEqual(30);
  });
});

describe('the package', () => {
  it('exports every module\'s main function from the index', () => {
    const names = ['createOpsLimiter', 'checkFilter', 'filterOk', 'sortSentence', 'afterModel', 'rulePath', 'checkPatch', 'applyPatch', 'quickPrompt', 'parseQuickAnswer',
      'budgetFor', 'left', 'over', 'cost', 'createMeter', 'stepText', 'errorText', 'shouldFire', 'matchSetting', 'computeHabits', 'buildOpener', 'checkRewrite',
      'selectKeyterms', 'rrf', 'decide', 'carryAllowed', 'expandKeep', 'validPassphrase', 'hashPassphrase', 'checkPassphrase', 'verifyCookie', 'signSession',
      'mayShow', 'watchView', 'notebookHash', 'canonicalJson', 'budgetLeft', 'allowedKind', 'dotColor', 'summarise', 'lastWorking', 'buildReceipt', 'actText',
      'shouldSpeak', 'checkGame', 'normalise', 'classifyRun'];
    const all = core as unknown as Record<string, unknown>;
    for (const n of names) expect(typeof all[n], n).toBe('function');
    expect(typeof core.carry.allowed).toBe('function');
    expect(typeof core.orders.shouldFire).toBe('function');
    expect(typeof core.guest.guestMay).toBe('function');
    expect(typeof core.filter.check).toBe('function');
  });

  it('holds no credential-shaped string in its data', () => {
    for (const [name, value] of Object.entries(data)) {
      expect(JSON.stringify(value), name).not.toMatch(/sk-[A-Za-z0-9]{16,}|api[_-]?key|Bearer |password/iu);
    }
    expect(Object.keys(data).length).toBe(14);
  });
});
