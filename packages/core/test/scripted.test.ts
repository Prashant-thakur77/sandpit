import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PIT_DOWN_TERMINAL, buildCommitCommand, commitSubject, pitRole, scriptedAllowed, setRoleCommand, twinHead, twinRecoverCommands } from '../src/scripted.js';

const wrecks = [{ id: 'game-file-broken', guest: true }, { id: 'game-file-gone', guest: false }];

describe('scripted: which list a pit may run', () => {
  it('reads a role, and takes anything else as the child', () => {
    expect(pitRole('guest')).toBe('guest');
    expect(pitRole('wreck')).toBe('wreck');
    for (const value of [undefined, null, '', 'Guest', 'admin', 3, {}]) expect(pitRole(value)).toBe('child');
  });

  it('lets every pit show its listings and build', () => {
    for (const role of ['child', 'guest', 'wreck'] as const) {
      expect(scriptedAllowed('look', role, wrecks)).toEqual({ ok: true, kind: 'fixed', id: 'look' });
      expect(scriptedAllowed('listing', role, wrecks)).toEqual({ ok: true, kind: 'fixed', id: 'listing' });
      expect(scriptedAllowed('build-commit', role, wrecks)).toEqual({ ok: true, kind: 'fixed', id: 'build-commit' });
    }
  });

  it('never runs a wreck or the git reset on the child', () => {
    expect(scriptedAllowed('wreck:game-file-broken', 'child', wrecks)).toEqual({ ok: false, error: 'role-refuses' });
    expect(scriptedAllowed('wreck:game-file-gone', 'child', wrecks)).toEqual({ ok: false, error: 'role-refuses' });
    expect(scriptedAllowed('twin-recover', 'child', wrecks)).toEqual({ ok: false, error: 'role-refuses' });
  });

  it('runs guest wrecks on a guest, and every wreck on a wreck fork', () => {
    expect(scriptedAllowed('wreck:game-file-broken', 'guest', wrecks)).toEqual({ ok: true, kind: 'wreck', wreckId: 'game-file-broken' });
    expect(scriptedAllowed('wreck:game-file-gone', 'guest', wrecks)).toEqual({ ok: false, error: 'role-refuses' });
    expect(scriptedAllowed('wreck:game-file-gone', 'wreck', wrecks)).toEqual({ ok: true, kind: 'wreck', wreckId: 'game-file-gone' });
    expect(scriptedAllowed('twin-recover', 'guest', wrecks)).toEqual({ ok: true, kind: 'fixed', id: 'twin-recover' });
  });

  it('refuses every id it does not know', () => {
    for (const id of ['', 'rm -rf /', 'wreck:', 'wreck:nope', 'wreck:game-file-broken; ls', 'LOOK', 7, null, undefined, 'x'.repeat(81)]) {
      expect(scriptedAllowed(id, 'wreck', wrecks)).toEqual({ ok: false, error: 'unknown-id' });
    }
  });
});

describe('scripted: the commands', () => {
  it('takes a commit id only when it is hex', () => {
    expect(twinHead('abc1234')).toBe('abc1234');
    for (const value of ['HEAD', 'abc123', 'abc1234; rm -rf ~', 'ABC1234', '', 5, null]) expect(twinHead(value)).toBeNull();
    expect(twinRecoverCommands('abc1234')[0]).toBe('cd "$HOME/game" && git reset --hard abc1234 && git clean -fd');
    expect(twinRecoverCommands(null)[0]).toContain('git reset --hard HEAD ');
    expect(twinRecoverCommands(null)[1]).toBe('cd "$HOME/game" && sandpit build');
  });

  it('keeps a commit subject plain inside double quotes', () => {
    expect(commitSubject(4, 'make "it" $(boom) `x`')).toBe('dot 4: make  it    boom   x ');
    expect(buildCommitCommand(4, 'a"; rm -rf ~; "')).not.toMatch(/"; rm/u);
  });

  it('sets the role in a settings file and leaves the rest of it alone', () => {
    const home = mkdtempSync(join(tmpdir(), 'sandpit-role-'));
    try {
      mkdirSync(join(home, '.config', 'sandpit'), { recursive: true });
      const file = join(home, '.config', 'sandpit', 'pit.json');
      writeFileSync(file, JSON.stringify({ version: 1, gameDir: 'game', seed: 1, alias: 'sample', port: 8080 }));
      execFileSync('/bin/sh', ['-c', setRoleCommand('guest')], { env: { HOME: home, PATH: process.env.PATH ?? '' } });
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, gameDir: 'game', seed: 1, alias: 'sample', port: 8080, role: 'guest' });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('says in plain words that a pit is not answering', () => {
    expect(PIT_DOWN_TERMINAL).toContain('not answering');
    expect(PIT_DOWN_TERMINAL).not.toMatch(/[\u2014\u2013]/u);
  });
});
