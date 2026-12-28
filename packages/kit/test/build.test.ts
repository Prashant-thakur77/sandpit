import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BuildError, PackError, buildGame, packPlayable, playtest, unpackPlayable, validateGame,
} from '../src/index.js';
import { unpackPlayable as unpackFromSchema } from '../src/schema.js';
import { PNG_BYTES, TINY_PACKAGE, cleanTemp, project, template, wavBytes } from './helpers.js';

afterAll(cleanTemp);

async function exitCodeOf(run: Promise<unknown>): Promise<{ code: number; message: string }> {
  try {
    await run;
  } catch (err) {
    if (err instanceof BuildError) return { code: err.exitCode, message: err.message };
    throw err;
  }
  return { code: 0, message: '' };
}

// Runs a packed page's script with a stand-in window, document and canvas.
function loadPage(html: string): {
  messages: any[];
  frames: (n: number) => void;
  fire: (type: string, event: Record<string, unknown>) => void;
  drawCalls: () => number;
} {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  expect(scripts).toHaveLength(1);
  const code = (scripts[0]?.[1] ?? '').replace(/<\\\/script/g, '</script');
  const source = /<script type="application\/json" id="sandpit-source">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';

  const messages: any[] = [];
  const listeners: Record<string, ((event: any) => void)[]> = {};
  let queue: ((now: number) => void)[] = [];
  let calls = 0;
  const values: Record<string, unknown> = {};
  const context2d = new Proxy({}, {
    get(_t, name: string) {
      if (name in values) return values[name];
      if (name === 'measureText') return () => ({ width: 40 });
      return () => {
        calls += 1;
      };
    },
    set(_t, name: string, value) {
      values[name] = value;
      return true;
    },
  });
  const listen = (type: string, handler: (event: any) => void): void => {
    (listeners[type] ??= []).push(handler);
  };
  const canvas = { width: 0, height: 0, getContext: () => context2d, addEventListener: listen, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const document = {
    hidden: false,
    hasFocus: () => true,
    getElementById: (id: string) => (id === 'game' ? canvas : id === 'sandpit-source' ? { textContent: source } : null),
  };
  const window: Record<string, unknown> = {
    innerWidth: 800,
    innerHeight: 450,
    devicePixelRatio: 1,
    addEventListener: listen,
    removeEventListener: () => undefined,
    requestAnimationFrame: (cb: (now: number) => void) => {
      queue.push(cb);
      return queue.length;
    },
    matchMedia: () => ({ matches: false }),
    focus: () => undefined,
    document,
  };
  window['parent'] = { postMessage: (message: unknown) => messages.push(JSON.parse(JSON.stringify(message))) };
  window['window'] = window;
  const context = vm.createContext({ window, document, atob, console });
  vm.runInContext(code, context, { timeout: 5000 });

  let now = 1000;
  return {
    messages,
    frames(n: number): void {
      for (let i = 0; i < n; i += 1) {
        now += 1000 / 60 + 0.01;
        const run = queue;
        queue = [];
        for (const cb of run) cb(now);
      }
    },
    fire(type: string, event: Record<string, unknown>): void {
      for (const handler of listeners[type] ?? []) handler({ preventDefault: () => undefined, ...event });
    },
    drawCalls: () => calls,
  };
}

describe('buildGame', () => {
  let dir: string;

  beforeAll(async () => {
    dir = project(template());
    await buildGame(dir, { seed: 1 });
  });

  it('writes dist/index.html and dist/game.js and nothing else', () => {
    const html = readFileSync(join(dir, 'dist', 'index.html'), 'utf8');
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('name="viewport"');
    expect(html).toContain('<title>Cat Game</title>');
    expect(html).toContain('<canvas id="game"');
    expect(html).toContain('<script src="game.js"></script>');
    expect(html).not.toMatch(/https?:\/\//);
    const code = readFileSync(join(dir, 'dist', 'game.js'), 'utf8');
    expect(code.length).toBeGreaterThan(1000);
    expect(code).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|importScripts/);
  });

  it('exits 3 when the project has no kit (K16)', async () => {
    const bare = project(template(), { kit: false });
    const result = await exitCodeOf(buildGame(bare));
    expect(result.code).toBe(3);
    expect(result.message).toContain('kit not installed');
    expect(existsSync(join(bare, 'dist'))).toBe(false);
  });

  it('exits 4 when game.json is missing, broken or not valid', async () => {
    const broken = await exitCodeOf(buildGame(project('{')));
    expect(broken.code).toBe(4);
    const game = template();
    game.hero.jump = 5000;
    const invalid = await exitCodeOf(buildGame(project(game)));
    expect(invalid.code).toBe(4);
    expect(invalid.message).toContain('game.json is not right:');
    expect(invalid.message).toContain('hero.jump');
    const gone = project(template());
    rmSync(join(gone, 'game.json'));
    expect((await exitCodeOf(buildGame(gone))).code).toBe(4);
  });

  it('exits 5 when rules.js is not allowed or does not parse (K14)', async () => {
    const banned = await exitCodeOf(buildGame(project(template(), { rules: 'export function tick() { fetch("x"); }' })));
    expect(banned).toEqual({ code: 5, message: 'rules.js is not allowed: it uses "fetch"' });
    const syntax = await exitCodeOf(buildGame(project(template(), { rules: 'export function tick( {' })));
    expect(syntax.code).toBe(5);
  });

  it('exits 6 when a listed package cannot be bundled', async () => {
    const game = template();
    game.packages = ['tiny-helper'];
    const result = await exitCodeOf(buildGame(project(game)));
    expect(result.code).toBe(6);
  });

  it('exits 9 for a drawing or sound that is missing, the wrong kind or too big', async () => {
    const game = template();
    game.hero.shape = 'drawing';
    game.hero.drawing = 'drawings/dragon.png';
    const missing = await exitCodeOf(buildGame(project(game)));
    expect(missing).toEqual({ code: 9, message: 'drawing missing: drawings/dragon.png' });

    const notPng = await exitCodeOf(buildGame(project(game, { files: { 'drawings/dragon.png': 'hello' } })));
    expect(notPng).toEqual({ code: 9, message: 'drawing is not a PNG: drawings/dragon.png' });

    const big = new Uint8Array(300 * 1024);
    big.set(PNG_BYTES);
    const tooBig = await exitCodeOf(buildGame(project(game, { files: { 'drawings/dragon.png': big } })));
    expect(tooBig).toEqual({ code: 9, message: 'drawing too big: drawings/dragon.png (300 KiB, limit 256 KiB)' });

    const loud = template();
    loud.sounds = { jump: 'sounds/jump.wav' };
    expect((await exitCodeOf(buildGame(project(loud)))).message).toBe('sound missing: sounds/jump.wav');
    const notWav = await exitCodeOf(buildGame(project(loud, { files: { 'sounds/jump.wav': 'hello hello hello' } })));
    expect(notWav).toEqual({ code: 9, message: 'sound is not a WAV: sounds/jump.wav' });
  });

  it('escapes the title', async () => {
    const game = template();
    game.text.title = 'Cats <3 & "dogs"';
    const titled = project(game);
    await buildGame(titled);
    const html = readFileSync(join(titled, 'dist', 'index.html'), 'utf8');
    expect(html).toContain('<title>Cats &lt;3 &amp; &quot;dogs&quot;</title>');
    expect(unpackPlayable(html).game.text.title).toBe('Cats <3 & "dogs"');
  });
});

describe('packPlayable and unpackPlayable', () => {
  it('packs one self-contained page that starts and plays (K19)', async () => {
    const dir = project(template());
    await buildGame(dir);
    const bytes = await packPlayable(dir);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeLessThan(2_097_152);
    const html = new TextDecoder().decode(bytes);
    expect(html).not.toMatch(/<[a-z][^<>]*\ssrc\s*=/i);
    expect(html).not.toContain('<script src');

    const page = loadPage(html);
    const states = (): any[] => page.messages.filter((m) => m.type === 'sandpit:state');
    expect(states()).toEqual([{ type: 'sandpit:state', score: 0, lives: 3, won: false, lost: false }]);

    // Half a second of title, then the game runs. Hold right and the hero reaches a coin and the enemy.
    page.frames(40);
    page.fire('keydown', { code: 'ArrowRight' });
    page.frames(400);
    page.fire('keyup', { code: 'ArrowRight' });
    page.frames(70);
    expect(page.drawCalls()).toBeGreaterThan(100);
    expect(states().length).toBeGreaterThan(1);
    expect(states().every((m) => m.error === undefined)).toBe(true);
    const keys = page.messages.filter((m) => m.type === 'sandpit:keys').flatMap((m) => m.keys);
    expect(keys[0]).toMatchObject({ key: 'right', down: true });
    expect(keys.some((k: any) => k.key === 'right' && k.down === false)).toBe(true);
    for (const k of keys) expect(typeof k.t).toBe('number');
  });

  it('takes messages only from the page around it', async () => {
    const dir = project(template());
    await buildGame(dir);
    const page = loadPage(new TextDecoder().decode(await packPlayable(dir)));
    page.frames(40);
    const before = page.messages.length;
    page.fire('message', { source: {}, data: { type: 'sandpit:reset' } });
    expect(page.messages.length).toBe(before);
  });

  it('shows the stopped state when rules.js throws in the browser', async () => {
    const rules = 'export function tick(state) { if (state.time > 0.2) throw new Error("boom"); }';
    const dir = project(template(), { rules });
    await buildGame(dir);
    const page = loadPage(new TextDecoder().decode(await packPlayable(dir)));
    page.frames(120);
    const last = page.messages.filter((m) => m.type === 'sandpit:state').pop();
    expect(last).toMatchObject({ type: 'sandpit:state', error: true });
  });

  it('hides the banned names from rules.js in the bundle and bundles listed packages', async () => {
    const game = template();
    game.packages = ['tiny-helper'];
    // The static check is what stops these words; this file gets past it by building the names.
    const rules = [
      'export function setup(state, api) {',
      '  state.score = api.use("tiny-helper").double(21);',
      '  state.vars.r = Math.random();',
      '}',
      'export function tick(state) {',
      '  state.lives = typeof Date === "undefined" && typeof Math.floor === "function" && state.vars.r < 1 ? 5 : 1;',
      '}',
    ].join('\n');
    const dir = project(game, { rules, files: TINY_PACKAGE });
    await buildGame(dir);
    expect((await playtest(dir)).works).toBe(true);
    const page = loadPage(new TextDecoder().decode(await packPlayable(dir)));
    page.frames(60);
    const states = page.messages.filter((m) => m.type === 'sandpit:state');
    expect(states[0]).toMatchObject({ score: 42 });
    expect(states[states.length - 1]).toMatchObject({ score: 42, lives: 5 });
  });

  it('round-trips the game, rules.js, a drawing and a sound (K19b)', async () => {
    const game = template();
    game.things.push({
      id: 'art', kind: 'decor', shape: 'drawing', color: 'pink', x: 300, y: 100, w: 64, h: 64,
      drawing: 'drawings/dragon.png',
    });
    game.sounds = { jump: 'sounds/jump.wav' };
    game.text.win = 'You </script> win <b>!';
    const rules = '// a note with </script> in it\nexport function tick(state) { state.vars.t = "<x>"; }\n';
    const wav = wavBytes();
    const dir = project(game, { rules, files: { 'drawings/dragon.png': PNG_BYTES, 'sounds/jump.wav': wav } });
    await buildGame(dir);
    const packed = await packPlayable(dir);
    const out = unpackPlayable(packed);
    const expected = validateGame(JSON.parse(readFileSync(join(dir, 'game.json'), 'utf8')));
    expect(expected.ok).toBe(true);
    if (expected.ok) expect(out.game).toEqual(expected.game);
    expect(out.rules).toBe(rules);
    expect(Object.keys(out.drawings)).toEqual(['dragon.png']);
    expect([...(out.drawings['dragon.png'] ?? [])]).toEqual([...PNG_BYTES]);
    expect([...(out.sounds['jump.wav'] ?? [])]).toEqual([...wav]);

    // The same from the unpacked build page, and through the schema entry.
    const fromPage = unpackFromSchema(readFileSync(join(dir, 'dist', 'index.html'), 'utf8'));
    expect(fromPage.game).toEqual(out.game);
    expect(fromPage.rules).toBe(rules);

    // The packed page still runs with those awkward strings in it.
    const page = loadPage(new TextDecoder().decode(packed));
    page.frames(60);
    expect(page.messages.filter((m) => m.type === 'sandpit:state' && m.error).length).toBe(0);
  });

  it('leaves rules out when the game has none', async () => {
    const dir = project(template());
    await buildGame(dir);
    const out = unpackPlayable(await packPlayable(dir));
    expect('rules' in out).toBe(false);
    expect(out.drawings).toEqual({});
  });

  it('throws not-built, too-big and no-source', async () => {
    const dir = project(template());
    await expect(packPlayable(dir)).rejects.toMatchObject({ name: 'PackError', code: 'not-built' });
    await buildGame(dir);
    writeFileSync(join(dir, 'dist', 'game.js'), `// ${'x'.repeat(2_100_000)}`);
    await expect(packPlayable(dir)).rejects.toMatchObject({ code: 'too-big' });
    expect(() => unpackPlayable('<html></html>')).toThrow(PackError);
    try {
      unpackPlayable(new TextEncoder().encode('<html></html>'));
    } catch (err) {
      expect((err as PackError).code).toBe('no-source');
    }
    const bad = '<script type="application/json" id="sandpit-source">{"game":{"version":1}}</script>';
    expect(() => unpackPlayable(bad)).toThrow(PackError);
  });
});
