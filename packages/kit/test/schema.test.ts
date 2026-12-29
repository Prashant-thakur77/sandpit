import { describe, expect, it } from 'vitest';
import {
  COLORS, COLOR_PAIRS, GameSchema, KeyScriptSchema, SHAPES, TEMPLATES, TEMPLATE_NAMES, toHex, validateGame,
} from '../src/index.js';
import { template } from './helpers.js';

function errorsOf(json: unknown): string[] {
  const result = validateGame(json);
  if (result.ok) throw new Error('expected the game to be refused');
  return result.errors;
}

describe('colours and shapes', () => {
  it('has 24 named colours, each a lower case hex (K22)', () => {
    expect(Object.keys(COLORS)).toHaveLength(24);
    for (const hex of Object.values(COLORS)) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('pairs every colour once', () => {
    expect(COLOR_PAIRS).toHaveLength(12);
    expect(new Set(COLOR_PAIRS.flat()).size).toBe(24);
  });

  it('turns names and hex into hex', () => {
    expect(toHex('red')).toBe('#e03131');
    expect(toHex('#ABCDEF')).toBe('#abcdef');
    expect(toHex('Purple')).toBe(COLORS.purple);
  });

  it('has 33 shapes, each named once', () => {
    expect(SHAPES).toHaveLength(33);
    expect(new Set(SHAPES).size).toBe(33);
  });
});

describe('validateGame', () => {
  it('accepts every template and fills defaults (K1)', () => {
    expect(TEMPLATE_NAMES).toEqual(['cat', 'space', 'maze', 'runner', 'catcher', 'bounce']);
    for (const name of TEMPLATE_NAMES) {
      const result = validateGame(TEMPLATES[name]);
      expect(result.ok, name).toBe(true);
      if (!result.ok) continue;
      // The templates already spell out every default, so nothing is added or changed.
      expect(result.game).toEqual(TEMPLATES[name]);
    }
  });

  it('fills every default of a very small game', () => {
    const result = validateGame({
      version: 1,
      name: 'Tiny',
      hero: { name: 'Bo' },
      things: [
        { id: 'f', kind: 'flag', shape: 'flag', color: 'red', x: 700, y: 346, w: 32, h: 64 },
        { id: 'c', kind: 'coin', shape: 'coin', color: 'gold', x: 300, y: 300, w: 24, h: 24 },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.game.world).toEqual({ width: 800, height: 450, sky: 'sky', ground: 'sand', gravity: 1400 });
    expect(result.game.hero).toEqual({
      name: 'Bo', shape: 'cat', color: 'orange', size: 48, speed: 220, jump: 520, lives: 3, x: 40, y: 362,
    });
    expect(result.game.rules).toEqual({ win: 'reach-flag', touchEnemy: 'lose-life' });
    expect(result.game.text).toEqual({ title: 'Tiny', win: 'You win!', lose: 'Try again!' });
    expect(result.game.things[1]?.points).toBe(1);
    expect(result.game.things[0]?.points).toBeUndefined();
  });

  it('refuses hero.jump 1300 and names the field (K2)', () => {
    const game = template();
    game.hero.jump = 1300;
    const errors = errorsOf(game);
    expect(errors.join('\n')).toContain('hero.jump');
  });

  it('refuses each out-of-range value with a line that names it', () => {
    const cases: [string, (g: any) => void][] = [
      ['name', (g) => { g.name = ''; }],
      ['name', (g) => { g.name = 'x'.repeat(41); }],
      ['version', (g) => { g.version = 2; }],
      ['world.width', (g) => { g.world.width = 900; }],
      ['world.gravity', (g) => { g.world.gravity = 100; }],
      ['world.gravity', (g) => { g.world.gravity = 3001; }],
      ['world.sky', (g) => { g.world.sky = 'purpel'; }],
      ['hero.size', (g) => { g.hero.size = 12; }],
      ['hero.speed', (g) => { g.hero.speed = 601; }],
      ['hero.jump', (g) => { g.hero.jump = -1; }],
      ['hero.lives', (g) => { g.hero.lives = 10; }],
      ['hero.lives', (g) => { g.hero.lives = 1.5; }],
      ['hero.x', (g) => { g.hero.x = 760; }],
      ['hero.y', (g) => { g.hero.y = 400; }],
      ['hero.shape', (g) => { g.hero.shape = 'horse'; }],
      ['things[0].w', (g) => { g.things[0].w = 4; }],
      ['things[0].id', (g) => { g.things[0].id = 'Bad Id'; }],
      ['things[0].kind', (g) => { g.things[0].kind = 'door'; }],
      ['things[5].move.speed', (g) => { g.things[5].move.speed = 401; }],
      ['things[5].move.range', (g) => { g.things[5].move.range = 601; }],
      ['things[5].move.dx', (g) => { g.things[5].move.dx = 2; }],
      ['things[2].points', (g) => { g.things[2].points = 101; }],
      ['rules.seconds', (g) => { g.rules.seconds = 4; }],
      ['rules.win', (g) => { g.rules.win = 'fly'; }],
      ['rules.touchEnemy', (g) => { g.rules.touchEnemy = 'explode'; }],
      ['text.win', (g) => { g.text.win = 'y'.repeat(61); }],
      ['sounds.jump', (g) => { g.sounds = { jump: 'jump.mp3' }; }],
      ['packages[0]', (g) => { g.packages = ['../evil']; }],
    ];
    for (const [field, change] of cases) {
      const game = template();
      change(game);
      const errors = errorsOf(game);
      expect(errors.some((line) => line.includes(field)), `${field}: ${errors.join(' | ')}`).toBe(true);
      for (const line of errors) expect(line.length).toBeLessThan(200);
    }
  });

  it('refuses more than 80 things', () => {
    const game = template();
    for (let i = 0; i < 80; i += 1) {
      game.things.push({ id: `x${i}`, kind: 'decor', shape: 'star', color: 'white', x: 10, y: 10, w: 8, h: 8 });
    }
    expect(errorsOf(game).join('\n')).toContain('things');
  });

  it('needs a flag for reach-flag (K3)', () => {
    const game = template();
    game.things = game.things.filter((t: any) => t.id !== 'f1');
    expect(errorsOf(game)).toContain('win reach-flag needs a flag');
  });

  it('needs a coin for collect-all', () => {
    const game = template();
    game.rules.win = 'collect-all';
    game.things = game.things.filter((t: any) => t.kind !== 'coin');
    expect(errorsOf(game)).toContain('win collect-all needs a coin');
  });

  it('gives survive 30 seconds when none are set (K4)', () => {
    const game = template();
    game.rules = { win: 'survive', touchEnemy: 'lose-life' };
    const result = validateGame(game);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.game.rules.seconds).toBe(30);
  });

  it('checks the things against the world and each other', () => {
    const outside = template();
    outside.things[0].x = 700;
    expect(errorsOf(outside)).toContain('thing p1 is outside the world');

    const moving = template();
    moving.things[5].move.range = 400;
    expect(errorsOf(moving)).toContain('thing b1 moves out of the world');

    const still = template();
    still.things[5].move = { dx: 0, dy: 0, range: 10, speed: 10 };
    expect(errorsOf(still)).toContain('thing b1 needs a way to move');

    const twice = template();
    twice.things[1].id = 'p1';
    expect(errorsOf(twice)).toContain('thing id p1 is used twice');

    const inside = template();
    inside.things[0] = { ...inside.things[0], x: 30, y: 380 };
    expect(errorsOf(inside)).toContain('hero starts inside p1');

    const noFile = template();
    noFile.things[7].shape = 'drawing';
    expect(errorsOf(noFile)).toContain('d1 needs a drawing file');

    const heroNoFile = template();
    heroNoFile.hero.shape = 'drawing';
    expect(errorsOf(heroNoFile)).toContain('hero needs a drawing file');
  });

  it('refuses unknown keys and names them', () => {
    const game = template();
    game.hero.wings = true;
    expect(errorsOf(game).join('\n')).toContain('wings');
    const top = template();
    top.extra = 1;
    expect(errorsOf(top).join('\n')).toContain('extra');
  });

  it('takes colour names in any case and stores them lower case', () => {
    const game = template();
    game.hero.color = 'Purple';
    game.world.sky = '#AABBCC';
    const result = validateGame(game);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.game.hero.color).toBe('purple');
      expect(result.game.world.sky).toBe('#aabbcc');
    }
    const wrong = template();
    wrong.hero.color = 'purpel';
    expect(errorsOf(wrong).join('\n')).toContain('hero.color');
  });

  it('accepts drawings, sounds and packages', () => {
    const game = template();
    game.hero.shape = 'drawing';
    game.hero.drawing = 'drawings/dragon.png';
    game.sounds = { jump: 'sounds/jump.wav', coin: 'sounds/coin.wav' };
    game.packages = ['tiny-helper', '@scope/thing'];
    const result = validateGame(game);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.game.sounds).toEqual({ jump: 'sounds/jump.wav', coin: 'sounds/coin.wav' });
      expect(result.game.packages).toEqual(['tiny-helper', '@scope/thing']);
    }
    const bad = template();
    bad.hero.drawing = '../secret.png';
    expect(errorsOf(bad).join('\n')).toContain('hero.drawing');
  });

  it('refuses things that are not a game at all', () => {
    expect(errorsOf(null)).toEqual(['game.json must be an object']);
    expect(errorsOf([])).toEqual(['game.json must be an object']);
    expect(errorsOf({}).length).toBeGreaterThan(0);
  });

  it('exports the zod schema itself', () => {
    expect(GameSchema.safeParse(template()).success).toBe(true);
    expect(GameSchema.safeParse({ version: 1 }).success).toBe(false);
  });
});

describe('key scripts', () => {
  it('accepts press and release events', () => {
    const keys = [{ t: 0, key: 'right', down: true }, { t: 1500, key: 'jump', down: true }];
    expect(KeyScriptSchema.safeParse(keys).success).toBe(true);
  });

  it('refuses long or odd scripts', () => {
    expect(KeyScriptSchema.safeParse([{ t: 60001, key: 'left', down: true }]).success).toBe(false);
    expect(KeyScriptSchema.safeParse([{ t: 0, key: 'fire', down: true }]).success).toBe(false);
    const many = Array.from({ length: 2001 }, (_, i) => ({ t: i, key: 'left', down: i % 2 === 0 }));
    expect(KeyScriptSchema.safeParse(many).success).toBe(false);
  });
});
