import { describe, expect, it } from 'vitest';
import { ConnectorError, DEFAULT_GATEWAY, directFetch, directTarget, gatewayFetch, gatewayUrl, trimBody } from '../src/index.js';
import { calls, fakeFetch, headerNames, noSleep } from './helpers.js';

const BASE = 'http://gw.test/v1/gateway';

describe('gatewayFetch', () => {
  it('builds base/provider/connection/path', async () => {
    const f = fakeFetch(() => ({ json: { ok: true } }));
    await gatewayFetch('pinecone', 'conn_1', 'namespaces/sample/documents/search', { op: 'x', method: 'POST', body: '{}' }, { base: BASE, fetch: f.fetch });
    expect(f.seen[0]?.url).toBe('http://gw.test/v1/gateway/pinecone/conn_1/namespaces/sample/documents/search');
    expect(f.seen[0]?.method).toBe('POST');
    expect(f.seen[0]?.body).toBe('{}');
  });

  it('trims a trailing slash on the base and a leading slash on the path', () => {
    expect(gatewayUrl('http://gw.test/v1/gateway/', 'box', 'c', '/folders')).toBe('http://gw.test/v1/gateway/box/c/folders');
  });

  it('uses the Sprite gateway when no base is given', async () => {
    const f = fakeFetch(() => ({ json: {} }));
    await gatewayFetch('anthropic', 'c9', 'v1/messages', { op: 'message' }, { fetch: f.fetch });
    expect(DEFAULT_GATEWAY).toBe('http://sprite.internal/v1/gateway');
    expect(f.seen[0]?.url).toBe('http://sprite.internal/v1/gateway/anthropic/c9/v1/messages');
    expect(f.seen[0]?.method).toBe('GET');
  });

  it('sends no Authorization header, and drops one that a caller passes', async () => {
    const f = fakeFetch(() => ({ json: {} }));
    await gatewayFetch(
      'deepgram',
      'c',
      'v1/listen',
      { op: 'listen', headers: { Authorization: 'Token nope', 'X-Api-Key': 'nope', 'Api-Key': 'nope', 'content-type': 'audio/webm' } },
      { base: BASE, fetch: f.fetch },
    );
    expect(headerNames(f.seen[0]!)).toEqual(['content-type']);
  });

  it('reports provider, op, status, ms and standIn through onCall', async () => {
    const f = fakeFetch(() => ({ json: {} }));
    const c = calls();
    let t = 1000;
    await gatewayFetch('box', 'c', 'folders', { op: 'make-folder' }, { base: BASE, fetch: f.fetch, onCall: c.onCall, now: () => (t += 7) });
    expect(c.list).toEqual([{ provider: 'box', op: 'make-folder', status: 200, ms: 7, standIn: false }]);
  });

  it('returns status, content type, parsed json and bytes', async () => {
    const f = fakeFetch(() => ({ status: 201, json: { id: '7' } }));
    const res = await gatewayFetch('box', 'c', 'folders', { op: 'x' }, { base: BASE, fetch: f.fetch });
    expect(res.status).toBe(201);
    expect(res.contentType).toBe('application/json');
    expect(res.json).toEqual({ id: '7' });
    expect(new TextDecoder().decode(res.bytes)).toBe('{"id":"7"}');
    expect(res.replayed).toBe(false);
  });

  it('retries once on 429 after the backoff', async () => {
    const f = fakeFetch((_, n) => (n === 1 ? { status: 429, json: { error: 'slow down' } } : { json: { ok: 1 } }));
    const waits: number[] = [];
    const c = calls();
    const res = await gatewayFetch('pinecone', 'c', 'p', { op: 'x', retryMs: 500 }, { base: BASE, fetch: f.fetch, onCall: c.onCall, sleep: async (ms) => void waits.push(ms) });
    expect(res.json).toEqual({ ok: 1 });
    expect(f.seen).toHaveLength(2);
    expect(waits).toEqual([500]);
    expect(c.list.map((x) => x.status)).toEqual([429, 200]);
  });

  it('retries once on 5xx with the default backoff', async () => {
    const f = fakeFetch((_, n) => (n === 1 ? { status: 503, text: 'busy' } : { json: {} }));
    const waits: number[] = [];
    await gatewayFetch('deepgram', 'c', 'p', { op: 'x' }, { base: BASE, fetch: f.fetch, sleep: async (ms) => void waits.push(ms) });
    expect(f.seen).toHaveLength(2);
    expect(waits).toEqual([400]);
  });

  it('gives up after the second 5xx with a typed error and two call rows', async () => {
    const f = fakeFetch(() => ({ status: 503, text: 'still busy' }));
    const c = calls();
    const err = await gatewayFetch('deepgram', 'c', 'p', { op: 'listen' }, { base: BASE, fetch: f.fetch, onCall: c.onCall, sleep: noSleep }).catch((e) => e);
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err).toMatchObject({ provider: 'deepgram', op: 'listen', status: 503, body: 'still busy', kind: 'http' });
    expect(f.seen).toHaveLength(2);
    expect(c.list.map((x) => x.status)).toEqual([503, 503]);
  });

  it('does not retry a 400, and maps it to ConnectorError with the parsed body', async () => {
    const f = fakeFetch(() => ({ status: 400, json: { error: { message: 'bad field' } } }));
    const err = await gatewayFetch('pinecone', 'c', 'p', { op: 'search-fused' }, { base: BASE, fetch: f.fetch, sleep: noSleep }).catch((e) => e);
    expect(f.seen).toHaveLength(1);
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err.status).toBe(400);
    expect(err.json).toEqual({ error: { message: 'bad field' } });
    expect(err.message).toBe('pinecone search-fused answered 400');
  });

  it('does not retry 401, 403 or 404', async () => {
    for (const status of [401, 403, 404]) {
      const f = fakeFetch(() => ({ status, json: {} }));
      const err = await gatewayFetch('box', 'c', 'p', { op: 'x' }, { base: BASE, fetch: f.fetch, sleep: noSleep }).catch((e) => e);
      expect(err.status).toBe(status);
      expect(f.seen).toHaveLength(1);
    }
  });

  it('does not retry at all when retry is false', async () => {
    const f = fakeFetch(() => ({ status: 500, text: 'x' }));
    await expect(gatewayFetch('box', 'c', 'p', { op: 'x', retry: false }, { base: BASE, fetch: f.fetch, sleep: noSleep })).rejects.toBeInstanceOf(ConnectorError);
    expect(f.seen).toHaveLength(1);
  });

  it('cuts a long error body to 300 characters', async () => {
    const f = fakeFetch(() => ({ status: 400, text: 'x'.repeat(5000) }));
    const err = await gatewayFetch('box', 'c', 'p', { op: 'x' }, { base: BASE, fetch: f.fetch }).catch((e) => e);
    expect(err.body).toHaveLength(303);
    expect(trimBody('  a \n b  ')).toBe('a b');
  });

  it('retries a network failure, then reports kind network with status 0', async () => {
    const f = fakeFetch(() => ({ fail: true }));
    const c = calls();
    const err = await gatewayFetch('anthropic', 'c', 'v1/messages', { op: 'message' }, { base: BASE, fetch: f.fetch, onCall: c.onCall, sleep: noSleep }).catch((e) => e);
    expect(err).toMatchObject({ status: 0, kind: 'network' });
    expect(f.seen).toHaveLength(2);
    expect(c.list.map((x) => x.status)).toEqual([0, 0]);
  });

  it('recovers when the retry after a network failure works', async () => {
    const f = fakeFetch((_, n) => (n === 1 ? { fail: true } : { json: { fine: true } }));
    const res = await gatewayFetch('anthropic', 'c', 'p', { op: 'x' }, { base: BASE, fetch: f.fetch, sleep: noSleep });
    expect(res.json).toEqual({ fine: true });
  });

  it('aborts at the timeout and reports kind timeout', async () => {
    const f = fakeFetch(() => ({ hang: true }));
    const err = await gatewayFetch('pinecone', 'c', 'p', { op: 'x', timeoutMs: 10, retry: false }, { base: BASE, fetch: f.fetch }).catch((e) => e);
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err).toMatchObject({ status: 0, kind: 'timeout' });
    expect(err.message).toBe('pinecone x timed out');
  });

  it('passes binary request bodies through untouched', async () => {
    const f = fakeFetch(() => ({ json: {} }));
    const body = new Uint8Array([1, 2, 3]);
    await gatewayFetch('deepgram', 'c', 'v1/listen', { op: 'listen', method: 'POST', body }, { base: BASE, fetch: f.fetch });
    expect(f.seen[0]?.body).toBe(body);
  });
});

describe('directFetch', () => {
  it('anthropic: api host and x-api-key', async () => {
    const f = fakeFetch(() => ({ json: {} }));
    await directFetch('anthropic', { key: 'k-test' }, 'v1/messages', { op: 'message', method: 'POST', body: '{}' }, { fetch: f.fetch });
    expect(f.seen[0]?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(f.seen[0]?.headers).toEqual({ 'x-api-key': 'k-test' });
  });

  it('deepgram: Authorization Token', () => {
    expect(directTarget('deepgram', { key: 'k' }, 'v1/listen?model=nova-3')).toEqual({
      url: 'https://api.deepgram.com/v1/listen?model=nova-3',
      headers: { authorization: 'Token k' },
    });
  });

  it('pinecone: the index host and Api-Key', () => {
    expect(directTarget('pinecone', { key: 'k', host: 'dots-abc.svc.pinecone.test/' }, 'namespaces/s/documents/search')).toEqual({
      url: 'https://dots-abc.svc.pinecone.test/namespaces/s/documents/search',
      headers: { 'api-key': 'k' },
    });
    expect(directTarget('pinecone', { key: 'k', host: 'http://localhost:9' }, 'x').url).toBe('http://localhost:9/x');
  });

  it('pinecone: no host is an error before any request', () => {
    expect(() => directTarget('pinecone', { key: 'k' }, 'x')).toThrow(ConnectorError);
  });

  it('box: api host for calls, upload host for uploads, Bearer token', () => {
    expect(directTarget('box', { key: 't' }, 'folders/0/items?limit=1000')).toEqual({
      url: 'https://api.box.com/2.0/folders/0/items?limit=1000',
      headers: { authorization: 'Bearer t' },
    });
    expect(directTarget('box', { key: 't' }, 'upload/files/123/content').url).toBe('https://upload.box.com/api/2.0/files/123/content');
    expect(directTarget('box', { key: 't' }, '2.0/files/9').url).toBe('https://api.box.com/2.0/files/9');
  });

  it('the key passed in wins over an auth header in init', async () => {
    const f = fakeFetch(() => ({ json: {} }));
    await directFetch('deepgram', { key: 'real' }, 'v1/speak', { op: 'speak', headers: { Authorization: 'Token other' } }, { fetch: f.fetch });
    expect(f.seen[0]?.headers).toEqual({ authorization: 'Token real' });
  });

  it('never puts the key in an error', async () => {
    const f = fakeFetch(() => ({ status: 401, json: { err_msg: 'invalid credentials' } }));
    const err = await directFetch('deepgram', { key: 'dg-secret-value' }, 'v1/listen', { op: 'listen' }, { fetch: f.fetch }).catch((e) => e);
    expect(JSON.stringify({ m: err.message, b: err.body })).not.toContain('dg-secret-value');
  });
});
