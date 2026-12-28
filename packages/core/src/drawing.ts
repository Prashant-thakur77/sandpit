// Drawings from the family folder: what counts as a picture, its stored name, and the patch that uses it.
// Source: hackathon/specs/family-folder.md sections 2.3 and 4. No image library: headers are read by hand.
import type { Game, JsonPatch } from './types.js';

export const DRAWING_MAX_BYTES = 2097152;
export const DRAWING_MAX_SIDE = 1024;

export type DrawingCheck =
  | { ok: true; kind: 'png' | 'jpeg'; width: number; height: number }
  | { ok: false; why: 'not-image' | 'too-big' | 'too-wide' | 'unreadable' };

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function u32(b: Uint8Array, at: number): number {
  return (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>> 0;
}
function u16(b: Uint8Array, at: number): number {
  return ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
}

function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  let at = 2;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1] ?? 0;
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { at += 2; continue; }
    const length = u16(b, at + 2);
    if (length < 2) return null;
    const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) return { height: u16(b, at + 5), width: u16(b, at + 7) };
    if (marker === 0xda) return null;
    at += 2 + length;
  }
  return null;
}

/** PNG or JPEG by header, at most 2 MiB, each side at most 1024 px. The bytes are never changed. */
export function checkDrawing(bytes: Uint8Array): DrawingCheck {
  const png = PNG.every((v, i) => bytes[i] === v);
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!png && !jpeg) return { ok: false, why: 'not-image' };
  if (bytes.length > DRAWING_MAX_BYTES) return { ok: false, why: 'too-big' };
  let size: { width: number; height: number } | null = null;
  if (png) {
    const ihdr = bytes.length >= 24 && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52;
    size = ihdr ? { width: u32(bytes, 16), height: u32(bytes, 20) } : null;
  } else {
    size = jpegSize(bytes);
  }
  if (!size || size.width < 1 || size.height < 1) return { ok: false, why: 'unreadable' };
  if (size.width > DRAWING_MAX_SIDE || size.height > DRAWING_MAX_SIDE) return { ok: false, why: 'too-wide' };
  return { ok: true, kind: png ? 'png' : 'jpeg', width: size.width, height: size.height };
}

/** `drawings/<name>-<dotId>.png`: the folder name in plain letters, at most 40, then the dot id. */
export function drawingPath(fileName: string, dotId: number): string {
  const base = fileName.toLowerCase().replace(/\.[a-z0-9]+$/u, '').replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 40).replace(/-+$/u, '');
  return `drawings/${base === '' ? 'drawing' : base}-${dotId}.png`;
}

/** The newest drawing in the folder, by its time and then its name. Null when the folder is empty. */
export function newestDrawing<T extends { at: string; name: string }>(drawings: readonly T[]): T | null {
  return [...drawings].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.name < b.name ? -1 : 1))[0] ?? null;
}

/** The patch that puts a drawing on the hero, or on the thing with this id. Null when the game has no such thing. */
export function drawingPatch(game: Game, target: string | undefined, path: string): JsonPatch | null {
  if (target === undefined || target === 'hero') {
    return [
      { op: 'replace', path: '/hero/shape', value: 'drawing' },
      { op: game.hero.drawing === undefined ? 'add' : 'replace', path: '/hero/drawing', value: path },
    ];
  }
  const i = game.things.findIndex((t) => t.id === target);
  const thing = game.things[i];
  if (!thing) return null;
  return [
    { op: 'replace', path: `/things/${i}/shape`, value: 'drawing' },
    { op: thing.drawing === undefined ? 'add' : 'replace', path: `/things/${i}/drawing`, value: path },
  ];
}
