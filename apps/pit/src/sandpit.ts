// The sandpit command as the pit uses it: `sandpit build` and `sandpit playtest --json`,
// each run as a separate program found on PATH, and their answers read in plain code.
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ErrorCode, KeyScript, PlaytestCheck, PlaytestVerdict, VerdictReason } from '@sandpit/core';
import { lastJsonLine, run } from './exec.js';
import type { Env, Ran } from './exec.js';

export const BUILD_TIMEOUT_MS = 30_000;
export const PLAYTEST_TIMEOUT_MS = 20_000;
/** The detail the Line reads to pick the "a tool on the computer is broken" row. */
export const TOOL_MISSING = 'sandpit tool missing';

const REASONS: readonly VerdictReason[] = [
  'ok', 'no-game', 'bad-settings', 'rules-error', 'threw', 'hero-stuck', 'nothing-changed', 'not-built',
  'nothing-to-see', 'no-score', 'cannot-win', 'falls-forever',
];

/** The list of what the play-test checked and saw, kept short and to plain fields. Anything else is dropped. */
export function readChecks(value: unknown): PlaytestCheck[] {
  if (!Array.isArray(value)) return [];
  const out: PlaytestCheck[] = [];
  for (const item of value.slice(0, 30)) {
    if (typeof item !== 'object' || item === null) continue;
    const c = item as Record<string, unknown>;
    if (typeof c.name !== 'string' || typeof c.seen !== 'string' || typeof c.ok !== 'boolean') continue;
    out.push({ id: typeof c.id === 'string' ? c.id.slice(0, 40) : '', name: c.name.slice(0, 120), seen: c.seen.slice(0, 200), ok: c.ok, decides: c.decides === true });
  }
  return out;
}

export interface BuildOutcome {
  ok: boolean;
  ms: number;
  code: number;
  /** One line per problem, from the tool's own output. */
  errors: string[];
  /** Which failure this is, in the terms of core childwords. Null when the build passed. */
  cause: ErrorCode | null;
  output: string;
}

// The command finds the game through the settings file, so it can still answer when the folder is gone.
function startDir(gameDir: string): string {
  return existsSync(gameDir) ? gameDir : dirname(gameDir);
}

function lines(text: string, max = 8): string[] {
  return text.split('\n').map((l) => l.trim()).filter((l) => l !== '').slice(0, max).map((l) => l.slice(0, 300));
}

/** Reads what `sandpit build` did. Exit codes are in specs/kit.md 4.7. */
export function readBuild(ran: Ran): BuildOutcome {
  const output = `${ran.stdout}${ran.stderr}`;
  const base = { ms: ran.ms, code: ran.code, output };
  if (ran.timedOut) return { ...base, ok: false, errors: ['the build took too long'], cause: 'not-built' };
  if (!ran.missing && ran.code === 0 && /^built /mu.test(ran.stdout)) return { ...base, ok: true, errors: [], cause: null };
  const said = lines(ran.stderr);
  if (!ran.missing) {
    if (ran.code === 3) return { ...base, ok: false, errors: ['kit not installed'], cause: 'kit-missing' };
    if (ran.code === 4) {
      const errors = said.filter((l) => l !== 'game.json is not right:');
      return { ...base, ok: false, errors: errors.length > 0 ? errors : ['game.json is not right'], cause: 'bad-settings' };
    }
    if (ran.code === 5) return { ...base, ok: false, errors: said.length > 0 ? said : ['rules.js is not allowed'], cause: 'rules-error' };
    if (ran.code === 6 || ran.code === 9) return { ...base, ok: false, errors: said.length > 0 ? said : ['the build failed'], cause: 'not-built' };
    if (ran.code === 8) return { ...base, ok: false, errors: said.length > 0 ? said : ['settings file is missing or broken'], cause: 'tool-broken' };
  }
  return { ...base, ok: false, errors: [TOOL_MISSING, ...said.slice(0, 4)], cause: 'tool-broken' };
}

export async function sandpitBuild(gameDir: string, env: Env, timeoutMs = BUILD_TIMEOUT_MS): Promise<BuildOutcome> {
  return readBuild(await run('sandpit', ['build'], { cwd: startDir(gameDir), env, timeoutMs }));
}

function isVerdict(value: unknown): value is PlaytestVerdict {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.works === 'boolean' && typeof v.reason === 'string' && (REASONS as readonly string[]).includes(v.reason)
    && v.works === (v.reason === 'ok') && typeof v.movedPx === 'number' && typeof v.hashChanges === 'number';
}

/** Reads what `sandpit playtest --json` printed. A tool that gave no verdict is a verdict of its own: not working. */
export function readPlaytest(ran: Ran): PlaytestVerdict {
  const blank = { works: false, movedPx: 0, hashChanges: 0, ms: ran.ms, checkedBuild: false } as const;
  if (ran.timedOut) return { ...blank, reason: 'threw', detail: 'took too long' };
  const said = ran.missing ? null : lastJsonLine(ran.stdout);
  if (isVerdict(said) && (ran.code === 0) === said.works) {
    const verdict: PlaytestVerdict = {
      works: said.works,
      reason: said.reason,
      movedPx: said.movedPx,
      hashChanges: said.hashChanges,
      ms: typeof said.ms === 'number' ? said.ms : ran.ms,
      checkedBuild: said.checkedBuild === true,
    };
    if (typeof said.detail === 'string') verdict.detail = said.detail.slice(0, 500);
    const checks = readChecks(said.checks);
    if (checks.length > 0) verdict.checks = checks;
    return verdict;
  }
  return { ...blank, reason: 'threw', detail: TOOL_MISSING };
}

export async function sandpitPlaytest(gameDir: string, env: Env, opts: { keys?: KeyScript; timeoutMs?: number } = {}): Promise<PlaytestVerdict> {
  const args = ['playtest', '--json'];
  let scratch: string | null = null;
  try {
    if (opts.keys !== undefined) {
      scratch = await mkdtemp(join(tmpdir(), 'pit-keys-'));
      const file = join(scratch, 'keys.json');
      await writeFile(file, JSON.stringify(opts.keys));
      args.push('--keys', file);
    }
    return readPlaytest(await run('sandpit', args, { cwd: startDir(gameDir), env, timeoutMs: opts.timeoutMs ?? PLAYTEST_TIMEOUT_MS }));
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}
