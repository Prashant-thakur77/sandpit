// Shared helpers for the pit tests: one real golden pit per test file, and cheap copies of it
// for the tests that wreck things.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Model } from '@sandpit/connectors';
import { createNoModel } from '@sandpit/connectors';
import type { Hono } from 'hono';
import { createPit, golden } from '../src/index.js';
import type { BuildEvent, Env } from '../src/index.js';

export const pitDir = fileURLToPath(new URL('..', import.meta.url));
export const repoDir = fileURLToPath(new URL('../../..', import.meta.url));

export interface TestPit {
  root: string;
  home: string;
  prefix: string;
  game: string;
  env: Env;
}

const made: string[] = [];

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sandpit-pit-'));
  made.push(dir);
  return dir;
}

export function cleanTemp(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

function pitAt(root: string, extra: Record<string, string> = {}): TestPit {
  const home = join(root, 'home');
  const prefix = join(root, 'global');
  return {
    root,
    home,
    prefix,
    game: join(home, 'game'),
    // The same few names the local driver gives a pit, and nothing else from this process.
    env: {
      HOME: home,
      npm_config_prefix: prefix,
      npm_config_cache: join(homedir(), '.npm'),
      npm_config_update_notifier: 'false',
      PATH: [join(prefix, 'bin'), dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
      ...extra,
    },
  };
}

export interface Golden extends TestPit {
  /** False when npm had to use the registry because its cache did not hold zod and esbuild. */
  offline: boolean;
}

/** Packs the kit and makes a real golden pit in a temp home, the way a pit is set up. */
export async function makeGolden(): Promise<Golden> {
  const root = tempDir();
  const packDir = join(root, 'pack');
  mkdirSync(packDir, { recursive: true });
  const packed = spawnSync('pnpm', ['--filter', '@sandpit/kit', 'pack', '--pack-destination', packDir], { cwd: repoDir, encoding: 'utf8', timeout: 170_000 });
  if (packed.status !== 0) throw new Error(`pnpm pack failed: ${packed.stdout}\n${packed.stderr}`);
  const file = readdirSync(packDir).find((name) => name.endsWith('.tgz'));
  if (!file) throw new Error('pnpm pack made no tarball');
  const pit = pitAt(root, { SANDPIT_KIT_TGZ: join(packDir, file) });
  mkdirSync(pit.home, { recursive: true });
  mkdirSync(pit.prefix, { recursive: true });
  const result = await golden({ home: pit.home, env: pit.env, template: 'cat', alias: 'sample', port: 8080 });
  return { ...pit, offline: result.offline };
}

/** A full copy of a pit, to wreck or change without touching the golden one. */
export function copyPit(from: TestPit): TestPit {
  const root = tempDir();
  const to = pitAt(root);
  const heavy = join(from.game, 'node_modules');
  // The game and the settings are real copies. The two installed trees are hard links: tests
  // delete or replace files in them and never write into one, so the golden pit stays whole.
  cpSync(from.home, to.home, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, filter: (src) => src !== heavy });
  execFileSync('cp', ['-al', heavy, join(to.game, 'node_modules')]);
  execFileSync('cp', ['-al', from.prefix, to.prefix]);
  return to;
}

export function appFor(pit: TestPit, model: Model = createNoModel(), log: (line: string) => void = () => {}): Hono {
  return createPit({ home: pit.home, env: pit.env, model, modelId: 'test-model', bootId: () => 'boot-1', log });
}

export function gitOut(pit: TestPit, args: string[]): string {
  return execFileSync('git', args, { cwd: pit.game, encoding: 'utf8' }).trim();
}

export function gameJson(pit: TestPit): any {
  return JSON.parse(readFileSync(join(pit.game, 'game.json'), 'utf8'));
}

export function post(app: Hono, path: string, body?: unknown): Promise<Response> {
  return Promise.resolve(app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  }));
}

/** The events of a `text/event-stream` body, in order. */
export function sseEvents(text: string): BuildEvent[] {
  return text.split('\n\n').map((part) => part.trim()).filter((part) => part.startsWith('data: ')).map((part) => JSON.parse(part.slice(6)) as BuildEvent);
}
