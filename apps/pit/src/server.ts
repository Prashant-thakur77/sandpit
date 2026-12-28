// The pit service: every route of contracts.md section 6.
// It holds the game, applies settings patches, runs the builder loop and asks the sandpit
// command for builds and play-tests. No Notebook, no history, no partner connector.
// Three more routes serve a Line that controls Sprites by grants and so cannot run a command here:
// POST /scripted runs one fixed command list by id, POST /checkpoint and GET /checkpoints ask the
// platform's own tool about this Sprite. The service has no public URL and is reached through the
// service grant from the Line's label alone; the body of a request is never run as a command.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { lstat, mkdir, readFile, readdir, realpath, stat, utimes, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Model } from '@sandpit/connectors';
import { CARRY_MAX_FILE_BYTES, MAX_OPS_RULE, applyPatch, carryAllowed, checkPatch, scriptedAllowed } from '@sandpit/core';
import type { Budget, Game, JsonPatch, PitRole } from '@sandpit/core';
import { buildArgv, parseCheckpointId, parseCheckpointList } from '@sandpit/drivers/commands';
import type { RunCommand } from '@sandpit/drivers/commands';
import { KeyScriptSchema, validateGame } from '@sandpit/kit/schema';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { noModelDone, runBuilder } from './builder.js';
import type { BuildEvent, BuildRequest } from './builder.js';
import { commitDot, head, run } from './exec.js';
import type { Env } from './exec.js';
import { sandpitBuild, sandpitPlaytest } from './sandpit.js';
import { SCRIPTED_WRECKS, scriptedCommands } from './scripted.js';
import { gameDirOf, readRole } from './settings.js';

export interface PitOptions {
  /** The pit's home folder. The game is `<home>/game`. */
  home: string;
  /** Where child programs are found: PATH, npm prefix. Only these few names are passed on. */
  env: Env;
  model: Model;
  /** The model id for the builder loop. */
  modelId: string;
  /** Changes on every restore or cold start. Default: read from the machine. */
  bootId?: () => string;
  /** Where one line per failed request goes. Default: stderr. Never holds a sentence, a file or a body. */
  log?: (line: string) => void;
  /** The role read when the service started. Used when the settings file can no longer be read. Default: child. */
  role?: PitRole;
  /** Runs the platform's own tool (`sprite-env`) with no shell. Default: the real program. Tests give a fake. */
  runTool?: RunCommand;
}

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.wasm': 'application/wasm',
};
const SKIPPED = new Set(['node_modules', 'dist', '.git']);
const MAX_LISTED_FILES = 2000;
const MAX_BODY_BYTES = 1_048_576;
const MAX_SENTENCE = 400;

/** The id of this boot. The local stand-in keeps it in a file beside the machine's root; a real machine has its own. */
export function machineBootId(env: Env): () => string {
  const fallback = randomUUID();
  return () => {
    const candidates = [env.SANDPIT_ROOT ? join(env.SANDPIT_ROOT, '..', 'boot') : null, '/proc/sys/kernel/random/boot_id'];
    for (const file of candidates) {
      if (!file) continue;
      try {
        const id = readFileSync(file, 'utf8').trim();
        if (id !== '' && id.length <= 100) return id;
      } catch { /* try the next one */ }
    }
    return fallback;
  };
}

function bytesOf(data: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

async function inside(root: string, file: string): Promise<boolean> {
  try {
    const realRoot = await realpath(root);
    const real = await realpath(file);
    return real === realRoot || real.startsWith(realRoot + sep);
  } catch {
    return false;
  }
}

async function readJsonBody(c: Context): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    const raw = await c.req.arrayBuffer();
    if (raw.byteLength > MAX_BODY_BYTES) return { ok: false };
    if (raw.byteLength === 0) return { ok: true, value: {} };
    return { ok: true, value: JSON.parse(new TextDecoder().decode(raw)) as unknown };
  } catch {
    return { ok: false };
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validDotId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1e9;
}

function validSentence(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= MAX_SENTENCE;
}

function validBudget(value: unknown): value is Budget {
  if (!isObject(value)) return false;
  return (['turns', 'seconds', 'usd'] as const).every((k) => typeof value[k] === 'number' && Number.isFinite(value[k]) && (value[k] as number) >= 0);
}

async function listFiles(gameDir: string): Promise<{ path: string; sha256: string }[]> {
  const out: { path: string; sha256: string }[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    let names: string[];
    try { names = (await readdir(dir)).sort(); } catch { return; }
    for (const name of names) {
      if (out.length >= MAX_LISTED_FILES) return;
      if (SKIPPED.has(name)) continue;
      const full = join(dir, name);
      const info = await lstat(full).catch(() => null);
      if (!info) continue;
      if (info.isDirectory()) await walk(full, `${prefix}${name}/`);
      else if (info.isFile()) {
        const bytes = await readFile(full).catch(() => null);
        if (bytes) out.push({ path: `${prefix}${name}`, sha256: createHash('sha256').update(bytes).digest('hex') });
      }
    }
  }
  await walk(gameDir, '');
  return out;
}

function readGameJson(gameDir: string): unknown {
  try {
    return JSON.parse(readFileSync(join(gameDir, 'game.json'), 'utf8')) as unknown;
  } catch {
    return null;
  }
}

export function createPit(opts: PitOptions): Hono {
  const { home, env, model } = opts;
  const gameDir = gameDirOf(home);
  const dist = join(gameDir, 'dist');
  const bootId = opts.bootId ?? machineBootId(env);
  const log = opts.log ?? ((text: string) => { process.stderr.write(`${text}\n`); });
  // One change at a time: apply, build and carried writes never overlap.
  let busy = false;
  const startRole: PitRole = opts.role ?? readRole(home) ?? 'child';
  // The file is read each time, so a role set after a fork counts; a file a wreck broke falls back to the role at start.
  const roleNow = (): PitRole => readRole(home) ?? startRole;
  const runTool: RunCommand = opts.runTool ?? (async (argv, o) => {
    const [program, ...args] = argv;
    const ran = await run(program ?? '', args, { cwd: home, env, timeoutMs: o?.timeoutMs ?? 120_000, wholeEnv: true });
    return { code: ran.code, stdout: ran.stdout, stderr: ran.missing ? `${program ?? 'the tool'} was not found` : ran.stderr };
  });
  const toolLine = (r: { stdout: string; stderr: string }): string => (`${r.stderr}\n${r.stdout}`.trim().split('\n')[0] ?? '').slice(0, 300);

  const app = new Hono();

  app.onError((err, c) => {
    log(`pit: ${c.req.method} ${c.req.path} failed: ${err instanceof Error ? err.name : 'error'}`);
    return c.json({ ok: false, error: 'internal' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not-found' }, 404));

  app.get('/health', (c) => {
    let kit: string | null = null;
    try {
      const pkg = JSON.parse(readFileSync(join(gameDir, 'node_modules', '@sandpit', 'kit', 'package.json'), 'utf8')) as { version?: unknown };
      kit = typeof pkg.version === 'string' ? pkg.version : null;
    } catch { kit = null; }
    const game = readGameJson(gameDir);
    const name = isObject(game) && typeof game.name === 'string' ? game.name : null;
    return c.json({ ok: true, bootId: bootId(), kit, game: name });
  });

  const serveGame = async (c: Context): Promise<Response> => {
    if (!existsSync(join(dist, 'index.html'))) return c.json({ error: 'not-built' }, 503);
    let rest: string;
    try {
      rest = decodeURIComponent(new URL(c.req.url).pathname.replace(/^\/game\/?/u, ''));
    } catch {
      return c.json({ error: 'bad-path' }, 400);
    }
    if (rest === '' || rest.endsWith('/')) rest += 'index.html';
    if (rest.includes('\0') || rest.includes('\\')) return c.json({ error: 'bad-path' }, 400);
    const file = resolve(dist, rest);
    if (file !== dist && !file.startsWith(dist + sep)) return c.json({ error: 'bad-path' }, 400);
    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile()) return c.json({ error: 'not-found' }, 404);
    if (!(await inside(dist, file))) return c.json({ error: 'bad-path' }, 400);
    const bytes = await readFile(file);
    return new Response(bytesOf(bytes), {
      status: 200,
      headers: {
        'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  };
  app.get('/game', serveGame);
  app.get('/game/*', serveGame);

  app.get('/state', async (c) => {
    return c.json({
      game: readGameJson(gameDir),
      hasRules: existsSync(join(gameDir, 'rules.js')),
      head: await head(gameDir, env),
      files: await listFiles(gameDir),
    });
  });

  app.post('/apply', async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok || !isObject(body.value) || !Array.isArray(body.value.patch) || !validSentence(body.value.sentence) || !validDotId(body.value.dotId)) {
      return c.json({ ok: false, errors: ['the request needs patch, sentence and dotId'], buildMs: 0 }, 400);
    }
    const { patch, sentence, dotId } = body.value as { patch: unknown[]; sentence: string; dotId: number };
    if (busy) return c.json({ ok: false, errors: ['busy'], buildMs: 0 }, 409);
    busy = true;
    try {
      const gameFile = join(gameDir, 'game.json');
      let oldText: string;
      let oldTimes: { atime: Date; mtime: Date };
      try {
        oldText = await readFile(gameFile, 'utf8');
        const info = await stat(gameFile);
        oldTimes = { atime: info.atime, mtime: info.mtime };
      } catch {
        return c.json({ ok: false, errors: ['game.json is missing'], code: 'no-game', buildMs: 0 });
      }
      let raw: unknown;
      try { raw = JSON.parse(oldText); } catch { raw = null; }
      const current = validateGame(raw);
      if (!current.ok) return c.json({ ok: false, errors: current.errors, code: 'bad-settings', buildMs: 0 });

      const drawings = (await readdir(join(gameDir, 'drawings')).catch(() => [] as string[])).map((name) => `drawings/${name}`);
      const checked = checkPatch(patch, raw as Game, { maxOps: MAX_OPS_RULE, drawings, validate: validateGame });
      if (!checked.ok) return c.json({ ok: false, errors: checked.errors, code: checked.code, buildMs: 0 });

      // The file keeps its own shape: the patch goes onto what is on disk, not onto a copy with defaults filled in.
      const next = applyPatch(raw as Game, checked.patch as JsonPatch);
      await writeFile(gameFile, `${JSON.stringify(next, null, 2)}\n`);
      const built = await sandpitBuild(gameDir, env);
      if (!built.ok) {
        // Put the old settings back, with their old time, so the last build still counts as fresh.
        await writeFile(gameFile, oldText);
        await utimes(gameFile, oldTimes.atime, oldTimes.mtime);
        return c.json({ ok: false, errors: built.errors, code: built.cause ?? 'not-built', buildMs: built.ms });
      }
      const commit = await commitDot(gameDir, env, dotId, sentence);
      return c.json({ ok: true, buildMs: built.ms, commit });
    } finally {
      busy = false;
    }
  });

  app.post('/build', async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok || !isObject(body.value) || !validSentence(body.value.sentence) || !validDotId(body.value.dotId) || !validBudget(body.value.budget)) {
      return c.json({ ok: false, error: 'the request needs sentence, dotId and budget' }, 400);
    }
    const words = Array.isArray(body.value.notebookWords) ? body.value.notebookWords.filter((w): w is string => typeof w === 'string' && w.length <= 60).slice(0, 200) : [];
    const req: BuildRequest = {
      sentence: body.value.sentence,
      dotId: body.value.dotId,
      budget: body.value.budget,
      notebookWords: words,
    };
    const hasModel = model.available();
    if (hasModel && busy) return c.json({ ok: false, error: 'busy' }, 409);
    if (hasModel) busy = true;

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let open = true;
        const send = (event: BuildEvent): void => {
          if (!open) return;
          try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); } catch { open = false; }
        };
        const close = (): void => {
          if (!open) return;
          open = false;
          try { controller.close(); } catch { /* the reader went away */ }
        };
        if (!hasModel) {
          send(noModelDone());
          close();
          return;
        }
        // The change carries on even when the reader goes away; the Line reads the result from /state.
        void runBuilder(req, { model, modelId: opts.modelId, gameDir, env, emit: send })
          .catch(() => { log('pit: POST /build failed'); })
          .finally(() => { busy = false; close(); });
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
    });
  });

  app.post('/playtest', async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok || !isObject(body.value)) return c.json({ error: 'bad-request' }, 400);
    let keys;
    if (body.value.keys !== undefined && body.value.keys !== null) {
      const parsed = KeyScriptSchema.safeParse(body.value.keys);
      if (!parsed.success) return c.json({ error: 'bad-keys' }, 400);
      keys = parsed.data;
    }
    return c.json(await sandpitPlaytest(gameDir, env, keys ? { keys } : {}));
  });

  app.post('/pack', async (c) => {
    // The packer is the project's own installed kit, so a project with no kit cannot be packed.
    const entry = join(gameDir, 'node_modules', '@sandpit', 'kit', 'dist', 'index.js');
    if (!existsSync(entry)) return c.json({ error: 'kit-missing' }, 503);
    let kit: { packPlayable?: (dir: string) => Promise<Uint8Array> };
    try {
      kit = (await import(pathToFileURL(entry).href)) as typeof kit;
    } catch {
      return c.json({ error: 'kit-missing' }, 503);
    }
    if (typeof kit.packPlayable !== 'function') return c.json({ error: 'kit-missing' }, 503);
    try {
      const bytes = await kit.packPlayable(gameDir);
      return new Response(bytesOf(bytes), { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } });
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      if (code === 'too-big') return c.json({ error: 'too-big' }, 413);
      return c.json({ error: 'not-built' }, 503);
    }
  });

  // A carried path: on the list, and still inside the game folder once links are followed.
  const carried = async (c: Context): Promise<{ file: string } | Response> => {
    const path = c.req.query('path') ?? '';
    if (!carryAllowed(path)) return c.json({ ok: false, error: 'path-not-allowed' }, 400);
    const file = join(gameDir, path);
    const parent = dirname(file);
    if (existsSync(parent) && !(await inside(gameDir, parent))) return c.json({ ok: false, error: 'path-not-allowed' }, 400);
    const info = await lstat(file).catch(() => null);
    if (info && !info.isFile()) return c.json({ ok: false, error: 'path-not-allowed' }, 400);
    return { file };
  };

  app.put('/files', async (c) => {
    const at = await carried(c);
    if (at instanceof Response) return at;
    const body = new Uint8Array(await c.req.arrayBuffer());
    if (body.byteLength > CARRY_MAX_FILE_BYTES) return c.json({ ok: false, error: 'carry-too-big' }, 413);
    if (busy) return c.json({ ok: false, error: 'busy' }, 409);
    busy = true;
    try {
      if (!existsSync(gameDir)) return c.json({ ok: false, error: 'no-game' }, 409);
      await mkdir(dirname(at.file), { recursive: true });
      await writeFile(at.file, body);
      return c.json({ ok: true });
    } finally {
      busy = false;
    }
  });

  app.get('/files', async (c) => {
    const at = await carried(c);
    if (at instanceof Response) return at;
    const bytes = await readFile(at.file).catch(() => null);
    if (!bytes) return c.json({ error: 'not-found' }, 404);
    return new Response(bytesOf(bytes), { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } });
  });

  // One fixed command list, by id. The id picks the list; `head`, `dotId` and `sentence` are checked values
  // that fill one place in two of the lists. Wrecks run only where the role is guest or wreck.
  app.post('/scripted', async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok || !isObject(body.value)) return c.json({ ok: false, error: 'bad-request' }, 400);
    const allowed = scriptedAllowed(body.value.id, roleNow(), SCRIPTED_WRECKS);
    if (!allowed.ok) return c.json({ ok: false, error: allowed.error }, allowed.error === 'unknown-id' ? 404 : 403);
    const list = scriptedCommands(allowed, body.value);
    if (!list) return c.json({ ok: false, error: 'bad-request' }, 400);
    const building = allowed.kind === 'fixed' && allowed.id === 'build-commit';
    if (building && busy) return c.json({ ok: false, error: 'busy' }, 409);
    if (building) busy = true;
    try {
      const steps: { code: number; stdout: string; stderr: string; timedOut: boolean }[] = [];
      const extra: Record<string, string> = env.SANDPIT_JUNK_MB ? { SANDPIT_JUNK_MB: env.SANDPIT_JUNK_MB } : {};
      for (const command of list.commands) {
        const ran = await run('/bin/sh', ['-lc', command], { cwd: existsSync(home) ? home : '/', env, timeoutMs: list.timeoutMs, extra });
        steps.push({ code: ran.code, stdout: ran.stdout.slice(0, 8000), stderr: ran.stderr.slice(0, 8000), timedOut: ran.timedOut });
      }
      return c.json({ ok: true, id: body.value.id, steps });
    } finally {
      if (building) busy = false;
    }
  });

  // This Sprite checkpoints itself. The Line asks for this when it cannot checkpoint another Sprite by a grant.
  app.post('/checkpoint', async (c) => {
    const body = await readJsonBody(c);
    const id = body.ok && isObject(body.value) ? body.value.id : undefined;
    const comment = body.ok && isObject(body.value) ? body.value.comment : undefined;
    if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/u.test(id) || (comment !== undefined && (typeof comment !== 'string' || comment.length > 400))) {
      return c.json({ ok: false, error: 'bad-request' }, 400);
    }
    if (busy) return c.json({ ok: false, error: 'busy' }, 409);
    busy = true;
    try {
      const ran = await runTool(buildArgv('selfCheckpoint', { id, ...(comment !== undefined ? { comment } : {}) }), { timeoutMs: 120_000 });
      if (ran.code !== 0) {
        log(`pit: POST /checkpoint failed: exit ${ran.code}`);
        return c.json({ ok: false, error: 'checkpoint-failed', code: ran.code, detail: toolLine(ran) }, 502);
      }
      // The id the tool says it saved under, when it says; the Line refuses an id it did not ask for.
      return c.json({ ok: true, id: parseCheckpointId(ran.stdout) ?? id });
    } finally {
      busy = false;
    }
  });

  app.get('/checkpoints', async (c) => {
    const ran = await runTool(buildArgv('selfListCheckpoints'), { timeoutMs: 30_000 });
    if (ran.code !== 0) return c.json({ ok: false, error: 'list-failed', code: ran.code, detail: toolLine(ran) }, 502);
    return c.json({ ok: true, checkpoints: parseCheckpointList(ran.stdout) });
  });

  return app;
}
