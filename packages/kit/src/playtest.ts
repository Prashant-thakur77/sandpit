// The play-test: ten simulated seconds in Node and one verdict in plain code.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { KeyScriptSchema, SettingsSchema, validateGame } from './gameschema.js';
import type { PitSettings } from './gameschema.js';
import { checkRules } from './rulescheck.js';
import {
  RulesLoadError, RulesTimeout, compileRules, confinedHost, messageOf, wallBudget,
} from './sandbox.js';
import type { Budget, CompiledRules } from './sandbox.js';
import { runChecks } from './checks.js';
import { createSim } from './sim.js';
import type { Game, Input, KeyScript, PlaytestCheck, PlaytestVerdict, VerdictReason } from './types.js';

export const STANDARD_STEPS = 600;
export const WALL_MS = 5000;

// The standard keys: right 2 s, jump, right 2 s, jump, left 1 s, jump, right 5 s.
export function standardInput(step: number): Input {
  return {
    left: step >= 240 && step < 300,
    right: step < 240 || step >= 300,
    jump: step === 120 || step === 121 || step === 240 || step === 241 || step === 300 || step === 301,
  };
}

export function stepOfKey(t: number): number {
  return Math.round((t * 60) / 1000);
}

export interface PlaytestOptions {
  // A recorded key script to run after the standard one.
  keys?: KeyScript;
  seed?: number;
  // Path of the settings file. When given it must hold valid settings; its seed is used unless seed is given.
  settingsFile?: string;
  // Wall limit for loading and running rules.js. Default 5000.
  wallMs?: number;
}

// Reads the settings file. Returns null when it is missing or broken.
export function readSettings(file: string): PitSettings | null {
  try {
    const parsed = SettingsSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

interface RunResult {
  moved: number;
  movedPx: number;
  hashChanges: number;
  error?: { timeout: boolean; detail: string };
}

function runStandard(game: Game, compiled: CompiledRules, seed: number, budget: Budget): RunResult {
  const out: RunResult = { moved: 0, movedPx: 0, hashChanges: 0 };
  let moved = 0;
  let step = -1;
  try {
    const sim = createSim(game, confinedHost(compiled, budget), seed);
    const startX = sim.state.hero.x;
    const startY = sim.state.hero.y;
    let last = sim.hash();
    for (step = 0; step < STANDARD_STEPS; step += 1) {
      sim.step(standardInput(step));
      const hero = sim.state.hero;
      moved = Math.max(moved, Math.abs(hero.x - startX), Math.abs(hero.y - startY));
      const now = sim.hash();
      if (now !== last) out.hashChanges += 1;
      last = now;
    }
  } catch (err) {
    out.error = describe(err, step, false);
  }
  out.moved = Number.isFinite(moved) ? moved : 0;
  out.movedPx = Math.round(out.moved);
  return out;
}

function runRecorded(game: Game, compiled: CompiledRules, seed: number, budget: Budget, keys: KeyScript): RunResult {
  const out: RunResult = { moved: 0, movedPx: 0, hashChanges: 0 };
  const events = keys
    .map((k, i) => ({ step: stepOfKey(k.t), key: k.key, down: k.down, i }))
    .sort((a, b) => a.step - b.step || a.i - b.i);
  const lastStep = events.length > 0 ? (events[events.length - 1]?.step ?? 0) : 0;
  const total = Math.min(3600, lastStep + 60);
  let step = -1;
  try {
    const sim = createSim(game, confinedHost(compiled, budget), seed);
    const held: Input = { left: false, right: false, jump: false };
    let next = 0;
    for (step = 0; step < total; step += 1) {
      while (next < events.length && (events[next]?.step ?? Infinity) <= step) {
        const ev = events[next];
        if (ev) held[ev.key] = ev.down;
        next += 1;
      }
      sim.step(held);
    }
  } catch (err) {
    out.error = describe(err, step, true);
  }
  return out;
}

function describe(err: unknown, step: number, recorded: boolean): { timeout: boolean; detail: string } {
  if (err instanceof RulesTimeout) return { timeout: true, detail: 'took too long' };
  const where = step < 0 ? 'setup' : 'tick';
  const tail = step < 0 ? (recorded ? ' (your keys)' : '') : ` (step ${step}${recorded ? ', your keys' : ''})`;
  if (err instanceof RulesLoadError) return { timeout: false, detail: `${err.message}${tail}` };
  return { timeout: false, detail: `rules.js ${where}: ${messageOf(err)}${tail}` };
}

function mtime(file: string): number | null {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

// Check 7: the built files are there and not older than the sources, and the project has its kit.
export function checkBuilt(dir: string): string | null {
  const sources: [string, number][] = [];
  for (const name of ['game.json', 'rules.js']) {
    const at = mtime(join(dir, name));
    if (at !== null) sources.push([name, at]);
  }
  for (const name of ['dist/index.html', 'dist/game.js']) {
    const at = mtime(join(dir, name));
    if (at === null) return name;
    for (const [source, sourceAt] of sources) {
      if (at < sourceAt) return `${name} is older than ${source}`;
    }
  }
  if (!existsSync(join(dir, 'node_modules', '@sandpit', 'kit', 'package.json'))) return 'kit not installed';
  return null;
}

export async function playtest(dir: string, opts: PlaytestOptions = {}): Promise<PlaytestVerdict> {
  const started = performance.now();
  let movedPx = 0;
  let hashChanges = 0;
  let checkedBuild = false;
  let checks: PlaytestCheck[] | undefined;
  const verdict = (reason: VerdictReason, detail?: string): PlaytestVerdict => {
    const v: PlaytestVerdict = {
      works: reason === 'ok',
      reason,
      movedPx,
      hashChanges,
      ms: Math.round(performance.now() - started),
      checkedBuild,
    };
    if (detail !== undefined) v.detail = detail;
    if (checks !== undefined) v.checks = checks;
    return v;
  };

  // 1. The folder and its game.json.
  let isDir = false;
  try {
    isDir = statSync(dir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) return verdict('no-game', dir);
  const gameFile = join(dir, 'game.json');
  if (!existsSync(gameFile)) return verdict('no-game', gameFile);

  // 2. Settings.
  let seed = opts.seed;
  if (opts.settingsFile !== undefined) {
    const settings = readSettings(opts.settingsFile);
    if (!settings) return verdict('bad-settings', 'settings file');
    if (seed === undefined) seed = settings.seed;
  }
  if (seed === undefined) seed = 1;
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(gameFile, 'utf8'));
  } catch {
    return verdict('bad-settings', 'game.json is not valid JSON');
  }
  const checked = validateGame(json);
  if (!checked.ok) return verdict('bad-settings', checked.errors[0] ?? 'game.json is not right');
  const game = checked.game;

  // 3. rules.js and the packages it may use.
  const budget = wallBudget(opts.wallMs ?? WALL_MS);
  const rulesFile = join(dir, 'rules.js');
  let source: string | null = null;
  if (existsSync(rulesFile)) {
    try {
      source = readFileSync(rulesFile, 'utf8');
    } catch (err) {
      return verdict('rules-error', `rules.js cannot be read: ${messageOf(err)}`);
    }
    const problems = checkRules(source);
    if (problems.length > 0) return verdict('rules-error', `rules.js is not allowed: ${problems[0]}`);
  }
  let compiled: CompiledRules;
  try {
    compiled = await compileRules(dir, source, game.packages ?? []);
    // Loading once here means a file that does not load is told apart from a step that throws.
    confinedHost(compiled, budget);
  } catch (err) {
    if (err instanceof RulesTimeout) return verdict('rules-error', 'rules.js took too long');
    return verdict('rules-error', messageOf(err));
  }

  // 4. The standard run, then the recorded keys on a fresh sim.
  const standard = runStandard(game, compiled, seed, budget);
  movedPx = standard.movedPx;
  hashChanges = standard.hashChanges;
  if (standard.error) {
    if (standard.error.timeout) return verdict('rules-error', 'rules.js took too long');
    return verdict('threw', standard.error.detail);
  }
  if (opts.keys !== undefined) {
    const keys = KeyScriptSchema.safeParse(opts.keys);
    if (!keys.success) return verdict('threw', 'your keys are not a key script');
    const recorded = runRecorded(game, compiled, seed, budget, keys.data);
    if (recorded.error) {
      if (recorded.error.timeout) return verdict('rules-error', 'rules.js took too long (your keys)');
      return verdict('threw', recorded.error.detail);
    }
  }

  // 5 and 6. Did the hero move, and did the game change?
  if (standard.moved < 8) return verdict('hero-stuck');
  if (hashChanges < 10) return verdict('nothing-changed');

  // 6b. The deeper checks: each mechanic, and a scripted player that tries to win.
  try {
    const result = runChecks(game, (g, s) => createSim(g, confinedHost(compiled, budget), s), seed, { hasRules: source !== null });
    checks = result.checks;
    if (result.fail) return verdict(result.fail.reason, result.fail.detail);
  } catch (err) {
    if (err instanceof RulesTimeout) return verdict('rules-error', 'rules.js took too long');
    return verdict('threw', describe(err, 0, false).detail);
  }

  // 7. The build.
  checkedBuild = true;
  const missing = checkBuilt(dir);
  if (missing !== null) return verdict('not-built', missing);

  return verdict('ok');
}
