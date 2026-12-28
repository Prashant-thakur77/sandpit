// sandpit build: check the project, bundle dist/game.js and write dist/index.html.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { build } from 'esbuild';
import { toHex } from './colors.js';
import { validateGame } from './gameschema.js';
import { checkRules } from './rulescheck.js';
import { RulesLoadError, messageOf, transformRules } from './sandbox.js';
import { SOURCE_OPEN, encodeSource } from './source.js';
import type { SourceBlock } from './source.js';
import type { Game } from './types.js';

export const EXIT = {
  ok: 0,
  error: 1,
  usage: 2,
  noKit: 3,
  badGame: 4,
  badRules: 5,
  bundle: 6,
  notEmpty: 7,
  settings: 8,
  asset: 9,
  broken: 10,
} as const;

export class BuildError extends Error {
  readonly exitCode: number;
  constructor(exitCode: number, message: string) {
    super(message);
    this.name = 'BuildError';
    this.exitCode = exitCode;
  }
}

export const MAX_ASSET_BYTES = 256 * 1024;

// Names that rules.js must not reach in the browser. Each is a parameter that hides the real one.
export const SHADOWED = [
  'require', 'process', 'globalThis', 'window', 'self', 'document', 'fetch', 'XMLHttpRequest',
  'WebSocket', 'Function', 'setTimeout', 'setInterval', 'localStorage', 'Date',
] as const;

function kib(bytes: number): number {
  return Math.ceil(bytes / 1024);
}

function readAsset(dir: string, path: string, what: 'drawing' | 'sound'): Buffer {
  const file = join(dir, path);
  let size: number;
  try {
    const info = statSync(file);
    if (!info.isFile()) throw new Error('not a file');
    size = info.size;
  } catch {
    throw new BuildError(EXIT.asset, `${what} missing: ${path}`);
  }
  if (size > MAX_ASSET_BYTES) {
    throw new BuildError(EXIT.asset, `${what} too big: ${path} (${kib(size)} KiB, limit 256 KiB)`);
  }
  const bytes = readFileSync(file);
  if (what === 'drawing') {
    const png = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    if (!png) throw new BuildError(EXIT.asset, `drawing is not a PNG: ${path}`);
  } else {
    const wav = bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE';
    if (!wav) throw new BuildError(EXIT.asset, `sound is not a WAV: ${path}`);
  }
  return bytes;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function drawingPaths(game: Game): string[] {
  const paths = new Set<string>();
  if (game.hero.drawing) paths.add(game.hero.drawing);
  for (const thing of game.things) if (thing.drawing) paths.add(thing.drawing);
  return [...paths];
}

// The generated entry file. rules.js sits inside a function whose parameters hide the banned names.
function entrySource(game: Game, rulesCode: string | null, seed: number): string {
  const lines: string[] = [];
  lines.push('import { start, rulesMath } from "@sandpit/kit/runtime";');
  lines.push(`const game = ${JSON.stringify(game)};`);
  lines.push('const packages = {');
  for (const name of game.packages ?? []) lines.push(`  ${JSON.stringify(name)}: require(${JSON.stringify(name)}),`);
  lines.push('};');
  if (rulesCode === null) {
    lines.push('const rules = null;');
  } else {
    const params = ['module', 'exports', ...SHADOWED, 'Math'].join(', ');
    const args = ['box', 'box.exports', ...SHADOWED.map(() => 'void 0'), 'rulesMath'].join(', ');
    lines.push('const rules = (function () {');
    lines.push('  const box = { exports: {} };');
    lines.push(`  (function (${params}) {`);
    lines.push(rulesCode);
    lines.push(`  }).call(void 0, ${args});`);
    lines.push('  return box.exports;');
    lines.push('})();');
  }
  lines.push(`start({ game, rules, seed: ${seed}, packages });`);
  return lines.join('\n');
}

export function pageHtml(game: Game, source: SourceBlock): string {
  const sky = toHex(game.world.sky);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">',
    `<title>${escapeHtml(game.text.title)}</title>`,
    `<style>html,body{margin:0;height:100%;overflow:hidden;background:${sky}}canvas{display:block;width:100vw;height:100vh;touch-action:none;outline:none}</style>`,
    '</head>',
    '<body>',
    '<canvas id="game" tabindex="0"></canvas>',
    `${SOURCE_OPEN}${encodeSource(source)}</script>`,
    '<script src="game.js"></script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export interface BuildResult {
  dir: string;
  ms: number;
  bytes: number;
}

// Builds dir/dist. Throws BuildError with the exit code of the step that failed.
export async function buildGame(dir: string, opts: { seed?: number } = {}): Promise<BuildResult> {
  const started = performance.now();
  const seed = opts.seed ?? 1;

  // The project's own kit.
  if (!existsSync(join(dir, 'node_modules', '@sandpit', 'kit', 'package.json'))) {
    throw new BuildError(EXIT.noKit, `kit not installed: run npm install in ${dir}`);
  }

  // game.json.
  const gameFile = join(dir, 'game.json');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(gameFile, 'utf8'));
  } catch (err) {
    const why = existsSync(gameFile) ? 'it is not valid JSON' : `${gameFile} is missing`;
    void err;
    throw new BuildError(EXIT.badGame, `game.json is not right:\n${why}`);
  }
  const checked = validateGame(raw);
  if (!checked.ok) throw new BuildError(EXIT.badGame, `game.json is not right:\n${checked.errors.join('\n')}`);
  const game = checked.game;

  // rules.js.
  const rulesFile = join(dir, 'rules.js');
  let rules: string | null = null;
  let rulesCode: string | null = null;
  if (existsSync(rulesFile)) {
    rules = readFileSync(rulesFile, 'utf8');
    const problems = checkRules(rules);
    if (problems.length > 0) throw new BuildError(EXIT.badRules, `rules.js is not allowed: ${problems.join(', ')}`);
    try {
      rulesCode = await transformRules(rules);
    } catch (err) {
      throw new BuildError(EXIT.badRules, err instanceof RulesLoadError ? err.message : messageOf(err));
    }
  }

  // Drawings and sounds.
  const source: SourceBlock = { game: raw, rules, drawings: {}, sounds: {} };
  for (const path of drawingPaths(game)) {
    source.drawings[basename(path)] = readAsset(dir, path, 'drawing').toString('base64');
  }
  for (const path of new Set(Object.values(game.sounds ?? {}))) {
    source.sounds[basename(path)] = readAsset(dir, path, 'sound').toString('base64');
  }

  // The bundle. The runtime comes from the project's own node_modules.
  let code: string;
  try {
    const out = await build({
      stdin: { contents: entrySource(game, rulesCode, seed), resolveDir: dir, loader: 'js', sourcefile: 'sandpit-entry.js' },
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2020',
      minify: true,
      write: false,
      logLevel: 'silent',
      legalComments: 'none',
    });
    const file = out.outputFiles[0];
    if (!file) throw new Error('nothing was bundled');
    code = file.text;
  } catch (err) {
    const errors = (err as { errors?: { text?: string }[] }).errors;
    const why = errors?.[0]?.text ?? messageOf(err);
    throw new BuildError(EXIT.bundle, `bundle failed: ${why}`);
  }

  const dist = join(dir, 'dist');
  mkdirSync(dist, { recursive: true });
  const html = pageHtml(game, source);
  writeFileSync(join(dist, 'game.js'), code);
  writeFileSync(join(dist, 'index.html'), html);
  return { dir, ms: Math.round(performance.now() - started), bytes: Buffer.byteLength(code) + Buffer.byteLength(html) };
}
