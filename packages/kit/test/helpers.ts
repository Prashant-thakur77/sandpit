// Shared helpers for the kit tests: temp projects under the OS temp dir.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEMPLATES, validateGame } from '../src/index.js';
import type { Game, TemplateName } from '../src/index.js';

export const kitDir = fileURLToPath(new URL('..', import.meta.url));

const made: string[] = [];

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sandpit-kit-'));
  made.push(dir);
  return dir;
}

export function cleanTemp(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

// A fresh, editable copy of a template's settings.
export function template(name: TemplateName = 'cat'): any {
  return structuredClone(TEMPLATES[name]);
}

export function valid(json: unknown): Game {
  const result = validateGame(json);
  if (!result.ok) throw new Error(`not a valid game: ${result.errors.join('; ')}`);
  return result.game;
}

export interface ProjectOptions {
  rules?: string;
  // Link this workspace's kit into the project's node_modules (default true).
  kit?: boolean;
  files?: Record<string, string | Uint8Array>;
}

// Writes a game project into a temp folder and returns its path.
export function project(game: unknown, opts: ProjectOptions = {}): string {
  const dir = join(tempDir(), 'game');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'game.json'), typeof game === 'string' ? game : JSON.stringify(game, null, 2));
  if (opts.rules !== undefined) writeFileSync(join(dir, 'rules.js'), opts.rules);
  if (opts.kit !== false) {
    mkdirSync(join(dir, 'node_modules', '@sandpit'), { recursive: true });
    symlinkSync(kitDir, join(dir, 'node_modules', '@sandpit', 'kit'), 'dir');
  }
  for (const [path, content] of Object.entries(opts.files ?? {})) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

// A tiny local package that rules.js can reach through api.use.
export const TINY_PACKAGE: Record<string, string> = {
  'node_modules/tiny-helper/package.json': JSON.stringify({ name: 'tiny-helper', version: '1.0.0', main: 'index.js' }),
  'node_modules/tiny-helper/index.js': 'module.exports = { double: function (n) { return n * 2; } };\n',
};

export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);

// A very small WAV file: one silent sample.
export function wavBytes(): Uint8Array {
  const bytes = new Uint8Array(46);
  const view = new DataView(bytes.buffer);
  const put = (at: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) bytes[at + i] = text.charCodeAt(i);
  };
  put(0, 'RIFF');
  view.setUint32(4, 38, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  put(36, 'data');
  view.setUint32(40, 2, true);
  return bytes;
}
