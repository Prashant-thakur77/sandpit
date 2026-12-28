// The local stand-in driver: each Sprite is a folder on this machine.
//
//   <dataDir>/sprites/<name>/root/              the "machine"
//   <dataDir>/sprites/<name>/checkpoints/<id>/  full copies of root/
//   <dataDir>/sprites/<name>/meta.json          labels, status, checkpoint list
//   <dataDir>/sprites/<name>/boot               random id, rewritten on restore and cold start
//
// This driver is for trusted, scripted commands only. `exec` runs a real shell on this machine
// with its working directory and environment pointed at the Sprite's folder; the path checks catch
// mistakes, they are not a sandbox. It is never given model-written commands.

import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { OpsLimiter } from '@sandpit/core';
import { assertCheckpointId, assertMayDestroy, assertSpriteName, isValidSpriteName } from '../names.js';
import type { CheckpointInfo, ExecResult, OpReceipt, SpriteDriver, SpriteInfo } from '../types.js';
import { assertCommandStaysInside, assertInside, resolveSpritePath } from './paths.js';

export { PathEscapeError } from './paths.js';

const execFileAsync = promisify(execFile);

const WHERE = 'laptop stand-in' as const;
const DEFAULT_EXEC_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
const TIMEOUT_EXIT_CODE = 124;

export interface ServiceContext {
  name: string;
  root: string;
  port: number;
  env: Record<string, string>;
}

export type ServiceCommand = (ctx: ServiceContext) => { cmd: string; args: string[] } | null;

export interface LocalDriverOptions {
  /** SANDPIT_DATA. Sprites live under <dataDir>/sprites/. */
  dataDir: string;
  /** Every checkpoint, restore and fork runs through this. */
  limiter: OpsLimiter;
  /** Returns the command that runs the pit service for a Sprite, or null if it has none. */
  serviceCommand?: ServiceCommand | null;
  /** Checked for SANDPIT_ALLOW_DESTROY_ANY. Default: none set. */
  env?: Record<string, string | undefined>;
  /** How many checkpoints to keep per Sprite. Default 100, like the platform. */
  keepCheckpoints?: number;
  /** How long `start` waits for GET /health. Default 15000. */
  healthTimeoutMs?: number;
}

export interface LocalDriver extends SpriteDriver {
  readonly kind: 'local';
  readonly where: 'laptop stand-in';
  /** The Sprite's root folder on this machine. */
  rootOf(name: string): string;
  /** Stops every service process this driver started. */
  close(): Promise<void>;
}

export class LocalDriverError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'LocalDriverError';
    this.code = code;
  }
}

interface Meta {
  name: string;
  labels: string[];
  status: 'running' | 'stopped';
  createdAt: string;
  forkOf?: { sprite: string; checkpoint: string };
  template?: 'pit' | 'line';
  /** True once `start` has been asked to run the service; `restore` then brings it back. */
  service: boolean;
  checkpoints: CheckpointInfo[];
}

interface Service {
  child: ChildProcess;
  port: number;
  exited: Promise<void>;
  done: boolean;
  tail: string;
}

// Process groups of running services, killed if this process exits without closing its drivers.
const liveGroups = new Set<number>();
let exitHookSet = false;
function trackGroup(pid: number): void {
  liveGroups.add(pid);
  if (exitHookSet) return;
  exitHookSet = true;
  process.once('exit', () => {
    for (const group of liveGroups) killGroup(group, 'SIGKILL');
  });
}

function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? resolvePort(port) : reject(new Error('no free port'))));
    });
  });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createLocalDriver(options: LocalDriverOptions): LocalDriver {
  const dataDir = resolve(options.dataDir);
  const spritesDir = join(dataDir, 'sprites');
  const limiter = options.limiter;
  const serviceCommand = options.serviceCommand ?? null;
  const guardEnv = options.env ?? {};
  const keep = options.keepCheckpoints ?? 100;
  const healthTimeoutMs = options.healthTimeoutMs ?? 15_000;
  const services = new Map<string, Service>();
  // One chain per Sprite so start, stop, checkpoint, restore and destroy do not overlap.
  const chains = new Map<string, Promise<unknown>>();

  function locked<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const prev = chains.get(name) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    chains.set(
      name,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  // Folder helpers. Names and ids are validated first, so they cannot hold "/" or "..".
  function spriteDir(name: string): string {
    assertSpriteName(name);
    const dir = join(spritesDir, name);
    if (dirname(dir) !== spritesDir) throw new LocalDriverError('bad_path', `bad Sprite folder for ${name}`);
    return dir;
  }
  const rootOf = (name: string) => join(spriteDir(name), 'root');
  const metaPath = (name: string) => join(spriteDir(name), 'meta.json');
  const bootPath = (name: string) => join(spriteDir(name), 'boot');
  function checkpointDir(name: string, id: string): string {
    assertCheckpointId(id);
    const base = join(spriteDir(name), 'checkpoints');
    const dir = join(base, id);
    if (dirname(dir) !== base) throw new LocalDriverError('bad_path', `bad checkpoint folder for ${id}`);
    return dir;
  }

  async function readMeta(name: string): Promise<Meta | null> {
    try {
      return JSON.parse(await readFile(metaPath(name), 'utf8')) as Meta;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async function needMeta(name: string): Promise<Meta> {
    const meta = await readMeta(name);
    if (!meta) throw new LocalDriverError('not_found', `no Sprite named ${name}`);
    return meta;
  }

  async function writeMeta(meta: Meta): Promise<void> {
    const path = metaPath(meta.name);
    const tmp = `${path}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(meta, null, 2));
    await rename(tmp, path);
  }

  async function newBoot(name: string): Promise<string> {
    const id = randomUUID();
    await writeFile(bootPath(name), id + '\n');
    return id;
  }

  function toInfo(meta: Meta): SpriteInfo {
    const info: SpriteInfo = { name: meta.name, labels: [...meta.labels], status: meta.status, createdAt: meta.createdAt };
    if (meta.forkOf) info.forkOf = { ...meta.forkOf };
    return info;
  }

  // Gives the owner read, write and search access to a folder and everything in it, so a tree
  // that a command locked (chmod 000) can still be removed. Links are not followed.
  async function makeWritable(target: string): Promise<void> {
    assertInside(spritesDir, target, 'folder to unlock');
    try {
      await execFileAsync('chmod', ['-R', 'u+rwX', '--', target]);
    } catch {
      // Best effort: whatever could not be changed shows up when the folder is removed.
    }
  }

  // Lets the owner read every folder and file under `dir` and returns what it changed, with the
  // modes they had. Only entries the owner could not read are touched.
  async function openForReading(dir: string): Promise<{ rel: string; mode: number }[]> {
    const changed: { rel: string; mode: number }[] = [];
    async function visit(abs: string, rel: string): Promise<void> {
      let info;
      try {
        info = await lstat(abs);
      } catch {
        return;
      }
      if (info.isSymbolicLink()) return;
      const mode = info.mode & 0o7777;
      if (info.isDirectory()) {
        if ((mode & 0o500) !== 0o500) {
          try {
            await chmod(abs, mode | 0o500);
            changed.push({ rel, mode });
          } catch {
            return;
          }
        }
        let names: string[];
        try {
          names = await readdir(abs);
        } catch {
          return;
        }
        for (const entry of names) await visit(join(abs, entry), join(rel, entry));
      } else if (info.isFile() && (mode & 0o400) === 0) {
        try {
          await chmod(abs, mode | 0o400);
          changed.push({ rel, mode });
        } catch {
          // Not ours to change.
        }
      }
    }
    await visit(dir, '');
    return changed;
  }

  // Full copy of a folder. Both ends must be inside this Sprite store.
  // A tree with folders its owner cannot read (a wreck ran chmod 000) is copied too: those
  // entries are opened for the copy and get their old modes back, in the source and in the copy.
  async function copyTree(from: string, to: string): Promise<void> {
    assertInside(spritesDir, from, 'copy source');
    assertInside(spritesDir, to, 'copy target');
    try {
      await execFileAsync('cp', ['-a', '--reflink=auto', from, to]);
      return;
    } catch (err) {
      await removeTree(to);
      const opened = await openForReading(from);
      if (opened.length === 0) throw err;
      try {
        await execFileAsync('cp', ['-a', '--reflink=auto', from, to]);
      } finally {
        // Deepest first, so a folder is locked again only after what is inside it.
        for (const { rel, mode } of opened.reverse()) {
          for (const base of [to, from]) {
            try {
              await chmod(join(base, rel), mode);
            } catch {
              // The copy may have stopped before it got here.
            }
          }
        }
      }
    }
  }

  // Removes a folder of this Sprite store. If part of it is locked, the owner's access is put
  // back first: only on that folder, and only because it is about to be deleted.
  async function removeTree(target: string): Promise<void> {
    assertInside(spritesDir, target, 'folder to remove');
    if (resolve(target) === spritesDir) throw new LocalDriverError('bad_path', 'refusing to remove the Sprite store');
    try {
      await rm(target, { recursive: true, force: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EACCES' && code !== 'EPERM' && code !== 'ENOTEMPTY') throw err;
      await makeWritable(target);
      await rm(target, { recursive: true, force: true });
    }
  }

  // The environment a Sprite's commands and service see. Nothing from this process is passed on.
  function spriteEnv(name: string, extra?: Record<string, string>): Record<string, string> {
    const root = rootOf(name);
    return {
      ...(extra ?? {}),
      HOME: join(root, 'home'),
      SANDPIT_ROOT: root,
      npm_config_prefix: join(root, 'global'),
      PATH: [join(root, 'global', 'bin'), dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    };
  }

  function serviceAlive(name: string): Service | null {
    const service = services.get(name);
    return service && !service.done ? service : null;
  }

  async function startService(name: string): Promise<void> {
    if (!serviceCommand) return;
    if (serviceAlive(name)) return;
    services.delete(name);
    const root = rootOf(name);
    const port = await freePort();
    const env = { ...spriteEnv(name), PORT: String(port) };
    const spec = serviceCommand({ name, root, port, env });
    if (!spec) return;
    const cwd = join(root, 'home');
    await mkdir(cwd, { recursive: true });
    const child = spawn(spec.cmd, spec.args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const service: Service = { child, port, done: false, tail: '', exited: Promise.resolve() };
    const keepTail = (chunk: Buffer) => {
      service.tail = (service.tail + chunk.toString('utf8')).slice(-2000);
    };
    child.stdout?.on('data', keepTail);
    child.stderr?.on('data', keepTail);
    service.exited = new Promise<void>((done) => {
      const finish = () => {
        service.done = true;
        if (child.pid) liveGroups.delete(child.pid);
        done();
      };
      child.once('exit', finish);
      child.once('error', (err) => {
        service.tail += String(err);
        finish();
      });
    });
    if (child.pid) trackGroup(child.pid);
    services.set(name, service);

    const deadline = Date.now() + healthTimeoutMs;
    for (;;) {
      if (service.done) {
        services.delete(name);
        throw new LocalDriverError('service_failed', `the pit service for ${name} stopped before it was ready: ${service.tail.trim()}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) });
        await res.arrayBuffer();
        if (res.ok) return;
      } catch {
        // Not listening yet.
      }
      if (Date.now() >= deadline) {
        await stopService(name);
        throw new LocalDriverError('service_failed', `the pit service for ${name} did not answer /health in ${healthTimeoutMs} ms`);
      }
      await sleep(50);
    }
  }

  // SIGTERM, then SIGKILL after 2 seconds.
  async function stopService(name: string): Promise<void> {
    const service = services.get(name);
    if (!service) return;
    services.delete(name);
    const pid = service.child.pid;
    if (service.done || !pid) return;
    killGroup(pid, 'SIGTERM');
    const gone = await Promise.race([service.exited.then(() => true), sleep(2000).then(() => false)]);
    if (!gone) {
      killGroup(pid, 'SIGKILL');
      await Promise.race([service.exited, sleep(2000)]);
    }
    liveGroups.delete(pid);
  }

  const receipt = (t0: number): OpReceipt => ({ ms: Date.now() - t0, where: WHERE });

  const driver: LocalDriver = {
    kind: 'local',
    where: WHERE,
    supportsExec: true,
    rootOf,

    async create(name, opts) {
      const dir = spriteDir(name);
      return locked(name, async () => {
        if (await readMeta(name)) throw new LocalDriverError('already_exists', `a Sprite named ${name} already exists`);
        const root = join(dir, 'root');
        await mkdir(join(root, 'home'), { recursive: true });
        await mkdir(join(root, 'global'), { recursive: true });
        if (opts.template === 'pit') {
          // An empty pit. The golden image content is put in by the setup code, not here.
          await mkdir(join(root, 'home', '.config', 'sandpit'), { recursive: true });
          await mkdir(join(root, 'opt', 'pit'), { recursive: true });
        }
        await mkdir(join(dir, 'checkpoints'), { recursive: true });
        const meta: Meta = {
          name,
          labels: [...(opts.labels ?? [])],
          status: 'running',
          createdAt: new Date().toISOString(),
          service: false,
          checkpoints: [],
        };
        if (opts.template) meta.template = opts.template;
        await writeMeta(meta);
        await newBoot(name);
        return toInfo(meta);
      });
    },

    async get(name) {
      const meta = await readMeta(name);
      return meta ? toInfo(meta) : null;
    },

    async list(prefix) {
      let names: string[];
      try {
        names = await readdir(spritesDir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw err;
      }
      const out: SpriteInfo[] = [];
      for (const name of names.sort()) {
        if (!isValidSpriteName(name)) continue;
        if (prefix && !name.startsWith(prefix)) continue;
        const meta = await readMeta(name);
        if (meta) out.push(toInfo(meta));
      }
      return out;
    },

    async destroy(name) {
      assertMayDestroy(name, guardEnv);
      const dir = spriteDir(name);
      return locked(name, async () => {
        const t0 = Date.now();
        await needMeta(name);
        await stopService(name);
        await removeTree(dir);
        return receipt(t0);
      });
    },

    async start(name) {
      spriteDir(name);
      return locked(name, async () => {
        const t0 = Date.now();
        const meta = await needMeta(name);
        // Starting a stopped Sprite is a cold start, so it gets a new boot id.
        if (meta.status !== 'running') await newBoot(name);
        meta.status = 'running';
        meta.service = true;
        await writeMeta(meta);
        await startService(name);
        return receipt(t0);
      });
    },

    async stop(name) {
      spriteDir(name);
      return locked(name, async () => {
        const t0 = Date.now();
        const meta = await needMeta(name);
        await stopService(name);
        meta.status = 'stopped';
        meta.service = false;
        await writeMeta(meta);
        return receipt(t0);
      });
    },

    async checkpoint(name, id, comment) {
      const target = checkpointDir(name, id);
      return limiter.run('checkpoint', () =>
        locked(name, async () => {
          const t0 = Date.now();
          const meta = await needMeta(name);
          if (meta.checkpoints.some((c) => c.id === id)) {
            throw new LocalDriverError('checkpoint_already_exists', `${name} already has a checkpoint ${id}`);
          }
          const tmp = join(spriteDir(name), 'checkpoints', `.tmp-${randomUUID()}`);
          try {
            await copyTree(rootOf(name), tmp);
            await rename(tmp, target);
          } catch (err) {
            await removeTree(tmp);
            throw err;
          }
          const info: CheckpointInfo = { id, createdAt: new Date().toISOString() };
          if (comment !== undefined) info.comment = comment;
          meta.checkpoints.push(info);
          // Keep only the newest ones, like the platform.
          const dropped = meta.checkpoints.length > keep ? meta.checkpoints.splice(0, meta.checkpoints.length - keep) : [];
          await writeMeta(meta);
          for (const old of dropped) await removeTree(checkpointDir(name, old.id));
          return { ...receipt(t0), id };
        }),
      );
    },

    async listCheckpoints(name) {
      const meta = await needMeta(name);
      return meta.checkpoints.map((c) => ({ ...c }));
    },

    async deleteCheckpoint(name, id) {
      const target = checkpointDir(name, id);
      return locked(name, async () => {
        const t0 = Date.now();
        const meta = await needMeta(name);
        if (!meta.checkpoints.some((c) => c.id === id)) {
          throw new LocalDriverError('checkpoint_not_found', `${name} has no checkpoint ${id}`);
        }
        meta.checkpoints = meta.checkpoints.filter((c) => c.id !== id);
        await writeMeta(meta);
        await removeTree(target);
        return receipt(t0);
      });
    },

    async restore(name, checkpointId) {
      const source = checkpointDir(name, checkpointId);
      return limiter.run('restore', () =>
        locked(name, async () => {
          const t0 = Date.now();
          const meta = await needMeta(name);
          if (!meta.checkpoints.some((c) => c.id === checkpointId)) {
            throw new LocalDriverError('checkpoint_not_found', `${name} has no checkpoint ${checkpointId}`);
          }
          const dir = spriteDir(name);
          const root = join(dir, 'root');
          const incoming = join(dir, `.root-new-${randomUUID()}`);
          const outgoing = join(dir, `.root-old-${randomUUID()}`);
          try {
            await copyTree(source, incoming);
          } catch (err) {
            await removeTree(incoming);
            throw err;
          }
          // Stop the service, swap the root, give the Sprite a new boot id, start the service again.
          await stopService(name);
          await rename(root, outgoing);
          await rename(incoming, root);
          await removeTree(outgoing);
          await newBoot(name);
          if (meta.status === 'running' && meta.service) await startService(name);
          return receipt(t0);
        }),
      );
    },

    async fork(name, checkpointId, newName) {
      const source = checkpointDir(name, checkpointId);
      const newDir = spriteDir(newName);
      return limiter.run('fork', () =>
        locked(newName, async () => {
          const t0 = Date.now();
          const meta = await needMeta(name);
          if (!meta.checkpoints.some((c) => c.id === checkpointId)) {
            throw new LocalDriverError('checkpoint_not_found', `${name} has no checkpoint ${checkpointId}`);
          }
          if (await readMeta(newName)) {
            throw new LocalDriverError('already_exists', `a Sprite named ${newName} already exists`);
          }
          // The fork gets the checkpoint's files only: no checkpoints and no service of its own yet.
          await mkdir(join(newDir, 'checkpoints'), { recursive: true });
          try {
            await copyTree(source, join(newDir, 'root'));
          } catch (err) {
            await removeTree(newDir);
            throw err;
          }
          const forkMeta: Meta = {
            name: newName,
            labels: [...meta.labels],
            status: 'stopped',
            createdAt: new Date().toISOString(),
            forkOf: { sprite: name, checkpoint: checkpointId },
            service: false,
            checkpoints: [],
          };
          if (meta.template) forkMeta.template = meta.template;
          await writeMeta(forkMeta);
          await newBoot(newName);
          return { ...receipt(t0), sprite: toInfo(forkMeta) };
        }),
      );
    },

    async exec(name, command, opts) {
      await needMeta(name);
      const root = rootOf(name);
      const home = join(root, 'home');
      await mkdir(home, { recursive: true });
      const cwd = opts?.dir ? resolveSpritePath(root, opts.dir, 'exec dir') : assertInside(root, home, 'exec dir');
      assertCommandStaysInside(command, root, cwd);
      const env = spriteEnv(name, opts?.env);
      const timeoutMs = opts?.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS;
      const t0 = Date.now();
      return new Promise<ExecResult>((done, reject) => {
        const child = spawn('/bin/sh', ['-lc', command], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const out: Buffer[] = [];
        const err: Buffer[] = [];
        let outBytes = 0;
        let errBytes = 0;
        let timedOut = false;
        child.stdout?.on('data', (chunk: Buffer) => {
          if (outBytes < MAX_OUTPUT_BYTES) out.push(chunk);
          outBytes += chunk.length;
        });
        child.stderr?.on('data', (chunk: Buffer) => {
          if (errBytes < MAX_OUTPUT_BYTES) err.push(chunk);
          errBytes += chunk.length;
        });
        const timer = setTimeout(() => {
          timedOut = true;
          if (child.pid) killGroup(child.pid, 'SIGKILL');
        }, timeoutMs);
        child.once('error', (e) => {
          clearTimeout(timer);
          reject(e);
        });
        child.once('close', (code, signal) => {
          clearTimeout(timer);
          done({
            code: timedOut ? TIMEOUT_EXIT_CODE : (code ?? (signal ? 137 : -1)),
            stdout: Buffer.concat(out).toString('utf8'),
            stderr: Buffer.concat(err).toString('utf8'),
            ms: Date.now() - t0,
            timedOut,
          });
        });
      });
    },

    async writeFile(name, path, bytes) {
      await needMeta(name);
      const target = resolveSpritePath(rootOf(name), path, 'file path');
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    },

    async readFile(name, path) {
      await needMeta(name);
      const target = resolveSpritePath(rootOf(name), path, 'file path');
      try {
        return new Uint8Array(await readFile(target));
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;
        throw err;
      }
    },

    serviceUrl(name, service) {
      assertSpriteName(name);
      if (service !== 'pit') throw new LocalDriverError('no_service', `unknown service ${String(service)}`);
      if (!serviceCommand) {
        throw new LocalDriverError(
          'no_service',
          'this local driver was made without a serviceCommand, so local Sprites have no pit service to reach',
        );
      }
      const running = serviceAlive(name);
      if (!running) {
        throw new LocalDriverError('service_not_running', `the pit service for ${name} is not running; call start("${name}") first`);
      }
      return `http://127.0.0.1:${running.port}`;
    },

    async bootId(name) {
      await needMeta(name);
      return (await readFile(bootPath(name), 'utf8')).trim();
    },

    async close() {
      await Promise.all([...services.keys()].map((name) => stopService(name)));
    },
  };

  return driver;
}
