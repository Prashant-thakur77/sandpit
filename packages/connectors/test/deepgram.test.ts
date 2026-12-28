import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConnectorError, createConnectors, createLocalHearing, listenPath, parseListen, silentWav } from '../src/index.js';
import { allFiles, calls, dirContains, fakeAudio, fakeFetch, headerNames, noSleep, tempDir, type Reply, type Seen } from './helpers.js';

const BASE = 'http://gw.test/v1/gateway';
const ANSWER = {
  results: {
    channels: [
      {
        alternatives: [
          {
            transcript: ' make Zorblax jump higher ',
            words: [
              { word: 'make', confidence: 0.99 },
              { word: 'zorblax', punctuated_word: 'Zorblax', confidence: 0.71 },
              { word: 'jump', confidence: 0.99 },
              { word: 'higher', confidence: 0.98 },
            ],
          },
        ],
      },
    ],
  },
};

function gateway(handler: (req: Seen, n: number) => Reply, extra: Record<string, unknown> = {}) {
  const f = fakeFetch(handler);
  const c = calls();
  const connectors = createConnectors({
    mode: 'gateway',
    gatewayBase: BASE,
    connections: { deepgram: 'dg1' },
    speakModel: 'voice-under-test',
    fetch: f.fetch,
    onCall: c.onCall,
    sleep: noSleep,
    ...extra,
  });
  return { hearing: connectors.hearing, seen: f.seen, calls: c.list };
}

describe('deepgram listen', () => {
  it('sends one request with the fixed query and one keyterm per word', async () => {
    const g = gateway(() => ({ json: ANSWER }));
    const clip = fakeAudio();
    await g.hearing.listen(clip, 'audio/webm', ['Zorblax', 'Mr Wobble']);
    expect(g.seen).toHaveLength(1);
    expect(g.seen[0]?.url).toBe(
      `${BASE}/deepgram/dg1/v1/listen?model=nova-3&smart_format=true&mip_opt_out=true&redact_usage=true&keyterm=Zorblax&keyterm=Mr%20Wobble`,
    );
    expect(g.seen[0]?.method).toBe('POST');
    expect(g.seen[0]?.headers).toEqual({ 'content-type': 'audio/webm' });
    expect(g.seen[0]?.body).toBe(clip);
    expect(headerNames(g.seen[0]!)).not.toContain('authorization');
  });

  it('with no keyterms sends no keyterm parameter', () => {
    expect(listenPath([])).toBe('v1/listen?model=nova-3&smart_format=true&mip_opt_out=true&redact_usage=true');
    expect(listenPath(['a&b', 'é'])).toMatch(/&keyterm=a%26b&keyterm=%C3%A9$/);
  });

  it('parses the transcript and the word confidences', async () => {
    const g = gateway(() => ({ json: ANSWER }));
    const heard = await g.hearing.listen(fakeAudio(), 'audio/webm;codecs=opus', ['Zorblax']);
    expect(heard).toMatchObject({ text: 'make Zorblax jump higher', keytermsSent: ['Zorblax'], standIn: false });
    expect(heard?.words).toEqual([
      { word: 'make', confidence: 0.99 },
      { word: 'Zorblax', confidence: 0.71 },
      { word: 'jump', confidence: 0.99 },
      { word: 'higher', confidence: 0.98 },
    ]);
    expect(g.seen[0]?.headers['content-type']).toBe('audio/webm;codecs=opus');
    expect(g.calls).toEqual([{ provider: 'deepgram', op: 'listen', status: 200, ms: expect.any(Number), standIn: false }]);
  });

  it('a missing path in the answer gives empty text', () => {
    expect(parseListen({})).toEqual({ text: '', words: [] });
    expect(parseListen({ results: { channels: [] } })).toEqual({ text: '', words: [] });
    expect(parseListen(undefined)).toEqual({ text: '', words: [] });
  });

  it('on a 400 with keyterms, sends once more with none', async () => {
    const g = gateway((req) => (req.url.includes('keyterm') ? { status: 400, json: { err_msg: 'bad query' } } : { json: ANSWER }));
    const heard = await g.hearing.listen(fakeAudio(), 'audio/webm', ['Zorblax', 'Mr Wobble']);
    expect(g.seen).toHaveLength(2);
    expect(g.seen[1]?.url).toBe(`${BASE}/deepgram/dg1/v1/listen?model=nova-3&smart_format=true&mip_opt_out=true&redact_usage=true`);
    expect(heard).toMatchObject({ text: 'make Zorblax jump higher', keytermsSent: [] });
    expect(g.calls.map((x) => x.status)).toEqual([400, 200]);
  });

  it('a 400 with no keyterms is an error', async () => {
    const g = gateway(() => ({ status: 400, json: {} }));
    await expect(g.hearing.listen(fakeAudio(), 'audio/webm', [])).rejects.toMatchObject({ status: 400 });
    expect(g.seen).toHaveLength(1);
  });

  it('503 twice rejects after two requests', async () => {
    const g = gateway(() => ({ status: 503, text: 'down' }));
    await expect(g.hearing.listen(fakeAudio(), 'audio/webm', ['Zorblax'])).rejects.toBeInstanceOf(ConnectorError);
    expect(g.calls.map((x) => x.status)).toEqual([503, 503]);
  });

  it('401 and 403 are not retried', async () => {
    for (const status of [401, 403]) {
      const g = gateway(() => ({ status, json: {} }));
      await expect(g.hearing.listen(fakeAudio(), 'audio/webm', ['Zorblax'])).rejects.toMatchObject({ status });
      expect(g.seen).toHaveLength(1);
    }
  });

  it('direct mode sends Authorization: Token <key> to the Deepgram host', async () => {
    const f = fakeFetch(() => ({ json: ANSWER }));
    const { hearing } = createConnectors({ mode: 'direct', keys: { deepgram: 'k' }, fetch: f.fetch });
    await hearing.listen(fakeAudio(), 'audio/webm', ['Zorblax']);
    expect(f.seen[0]?.url).toBe('https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&mip_opt_out=true&redact_usage=true&keyterm=Zorblax');
    expect(f.seen[0]?.headers).toEqual({ 'content-type': 'audio/webm', authorization: 'Token k' });
  });
});

describe('deepgram speak', () => {
  it('posts {text} to v1/speak with the given voice and returns the bytes', async () => {
    const speech = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]);
    const g = gateway(() => ({ bytes: speech, contentType: 'audio/mpeg' }));
    const out = await g.hearing.speak('It broke, so I went back for you.');
    expect(g.seen[0]?.url).toBe(`${BASE}/deepgram/dg1/v1/speak?model=voice-under-test`);
    expect(g.seen[0]?.method).toBe('POST');
    expect(g.seen[0]?.headers).toEqual({ 'content-type': 'application/json' });
    expect(g.seen[0]?.body).toBe('{"text":"It broke, so I went back for you."}');
    expect(out).toEqual({ audio: speech, mime: 'audio/mpeg' });
    expect(g.calls[0]).toMatchObject({ provider: 'deepgram', op: 'speak', status: 200 });
  });

  it('returns null and sends nothing when no voice is configured', async () => {
    const g = gateway(() => ({ bytes: new Uint8Array([1]) }), { speakModel: undefined });
    expect(await g.hearing.speak('hello')).toBeNull();
    expect(g.seen).toHaveLength(0);
  });
});

describe('audio is never written', () => {
  it('100 recorded listens and 20 speaks leave no clip or speech bytes in the fixtures dir', async () => {
    const dir = tempDir();
    const clip = fakeAudio(4000);
    const speech = new Uint8Array(2000).map((_, i) => (i < 3 ? [0x49, 0x44, 0x33][i]! : (i * 13) % 256));
    const g = gateway((req) => (req.url.includes('/v1/speak') ? { bytes: speech, contentType: 'audio/mpeg' } : { json: ANSWER }), {
      record: true,
      fixturesDir: dir,
    });
    for (let i = 0; i < 100; i++) await g.hearing.listen(clip, 'audio/webm', ['Zorblax']);
    for (let i = 0; i < 20; i++) await g.hearing.speak(`line ${i}`);
    const files = allFiles(dir);
    expect(files.length).toBe(21);
    expect(files.every((f) => f.endsWith('.json'))).toBe(true);
    expect(dirContains(dir, clip.slice(4, 68))).toBe(false);
    expect(dirContains(dir, speech.slice(4, 68))).toBe(false);
    for (const f of files) {
      const head = readFileSync(f).subarray(0, 4).toString('latin1');
      expect(['RIFF', 'OggS', 'fLaC'].includes(head) || head.startsWith('ID3')).toBe(false);
    }
  });

  it('replay answers listen from the fixture whatever the clip, and speak with a silent WAV', async () => {
    const dir = tempDir();
    const g = gateway((req) => (req.url.includes('/v1/speak') ? { bytes: fakeAudio(300), contentType: 'audio/mpeg' } : { json: ANSWER }), {
      record: true,
      fixturesDir: dir,
    });
    await g.hearing.listen(fakeAudio(100), 'audio/webm', ['Zorblax']);
    await g.hearing.speak('hello');
    const replay = createConnectors({ mode: 'replay', fixturesDir: dir, speakModel: 'voice-under-test' });
    const heard = await replay.hearing.listen(fakeAudio(999), 'audio/webm', ['Zorblax']);
    expect(heard?.text).toBe('make Zorblax jump higher');
    expect(await replay.hearing.speak('hello')).toEqual({ audio: silentWav(), mime: 'audio/wav' });
  });
});

describe('local hearing', () => {
  it('listen returns null and speak returns null', async () => {
    const h = createLocalHearing();
    expect(await h.listen(fakeAudio(), 'audio/webm', ['Zorblax'])).toBeNull();
    expect(await h.speak('hello')).toBeNull();
  });
});
