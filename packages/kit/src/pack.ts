// packPlayable: one self-contained HTML file made from dist/index.html and dist/game.js.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PackError } from './source.js';

export const MAX_PLAYABLE_BYTES = 2_097_152;
const SCRIPT_TAG = '<script src="game.js"></script>';

export async function packPlayable(dir: string): Promise<Uint8Array> {
  let html: string;
  let code: string;
  try {
    html = readFileSync(join(dir, 'dist', 'index.html'), 'utf8');
    code = readFileSync(join(dir, 'dist', 'game.js'), 'utf8');
  } catch {
    throw new PackError('not-built');
  }
  const at = html.lastIndexOf(SCRIPT_TAG);
  if (at < 0) throw new PackError('not-built', 'dist/index.html has no game script');
  const inline = `<script>${code.replace(/<\/script/gi, '<\\/script')}</script>`;
  const packed = html.slice(0, at) + inline + html.slice(at + SCRIPT_TAG.length);
  const bytes = new TextEncoder().encode(packed);
  if (bytes.length >= MAX_PLAYABLE_BYTES) throw new PackError('too-big', `too-big: ${bytes.length} bytes`);
  return bytes;
}
