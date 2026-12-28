// The builder loop: one change to the game, made by a model through three tools.
// Source: hackathon/specs/builder.md section 4.5 and contracts.md section 6 with addendum 12.
// The pit enforces every limit here; the prompt only describes them. Whether the change is
// done is decided by the build's exit code and the play-test verdict, never by the model.
import { lstat, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Model } from '@sandpit/connectors';
import {
  COLOR_NAMES, DEFAULT_REGISTRY_HOST, MAX_FILE_BYTES, MAX_NPM_INSTALLS, MAX_OUTPUT_BYTES, MAX_TOOL_CALLS, SHAPES,
  allowList, blockedHost, blockedMessage, causeOfVerdict, checkFilterDeep, classifyRun, hostOf, hostsNamed, notAllowed, cost, createMeter, filterOk, line, mayRead, mayWrite,
  nextStep, quickPrompt, stepText, toolStep,
} from '@sandpit/core';
import type { Budget, ErrorCode, Game, PlaytestVerdict, PriceTable } from '@sandpit/core';
import { checkRules, validateGame } from '@sandpit/kit/schema';
import { commitDot, run } from './exec.js';
import type { Env } from './exec.js';
import { readBuild, readPlaytest, sandpitBuild, sandpitPlaytest } from './sandpit.js';

export interface BuildRequest {
  sentence: string;
  dotId: number;
  budget: Budget;
  notebookWords: string[];
}

export type DoneReason = ErrorCode;

export type BuildEvent =
  | { type: 'step'; text: string }
  | { type: 'tool'; name: string; ms: number }
  /** A `run` step could not reach a host the policy does not allow. The Line asks the grown-up. */
  | { type: 'blocked'; host: string }
  | {
    type: 'done'; ok: boolean; turns: number; seconds: number; usd: number; summary: string;
    /** Why it did not finish, as a code of core childwords. Absent when ok. */
    reason?: DoneReason;
    /** False when a turn's price was not known, so `usd` is a share of the budget and not a measured cost. */
    measured: boolean;
    /** The commit made for the dot. Null when nothing was committed. */
    commit: string | null;
  };
export type DoneEvent = Extract<BuildEvent, { type: 'done' }>;

export interface BuilderDeps {
  model: Model;
  /** The model id for the loop (SANDPIT_MODEL_BUILDER). */
  modelId: string;
  /** The game folder, `$HOME/game`. Every path and command stays inside it. */
  gameDir: string;
  /** The environment child programs get (PATH, HOME, npm prefix). */
  env: Env;
  emit: (event: BuildEvent) => void;
  /** Milliseconds. Default Date.now. */
  now?: () => number;
  /** Price table, for tests. Default: core data. */
  prices?: PriceTable;
}

export const MAX_TOKENS = 4096;
export const SUMMARY_MAX = 80;
export const TOOL_NAMES = ['read_file', 'write_file', 'run'] as const;

export const TOOLS: readonly unknown[] = [
  {
    name: 'read_file',
    description: 'Read one file of the game project. The path is relative to the game folder.',
    input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
  {
    name: 'write_file',
    description: 'Write game.json, rules.js or a script under tools/ (tools/<name>.mjs). game.json and rules.js are checked first; a file that fails the check is not written and the errors come back.',
    input_schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
  },
  {
    name: 'run',
    description: 'Run one allowed command in the game folder: "sandpit build", "sandpit playtest --json", "npm install <pkg>", "npm uninstall <pkg>", "node tools/<name>.mjs", "ls [path]", "cat <path>", "git status", "git diff". Anything else answers "not allowed".',
    input_schema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
  },
];

/** The settings table, as the quick path words it, so the two prompts cannot drift apart. */
function settingsText(): string {
  const all = quickPrompt('', null as unknown as Game, false, []).system.split('\n');
  const from = all.indexOf('The settings:');
  const to = all.findIndex((l) => l.startsWith('You answer with a JSON Patch'));
  if (from < 0 || to <= from) return `The shapes: ${SHAPES.join(', ')}. The colours: ${COLOR_NAMES.join(', ')}.`;
  return all.slice(from + 1, to).join('\n');
}

export function systemPrompt(req: Pick<BuildRequest, 'budget' | 'notebookWords'>): string {
  const words = req.notebookWords.filter((w) => filterOk(w)).slice(0, 60).join(', ') || 'none';
  return [
    "You are building one change to a child's game on a small computer. You work only through the three tools. Make the one change the sentence asks for and nothing else.",
    'The project is one folder. game.json holds the settings:',
    settingsText(),
    'game.json may also hold "sounds" (jump, coin, hurt, win, lose, each a path sounds/<file>.wav) and "packages" (names rules.js may use).',
    'rules.js is optional and holds behaviour that settings cannot express. Its contract: `export function tick(state, input, dt, api) {}` and optional `export function setup(state, api) {}`.',
    'state has hero, things, score, lives, time, won, lost and vars (a free object). input has left, right, jump. api has spawn(thing), remove(id), say(text), random() and use(name) for a package listed in game.json packages.',
    'rules.js must not use: import, require, process, globalThis, window, document, fetch, XMLHttpRequest, WebSocket, eval, Function, setTimeout, setInterval, localStorage.',
    'You may write a small script as tools/<name>.mjs and run it with `node tools/<name>.mjs`, for example to make a WAV file under sounds/. You may `npm install <pkg>` at most twice.',
    'Prefer changing game.json. Write rules.js only for behaviour settings cannot express. Keep what already works.',
    'After every write run `sandpit build`, then `sandpit playtest --json`. You are done when the build passes and the play-test says works true. If the play-test fails, read its reason and fix it.',
    `You have at most ${req.budget.turns} turns and ${Math.floor(req.budget.seconds)} seconds. If you cannot finish, leave the files in their last working state.`,
    `Never write a real person's name, an address, a school or anything about the child. Names for things in the game come from the sentence or from this list: ${words}.`,
    'When you are done, reply with one short sentence a child of 8 can read that says what changed.',
  ].join('\n');
}

interface ToolUse { id: string; name: string; input: Record<string, unknown> }
interface ToolOutcome {
  content: string;
  /** The tool ran and reported a problem. */
  error: boolean;
  /** The call was not allowed; nothing ran. */
  refused: boolean;
  ms: number;
}

function toolUses(content: readonly unknown[]): ToolUse[] {
  const out: ToolUse[] = [];
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue;
    const b = block as Record<string, unknown>;
    if (b.type !== 'tool_use' || typeof b.id !== 'string' || typeof b.name !== 'string') continue;
    const input = typeof b.input === 'object' && b.input !== null && !Array.isArray(b.input) ? (b.input as Record<string, unknown>) : {};
    out.push({ id: b.id, name: b.name, input });
  }
  return out;
}

function textOf(content: readonly unknown[]): string {
  const parts: string[] = [];
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue;
    const b = block as Record<string, unknown>;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  return parts.join(' ').replace(/\s+/gu, ' ').trim();
}

function cut(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, 'utf8');
  return bytes.length <= maxBytes ? text : `${bytes.subarray(0, maxBytes).toString('utf8')}\n(cut)`;
}

/** The model's last text as the "what changed" line: cut to 80 characters, and replaced when empty or refused. */
export function builderSummary(text: string): string {
  const s = text.replace(/\s+/gu, ' ').trim().slice(0, SUMMARY_MAX).trim();
  return s === '' || !filterOk(s) ? line('default-summary') : s;
}

/** True when `path`, as it is on disk, is inside the game folder. Follows links, so a link cannot lead out. */
async function staysInside(gameDir: string, path: string): Promise<boolean> {
  try {
    const root = await realpath(gameDir);
    let at = resolve(gameDir, path);
    // The nearest part of the path that exists decides.
    for (;;) {
      try {
        const real = await realpath(at);
        return real === root || real.startsWith(root + sep);
      } catch {
        const up = dirname(at);
        if (up === at) return false;
        at = up;
      }
    }
  } catch {
    return false;
  }
}

/**
 * Runs the loop for one change and returns its `done` event (also sent through `emit`).
 * Never throws: every failure is a `done` with `ok: false` and a reason.
 */
export async function runBuilder(req: BuildRequest, deps: BuilderDeps): Promise<DoneEvent> {
  const now = deps.now ?? Date.now;
  const { gameDir, env, model } = deps;
  const meter = createMeter(req.budget);
  const started = now();
  let counted = started;
  let lastStep: string | null = null;
  let lastText = '';
  let toolCalls = 0;
  let npmInstalls = 0;
  // A counter that moves on with every thing that happens, to tell what ran after what.
  let tick = 0;
  let changedAt = 0;
  let builtAt = 0;
  let buildOk = false;
  let playedAt = 0;
  let playWorks = false;

  const step = (text: string): void => {
    const next = nextStep(lastStep, text);
    if (next === null) return;
    lastStep = next;
    deps.emit({ type: 'step', text: next });
  };
  const secondsLeft = (): number => Math.max(0, req.budget.seconds - (now() - started) / 1000);
  // Charges the meter for the time since the last charge.
  const lap = (): number => {
    const t = now();
    const seconds = Math.max(0, (t - counted) / 1000);
    counted = t;
    return seconds;
  };
  // With no price the spend is not known, so only turns and seconds can stop the loop.
  const over = (): 'budget-turns' | 'budget-seconds' | 'budget-usd' | null => {
    const reason = meter.over();
    return reason === 'budget-usd' && !meter.measured() ? null : reason;
  };
  const satisfied = (): boolean => buildOk && playWorks && builtAt > changedAt && playedAt > changedAt;

  const finish = async (ok: boolean, reason?: DoneReason): Promise<DoneEvent> => {
    let commit: string | null = null;
    if (ok) commit = await commitDot(gameDir, env, req.dotId, req.sentence);
    const used = meter.used();
    const done: DoneEvent = {
      type: 'done',
      ok,
      turns: used.turns,
      seconds: Math.round(used.seconds * 10) / 10,
      usd: used.usd,
      summary: ok ? builderSummary(lastText) : '',
      measured: meter.measured(),
      commit,
    };
    if (!ok && reason) done.reason = reason;
    deps.emit(done);
    return done;
  };

  async function readTool(input: Record<string, unknown>): Promise<Omit<ToolOutcome, 'ms'>> {
    const path = input.path;
    if (typeof path !== 'string') return { content: 'bad input: path must be text', error: true, refused: false };
    if (!mayRead(path) || !(await staysInside(gameDir, path))) return { content: 'not allowed', error: true, refused: true };
    const file = resolve(gameDir, path);
    try {
      const info = await stat(file);
      if (!info.isFile()) return { content: 'no such file', error: true, refused: false };
      if (info.size > MAX_FILE_BYTES) return { content: 'file too big', error: true, refused: false };
      return { content: await readFile(file, 'utf8'), error: false, refused: false };
    } catch {
      return { content: 'no such file', error: true, refused: false };
    }
  }

  async function writeTool(input: Record<string, unknown>): Promise<Omit<ToolOutcome, 'ms'>> {
    const { path, content } = input;
    if (typeof path !== 'string' || typeof content !== 'string') return { content: 'bad input: path and content must be text', error: true, refused: false };
    if (!mayWrite(path) || !(await staysInside(gameDir, path))) return { content: 'not allowed', error: true, refused: true };
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) return { content: 'content too big', error: true, refused: false };
    const file = resolve(gameDir, path);
    const name = file.slice(resolve(gameDir).length + 1);
    if (name === 'game.json') {
      let json: unknown;
      try { json = JSON.parse(content); } catch { return { content: 'game.json is not valid JSON', error: true, refused: false }; }
      const checked = validateGame(json);
      if (!checked.ok) return { content: checked.errors.join('\n'), error: true, refused: false };
      const filtered = checkFilterDeep(json);
      if (!filtered.ok) return { content: 'game.json holds a personal detail; leave it out', error: true, refused: false };
    } else if (name === 'rules.js') {
      const problems = checkRules(content);
      if (problems.length > 0) return { content: `rules.js is not allowed: ${problems.join(', ')}`, error: true, refused: false };
    }
    try {
      // A link is never written through.
      const there = await lstat(file).catch(() => null);
      if (there && !there.isFile()) return { content: 'not allowed', error: true, refused: true };
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    } catch (err) {
      const code = (err as { code?: string }).code ?? 'error';
      return { content: `could not write the file: ${code}`, error: true, refused: false };
    }
    tick += 1;
    changedAt = tick;
    return { content: 'written', error: false, refused: false };
  }

  /** The host the stand-in's list stops this step at, or null when the step may run. */
  async function standInBlock(kind: string, words: string[]): Promise<string | null> {
    const allowed = allowList(env.SANDPIT_ALLOWED_HOSTS);
    if (allowed === null) return null;
    if (kind === 'npm-install') return notAllowed([hostOf(env.npm_config_registry ?? '') ?? DEFAULT_REGISTRY_HOST], allowed);
    if (kind === 'node-tool') {
      const source = await readFile(join(gameDir, words[1] ?? ''), 'utf8').catch(() => '');
      return notAllowed(hostsNamed(source), allowed);
    }
    return null;
  }

  async function runTool(input: Record<string, unknown>): Promise<Omit<ToolOutcome, 'ms'>> {
    const command = input.command;
    if (typeof command !== 'string') return { content: 'bad input: command must be text', error: true, refused: false };
    const kind = classifyRun(command);
    if (!kind) return { content: 'not allowed', error: true, refused: true };
    const words = command.split(' ');
    const isInstall = kind.kind === 'npm-install';
    if (isInstall && npmInstalls >= MAX_NPM_INSTALLS) return { content: 'not allowed: npm install was already used twice for this change', error: true, refused: true };
    if (kind.kind === 'ls' || kind.kind === 'cat') {
      const target = words[1];
      if (target !== undefined && !(await staysInside(gameDir, target))) return { content: 'not allowed', error: true, refused: true };
    }
    const args = words.slice(1);
    if (isInstall || kind.kind === 'npm-uninstall') args.push('--ignore-scripts', '--no-audit', '--no-fund');
    if (isInstall) npmInstalls += 1;
    // A command ends at its own limit or when the seconds budget does, whichever comes sooner.
    const timeoutMs = Math.max(1, Math.min(kind.timeoutMs, Math.ceil(secondsLeft() * 1000)));
    // On a Sprite the egress policy blocks a host. The laptop stand-in has no policy, so the hosts a step
    // would reach are checked against SANDPIT_ALLOWED_HOSTS here, and a step that is not allowed fails the same way.
    const stopped = await standInBlock(kind.kind, words);
    const ran = stopped !== null
      ? { code: 1, stdout: '', stderr: `${blockedMessage(stopped)}\n`, ms: 0, timedOut: false, missing: false }
      : await run(words[0] ?? '', args, { cwd: gameDir, env, timeoutMs });
    tick += 1;
    let failed = ran.code !== 0 || ran.missing;
    if (kind.kind === 'build') {
      builtAt = tick;
      buildOk = readBuild(ran).ok;
      failed = !buildOk;
    } else if (kind.kind === 'playtest') {
      playedAt = tick;
      playWorks = readPlaytest(ran).works;
      failed = !playWorks;
    } else if (kind.kind === 'npm-install' || kind.kind === 'npm-uninstall' || kind.kind === 'node-tool') {
      changedAt = tick;
    }
    const said = ran.missing ? 'command not found' : ran.timedOut ? `timed out\n${ran.stdout}${ran.stderr}` : `${ran.stdout}${ran.stderr}`;
    // A step that failed because a host is blocked is told to the Line, which asks the grown-up.
    if (failed && (isInstall || kind.kind === 'node-tool')) {
      const host = blockedHost(said);
      if (host !== null) deps.emit({ type: 'blocked', host });
    }
    return { content: cut(`exit ${ran.code}\n${said}`.trim(), MAX_OUTPUT_BYTES), error: failed, refused: false };
  }

  async function callTool(use: ToolUse): Promise<ToolOutcome> {
    const t0 = now();
    let out: Omit<ToolOutcome, 'ms'>;
    if (toolCalls >= MAX_TOOL_CALLS) out = { content: `not allowed: at most ${MAX_TOOL_CALLS} tool calls for one change`, error: true, refused: true };
    else {
      toolCalls += 1;
      try {
        if (use.name === 'read_file') out = await readTool(use.input);
        else if (use.name === 'write_file') out = await writeTool(use.input);
        else if (use.name === 'run') out = await runTool(use.input);
        else out = { content: 'not allowed', error: true, refused: true };
      } catch {
        out = { content: 'the tool failed', error: true, refused: false };
      }
    }
    return { ...out, ms: Math.max(0, Math.round(now() - t0)) };
  }

  // Loop step 4: the pit runs the build and the play-test itself, once.
  async function checkItself(): Promise<DoneEvent> {
    const buildLimit = Math.max(1000, Math.min(30_000, Math.ceil(secondsLeft() * 1000)));
    const built = await sandpitBuild(gameDir, env, buildLimit);
    deps.emit({ type: 'tool', name: 'run', ms: built.ms });
    step(stepText({ kind: 'tool', name: 'run', arg: 'sandpit build', failed: !built.ok }));
    let verdict: PlaytestVerdict | null = null;
    if (built.ok) {
      verdict = await sandpitPlaytest(gameDir, env);
      deps.emit({ type: 'tool', name: 'run', ms: verdict.ms });
      step(stepText({ kind: 'tool', name: 'run', arg: 'sandpit playtest --json', failed: !verdict.works }));
    }
    meter.wait(lap());
    if (!built.ok) return finish(false, built.cause ?? 'not-built');
    if (verdict && verdict.works) return finish(true);
    return finish(false, (verdict ? causeOfVerdict(verdict)?.code : null) ?? 'not-built');
  }

  try {
    if (!model.available()) return await finish(false, 'no-model');
    step(stepText({ kind: 'phase', name: 'builder-start' }));

    const system = systemPrompt(req);
    const messages: unknown[] = [{
      role: 'user',
      content: `The sentence: ${JSON.stringify(req.sentence)}\nStart by reading game.json.`,
    }];

    for (;;) {
      meter.wait(lap());
      const spent = over();
      if (spent) return await finish(false, spent);
      if (toolCalls >= MAX_TOOL_CALLS) return await finish(false, 'budget-turns');

      let answer: Awaited<ReturnType<Model['message']>>;
      try {
        answer = await model.message({
          model: deps.modelId,
          system,
          messages,
          tools: [...TOOLS],
          max_tokens: MAX_TOKENS,
          timeoutMs: Math.max(1000, Math.ceil(secondsLeft() * 1000)),
          retry: false,
        });
      } catch {
        meter.turn(lap(), null);
        return await finish(false, over() === 'budget-seconds' ? 'budget-seconds' : 'model-failed');
      }
      const turnCost = cost(deps.modelId, answer.usage, deps.prices);
      const text = textOf(answer.content);
      if (text !== '') lastText = text;
      const uses = toolUses(answer.content);

      if (uses.length === 0) {
        meter.turn(lap(), turnCost);
        if (satisfied()) return await finish(true);
        return await checkItself();
      }

      const results: unknown[] = [];
      for (const use of uses) {
        const out = await callTool(use);
        deps.emit({ type: 'tool', name: use.name, ms: out.ms });
        step(toolStep(use.name, use.input, { error: out.error && !out.refused, refused: out.refused }));
        const block: Record<string, unknown> = { type: 'tool_result', tool_use_id: use.id, content: out.content };
        if (out.error) block.is_error = true;
        results.push(block);
      }
      meter.turn(lap(), turnCost);
      if (satisfied()) return await finish(true);
      messages.push({ role: 'assistant', content: answer.content }, { role: 'user', content: results });
    }
  } catch {
    return finish(false, 'model-failed');
  }
}

/** The answer of `/build` when the pit has no model: nothing ran. */
export function noModelDone(): DoneEvent {
  return { type: 'done', ok: false, turns: 0, seconds: 0, usd: 0, summary: '', reason: 'no-model', measured: true, commit: null };
}
