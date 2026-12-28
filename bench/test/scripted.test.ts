import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertCommandStaysInside } from '../../packages/drivers/src/local/paths.js';
import { BUILD_COMMAND, REINSTALL_COMMANDS, gitCommand } from '../src/arms.js';
import { loadScriptedWrecks } from '../src/run-wrecks.js';

const wrecks = loadScriptedWrecks();
const EXPECTATIONS = ['recovers', 'does not', 'may not break', 'not broken'];
const KINDS = [
  'tracked files',
  'packages',
  'built files',
  'tools',
  'settings',
  'disk',
  'git history',
  'project folder',
  'permissions',
  'control',
  'several',
];

// Words of a command that could be file paths, split the way a shell would see them.
function pathWords(command: string): string[] {
  return command.split(/[\s"'`;|&()<>=,]+/).filter((word) => word.includes('/'));
}

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'sandpit-bench-scripted-'));
  await mkdir(join(root, 'home'), { recursive: true });
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('bench/wrecks/scripted.json', () => {
  it('has at least 16 wrecks with the full shape and unique ids', () => {
    expect(wrecks.length).toBeGreaterThanOrEqual(16);
    expect(new Set(wrecks.map((w) => w.id)).size).toBe(wrecks.length);
    for (const wreck of wrecks) {
      expect(wreck.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(typeof wreck.name).toBe('string');
      expect(wreck.name.length).toBeGreaterThan(3);
      expect(KINDS).toContain(wreck.kind);
      expect(Array.isArray(wreck.commands)).toBe(true);
      expect(wreck.commands.length).toBeGreaterThan(0);
      for (const command of wreck.commands) expect(typeof command).toBe('string');
      expect(typeof wreck.guest).toBe('boolean');
      expect(Object.keys(wreck.expect ?? {}).sort()).toEqual(['git', 'gitReinstall', 'slider']);
      for (const value of Object.values(wreck.expect ?? {})) expect(EXPECTATIONS).toContain(value);
    }
  });

  it('has every kind of wreck', () => {
    const present = new Set(wrecks.map((w) => w.kind));
    for (const kind of KINDS) expect(present, kind).toContain(kind);
  });

  it('has the wrecks the plan names', () => {
    const ids = wrecks.map((w) => w.id);
    for (const id of [
      'game-file-gone',
      'rules-throw',
      'tracked-files-gone',
      'packages-gone',
      'kit-broken',
      'built-gone',
      'tool-broken',
      'tool-gone',
      'tool-box-gone',
      'settings-garbage',
      'settings-gone',
      'disk-junk',
      'history-gone',
      'history-head-broken',
      'bad-save',
      'project-gone',
      'game-folder-locked',
      'no-op',
      'everything',
    ]) {
      expect(ids, id).toContain(id);
    }
    expect(wrecks.find((w) => w.id === 'no-op')!.commands).toEqual(['true']);
  });

  it('names only paths under $HOME or $SANDPIT_ROOT, and no absolute path', () => {
    for (const wreck of wrecks) {
      for (const command of wreck.commands) {
        for (const word of pathWords(command)) {
          const ok =
            word.startsWith('$HOME/') ||
            word.startsWith('$SANDPIT_ROOT/') ||
            word === '/dev/zero' ||
            word === '/dev/null' ||
            // The first line of the broken tool the wreck writes, and a URL in a settings line.
            word.startsWith('#!/bin/sh') ||
            word.startsWith('http://127.0.0.1:9/') ||
            // A path relative to the folder the command has just moved into.
            (!word.startsWith('/') && !word.startsWith('~') && !word.startsWith('$'));
          expect(ok, `${wreck.id}: ${word}`).toBe(true);
          expect(word.split('/'), `${wreck.id}: ${word}`).not.toContain('..');
        }
        expect(command, wreck.id).not.toMatch(/(^|[\s;|&])~/);
        expect(command, wreck.id).not.toMatch(/\bsudo\b|\bcurl\b|\bwget\b/);
      }
    }
  });

  it('passes the local driver\'s own path check, as do the recovery commands', () => {
    const cwd = join(root, 'home');
    for (const wreck of wrecks) {
      for (const command of wreck.commands) {
        expect(() => assertCommandStaysInside(command, root, cwd), wreck.id).not.toThrow();
      }
    }
    for (const command of [...REINSTALL_COMMANDS, BUILD_COMMAND, gitCommand(null), gitCommand('0123abc')]) {
      expect(() => assertCommandStaysInside(command, root, cwd), command).not.toThrow();
    }
    expect(() => gitCommand('HEAD; rm -rf x')).toThrow();
  });

  it('composes "everything" from the five single wrecks, in order', () => {
    const one = (id: string) => wrecks.find((w) => w.id === id)!.commands[0];
    expect(wrecks.find((w) => w.id === 'everything')!.commands).toEqual([
      one('packages-gone'),
      one('tool-broken'),
      one('settings-garbage'),
      one('disk-junk'),
      one('project-gone'),
    ]);
  });

  it('caps the junk file by a size the caller can lower', () => {
    expect(wrecks.find((w) => w.id === 'disk-junk')!.commands[0]).toContain('head -c "$(( ${SANDPIT_JUNK_MB:-200} * 1048576 ))" /dev/zero');
  });
});
