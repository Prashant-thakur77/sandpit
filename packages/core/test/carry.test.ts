import { describe, expect, it } from 'vitest';
import { CARRY_MAX_FILES, CARRY_MAX_FILE_BYTES, CARRY_MAX_TOTAL_BYTES, allowed, carrySentence, checkSizes, expandKeep, safePath } from '../src/carry.js';

describe('carry', () => {
  it.each(['game.json', 'rules.js', 'package.json', 'drawings/dragon.png', 'drawings/my-cat_2.jpg', 'sounds/jump.wav', 'drawings/a.b.png'])('may carry "%s"', (p) => {
    expect(allowed(p)).toBe(true);
  });

  it.each([
    'drawings/../game.json', '../game.json', '/etc/passwd', 'drawings/a.gif', 'drawings/a.svg', 'drawings/sub/a.png', 'sounds/a.mp3', 'node_modules/x/index.js',
    'index.html', 'package-lock.json', 'tools/make.mjs', '.git/config', 'dist/game.js', 'drawings/.hidden.png', 'drawings/A.png', 'drawings/a b.png',
    'game.json/', './game.json', 'drawings//a.png', 'drawings\\a.png', '~/game.json', '', 'drawings/', 'rules.js.bak', 'GAME.JSON', `drawings/${'a'.repeat(65)}.png`, 'drawings/a.png\0.js',
  ])('may not carry "%s"', (p) => {
    expect(allowed(p)).toBe(false);
  });

  it.each(['a', 'a/b.c', 'drawings/x.png'])('"%s" is a plain path', (p) => expect(safePath(p)).toBe(true));
  it.each(['', '/a', 'a/../b', 'a/./b', 'a//b', '..', '~', 'a\\b', 'a'.repeat(201)])('"%s" is not a plain path', (p) => expect(safePath(p)).toBe(false));

  const state = { hasRules: true, files: [{ path: 'drawings/a.png' }, { path: 'drawings/b.jpg' }, { path: 'drawings/notes.txt' }, { path: 'game.json' }] };

  it('keep words become files', () => {
    expect(expandKeep(['drawings'], state)).toEqual({ paths: ['drawings/a.png', 'drawings/b.jpg'], refused: [] });
    expect(expandKeep(['rules', 'settings'], state)).toEqual({ paths: ['rules.js', 'game.json'], refused: [] });
    expect(expandKeep(['rules'], { ...state, hasRules: false })).toEqual({ paths: [], refused: [] });
    expect(expandKeep([], state)).toEqual({ paths: [], refused: [] });
  });

  it('exact paths on the list are taken once; anything else is refused', () => {
    expect(expandKeep(['drawings', 'drawings/a.png', 'sounds/win.wav'], state).paths).toEqual(['drawings/a.png', 'drawings/b.jpg', 'sounds/win.wav']);
    expect(expandKeep(['settings', '../secrets', 'everything', 'node_modules/x.js'], state)).toEqual({ paths: ['game.json'], refused: ['../secrets', 'everything', 'node_modules/x.js'] });
  });

  it('size limits: 12 files, 1 MiB each, 4 MiB in all', () => {
    const f = (n: number, bytes: number) => Array.from({ length: n }, (_, i) => ({ path: `drawings/${i}.png`, bytes }));
    expect([CARRY_MAX_FILES, CARRY_MAX_FILE_BYTES, CARRY_MAX_TOTAL_BYTES]).toEqual([12, 1048576, 4194304]);
    expect(checkSizes(f(12, 1000))).toEqual({ ok: true });
    expect(checkSizes(f(13, 1))).toEqual({ ok: false, error: 'carry-too-big', why: 'files' });
    expect(checkSizes(f(1, 1048576))).toEqual({ ok: true });
    expect(checkSizes(f(1, 1048577))).toEqual({ ok: false, error: 'carry-too-big', why: 'file' });
    expect(checkSizes(f(4, 1048576))).toEqual({ ok: true });
    expect(checkSizes(f(5, 1048576))).toEqual({ ok: false, error: 'carry-too-big', why: 'total' });
    expect(checkSizes([])).toEqual({ ok: true });
  });

  it('the sentence of a carry dot', () => {
    expect(carrySentence(['drawings/a.png', 'rules.js'])).toBe('kept my drawings and my rules');
    expect(carrySentence(['game.json'])).toBe('kept my game settings');
    expect(carrySentence(['sounds/a.wav', 'package.json'])).toBe('kept my sounds and my parts');
  });
});
