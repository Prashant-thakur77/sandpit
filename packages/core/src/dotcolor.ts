// The colour of a dot on the line, so "the purple one" can be found by eye.
// Source: hackathon/specs/line.md section 2.1. Same sentence and patch, same colour, every time.
import { COLORS, COLOR_NAMES, SPOKEN_COLORS, isColor, toHex } from './game.js';
import type { JsonPatch } from './types.js';

export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const SAID = [...Object.keys(SPOKEN_COLORS), ...COLOR_NAMES].sort((a, b) => b.length - a.length);

function colourIn(value: unknown): string | null {
  if (isColor(value)) return toHex(value);
  if (typeof value === 'object' && value !== null && 'color' in value) {
    const c = (value as { color: unknown }).color;
    if (isColor(c)) return toHex(c);
  }
  return null;
}

/** A colour word in the sentence, else a colour the patch sets, else one of the 24 picked by the sentence's hash. */
export function dotColor(sentence: string, patch: JsonPatch | null = null): string {
  const s = ` ${sentence.toLowerCase().replace(/[^a-z0-9 ]/gu, ' ').replace(/ +/gu, ' ')} `;
  // "the sky" and "a rose" name a thing, not a colour, so a colour word used that way comes last.
  let first: { at: number; name: string; noun: boolean } | null = null;
  for (const name of SAID) {
    for (let at = s.indexOf(` ${name} `); at >= 0; at = s.indexOf(` ${name} `, at + 1)) {
      if (first !== null && at >= first.at && at < first.at + first.name.length + 1) continue;
      const noun = /(^| )(the|a|an|my)$/u.test(s.slice(0, at));
      if (first === null || (first.noun && !noun) || (first.noun === noun && at < first.at)) first = { at, name, noun };
    }
  }
  if (first) {
    const stored = SPOKEN_COLORS[first.name] ?? first.name;
    const hex = COLORS[stored];
    if (hex !== undefined) return hex;
  }
  for (const op of patch ?? []) {
    if (op.op === 'remove') continue;
    if (/(^\/world\/(sky|ground)$)|(\/color$)|(^\/things\/-$)/u.test(op.path)) {
      const hex = colourIn(op.value);
      if (hex !== null) return hex;
    }
  }
  const name = COLOR_NAMES[fnv1a(sentence) % COLOR_NAMES.length] ?? 'grey';
  return COLORS[name] ?? '#888888';
}
