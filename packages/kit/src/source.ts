// The source block inside a built page: enough to bring a project's files back.

import { validateGame } from './gameschema.js';
import type { Game } from './types.js';

export type PackErrorCode = 'not-built' | 'too-big' | 'no-source' | 'bad-source';

export class PackError extends Error {
  readonly code: PackErrorCode;
  constructor(code: PackErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'PackError';
    this.code = code;
  }
}

export interface SourceBlock {
  game: unknown;
  rules: string | null;
  drawings: Record<string, string>;
  sounds: Record<string, string>;
}

export const SOURCE_OPEN = '<script type="application/json" id="sandpit-source">';

// JSON that is safe inside a script tag: every "<" is written as \u003c.
export function encodeSource(block: SourceBlock): string {
  return JSON.stringify(block).replace(/</g, '\\u003c');
}

function fromBase64(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function files(value: unknown): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  if (value === null || typeof value !== 'object') return out;
  for (const [name, data] of Object.entries(value as Record<string, unknown>)) {
    if (typeof data !== 'string') continue;
    try {
      out[name] = fromBase64(data);
    } catch {
      throw new PackError('bad-source', `file ${name} is not readable`);
    }
  }
  return out;
}

export interface Unpacked {
  game: Game;
  rules?: string;
  drawings: Record<string, Uint8Array>;
  sounds: Record<string, Uint8Array>;
}

// Reads the game, rules.js, drawings and sounds back out of a built or packed page.
export function unpackPlayable(html: Uint8Array | string): Unpacked {
  const text = typeof html === 'string' ? html : new TextDecoder().decode(html);
  const start = text.indexOf(SOURCE_OPEN);
  if (start < 0) throw new PackError('no-source');
  const from = start + SOURCE_OPEN.length;
  const end = text.indexOf('</script>', from);
  if (end < 0) throw new PackError('no-source');
  let block: unknown;
  try {
    block = JSON.parse(text.slice(from, end));
  } catch {
    throw new PackError('bad-source', 'the source block is not valid JSON');
  }
  if (block === null || typeof block !== 'object') throw new PackError('bad-source', 'the source block is empty');
  const source = block as Partial<SourceBlock>;
  const checked = validateGame(source.game);
  if (!checked.ok) throw new PackError('bad-source', checked.errors[0] ?? 'the game is not valid');
  const out: Unpacked = {
    game: checked.game,
    drawings: files(source.drawings),
    sounds: files(source.sounds),
  };
  if (typeof source.rules === 'string') out.rules = source.rules;
  return out;
}
