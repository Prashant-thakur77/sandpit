import { rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEMPLATE_NAMES, buildGame, playtest, standardInput } from '../src/index.js';
import type { KeyScript } from '../src/index.js';
import { cleanTemp, project, template, tempDir } from './helpers.js';

afterAll(cleanTemp);

function flagFarAway(): any {
  return { id: 'f1', kind: 'flag', shape: 'flag', color: 'red', x: 744, y: 346, w: 32, h: 64 };
}

describe('the standard keys', () => {
  it('holds right, jumps three times and goes left for a second', () => {
    expect(standardInput(0)).toEqual({ left: false, right: true, jump: false });
    expect(standardInput(120)).toEqual({ left: false, right: true, jump: true });
    expect(standardInput(121).jump).toBe(true);
    expect(standardInput(122).jump).toBe(false);
    expect(standardInput(240)).toEqual({ left: true, right: false, jump: true });
    expect(standardInput(299).left).toBe(true);
    expect(standardInput(300)).toEqual({ left: false, right: true, jump: true });
    expect(standardInput(599)).toEqual({ left: false, right: true, jump: false });
  });
});

describe('playtest verdicts', () => {
  let built: string;

  beforeAll(async () => {
    built = project(template());
    await buildGame(built);
  });

  it('says a built cat project works (K10)', async () => {
    const verdict = await playtest(built);
    expect(verdict).toMatchObject({ works: true, reason: 'ok', checkedBuild: true });
    expect(verdict.detail).toBeUndefined();
    expect(verdict.movedPx).toBeGreaterThanOrEqual(8);
    expect(verdict.hashChanges).toBeGreaterThanOrEqual(10);
    expect(verdict.ms).toBeGreaterThanOrEqual(0);
  });

  it('says each built template works', async () => {
    for (const name of TEMPLATE_NAMES) {
      const dir = project(template(name));
      await buildGame(dir);
      const verdict = await playtest(dir);
      expect(verdict, name).toMatchObject({ works: true, reason: 'ok', checkedBuild: true });
    }
  });

  it('gives the same numbers on a second run', async () => {
    const a = await playtest(built);
    const b = await playtest(built);
    expect([a.movedPx, a.hashChanges]).toEqual([b.movedPx, b.hashChanges]);
  });

  it('no-game: the folder or its game.json is missing', async () => {
    const missing = join(tempDir(), 'nothing-here');
    const a = await playtest(missing);
    expect(a).toMatchObject({ works: false, reason: 'no-game', detail: missing, checkedBuild: false });
    const empty = tempDir();
    const b = await playtest(empty);
    expect(b).toMatchObject({ works: false, reason: 'no-game', detail: join(empty, 'game.json') });
  });

  it('bad-settings: game.json is broken (K12)', async () => {
    const verdict = await playtest(project('{'));
    expect(verdict).toMatchObject({ works: false, reason: 'bad-settings', movedPx: 0, hashChanges: 0 });
  });

  it('bad-settings: an unknown key is named', async () => {
    const game = template();
    game.hero.wings = 2;
    const verdict = await playtest(project(game));
    expect(verdict.reason).toBe('bad-settings');
    expect(verdict.detail).toContain('wings');
  });

  it('bad-settings: the settings file is broken or missing', async () => {
    const home = tempDir();
    const file = join(home, 'pit.json');
    writeFileSync(file, '{');
    const broken = await playtest(built, { settingsFile: file });
    expect(broken).toMatchObject({ works: false, reason: 'bad-settings', detail: 'settings file' });
    const missing = await playtest(built, { settingsFile: join(home, 'none.json') });
    expect(missing).toMatchObject({ reason: 'bad-settings', detail: 'settings file' });
    writeFileSync(file, JSON.stringify({ version: 1, gameDir: 'game', seed: 5 }));
    const fine = await playtest(built, { settingsFile: file });
    expect(fine.works).toBe(true);
  });

  it('rules-error: rules.js is not allowed', async () => {
    const verdict = await playtest(project(template(), { rules: 'export function tick() { return process; }' }));
    expect(verdict).toMatchObject({ works: false, reason: 'rules-error' });
    expect(verdict.detail).toContain('process');
  });

  it('threw: a step throws, with the step number', async () => {
    const rules = 'export function tick(state) { if (state.time > 1) throw new Error("boom"); }';
    const verdict = await playtest(project(template(), { rules }));
    expect(verdict).toMatchObject({ works: false, reason: 'threw', checkedBuild: false });
    expect(verdict.detail).toContain('boom');
    expect(verdict.detail).toMatch(/\(step \d+\)/);
    expect(verdict.detail).not.toContain('your keys');
  });

  it('threw: setup throws', async () => {
    const rules = 'export function setup() { throw new Error("bad start"); }\nexport function tick() {}';
    const verdict = await playtest(project(template(), { rules }));
    expect(verdict.reason).toBe('threw');
    expect(verdict.detail).toContain('rules.js setup: bad start');
  });

  it('threw: too many things are spawned', async () => {
    const rules = [
      'export function tick(state, input, dt, api) {',
      '  state.vars.n = (state.vars.n || 0) + 1;',
      "  api.spawn({ id: 's' + state.vars.n, kind: 'decor', shape: 'star', color: 'white', x: 10, y: 10, w: 8, h: 8 });",
      '}',
    ].join('\n');
    const verdict = await playtest(project(template(), { rules }));
    expect(verdict.reason).toBe('threw');
    expect(verdict.detail).toContain('too many things');
  });

  it('threw: only the recorded keys make it throw (K20)', async () => {
    const rules = [
      'export function tick(state, input) {',
      '  state.vars.n = (state.vars.n || 0) + 1;',
      '  if (input.jump && state.vars.n === 92) throw new Error("ouch");',
      '}',
    ].join('\n');
    const dir = project(template(), { rules });
    await buildGame(dir);
    const plain = await playtest(dir);
    expect(plain.works).toBe(true);
    const keys: KeyScript = [
      { t: 0, key: 'right', down: true },
      { t: 1500, key: 'jump', down: true },
      { t: 1534, key: 'jump', down: false },
    ];
    const verdict = await playtest(dir, { keys });
    expect(verdict).toMatchObject({ works: false, reason: 'threw' });
    expect(verdict.detail).toContain('ouch');
    expect(verdict.detail).toContain('step 91, your keys');
  });

  it('runs recorded keys that do no harm and still works', async () => {
    const keys: KeyScript = [{ t: 0, key: 'left', down: true }, { t: 500, key: 'left', down: false }];
    const verdict = await playtest(built, { keys });
    expect(verdict.works).toBe(true);
    const odd = await playtest(built, { keys: [{ t: -5, key: 'left', down: true }] });
    expect(odd.reason).toBe('threw');
  });

  it('hero-stuck: walled in on both sides and above with no jump (K15)', async () => {
    const game = template();
    game.hero = { ...game.hero, x: 100, y: 362, jump: 0 };
    game.things = [
      { id: 'wl', kind: 'platform', shape: 'box', color: 'grey', x: 92, y: 310, w: 8, h: 100 },
      { id: 'wr', kind: 'platform', shape: 'box', color: 'grey', x: 148, y: 310, w: 8, h: 100 },
      { id: 'roof', kind: 'platform', shape: 'box', color: 'grey', x: 92, y: 340, w: 64, h: 16 },
      flagFarAway(),
    ];
    const verdict = await playtest(project(game));
    expect(verdict).toMatchObject({ works: false, reason: 'hero-stuck', movedPx: 0, checkedBuild: false });
  });

  it('nothing-changed: the hero moves a little and then nothing else happens', async () => {
    const game = template();
    game.hero = { ...game.hero, x: 100, y: 362, jump: 0, speed: 600 };
    game.things = [
      { id: 'wl', kind: 'platform', shape: 'box', color: 'grey', x: 92, y: 310, w: 8, h: 100 },
      { id: 'wr', kind: 'platform', shape: 'box', color: 'grey', x: 158, y: 310, w: 8, h: 100 },
      flagFarAway(),
    ];
    const verdict = await playtest(project(game));
    expect(verdict).toMatchObject({ works: false, reason: 'nothing-changed', movedPx: 10 });
    expect(verdict.hashChanges).toBeLessThan(10);
    expect(verdict.hashChanges).toBeGreaterThan(0);
  });

  it('works for a slow hero with no jump and nothing moving', async () => {
    const game = template();
    game.hero = { ...game.hero, speed: 40, jump: 0 };
    game.things = [flagFarAway()];
    const dir = project(game);
    await buildGame(dir);
    const verdict = await playtest(dir);
    expect(verdict.works).toBe(true);
    expect(verdict.movedPx).toBeGreaterThanOrEqual(80);
  });

  it('works when the game is won in the first second', async () => {
    const game = template();
    game.things.push({ id: 'f2', kind: 'flag', shape: 'flag', color: 'red', x: 150, y: 346, w: 32, h: 64 });
    const dir = project(game);
    await buildGame(dir);
    const verdict = await playtest(dir);
    expect(verdict.works).toBe(true);
    expect(verdict.hashChanges).toBeLessThan(600);
  });

  it('not-built: dist is missing (K11)', async () => {
    const dir = project(template());
    const verdict = await playtest(dir);
    expect(verdict).toMatchObject({ works: false, reason: 'not-built', detail: 'dist/index.html', checkedBuild: true });
    await buildGame(dir);
    rmSync(join(dir, 'dist', 'game.js'));
    expect(await playtest(dir)).toMatchObject({ reason: 'not-built', detail: 'dist/game.js' });
  });

  it('not-built: game.json or rules.js changed after the build', async () => {
    const dir = project(template(), { rules: 'export function tick() {}' });
    await buildGame(dir);
    expect((await playtest(dir)).works).toBe(true);
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(dir, 'game.json'), later, later);
    const a = await playtest(dir);
    expect(a.reason).toBe('not-built');
    expect(a.detail).toContain('older than game.json');
    await buildGame(dir);
    const evenLater = new Date(Date.now() + 120_000);
    utimesSync(join(dir, 'dist', 'index.html'), evenLater, evenLater);
    utimesSync(join(dir, 'dist', 'game.js'), evenLater, evenLater);
    utimesSync(join(dir, 'rules.js'), new Date(Date.now() + 180_000), new Date(Date.now() + 180_000));
    const b = await playtest(dir);
    expect(b.reason).toBe('not-built');
    expect(b.detail).toContain('older than rules.js');
  });

  it('not-built: the project has lost its kit', async () => {
    const dir = project(template());
    await buildGame(dir);
    rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
    const verdict = await playtest(dir);
    expect(verdict).toMatchObject({ works: false, reason: 'not-built', detail: 'kit not installed', checkedBuild: true });
  });
});
