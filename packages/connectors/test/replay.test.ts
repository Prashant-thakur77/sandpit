import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ConnectorError,
  ReplayMiss,
  canonicalJson,
  directFetch,
  fixtureKey,
  gatewayFetch,
  replayFetch,
  sha256Hex,
  silentWav,
} from '../src/index.js';
import { allFiles, calls, dirContains, fakeAudio, fakeFetch, tempDir } from './helpers.js';

const BASE = 'http://gw.test/v1/gateway';

describe('fixture keys', () => {
  it('canonical json sorts keys at every level', () => {
    expect(canonicalJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[{"y":2,"z":1}]},"b":1}');
  });

  it('is the sha256 of provider, method, path and canonical body', () => {
    const key = fixtureKey('pinecone', 'post', 'p/q', '{"b":1,"a":2}');
    expect(key).toBe(sha256Hex(['pinecone', 'POST', 'p/q', '{"a":2,"b":1}', ''].join('\n')));
    expect(key).toBe(fixtureKey('pinecone', 'POST', 'p/q', '{ "a": 2, "b": 1 }'));
  });

  it('changes with provider, method, path and body', () => {
    const base = fixtureKey('box', 'GET', 'a', undefined);
    expect(fixtureKey('pinecone', 'GET', 'a', undefined)).not.toBe(base);
    expect(fixtureKey('box', 'POST', 'a', undefined)).not.toBe(base);
    expect(fixtureKey('box', 'GET', 'b', undefined)).not.toBe(base);
    expect(fixtureKey('box', 'GET', 'a', '{"x":1}')).not.toBe(base);
  });

  it('never hashes a binary body', () => {
    const a = fixtureKey('deepgram', 'POST', 'v1/listen', new Uint8Array([1, 2, 3]));
    const b = fixtureKey('deepgram', 'POST', 'v1/listen', new Uint8Array([9, 9, 9, 9]));
    expect(a).toBe(b);
    expect(fixtureKey('box', 'POST', 'upload', new Uint8Array([1]), 'one')).not.toBe(fixtureKey('box', 'POST', 'upload', new Uint8Array([1]), 'two'));
  });
});

describe('record then replay', () => {
  it('replays a recorded JSON answer without touching the network', async () => {
    const dir = tempDir();
    const live = fakeFetch(() => ({ json: { hits: [{ id: 'sample-3' }] } }));
    const init = { op: 'search-fused', method: 'POST', body: '{"top_k":10,"q":"cat"}' };
    const first = await gatewayFetch('pinecone', 'c', 'ns/search', init, { base: BASE, fetch: live.fetch, recorder: { mode: 'record', dir } });

    const dead = fakeFetch(() => ({ fail: true }));
    const c = calls();
    const again = await replayFetch('pinecone', 'ns/search', { ...init, body: '{"q":"cat","top_k":10}' }, { fetch: dead.fetch, onCall: c.onCall, recorder: { mode: 'replay', dir } });
    expect(again.json).toEqual(first.json);
    expect(again.status).toBe(200);
    expect(again.replayed).toBe(true);
    expect(dead.seen).toHaveLength(0);
    expect(c.list).toEqual([{ provider: 'pinecone', op: 'search-fused', status: 200, ms: expect.any(Number), standIn: true }]);
  });

  it('stores the fixture under <dir>/<provider>/<sha256>.json', async () => {
    const dir = tempDir();
    const f = fakeFetch(() => ({ json: { a: 1 } }));
    await gatewayFetch('box', 'c', 'folders', { op: 'make-folder', method: 'POST', body: '{"name":"Sandpit"}' }, { base: BASE, fetch: f.fetch, recorder: { mode: 'record', dir } });
    const key = fixtureKey('box', 'POST', 'folders', '{"name":"Sandpit"}');
    expect(allFiles(dir)).toEqual([`${dir}/box/${key}.json`]);
    expect(JSON.parse(readFileSync(`${dir}/box/${key}.json`, 'utf8'))).toEqual({
      provider: 'box',
      op: 'make-folder',
      method: 'POST',
      status: 200,
      contentType: 'application/json',
      json: { a: 1 },
    });
  });

  it('a miss throws ReplayMiss', async () => {
    const dir = tempDir();
    const err = await replayFetch('box', 'folders/1/items', { op: 'list-items' }, { recorder: { mode: 'replay', dir } }).catch((e) => e);
    expect(err).toBeInstanceOf(ReplayMiss);
    expect(err).toMatchObject({ provider: 'box', op: 'list-items' });
  });

  it('a recorded error status replays as the same ConnectorError', async () => {
    const dir = tempDir();
    const f = fakeFetch(() => ({ status: 400, json: { error: 'unknown field fusion' } }));
    const init = { op: 'search-fused', method: 'POST', body: '{"x":1}' };
    await gatewayFetch('pinecone', 'c', 's', init, { base: BASE, fetch: f.fetch, recorder: { mode: 'record', dir } }).catch(() => {});
    const err = await replayFetch('pinecone', 's', init, { recorder: { mode: 'replay', dir } }).catch((e) => e);
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err.status).toBe(400);
    expect(err.json).toEqual({ error: 'unknown field fusion' });
  });

  it('records no request header, key or request body', async () => {
    const dir = tempDir();
    const f = fakeFetch(() => ({ json: { ok: true } }));
    await directFetch(
      'anthropic',
      { key: 'key-MUST-NOT-APPEAR' },
      'v1/messages',
      { op: 'message', method: 'POST', headers: { 'anthropic-version': 'HEADER-MUST-NOT-APPEAR' }, body: '{"system":"BODY-MUST-NOT-APPEAR"}' },
      { fetch: f.fetch, recorder: { mode: 'record', dir } },
    );
    for (const s of ['key-MUST-NOT-APPEAR', 'HEADER-MUST-NOT-APPEAR', 'BODY-MUST-NOT-APPEAR']) {
      expect(dirContains(dir, new TextEncoder().encode(s))).toBe(false);
    }
    expect(allFiles(dir)).toHaveLength(1);
  });

  it('records a binary answer as length and sha256 only', async () => {
    const dir = tempDir();
    const speech = fakeAudio(2000);
    const f = fakeFetch(() => ({ bytes: speech, contentType: 'audio/mpeg' }));
    const init = { op: 'speak', method: 'POST', body: '{"text":"hello"}', binary: true };
    const live = await gatewayFetch('deepgram', 'c', 'v1/speak?model=m', init, { base: BASE, fetch: f.fetch, recorder: { mode: 'record', dir } });
    expect(live.bytes).toEqual(speech);
    const [file] = allFiles(dir);
    const fixture = JSON.parse(readFileSync(file!, 'utf8'));
    expect(fixture.binary).toEqual({ length: 2000, sha256: sha256Hex(speech) });
    expect(fixture.json).toBeUndefined();
    expect(dirContains(dir, speech.slice(4, 68))).toBe(false);
  });

  it('replays a binary answer as a short silent WAV', async () => {
    const dir = tempDir();
    const f = fakeFetch(() => ({ bytes: fakeAudio(2000), contentType: 'audio/mpeg' }));
    const init = { op: 'speak', method: 'POST', body: '{"text":"hello"}', binary: true };
    await gatewayFetch('deepgram', 'c', 'v1/speak?model=m', init, { base: BASE, fetch: f.fetch, recorder: { mode: 'record', dir } });
    const res = await replayFetch('deepgram', 'v1/speak?model=m', init, { recorder: { mode: 'replay', dir } });
    expect(res.bytes).toEqual(silentWav());
    expect(res.contentType).toBe('audio/wav');
  });

  it('replays a binary answer as the stand-in bytes when the caller gives some', async () => {
    const dir = tempDir();
    const f = fakeFetch(() => ({ bytes: new Uint8Array([5, 6, 7]), contentType: 'application/octet-stream' }));
    const init = { op: 'download', binary: true };
    await gatewayFetch('box', 'c', 'files/1/content', init, { base: BASE, fetch: f.fetch, recorder: { mode: 'record', dir } });
    const standIn = new TextEncoder().encode('stand-in');
    const res = await replayFetch('box', 'files/1/content', { ...init, standInBytes: standIn }, { recorder: { mode: 'replay', dir } });
    expect(res.bytes).toEqual(standIn);
    expect(res.contentType).toBe('application/octet-stream');
  });

  it('an audio answer is never stored even when the caller forgot to say binary', async () => {
    const dir = tempDir();
    const speech = fakeAudio(900);
    const f = fakeFetch(() => ({ bytes: speech, contentType: 'audio/wav' }));
    await gatewayFetch('deepgram', 'c', 'v1/speak', { op: 'speak', method: 'POST', body: '{}' }, { base: BASE, fetch: f.fetch, recorder: { mode: 'record', dir } });
    expect(dirContains(dir, speech.slice(4, 68))).toBe(false);
  });

  it('request audio never reaches the fixtures dir', async () => {
    const dir = tempDir();
    const clip = fakeAudio(4096);
    const f = fakeFetch(() => ({ json: { results: { channels: [{ alternatives: [{ transcript: 'hi' }] }] } } }));
    await gatewayFetch('deepgram', 'c', 'v1/listen?model=nova-3', { op: 'listen', method: 'POST', headers: { 'content-type': 'audio/webm' }, body: clip }, { base: BASE, fetch: f.fetch, recorder: { mode: 'record', dir } });
    expect(allFiles(dir)).toHaveLength(1);
    expect(dirContains(dir, clip.slice(4, 68))).toBe(false);
    expect(dirContains(dir, clip.slice(0, 4))).toBe(false);
  });

  it('records only the final answer after a retry', async () => {
    const dir = tempDir();
    const f = fakeFetch((_, n) => (n === 1 ? { status: 503, text: 'busy' } : { json: { ok: 2 } }));
    await gatewayFetch('pinecone', 'c', 'p', { op: 'x' }, { base: BASE, fetch: f.fetch, sleep: async () => {}, recorder: { mode: 'record', dir } });
    const res = await replayFetch('pinecone', 'p', { op: 'x' }, { recorder: { mode: 'replay', dir } });
    expect(res.json).toEqual({ ok: 2 });
  });

  it('the silent WAV is a valid 0.1 s header plus zeros', () => {
    const wav = silentWav();
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(wav.slice(8, 12))).toBe('WAVE');
    expect(wav).toHaveLength(44 + 1600);
    expect(wav.slice(44).every((b) => b === 0)).toBe(true);
  });
});
