// What a version looks like, said from its game.json alone, and the file of those descriptions
// that the writer of the go-back phrases sees.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Game } from '@sandpit/core';
import { REPO_ROOT } from '../src/evidence.js';
import { checkpointGame, colorWord, describeState, looksOf, sameLooks, sharedRun, sizeWord } from '../src/looks.js';
import type { Look } from '../src/looks.js';

const SETS = join(REPO_ROOT, 'bench', 'sets');
const made: string[] = [];
afterAll(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

function game(change: (g: Game) => void = () => {}): Game {
  const g: Game = {
    version: 1, name: 'Cat Game',
    world: { width: 800, height: 450, sky: 'sky', ground: 'sand', gravity: 700 },
    hero: { name: 'Cat', shape: 'cat', color: 'orange', size: 48, speed: 220, jump: 520, lives: 3, x: 40, y: 362 },
    things: [
      { id: 'p1', kind: 'platform', shape: 'box', color: 'brown', x: 200, y: 330, w: 120, h: 20 },
      { id: 'p2', kind: 'platform', shape: 'box', color: 'brown', x: 400, y: 270, w: 120, h: 20 },
      { id: 'c1', kind: 'coin', shape: 'coin', color: 'gold', x: 240, y: 290, w: 24, h: 24, points: 1 },
      { id: 'b1', kind: 'enemy', name: 'Blob', shape: 'blob', color: 'green', x: 520, y: 378, w: 32, h: 32, move: { dx: 1, dy: 0, range: 120, speed: 60 } },
      { id: 'f1', kind: 'flag', shape: 'flag', color: 'red', x: 744, y: 346, w: 32, h: 64 },
    ],
    rules: { win: 'reach-flag', touchEnemy: 'lose-life' },
    text: { title: 'Cat Game', win: 'You win!', lose: 'Try again!' },
  };
  change(g);
  return g;
}

describe('describeState', () => {
  it('says the hero, the sky and the ground, the things by kind and count, the words on screen and how to win', () => {
    expect(describeState(game())).toBe([
      'The game is called "Cat Game".',
      'The sky is light blue. The ground is sand.',
      'The hero is a medium-sized orange cat. It is 48 tall on a screen that is 450 tall.',
      'Also on the screen: 2 brown platforms, 1 gold coin, 1 green blob to stay away from that moves and 1 red flag.',
      'At the start the top of the screen shows "Lives 3" and "Score 0".',
      'The game is won by getting to the flag.',
      'A win shows "You win!". A loss shows "Try again!".',
    ].join(' '));
  });

  it('follows what is drawn: colour, shape, size, counts, the title, the lives and the win rule', () => {
    const changed = describeState(game((g) => {
      g.name = 'Robot Run'; g.world.sky = 'night'; g.world.ground = '#2f9e45'; g.hero.shape = 'robot'; g.hero.color = 'navy'; g.hero.size = 90; g.hero.lives = 5;
      g.things = g.things.filter((t) => t.kind !== 'coin');
      g.rules = { win: 'survive', seconds: 20, touchEnemy: 'lose-life' };
    }));
    expect(changed).toContain('The game is called "Robot Run". Its opening screen says "Cat Game".');
    expect(changed).toContain('The sky is very dark blue. The ground is green.');
    expect(changed).toContain('The hero is a huge dark blue robot. It is 90 tall');
    expect(changed).not.toContain('coin');
    expect(changed).toContain('shows "Lives 5", "Score 0" and "Time 20".');
    expect(changed).toContain('The game is won by lasting 20 seconds.');
    expect(describeState(game((g) => { g.things = []; g.rules.win = 'collect-all'; }))).toContain('Nothing else is on the screen. ');
    expect(describeState(game((g) => { g.rules.win = 'collect-all'; }))).toContain('The game is won by picking up every coin.');
    expect(describeState(game((g) => { g.hero.shape = 'drawing'; g.hero.drawing = 'drawings/me.png'; }))).toContain('The hero is a medium-sized drawing.');
  });

  it('leaves out what the game does not draw: speed, jump, gravity, points and the names of the hero and of things', () => {
    const base = describeState(game());
    const unseen = describeState(game((g) => {
      g.hero.speed = 400; g.hero.jump = 700; g.world.gravity = 1400; g.hero.name = 'Zorblax';
      for (const t of g.things) { if (t.kind === 'coin') t.points = 5; if (t.kind === 'enemy') t.name = 'Biscuit'; }
    }));
    expect(unseen).toBe(base);
    expect(base).not.toMatch(/Zorblax|Biscuit|Blob\b|\bCat\b(?! Game)/u);
  });

  it('has one input, the game: there is nowhere to pass a sentence, a summary or a caption', () => {
    expect(describeState.length).toBe(1);
  });

  it('words for colours and sizes', () => {
    expect([colorWord('sky'), colorWord('NAVY'), colorWord('purple'), colorWord('#ff7eb7'), colorWord('#000000')]).toEqual(['light blue', 'dark blue', 'purple', 'pink', 'black']);
    expect([16, 40, 48, 54, 120].map(sizeWord)).toEqual(['tiny', 'small', 'medium-sized', 'big', 'huge']);
  });
});

describe('reading the looks of kept dots', () => {
  it('reads each dot from the game.json of its own checkpoint, and stops when one is missing', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'sandpit-looks-'));
    made.push(dataDir);
    const dots = [{ id: 2, holderSprite: 'pit-sample', checkpointId: 'd2' }, { id: 3, holderSprite: 'pit-sample', checkpointId: 'd3' }];
    const put = (i: number, g: Game): void => {
      const file = checkpointGame(dataDir, dots[i]!);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(g));
    };
    put(0, game((g) => { g.world.sky = 'pink'; }));
    expect(() => looksOf(dataDir, dots)).toThrow('dot 3: no game.json');
    put(1, game((g) => { g.world.sky = 'pink'; g.hero.jump = 650; }));
    const looks = looksOf(dataDir, dots);
    expect(looks.map((l) => l.dot)).toEqual([2, 3]);
    expect(looks[0]?.looks).toContain('The sky is pink.');
    // A higher jump is not drawn, so the two dots read the same, and that is reported.
    expect(sameLooks(looks)).toEqual([{ dot: 3, sameAs: 2 }]);
  });

  it('finds a run of three words that a description shares with a sentence', () => {
    expect(sharedRun('The sky is pink. The ground is sand.', 'make the sky pink')).toBeNull();
    expect(sharedRun('Make the sky pink again.', 'make the sky pink')).toBe('make the sky');
    expect(sharedRun('It said: THE SKY, PINK!', 'Make the sky pink')).toBe('the sky pink');
    expect(sharedRun('pink sky', 'sky pink')).toBeNull();
  });
});

describe('bench/sets/memory-line-looks.json', () => {
  const file = join(SETS, 'memory-line-looks.json');
  const looks = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Look[]) : [];
  const truth = JSON.parse(readFileSync(join(SETS, 'memory-line-truth.json'), 'utf8')) as { dot: number; sentence: string }[];

  it('describes the 40 dots of the kept memory line, and nothing but dot and looks', () => {
    expect(looks).toHaveLength(40);
    expect(looks.map((l) => l.dot)).toEqual(truth.map((t) => t.dot));
    for (const l of looks) {
      expect(Object.keys(l).sort()).toEqual(['dot', 'looks']);
      expect(l.looks.startsWith('The game is called "')).toBe(true);
    }
  });

  it('no description holds a run of three words from its own dot\'s sentence', () => {
    const sentence = new Map(truth.map((t) => [t.dot, t.sentence]));
    const shared = looks.map((l) => ({ dot: l.dot, run: sharedRun(l.looks, sentence.get(l.dot) ?? '') })).filter((s) => s.run !== null);
    expect(shared).toEqual([]);
    // The check has teeth: a description that quotes its sentence is caught.
    expect(sharedRun(`${looks[0]?.looks ?? ''} ${truth[0]?.sentence ?? ''}`, truth[0]?.sentence ?? 'x y z')).not.toBeNull();
  });
});
