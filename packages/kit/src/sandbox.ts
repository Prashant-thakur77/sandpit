// Runs rules.js for the play-test inside a bare node:vm context.
// The code sees its own state, input, dt and api, and nothing of Node.

import vm from 'node:vm';
import { transform, build } from 'esbuild';
import type { ApiBridge, RulesHost } from './sim.js';
import type { Input, SimState } from './types.js';

export class RulesTimeout extends Error {
  constructor() {
    super('took too long');
    this.name = 'RulesTimeout';
  }
}

export class RulesLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RulesLoadError';
  }
}

export interface CompiledRules {
  // rules.js as CommonJS, or null when the game has no rules.js.
  rules: string | null;
  // Each listed package, bundled to one CommonJS file.
  packages: Record<string, string>;
}

// Reads the message of anything thrown, including errors made inside the vm context.
export function messageOf(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const message = (err as { message: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return String(err);
}

function firstBuildError(err: unknown): string {
  const errors = (err as { errors?: { text?: string; location?: { line?: number } | null }[] }).errors;
  const first = errors?.[0];
  if (first?.text) return first.location?.line ? `${first.text} (line ${first.location.line})` : first.text;
  return messageOf(err);
}

// Turns rules.js into CommonJS text. Throws RulesLoadError on a syntax error.
export async function transformRules(source: string): Promise<string> {
  try {
    const out = await transform(source, { loader: 'js', format: 'cjs', target: 'es2020', sourcefile: 'rules.js' });
    return out.code;
  } catch (err) {
    throw new RulesLoadError(`rules.js does not load: ${firstBuildError(err)}`);
  }
}

// Bundles one installed package from the project's node_modules.
async function bundlePackage(dir: string, name: string): Promise<string> {
  try {
    const out = await build({
      stdin: { contents: `module.exports = require(${JSON.stringify(name)});`, resolveDir: dir, loader: 'js' },
      bundle: true,
      format: 'cjs',
      platform: 'browser',
      target: 'es2020',
      write: false,
      logLevel: 'silent',
    });
    const file = out.outputFiles[0];
    if (!file) throw new Error('nothing was bundled');
    return file.text;
  } catch {
    throw new RulesLoadError(`package ${name} is not installed`);
  }
}

export async function compileRules(dir: string, source: string | null, packages: string[]): Promise<CompiledRules> {
  const out: CompiledRules = { rules: null, packages: {} };
  for (const name of packages) out.packages[name] = await bundlePackage(dir, name);
  if (source !== null) out.rules = await transformRules(source);
  return out;
}

// This function's text runs inside the context. It must not use anything from outside itself.
const BOOT = `(function (h) {
  'use strict';
  var g = globalThis;
  var parse = JSON.parse, stringify = JSON.stringify, Err = Error, Str = String;
  var drop = ['eval', 'Function', 'WebAssembly', 'SharedArrayBuffer', 'Atomics', 'Date', 'FinalizationRegistry', 'WeakRef', 'console'];
  for (var i = 0; i < drop.length; i++) { try { delete g[drop[i]]; } catch (e) {} }
  var quiet = function () {};
  g.console = { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet };
  Math.random = function () { return h.random(); };
  var pkgs = Object.create(null);
  var rules = {};
  var state = null, input = null;
  var slot = { fn: null, name: '', dt: 0 };
  var api = {
    spawn: function (thing) { var refused = h.spawn(stringify(thing)); if (refused) throw new Err(refused); },
    remove: function (id) { h.remove(Str(id)); },
    say: function (text) { h.say(Str(text)); },
    random: function () { return h.random(); },
    use: function (name) {
      name = Str(name);
      if (!(name in pkgs)) throw new Err('package ' + name + ' is not listed in game.json');
      return pkgs[name];
    }
  };
  var load = function () { var m = { exports: {} }; slot.fn.call(m.exports, m, m.exports); return m.exports; };
  var run = function (op) {
    if (op === 0) { pkgs[slot.name] = load(); }
    else if (op === 1) {
      var out = load();
      if (!out || typeof out.tick !== 'function') throw new Err('rules.js needs "export function tick"');
      rules = out;
    }
    else if (op === 2) { if (typeof rules.setup === 'function') rules.setup(state, api); }
    else if (op === 3) { if (typeof rules.tick === 'function') rules.tick(state, input, slot.dt, api); }
  };
  Object.defineProperty(g, '__sandpit', { value: run, writable: false, configurable: false, enumerable: false });
  return {
    slot: slot,
    fresh: function (text) { return parse(text); },
    attach: function (s, i) { state = s; input = i; }
  };
})`;

interface Handle {
  slot: { fn: unknown; name: string; dt: number };
  fresh(text: string): unknown;
  attach(state: unknown, input: unknown): void;
}

export interface Budget {
  // Milliseconds left before the wall limit.
  remaining(): number;
}

export function wallBudget(ms: number): Budget {
  const end = performance.now() + ms;
  return { remaining: () => end - performance.now() };
}

// Makes a fresh context, loads the packages and rules.js into it, and returns the host for one sim.
// Throws RulesLoadError when something does not load and RulesTimeout on the wall limit.
export function confinedHost(compiled: CompiledRules, budget: Budget): RulesHost {
  const context = vm.createContext(Object.create(null) as object, {
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: 'afterEvaluate',
  });

  const run = (script: vm.Script): unknown => {
    const left = Math.floor(budget.remaining());
    if (left < 1) throw new RulesTimeout();
    try {
      return script.runInContext(context, { timeout: left });
    } catch (err) {
      if ((err as { code?: unknown } | null)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw new RulesTimeout();
      throw err;
    }
  };

  let bridge: ApiBridge | null = null;
  // The context only ever gets text and numbers back from these.
  const hostSide = {
    spawn(text: unknown): string | null {
      try {
        return bridge ? bridge.spawn(String(text)) : 'the game is not ready';
      } catch {
        return 'spawn failed';
      }
    },
    remove(id: unknown): void {
      try {
        bridge?.remove(String(id));
      } catch {
        // nothing to tell the rules
      }
    },
    say(text: unknown): void {
      try {
        bridge?.say(String(text));
      } catch {
        // nothing to tell the rules
      }
    },
    random(): number {
      try {
        return bridge ? bridge.random() : 0;
      } catch {
        return 0;
      }
    },
  };

  const boot = new vm.Script(BOOT, { filename: 'sandpit-boot.js' }).runInContext(context) as (h: unknown) => Handle;
  const handle = boot(hostSide);
  const ops = [0, 1, 2, 3].map((op) => new vm.Script(`__sandpit(${op})`, { filename: 'sandpit-call.js' }));
  const op = (n: number): void => {
    run(ops[n] as vm.Script);
  };

  const loadCode = (code: string, filename: string, strict: boolean): void => {
    const wrapped = `(function (module, exports) {${strict ? '"use strict";' : ''}\n${code}\n})`;
    handle.slot.fn = run(new vm.Script(wrapped, { filename }));
  };

  for (const [name, code] of Object.entries(compiled.packages)) {
    try {
      loadCode(code, `${name}.js`, false);
      handle.slot.name = name;
      op(0);
    } catch (err) {
      if (err instanceof RulesTimeout) throw err;
      throw new RulesLoadError(`package ${name} does not load: ${messageOf(err)}`);
    }
  }
  if (compiled.rules !== null) {
    try {
      loadCode(compiled.rules, 'rules.js', true);
      op(1);
    } catch (err) {
      if (err instanceof RulesTimeout) throw err;
      throw new RulesLoadError(`rules.js does not load: ${messageOf(err)}`);
    }
  }

  return {
    fresh<T>(value: T): T {
      return handle.fresh(JSON.stringify(value)) as T;
    },
    attach(state: SimState, input: Input, b: ApiBridge): void {
      bridge = b;
      handle.attach(state, input);
    },
    setup(): void {
      if (compiled.rules !== null) op(2);
    },
    tick(dt: number): void {
      if (compiled.rules === null) return;
      handle.slot.dt = dt;
      op(3);
    },
  };
}
