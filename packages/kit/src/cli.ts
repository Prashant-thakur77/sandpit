#!/usr/bin/env node
// The sandpit command: build, playtest, new, --version.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { BuildError, EXIT, buildGame } from './build.js';
import { KeyScriptSchema } from './gameschema.js';
import { playtest, readSettings } from './playtest.js';
import type { PlaytestOptions } from './playtest.js';
import { GAME_KINDS, TEMPLATE_NAMES, isTemplateName, kitVersion, templateText } from './templates.js';

const USAGE = [
  'usage:',
  '  sandpit build [dir]',
  '  sandpit playtest [dir] [--json] [--keys <file>]',
  `  sandpit new <dir> [--kind ${TEMPLATE_NAMES.join('|')}]`,
  '  sandpit kinds [--json]',
  '  sandpit --version',
].join('\n');

class UsageError extends Error {}

function home(): string {
  return process.env['HOME'] || homedir();
}

function settingsFile(): string {
  return join(home(), '.config', 'sandpit', 'pit.json');
}

interface Parsed {
  rest: string[];
  flags: Set<string>;
  values: Map<string, string>;
}

function parse(args: string[], flagNames: string[], valueNames: string[]): Parsed {
  const out: Parsed = { rest: [], flags: new Set(), values: new Map() };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as string;
    if (!arg.startsWith('--')) {
      out.rest.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
    if (flagNames.includes(name) && eq < 0) {
      out.flags.add(name);
    } else if (valueNames.includes(name)) {
      const value = eq < 0 ? args[i + 1] : arg.slice(eq + 1);
      if (value === undefined) throw new UsageError(`--${name} needs a value`);
      if (eq < 0) i += 1;
      out.values.set(name, value);
    } else {
      throw new UsageError(`unknown option ${arg}`);
    }
  }
  return out;
}

async function runBuild(args: string[]): Promise<number> {
  const parsed = parse(args, [], []);
  if (parsed.rest.length > 1) throw new UsageError('build takes one folder');
  const settings = readSettings(settingsFile());
  if (!settings) {
    process.stderr.write('settings file is missing or broken: ~/.config/sandpit/pit.json\n');
    return EXIT.settings;
  }
  const dir = resolve(parsed.rest[0] ?? resolve(home(), settings.gameDir));
  const result = await buildGame(dir, { seed: settings.seed });
  process.stdout.write(`built ${join(dir, 'dist')} in ${result.ms} ms\n`);
  return EXIT.ok;
}

async function runPlaytest(args: string[]): Promise<number> {
  const parsed = parse(args, ['json'], ['keys']);
  if (parsed.rest.length > 1) throw new UsageError('playtest takes one folder');
  const file = settingsFile();
  const settings = readSettings(file);
  const dir = resolve(parsed.rest[0] ?? resolve(home(), settings?.gameDir ?? 'game'));
  const opts: PlaytestOptions = { settingsFile: file };
  const keysFile = parsed.values.get('keys');
  if (keysFile !== undefined) {
    let keys: unknown;
    try {
      keys = JSON.parse(readFileSync(keysFile, 'utf8'));
    } catch {
      throw new UsageError(`--keys: ${keysFile} is not a JSON file`);
    }
    const checked = KeyScriptSchema.safeParse(keys);
    if (!checked.success) throw new UsageError(`--keys: ${keysFile} is not a key script`);
    opts.keys = checked.data;
  }
  const verdict = await playtest(dir, opts);
  if (parsed.flags.has('json')) process.stdout.write(`${JSON.stringify(verdict)}\n`);
  else process.stdout.write(verdict.works ? 'works\n' : `broken: ${verdict.reason}\n`);
  return verdict.works ? EXIT.ok : EXIT.broken;
}

function runNew(args: string[]): number {
  const parsed = parse(args, [], ['template', 'kind']);
  const target = parsed.rest[0];
  if (target === undefined || parsed.rest.length > 1) throw new UsageError('new needs one folder');
  // --kind and --template mean the same thing.
  const kind = parsed.values.get('kind');
  const named = parsed.values.get('template');
  if (kind !== undefined && named !== undefined && kind !== named) throw new UsageError('give --kind or --template, not both');
  const template = kind ?? named ?? 'cat';
  if (!isTemplateName(template)) throw new UsageError(`unknown ${kind !== undefined ? 'kind' : 'template'} ${template}`);
  const dir = resolve(target);
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory() || readdirSync(dir).length > 0) {
      process.stderr.write(`${target} is already there and is not empty\n`);
      return EXIT.notEmpty;
    }
  }
  mkdirSync(dir, { recursive: true });
  const name = basename(dir).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
  const pkg = {
    name,
    version: '1.0.0',
    private: true,
    dependencies: { '@sandpit/kit': kitVersion() },
  };
  writeFileSync(join(dir, 'game.json'), templateText(template));
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(join(dir, '.gitignore'), 'node_modules\ndist\n');
  // A project keeps its own history. A machine with no git still gets the files.
  spawnSync('git', ['init', '-q'], { cwd: dir, stdio: 'ignore' });
  process.stdout.write(`made ${target} from ${template}\n`);
  return EXIT.ok;
}

// The kinds of game, one line each.
function runKinds(args: string[]): number {
  const parsed = parse(args, ['json'], []);
  if (parsed.rest.length > 0) throw new UsageError('kinds takes no folder');
  if (parsed.flags.has('json')) process.stdout.write(`${JSON.stringify(GAME_KINDS)}\n`);
  else for (const k of GAME_KINDS) process.stdout.write(`${k.kind}: ${k.line}\n`);
  return EXIT.ok;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  try {
    if (command === '--version' || command === '-v') {
      process.stdout.write(`${kitVersion()}\n`);
      return EXIT.ok;
    }
    if (command === 'build') return await runBuild(args);
    if (command === 'playtest') return await runPlaytest(args);
    if (command === 'new') return runNew(args);
    if (command === 'kinds') return runKinds(args);
    process.stderr.write(`${command === undefined ? '' : `unknown command ${command}\n`}${USAGE}\n`);
    return EXIT.usage;
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`${err.message}\n${USAGE}\n`);
      return EXIT.usage;
    }
    if (err instanceof BuildError) {
      process.stderr.write(`${err.message}\n`);
      return err.exitCode;
    }
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return EXIT.error;
  }
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
