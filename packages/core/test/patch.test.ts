import { describe, expect, it } from 'vitest';
import { checkGame } from '../src/game.js';
import { ALLOWED_PATHS, MAX_OPS_MODEL, MAX_OPS_RULE, applyPatch, checkPatch, pathAllowed, sameGame } from '../src/patch.js';
import type { PatchCheck } from '../src/patch.js';
import { cat, maze, space } from './fixtures.js';

const opts = (over: Partial<{ maxOps: number; drawings: string[] }> = {}) => ({ maxOps: 12, drawings: [] as string[], validate: checkGame, ...over });
const code = (r: PatchCheck) => (r.ok ? 'ok' : r.code);
const errors = (r: PatchCheck) => (r.ok ? [] : r.errors);

describe('checkPatch: the acceptance cases', () => {
  it('B10 13 operations with a cap of 12 is too-many-ops', () => {
    const patch = Array.from({ length: 13 }, (_, i) => ({ op: 'replace', path: '/hero/jump', value: 500 + i }));
    expect(code(checkPatch(patch, cat(), opts()))).toBe('too-many-ops');
    expect(code(checkPatch(patch.slice(0, 12), cat(), opts()))).toBe('ok');
    expect(code(checkPatch(patch, cat(), opts({ maxOps: 80 })))).toBe('ok');
  });

  it('B11 move is a bad op', () => {
    expect(code(checkPatch([{ op: 'move', from: '/hero/x', path: '/hero/y' }], cat(), opts()))).toBe('bad-op');
  });

  it('B12 the world width may not be changed', () => {
    expect(code(checkPatch([{ op: 'replace', path: '/world/width', value: 1600 }], cat(), opts()))).toBe('bad-path');
  });

  it('B13 a jump of 5000 fails the settings check and names hero.jump', () => {
    const r = checkPatch([{ op: 'replace', path: '/hero/jump', value: 5000 }], cat(), opts());
    expect(code(r)).toBe('schema');
    expect(errors(r).join(' ')).toContain('hero.jump');
  });

  it('B14 setting a value to what it already is changes nothing', () => {
    expect(code(checkPatch([{ op: 'replace', path: '/hero/jump', value: 520 }], cat(), opts()))).toBe('no-change');
  });

  it('B15 removing the flag breaks the win rule', () => {
    const r = checkPatch([{ op: 'remove', path: '/things/6' }], cat(), opts());
    expect(code(r)).toBe('schema');
    expect(errors(r)).toContain('win reach-flag needs a flag');
  });

  it('B16 a thing id may not be changed', () => {
    expect(code(checkPatch([{ op: 'replace', path: '/things/5/id', value: 'x' }], cat(), opts()))).toBe('bad-path');
  });

  it('the caps are 80 for rule patches and 12 for model patches', () => {
    expect(MAX_OPS_RULE).toBe(80);
    expect(MAX_OPS_MODEL).toBe(12);
  });
});

describe('checkPatch: operations and paths', () => {
  it.each(['copy', 'test', 'move', 'merge', '', undefined, 7])('operation %s is refused', (op) => {
    expect(code(checkPatch([{ op, path: '/hero/jump', value: 600 }], cat(), opts()))).toBe('bad-op');
  });

  it.each([
    ['not a list', { op: 'replace', path: '/hero/jump', value: 1 }],
    ['an empty list', []],
    ['a list of strings', ['replace']],
    ['null', null],
    ['an operation with an extra key', [{ op: 'replace', path: '/hero/jump', value: 600, from: '/hero/x' }]],
  ])('%s is refused', (_name, patch) => {
    expect(checkPatch(patch, cat(), opts()).ok).toBe(false);
  });

  it.each([
    ['replace', '/version'], ['replace', '/world/width'], ['replace', '/world/height'], ['replace', '/things/0/id'],
    ['replace', '/hero'], ['replace', '/world'], ['replace', '/rules'], ['replace', '/text'], ['replace', '/things'],
    ['remove', '/hero'], ['remove', '/things'], ['add', '/things/0'], ['add', '/hero/jump'], ['remove', '/hero/jump'],
    ['remove', '/name'], ['replace', '/things/-'], ['replace', '/things/0/move/dz'], ['replace', '/sounds'], ['add', '/packages'],
    ['replace', '/hero/jump/'], ['replace', 'hero/jump'], ['replace', '/__proto__/x'], ['replace', '/things/01x/color'],
    ['add', '/rules/win'], ['remove', '/text/title'], ['replace', ''], ['replace', '/'],
  ])('%s %s is never allowed', (op, path) => {
    expect(pathAllowed(op, path)).toBe(false);
    expect(code(checkPatch([{ op, path, value: 1 }], cat(), opts()))).toBe('bad-path');
  });

  it.each([
    ['replace', '/name'], ['replace', '/world/sky'], ['replace', '/world/ground'], ['replace', '/world/gravity'],
    ['replace', '/hero/name'], ['replace', '/hero/shape'], ['replace', '/hero/color'], ['replace', '/hero/size'], ['replace', '/hero/speed'],
    ['replace', '/hero/jump'], ['replace', '/hero/lives'], ['replace', '/hero/x'], ['replace', '/hero/y'],
    ['add', '/hero/drawing'], ['replace', '/hero/drawing'], ['remove', '/hero/drawing'],
    ['add', '/things/-'], ['remove', '/things/12'], ['replace', '/things/3/kind'], ['replace', '/things/3/w'],
    ['add', '/things/3/name'], ['remove', '/things/3/points'], ['add', '/things/3/move'], ['replace', '/things/3/move'],
    ['remove', '/things/3/move'], ['replace', '/things/3/move/speed'], ['replace', '/rules/win'], ['replace', '/rules/touchEnemy'],
    ['add', '/rules/seconds'], ['remove', '/rules/seconds'], ['replace', '/text/title'], ['replace', '/text/win'], ['replace', '/text/lose'],
  ])('%s %s is on the allow list', (op, path) => {
    expect(pathAllowed(op, path)).toBe(true);
  });

  it('the allow list has the 13 rows of the spec and 6 for weather, scenes, signs, timers, goals and sound', () => {
    expect(ALLOWED_PATHS.length).toBe(18);
    expect(ALLOWED_PATHS.some((row) => row.pattern.test('/mode'))).toBe(false);
  });

  it('a path that does not exist is a bad path', () => {
    expect(code(checkPatch([{ op: 'replace', path: '/things/40/color', value: 'red' }], cat(), opts()))).toBe('bad-path');
    expect(code(checkPatch([{ op: 'remove', path: '/things/9' }], cat(), opts()))).toBe('bad-path');
    expect(code(checkPatch([{ op: 'replace', path: '/things/7/move/speed', value: 10 }], cat(), opts()))).toBe('bad-path');
    expect(code(checkPatch([{ op: 'remove', path: '/rules/seconds' }], cat(), opts()))).toBe('bad-path');
  });

  it('add and replace need a value', () => {
    expect(code(checkPatch([{ op: 'replace', path: '/hero/jump' }], cat(), opts()))).toBe('bad-value');
  });
});

describe('checkPatch: values', () => {
  it('a string that gives a personal detail is refused by the filter', () => {
    expect(code(checkPatch([{ op: 'replace', path: '/hero/name', value: 'my name is Sam' }], cat(), opts()))).toBe('filter');
    expect(code(checkPatch([{ op: 'replace', path: '/text/win', value: 'mail sam@example.com' }], cat(), opts()))).toBe('filter');
    const thing = { id: 'd9', kind: 'decor', name: 'I live in Leeds', shape: 'star', color: 'white', x: 10, y: 10, w: 16, h: 16 };
    expect(code(checkPatch([{ op: 'add', path: '/things/-', value: thing }], cat(), opts()))).toBe('filter');
  });

  it('a drawing must be one of the files that exist', () => {
    const patch = [{ op: 'add', path: '/hero/drawing', value: 'drawings/dragon.png' }];
    expect(code(checkPatch(patch, cat(), opts()))).toBe('bad-value');
    expect(code(checkPatch(patch, cat(), opts({ drawings: ['drawings/dragon.png'] })))).toBe('ok');
    const thing = { id: 'd9', kind: 'decor', shape: 'drawing', drawing: 'drawings/x.png', color: 'white', x: 10, y: 10, w: 16, h: 16 };
    expect(code(checkPatch([{ op: 'add', path: '/things/-', value: thing }], cat(), opts()))).toBe('bad-value');
  });

  it.each([
    ['/hero/jump', -1], ['/hero/jump', 1201], ['/hero/size', 15], ['/hero/size', 161], ['/hero/speed', 39], ['/hero/speed', 601],
    ['/hero/lives', 0], ['/hero/lives', 10], ['/hero/lives', 2.5], ['/world/gravity', 199], ['/world/gravity', 3001],
    ['/hero/x', 753], ['/hero/y', 363], ['/things/5/move/speed', 401], ['/things/5/move/range', 601], ['/things/0/w', 7],
    ['/things/0/x', 700], ['/world/sky', 'sparkly'], ['/hero/shape', 'unicorn'], ['/rules/win', 'score-most'], ['/hero/jump', 'high'],
    ['/hero/name', ''], ['/name', 'x'.repeat(41)], ['/text/win', 'x'.repeat(61)], ['/hero/color', '#12345'],
  ])('%s = %j is out of range and refused', (path, value) => {
    expect(code(checkPatch([{ op: 'replace', path, value }], cat(), opts()))).toBe('schema');
  });

  it.each([
    ['/hero/jump', 0], ['/hero/jump', 1200], ['/hero/size', 16], ['/hero/speed', 600], ['/hero/lives', 9], ['/hero/lives', 1],
    ['/world/gravity', 200], ['/world/gravity', 3000], ['/world/sky', '#AbCdEf'], ['/hero/shape', 'dragon'], ['/text/win', ''],
  ])('%s = %j is at the edge of the range and allowed', (path, value) => {
    expect(code(checkPatch([{ op: 'replace', path, value }], cat(), opts()))).toBe('ok');
  });

  it('hero.size 160 is in range only where the hero still fits in the world', () => {
    const alone = checkPatch([{ op: 'replace', path: '/hero/size', value: 160 }], cat(), opts());
    expect(code(alone)).toBe('schema');
    expect(errors(alone)).toContain('hero.y must be 0 to 250');
    expect(code(checkPatch([{ op: 'replace', path: '/hero/size', value: 160 }, { op: 'replace', path: '/hero/y', value: 250 }], cat(), opts()))).toBe('ok');
    expect(code(checkPatch([{ op: 'replace', path: '/hero/size', value: 160 }, { op: 'replace', path: '/hero/y', value: 251 }], cat(), opts()))).toBe('schema');
  });

  it('a hero that starts inside a platform is refused with the kit\'s own words', () => {
    const r = checkPatch([{ op: 'replace', path: '/hero/x', value: 210 }, { op: 'replace', path: '/hero/y', value: 300 }], cat(), opts());
    expect(errors(r)).toContain('hero starts inside p1');
  });

  it('a thing that would move out of the world is refused', () => {
    const r = checkPatch([{ op: 'replace', path: '/things/5/move/range', value: 400 }], cat(), opts());
    expect(errors(r)).toContain('thing b1 moves out of the world');
  });

  it('the result of an allowed patch is the changed game', () => {
    const r = checkPatch([{ op: 'replace', path: '/hero/jump', value: 650 }], cat(), opts());
    expect(r.ok && r.game.hero.jump).toBe(650);
  });

  it('no patch that passes ever holds a value outside its range', () => {
    const numeric: [string, number, number][] = [
      ['/hero/jump', 0, 1200], ['/hero/size', 16, 160], ['/hero/speed', 40, 600], ['/hero/lives', 1, 9],
      ['/world/gravity', 200, 3000], ['/things/5/move/speed', 0, 400], ['/things/5/move/range', 0, 600],
      ['/things/2/points', 0, 100], ['/things/0/w', 8, 800], ['/things/0/h', 8, 450],
    ];
    let seed = 12345;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
    let passed = 0;
    for (let i = 0; i < 600; i += 1) {
      const row = numeric[Math.floor(random() * numeric.length)];
      if (!row) continue;
      const [path, min, max] = row;
      const value = Math.round((random() * 3 - 1) * (max - min) + min);
      const r = checkPatch([{ op: 'replace', path, value }], cat(), opts());
      if (r.ok) {
        passed += 1;
        expect(value).toBeGreaterThanOrEqual(min);
        expect(value).toBeLessThanOrEqual(max);
        expect(checkGame(r.game).ok).toBe(true);
      } else if (value < min || value > max) expect(r.code).toBe('schema');
    }
    expect(passed).toBeGreaterThan(50);
  });
});

describe('applyPatch', () => {
  it('is pure: the game handed in is not changed', () => {
    const game = cat();
    const before = JSON.stringify(game);
    const next = applyPatch(game, [{ op: 'replace', path: '/hero/jump', value: 700 }, { op: 'remove', path: '/things/0' }]);
    expect(JSON.stringify(game)).toBe(before);
    expect(next.hero.jump).toBe(700);
    expect(next.things.length).toBe(8);
  });

  it('adds to the end of a list with -, sets a new key, and removes a key', () => {
    const thing = { id: 'd3', kind: 'decor', shape: 'star', color: 'white', x: 10, y: 10, w: 16, h: 16 };
    const next = applyPatch(cat(), [{ op: 'add', path: '/things/-', value: thing }, { op: 'add', path: '/rules/seconds', value: 20 }, { op: 'remove', path: '/things/5/move' }]);
    expect(next.things[9]).toEqual(thing);
    expect(next.rules.seconds).toBe(20);
    expect(next.things[5]?.move).toBeUndefined();
  });

  it('does not share the value with the patch', () => {
    const value = { dx: 1, dy: 0, range: 10, speed: 10 };
    const next = applyPatch(cat(), [{ op: 'add', path: '/things/7/move', value }]);
    value.range = 999;
    expect(next.things[7]?.move?.range).toBe(10);
  });

  it.each([
    [{ op: 'replace', path: '/hero/wings', value: 2 }],
    [{ op: 'remove', path: '/things/50' }],
    [{ op: 'replace', path: '/things/x/color', value: 'red' }],
    [{ op: 'add', path: '/nothing/here', value: 1 }],
    [{ op: 'replace', path: 'hero', value: 1 }],
    [{ op: 'copy', path: '/hero/x', value: 1 }],
  ])('throws on %j', (op) => {
    expect(() => applyPatch(cat(), [op as never])).toThrow();
  });

  it('sameGame ignores key order', () => {
    const a = cat();
    const b = JSON.parse(JSON.stringify({ text: a.text, rules: a.rules, things: a.things, hero: a.hero, world: a.world, name: a.name, version: 1 }));
    expect(sameGame(a, b)).toBe(true);
    expect(sameGame(a, space())).toBe(false);
  });

  it('the three templates pass the range check as printed', () => {
    for (const g of [cat(), space(), maze()]) expect(checkGame(g)).toMatchObject({ ok: true });
  });
});
