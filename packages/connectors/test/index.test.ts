import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ReplayMiss, createConnectors, createInMemoryStore } from '../src/index.js';
import { calls, fakeFetch, tempDir } from './helpers.js';

const src = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src');
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : [join(dir, e.name)]));
}

describe('createConnectors', () => {
  it('local mode: every connector is a stand-in and nothing touches the network', async () => {
    const f = fakeFetch(() => ({ json: {} }));
    const c = createConnectors({ mode: 'local', dataDir: tempDir(), fetch: f.fetch });
    expect(c.standIns).toEqual(['hearing', 'memory', 'folder', 'model']);
    expect(await c.hearing.listen(new Uint8Array([1]), 'audio/webm', [])).toBeNull();
    expect(await c.hearing.speak('hi')).toBeNull();
    expect((await c.memory.search('sample', 'cat', 'fused')).standIn).toBe(true);
    expect(await c.folder.mode()).toBe('stand-in');
    expect(c.model.available()).toBe(false);
    expect(f.seen).toHaveLength(0);
  });

  it('gateway mode with every id: no stand-ins', () => {
    const c = createConnectors({ mode: 'gateway', connections: { anthropic: 'a', deepgram: 'd', pinecone: 'p', box: 'b' } });
    expect(c.standIns).toEqual([]);
    expect(c.model.available()).toBe(true);
    expect(c.mode).toBe('gateway');
  });

  it('gateway mode lists exactly the connectors whose id is missing', async () => {
    const c = createConnectors({ mode: 'gateway', connections: { anthropic: 'a', pinecone: 'p' }, dataDir: tempDir() });
    expect(c.standIns).toEqual(['hearing', 'folder']);
    expect(await c.hearing.listen(new Uint8Array([1]), 'audio/webm', [])).toBeNull();
    expect(await c.folder.mode()).toBe('stand-in');
    expect(c.model.available()).toBe(true);
  });

  it('gateway mode with no ids at all falls back everywhere; an empty id counts as missing', () => {
    expect(createConnectors({ mode: 'gateway' }).standIns).toEqual(['hearing', 'memory', 'folder', 'model']);
    expect(createConnectors({ mode: 'gateway', connections: { deepgram: '' } }).standIns).toContain('hearing');
  });

  it('direct mode lists the connectors whose key is missing; pinecone needs its host too', () => {
    expect(createConnectors({ mode: 'direct', keys: { deepgram: 'k', anthropic: 'k' } }).standIns).toEqual(['memory', 'folder']);
    expect(createConnectors({ mode: 'direct', keys: { pinecone: 'k' } }).standIns).toContain('memory');
    expect(createConnectors({ mode: 'direct', keys: { pinecone: 'k', pineconeIndexHost: 'h.test' } }).standIns).not.toContain('memory');
  });

  it('keys given in gateway mode are ignored: no id, no connector, no key sent', async () => {
    const f = fakeFetch(() => ({ json: { content: [], stop_reason: 'end_turn', usage: {} } }));
    const c = createConnectors({ mode: 'gateway', gatewayBase: 'http://gw.test', connections: { anthropic: 'a' }, keys: { anthropic: 'never-sent', deepgram: 'k' }, fetch: f.fetch });
    expect(c.standIns).toContain('hearing');
    await c.model.message({ model: 'm', system: '', messages: [], max_tokens: 1 });
    expect(JSON.stringify(f.seen[0]?.headers)).not.toContain('never-sent');
  });

  it('replay mode with a fixtures dir uses the real connectors against it, and a miss throws', async () => {
    const c = createConnectors({ mode: 'replay', fixturesDir: tempDir() });
    expect(c.standIns).toEqual([]);
    await expect(c.memory.count('sample')).rejects.toBeInstanceOf(ReplayMiss);
  });

  it('replay mode without a fixtures dir falls back to the stand-ins', () => {
    expect(createConnectors({ mode: 'replay' }).standIns).toHaveLength(4);
  });

  it('uses the gateway base, the injected store and onCall', async () => {
    const f = fakeFetch(() => ({ json: { record_count: 2 } }));
    const log = calls();
    const store = createInMemoryStore();
    const c = createConnectors({ mode: 'gateway', gatewayBase: 'http://other.test/gw/', connections: { pinecone: 'p9' }, memoryStore: store, onCall: log.onCall, fetch: f.fetch, dataDir: tempDir() });
    expect(await c.memory.count('sample')).toBe(2);
    expect(f.seen[0]?.url).toBe('http://other.test/gw/pinecone/p9/namespaces/sample');
    expect(log.list).toHaveLength(1);
    const local = createConnectors({ mode: 'local', memoryStore: store, onCall: log.onCall, dataDir: tempDir() });
    await local.memory.upsert('sample', { id: 'sample-1', dotId: 1, sentence: 's', summary: '', caption: '', sprite: 'p', checkpoint: 'd1', game: 'g', at: 'now' });
    expect(store.list('sample')).toHaveLength(1);
    expect(log.list.at(-1)).toMatchObject({ standIn: true });
  });

  it('the local folder lives under <dataDir>/family-folder', async () => {
    const dataDir = tempDir();
    const c = createConnectors({ mode: 'local', dataDir });
    const filed = await c.folder.fileDot('Cat Dash', 1, 'a', new TextEncoder().encode('<html>'));
    expect(readFileSync(join(dataDir, 'family-folder', filed.fileId), 'utf8')).toBe('<html>');
  });
});

describe('package rules', () => {
  const files = sources(src);

  it('never reads the environment', () => {
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/process\.env/);
  });

  it('imports only node built-ins and its own files', () => {
    for (const f of files) {
      const specs = [...readFileSync(f, 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
      for (const s of specs) expect(s.startsWith('node:') || (s.startsWith('.') && s.endsWith('.js')), `${f}: ${s}`).toBe(true);
    }
    expect(JSON.parse(readFileSync(join(src, '..', 'package.json'), 'utf8')).dependencies).toBeUndefined();
  });

  it('the hearing connector imports no file-system module', () => {
    for (const name of ['deepgram.ts', 'local.ts']) {
      expect(readFileSync(join(src, 'hearing', name), 'utf8')).not.toMatch(/node:fs/);
    }
  });

  it('holds no model id and no voice name', () => {
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/claude-|aura-/);
  });
});
