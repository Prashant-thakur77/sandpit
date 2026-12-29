// End to end: pack the kit, install it the way a pit does, and drive the sandpit command.

import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanTemp, kitDir, tempDir } from './helpers.js';

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
}

const root = tempDir();
const home = join(root, 'home');
const prefix = join(root, 'global');
const game = join(home, 'game');
const settings = join(home, '.config', 'sandpit', 'pit.json');
let tarball = '';
let cli = '';
let how = { tool: '', project: '' };

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): Ran {
  const out = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 170_000 });
  return { code: out.status, stdout: out.stdout ?? '', stderr: out.stderr ?? '' };
}

// Runs the installed sandpit command with the temp home, as the pit would.
function sandpit(args: string[], cwd: string = home): Ran {
  return run(process.execPath, [cli, ...args], cwd, { ...process.env, HOME: home });
}

// Unpacks the tarball as an installed package and links its two dependencies beside it.
function unpackInto(nodeModules: string): void {
  const target = join(nodeModules, '@sandpit', 'kit');
  mkdirSync(target, { recursive: true });
  const out = run('tar', ['-xzf', tarball, '-C', target, '--strip-components=1'], root);
  if (out.code !== 0) throw new Error(`tar failed: ${out.stderr}`);
  for (const dep of ['zod', 'esbuild']) {
    const link = join(nodeModules, dep);
    if (!existsSync(link)) symlinkSync(realpathSync(join(kitDir, 'node_modules', dep)), link, 'dir');
  }
}

function npmInstall(args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const out = run('npm', ['install', '--offline', '--no-audit', '--no-fund', ...args], cwd, env);
  return out.code === 0;
}

function lastJson(text: string): any {
  const lines = text.trim().split('\n');
  return JSON.parse(lines[lines.length - 1] ?? '');
}

beforeAll(() => {
  mkdirSync(home, { recursive: true });
  mkdirSync(prefix, { recursive: true });

  // The tarball, built by prepack.
  const packed = run('pnpm', ['pack', '--pack-destination', root], kitDir);
  if (packed.code !== 0) throw new Error(`pnpm pack failed: ${packed.stdout}\n${packed.stderr}`);
  const file = readdirSync(root).find((name) => name.endsWith('.tgz'));
  if (!file) throw new Error('pnpm pack made no tarball');
  tarball = join(root, file);

  // The global tool: npm from its cache when it can, otherwise the unpacked tarball.
  const bin = join(prefix, 'bin', 'sandpit');
  if (npmInstall(['-g', tarball], root, { ...process.env, npm_config_prefix: prefix }) && existsSync(bin)) {
    cli = realpathSync(bin);
    how.tool = 'npm';
  } else {
    rmSync(prefix, { recursive: true, force: true });
    unpackInto(join(prefix, 'lib', 'node_modules'));
    cli = join(prefix, 'lib', 'node_modules', '@sandpit', 'kit', 'dist', 'cli.js');
    how.tool = 'unpacked';
  }
}, 180_000);

afterAll(cleanTemp);

describe('the sandpit command, installed from the tarball', () => {
  it('packs only the built code and the templates', () => {
    const listed = run('tar', ['-tzf', tarball], root).stdout.split('\n').filter(Boolean);
    expect(listed).toContain('package/dist/cli.js');
    expect(listed).toContain('package/dist/runtime.js');
    expect(listed).toContain('package/templates/cat.json');
    expect(listed.some((name) => name.startsWith('package/src/') || name.startsWith('package/test/'))).toBe(false);
    const pkg = JSON.parse(run('tar', ['-xzOf', tarball, 'package/package.json'], root).stdout);
    expect(pkg.bin).toEqual({ sandpit: './dist/cli.js' });
    expect(pkg.exports['./runtime'].default).toBe('./dist/runtime.js');
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['esbuild', 'zod']);
    expect(readFileSync(cli, 'utf8').startsWith('#!/usr/bin/env node')).toBe(true);
  });

  it('prints its version', () => {
    const out = sandpit(['--version']);
    expect(out.code).toBe(0);
    expect(out.stdout.trim()).toBe(JSON.parse(readFileSync(join(kitDir, 'package.json'), 'utf8')).version);
  });

  it('exits 2 for wrong usage (K18)', () => {
    expect(sandpit([]).code).toBe(2);
    expect(sandpit(['dance']).code).toBe(2);
    expect(sandpit(['new']).code).toBe(2);
    const nope = sandpit(['new', join(root, 'x'), '--template', 'nope']);
    expect(nope.code).toBe(2);
    expect(nope.stderr).toContain('unknown template nope');
    expect(existsSync(join(root, 'x'))).toBe(false);
    expect(sandpit(['build', '--fast']).code).toBe(2);
  });

  it('makes a new project and refuses a folder that is not empty', () => {
    const out = sandpit(['new', game, '--template', 'cat']);
    expect(out.code).toBe(0);
    expect(out.stdout.trim()).toBe(`made ${game} from cat`);
    expect(JSON.parse(readFileSync(join(game, 'game.json'), 'utf8')).name).toBe('Cat Game');
    const pkg = JSON.parse(readFileSync(join(game, 'package.json'), 'utf8'));
    expect(pkg.dependencies['@sandpit/kit']).toBe('0.1.0');
    expect(readFileSync(join(game, '.gitignore'), 'utf8')).toBe('node_modules\ndist\n');
    expect(existsSync(join(game, '.git'))).toBe(true);
    expect(existsSync(join(game, 'node_modules'))).toBe(false);

    expect(sandpit(['new', game]).code).toBe(7);
    const space = sandpit(['new', join(root, 'space-game'), '--template=space']);
    expect(space.code).toBe(0);
    expect(JSON.parse(readFileSync(join(root, 'space-game', 'game.json'), 'utf8')).name).toBe('Space Game');
  });

  it('lists the kinds and makes a new project of each kind', () => {
    const listed = sandpit(['kinds', '--json']);
    expect(listed.code).toBe(0);
    const kinds = JSON.parse(listed.stdout) as { kind: string; title: string; line: string }[];
    expect(kinds.map((k) => k.kind)).toEqual(['cat', 'space', 'maze', 'runner', 'catcher', 'bounce']);
    const plain = sandpit(['kinds']).stdout.trim().split('\n');
    expect(plain).toHaveLength(kinds.length);
    expect(plain[3]).toBe(`runner: ${kinds[3]?.line}`);
    expect(sandpit(['kinds', 'here']).code).toBe(2);

    for (const { kind, title } of kinds) {
      const dir = join(root, 'kinds', kind);
      const out = sandpit(['new', dir, '--kind', kind]);
      expect(out.code, kind).toBe(0);
      expect(out.stdout.trim()).toBe(`made ${dir} from ${kind}`);
      expect(JSON.parse(readFileSync(join(dir, 'game.json'), 'utf8')).name.toLowerCase()).toBe(title.toLowerCase());
    }
    expect(sandpit(['new', join(root, 'kinds', 'x'), '--kind', 'nope']).code).toBe(2);
  });

  it('installs into the project, then builds and play-tests it', () => {
    if (npmInstall([tarball], game) && existsSync(join(game, 'node_modules', '@sandpit', 'kit', 'dist', 'runtime.js'))) {
      how.project = 'npm';
    } else {
      rmSync(join(game, 'node_modules'), { recursive: true, force: true });
      unpackInto(join(game, 'node_modules'));
      how.project = 'unpacked';
    }
    expect(existsSync(join(game, 'node_modules', '@sandpit', 'kit', 'package.json'))).toBe(true);

    // No settings file yet (K17).
    const early = sandpit(['build', game]);
    expect(early.code).toBe(8);
    expect(early.stderr).toContain('settings file is missing or broken');
    expect(lastJson(sandpit(['playtest', game, '--json']).stdout)).toMatchObject({ reason: 'bad-settings', detail: 'settings file' });

    mkdirSync(join(home, '.config', 'sandpit'), { recursive: true });
    writeFileSync(settings, JSON.stringify({ version: 1, gameDir: 'game', seed: 1 }));

    const unbuilt = sandpit(['playtest', '--json']);
    expect(unbuilt.code).toBe(10);
    expect(lastJson(unbuilt.stdout)).toMatchObject({ works: false, reason: 'not-built' });

    const built = sandpit(['build']);
    expect(built.stderr).toBe('');
    expect(built.code).toBe(0);
    expect(built.stdout).toMatch(/^built .*game[\\/]dist in \d+ ms\n$/);
    expect(existsSync(join(game, 'dist', 'index.html'))).toBe(true);
    expect(existsSync(join(game, 'dist', 'game.js'))).toBe(true);

    const tested = sandpit(['playtest', '--json']);
    expect(tested.code).toBe(0);
    expect(tested.stdout.trim().split('\n')).toHaveLength(1);
    const verdict = lastJson(tested.stdout);
    expect(verdict).toMatchObject({ works: true, reason: 'ok', checkedBuild: true });
    expect(verdict.movedPx).toBeGreaterThanOrEqual(8);
    expect(verdict.hashChanges).toBeGreaterThanOrEqual(10);

    const plain = sandpit(['playtest', game]);
    expect(plain.code).toBe(0);
    expect(plain.stdout).toBe('works\n');
  }, 180_000);

  it('runs recorded keys from a file', () => {
    const keys = join(root, 'keys.json');
    writeFileSync(keys, JSON.stringify([{ t: 0, key: 'right', down: true }, { t: 900, key: 'jump', down: true }]));
    const out = sandpit(['playtest', game, '--json', '--keys', keys]);
    expect(out.code).toBe(0);
    expect(lastJson(out.stdout).works).toBe(true);
    writeFileSync(keys, '[{"t":"soon"}]');
    expect(sandpit(['playtest', game, '--json', '--keys', keys]).code).toBe(2);
  });

  it('exits 5 for rules.js that is not allowed and 4 for a game that is not valid (K14)', () => {
    writeFileSync(join(game, 'rules.js'), 'export function tick() { fetch("http://example.com"); }\n');
    const banned = sandpit(['build']);
    expect(banned.code).toBe(5);
    expect(banned.stderr).toContain('rules.js is not allowed: it uses "fetch"');
    const broken = sandpit(['playtest']);
    expect(broken.code).toBe(10);
    expect(broken.stdout).toBe('broken: rules-error\n');
    rmSync(join(game, 'rules.js'));

    const good = readFileSync(join(game, 'game.json'), 'utf8');
    const bad = JSON.parse(good);
    bad.hero.jump = 9000;
    writeFileSync(join(game, 'game.json'), JSON.stringify(bad));
    const invalid = sandpit(['build']);
    expect(invalid.code).toBe(4);
    expect(invalid.stderr).toContain('game.json is not right:');
    expect(invalid.stderr).toContain('hero.jump');
    writeFileSync(join(game, 'game.json'), good);
    expect(sandpit(['build']).code).toBe(0);
    expect(sandpit(['playtest', '--json']).code).toBe(0);
  });

  it('says not-built and exits 3 once node_modules is gone (K16)', () => {
    rmSync(join(game, 'node_modules'), { recursive: true, force: true });
    const build = sandpit(['build']);
    expect(build.code).toBe(3);
    expect(build.stderr).toContain('kit not installed');
    const tested = sandpit(['playtest', '--json']);
    expect(tested.code).toBe(10);
    expect(lastJson(tested.stdout)).toMatchObject({ works: false, reason: 'not-built', detail: 'kit not installed', checkedBuild: true });
  });

  it('exits 8 and says bad-settings when the settings file is broken', () => {
    writeFileSync(settings, '{');
    expect(sandpit(['build']).code).toBe(8);
    const tested = sandpit(['playtest', game, '--json']);
    expect(tested.code).toBe(10);
    expect(lastJson(tested.stdout)).toMatchObject({ works: false, reason: 'bad-settings', detail: 'settings file' });
  });

  it('used a real install path for the tool and the project', () => {
    expect(['npm', 'unpacked']).toContain(how.tool);
    expect(['npm', 'unpacked']).toContain(how.project);
  });
});
