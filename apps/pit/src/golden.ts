// The golden pit: what a new pit holds before the child says anything.
// The kit as a global tool, a game made from a template with its own installed kit, the
// settings file, a project history with one commit, a first build, and a play-test that works.
import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { PlaytestVerdict } from '@sandpit/core';
import { git, head, run } from './exec.js';
import type { Env, Ran } from './exec.js';
import { sandpitBuild, sandpitPlaytest } from './sandpit.js';
import { gameDirOf, settingsFile } from './settings.js';

export const DEFAULT_KIT_TGZ = '/opt/sandpit/kit.tgz';
/** Every kind of game the kit can start. */
export const GOLDEN_TEMPLATES = ['cat', 'space', 'maze', 'runner', 'catcher', 'bounce'] as const;
export type GoldenTemplate = (typeof GOLDEN_TEMPLATES)[number];

export interface GoldenOptions {
  home: string;
  /** PATH and npm prefix for the tools. `SANDPIT_KIT_TGZ` names the kit tarball. */
  env: Env;
  template?: GoldenTemplate;
  alias?: string;
  port?: number;
  /** Progress lines, one per step. */
  log?: (line: string) => void;
}

export interface GoldenResult {
  gameDir: string;
  head: string;
  verdict: PlaytestVerdict;
  /** False when an install had to reach the registry because the npm cache did not hold what it needed. */
  offline: boolean;
}

export class GoldenError extends Error {
  constructor(step: string, detail: string) {
    super(`golden: ${step} failed${detail ? `: ${detail}` : ''}`);
    this.name = 'GoldenError';
  }
}

function tail(ran: Ran): string {
  if (ran.missing) return 'the program was not found';
  return `${ran.stderr}${ran.stdout}`.trim().split('\n').slice(-6).join('\n').slice(0, 1200);
}

export async function golden(opts: GoldenOptions): Promise<GoldenResult> {
  const { home, env } = opts;
  const log = opts.log ?? (() => {});
  const template = opts.template ?? 'cat';
  const alias = opts.alias ?? 'sample';
  const port = opts.port ?? 8080;
  const tgz = env.SANDPIT_KIT_TGZ || DEFAULT_KIT_TGZ;
  const gameDir = gameDirOf(home);
  let offline = true;

  if (!(GOLDEN_TEMPLATES as readonly string[]).includes(template)) throw new GoldenError('template', `unknown template ${template}`);
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/u.test(alias)) throw new GoldenError('alias', 'an alias is lowercase letters, digits and -');
  if (!existsSync(tgz)) throw new GoldenError('kit tarball', `${tgz} is missing`);
  if (existsSync(gameDir) && (await readdir(gameDir)).length > 0) throw new GoldenError('game folder', `${gameDir} is already there and is not empty`);
  await mkdir(home, { recursive: true });

  // npm from its cache when it can, from the registry when it must.
  const npmInstall = async (args: string[], cwd: string, what: string): Promise<void> => {
    const base = ['install', '--no-audit', '--no-fund', ...args];
    let ran = await run('npm', [...base, '--offline'], { cwd, env, timeoutMs: 120_000 });
    if (ran.code !== 0) {
      offline = false;
      ran = await run('npm', base, { cwd, env, timeoutMs: 300_000 });
    }
    if (ran.code !== 0) throw new GoldenError(what, tail(ran));
  };

  log('installing the sandpit tool');
  await npmInstall(['-g', tgz], home, 'npm install -g');

  log(`making the game from the ${template} template`);
  const made = await run('sandpit', ['new', gameDir, '--kind', template], { cwd: home, env, timeoutMs: 30_000 });
  if (made.code !== 0) throw new GoldenError('sandpit new', tail(made));

  log('installing the kit into the game');
  await npmInstall([tgz], gameDir, 'npm install');

  const file = settingsFile(home);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ version: 1, gameDir: 'game', seed: 1, alias, port, role: 'child' }, null, 2)}\n`);

  log('starting the project history');
  const steps: [string, string[]][] = [
    ['git init', ['init', '-q']],
    ['git add', ['add', '-A']],
    ['git commit', ['commit', '-q', '--no-verify', '-m', `start: ${template} template`]],
  ];
  for (const [what, args] of steps) {
    const ran = await git(gameDir, env, args);
    if (ran.code !== 0) throw new GoldenError(what, tail(ran));
  }
  const sha = await head(gameDir, env);
  if (!sha) throw new GoldenError('git commit', 'no commit was made');

  log('building the game');
  const built = await sandpitBuild(gameDir, env, 60_000);
  if (!built.ok) throw new GoldenError('sandpit build', built.errors.join('; '));

  log('play-testing the game');
  const verdict = await sandpitPlaytest(gameDir, env);
  if (!verdict.works) throw new GoldenError('play-test', `${verdict.reason}${verdict.detail ? ` (${verdict.detail})` : ''}`);

  return { gameDir, head: sha, verdict, offline };
}
