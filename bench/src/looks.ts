// What one version looks like on screen, said plainly, made from that dot's game.json and nothing else.
// The go-back phrases of the memory run are written by someone who sees these descriptions only
// (RULES.md section 10), so nothing here may come from a sentence, a summary or a caption.
// Only what the game draws is described: the hero's shape, colour and size, the sky and the ground,
// how many things of which kind, the words the game puts on screen, and how the game is won.
// Speed, jump height, gravity, points and the names of the hero and of things are not drawn, so they are left out.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Game } from '@sandpit/core';
import { COLORS, toHex } from '../../packages/kit/src/colors.js';

/** The words for a stored colour name, where the name alone would read oddly. */
const COLOR_WORDS: Readonly<Record<string, string>> = {
  sky: 'light blue', night: 'very dark blue', navy: 'dark blue', rose: 'rose pink', lime: 'lime green', mint: 'mint green',
};

function rgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** A colour as a reader would say it. A hex value is said as the nearest named colour. */
export function colorWord(color: string): string {
  const stored = color.trim().toLowerCase();
  let name = stored;
  if (!Object.prototype.hasOwnProperty.call(COLORS, stored)) {
    const [r, g, b] = rgb(toHex(stored));
    let best = Infinity;
    for (const [candidate, hex] of Object.entries(COLORS)) {
      const [cr, cg, cb] = rgb(hex);
      const far = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
      if (far < best) { best = far; name = candidate; }
    }
  }
  return COLOR_WORDS[name] ?? name;
}

/** The hero's size in words. The game allows 16 to 160; a new game starts at 48. */
export function sizeWord(size: number): string {
  if (size < 32) return 'tiny';
  if (size < 44) return 'small';
  if (size <= 52) return 'medium-sized';
  if (size <= 80) return 'big';
  return 'huge';
}

function plural(word: string, n: number): string {
  if (n === 1) return word;
  return /(s|x|ch|sh)$/u.test(word) ? `${word}es` : `${word}s`;
}

function count(n: number): string {
  return String(n);
}

function shapeWord(shape: string): string {
  return shape === 'drawing' ? 'drawing' : shape;
}

/** One group of things that look the same: how many, the colour, what they are, and whether they move. */
function thingWords(kind: string, shape: string, color: string, moves: boolean, n: number): string {
  const paint = shape === 'drawing' ? '' : `${colorWord(color)} `;
  let what: string;
  if (kind === 'platform') what = shape === 'box' ? plural('platform', n) : `${shapeWord(shape)}-shaped ${plural('platform', n)}`;
  else if (kind === 'coin' || kind === 'flag' || kind === 'spike') what = shape === kind ? plural(kind, n) : `${shapeWord(shape)}-shaped ${plural(kind, n)}`;
  else if (kind === 'enemy') what = `${plural(shapeWord(shape), n)} to stay away from`;
  else what = plural(shapeWord(shape), n);
  return `${count(n)} ${paint}${what}${moves ? (n === 1 ? ' that moves' : ' that move') : ''}`;
}

function list(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1] as string}`;
}

/**
 * A plain description of what this version of the game shows. The one input is the game's settings.
 * Two versions that draw the same picture get the same words.
 */
export function describeState(game: Game): string {
  const out: string[] = [];
  const title = game.text.title;
  out.push(title === game.name ? `The game is called "${game.name}".` : `The game is called "${game.name}". Its opening screen says "${title}".`);
  out.push(`The sky is ${colorWord(game.world.sky)}. The ground is ${colorWord(game.world.ground)}.`);
  // The size is said in words and as a number, so two sizes that get the same word can still be told apart.
  const tall = `It is ${Math.round(game.hero.size)} tall on a screen that is ${game.world.height} tall.`;
  out.push(game.hero.shape === 'drawing'
    ? `The hero is a ${sizeWord(game.hero.size)} drawing. ${tall}`
    : `The hero is a ${sizeWord(game.hero.size)} ${colorWord(game.hero.color)} ${shapeWord(game.hero.shape)}. ${tall}`);

  // Things that look alike are counted together, in the order they first appear.
  const groups = new Map<string, { kind: string; shape: string; color: string; moves: boolean; n: number }>();
  for (const thing of game.things) {
    const moves = thing.move !== undefined;
    const key = [thing.kind, thing.shape, thing.shape === 'drawing' ? '' : colorWord(thing.color), moves ? 'm' : 's'].join('|');
    const have = groups.get(key);
    if (have) have.n += 1;
    else groups.set(key, { kind: thing.kind, shape: thing.shape, color: thing.color, moves, n: 1 });
  }
  const parts = [...groups.values()].map((g) => thingWords(g.kind, g.shape, g.color, g.moves, g.n));
  out.push(parts.length === 0 ? 'Nothing else is on the screen.' : `Also on the screen: ${list(parts)}.`);

  const top = [`"Lives ${game.hero.lives}"`, '"Score 0"'];
  if (game.rules.win === 'survive') top.push(`"Time ${Math.ceil(game.rules.seconds ?? 30)}"`);
  out.push(`At the start the top of the screen shows ${list(top)}.`);
  if (game.rules.win === 'reach-flag') out.push('The game is won by getting to the flag.');
  else if (game.rules.win === 'collect-all') out.push('The game is won by picking up every coin.');
  else out.push(`The game is won by lasting ${Math.ceil(game.rules.seconds ?? 30)} seconds.`);
  out.push(`A win shows "${game.text.win}". A loss shows "${game.text.lose}".`);
  return out.join(' ');
}

export interface Look { dot: number; looks: string }
export interface KeptDot { id: number; holderSprite: string; checkpointId: string }

/** Where the laptop stand-in keeps the game.json of a dot's checkpoint. */
export function checkpointGame(dataDir: string, dot: KeptDot): string {
  return join(dataDir, 'sprites', dot.holderSprite, 'checkpoints', dot.checkpointId, 'home', 'game', 'game.json');
}

/** Describes each dot from the game.json its own checkpoint holds. A dot with no such file is an error, not a guess. */
export function looksOf(dataDir: string, dots: readonly KeptDot[]): Look[] {
  return dots.map((dot) => {
    const file = checkpointGame(dataDir, dot);
    if (!existsSync(file)) throw new Error(`dot ${dot.id}: no game.json at ${file}`);
    return { dot: dot.id, looks: describeState(JSON.parse(readFileSync(file, 'utf8')) as Game) };
  });
}

export function exportLooks(looks: readonly Look[], path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(looks, null, 2)}\n`);
}

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/gu) ?? [];
}

/** The first run of `n` words of the sentence that the description also holds, or null. Case and punctuation do not count. */
export function sharedRun(looks: string, sentence: string, n = 3): string | null {
  const have = ` ${words(looks).join(' ')} `;
  const said = words(sentence);
  for (let i = 0; i + n <= said.length; i += 1) {
    const run = said.slice(i, i + n).join(' ');
    if (have.includes(` ${run} `)) return run;
  }
  return null;
}

/** Dots whose description is word for word the same as an earlier dot's: the picture did not change between them. */
export function sameLooks(looks: readonly Look[]): { dot: number; sameAs: number }[] {
  const first = new Map<string, number>();
  const out: { dot: number; sameAs: number }[] = [];
  for (const l of looks) {
    const earlier = first.get(l.looks);
    if (earlier === undefined) first.set(l.looks, l.dot);
    else out.push({ dot: l.dot, sameAs: earlier });
  }
  return out;
}
