// The three kit templates, as printed in hackathon/specs/kit.md section 4.8.
import type { DotRow, Game, MoveRow, ParkedRow } from '../src/types.js';

const CAT: Game = {
  version: 1, name: 'Cat Game',
  world: { width: 800, height: 450, sky: 'sky', ground: 'sand', gravity: 1400 },
  hero: { name: 'Cat', shape: 'cat', color: 'orange', size: 48, speed: 220, jump: 520, lives: 3, x: 40, y: 362 },
  things: [
    { id: 'p1', kind: 'platform', shape: 'box', color: 'brown', x: 200, y: 330, w: 120, h: 20 },
    { id: 'p2', kind: 'platform', shape: 'box', color: 'brown', x: 400, y: 270, w: 120, h: 20 },
    { id: 'c1', kind: 'coin', shape: 'coin', color: 'gold', x: 250, y: 294, w: 24, h: 24, points: 1 },
    { id: 'c2', kind: 'coin', shape: 'coin', color: 'gold', x: 448, y: 234, w: 24, h: 24, points: 1 },
    { id: 'c3', kind: 'coin', shape: 'coin', color: 'gold', x: 600, y: 374, w: 24, h: 24, points: 1 },
    { id: 'b1', kind: 'enemy', name: 'Blob', shape: 'blob', color: 'green', x: 520, y: 378, w: 32, h: 32, move: { dx: 1, dy: 0, range: 120, speed: 60 } },
    { id: 'f1', kind: 'flag', shape: 'flag', color: 'red', x: 744, y: 346, w: 32, h: 64 },
    { id: 'd1', kind: 'decor', shape: 'tree', color: 'green', x: 90, y: 330, w: 48, h: 80 },
    { id: 'd2', kind: 'decor', shape: 'cloud', color: 'white', x: 560, y: 60, w: 96, h: 40 },
  ],
  rules: { win: 'reach-flag', touchEnemy: 'lose-life' },
  text: { title: 'Cat Game', win: 'You win!', lose: 'Try again!' },
};

const SPACE: Game = {
  version: 1, name: 'Space Game',
  world: { width: 800, height: 450, sky: 'night', ground: 'grey', gravity: 500 },
  hero: { name: 'Robo', shape: 'robot', color: 'silver', size: 48, speed: 240, jump: 420, lives: 3, x: 40, y: 362 },
  things: [
    { id: 'p1', kind: 'platform', shape: 'box', color: 'grey', x: 180, y: 300, w: 120, h: 20 },
    { id: 'p2', kind: 'platform', shape: 'box', color: 'grey', x: 460, y: 220, w: 120, h: 20 },
    { id: 'c1', kind: 'coin', shape: 'star', color: 'yellow', x: 228, y: 264, w: 24, h: 24, points: 1 },
    { id: 'c2', kind: 'coin', shape: 'star', color: 'yellow', x: 508, y: 184, w: 24, h: 24, points: 1 },
    { id: 'b1', kind: 'enemy', name: 'Alien', shape: 'blob', color: 'green', x: 340, y: 378, w: 32, h: 32, move: { dx: 1, dy: 0, range: 200, speed: 90 } },
    { id: 'b2', kind: 'enemy', name: 'Alien Two', shape: 'blob', color: 'lime', x: 660, y: 150, w: 32, h: 32, move: { dx: 0, dy: 1, range: 200, speed: 80 } },
    { id: 'd1', kind: 'decor', shape: 'star', color: 'white', x: 100, y: 50, w: 16, h: 16 },
    { id: 'd2', kind: 'decor', shape: 'star', color: 'white', x: 400, y: 90, w: 16, h: 16 },
    { id: 'd3', kind: 'decor', shape: 'ball', color: 'purple', x: 690, y: 40, w: 56, h: 56 },
  ],
  rules: { win: 'survive', seconds: 30, touchEnemy: 'lose-life' },
  text: { title: 'Space Game', win: 'You made it!', lose: 'Try again!' },
};

const MAZE: Game = {
  version: 1, name: 'Maze Game',
  world: { width: 800, height: 450, sky: 'cream', ground: 'brown', gravity: 1400 },
  hero: { name: 'Dot', shape: 'ball', color: 'blue', size: 32, speed: 200, jump: 560, lives: 3, x: 20, y: 378 },
  things: [
    { id: 'p1', kind: 'platform', shape: 'box', color: 'brown', x: 0, y: 300, w: 560, h: 16 },
    { id: 'p2', kind: 'platform', shape: 'box', color: 'brown', x: 240, y: 190, w: 560, h: 16 },
    { id: 'p3', kind: 'platform', shape: 'box', color: 'sand', x: 620, y: 330, w: 80, h: 16 },
    { id: 'p4', kind: 'platform', shape: 'box', color: 'sand', x: 100, y: 240, w: 80, h: 16 },
    { id: 'c1', kind: 'coin', shape: 'coin', color: 'gold', x: 740, y: 374, w: 24, h: 24, points: 1 },
    { id: 'c2', kind: 'coin', shape: 'coin', color: 'gold', x: 60, y: 264, w: 24, h: 24, points: 1 },
    { id: 'c3', kind: 'coin', shape: 'coin', color: 'gold', x: 740, y: 154, w: 24, h: 24, points: 1 },
    { id: 'd1', kind: 'decor', shape: 'tree', color: 'green', x: 420, y: 330, w: 48, h: 80 },
  ],
  rules: { win: 'collect-all', touchEnemy: 'nothing' },
  text: { title: 'Maze Game', win: 'You got them all!', lose: 'Try again!' },
};

export const cat = (): Game => structuredClone(CAT);
export const space = (): Game => structuredClone(SPACE);
export const maze = (): Game => structuredClone(MAZE);

/** The 12 sample sentences of hackathon/specs/guest.md section 2.1. */
export const SAMPLE_SENTENCES = [
  'make the sky pink', 'make the cat jump higher', 'add three coins', 'make the ground green',
  'make the cat purple', 'make the cat faster', 'add a dog that walks', 'make the cat bigger',
  'make the sky dark blue', 'add a flag at the end', 'make the cat green', 'call the game Cat Dash',
];

let nextId = 1;
export function resetIds(): void { nextId = 1; }

/** Minutes after 2026-12-29T10:00:00Z, as an ISO time. */
export function at(minutes: number): string {
  return new Date(Date.UTC(2026, 11, 29, 10, 0, 0) + minutes * 60000).toISOString();
}

export function dot(over: Partial<DotRow> = {}): DotRow {
  const id = over.id ?? nextId++;
  return { id, gameId: 1, seq: id, kind: 'change', sentence: 'make the cat purple', path: 'rule', works: true, parentDot: id > 1 ? id - 1 : null, createdAt: at(id), scope: 'machine', ...over };
}

export function move(over: Partial<MoveRow> & { id: number }): MoveRow {
  return { gameId: 1, at: at(over.id), fromDot: null, toDot: 1, how: 'pull', ...over };
}

export function parkedRow(over: Partial<ParkedRow> & { id: number }): ParkedRow {
  return { gameId: 1, sentence: 'add a dragon', createdAt: at(over.id), status: 'waiting', nightDot: null, ...over };
}
