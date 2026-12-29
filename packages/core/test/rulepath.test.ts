import { describe, expect, it } from 'vitest';
import { checkGame } from '../src/game.js';
import { applyPatch, checkPatch } from '../src/patch.js';
import { RULE_SHAPES, alternative, freeSlots, rulePath, targetId } from '../src/rulepath.js';
import type { Game, JsonPatch } from '../src/types.js';
import { SAMPLE_SENTENCES, cat, maze, space } from './fixtures.js';

const rep = (path: string, value: unknown) => ({ op: 'replace', path, value });
const add = (path: string, value: unknown) => ({ op: 'add', path, value });
const rem = (path: string) => ({ op: 'remove', path });
const move = { dx: 1, dy: 0, range: 120, speed: 60 };
const coin = (id: string, x: number) => add('/things/-', { id, kind: 'coin', shape: 'coin', color: 'gold', x, y: 374, w: 24, h: 24, points: 1 });

// Every example sentence of the builder spec table 4.2, with the patch the spec lists.
const TABLE: [id: string, sentence: string, patch: unknown[]][] = [
  ['R01', 'make the cat jump higher', [rep('/hero/jump', 650)]],
  ['R02', 'make the cat jump lower', [rep('/hero/jump', 390)]],
  ['R03', 'make the cat jump a bit higher', [rep('/hero/jump', 572)]],
  ['R04', 'make the cat jump a lot higher', [rep('/hero/jump', 780)]],
  ['R05', 'make the cat jump way higher', [rep('/hero/jump', 1040)]],
  ['R06', 'make the cat jump as high as it can', [rep('/hero/jump', 1200)]],
  ['R07', 'make the cat faster', [rep('/hero/speed', 275)]],
  ['R08', 'make the cat a lot slower', [rep('/hero/speed', 110)]],
  ['R09', 'make the cat bigger', [rep('/hero/size', 60), rep('/hero/y', 350)]],
  ['R10', 'make the cat a bit smaller', [rep('/hero/size', 43), rep('/hero/y', 367)]],
  ['R11', 'make the cat twice as big', [rep('/hero/size', 96), rep('/hero/y', 314)]],
  ['R12', 'make the cat purple', [rep('/hero/color', 'purple')]],
  ['R13', 'make the sky pink', [rep('/world/sky', 'pink')]],
  ['R14', 'paint the floor green', [rep('/world/ground', 'green')]],
  ['R15', 'make the blob red', [rep('/things/5/color', 'red')]],
  ['R16', 'make the platforms blue', [rep('/things/0/color', 'blue'), rep('/things/1/color', 'blue')]],
  ['R17', 'make the cat darker', [rep('/hero/color', '#c65206')]],
  ['R18', 'make the flag the same colour as the cat', [rep('/things/6/color', 'orange')]],
  ['R19', 'turn the cat into a robot', [rep('/hero/shape', 'robot')]],
  ['R20', 'make the blob a dragon', [rep('/things/5/shape', 'dragon')]],
  ['R21', 'call the cat Zorblax', [rep('/hero/name', 'Zorblax')]],
  ['R22', 'name the blob Mr Wobble', [rep('/things/5/name', 'Mr Wobble')]],
  ['R23', 'call the game Cat Quest', [rep('/name', 'Cat Quest'), rep('/text/title', 'Cat Quest')]],
  ['R24', 'give the cat more lives', [rep('/hero/lives', 4)]],
  ['R25', 'give the cat 5 lives', [rep('/hero/lives', 5)]],
  ['R26', 'take away a life', [rep('/hero/lives', 2)]],
  ['R27', 'make it floaty', [rep('/world/gravity', 700)]],
  ['R28', 'add a coin', [coin('c4', 300)]],
  ['R29', 'add three coins', [coin('c4', 300), coin('c5', 480), coin('c6', 660)]],
  ['R30', 'add a platform', [add('/things/-', { id: 'p3', kind: 'platform', shape: 'box', color: 'brown', x: 300, y: 300, w: 120, h: 20 })]],
  ['R31', 'add a baddie', [add('/things/-', { id: 'b2', kind: 'enemy', shape: 'blob', color: 'green', x: 300, y: 378, w: 32, h: 32, move })]],
  ['R32', 'add a dragon', [add('/things/-', { id: 'b2', kind: 'enemy', name: 'Dragon', shape: 'dragon', color: 'red', x: 300, y: 362, w: 48, h: 48, move })]],
  ['R33', 'add a friendly dog', [add('/things/-', { id: 'd3', kind: 'decor', name: 'Dog', shape: 'dog', color: 'brown', x: 300, y: 370, w: 40, h: 40 })]],
  ['R34', 'add spikes', [add('/things/-', { id: 's1', kind: 'spike', shape: 'spike', color: 'grey', x: 300, y: 386, w: 32, h: 24 })]],
  ['R35', 'add a tree', [add('/things/-', { id: 'd3', kind: 'decor', shape: 'tree', color: 'green', x: 660, y: 330, w: 48, h: 80 })]],
  ['R36', 'add a cloud', [add('/things/-', { id: 'd3', kind: 'decor', shape: 'cloud', color: 'white', x: 100, y: 60, w: 96, h: 40 })]],
  ['R37', 'add a flag', [add('/things/-', { id: 'f2', kind: 'flag', shape: 'flag', color: 'red', x: 480, y: 346, w: 32, h: 64 })]],
  ['R38', 'get rid of the blob', [rem('/things/5')]],
  ['R39', 'take away all the coins', [rem('/things/4'), rem('/things/3'), rem('/things/2')]],
  ['R41', 'make the blob faster', [rep('/things/5/move/speed', 75)]],
  ['R42', 'make the cloud move', [add('/things/8/move', move)]],
  ['R43', 'make the blob go up and down', [rep('/things/5/move', { dx: 0, dy: -1, range: 120, speed: 60 })]],
  ['R44', 'stop the blob moving', [rem('/things/5/move')]],
  ['R45', 'make the blob bigger', [rep('/things/5/w', 40), rep('/things/5/h', 40), rep('/things/5/y', 370)]],
  ['R46', 'make the tree taller', [rep('/things/7/h', 100), rep('/things/7/y', 310)]],
  ['R47', 'move the cloud up', [rep('/things/8/y', 20)]],
  ['R48', 'you win when you get all the coins', [rep('/rules/win', 'collect-all')]],
  ['R50', 'you win if you stay alive for 20 seconds', [rep('/rules/win', 'survive'), add('/rules/seconds', 20)]],
  ['R51', 'make the baddies bounce me', [rep('/rules/touchEnemy', 'bounce')]],
  ['R52', 'make coins worth 5', [rep('/things/2/points', 5), rep('/things/3/points', 5), rep('/things/4/points', 5)]],
  ['R53', 'when I win say well done', [rep('/text/win', 'Well done')]],
  ['R54', 'when I lose say oh no', [rep('/text/lose', 'Oh no')]],
  ['R55', 'make it harder', [rep('/things/5/move/speed', 75), rep('/hero/lives', 2)]],
  ['R56', 'make it easier', [rep('/things/5/move/speed', 45), rep('/hero/lives', 4)]],
  ['R58', 'make it night', [rep('/world/sky', 'night')]],
  ['R59', 'start the cat in the middle', [rep('/hero/x', 376)]],
];

function patchOf(sentence: string, game: Game = cat(), lastTarget?: string): JsonPatch | undefined {
  return rulePath(sentence, game, lastTarget !== undefined ? { lastTarget } : {})?.patch;
}

describe('rule path: every example of the shape table (B1)', () => {
  it.each(TABLE)('%s "%s" gives the listed patch', (_id, sentence, patch) => {
    const r = rulePath(sentence, cat());
    expect(r).not.toBeNull();
    expect(r?.note).toBeUndefined();
    expect(r?.patch).toEqual(patch);
  });

  it.each(TABLE)('%s "%s" passes the patch check and stays in range', (_id, sentence) => {
    const game = cat();
    const r = rulePath(sentence, game);
    const checked = checkPatch(r?.patch, game, { maxOps: 80, drawings: [], validate: checkGame });
    expect(checked.ok).toBe(true);
  });

  it('R40 "remove the flag" is the note needed with no patch', () => {
    const r = rulePath('remove the flag', cat());
    expect(r?.note).toBe('needed');
    expect(r?.patch).toEqual([]);
    expect(r?.childText).toBe('You need the flag to win. Change how you win, then I can take it away.');
  });

  it('R49 on the cat template is already how you win', () => {
    const r = rulePath('you win when you touch the flag', cat());
    expect(r?.note).toBe('at-limit');
    expect(r?.childText).toBe('That is already how you win.');
  });

  it('R57 "give me more time" is 38 seconds on the space template and null on the cat template', () => {
    expect(patchOf('give me more time', space())).toEqual([rep('/rules/seconds', 38)]);
    expect(rulePath('give me more time', cat())).toBeNull();
  });

  it('holds at least 40 shapes and every one has an example', () => {
    expect(RULE_SHAPES.length).toBeGreaterThanOrEqual(40);
    expect(RULE_SHAPES.length).toBe(84);
    for (const s of RULE_SHAPES) expect(s.example.length).toBeGreaterThan(3);
  });

  it('every example in the data file is covered by this table or a named case', () => {
    const covered = new Set([...TABLE.map((t) => t[1]), 'remove the flag', 'you win when you touch the flag', 'give me more time']);
    // R60 and up are covered one by one in rulepath-more.test.ts.
    for (const s of RULE_SHAPES.filter((row) => Number(row.id.slice(1)) < 60)) expect(covered.has(s.example), s.example).toBe(true);
  });
});

describe('rule path: modifiers', () => {
  it('B2 jump goes 650, 813, 1016, 1200, then at-limit', () => {
    let game = cat();
    const seen: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const r = rulePath('make the cat jump higher', game);
      game = applyPatch(game, r?.patch ?? []);
      seen.push(game.hero.jump);
    }
    expect(seen).toEqual([650, 813, 1016, 1200]);
    const last = rulePath('make the cat jump higher', game);
    expect(last?.note).toBe('at-limit');
    expect(last?.patch).toEqual([]);
    expect(last?.childText).toBe('Cat is already as high as it can go.');
  });

  it.each([
    ['make the cat jump a tiny bit higher', 572],
    ['make the cat jump super high', 780],
    ['make the cat jump way way higher', 1040],
    ['make the cat jump a little higher', 572],
    ['make the cat jump slightly higher', 572],
    ['make the cat jump just a bit higher', 572],
    ['make the cat jump lots higher', 780],
    ['make the cat jump much higher', 780],
    ['make the cat jump really high', 780],
    ['make the cat jump very high', 780],
    ['make the cat jump so much higher', 780],
    ['make the cat jump mega high', 1040],
    ['make the cat jump ultra high', 1040],
    ['make the cat jump a million times higher', 1040],
    ['make the cat jump twice as high', 1040],
    ['make the cat jump as high as possible', 1200],
    ['make the cat jump a bit lower', 468],
    ['make the cat jump a lot lower', 260],
    ['make the cat jump way lower', 130],
    ['make the cat jump as low as it can', 0],
  ])('B3 "%s" gives jump %i', (sentence, jump) => {
    expect(patchOf(sentence)).toEqual([rep('/hero/jump', jump)]);
  });

  it.each([
    ['make the cat huge', 96], ['make the cat giant', 96], ['make the cat massive', 96],
    ['make the cat tiny', 16], ['make the cat mini', 16], ['make the cat larger', 60],
    ['make the cat littler', 36], ['make the cat half as big', 24], ['make the cat as big as it can', 160],
  ])('size word in "%s" gives size %i', (sentence, size) => {
    expect(patchOf(sentence)?.[0]).toEqual(rep('/hero/size', size));
  });

  it.each([
    ['make the cat quicker', 275], ['make the cat speedier', 275], ['make the cat zoomier', 275],
    ['speed up the cat', 275], ['slow down the cat', 165], ['make the cat way faster', 440],
    ['make the cat as fast as it can', 600], ['make the cat as slow as possible', 40],
  ])('speed word in "%s" gives speed %i', (sentence, speed) => {
    expect(patchOf(sentence)).toEqual([rep('/hero/speed', speed)]);
  });

  it('lives: a lot is 3, way goes to 9, and going down stops at 1', () => {
    expect(patchOf('give the cat a lot more lives')).toEqual([rep('/hero/lives', 6)]);
    expect(patchOf('give the cat way more lives')).toEqual([rep('/hero/lives', 9)]);
    expect(patchOf('more lives')).toEqual([rep('/hero/lives', 4)]);
    expect(patchOf('fewer lives')).toEqual([rep('/hero/lives', 2)]);
    const one = cat();
    one.hero.lives = 1;
    expect(rulePath('take away a life', one)?.note).toBe('at-limit');
    expect(patchOf('give the cat 40 lives')).toEqual([rep('/hero/lives', 9)]);
  });

  it('pixel moves: a bit 20, none 40, a lot 80, way 160', () => {
    expect(patchOf('move the cloud a bit left')).toEqual([rep('/things/8/x', 540)]);
    expect(patchOf('move the cloud left')).toEqual([rep('/things/8/x', 520)]);
    expect(patchOf('move the cloud a lot left')).toEqual([rep('/things/8/x', 480)]);
    expect(patchOf('move the cloud way left')).toEqual([rep('/things/8/x', 400)]);
    expect(patchOf('move the cloud way up')).toEqual([rep('/things/8/y', 0)]);
    expect(patchOf('make the cloud lower')).toEqual([rep('/things/8/y', 100)]);
  });
});

describe('rule path: colours, targets and synonyms', () => {
  it('B6 "make it gray" with the last target b1 paints the blob grey', () => {
    expect(patchOf('make it gray', cat(), 'b1')).toEqual([rep('/things/5/color', 'grey')]);
  });

  it('"it" is the hero when nothing came before (edge 4)', () => {
    expect(patchOf('make it bigger')).toEqual([rep('/hero/size', 60), rep('/hero/y', 350)]);
  });

  it.each([
    ['make the sky dark blue', '/world/sky', 'navy'],
    ['make the ground light blue', '/world/ground', 'sky'],
    ['make the ground green', '/world/ground', 'green'],
    ['colour the ground teal', '/world/ground', 'teal'],
    ['paint the cat violet', '/hero/color', 'violet'],
    ['turn the hero mint', '/hero/color', 'mint'],
    ['make my cat gold', '/hero/color', 'gold'],
    ['make the tree lime', '/things/7/color', 'lime'],
    ['make the flag silver', '/things/6/color', 'silver'],
    ['make the baddie black', '/things/5/color', 'black'],
    ['make the monster navy', '/things/5/color', 'navy'],
    ['make the enemy rose', '/things/5/color', 'rose'],
  ])('"%s" sets %s to %s', (sentence, path, colour) => {
    expect(patchOf(sentence)).toEqual([rep(path, colour)]);
  });

  it('all 24 colour names are understood', () => {
    for (const name of ['red', 'rose', 'orange', 'peach', 'yellow', 'gold', 'green', 'lime', 'teal', 'mint', 'blue', 'navy', 'sky', 'night', 'purple', 'violet', 'pink', 'cream', 'brown', 'sand', 'black', 'grey', 'white', 'silver']) {
      const r = rulePath(`make the cat ${name}`, cat());
      if (name === 'orange') expect(r?.note).toBe('at-limit');
      else expect(r?.patch).toEqual([rep('/hero/color', name)]);
    }
  });

  it('kind words find things: coins, ledges, gems, treasure', () => {
    expect(patchOf('make the coins red')?.map((o) => o.path)).toEqual(['/things/2/color', '/things/3/color', '/things/4/color']);
    expect(patchOf('make the ledges red')?.map((o) => o.path)).toEqual(['/things/0/color', '/things/1/color']);
    expect(patchOf('make the gems pink')?.length).toBe(3);
    expect(patchOf('make the treasure pink')?.length).toBe(3);
  });

  it('lighter moves each channel a fifth of the way to white', () => {
    expect(patchOf('make the cat lighter')).toEqual([rep('/hero/color', '#f98539')]);
    expect(patchOf('make the sky darker')).toEqual([rep('/world/sky', '#72a9cc')]);
  });

  it('edge 5: a known thing that is not in the game is not-found, in child words', () => {
    const r = rulePath('make the dragon red', cat());
    expect(r?.note).toBe('not-found');
    expect(r?.childText).toBe("I can't find dragon in your game.");
    expect(r?.patch).toEqual([]);
  });

  it('a word the rules do not know goes on to the model', () => {
    expect(rulePath('make the wizard red', cat())).toBeNull();
  });

  it('remove words: remove, delete, take away, take out, lose, no more', () => {
    for (const verb of ['remove', 'delete', 'take away', 'take out', 'get rid of', 'lose']) {
      expect(patchOf(`${verb} the blob`), verb).toEqual([rem('/things/5')]);
    }
    expect(patchOf('no more coins')).toEqual([rem('/things/4'), rem('/things/3'), rem('/things/2')]);
  });

  it('removing the last coin is refused when the win rule needs coins', () => {
    const r = rulePath('remove all the coins', maze());
    expect(r?.note).toBe('needed');
    expect(r?.childText).toBe('You need the coin to win. Change how you win, then I can take it away.');
  });

  it('remembers the target for the next sentence', () => {
    expect(rulePath('make the blob red', cat())?.target).toBe('b1');
    expect(rulePath('make the cat purple', cat())?.target).toBe('hero');
    expect(rulePath('add a dragon', cat())?.target).toBe('b2');
  });

  it('targetId names the hero or a thing', () => {
    expect(targetId('the cat', cat())).toBe('hero');
    expect(targetId('baddie', cat())).toBe('b1');
    expect(targetId('the flag', cat())).toBe('f1');
    expect(targetId('wizard', cat())).toBeNull();
  });
});

describe('rule path: names and messages', () => {
  it('keeps the capital letters the child used', () => {
    expect(patchOf('please call the cat mcFluff')).toEqual([rep('/hero/name', 'McFluff')]);
    expect(patchOf('Call the cat Zorblax please')).toEqual([rep('/hero/name', 'Zorblax')]);
  });

  it('adds a name to a thing that has none', () => {
    expect(patchOf('name the tree Oaky')).toEqual([add('/things/7/name', 'Oaky')]);
  });

  it('B9 a name the filter refuses gives null', () => {
    expect(rulePath('call the cat my name is Sam', cat())).toBeNull();
    expect(rulePath('call the game sam@example.com', cat())).toBeNull();
  });

  it('a name that is too long gives null', () => {
    expect(rulePath('call the cat Abcdefghijklmnopqrstuvwxyz', cat())).toBeNull();
    expect(rulePath(`call the game ${'Very '.repeat(9)}Long`, cat())).toBeNull();
  });

  it('calling something the same name again changes nothing', () => {
    expect(rulePath('call the cat Cat', cat())?.note).toBe('at-limit');
  });
});

describe('rule path: joined sentences', () => {
  it('B4 "make the cat purple and jump higher" has two operations and one summary', () => {
    const r = rulePath('make the cat purple and jump higher', cat());
    expect(r?.patch).toEqual([rep('/hero/color', 'purple'), rep('/hero/jump', 650)]);
    expect(r?.summary).toBe('Cat is purple now. Cat jumps higher now.');
  });

  it('B5 "make the cat purple and breathe fire" is null', () => {
    expect(rulePath('make the cat purple and breathe fire', cat())).toBeNull();
  });

  it('"it" in a later part means the earlier part\'s target', () => {
    expect(patchOf('make the blob red and make it faster')).toEqual([rep('/things/5/color', 'red'), rep('/things/5/move/speed', 75)]);
  });

  it('each part is worked out against the game as changed by the parts before it', () => {
    const r = rulePath('add a coin and add a coin then add a coin', cat());
    expect(r?.patch.map((o) => (o.value as { id: string; x: number }).x)).toEqual([300, 480, 660]);
  });

  it('four parts is too many', () => {
    expect(rulePath('make the cat red and make the sky pink and add a coin and add a tree', cat())).toBeNull();
  });

  it('"up and down" is not split', () => {
    expect(rulePath('make the blob go up and down', cat())?.ruleId).toBe('R43');
  });
});

describe('rule path: placing new things', () => {
  it('B7 "add a coin" with every ground slot taken is no-room', () => {
    const game = cat();
    game.things = game.things.filter((t) => t.kind !== 'decor' || t.shape !== 'tree');
    for (const [i, x] of [120, 300, 480, 660, 210, 390, 570, 30, 720].entries()) {
      game.things.push({ id: `s${i + 1}`, kind: 'spike', shape: 'spike', color: 'grey', x, y: 370, w: 32, h: 40 });
    }
    game.hero.x = 700;
    const r = rulePath('add a coin', game);
    expect(r?.note).toBe('no-room');
    expect(r?.childText).toBe('There is no room for another one. Take something away, then ask again.');
  });

  it('80 things is full', () => {
    const game = cat();
    while (game.things.length < 80) game.things.push({ id: `d${game.things.length + 10}`, kind: 'decor', shape: 'star', color: 'white', x: 700, y: 10, w: 8, h: 8 });
    const r = rulePath('add a cloud', game);
    expect(r?.note).toBe('full');
    expect(r?.childText).toBe('Your game is full of things. Take some away, then ask again.');
  });

  it('a new box never overlaps a thing or the hero', () => {
    const game = cat();
    for (const slot of freeSlots(game, 'ground', 40, 40, false)) {
      for (const t of game.things) {
        const apart = slot.x + 40 <= t.x || t.x + t.w <= slot.x || slot.y + 40 <= t.y || t.y + t.h <= slot.y;
        expect(apart).toBe(true);
      }
    }
  });

  it('"more coins" adds two and "a coin" alone adds one', () => {
    expect(patchOf('more coins')?.length).toBe(2);
    expect(patchOf('a coin')?.length).toBe(1);
    expect(patchOf('another coin')?.length).toBe(1);
  });

  it('a named creature is an enemy or decor by its shape and the words used', () => {
    const kind = (s: string) => (patchOf(s)?.[0]?.value as { kind: string }).kind;
    expect(kind('add a robot')).toBe('enemy');
    expect(kind('add a blob')).toBe('enemy');
    expect(kind('add a cat')).toBe('decor');
    expect(kind('add a fish')).toBe('decor');
    expect(kind('add a nice dragon')).toBe('decor');
    expect(kind('add a scary dog')).toBe('enemy');
    expect(kind('add a mean bird')).toBe('enemy');
    expect(kind('add a monster')).toBe('enemy');
  });

  it('"add a dog that walks" is a dog with a move, and "add a flag at the end" sits near the right edge', () => {
    const dog = patchOf('add a dog that walks')?.[0]?.value as { shape: string; move?: unknown };
    expect(dog.shape).toBe('dog');
    expect(dog.move).toEqual(move);
    const flag = patchOf('add a flag at the end')?.[0]?.value as { x: number };
    expect(flag.x).toBe(660);
  });

  it('new ids take the lowest free number', () => {
    const game = cat();
    game.things = game.things.filter((t) => t.id !== 'c2');
    expect((patchOf('add a coin', game)?.[0]?.value as { id: string }).id).toBe('c2');
  });

  it('a stray count or an odd plural does not match', () => {
    expect(rulePath('add a coins', cat())).toBeNull();
    expect(rulePath('add 500 coins', cat())).toBeNull();
    expect(rulePath('coin', cat())).toBeNull();
  });
});

describe('rule path: win rules and the rest', () => {
  it('collect-all with no coin also adds one', () => {
    const game = cat();
    game.things = game.things.filter((t) => t.kind !== 'coin');
    const r = rulePath('collect all the coins to win', game);
    expect(r?.patch[0]).toEqual(rep('/rules/win', 'collect-all'));
    expect((r?.patch[1]?.value as { kind: string }).kind).toBe('coin');
  });

  it('reach-flag with no flag also adds one', () => {
    const game = maze();
    const r = rulePath('you win if you reach the flag', game);
    expect(r?.patch[0]).toEqual(rep('/rules/win', 'reach-flag'));
    expect((r?.patch[1]?.value as { kind: string }).kind).toBe('flag');
  });

  it('survive with no number is 30 seconds', () => {
    expect(patchOf('you win when you survive')).toEqual([rep('/rules/win', 'survive'), add('/rules/seconds', 30)]);
  });

  it('baddies can be made soft or made to hurt', () => {
    expect(patchOf("baddies can't hurt me")).toEqual([rep('/rules/touchEnemy', 'nothing')]);
    const soft = cat();
    soft.rules.touchEnemy = 'nothing';
    expect(patchOf('make the baddies hurt', soft)).toEqual([rep('/rules/touchEnemy', 'lose-life')]);
  });

  it('gravity words', () => {
    expect(patchOf('like the moon')).toEqual([rep('/world/gravity', 700)]);
    expect(patchOf('make gravity stronger')).toEqual([rep('/world/gravity', 1750)]);
    expect(patchOf('make gravity a lot weaker')).toEqual([rep('/world/gravity', 700)]);
    expect(patchOf('make the cat heavier')).toEqual([rep('/world/gravity', 1750)]);
  });

  it('a still thing made faster gets the default move', () => {
    expect(patchOf('make the cloud faster')).toEqual([add('/things/8/move', move)]);
  });

  it('a move is cut so the thing stays in the world', () => {
    expect(patchOf('make the flag move')).toEqual([add('/things/6/move', { dx: 1, dy: 0, range: 24, speed: 60 })]);
  });

  it('start places', () => {
    const moved = cat();
    moved.hero.x = 300;
    moved.hero.y = 100;
    expect(patchOf('start the cat on the left', moved)).toEqual([rep('/hero/x', 40)]);
    expect(patchOf('start the cat on the right')).toEqual([rep('/hero/x', 712)]);
  });

  it('day and night', () => {
    const night = cat();
    night.world.sky = 'night';
    expect(patchOf('make it day', night)).toEqual([rep('/world/sky', 'sky')]);
    expect(patchOf('make it dark')).toEqual([rep('/world/sky', 'night')]);
  });

  it.each(['make the cat breathe fire', 'make the dragon breathe fire', 'add a level', 'hello', '', 'make the cat fly to the moon and back'])('"%s" matches no shape', (sentence) => {
    expect(rulePath(sentence, cat())).toBeNull();
  });

  it('summaries are short and plain', () => {
    for (const [, sentence] of TABLE) {
      const s = rulePath(sentence, cat())?.summary ?? '';
      expect(s.length).toBeGreaterThan(0);
      expect(s.length).toBeLessThanOrEqual(80);
      expect(s).not.toMatch(/[{}]/u);
    }
  });

  it('looks is true for colour, shape and size changes and false for the rest', () => {
    expect(rulePath('make the cat purple', cat())?.looks).toBe(true);
    expect(rulePath('turn the cat into a robot', cat())?.looks).toBe(true);
    expect(rulePath('make the cat bigger', cat())?.looks).toBe(true);
    expect(rulePath('make the cat jump higher', cat())?.looks).toBe(false);
    expect(rulePath('add a coin', cat())?.looks).toBe(false);
  });
});

describe('rule path: a different way (W1 to W4)', () => {
  const alt = (sentence: string) => {
    const game = cat();
    const a = rulePath(sentence, game);
    return a ? alternative(a, game) : null;
  };

  it('W1 one strength up', () => {
    expect(alt('make the cat jump higher')?.patch).toEqual([rep('/hero/jump', 780)]);
    expect(alt('make the cat jump a bit higher')?.patch).toEqual([rep('/hero/jump', 650)]);
    expect(alt('make the cat jump way higher')?.patch).toEqual([rep('/hero/jump', 780)]);
  });

  it('W2 the colour\'s partner', () => {
    expect(alt('make the sky pink')?.patch).toEqual([rep('/world/sky', 'cream')]);
    expect(alt('make the cat purple')?.patch).toEqual([rep('/hero/color', 'violet')]);
  });

  it('W3 the next free place', () => {
    const b = alt('add a coin');
    expect(b?.patch.length).toBe(1);
    expect(b?.patch[0]?.value).toMatchObject({ id: 'c4', x: 480, y: 374 });
  });

  it('W4 no second way for a shape change, a name or a removal', () => {
    expect(alt('turn the cat into a robot')).toBeNull();
    expect(alt('call the cat Zorblax')).toBeNull();
    expect(alt('get rid of the blob')).toBeNull();
  });

  it('a new enemy goes up and down the second way', () => {
    expect((alt('add a baddie')?.patch[0]?.value as { move: { dx: number; dy: number } }).move).toMatchObject({ dx: 0, dy: -1 });
  });

  it('a moved thing goes the other way', () => {
    expect((alt('make the cloud move')?.patch[0]?.value as { dy: number }).dy).toBe(-1);
  });

  it('darker is twice the step', () => {
    expect(alt('make the cat darker')?.patch).toEqual([rep('/hero/color', '#943e04')]);
  });

  it('there is no second way past the top of the range', () => {
    expect(alt('make the cat jump as high as it can')).toBeNull();
  });
});

describe('rule path: stays inside the settings ranges', () => {
  it('the 12 sample sentences each give a patch, applied in order, and every game is valid', () => {
    let game = cat();
    for (const sentence of SAMPLE_SENTENCES) {
      const r = rulePath(sentence, game);
      expect(r?.patch.length, sentence).toBeGreaterThan(0);
      game = applyPatch(game, r?.patch ?? []);
      expect(checkGame(game), sentence).toMatchObject({ ok: true });
    }
    expect(game.name).toBe('Cat Dash');
    expect(game.hero.color).toBe('green');
  });

  it('no sentence said over and over ever leaves the ranges', () => {
    const sentences = [
      'make the cat way bigger', 'make the cat way smaller', 'make the cat way faster', 'make the cat way slower',
      'make the cat jump way higher', 'make the cat jump way lower', 'make it floaty', 'make gravity way stronger',
      'make the blob way bigger', 'make the blob way faster', 'make the tree way taller', 'make the platforms way wider',
      'move the cloud way up', 'move the cloud way right', 'move the blob way down', 'give the cat way more lives',
      'take away a life', 'make it way harder', 'make it way easier', 'add three coins', 'add a dragon', 'add a platform',
      'make coins worth a lot more', 'make the cloud move', 'make the blob go up and down', 'add a cloud', 'add spikes',
    ];
    for (const template of [cat, space, maze]) {
      let game = template();
      for (let round = 0; round < 6; round += 1) {
        for (const sentence of sentences) {
          const r = rulePath(sentence, game);
          if (!r || r.patch.length === 0) continue;
          game = applyPatch(game, r.patch);
          const checked = checkGame(game);
          expect(checked.ok, `${sentence}: ${checked.ok ? '' : checked.errors.join('; ')}`).toBe(true);
        }
      }
    }
  });
});
