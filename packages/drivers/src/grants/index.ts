// The grants driver: the SpriteDriver interface for a Line that runs on a Sprite and holds no token.
// It controls other Sprites with capability grants (service grants named sprite.restore,
// sprite.fork and so on, from the Line's label to the target's label) by running the preinstalled
// `sprite-env` tool. Every command line comes from commands.json. None has been run on a real
// Sprite yet, so each operation that has a second way (through the pit service's own routes) falls
// back to it, records which way worked, and `probeControl` reports the read-only forms in one call.
// There is no exec and no file access here: the Line asks the pit service instead.
import { execFile } from 'node:child_process';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { OpsLimiter } from '@sandpit/core';
import { assertCheckpointId, assertMayDestroy, assertSpriteName, isValidSpriteName } from '../names.js';
import type { CheckpointInfo, OpReceipt, SpriteDriver, SpriteInfo } from '../types.js';
import { COMMANDS, COMMAND_NAMES, buildArgv, looksNotFound, parseCheckpointId, parseCheckpointList, parseSpriteInfo, parseSpriteNames } from './commands.js';
import type { CommandName, CommandSet, RunCommand, RunResult } from './commands.js';

export { COMMANDS, COMMAND_NAMES, buildArgv, looksNotFound, parseCheckpointId, parseCheckpointList, parseJson, parseSpriteInfo, parseSpriteNames, unverifiedCommands } from './commands.js';
export type { CommandForm, CommandName, CommandSet, RunCommand, RunResult } from './commands.js';

const WHERE = 'sprites' as const;
const DETAIL_LIMIT = 300;

export class GrantsError extends Error {
  /** The operation that failed: restore, fork and so on. */
  op: string;
  /** The exit status of the command, or -1 when no command ran. */
  exit: number;
  constructor(op: string, exit: number, detail: string) {
    super(`sprite-env ${op} failed${exit >= 0 ? ` with exit ${exit}` : ''}: ${detail.trim().slice(0, DETAIL_LIMIT)}`);
    this.name = 'GrantsError';
    this.op = op;
    this.exit = exit;
  }
}

/** Thrown by exec and file calls: under grants the Line asks the pit service, never the platform. */
export class ExecUnsupportedError extends Error {
  constructor(what: string) {
    super(`${what} is not available when the Line controls Sprites by grants; the pit service's own routes are used instead`);
    this.name = 'ExecUnsupportedError';
  }
}

/** Which way an operation went: the grant command, the pit service, or (for stop) left to sleep by itself. */
export type ControlWay = 'grant' | 'pit' | 'idle';

export interface ProbedForm {
  name: CommandName;
  /** The form as the data holds it, placeholders and all. */
  form: string;
  /** From the data: seen to work on a real Sprite before this run. */
  verified: boolean;
  readOnly: boolean;
  /** True when this report ran it. Forms that change something are never run by a probe. */
  probed: boolean;
  /** Did it work: true, false, or null when it has not run since the Line started. */
  ok: boolean | null;
  /** The first line the tool printed when it failed. */
  detail: string;
}

export interface ControlReport {
  control: 'grants';
  at: string;
  /** The Sprite the read-only forms were run against. */
  sprite: string;
  /** False when the tool could not be started at all. */
  toolFound: boolean;
  /** The start of the tool's own help, to correct a wrong form from. */
  help: string;
  forms: ProbedForm[];
  /** Did the pit service answer, and its own checkpoint list. */
  pit: { health: boolean; checkpoints: boolean };
  /** The way each operation last worked. */
  ways: Record<string, ControlWay>;
}

export interface GrantsDriver extends SpriteDriver {
  readonly kind: 'sprites';
  readonly where: 'sprites';
  readonly supportsExec: false;
  readonly control: 'grants';
  /** Runs each read-only form once against one Sprite and reports which work. Changes nothing. */
  probeControl(sprite: string): Promise<ControlReport>;
  /** The newest report, or null before the first probe. */
  controlReport(): ControlReport | null;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface GrantsDriverOptions {
  /** Every checkpoint, restore and fork runs through this. */
  limiter: OpsLimiter;
  /** Runs one program with no shell. Default: the real one. Tests give a fake. */
  run?: RunCommand;
  /** The command forms. Default: commands.json. */
  commands?: CommandSet;
  /** Reaches the pit service. Default: the global fetch. */
  fetch?: FetchLike;
  /** SANDPIT_DATA. One line per command is appended to <dataDir>/ops.jsonl. Omit to keep no log. */
  dataDir?: string;
  /** Checked for SANDPIT_ALLOW_DESTROY_ANY. Default: none set. */
  env?: Record<string, string | undefined>;
  /** How long `start` waits for the pit to answer when the grant form failed. Default 20000. */
  startWaitMs?: number;
  /** How long one command may run. Default 120000. */
  commandTimeoutMs?: number;
  /** The Sprite names the caller knows of. When the list form fails, these are checked one at a time. */
  known?: () => string[];
}

/** Runs the program for real: no shell, output capped, a program that is missing gives exit 127. */
export const spawnRun: RunCommand = (argv, opts) => new Promise<RunResult>((done) => {
  const [program, ...args] = argv;
  if (program === undefined) {
    done({ code: 127, stdout: '', stderr: 'no program given' });
    return;
  }
  execFile(program, args, { timeout: opts?.timeoutMs ?? 120_000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
    if (!err) {
      done({ code: 0, stdout, stderr });
      return;
    }
    const e = err as NodeJS.ErrnoException & { code?: unknown; killed?: boolean };
    if (e.code === 'ENOENT') done({ code: 127, stdout: '', stderr: `${program} was not found` });
    else done({ code: typeof e.code === 'number' ? e.code : e.killed ? 124 : 1, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || e.message });
  });
});

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const firstLine = (r: RunResult): string => (`${r.stderr}\n${r.stdout}`.trim().split('\n')[0] ?? '').slice(0, DETAIL_LIMIT);

export function createGrantsDriver(options: GrantsDriverOptions): GrantsDriver {
  const { limiter } = options;
  const run = options.run ?? spawnRun;
  const commands = options.commands ?? COMMANDS;
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const guardEnv = options.env ?? {};
  const opsLog = options.dataDir ? join(options.dataDir, 'ops.jsonl') : null;
  let logDirReady: Promise<unknown> | null = null;
  const seen = new Map<CommandName, { ok: boolean; detail: string }>();
  const ways = new Map<string, ControlWay>();
  let report: ControlReport | null = null;

  // One line per command or pit call: what it was, which Sprite, how it ended. Never a comment or an output.
  async function log(row: Record<string, unknown>): Promise<void> {
    if (!opsLog || !options.dataDir) return;
    try {
      logDirReady ??= mkdir(options.dataDir, { recursive: true });
      await logDirReady;
      await appendFile(opsLog, JSON.stringify({ at: new Date().toISOString(), control: 'grants', ...row }) + '\n');
    } catch {
      // A log that cannot be written must not fail the operation.
    }
  }

  /** Runs one form from the data. Never throws: a tool that cannot start is exit 127. */
  async function command(name: CommandName, sprite: string, vars: Record<string, string | undefined>): Promise<RunResult> {
    const argv = buildArgv(name, vars, commands);
    const t0 = Date.now();
    let result: RunResult;
    try {
      result = await run(argv, { timeoutMs: options.commandTimeoutMs ?? 120_000 });
    } catch (err) {
      result = { code: 127, stdout: '', stderr: err instanceof Error ? err.message : 'the tool could not be started' };
    }
    seen.set(name, { ok: result.code === 0, detail: result.code === 0 ? '' : firstLine(result) });
    await log({ op: name, way: 'grant', sprite, code: result.code, ms: Date.now() - t0 });
    return result;
  }

  function serviceUrl(name: string): string {
    assertSpriteName(name);
    return `http://pit--${name}.sprite.internal`;
  }

  /** Calls one of the pit's routes. Null when the pit did not answer at all. */
  async function pitCall(sprite: string, op: string, path: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<{ status: number; json: unknown } | null> {
    const t0 = Date.now();
    try {
      const res = await doFetch(`${serviceUrl(sprite)}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      const json: unknown = await res.json().catch(() => null);
      await log({ op, way: 'pit', sprite, code: res.status, ms: Date.now() - t0 });
      return { status: res.status, json };
    } catch {
      await log({ op, way: 'pit', sprite, code: 0, ms: Date.now() - t0 });
      return null;
    }
  }

  async function pitHealth(sprite: string, timeoutMs = 3000): Promise<{ bootId: string } | null> {
    const res = await pitCall(sprite, 'health', '/health', {}, timeoutMs);
    const body = res?.status === 200 && typeof res.json === 'object' && res.json !== null ? (res.json as { ok?: unknown; bootId?: unknown }) : null;
    return body?.ok === true && typeof body.bootId === 'string' && body.bootId !== '' ? { bootId: body.bootId } : null;
  }

  const went = (op: string, way: ControlWay): void => { ways.set(op, way); };
  const receipt = (t0: number): OpReceipt => ({ ms: Date.now() - t0, where: WHERE });

  /** The two ways of an operation, the one that last worked first. */
  function order(op: string): ('grant' | 'pit')[] {
    return ways.get(op) === 'pit' ? ['pit', 'grant'] : ['grant', 'pit'];
  }

  async function pitCheckpoint(name: string, id: string, comment?: string): Promise<{ ok: true } | { ok: false; detail: string }> {
    const res = await pitCall(name, 'checkpoint', '/checkpoint', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, ...(comment !== undefined ? { comment } : {}) }),
    }, 120_000);
    if (!res) return { ok: false, detail: 'the pit service did not answer' };
    const body = typeof res.json === 'object' && res.json !== null ? (res.json as { ok?: unknown; id?: unknown; error?: unknown }) : {};
    if (res.status !== 200 || body.ok !== true) return { ok: false, detail: `the pit answered ${res.status} ${String(body.error ?? '')}` };
    // A checkpoint saved under another id would be lost to the line, which keeps the id it asked for.
    if (typeof body.id === 'string' && body.id !== id) return { ok: false, detail: `the pit saved the checkpoint as ${body.id}, not as ${id}` };
    return { ok: true };
  }

  async function pitCheckpoints(name: string): Promise<CheckpointInfo[] | null> {
    const res = await pitCall(name, 'listCheckpoints', '/checkpoints', {}, 30_000);
    const body = res?.status === 200 && typeof res.json === 'object' && res.json !== null ? (res.json as { ok?: unknown; checkpoints?: unknown }) : null;
    if (!body || body.ok !== true || !Array.isArray(body.checkpoints)) return null;
    return body.checkpoints.flatMap((row): CheckpointInfo[] => {
      if (typeof row !== 'object' || row === null || typeof (row as { id?: unknown }).id !== 'string') return [];
      const r = row as { id: string; comment?: unknown; createdAt?: unknown };
      return [{ id: r.id, createdAt: typeof r.createdAt === 'string' ? r.createdAt : '', ...(typeof r.comment === 'string' ? { comment: r.comment } : {}) }];
    });
  }

  const driver: GrantsDriver = {
    kind: 'sprites',
    where: WHERE,
    supportsExec: false,
    control: 'grants',

    async create(name) {
      assertSpriteName(name);
      throw new GrantsError('create', -1, `the Line holds no grant to create ${name}; Sprites are created by "pnpm setup:sprites"`);
    },

    async get(name) {
      assertSpriteName(name);
      const ran = await command('get', name, { name });
      if (ran.code === 0) {
        went('get', 'grant');
        return parseSpriteInfo(ran.stdout, name);
      }
      if (await pitHealth(name)) {
        went('get', 'pit');
        return { name, labels: [], status: 'running', createdAt: '' };
      }
      if (looksNotFound(`${ran.stderr}\n${ran.stdout}`)) return null;
      throw new GrantsError('get', ran.code, firstLine(ran));
    },

    async list(prefix) {
      const ran = await command('list', '', {});
      if (ran.code === 0) {
        went('list', 'grant');
        return parseSpriteNames(ran.stdout)
          .filter((name) => !prefix || name.startsWith(prefix))
          .map((name) => ({ name, labels: [], status: 'unknown' as const, createdAt: '' }));
      }
      if (!options.known) throw new GrantsError('list', ran.code, firstLine(ran));
      // The names the caller knows, checked one at a time. One that cannot be checked is kept:
      // saying a Sprite is gone when it is not would let its dots be dropped.
      const out: SpriteInfo[] = [];
      for (const name of [...new Set(options.known())]) {
        if (!isValidSpriteName(name) || (prefix && !name.startsWith(prefix))) continue;
        try {
          const info = await driver.get(name);
          if (info) out.push(info);
        } catch {
          out.push({ name, labels: [], status: 'unknown', createdAt: '' });
        }
      }
      went('list', 'pit');
      return out;
    },

    async destroy(name) {
      assertMayDestroy(name, guardEnv);
      const t0 = Date.now();
      const ran = await command('destroy', name, { name });
      if (ran.code !== 0) throw new GrantsError('destroy', ran.code, firstLine(ran));
      went('destroy', 'grant');
      return receipt(t0);
    },

    async start(name) {
      assertSpriteName(name);
      const t0 = Date.now();
      const ran = await command('start', name, { name });
      if (ran.code === 0) {
        went('start', 'grant');
        return receipt(t0);
      }
      // A call to the pit service wakes a Sprite that is asleep or stopped.
      const deadline = Date.now() + (options.startWaitMs ?? 20_000);
      for (;;) {
        if (await pitHealth(name)) {
          went('start', 'pit');
          return receipt(t0);
        }
        if (Date.now() >= deadline) break;
        await sleep(500);
      }
      throw new GrantsError('start', ran.code, `${firstLine(ran)}; and the pit service of ${name} did not answer`);
    },

    async stop(name) {
      assertSpriteName(name);
      const t0 = Date.now();
      const ran = await command('stop', name, { name });
      // A Sprite with nothing calling it sleeps by itself, so a stop that fails is recorded and not fatal.
      went('stop', ran.code === 0 ? 'grant' : 'idle');
      return receipt(t0);
    },

    async checkpoint(name, id, comment) {
      assertSpriteName(name);
      assertCheckpointId(id);
      return limiter.run('checkpoint', async () => {
        const t0 = Date.now();
        const failures: string[] = [];
        for (const way of order('checkpoint')) {
          if (way === 'grant') {
            const ran = await command('checkpoint', name, { name, id, comment });
            const saved = ran.code === 0 ? parseCheckpointId(ran.stdout) : null;
            if (ran.code === 0 && (saved === null || saved === id)) {
              went('checkpoint', 'grant');
              return { ...receipt(t0), id };
            }
            failures.push(ran.code === 0 ? `the tool saved the checkpoint as ${String(saved)}, not as ${id}` : firstLine(ran));
          } else {
            const made = await pitCheckpoint(name, id, comment);
            if (made.ok) {
              went('checkpoint', 'pit');
              return { ...receipt(t0), id };
            }
            failures.push(made.detail);
          }
        }
        throw new GrantsError('checkpoint', -1, failures.join('; '));
      });
    },

    async listCheckpoints(name) {
      assertSpriteName(name);
      const failures: string[] = [];
      for (const way of order('listCheckpoints')) {
        if (way === 'grant') {
          const ran = await command('listCheckpoints', name, { name });
          if (ran.code === 0) {
            went('listCheckpoints', 'grant');
            return parseCheckpointList(ran.stdout);
          }
          failures.push(firstLine(ran));
        } else {
          const listed = await pitCheckpoints(name);
          if (listed) {
            went('listCheckpoints', 'pit');
            return listed;
          }
          failures.push('the pit service could not list its checkpoints');
        }
      }
      throw new GrantsError('listCheckpoints', -1, failures.join('; '));
    },

    async deleteCheckpoint(name, id) {
      assertSpriteName(name);
      assertCheckpointId(id);
      const t0 = Date.now();
      const ran = await command('deleteCheckpoint', name, { name, id });
      if (ran.code !== 0) throw new GrantsError('deleteCheckpoint', ran.code, firstLine(ran));
      went('deleteCheckpoint', 'grant');
      return receipt(t0);
    },

    async restore(name, checkpointId) {
      assertSpriteName(name);
      assertCheckpointId(checkpointId);
      // Restore goes through the grant alone, so it works when the pit service on the target is dead.
      return limiter.run('restore', async () => {
        const t0 = Date.now();
        const ran = await command('restore', name, { name, checkpoint: checkpointId });
        if (ran.code !== 0) throw new GrantsError('restore', ran.code, firstLine(ran));
        went('restore', 'grant');
        return receipt(t0);
      });
    },

    async fork(name, checkpointId, newName) {
      assertSpriteName(name);
      assertCheckpointId(checkpointId);
      assertSpriteName(newName);
      return limiter.run('fork', async () => {
        const t0 = Date.now();
        const ran = await command('fork', name, { name, checkpoint: checkpointId, newName });
        if (ran.code !== 0) throw new GrantsError('fork', ran.code, firstLine(ran));
        went('fork', 'grant');
        // A fork starts stopped and carries its source's labels; the tool's output may say more.
        const sprite: SpriteInfo = { ...parseSpriteInfo(ran.stdout, newName), name: newName, forkOf: { sprite: name, checkpoint: checkpointId } };
        if (sprite.status === 'unknown') sprite.status = 'stopped';
        return { ...receipt(t0), sprite };
      });
    },

    async exec() {
      throw new ExecUnsupportedError('exec on another Sprite');
    },

    async writeFile() {
      throw new ExecUnsupportedError('writing a file on another Sprite');
    },

    async readFile() {
      throw new ExecUnsupportedError('reading a file on another Sprite');
    },

    serviceUrl(name, service) {
      if (service !== 'pit') throw new Error(`unknown service ${String(service)}`);
      return serviceUrl(name);
    },

    // The boot id comes from the pit's own /health. A pit that is not answering has no id to give;
    // the fixed word below differs from every real id, so a restore that brings the pit back shows as a new boot.
    async bootId(name) {
      assertSpriteName(name);
      const health = await pitHealth(name);
      return health ? health.bootId : 'pit-not-answering';
    },

    async probeControl(sprite) {
      assertSpriteName(sprite);
      const help = await command('help', sprite, {});
      const toolFound = help.code !== 127;
      const probes: Partial<Record<CommandName, Record<string, string>>> = { get: { name: sprite }, listCheckpoints: { name: sprite }, list: {} };
      for (const name of COMMAND_NAMES) {
        const vars = probes[name];
        if (vars && commands[name].readOnly && toolFound) await command(name, sprite, vars);
      }
      const health = (await pitHealth(sprite)) !== null;
      const checkpoints = health && (await pitCheckpoints(sprite)) !== null;
      const ranNow = new Set<CommandName>(['help', ...(toolFound ? (Object.keys(probes) as CommandName[]).filter((n) => commands[n].readOnly) : [])]);
      report = {
        control: 'grants',
        at: new Date().toISOString(),
        sprite,
        toolFound,
        help: `${help.stdout}${help.stderr}`.trim().slice(0, 600),
        forms: COMMAND_NAMES.map((name) => {
          const form = commands[name];
          const last = seen.get(name);
          return {
            name, form: [...form.argv, ...Object.values(form.optional ?? {}).map((words) => `[${words.join(' ')}]`)].join(' '),
            verified: form.verified, readOnly: form.readOnly, probed: ranNow.has(name), ok: last ? last.ok : null, detail: last?.detail ?? '',
          };
        }),
        pit: { health, checkpoints },
        ways: Object.fromEntries(ways),
      };
      await log({ op: 'probe', sprite, toolFound, pit: report.pit, forms: report.forms.map((f) => ({ name: f.name, probed: f.probed, ok: f.ok })) });
      return report;
    },

    controlReport() {
      return report ? { ...report, ways: Object.fromEntries(ways) } : null;
    },
  };

  return driver;
}
