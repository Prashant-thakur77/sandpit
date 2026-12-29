// The world the Line works in: the driver, the connectors, the ops limiter, the database and the pits.
// Everything is made from the environment that is passed in; this file reads no global state.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createConnectors } from '@sandpit/connectors';
import type { ConnectorMode, Connectors, ConnectorsConfig } from '@sandpit/connectors';
import { DEFAULT_REGISTRY_HOST, createOpsLimiter, dotColor } from '@sandpit/core';
import type { OpsLimiter, PlaytestVerdict, PriceTable, Where } from '@sandpit/core';
import { createDriverFromEnv } from '@sandpit/drivers';
import type { SpriteDriver } from '@sandpit/drivers';
import { openDb } from './db.js';
import { callEvent, createEvents, watchDriver, watchLimiter } from './events.js';
import type { Events } from './events.js';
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
  /** Swaps connectors (tests put a scripted hearing or model here). */
  wrapConnectors?: (connectors: Connectors) => Connectors;
  /** A price table in place of the built-in one (tests give known prices). */
  prices?: PriceTable;
  /** Extra environment words for the local pit service (tests point its builder at a scripted model). */
  pitEnv?: Record<string, string>;
  /** The clock. Default: the system clock. */
  now?: () => string;
}

export interface World {
  env: Env;
  repoDir: string;
  dataDir: string;
  alias: string;
  port: number;
  maxSprites: number;
  /** Set when a price table was given; otherwise the built-in one is used. */
  prices?: PriceTable;
  where: Where;
  db: Db;
  driver: SpriteDriver;
  connectors: Connectors;
  limiter: OpsLimiter;
  pit: Pit;
  /** The event feed of "Under the hood". */
  events: Events;
  /** When this world was made, in milliseconds. */
  startedAt: number;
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
  startDot(game: GameRow, checkpointId?: string, sentence?: string): Promise<number>;
  /** Takes a checkpoint through the driver (and so through the ops limiter). */
  checkpoint(name: string, id: string, comment?: string): Promise<void>;
  /** The secret that signs the parent session: SANDPIT_SESSION_SECRET, or one made once into SANDPIT_DATA/secret. */
  secret(): string;
  /** Deletes a checkpoint. False when it was not there or could not be deleted. */
  deleteCheckpoint(name: string, id: string): Promise<boolean>;
  /** Keeps the Line's own copy of a game's newest working playable (one file a game), for the watch page. */
  keepPlayable(gameId: number, dotId: number, bytes: Uint8Array): Promise<void>;
  /** That copy, or null when there is none. */
  keptPlayable(gameId: number): Uint8Array | null;
  /** Keeps the packed game of one dot on the Line, so a dot can be played beside another without moving any machine. */
  keepDotPlayable(dotId: number, bytes: Uint8Array): void;
  dotPlayable(dotId: number): Uint8Array | null;
  close(): Promise<void>;
}

const MODES: readonly ConnectorMode[] = ['gateway', 'direct', 'local', 'replay'];

export function repoRoot(): string {
  return fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/u, '');
}

function connectorsFromEnv(env: Env, dataDir: string, repoDir: string, db: Db, now: () => string, events: Events): Connectors {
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
      callEvent(events, call);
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

/** The settings the pit's builder needs to reach a model, as `NAME=value` words for env(1). */
function pitModelEnv(env: Env): string[] {
  const names = ['SANDPIT_CONNECTORS', 'SANDPIT_GATEWAY', 'SANDPIT_CONN_ANTHROPIC', 'SANDPIT_MODEL_BUILDER', 'SANDPIT_ALLOWED_HOSTS', 'SANDPIT_JUNK_MB'];
  // Direct mode is for laptop development alone; a real Sprite never holds a key.
  if (env.SANDPIT_CONNECTORS === 'direct') names.push('ANTHROPIC_API_KEY');
  return names.filter((name) => typeof env[name] === 'string' && env[name] !== '').map((name) => `${name}=${env[name] ?? ''}`);
}

export function createWorld(options: WorldOptions): World {
  const env = options.env;
  const repoDir = options.repoDir ?? repoRoot();
  const dataDir = resolve(env.SANDPIT_DATA || '.sandpit');
  mkdirSync(dataDir, { recursive: true });
  const alias = env.SANDPIT_ALIAS || 'sample';
  const pitMjs = join(repoDir, 'apps', 'pit', 'dist', 'pit.mjs');
  const db = openDb(join(dataDir, 'line.db'));
  const now = options.now ?? (() => new Date().toISOString());
  const events = createEvents(db, now);
  // Every wait for a free slot, and every save, restore and copy, is written to the feed as it happens.
  const limiter = watchLimiter(options.limiter ?? createOpsLimiter(), events);
  let secret: string | null = null;

  const base = createDriverFromEnv({ ...env, SANDPIT_DATA: dataDir }, {
    limiter,
    // The local pit: the bundled pit service, run with the Sprite's own environment.
    // A Sprite's service sees nothing of this process; the model settings are handed over by name.
    // The stand-in has no egress policy: the pit's run tool checks hosts against this list in its place.
    serviceCommand: () => ({ cmd: '/usr/bin/env', args: [...pitModelEnv({ SANDPIT_ALLOWED_HOSTS: DEFAULT_REGISTRY_HOST, SANDPIT_JUNK_MB: '5', ...env, ...(options.pitEnv ?? {}) }), process.execPath, pitMjs, 'serve'] }),
    // Under control by grants, when the platform will not list Sprites: the names this Line knows, checked one at a time.
    known: () => {
      const sprites = db.games().map((g) => g.sprite);
      return ['line', `pit-${alias}`, `pit-${alias}-ahead`, 'guest-1', 'guest-2', 'guest-git', ...sprites, ...[`pit-${alias}`, ...sprites].map((s) => `${s}-b`)];
    },
  });
  const driver = watchDriver(options.wrapDriver ? options.wrapDriver(base) : base, events);
  const made = connectorsFromEnv(env, dataDir, repoDir, db, now, events);
  const connectors = options.wrapConnectors ? options.wrapConnectors(made) : made;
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
    env, repoDir, dataDir, alias, ...(options.prices ? { prices: options.prices } : {}),
    port: Number(env.SANDPIT_PORT || 8787),
    maxSprites: Number(env.SANDPIT_MAX_SPRITES || 8),
    where: driver.where,
    db, driver, connectors, limiter, pit, now, events, startedAt: Date.now(),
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
        if (!driver.supportsExec) {
          // Under control by grants the Line cannot run a command on the pit, so it cannot make the golden pit.
          throw new Error(`${name} has no golden checkpoint: run "pnpm setup:sprites", which makes the pit and its golden checkpoint`);
        } else if (driver.kind === 'local') {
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

    async startDot(game, given, said) {
      const t0 = Date.now();
      let verdict: PlaytestVerdict;
      try {
        verdict = await pit.playtest(game.sprite);
      } catch {
        verdict = { works: false, reason: 'threw', detail: 'the pit did not answer', movedPx: 0, hashChanges: 0, ms: 0, checkedBuild: false };
      }
      const state = await pit.state(game.sprite).catch(() => null);
      const sha = state?.files.find((f) => f.path === 'game.json')?.sha256;
      const id = db.nextDotId();
      const sentence = said ?? 'a cat game';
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
        // The settings and the file list of the dot, for "Look inside".
        if (state) {
          db.kvSet(`game:${id}`, JSON.stringify(state.game));
          db.kvSet(`files:${id}`, JSON.stringify(state.files.slice(0, 400)));
        }
      });
      events.emit({ kind: 'dot', scope: game.alias === alias ? 'me' : 'line', sprite: game.sprite, dotId: id, ok: verdict.works, text: `The start dot: ${sentence}.` });
      if (verdict.works) {
        const packed = await pit.pack(game.sprite).catch(() => null);
        if (packed) world.keepDotPlayable(id, packed);
      }
      return id;
    },

    async checkpoint(name, id, comment) {
      await driver.checkpoint(name, id, comment);
      thin(name, id);
    },

    async deleteCheckpoint(name, id) {
      try {
        await driver.deleteCheckpoint(name, id);
        if (thinBase.get(name) === join(dataDir, 'sprites', name, 'checkpoints', id)) thinBase.delete(name);
        return true;
      } catch {
        return false;
      }
    },

    async keepPlayable(gameId, dotId, bytes) {
      const dir = join(dataDir, 'playables');
      mkdirSync(dir, { recursive: true });
      const tmp = join(dir, `${gameId}.tmp`);
      writeFileSync(tmp, bytes);
      renameSync(tmp, join(dir, `${gameId}.html`));
      db.kvSet(`playable:${gameId}`, String(dotId));
    },

    keptPlayable(gameId) {
      const file = join(dataDir, 'playables', `${gameId}.html`);
      return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
    },

    keepDotPlayable(dotId, bytes) {
      try {
        const dir = join(dataDir, 'dotplay');
        mkdirSync(dir, { recursive: true });
        const tmp = join(dir, `${dotId}.tmp`);
        writeFileSync(tmp, bytes);
        renameSync(tmp, join(dir, `${dotId}.html`));
        // The newest 200 are kept; an older dot is played from the family folder when it was filed there.
        const kept = readdirSync(dir).filter((n) => /^\d+\.html$/u.test(n)).map((n) => Number(n.slice(0, -5))).sort((a, b) => a - b);
        for (const old of kept.slice(0, Math.max(0, kept.length - 200))) rmSync(join(dir, `${old}.html`), { force: true });
      } catch { /* a copy that could not be kept is not shown */ }
    },

    dotPlayable(dotId) {
      const file = join(dataDir, 'dotplay', `${dotId}.html`);
      return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
    },

    secret() {
      if (secret !== null) return secret;
      const given = env.SANDPIT_SESSION_SECRET;
      if (given && given.length >= 32) return (secret = given);
      const file = join(dataDir, 'secret');
      if (existsSync(file)) {
        const kept = readFileSync(file, 'utf8').trim();
        if (kept.length >= 32) return (secret = kept);
      }
      const fresh = randomBytes(32).toString('hex');
      writeFileSync(file, `${fresh}\n`, { mode: 0o600 });
      return (secret = fresh);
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
