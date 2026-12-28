// Shared helpers for the Line tests: a real local driver and a real pit in a temp SANDPIT_DATA.
// The kit tarball and the pit bundle are made once and shared by every test file.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SayEvent } from '@sandpit/core';
import type { SpriteDriver } from '@sandpit/drivers';
import type { Hono } from 'hono';
import { createApp, createWorld, prepareBuilds, repoRoot } from '../src/index.js';
import type { World, WorldOptions } from '../src/index.js';

export const repoDir = repoRoot();
const made: string[] = [];

/**
 * A new data folder under the OS temp dir. When the temp volume has no room for a pit and its
 * checkpoints (it is small, and one user's share of it can be full), the folder is made under
 * the repository's ignored `.sandpit/tmp` instead. Either way it is removed by `cleanTemp`.
 */
export function tempData(prefix: string, needMb = 300): string {
  let base = tmpdir();
  const probe = join(base, `sandpit-line-probe-${process.pid}-${Date.now()}`);
  try {
    writeFileSync(probe, Buffer.alloc(needMb * 1024 * 1024));
  } catch {
    base = join(repoDir, '.sandpit', 'tmp');
    mkdirSync(base, { recursive: true });
  } finally {
    rmSync(probe, { force: true });
  }
  const dir = mkdtempSync(join(base, `sandpit-line-${prefix}-`));
  made.push(dir);
  return dir;
}

export function cleanTemp(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

function newest(dir: string): number {
  let latest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    latest = Math.max(latest, entry.isDirectory() ? newest(full) : statSync(full).mtimeMs);
  }
  return latest;
}

function withLock<T>(name: string, work: () => T): T {
  const lock = join(tmpdir(), `sandpit-line-${name}.lock`);
  const deadline = Date.now() + 240_000;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      // A lock left by a run that was stopped is taken over after five minutes.
      const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (age > 300_000) rmSync(lock, { recursive: true, force: true });
      else if (Date.now() > deadline) throw new Error(`could not take the ${name} lock`);
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
  try {
    return work();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

let kit: string | null = null;
/** Builds the pit bundle and the page when they are stale, and packs the kit once for all test files. */
export function sharedBuilds(): { kitTgz: string } {
  if (kit) return { kitTgz: kit };
  kit = withLock('build', () => {
    prepareBuilds(repoDir, join(tmpdir(), 'sandpit-line-none'));
    const stamp = Math.floor(Math.max(newest(join(repoDir, 'packages', 'kit', 'src')), newest(join(repoDir, 'packages', 'kit', 'templates'))));
    const dir = join(tmpdir(), `sandpit-line-kit-${stamp}`);
    const have = existsSync(dir) ? readdirSync(dir).find((name) => name.endsWith('.tgz')) : undefined;
    if (have) return join(dir, have);
    const staging = mkdtempSync(join(tmpdir(), 'sandpit-line-kitpack-'));
    execFileSync('pnpm', ['--filter', '@sandpit/kit', 'pack', '--pack-destination', staging], { cwd: repoDir, stdio: 'ignore', timeout: 170_000 });
    const file = readdirSync(staging).find((name) => name.endsWith('.tgz'));
    if (!file) throw new Error('packing the kit made no tarball');
    mkdirSync(dir, { recursive: true });
    renameSync(join(staging, file), join(dir, file));
    rmSync(staging, { recursive: true, force: true });
    return join(dir, file);
  });
  return { kitTgz: kit };
}

export interface TestLine {
  world: World;
  app: Hono;
  dataDir: string;
  /** Every driver call, as `op(arg, arg)`. */
  calls: string[];
  /** Set to make the next call of a driver method fail once. */
  failNext: Map<string, number>;
  close(): Promise<void>;
}

const RECORDED = ['create', 'destroy', 'start', 'stop', 'checkpoint', 'listCheckpoints', 'restore', 'fork', 'exec', 'bootId', 'writeFile', 'readFile', 'deleteCheckpoint'];

/** A Line over a new temp data folder, with its pit made. Driver calls are recorded. */
export async function makeLine(prefix: string, options: { env?: Record<string, string>; needMb?: number; pit?: boolean; wrapConnectors?: WorldOptions['wrapConnectors']; now?: () => string; pitEnv?: Record<string, string>; dataDir?: string; prices?: WorldOptions['prices']; limiter?: WorldOptions['limiter'] } = {}): Promise<TestLine> {
  const { kitTgz } = sharedBuilds();
  const dataDir = options.dataDir ?? tempData(prefix, options.needMb);
  const calls: string[] = [];
  const failNext = new Map<string, number>();
  const wrapDriver = (driver: SpriteDriver): SpriteDriver => new Proxy(driver, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || typeof prop !== 'string') return value;
      return (...args: unknown[]) => {
        if (RECORDED.includes(prop)) calls.push(`${prop}(${args.filter((a) => typeof a === 'string').map((a) => (prop === 'exec' ? String(a).slice(0, 40) : String(a))).join(',')})`);
        const fails = failNext.get(prop) ?? 0;
        if (fails > 0) {
          failNext.set(prop, fails - 1);
          return Promise.reject(new Error(`${prop} failed (injected)`));
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const world = createWorld({
    env: { SANDPIT_DRIVER: 'local', SANDPIT_CONNECTORS: 'local', SANDPIT_DATA: dataDir, SANDPIT_ALIAS: 'sample', SANDPIT_KIT_TGZ: kitTgz, ...(options.env ?? {}) },
    wrapDriver,
    ...(options.wrapConnectors ? { wrapConnectors: options.wrapConnectors } : {}), ...(options.now ? { now: options.now } : {}), ...(options.pitEnv ? { pitEnv: options.pitEnv } : {}), ...(options.prices ? { prices: options.prices } : {}), ...(options.limiter ? { limiter: options.limiter } : {}),
  });
  if (options.pit !== false) await world.ensurePit(world.pitName());
  return { world, app: createApp(world), dataDir, calls, failNext, close: () => world.close() };
}

export async function post(app: Hono, path: string, body?: unknown, cookie?: string): Promise<Response> {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export async function get(app: Hono, path: string, cookie?: string): Promise<Response> {
  return app.request(path, { headers: cookie ? { cookie } : {} });
}

/** The events of one `POST /api/say`, in order. */
export async function sayEvents(app: Hono, body: { scope: string; text: string; as?: string }, cookie?: string): Promise<SayEvent[]> {
  const res = await post(app, '/api/say', body, cookie);
  const text = await res.text();
  return text.split('\n\n').map((part) => part.trim()).filter((part) => part.startsWith('data: ')).map((part) => JSON.parse(part.slice(6)) as SayEvent);
}

export function dotOf(events: SayEvent[]): { id: number; works: boolean; path: string | null; sentence: string } {
  const ev = events.find((e) => e.type === 'dot');
  if (ev?.type !== 'dot') throw new Error(`no dot in ${JSON.stringify(events)}`);
  return ev.dot;
}

/** A POST as the grown-up page sends it: the header and the Line's own Origin. */
export async function grown(app: Hono, path: string, body: unknown = {}, cookie?: string, extra: Record<string, string> = {}): Promise<Response> {
  return app.request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sandpit': '1', origin: 'http://localhost', ...(cookie ? { cookie } : {}), ...extra },
    body: JSON.stringify(body),
  });
}

/** The `name=value` of a cookie a response set, or '' when it set none. */
export function cookieFrom(res: Response): string {
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
