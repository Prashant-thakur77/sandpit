// The Line database: node:sqlite, the schema of contracts section 7 with the addenda columns and tables.
// Small typed helpers; nothing here decides anything.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync as Database } from 'node:sqlite';
import { notebookHash } from '@sandpit/core';
import type { HoodEvent } from '@sandpit/core';
import type { ApprovalKind, ApprovalRow, ChangePath, DotKind, DotRow, DotScope, MoveHow, MoveReceipt, OrderRow, PairRow, ParkedRow, PlaytestVerdict, Where, WordRow } from '@sandpit/core';

// `node:sqlite` has no name without its prefix, and some loaders drop the prefix from a static import.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

type Sql = string | number | bigint | null | Uint8Array;
type Row = Record<string, unknown>;

const MIGRATIONS: string[] = [
  `
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE games (id INTEGER PRIMARY KEY, alias TEXT NOT NULL, name TEXT NOT NULL, sprite TEXT NOT NULL, created_at TEXT NOT NULL, current_dot INTEGER);
CREATE TABLE dots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER NOT NULL, seq INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('start','change','both-a','both-b','night','drawing','carry')),
  sentence TEXT NOT NULL, heard_raw TEXT, path TEXT CHECK (path IN ('rule','quick','builder')),
  summary TEXT NOT NULL DEFAULT '', caption TEXT NOT NULL DEFAULT '',
  works INTEGER NOT NULL, verdict_json TEXT NOT NULL,
  holder_sprite TEXT NOT NULL, checkpoint_id TEXT NOT NULL, scope TEXT NOT NULL CHECK (scope IN ('machine','files')),
  parent_dot INTEGER, created_at TEXT NOT NULL, ms_total INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0,
  steps_json TEXT NOT NULL DEFAULT '[]', color TEXT NOT NULL DEFAULT '#888888',
  folder_file_id TEXT, folder_version INTEGER, indexed INTEGER NOT NULL DEFAULT 0, where_ran TEXT NOT NULL);
CREATE TABLE moves (id INTEGER PRIMARY KEY, game_id INTEGER NOT NULL, at TEXT NOT NULL, from_dot INTEGER, to_dot INTEGER NOT NULL,
  how TEXT NOT NULL CHECK (how IN ('pull','memory','order','button','forward','guest-reset')), phrase TEXT, memory_json TEXT, ms INTEGER NOT NULL, boot_before TEXT, boot_after TEXT, ahead_sprite TEXT,
  checkpoint_id TEXT, notebook_before TEXT, notebook_after TEXT, kept_json TEXT NOT NULL DEFAULT '[]', where_ran TEXT NOT NULL);
CREATE TABLE words (word TEXT PRIMARY KEY, source TEXT NOT NULL CHECK (source IN ('fixed','named','sample')), created_at TEXT NOT NULL, crossed_at TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, key TEXT NOT NULL, said TEXT NOT NULL, created_at TEXT NOT NULL, crossed_at TEXT);
CREATE TABLE parked (id INTEGER PRIMARY KEY, game_id INTEGER NOT NULL, sentence TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('waiting','tried','kept','binned','crossed')), night_dot INTEGER);
CREATE TABLE acts (id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, because TEXT NOT NULL, because_ref TEXT, dot_id INTEGER, move_id INTEGER, outcome TEXT, game_id INTEGER);
CREATE TABLE approvals (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('consent','publish','site','delete-all')), payload TEXT NOT NULL, raised_at TEXT NOT NULL, decided_at TEXT, decision TEXT CHECK (decision IN ('yes','no')), game_id INTEGER);
CREATE TABLE calls (id INTEGER PRIMARY KEY, at TEXT NOT NULL, provider TEXT NOT NULL, op TEXT NOT NULL, status INTEGER NOT NULL, ms INTEGER NOT NULL, stand_in INTEGER NOT NULL DEFAULT 0, game_id INTEGER);
CREATE TABLE visitors (id TEXT PRIMARY KEY, fork TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, changes INTEGER NOT NULL DEFAULT 0, wrecks INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, live INTEGER NOT NULL DEFAULT 1, last_seen_at TEXT NOT NULL);
CREATE TABLE nights (id INTEGER PRIMARY KEY, date TEXT NOT NULL, job TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT NOT NULL, ms INTEGER NOT NULL);
CREATE TABLE pairs (id INTEGER PRIMARY KEY, game_id INTEGER NOT NULL, sentence TEXT NOT NULL, dot_a INTEGER, dot_b INTEGER, fork_sprite TEXT, keys_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL CHECK (status IN ('building','ready','kept-a','kept-b','dropped')), created_at TEXT NOT NULL);
CREATE TABLE memory_docs (namespace TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (namespace, id));
CREATE INDEX dots_game ON dots (game_id, seq);
CREATE INDEX moves_game ON moves (game_id, id);
`,
  // The event feed of "Under the hood": one row a step, capped, oldest dropped. No sound, no key, no visitor id.
  `
CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, scope TEXT NOT NULL, sprite TEXT NOT NULL DEFAULT '',
  dot_id INTEGER, run INTEGER, phase TEXT NOT NULL DEFAULT '', ms INTEGER, ok INTEGER NOT NULL DEFAULT 1, text TEXT NOT NULL DEFAULT '', data_json TEXT NOT NULL DEFAULT '{}');
CREATE INDEX events_run ON events (run);
`,
];

export interface GameRow { id: number; alias: string; name: string; sprite: string; createdAt: string; currentDot: number | null }

/** One row of `dots`, whole. */
export interface DotFull extends DotRow {
  heardRaw: string | null;
  summary: string;
  caption: string;
  verdict: PlaytestVerdict;
  holderSprite: string;
  checkpointId: string;
  scope: DotScope;
  msTotal: number;
  usd: number;
  steps: string[];
  color: string;
  folderFileId: string | null;
  folderVersion: number | null;
  indexed: boolean;
  whereRan: string;
}

export interface NewDot {
  id: number; gameId: number; seq: number; kind: DotKind; sentence: string; heardRaw?: string | null; path: ChangePath | null;
  summary: string; works: boolean; verdict: PlaytestVerdict; holderSprite: string; checkpointId: string; scope: DotScope;
  parentDot: number | null; createdAt: string; msTotal: number; usd: number; steps: string[]; color: string; whereRan: string;
}

export interface MoveFull {
  id: number; gameId: number; at: string; fromDot: number | null; toDot: number; how: MoveHow; phrase: string | null;
  memory: unknown; ms: number; bootBefore: string | null; bootAfter: string | null; aheadSprite: string | null;
  checkpointId: string | null; notebookBefore: string | null; notebookAfter: string | null; kept: string[]; whereRan: string;
}

export interface NewMove {
  gameId: number; at: string; fromDot: number | null; toDot: number; how: MoveHow; phrase?: string | null; memory?: unknown;
  ms: number; bootBefore: string; bootAfter: string; aheadSprite: string | null; checkpointId: string;
  notebookBefore: string; notebookAfter: string; kept: string[]; whereRan: Where;
}

export interface VisitorRow {
  id: string; fork: string; startedAt: string; endedAt: string | null; changes: number; wrecks: number; usd: number; live: boolean; lastSeenAt: string;
}

export interface ActRow { id: number; at: string; kind: string; text: string; because: string; becauseRef: string | null; dotId: number | null; moveId: number | null; outcome: string | null; gameId: number | null }
export interface CallRow { id: number; at: string; provider: string; op: string; status: number; ms: number; standIn: boolean; gameId: number | null }

function parse<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string') return fallback;
  try { return JSON.parse(text) as T; } catch { return fallback; }
}

function toGame(r: Row): GameRow {
  return { id: r.id as number, alias: r.alias as string, name: r.name as string, sprite: r.sprite as string, createdAt: r.created_at as string, currentDot: (r.current_dot as number | null) ?? null };
}

function toDot(r: Row): DotFull {
  return {
    id: r.id as number, gameId: r.game_id as number, seq: r.seq as number, kind: r.kind as DotKind, sentence: r.sentence as string,
    heardRaw: (r.heard_raw as string | null) ?? null, path: (r.path as ChangePath | null) ?? null,
    summary: r.summary as string, caption: r.caption as string, works: r.works === 1,
    verdict: parse<PlaytestVerdict>(r.verdict_json, { works: false, reason: 'threw', movedPx: 0, hashChanges: 0, ms: 0, checkedBuild: false }),
    holderSprite: r.holder_sprite as string, checkpointId: r.checkpoint_id as string, scope: r.scope as DotScope,
    parentDot: (r.parent_dot as number | null) ?? null, createdAt: r.created_at as string, msTotal: r.ms_total as number, usd: r.usd as number,
    steps: parse<string[]>(r.steps_json, []), color: r.color as string,
    folderFileId: (r.folder_file_id as string | null) ?? null, folderVersion: (r.folder_version as number | null) ?? null,
    indexed: r.indexed === 1, whereRan: r.where_ran as string,
  };
}

function toMove(r: Row): MoveFull {
  return {
    id: r.id as number, gameId: r.game_id as number, at: r.at as string, fromDot: (r.from_dot as number | null) ?? null, toDot: r.to_dot as number,
    how: r.how as MoveHow, phrase: (r.phrase as string | null) ?? null, memory: parse<unknown>(r.memory_json, null), ms: r.ms as number,
    bootBefore: (r.boot_before as string | null) ?? null, bootAfter: (r.boot_after as string | null) ?? null, aheadSprite: (r.ahead_sprite as string | null) ?? null,
    checkpointId: (r.checkpoint_id as string | null) ?? null, notebookBefore: (r.notebook_before as string | null) ?? null,
    notebookAfter: (r.notebook_after as string | null) ?? null, kept: parse<string[]>(r.kept_json, []), whereRan: r.where_ran as string,
  };
}

function toPair(r: Row): PairRow {
  return {
    id: r.id as number, gameId: r.game_id as number, sentence: r.sentence as string, dotA: (r.dot_a as number | null) ?? null, dotB: (r.dot_b as number | null) ?? null,
    forkSprite: (r.fork_sprite as string | null) ?? null, status: r.status as PairRow['status'], createdAt: r.created_at as string,
  };
}

function toEvent(r: Row): HoodEvent {
  return {
    id: r.id as number, at: r.at as string, kind: r.kind as HoodEvent['kind'], scope: r.scope as HoodEvent['scope'], sprite: r.sprite as string,
    dotId: (r.dot_id as number | null) ?? null, run: (r.run as number | null) ?? null, phase: r.phase as string, ms: (r.ms as number | null) ?? null,
    ok: r.ok === 1, text: r.text as string, data: parse<HoodEvent['data']>(r.data_json, {}),
  };
}

function toVisitor(r: Row): VisitorRow {
  return {
    id: r.id as string, fork: r.fork as string, startedAt: r.started_at as string, endedAt: (r.ended_at as string | null) ?? null,
    changes: r.changes as number, wrecks: r.wrecks as number, usd: r.usd as number, live: r.live === 1, lastSeenAt: r.last_seen_at as string,
  };
}

export interface Db {
  readonly raw: Database;
  close(): void;
  tx<T>(fn: () => T): T;
  kvGet(key: string): string | null;
  kvSet(key: string, value: string): void;
  kvDel(key: string): void;
  kvJson<T>(key: string): T | null;
  /** Hands out the next dot id. An id is never handed out twice, used or not. */
  nextDotId(): number;
  insertGame(g: { alias: string; name: string; sprite: string; createdAt: string }): GameRow;
  game(id: number): GameRow | null;
  gameByAlias(alias: string): GameRow | null;
  games(): GameRow[];
  setGame(id: number, fields: { sprite?: string; currentDot?: number | null; name?: string }): void;
  insertDot(d: NewDot): DotFull;
  dot(id: number): DotFull | null;
  dotsOf(gameIds: readonly number[]): DotFull[];
  setDot(id: number, fields: Partial<{ holderSprite: string; scope: DotScope; kind: DotKind; works: boolean; verdict: PlaytestVerdict; summary: string; caption: string; folderFileId: string | null; folderVersion: number | null; indexed: boolean; sentence: string; heardRaw: string | null; steps: string[] }>): void;
  insertMove(m: NewMove): number;
  move(id: number): MoveFull | null;
  movesOf(gameIds: readonly number[]): MoveFull[];
  orders(): OrderRow[];
  insertOrder(key: string, said: string, at: string): number;
  notebook(): { words: Row[]; orders: Row[]; parked: Row[] };
  notebookHash(): string;
  insertAct(a: { at: string; kind: string; text: string; because: string; becauseRef?: string | null; dotId?: number | null; moveId?: number | null; outcome?: string | null; gameId?: number | null }): number;
  acts(gameId?: number | null): ActRow[];
  insertCall(c: { at: string; provider: string; op: string; status: number; ms: number; standIn: boolean; gameId?: number | null }): void;
  calls(): CallRow[];
  callCounts(): { provider: string; calls: number; standIn: number }[];
  insertVisitor(v: { id: string; fork: string; at: string }): VisitorRow;
  visitor(id: string): VisitorRow | null;
  openVisitors(): VisitorRow[];
  setVisitor(id: string, fields: Partial<{ endedAt: string | null; changes: number; wrecks: number; usd: number; live: boolean; lastSeenAt: string }>): void;
  insertPair(p: { gameId: number; sentence: string; dotA: number | null; at: string }): PairRow;
  pair(id: number): PairRow | null;
  /** The pair of a game that is still building or waiting for a pick. */
  openPair(gameId: number): PairRow | null;
  pairs(): PairRow[];
  setPair(id: number, fields: Partial<{ dotA: number | null; dotB: number | null; forkSprite: string | null; status: PairRow['status']; keys: unknown[] }>): void;
  insertApproval(a: { kind: ApprovalKind; payload: Record<string, unknown>; at: string; gameId?: number | null; decision?: 'yes' | 'no' }): number;
  approvals(): ApprovalRow[];
  decideApproval(id: number, decision: 'yes' | 'no', at: string): void;
  wordRows(): WordRow[];
  insertWord(word: string, source: WordRow['source'], at: string): void;
  parkedRows(): ParkedRow[];
  setAct(id: number, outcome: string): void;
  /** Writes one event of the feed and drops the oldest past `cap`. Returns the event with its id. */
  insertEvent(e: Omit<HoodEvent, 'id'>, cap: number): HoodEvent;
  /** Events with an id above `id`, oldest earliest, at most `limit`. With `newest` the newest `limit` of them. */
  eventsSince(id: number, limit: number, newest?: boolean): HoodEvent[];
  eventsOfRun(run: number): HoodEvent[];
  eventCount(): number;
  dotCount(): number;
  memoryStore(): { get(ns: string, id: string): string | undefined; put(ns: string, id: string, json: string): void; delete(ns: string, id: string): void; list(ns: string): { id: string; json: string }[] };
}

const DOT_COLUMNS: Record<string, string> = {
  holderSprite: 'holder_sprite', scope: 'scope', kind: 'kind', works: 'works', verdict: 'verdict_json', summary: 'summary', caption: 'caption', folderFileId: 'folder_file_id',
  folderVersion: 'folder_version', indexed: 'indexed', sentence: 'sentence', heardRaw: 'heard_raw', steps: 'steps_json',
};
const VISITOR_COLUMNS: Record<string, string> = { endedAt: 'ended_at', changes: 'changes', wrecks: 'wrecks', usd: 'usd', live: 'live', lastSeenAt: 'last_seen_at' };

function sqlValue(v: unknown): Sql {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === undefined || v === null) return null;
  if (Array.isArray(v) || (typeof v === 'object' && !(v instanceof Uint8Array))) return JSON.stringify(v);
  return v as Sql;
}

/** Opens (and if needed creates or upgrades) the Line database. `:memory:` is allowed for tests. */
export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const version = (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let v = version; v < MIGRATIONS.length; v += 1) {
    raw.exec('BEGIN');
    try {
      raw.exec(MIGRATIONS[v] ?? '');
      raw.exec(`PRAGMA user_version = ${v + 1}`);
      raw.exec('COMMIT');
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  }

  const all = (sql: string, ...args: Sql[]): Row[] => raw.prepare(sql).all(...args) as Row[];
  const one = (sql: string, ...args: Sql[]): Row | undefined => raw.prepare(sql).get(...args) as Row | undefined;
  const run = (sql: string, ...args: Sql[]) => raw.prepare(sql).run(...args);
  const marks = (n: number) => Array.from({ length: n }, () => '?').join(',');
  let depth = 0;

  function update(table: string, columns: Record<string, string>, key: Sql, fields: Record<string, unknown>): void {
    const sets: string[] = [];
    const values: Sql[] = [];
    for (const [name, value] of Object.entries(fields)) {
      const column = columns[name];
      if (!column || value === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(sqlValue(value));
    }
    if (sets.length > 0) run(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`, ...values, key);
  }

  const db: Db = {
    raw,
    close() { raw.close(); },
    tx<T>(fn: () => T): T {
      if (depth > 0) return fn();
      raw.exec('BEGIN IMMEDIATE');
      depth += 1;
      try {
        const out = fn();
        raw.exec('COMMIT');
        return out;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      } finally {
        depth -= 1;
      }
    },
    kvGet(key) { return (one('SELECT value FROM kv WHERE key = ?', key)?.value as string | undefined) ?? null; },
    kvSet(key, value) { run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value); },
    kvDel(key) { run('DELETE FROM kv WHERE key = ?', key); },
    kvJson<T>(key: string): T | null { return parse<T | null>(db.kvGet(key), null); },
    nextDotId() {
      return db.tx(() => {
        const stored = Number(db.kvGet('next_dot_id') ?? '0');
        const highest = (one('SELECT COALESCE(MAX(id), 0) AS m FROM dots')?.m as number) ?? 0;
        const id = Math.max(stored, highest + 1, 1);
        db.kvSet('next_dot_id', String(id + 1));
        return id;
      });
    },
    insertGame(g) {
      const res = run('INSERT INTO games (alias, name, sprite, created_at) VALUES (?, ?, ?, ?)', g.alias, g.name, g.sprite, g.createdAt);
      return db.game(Number(res.lastInsertRowid)) as GameRow;
    },
    game(id) { const r = one('SELECT * FROM games WHERE id = ?', id); return r ? toGame(r) : null; },
    gameByAlias(alias) {
      // The game a child picked in "My games" is their game; with no pick it is the newest one.
      const picked = Number(db.kvGet(`activegame:${alias}`) ?? '0');
      const chosen = picked > 0 ? one('SELECT * FROM games WHERE id = ? AND alias = ?', picked, alias) : undefined;
      const r = chosen ?? one('SELECT * FROM games WHERE alias = ? ORDER BY id DESC LIMIT 1', alias);
      return r ? toGame(r) : null;
    },
    games() { return all('SELECT * FROM games ORDER BY id').map(toGame); },
    setGame(id, fields) { update('games', { sprite: 'sprite', currentDot: 'current_dot', name: 'name' }, id, fields); if (fields.currentDot === null) run('UPDATE games SET current_dot = NULL WHERE id = ?', id); },
    insertDot(d) {
      run(
        `INSERT INTO dots (id, game_id, seq, kind, sentence, heard_raw, path, summary, works, verdict_json, holder_sprite, checkpoint_id, scope, parent_dot, created_at, ms_total, usd, steps_json, color, where_ran)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        d.id, d.gameId, d.seq, d.kind, d.sentence, d.heardRaw ?? null, d.path, d.summary, d.works ? 1 : 0, JSON.stringify(d.verdict),
        d.holderSprite, d.checkpointId, d.scope, d.parentDot, d.createdAt, Math.round(d.msTotal), d.usd, JSON.stringify(d.steps), d.color, d.whereRan,
      );
      return db.dot(d.id) as DotFull;
    },
    dot(id) { const r = one('SELECT * FROM dots WHERE id = ?', id); return r ? toDot(r) : null; },
    dotsOf(gameIds) {
      if (gameIds.length === 0) return [];
      return all(`SELECT * FROM dots WHERE game_id IN (${marks(gameIds.length)}) ORDER BY seq, id`, ...gameIds).map(toDot);
    },
    setDot(id, fields) { update('dots', DOT_COLUMNS, id, fields); },
    insertMove(m) {
      const res = run(
        `INSERT INTO moves (game_id, at, from_dot, to_dot, how, phrase, memory_json, ms, boot_before, boot_after, ahead_sprite, checkpoint_id, notebook_before, notebook_after, kept_json, where_ran)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.gameId, m.at, m.fromDot, m.toDot, m.how, m.phrase ?? null, m.memory === undefined || m.memory === null ? null : JSON.stringify(m.memory),
        Math.round(m.ms), m.bootBefore, m.bootAfter, m.aheadSprite, m.checkpointId, m.notebookBefore, m.notebookAfter, JSON.stringify(m.kept), m.whereRan,
      );
      return Number(res.lastInsertRowid);
    },
    move(id) { const r = one('SELECT * FROM moves WHERE id = ?', id); return r ? toMove(r) : null; },
    movesOf(gameIds) {
      if (gameIds.length === 0) return [];
      return all(`SELECT * FROM moves WHERE game_id IN (${marks(gameIds.length)}) ORDER BY id`, ...gameIds).map(toMove);
    },
    orders() {
      return all('SELECT * FROM orders ORDER BY id').map((r) => ({ id: r.id as number, key: r.key as string, said: r.said as string, createdAt: r.created_at as string, crossedAt: (r.crossed_at as string | null) ?? null }));
    },
    insertOrder(key, said, at) { return Number(run('INSERT INTO orders (key, said, created_at) VALUES (?, ?, ?)', key, said, at).lastInsertRowid); },
    notebook() {
      return { words: all('SELECT * FROM words ORDER BY word'), orders: all('SELECT * FROM orders ORDER BY id'), parked: all('SELECT * FROM parked ORDER BY id') };
    },
    notebookHash() { return `sha256:${notebookHash(db.notebook())}`; },
    insertAct(a) {
      return Number(run(
        'INSERT INTO acts (at, kind, text, because, because_ref, dot_id, move_id, outcome, game_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        a.at, a.kind, a.text, a.because, a.becauseRef ?? null, a.dotId ?? null, a.moveId ?? null, a.outcome ?? null, a.gameId ?? null,
      ).lastInsertRowid);
    },
    acts(gameId) {
      const rows = gameId === undefined || gameId === null ? all('SELECT * FROM acts ORDER BY id') : all('SELECT * FROM acts WHERE game_id = ? OR game_id IS NULL ORDER BY id', gameId);
      return rows.map((r) => ({
        id: r.id as number, at: r.at as string, kind: r.kind as string, text: r.text as string, because: r.because as string,
        becauseRef: (r.because_ref as string | null) ?? null, dotId: (r.dot_id as number | null) ?? null, moveId: (r.move_id as number | null) ?? null,
        outcome: (r.outcome as string | null) ?? null, gameId: (r.game_id as number | null) ?? null,
      }));
    },
    insertCall(c) {
      run('INSERT INTO calls (at, provider, op, status, ms, stand_in, game_id) VALUES (?, ?, ?, ?, ?, ?, ?)', c.at, c.provider, c.op, c.status, Math.round(c.ms), c.standIn ? 1 : 0, c.gameId ?? null);
    },
    calls() {
      return all('SELECT * FROM calls ORDER BY id').map((r) => ({
        id: r.id as number, at: r.at as string, provider: r.provider as string, op: r.op as string, status: r.status as number,
        ms: r.ms as number, standIn: r.stand_in === 1, gameId: (r.game_id as number | null) ?? null,
      }));
    },
    callCounts() {
      return all('SELECT provider, COUNT(*) AS calls, SUM(stand_in) AS stand_in FROM calls GROUP BY provider ORDER BY provider')
        .map((r) => ({ provider: r.provider as string, calls: r.calls as number, standIn: (r.stand_in as number | null) ?? 0 }));
    },
    insertVisitor(v) {
      run('INSERT INTO visitors (id, fork, started_at, last_seen_at) VALUES (?, ?, ?, ?)', v.id, v.fork, v.at, v.at);
      return db.visitor(v.id) as VisitorRow;
    },
    visitor(id) { const r = one('SELECT * FROM visitors WHERE id = ?', id); return r ? toVisitor(r) : null; },
    openVisitors() { return all('SELECT * FROM visitors WHERE ended_at IS NULL ORDER BY started_at').map(toVisitor); },
    setVisitor(id, fields) {
      update('visitors', VISITOR_COLUMNS, id, fields);
    },
    insertPair(p) {
      const res = run("INSERT INTO pairs (game_id, sentence, dot_a, status, created_at) VALUES (?, ?, ?, 'building', ?)", p.gameId, p.sentence, p.dotA, p.at);
      return db.pair(Number(res.lastInsertRowid)) as PairRow;
    },
    pair(id) { const r = one('SELECT * FROM pairs WHERE id = ?', id); return r ? toPair(r) : null; },
    openPair(gameId) { const r = one("SELECT * FROM pairs WHERE game_id = ? AND status IN ('building','ready') ORDER BY id DESC LIMIT 1", gameId); return r ? toPair(r) : null; },
    pairs() { return all('SELECT * FROM pairs ORDER BY id').map(toPair); },
    setPair(id, fields) { update('pairs', { dotA: 'dot_a', dotB: 'dot_b', forkSprite: 'fork_sprite', status: 'status', keys: 'keys_json' }, id, fields); if (fields.forkSprite === null) run('UPDATE pairs SET fork_sprite = NULL WHERE id = ?', id); },
    insertApproval(a) {
      const decided = a.decision !== undefined;
      return Number(run('INSERT INTO approvals (kind, payload, raised_at, decided_at, decision, game_id) VALUES (?, ?, ?, ?, ?, ?)', a.kind, JSON.stringify(a.payload), a.at, decided ? a.at : null, a.decision ?? null, a.gameId ?? null).lastInsertRowid);
    },
    approvals() {
      return all('SELECT * FROM approvals ORDER BY id').map((r) => ({
        id: r.id as number, kind: r.kind as ApprovalKind, payload: parse<Record<string, unknown>>(r.payload, {}), raisedAt: r.raised_at as string,
        decidedAt: (r.decided_at as string | null) ?? null, decision: (r.decision as 'yes' | 'no' | null) ?? null,
      }));
    },
    decideApproval(id, decision, at) { run('UPDATE approvals SET decision = ?, decided_at = ? WHERE id = ?', decision, at, id); },
    wordRows() {
      return all('SELECT * FROM words ORDER BY created_at, word').map((r) => ({ word: r.word as string, source: r.source as WordRow['source'], createdAt: r.created_at as string, crossedAt: (r.crossed_at as string | null) ?? null }));
    },
    insertWord(word, source, at) { run('INSERT INTO words (word, source, created_at) VALUES (?, ?, ?) ON CONFLICT(word) DO UPDATE SET crossed_at = NULL', word, source, at); },
    parkedRows() {
      return all('SELECT * FROM parked ORDER BY id').map((r) => ({ id: r.id as number, gameId: r.game_id as number, sentence: r.sentence as string, createdAt: r.created_at as string, status: r.status as ParkedRow['status'], nightDot: (r.night_dot as number | null) ?? null }));
    },
    setAct(id, outcome) { run('UPDATE acts SET outcome = ? WHERE id = ?', outcome, id); },
    insertEvent(e, cap) {
      const res = run('INSERT INTO events (at, kind, scope, sprite, dot_id, run, phase, ms, ok, text, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        e.at, e.kind, e.scope, e.sprite, e.dotId, e.run, e.phase, e.ms, e.ok ? 1 : 0, e.text, JSON.stringify(e.data));
      const id = Number(res.lastInsertRowid);
      if (id > cap) run('DELETE FROM events WHERE id <= ?', id - cap);
      return { ...e, id };
    },
    eventsSince(id, limit, newest = false) {
      const rows = newest
        ? all('SELECT * FROM events WHERE id > ? ORDER BY id DESC LIMIT ?', id, limit).reverse()
        : all('SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?', id, limit);
      return rows.map(toEvent);
    },
    eventsOfRun(runId) { return all('SELECT * FROM events WHERE run = ? ORDER BY id', runId).map(toEvent); },
    eventCount() { return Number(one('SELECT COUNT(*) AS n FROM events')?.n ?? 0); },
    dotCount() { return Number(one('SELECT COUNT(*) AS n FROM dots')?.n ?? 0); },
    memoryStore() {
      return {
        get: (ns, id) => one('SELECT json FROM memory_docs WHERE namespace = ? AND id = ?', ns, id)?.json as string | undefined,
        put: (ns, id, json) => { run('INSERT INTO memory_docs (namespace, id, json) VALUES (?, ?, ?) ON CONFLICT(namespace, id) DO UPDATE SET json = excluded.json', ns, id, json); },
        delete: (ns, id) => { run('DELETE FROM memory_docs WHERE namespace = ? AND id = ?', ns, id); },
        list: (ns) => all('SELECT id, json FROM memory_docs WHERE namespace = ? ORDER BY id', ns).map((r) => ({ id: r.id as string, json: r.json as string })),
      };
    },
  };
  return db;
}

export type { MoveReceipt };
