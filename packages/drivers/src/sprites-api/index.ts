// The real driver: the SpriteDriver interface over the Sprites HTTP API.
// Base URL and credentials live in the injected transport. It is used directly with a token from a
// laptop (setup, bench). A Line on a Sprite does not use it: see ../grants/ for control by grants.

import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { OpsLimiter } from '@sandpit/core';
import { assertCheckpointId, assertMayDestroy, assertSpriteName } from '../names.js';
import type { CheckpointInfo, ExecResult, OpReceipt, SpriteDriver, SpriteInfo } from '../types.js';
import type { Transport, TransportOptions } from './transport.js';

export {
  CUSTOM_API_PROVIDER,
  SPRITES_API_VERSION,
  SPRITES_API_VERSION_HEADER,
  directTransport,
  gatewayTransport,
} from './transport.js';
export type { Transport, TransportOptions } from './transport.js';

const WHERE = 'sprites' as const;
const MAX_EXEC_TIMEOUT_MS = 600_000;
const MAX_EXEC_OUTPUT_BYTES = 10_485_760;
const TIMEOUT_EXIT_CODE = 124;
const MISSING_FILE_EXIT_CODE = 44;
const ERROR_TEXT_LIMIT = 500;

export class SpritesApiError extends Error {
  /** HTTP status. 200 when the failure arrived as an error event inside a stream. */
  status: number;
  /** The response text, trimmed to 500 chars. */
  body: string;
  /** The machine-readable error code, when the response had one. */
  code?: string;
  constructor(method: string, path: string, status: number, body: string, code?: string) {
    const text = body.trim().slice(0, ERROR_TEXT_LIMIT);
    super(`Sprites API ${method} ${path} failed with ${status}: ${text}`);
    this.name = 'SpritesApiError';
    this.status = status;
    this.body = text;
    if (code !== undefined) this.code = code;
  }
}

export interface SpritesDriverOptions {
  transport: Transport;
  /** Every checkpoint, restore and fork runs through this. */
  limiter: OpsLimiter;
  /** SANDPIT_DATA. One line per request is appended to <dataDir>/ops.jsonl. Omit to keep no log. */
  dataDir?: string;
  /** Checked for SANDPIT_ALLOW_DESTROY_ANY. Default: none set. */
  env?: Record<string, string | undefined>;
  /** Home folder on a Sprite; "~/x" and relative file paths are taken from here. Default /home/sprite. */
  home?: string;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

// Reads a newline-delimited JSON stream. A body that is one JSON value is returned as one event.
export function parseEvents(text: string): Json[] {
  const events: Json[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const value: unknown = JSON.parse(trimmed);
      if (isObject(value)) events.push(value);
    } catch {
      // Not a full JSON line; handled below if nothing else parsed.
    }
  }
  if (events.length === 0 && text.trim()) {
    try {
      const value: unknown = JSON.parse(text);
      if (isObject(value)) events.push(value);
    } catch {
      // Not JSON at all.
    }
  }
  return events;
}

// Finds an error event. Most streams send { type: "error", error: { code, message } };
// checkpoint create and restore send { type: "error", code, error: "<message>" }.
export function findStreamError(events: Json[]): { code?: string; message: string } | null {
  for (const event of events) {
    if (event.type !== 'error') continue;
    const nested = isObject(event.error) ? event.error : null;
    const code = str(nested?.code) ?? str(event.code);
    const message = str(nested?.message) ?? str(event.error) ?? str(event.message) ?? code ?? 'error';
    return code !== undefined ? { code, message } : { message };
  }
  return null;
}

function decodeOutput(value: unknown, encoding: unknown): string {
  const text = str(value) ?? '';
  return encoding === 'base64' ? Buffer.from(text, 'base64').toString('utf8') : text;
}

// Turns the events of POST /exec into an ExecResult. Returns null if the stream held no result.
// The final event is { type: "exec", exit_status, stdout, stderr }. A command killed at its
// time limit ends with an error event whose code is "exec_timeout" instead.
export function parseExecEvents(events: Json[], ms: number): ExecResult | null {
  const final = events.find((e) => e.type === 'exec');
  if (final) {
    return {
      code: typeof final.exit_status === 'number' ? final.exit_status : -1,
      stdout: decodeOutput(final.stdout, final.encoding),
      stderr: decodeOutput(final.stderr, final.encoding),
      ms,
      timedOut: false,
    };
  }
  const error = findStreamError(events);
  if (error?.code === 'exec_timeout') {
    const collect = (type: string) =>
      events
        .filter((e) => e.type === type)
        .map((e) => decodeOutput(e.data, e.encoding))
        .join('');
    return { code: TIMEOUT_EXIT_CODE, stdout: collect('stdout'), stderr: collect('stderr'), ms, timedOut: true };
  }
  return null;
}

function toStatus(status: unknown): SpriteInfo['status'] {
  switch (status) {
    case 'running':
      return 'running';
    case 'warm':
    case 'cold':
    case 'stopped':
    case 'warm_stopped':
      return 'stopped';
    case 'suspended':
      return 'suspended';
    default:
      return 'unknown';
  }
}

export function toSpriteInfo(raw: unknown, fallbackName = ''): SpriteInfo {
  const sprite = isObject(raw) ? raw : {};
  const labels = Array.isArray(sprite.labels) ? sprite.labels.filter((l): l is string => typeof l === 'string') : [];
  return {
    name: str(sprite.name) ?? fallbackName,
    labels,
    status: toStatus(sprite.status),
    createdAt: str(sprite.created_at) ?? '',
  };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function createSpritesDriver(options: SpritesDriverOptions): SpriteDriver {
  const { transport, limiter } = options;
  const guardEnv = options.env ?? {};
  const home = (options.home ?? '/home/sprite').replace(/\/+$/, '');
  const opsLog = options.dataDir ? join(options.dataDir, 'ops.jsonl') : null;
  let logDirReady: Promise<unknown> | null = null;

  // One line per request: method, path, status and time. Never bodies, headers or query strings.
  async function logOp(method: string, path: string, status: number, ms: number): Promise<void> {
    if (!opsLog || !options.dataDir) return;
    try {
      logDirReady ??= mkdir(options.dataDir, { recursive: true });
      await logDirReady;
      await appendFile(opsLog, JSON.stringify({ at: new Date().toISOString(), method, path, status, ms }) + '\n');
    } catch {
      // A log that cannot be written must not fail the operation.
    }
  }

  // Sends one request. Throws SpritesApiError for a status outside 200..299 unless it is in `allow`.
  async function request(
    method: string,
    path: string,
    body?: unknown,
    opts?: TransportOptions,
    allow: number[] = [],
  ): Promise<Response> {
    const t0 = Date.now();
    let res: Response;
    try {
      res = await transport(method, path, body, opts);
    } catch (err) {
      await logOp(method, path, 0, Date.now() - t0);
      throw err;
    }
    await logOp(method, path, res.status, Date.now() - t0);
    if ((res.status < 200 || res.status > 299) && !allow.includes(res.status)) {
      const text = await res.text().catch(() => '');
      const parsed = parseEvents(text)[0];
      const nested = parsed && isObject(parsed.error) ? parsed.error : null;
      throw new SpritesApiError(method, path, res.status, text, str(nested?.code) ?? str(parsed?.code));
    }
    return res;
  }

  // Sends a request whose answer is a stream of JSON lines, reads it to the end and throws if it holds an error event.
  async function requestStream(method: string, path: string, body: unknown): Promise<{ events: Json[]; res: Response }> {
    const res = await request(method, path, body);
    const text = await res.text();
    const events = parseEvents(text);
    const error = findStreamError(events);
    if (error) throw new SpritesApiError(method, path, res.status, error.message, error.code);
    return { events, res };
  }

  function receipt(t0: number, res: Response): OpReceipt {
    const out: OpReceipt = { ms: Date.now() - t0, where: WHERE };
    const requestId = res.headers.get('x-request-id') ?? res.headers.get('fly-request-id');
    if (requestId) out.requestId = requestId;
    return out;
  }

  const spritePath = (name: string, rest = '') => {
    assertSpriteName(name);
    return `/v1/sprites/${name}${rest}`;
  };

  // "~/x" and relative paths are taken from the Sprite's home folder.
  function absolutePath(path: string): string {
    if (typeof path !== 'string' || path.length === 0 || path.includes('\0')) throw new Error('file path is empty or not valid');
    if (path === '~') return home;
    if (path.startsWith('~/')) return `${home}/${path.slice(2)}`;
    if (path.startsWith('/')) return path;
    return `${home}/${path}`;
  }

  async function runExec(name: string, body: Json): Promise<ExecResult & { truncated: boolean }> {
    const path = spritePath(name, '/exec');
    const t0 = Date.now();
    const res = await request('POST', path, body);
    const events = parseEvents(await res.text());
    const result = parseExecEvents(events, Date.now() - t0);
    if (result) {
      const final = events.find((e) => e.type === 'exec');
      return { ...result, truncated: final?.truncated === true };
    }
    const error = findStreamError(events);
    if (error) throw new SpritesApiError('POST', path, res.status, error.message, error.code);
    throw new SpritesApiError('POST', path, res.status, 'the exec stream ended without a result');
  }

  return {
    kind: 'sprites',
    where: WHERE,
    supportsExec: true,

    async create(name, opts) {
      assertSpriteName(name);
      // The template is not sent: a new Sprite starts from the base image and the setup code fills it in.
      const res = await request('POST', '/v1/sprites', { name, labels: [...(opts.labels ?? [])] });
      return toSpriteInfo(await res.json(), name);
    },

    async get(name) {
      const res = await request('GET', spritePath(name), undefined, undefined, [404]);
      if (res.status === 404) return null;
      return toSpriteInfo(await res.json(), name);
    },

    async list(prefix) {
      const out: SpriteInfo[] = [];
      let token: string | undefined;
      for (let page = 0; page < 100; page++) {
        const query: Record<string, string> = { max_results: '500' };
        if (prefix) query.prefix = prefix;
        if (token) query.continuation_token = token;
        const res = await request('GET', '/v1/sprites', undefined, { query });
        const data: unknown = await res.json();
        const body = isObject(data) ? data : {};
        const sprites = Array.isArray(body.sprites) ? body.sprites : [];
        for (const sprite of sprites) out.push(toSpriteInfo(sprite));
        token = str(body.next_continuation_token);
        if (body.has_more !== true || !token) break;
      }
      return out;
    },

    async destroy(name) {
      assertMayDestroy(name, guardEnv);
      const t0 = Date.now();
      const res = await request('DELETE', spritePath(name));
      return receipt(t0, res);
    },

    async start(name) {
      const t0 = Date.now();
      const { res } = await requestStream('POST', spritePath(name, '/start'), {});
      return receipt(t0, res);
    },

    async stop(name) {
      const t0 = Date.now();
      const { res } = await requestStream('POST', spritePath(name, '/stop'), {});
      return receipt(t0, res);
    },

    async checkpoint(name, id, comment) {
      const path = spritePath(name, '/checkpoint');
      assertCheckpointId(id);
      return limiter.run('checkpoint', async () => {
        const t0 = Date.now();
        const body: Json = { id };
        if (comment !== undefined) body.comment = comment;
        const { res } = await requestStream('POST', path, body);
        return { ...receipt(t0, res), id };
      });
    },

    async listCheckpoints(name) {
      const res = await request('GET', spritePath(name, '/checkpoints'));
      const data: unknown = await res.json();
      const rows = Array.isArray(data) ? data : [];
      return rows.filter(isObject).map((row) => {
        const info: CheckpointInfo = { id: str(row.id) ?? '', createdAt: str(row.create_time) ?? '' };
        const comment = str(row.comment);
        if (comment !== undefined) info.comment = comment;
        return info;
      });
    },

    async deleteCheckpoint(name, id) {
      assertCheckpointId(id);
      const t0 = Date.now();
      const res = await request('DELETE', spritePath(name, `/checkpoints/${id}`));
      return receipt(t0, res);
    },

    async restore(name, checkpointId) {
      const path = spritePath(name, '/restore');
      assertCheckpointId(checkpointId);
      return limiter.run('restore', async () => {
        const t0 = Date.now();
        const { res } = await requestStream('POST', path, { id: checkpointId });
        return receipt(t0, res);
      });
    },

    async fork(name, checkpointId, newName) {
      const path = spritePath(name, '/fork');
      assertCheckpointId(checkpointId);
      assertSpriteName(newName);
      return limiter.run('fork', async () => {
        const t0 = Date.now();
        const { events, res } = await requestStream('POST', path, { id: checkpointId, new_sprite_name: newName });
        const done = events.find((e) => e.type === 'fork');
        if (!done) throw new SpritesApiError('POST', path, res.status, 'the fork stream ended without a result');
        const sprite = toSpriteInfo(done.sprite, str(done.sprite_name) ?? newName);
        sprite.forkOf = { sprite: name, checkpoint: checkpointId };
        return { ...receipt(t0, res), sprite };
      });
    },

    async exec(name, command, opts) {
      // stream: false leaves out the stdout and stderr events, so the answer is the status line and one final event.
      const body: Json = { command, stream: false };
      if (opts?.timeoutMs !== undefined) body.timeout_ms = Math.min(Math.max(1, Math.round(opts.timeoutMs)), MAX_EXEC_TIMEOUT_MS);
      if (opts?.env && Object.keys(opts.env).length > 0) body.env = { ...opts.env };
      if (opts?.dir) body.dir = absolutePath(opts.dir);
      const { truncated: _truncated, ...result } = await runExec(name, body);
      return result;
    },

    async writeFile(name, path, bytes) {
      const res = await request('PUT', spritePath(name, '/fs/write'), undefined, {
        raw: bytes,
        query: { path: absolutePath(path), mkdirParents: 'true' },
      });
      await res.arrayBuffer().catch(() => undefined);
    },

    async readFile(name, path) {
      const target = shellQuote(absolutePath(path));
      const result = await runExec(name, {
        command: `if [ -f ${target} ]; then base64 < ${target}; else exit ${MISSING_FILE_EXIT_CODE}; fi`,
        stream: false,
        max_output_bytes: MAX_EXEC_OUTPUT_BYTES,
      });
      if (result.code === MISSING_FILE_EXIT_CODE) return null;
      if (result.code !== 0 || result.timedOut) {
        throw new Error(`could not read ${path} on ${name}: exit ${result.code} ${result.stderr.trim().slice(0, 200)}`);
      }
      if (result.truncated) throw new Error(`could not read ${path} on ${name}: the file is too large to read through exec`);
      return new Uint8Array(Buffer.from(result.stdout.replace(/\s+/g, ''), 'base64'));
    },

    serviceUrl(name, service) {
      assertSpriteName(name);
      if (service !== 'pit') throw new Error(`unknown service ${String(service)}`);
      return `http://pit--${name}.sprite.internal`;
    },

    async bootId(name) {
      const result = await runExec(name, { command: 'cat /proc/sys/kernel/random/boot_id', stream: false });
      const id = result.stdout.trim();
      if (result.code !== 0 || !id) throw new Error(`could not read the boot id of ${name}: exit ${result.code}`);
      return id;
    },
  };
}
