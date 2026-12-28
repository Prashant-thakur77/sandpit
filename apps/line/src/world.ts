// The world the Line works in: the driver, the connectors, the ops limiter, the database and the pits.
// Everything is made from the environment that is passed in; this file reads no global state.
import { execFile } from 'node:child_process';
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createConnectors } from '@sandpit/connectors';
import type { ConnectorMode, Connectors, ConnectorsConfig } from '@sandpit/connectors';
import { createOpsLimiter, dotColor } from '@sandpit/core';
import type { OpsLimiter, PlaytestVerdict, Where } from '@sandpit/core';
import { createDriverFromEnv } from '@sandpit/drivers';
import type { SpriteDriver } from '@sandpit/drivers';
import { openDb } from './db.js';
import type { Db, GameRow } from './db.js';
import { createPitClient } from './pit.js';
import type { Pit } from './pit.js';

const execFileAsync = promisify(execFile);

export type Env = Record<string, string | undefined>;

export interface WorldOptions {
  env: Env;
  /** The repository root. Default: found from this file. */
  repoDir?: string;
  /** Wraps the driver (tests record calls and inject failures with this). */
  wrapDriver?: (driver: SpriteDriver) => SpriteDriver;
  /** The ops limiter. Default: the standard 25 a minute. */
  limiter?: OpsLimiter;
}

export interface World {
  env: Env;
  repoDir: string;
  dataDir: string;
  alias: string;
  port: number;
  maxSprites: number;
  where: Where;
  db: Db;
  driver: SpriteDriver;
  connectors: Connectors;
  limiter: OpsLimiter;
  pit: Pit;
  /** The time now, as an ISO string. */
  now(): string;
  /** The name of the child's starting Sprite. */
  pitName(): string;
  /** Takes the lock for a scope. Null when it is held and `wait` is false or the wait ran out. */
  lock(scope: string, what: string, waitMs?: number): Promise<(() => void) | null>;
  busy(scope: string): string | null;
  /** Runs work that may finish after the answer was sent. `idle()` waits for all of it. */
  background(work: Promise<unknown>): void;
  idle(): Promise<void>;
  /** The kit tarball every pit is made from, packed once into SANDPIT_DATA/kit/. */
  kitTgz(): Promise<string>;
  /** Makes sure the Sprite exists with golden content, a running pit, the `golden` checkpoint, a game and its start dot. */
  ensurePit(name: string, alias?: string): Promise<GameRow>;
  /** Play-tests a running machine and makes the `start` dot of a game. With no checkpoint id given, one is taken as `d<id>`. */
  startDot(game: GameRow, checkpointId?: string): Promise<number>;
  /** Takes a checkpoint through the driver (and so through the ops limiter). */
  checkpoint(name: string, id: string, comment?: string): Promise<void>;
  /** Deletes a checkpoint. False when this driver cannot delete one. */
  deleteCheckpoint(name: string, id: string): Promise<boolean>;
  close(): Promise<void>;
}

const MODES: readonly ConnectorMode[] = ['gateway', 'direct', 'local', 'replay'];

export function repoRoot(): string {
  return fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/u, '');
}

function connectorsFromEnv(env: Env, dataDir: string, repoDir: string, db: Db, now: () => string): Connectors {
  const mode = (MODES as readonly string[]).includes(env.SANDPIT_CONNECTORS ?? '') ? (env.SANDPIT_CONNECTORS as ConnectorMode) : 'local';
  const config: ConnectorsConfig = {
    mode,
    dataDir,
    fixturesDir: join(repoDir, 'fixtures', 'replay'),
    memoryStore: db.memoryStore(),
    folderKv: { get: (key) => db.kvGet(`folder:${key}`) ?? undefined, set: (key, value) => db.kvSet(`folder:${key}`, value) },
    onCall: (call) => {
      try {
        db.insertCall({ at: now(), provider: call.provider, op: call.op, status: call.status, ms: call.ms, standIn: call.standIn });
      } catch { /* a count that cannot be written never stops the call */ }
    },
  };
  if (env.SANDPIT_GATEWAY) config.gatewayBase = env.SANDPIT_GATEWAY;
  if (env.SANDPIT_SPEAK_MODEL) config.speakModel = env.SANDPIT_SPEAK_MODEL;
  const connections: NonNullable<ConnectorsConfig['connections']> = {};
  if (env.SANDPIT_CONN_ANTHROPIC) connections.anthropic = env.SANDPIT_CONN_ANTHROPIC;
  if (env.SANDPIT_CONN_DEEPGRAM) connections.deepgram = env.SANDPIT_CONN_DEEPGRAM;
  if (env.SANDPIT_CONN_PINECONE) connections.pinecone = env.SANDPIT_CONN_PINECONE;
  if (env.SANDPIT_CONN_BOX) connections.box = env.SANDPIT_CONN_BOX;
  config.connections = connections;
  // Direct mode is for laptop development alone; a Sprite never holds a key.
  if (mode === 'direct') {
    const keys: NonNullable<ConnectorsConfig['keys']> = {};
    if (env.ANTHROPIC_API_KEY) keys.anthropic = env.ANTHROPIC_API_KEY;
    if (env.DEEPGRAM_API_KEY) keys.deepgram = env.DEEPGRAM_API_KEY;
    if (env.PINECONE_API_KEY) keys.pinecone = env.PINECONE_API_KEY;
    if (env.PINECONE_INDEX_HOST) keys.pineconeIndexHost = env.PINECONE_INDEX_HOST;
    if (env.BOX_DEVELOPER_TOKEN) keys.box = env.BOX_DEVELOPER_TOKEN;
    config.keys = keys;
  }
  return createConnectors(config);
}

export function createWorld(options: WorldOptions): World {
  const env = options.env;
  const repoDir = options.repoDir ?? repoRoot();
  const dataDir = resolve(env.SANDPIT_DATA || '.sandpit');
  mkdirSync(dataDir, { recursive: true });
  const alias = env.SANDPIT_ALIAS || 'sample';
  const pitMjs = join(repoDir, 'apps', 'pit', 'dist', 'pit.mjs');
  const limiter = options.limiter ?? createOpsLimiter();
  const db = openDb(join(dataDir, 'line.db'));
  const now = () => new Date().toISOString();

  const base = createDriverFromEnv({ ...env, SANDPIT_DATA: dataDir }, {
    limiter,
    // The local pit: the bundled pit service, run with the Sprite's own environment.
    serviceCommand: () => ({ cmd: process.execPath, args: [pitMjs, 'serve'] }),
  });
  const driver = options.wrapDriver ? options.wrapDriver(base) : base;
  const connectors = connectorsFromEnv(env, dataDir, repoDir, db, now);
  const pit = createPitClient(driver);

  // The stand-in keeps every checkpoint as a full copy. A file that is the same as in the checkpoint
  // before it is turned into a hard link to that one, so a line of dots does not fill the disk.
  // Checkpoints are never written into, and no two paths of one checkpoint are linked by this.
  const thinBase = new Map<string, string>();
  function thin(name: string, id: string): void {
    if (driver.kind !== 'local' || env.SANDPIT_THIN_CHECKPOINTS === '0') return;
    const spriteDir = join(dataDir, 'sprites', name);
    const dir = join(spriteDir, 'checkpoints', id);
    let against = thinBase.get(name);
    if (against === undefined || !existsSync(against)) {
      against = undefined;
      try {
        const meta = JSON.parse(readFileSync(join(spriteDir, 'meta.json'), 'utf8')) as { checkpoints?: { id: string }[]; forkOf?: { sprite: string; checkpoint: string } };
        const prior = (meta.checkpoints ?? []).filter((c) => c.id !== id).pop();
        if (prior) against = join(spriteDir, 'checkpoints', prior.id);
        else if (meta.forkOf) against = join(dataDir, 'sprites', meta.forkOf.sprite, 'checkpoints', meta.forkOf.checkpoint);
      } catch { /* no base to link against */ }
    }
    thinBase.set(name, dir);
    if (against === undefined || against === dir || !existsSync(against) || !existsSync(dir)) return;
    const walk = (rel: string): void => {
      for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
        const path = join(rel, entry.name);
        if (entry.isDirectory()) { walk(path); continue; }
        if (!entry.isFile()) continue;
        const mine = lstatSync(join(dir, path));
        const theirs = lstatSync(join(against, path), { throwIfNoEntry: false });
        if (!theirs || !theirs.isFile() || theirs.ino === mine.ino || theirs.size !== mine.size || theirs.mtimeMs !== mine.mtimeMs || theirs.mode !== mine.mode) continue;
        if (!readFileSync(join(dir, path)).equals(readFileSync(join(against, path)))) continue;
        const tmp = join(dir, `${path}.sandpit-link`);
        linkSync(join(against, path), tmp);
        renameSync(tmp, join(dir, path));
      }
    };
    try { walk(''); } catch { /* a checkpoint that could not be thinned is still whole */ }
  }

  const held = new Map<string, string>();
  const waiters = new Map<string, (() => void)[]>();
  const pending = new Set<Promise<unknown>>();
  let kit: Promise<string> | null = null;

  async function packKit(): Promise<string> {
    const given = env.SANDPIT_KIT_TGZ;
    if (given && existsSync(given)) return resolve(given);
    const dir = join(dataDir, 'kit');
    mkdirSync(dir, { recursive: true });
    const have = readdirSync(dir).find((name) => name.endsWith('.tgz'));
    if (have) return join(dir, have);
    await execFileAsync('pnpm', ['--filter', '@sandpit/kit', 'pack', '--pack-destination', dir], { cwd: repoDir, timeout: 170_000 });
    const made = readdirSync(dir).find((name) => name.endsWith('.tgz'));
    if (!made) throw new Error('packing the kit made no tarball');
    return join(dir, made);
  }

  const world: World = {
    env, repoDir, dataDir, alias,
    port: Number(env.SANDPIT_PORT || 8787),
    maxSprites: Number(env.SANDPIT_MAX_SPRITES || 8),
    where: driver.where,
    db, driver, connectors, limiter, pit, now,
    pitName: () => `pit-${alias}`,

    async lock(scope, what, waitMs = 0) {
      const deadline = Date.now() + waitMs;
      while (held.has(scope)) {
        const left = deadline - Date.now();
        if (left <= 0) return null;
        await new Promise<void>((done) => {
          const list = waiters.get(scope) ?? [];
          const timer = setTimeout(done, left);
          list.push(() => { clearTimeout(timer); done(); });
          waiters.set(scope, list);
        });
      }
      held.set(scope, what);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        held.delete(scope);
        const list = waiters.get(scope) ?? [];
        waiters.delete(scope);
        for (const wake of list) wake();
      };
    },
    busy: (scope) => held.get(scope) ?? null,

    background(work) {
      const tracked = work.catch(() => undefined).finally(() => { pending.delete(tracked); });
      pending.add(tracked);
    },
    async idle() {
      while (pending.size > 0) await Promise.all([...pending]);
    },

    kitTgz() {
      kit ??= packKit();
      return kit;
    },

    async ensurePit(name, forAlias = alias) {
      const existing = db.games().find((g) => g.sprite === name && g.alias === forAlias);
      let info = await driver.get(name);
      if (existing && info) {
        await driver.start(name);
        return existing;
      }
      if (!info) info = await driver.create(name, { labels: ['pit', 'model'], template: 'pit' });
      const listed = await driver.listCheckpoints(name);
      if (!listed.some((c) => c.id === 'golden')) {
        if (driver.kind === 'local') {
          if (!existsSync(pitMjs)) throw new Error(`the pit bundle is missing: run "pnpm --filter @sandpit/pit build" (${pitMjs})`);
          const tgz = await world.kitTgz();
          const made = await driver.exec(name, `node "$SANDPIT_PIT_MJS" golden --template cat --alias ${forAlias}`, {
            timeoutMs: 420_000,
            env: { SANDPIT_PIT_MJS: pitMjs, SANDPIT_KIT_TGZ: tgz, npm_config_cache: join(homedir(), '.npm'), npm_config_update_notifier: 'false' },
          });
          if (made.code !== 0) throw new Error(`the golden pit could not be made: ${`${made.stderr}${made.stdout}`.trim().slice(-600)}`);
        } else {
          // On a real Sprite setup has put the bundle and the kit under /opt/sandpit.
          const made = await driver.exec(name, `node /opt/sandpit/pit.mjs golden --template cat --alias ${forAlias}`, { timeoutMs: 420_000 });
          if (made.code !== 0) throw new Error(`the golden pit could not be made: ${`${made.stderr}${made.stdout}`.trim().slice(-600)}`);
        }
        await driver.start(name);
        await world.checkpoint(name, 'golden', 'the golden pit');
      } else {
        await driver.start(name);
      }
      if (existing) return existing;
      const state = await pit.state(name);
      const gameName = typeof (state.game as { name?: unknown } | null)?.name === 'string' ? (state.game as { name: string }).name : 'Cat Game';
      const game = db.insertGame({ alias: forAlias, name: gameName, sprite: name, createdAt: now() });
      await world.startDot(game, 'golden');
      return db.game(game.id) as GameRow;
    },

    async startDot(game, given) {
      const t0 = Date.now();
      let verdict: PlaytestVerdict;
      try {
        verdict = await pit.playtest(game.sprite);
      } catch {
        verdict = { works: false, reason: 'threw', detail: 'the pit did not answer', movedPx: 0, hashChanges: 0, ms: 0, checkedBuild: false };
      }
      const sha = (await pit.state(game.sprite).catch(() => null))?.files.find((f) => f.path === 'game.json')?.sha256;
      const id = db.nextDotId();
      const sentence = 'a cat game';
      const checkpointId = given ?? `d${id}`;
      if (given === undefined) await world.checkpoint(game.sprite, checkpointId, sentence);
      db.tx(() => {
        db.insertDot({
          id, gameId: game.id, seq: 1, kind: 'start', sentence, path: null, summary: 'A new game.', works: verdict.works, verdict,
          holderSprite: game.sprite, checkpointId, scope: 'machine', parentDot: null, createdAt: now(), msTotal: Date.now() - t0, usd: 0,
          steps: [], color: dotColor(sentence), whereRan: driver.where,
        });
        db.setGame(game.id, { currentDot: id });
        db.kvSet(`at:${game.sprite}`, String(id));
        if (sha) db.kvSet(`sha:${id}`, sha);
      });
      return id;
    },

    async checkpoint(name, id, comment) {
      await driver.checkpoint(name, id, comment);
      thin(name, id);
    },

    async deleteCheckpoint(name, id) {
      const native = (driver as SpriteDriver & { deleteCheckpoint?: (name: string, id: string) => Promise<unknown> }).deleteCheckpoint;
      if (typeof native === 'function') {
        await native.call(driver, name, id);
        return true;
      }
      if (driver.kind !== 'local') return false;
      // The stand-in keeps each checkpoint as a folder and a line in meta.json.
      const dir = join(dataDir, 'sprites', name);
      const metaFile = join(dir, 'meta.json');
      const meta = JSON.parse(await readFile(metaFile, 'utf8')) as { checkpoints: { id: string }[] };
      if (!meta.checkpoints.some((c) => c.id === id)) return false;
      meta.checkpoints = meta.checkpoints.filter((c) => c.id !== id);
      await writeFile(metaFile, `${JSON.stringify(meta, null, 2)}\n`);
      await rm(join(dir, 'checkpoints', id), { recursive: true, force: true });
      return true;
    },

    async close() {
      await world.idle();
      const closing = base as SpriteDriver & { close?: () => Promise<void> };
      if (typeof closing.close === 'function') await closing.close();
      db.close();
    },
  };
  return world;
}
