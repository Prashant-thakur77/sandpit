import { afterAll, describe, expect, it } from 'vitest';
import {
  RulesLoadError, RulesTimeout, checkRules, compileRules, confinedHost, createSim, playtest, wallBudget,
} from '../src/index.js';
import { TINY_PACKAGE, cleanTemp, project, template, tempDir, valid } from './helpers.js';

afterAll(cleanTemp);

const idle = { left: false, right: false, jump: false };

async function confinedSim(source: string, wallMs = 2000) {
  const compiled = await compileRules(tempDir(), source, []);
  return createSim(valid(template()), confinedHost(compiled, wallBudget(wallMs)), 1);
}

describe('checkRules', () => {
  it('allows a plain tick', () => {
    expect(checkRules('export function tick(state, input, dt, api) { state.vars.n = 1; }')).toEqual([]);
  });

  it('names fetch and nothing else (K14)', () => {
    expect(checkRules('export function tick() { fetch("http://example.com"); }')).toEqual(['it uses "fetch"']);
  });

  it('refuses every banned word', () => {
    for (const word of [
      'import', 'require', 'process', 'globalThis', 'window', 'document', 'fetch', 'XMLHttpRequest',
      'WebSocket', 'eval', 'Function', 'setTimeout', 'setInterval', 'localStorage',
    ]) {
      const errors = checkRules(`export function tick() { return ${word}; }`);
      expect(errors, word).toEqual([`it uses "${word}"`]);
    }
  });

  it('does not mind banned words in comments and strings', () => {
    const source = [
      '// fetch the process from the window',
      '/* require("fs") */',
      'export function tick(state) {',
      '  state.vars.a = "document";',
      "  state.vars.b = 'eval \\' fetch';",
      '  state.vars.c = `window ${state.score} process`;',
      '  state.vars.processing = 1;',
      '}',
    ].join('\n');
    expect(checkRules(source)).toEqual([]);
  });

  it('still sees banned words inside a template expression', () => {
    expect(checkRules('export function tick(s) { s.vars.a = `x ${fetch("y")} z`; }')).toEqual(['it uses "fetch"']);
  });

  it('needs export function tick', () => {
    expect(checkRules('export function setup() {}')).toEqual(['it needs "export function tick"']);
    expect(checkRules('// export function tick() {}')).toEqual(['it needs "export function tick"']);
  });

  it('refuses a file over 64 KiB', () => {
    const big = `export function tick() {}\n// ${'x'.repeat(64 * 1024)}`;
    expect(checkRules(big)).toEqual(['it is bigger than 64 KiB']);
  });
});

describe('confinement in the play-test', () => {
  it('gives rules.js no process, require, fetch or other Node things', async () => {
    const sim = await confinedSim(`
      export function setup(state) {
        state.vars.process = typeof process;
        state.vars.require = typeof require;
        state.vars.fetch = typeof fetch;
        state.vars.global = typeof global;
        state.vars.Buffer = typeof Buffer;
        state.vars.setTimeout = typeof setTimeout;
        state.vars.Date = typeof Date;
        state.vars.math = typeof Math.sqrt;
      }
      export function tick() {}
    `);
    expect(sim.state.vars).toEqual({
      process: 'undefined',
      require: 'undefined',
      fetch: 'undefined',
      global: 'undefined',
      Buffer: 'undefined',
      setTimeout: 'undefined',
      Date: 'undefined',
      math: 'function',
    });
  });

  it('does not let rules.js reach Node through the objects it is given', async () => {
    const sim = await confinedSim(`
      function attempt(get) {
        try {
          const make = get().constructor.constructor;
          return make('return typeof process')();
        } catch (e) {
          return 'blocked';
        }
      }
      export function setup(state, api) {
        state.vars.viaState = attempt(() => state);
        state.vars.viaThings = attempt(() => state.things);
        state.vars.viaApi = attempt(() => api.spawn);
        state.vars.viaUse = attempt(() => api.use);
        state.vars.viaError = attempt(() => { try { api.spawn({}); } catch (e) { return e; } return {}; });
        state.vars.viaUseError = attempt(() => { try { api.use('x'); } catch (e) { return e; } return {}; });
      }
      export function tick(state, input, dt, api) {
        if (state.vars.viaInput) return;
        state.vars.viaInput = attempt(() => input);
      }
    `);
    sim.step(idle);
    for (const [name, value] of Object.entries(sim.state.vars)) {
      expect(['blocked', 'undefined'], name).toContain(value);
    }
    expect(Object.keys(sim.state.vars)).toHaveLength(7);
  });

  it('runs the same rules the same way and seeds Math.random', async () => {
    const source = 'export function tick(state, input, dt, api) { state.vars.a = api.random(); state.vars.b = Math.random(); }';
    const a = await confinedSim(source);
    const b = await confinedSim(source);
    const hashes = (sim: typeof a): string[] => {
      const out: string[] = [];
      for (let i = 0; i < 50; i += 1) {
        sim.step(idle);
        out.push(sim.hash());
      }
      return out;
    };
    expect(hashes(a)).toEqual(hashes(b));
    expect(a.state.vars['a']).not.toBe(a.state.vars['b']);
  });

  it('lets rules.js spawn, remove and say through the api', async () => {
    const sim = await confinedSim(`
      export function setup(state, api) {
        api.spawn({ id: 'extra', kind: 'decor', shape: 'star', color: 'white', x: 10, y: 10, w: 8, h: 8 });
        api.remove('c1');
        api.say('hello');
        try { api.spawn({ id: 'bad' }); } catch (e) { state.vars.refused = e.message; }
      }
      export function tick() {}
    `);
    expect(sim.state.things.some((t) => t.id === 'extra')).toBe(true);
    expect(sim.state.things.some((t) => t.id === 'c1')).toBe(false);
    expect(sim.state.said).toBe('hello');
    expect(String(sim.state.vars['refused'])).toContain('spawn');
  });

  it('stops an endless loop in tick at the wall limit', async () => {
    const sim = await confinedSim('export function tick() { while (true) {} }', 200);
    const started = Date.now();
    expect(() => sim.step(idle)).toThrow(RulesTimeout);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('stops an endless loop while the file loads', async () => {
    const compiled = await compileRules(tempDir(), 'while (true) {}\nexport function tick() {}', []);
    expect(() => confinedHost(compiled, wallBudget(200))).toThrow(RulesTimeout);
  });

  it('reports a file that does not load', async () => {
    await expect(compileRules(tempDir(), 'export function tick( {', [])).rejects.toBeInstanceOf(RulesLoadError);
    const compiled = await compileRules(tempDir(), 'export function tick() {}\nthrow new Error("no good");', []);
    expect(() => confinedHost(compiled, wallBudget(1000))).toThrow(/no good/);
  });
});

describe('rules.js verdicts', () => {
  it('gives rules-error for an endless loop, inside the wall limit', async () => {
    const dir = project(template(), { rules: 'export function tick() { while (true) {} }' });
    const started = Date.now();
    const verdict = await playtest(dir, { wallMs: 400 });
    expect(verdict.works).toBe(false);
    expect(verdict.reason).toBe('rules-error');
    expect(verdict.detail).toContain('took too long');
    expect(Date.now() - started).toBeLessThan(7000);
  });

  it('gives rules-error for a banned word, a syntax error and a throw while loading', async () => {
    const banned = await playtest(project(template(), { rules: 'export function tick() { fetch("x"); }' }));
    expect(banned.reason).toBe('rules-error');
    expect(banned.detail).toContain('fetch');

    const syntax = await playtest(project(template(), { rules: 'export function tick( {' }));
    expect(syntax.reason).toBe('rules-error');

    const throws = await playtest(project(template(), { rules: 'export function tick() {}\nthrow new Error("at load");' }));
    expect(throws.reason).toBe('rules-error');
    expect(throws.detail).toContain('at load');
  });

  it('loads a listed package from the project and gives rules-error when it is missing', async () => {
    const game = template();
    game.packages = ['tiny-helper'];
    const rules = [
      'export function setup(state, api) { state.vars.four = api.use("tiny-helper").double(2); }',
      'export function tick(state) { if (state.vars.four !== 4) throw new Error("package did not work"); }',
    ].join('\n');
    const withPackage = await playtest(project(game, { rules, files: TINY_PACKAGE }));
    expect(withPackage.reason).toBe('not-built');
    expect(withPackage.checkedBuild).toBe(true);

    const without = await playtest(project(game, { rules }));
    expect(without.reason).toBe('rules-error');
    expect(without.detail).toContain('tiny-helper');
  });
});
