import { describe, expect, it } from 'vitest';
import { ConnectorError, PINECONE_SHAPES, createConnectors, fusedBody, lookOf, parseHits, type DotDoc } from '../src/index.js';
import { bodyJson, calls, fakeFetch, headerNames, noSleep, tempDir, type Reply, type Seen } from './helpers.js';

const BASE = 'http://gw.test/v1/gateway';
const ROOT = `${BASE}/pinecone/pc1/`;
const DOC: DotDoc = {
  id: 'sample-14',
  dotId: 14,
  sentence: 'make the cat purple',
  summary: 'The cat changed from orange to purple.',
  caption: 'A purple cat stands on green ground under a pink sky.',
  sprite: 'pit-sample',
  checkpoint: 'd14',
  game: 'Cat Dash',
  at: '2026-12-29T10:14:03Z',
};

function setup(handler: (req: Seen, n: number) => Reply, extra: Record<string, unknown> = {}) {
  const f = fakeFetch(handler);
  const c = calls();
  const { memory } = createConnectors({ mode: 'gateway', gatewayBase: BASE, connections: { pinecone: 'pc1' }, fetch: f.fetch, onCall: c.onCall, sleep: noSleep, ...extra });
  return { memory, seen: f.seen, calls: c.list };
}
const clauseNames = (req: Seen) => ((bodyJson(req) as { score_by: { name: string }[] }).score_by ?? []).map((c) => c.name);
const hit = (dotId: number, ranks?: Record<string, number>, score?: number) => ({ id: `sample-${dotId}`, score, fields: { dotId }, clause_ranks: ranks });

/** Rejects the fused body with 400 and answers each single-clause search. */
function threeWay(req: Seen): Reply {
  const names = clauseNames(req);
  if (names.length === 3) return { status: 400, json: { error: { message: 'unknown field: fusion' } } };
  if (names[0] === 'dense') return { json: { hits: [hit(14), hit(22), hit(3)] } };
  if (names[0] === 'sparse') return { json: { hits: [hit(14), hit(3)] } };
  return { json: { hits: [hit(22), hit(14)] } };
}

describe('pinecone upsert, remove, count', () => {
  it('upsert posts the document with the derived look field', async () => {
    const s = setup(() => ({ json: { upserted_count: 1 } }));
    await s.memory.upsert('sample', DOC);
    expect(s.seen).toHaveLength(1);
    expect(s.seen[0]?.url).toBe(`${ROOT}namespaces/sample/documents/upsert`);
    expect(s.seen[0]?.method).toBe('POST');
    expect(s.seen[0]?.headers).toEqual({ 'X-Pinecone-Api-Version': '2026-10', 'content-type': 'application/json' });
    expect(bodyJson(s.seen[0]!)).toEqual({
      documents: [
        {
          ...DOC,
          look: 'make the cat purple. The cat changed from orange to purple. A purple cat stands on green ground under a pink sky.',
        },
      ],
    });
    expect(s.calls[0]).toMatchObject({ provider: 'pinecone', op: 'upsert', status: 200, standIn: false });
  });

  it('cuts a long caption to 300 characters before upsert', async () => {
    const s = setup(() => ({ json: {} }));
    await s.memory.upsert('sample', { ...DOC, caption: 'c'.repeat(900) });
    const sent = (bodyJson(s.seen[0]!) as { documents: { caption: string; look: string }[] }).documents[0]!;
    expect(sent.caption).toHaveLength(300);
    expect(sent.look).toBe(lookOf({ ...DOC, caption: 'c'.repeat(300) }));
  });

  it('remove posts the id and uses no DELETE method', async () => {
    const s = setup(() => ({ json: {} }));
    await s.memory.remove('guest-1', 'guest-1-4');
    expect(s.seen[0]?.url).toBe(`${ROOT}namespaces/guest-1/documents/delete`);
    expect(s.seen[0]?.method).toBe('POST');
    expect(bodyJson(s.seen[0]!)).toEqual({ ids: ['guest-1-4'] });
  });

  it('count reads the namespace record count, and a missing namespace is 0', async () => {
    const s = setup(() => ({ json: { name: 'sample', record_count: 13 } }));
    expect(await s.memory.count('sample')).toBe(13);
    expect(s.seen[0]?.url).toBe(`${ROOT}namespaces/sample`);
    expect(s.seen[0]?.method).toBe('GET');
    expect(s.seen[0]?.body).toBeUndefined();
    const none = setup(() => ({ status: 404, json: { error: 'not found' } }));
    expect(await none.memory.count('nobody')).toBe(0);
  });
});

describe('pinecone search', () => {
  it('fused: one request with three clauses, rrf k=60 and clause ranks asked for', async () => {
    const s = setup(() => ({ json: { hits: [hit(14, { dense: 1, sparse: 1, keyword: 1 }), hit(22, { dense: 2, keyword: 3 })] } }));
    const out = await s.memory.search('sample', 'cat purple', 'fused');
    expect(s.seen).toHaveLength(1);
    expect(s.seen[0]?.url).toBe(`${ROOT}namespaces/sample/documents/search`);
    expect(s.seen[0]?.method).toBe('POST');
    expect(bodyJson(s.seen[0]!)).toEqual({
      top_k: 10,
      score_by: [
        { name: 'dense', type: 'dense', field: 'look', query: { text: 'cat purple' } },
        { name: 'sparse', type: 'sparse', field: 'look', query: { text: 'cat purple' } },
        { name: 'keyword', type: 'text', fields: ['sentence', 'summary', 'caption'], query: { text: 'cat purple' } },
      ],
      fusion: { method: 'rrf', k: 60 },
      include: { fields: ['dotId'], clause_ranks: true },
    });
    expect(out.standIn).toBe(false);
    expect(out.hits).toEqual([
      { dotId: 14, fusedRank: 1, ranks: { dense: 1, sparse: 1, keyword: 1 }, score: expect.closeTo(3 / 61, 10) },
      { dotId: 22, fusedRank: 2, ranks: { dense: 2, keyword: 3 }, score: expect.closeTo(1 / 62 + 1 / 63, 10) },
    ]);
    expect(out.raw).toEqual({ used: 'fused', request: fusedBody('cat purple', 10), status: 200 });
    expect(s.calls.map((c) => c.op)).toEqual(['search-fused']);
  });

  it('every request carries the version header and no Authorization header', async () => {
    const s = setup(threeWay);
    await s.memory.search('sample', 'cat purple', 'fused');
    await s.memory.upsert('sample', DOC);
    expect(s.seen.length).toBe(5);
    for (const req of s.seen) {
      expect(req.headers['X-Pinecone-Api-Version']).toBe('2026-10');
      expect(headerNames(req)).not.toContain('authorization');
      expect(headerNames(req)).not.toContain('api-key');
    }
  });

  it('a 400 for the fused body leads to exactly three more searches merged by rrf', async () => {
    const s = setup(threeWay);
    const out = await s.memory.search('sample', 'cat purple', 'fused', 5);
    expect(s.seen).toHaveLength(4);
    expect(s.seen.slice(1).map((r) => clauseNames(r)).sort()).toEqual([['dense'], ['keyword'], ['sparse']]);
    for (const req of s.seen.slice(1)) {
      const body = bodyJson(req) as Record<string, unknown>;
      expect(body.top_k).toBe(5);
      expect(body.fusion).toBeUndefined();
    }
    // dense [14,22,3], sparse [14,3], keyword [22,14]
    expect(out.hits.map((h) => h.dotId)).toEqual([14, 22, 3]);
    expect(out.hits[0]).toEqual({ dotId: 14, fusedRank: 1, ranks: { dense: 1, sparse: 1, keyword: 2 }, score: expect.closeTo(2 / 61 + 1 / 62, 10) });
    expect(out.hits[1]?.ranks).toEqual({ dense: 2, keyword: 1 });
    expect(out.hits[2]?.ranks).toEqual({ dense: 3, sparse: 2 });
    const raw = out.raw as { used: string; why: string; status: number; searches: { op: string; status: number }[] };
    expect(raw.used).toBe('three-merged');
    expect(raw.why).toBe('fused-4xx');
    expect(raw.status).toBe(400);
    expect(raw.searches.map((x) => x.op)).toEqual(['search-dense', 'search-sparse', 'search-keyword']);
    expect(s.calls.map((c) => `${c.op}:${c.status}`).sort()).toEqual(['search-dense:200', 'search-fused:400', 'search-keyword:200', 'search-sparse:200']);
  });

  it('an accepted fused body without clause ranks also falls back', async () => {
    const s = setup((req) => (clauseNames(req).length === 3 ? { json: { hits: [hit(14, undefined, 0.9)] } } : threeWay(req)));
    const out = await s.memory.search('sample', 'cat purple', 'fused');
    expect(s.seen).toHaveLength(4);
    expect(out.raw).toMatchObject({ used: 'three-merged', why: 'no-clause-ranks', status: 200 });
    expect(out.hits[0]?.dotId).toBe(14);
  });

  it('401, 403 and 404 for the fused body are errors, not a fallback', async () => {
    for (const status of [401, 403, 404]) {
      const s = setup(() => ({ status, json: {} }));
      await expect(s.memory.search('sample', 'x', 'fused')).rejects.toMatchObject({ status });
      expect(s.seen).toHaveLength(1);
    }
  });

  it('a 5xx is retried once and then is an error', async () => {
    const s = setup(() => ({ status: 502, text: 'bad gateway' }));
    await expect(s.memory.search('sample', 'x', 'fused')).rejects.toBeInstanceOf(ConnectorError);
    expect(s.seen).toHaveLength(2);
  });

  it('an empty fused answer is no hits, with no fallback', async () => {
    const s = setup(() => ({ json: { hits: [] } }));
    const out = await s.memory.search('sample', 'submarine', 'fused');
    expect(out.hits).toEqual([]);
    expect(s.seen).toHaveLength(1);
  });

  it('keyword-only sends just the keyword clause and keeps the raw scores', async () => {
    const s = setup(() => ({ json: { hits: [hit(22, undefined, 7.5), hit(14, undefined, 3.1)] } }));
    const out = await s.memory.search('sample', 'cat green', 'keyword', 3);
    expect(bodyJson(s.seen[0]!)).toEqual({
      top_k: 3,
      score_by: [{ name: 'keyword', type: 'text', fields: ['sentence', 'summary', 'caption'], query: { text: 'cat green' } }],
      include: { fields: ['dotId'] },
    });
    expect(out.hits).toEqual([
      { dotId: 22, fusedRank: 1, ranks: { keyword: 1 }, score: 7.5 },
      { dotId: 14, fusedRank: 2, ranks: { keyword: 2 }, score: 3.1 },
    ]);
    expect(out.raw).toMatchObject({ used: 'keyword', status: 200 });
    expect(s.calls[0]?.op).toBe('search-keyword');
  });

  it('dense-only sends just the dense clause', async () => {
    const s = setup(() => ({ json: { hits: [hit(3, undefined, 0.81)] } }));
    const out = await s.memory.search('sample', 'a sky that is pink', 'dense');
    expect(clauseNames(s.seen[0]!)).toEqual(['dense']);
    expect(out.hits).toEqual([{ dotId: 3, fusedRank: 1, ranks: { dense: 1 }, score: 0.81 }]);
    expect(s.calls[0]?.op).toBe('search-dense');
  });

  it('reads hits under other list names and takes the dot id from the document id', () => {
    expect(parseHits({ result: { hits: [{ _id: 'sample-9', _score: 0.5 }] } })).toEqual([{ dotId: 9, score: 0.5, ranks: undefined }]);
    expect(parseHits({ matches: [{ id: 'guest-1-12', ranks: { dense: 2 } }] })).toEqual([{ dotId: 12, score: undefined, ranks: { dense: 2 } }]);
    expect(parseHits({ documents: [{ id: 'no-number-here' }] })).toEqual([]);
    expect(parseHits(null)).toEqual([]);
  });

  it('keeps every unverified name in SHAPES', () => {
    expect(PINECONE_SHAPES.version).toBe('2026-10');
    expect(PINECONE_SHAPES.searchPath('a b')).toBe('namespaces/a%20b/documents/search');
    expect(PINECONE_SHAPES.fusion.value).toEqual({ method: 'rrf', k: 60 });
  });

  it('direct mode calls the index host with Api-Key', async () => {
    const f = fakeFetch(() => ({ json: { hits: [] } }));
    const { memory, standIns } = createConnectors({ mode: 'direct', keys: { pinecone: 'pk', pineconeIndexHost: 'dots.svc.pinecone.test' }, fetch: f.fetch });
    await memory.search('sample', 'x', 'keyword');
    expect(standIns).not.toContain('memory');
    expect(f.seen[0]?.url).toBe('https://dots.svc.pinecone.test/namespaces/sample/documents/search');
    expect(f.seen[0]?.headers['api-key']).toBe('pk');
  });

  it('replay: a recorded 400 for the fused body gives three-merged with the same top hit', async () => {
    const dir = tempDir();
    const live = setup(threeWay, { record: true, fixturesDir: dir });
    const first = await live.memory.search('sample', 'cat purple', 'fused');
    const replay = createConnectors({ mode: 'replay', fixturesDir: dir });
    const again = await replay.memory.search('sample', 'cat purple', 'fused');
    expect((again.raw as { used: string }).used).toBe('three-merged');
    expect(again.hits).toEqual(first.hits);
    expect(again.hits[0]?.dotId).toBe(14);
  });
});
