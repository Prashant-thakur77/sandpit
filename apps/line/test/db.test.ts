import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.js';

describe('the Line database', () => {
  it('has the tables and columns of the contract and its addenda', () => {
    const db = openDb(':memory:');
    const tables = (db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    for (const name of ['kv', 'games', 'dots', 'moves', 'words', 'orders', 'parked', 'acts', 'approvals', 'calls', 'visitors', 'nights', 'pairs', 'memory_docs']) expect(tables).toContain(name);
    const columns = (table: string) => (db.raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((r) => r.name);
    for (const c of ['checkpoint_id', 'notebook_before', 'notebook_after', 'kept_json', 'where_ran']) expect(columns('moves')).toContain(c);
    for (const table of ['acts', 'calls', 'approvals']) expect(columns(table)).toContain('game_id');
    expect(columns('visitors')).toContain('last_seen_at');
    expect((db.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(1);
    const sql = (db.raw.prepare("SELECT sql FROM sqlite_master WHERE name = 'dots'").get() as { sql: string }).sql;
    expect(sql).toContain('AUTOINCREMENT');
    db.close();
  });

  it('never hands out a dot id twice', () => {
    const db = openDb(':memory:');
    expect([db.nextDotId(), db.nextDotId(), db.nextDotId()]).toEqual([1, 2, 3]);
    db.close();
  });

  it('gives the same Notebook hash for the same rows and a new one when a row is added', () => {
    const db = openDb(':memory:');
    const empty = db.notebookHash();
    expect(empty).toMatch(/^sha256:[0-9a-f]{64}$/u);
    db.raw.prepare("INSERT INTO words (word, source, created_at) VALUES ('Zorp', 'named', '2026-12-29T10:00:00Z')").run();
    const one = db.notebookHash();
    expect(one).not.toBe(empty);
    expect(db.notebookHash()).toBe(one);
    db.close();
  });

  it('keeps kv values, counts calls and rolls a failed transaction back', () => {
    const db = openDb(':memory:');
    db.kvSet('a', '1');
    db.kvSet('a', '2');
    expect(db.kvGet('a')).toBe('2');
    db.insertCall({ at: 'now', provider: 'pinecone', op: 'upsert', status: 200, ms: 1, standIn: true });
    expect(db.callCounts()).toEqual([{ provider: 'pinecone', calls: 1, standIn: 1 }]);
    expect(() => db.tx(() => { db.kvSet('b', '1'); throw new Error('stop'); })).toThrow('stop');
    expect(db.kvGet('b')).toBeNull();
    db.close();
  });
});
