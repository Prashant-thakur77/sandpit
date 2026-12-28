import { describe, expect, it } from 'vitest';
import { cosine, createInMemoryStore, createLocalMemory, embed, keywordRank, tokens, type DotDoc, type MemoryStore } from '../src/index.js';
import { calls } from './helpers.js';

const LINES: [string, string, string][] = [
  ['start a cat game', 'A new game about an orange cat.', 'An orange cat stands on green ground under a blue sky.'],
  ['make the cat purple', 'The cat changed from orange to purple.', 'A purple cat stands on green ground under a blue sky.'],
  ['make the sky pink', 'The sky changed from blue to pink.', 'A purple cat stands on green ground under a pink sky.'],
  ['add three coins', 'Three coins were added.', 'Three gold coins float above the ground.'],
  ['make the hero jump higher', 'The jump went from 520 to 700.', 'The cat is high in the air above a platform.'],
  ['add a dog that walks', 'A walking dog enemy was added.', 'A brown dog walks along the ground toward the cat.'],
  ['make it faster', 'The speed went from 220 to 300.', 'The cat is running to the right.'],
  ['add a flag at the end', 'A flag was added at the far right.', 'A red flag stands at the right edge.'],
  ['give me five lives', 'Lives went from 3 to 5.', 'Five hearts show in the corner.'],
  ['add spikes near the flag', 'Two spikes were added.', 'Grey spikes sit in front of the red flag.'],
  ['make the ground brown', 'The ground changed from green to brown.', 'A purple cat stands on brown ground.'],
  ['call the game Cat Dash', 'The game is now called Cat Dash.', 'The title Cat Dash shows at the top.'],
  ['make the dog a dragon', 'The dog became a dragon.', 'A green dragon walks along the ground.'],
];
const DOCS: DotDoc[] = LINES.map(([sentence, summary, caption], i) => ({
  id: `sample-${i + 1}`,
  dotId: i + 1,
  sentence,
  summary,
  caption,
  sprite: 'pit-sample',
  checkpoint: `d${i + 1}`,
  game: 'Cat Dash',
  at: '2026-12-29T10:00:00Z',
}));

async function indexed(store?: MemoryStore) {
  const c = calls();
  const memory = createLocalMemory({ store, onCall: c.onCall });
  for (const d of DOCS) await memory.upsert('sample', d);
  return { memory, calls: c.list };
}

describe('local memory', () => {
  it('tokens are lower-cased runs of letters and digits without stop words', () => {
    expect(tokens('The cat was PURPLE, and it had 3 lives!')).toEqual(['cat', 'purple', '3', 'lives']);
  });

  it('embed gives a 512-dim unit vector, and equal text has cosine 1', () => {
    const v = embed('make the cat purple');
    expect(v).toHaveLength(512);
    expect(Math.sqrt(v.reduce((n, x) => n + x * x, 0))).toBeCloseTo(1, 10);
    expect(cosine(v, embed('MAKE the cat purple'))).toBeCloseTo(1, 10);
    expect(cosine(embed('purple cat'), embed('purple cats'))).toBeGreaterThan(cosine(embed('purple cat'), embed('five lives')));
  });

  it('keyword mode ranks the exact word match first', async () => {
    const { memory } = await indexed();
    const out = await memory.search('sample', 'dragon', 'keyword');
    expect(out.hits[0]).toMatchObject({ dotId: 13, fusedRank: 1, ranks: { keyword: 1 } });
    expect(out.hits.map((h) => h.dotId)).toEqual([13]);
    const spikes = await memory.search('sample', 'spikes', 'keyword');
    expect(spikes.hits[0]?.dotId).toBe(10);
  });

  it('keyword mode returns nothing for an unknown word, dense mode still returns hits', async () => {
    const { memory } = await indexed();
    const kw = await memory.search('sample', 'xyzzy', 'keyword');
    const dense = await memory.search('sample', 'xyzzy', 'dense');
    expect(kw.hits).toEqual([]);
    expect(dense.hits).toHaveLength(10);
    expect(kw.standIn).toBe(true);
    expect(dense.standIn).toBe(true);
  });

  it('BM25 scores a rarer word above a common one', () => {
    const ranked = keywordRank(DOCS, 'cat spikes');
    expect(ranked[0]?.dotId).toBe(10);
    expect(ranked.length).toBeGreaterThan(3);
  });

  it('dense mode puts a paraphrase near the top', async () => {
    const { memory } = await indexed();
    const jump = await memory.search('sample', 'jumping higher', 'dense');
    expect(jump.hits.slice(0, 3).map((h) => h.dotId)).toContain(5);
    const dog = await memory.search('sample', 'the walking doggy', 'dense');
    expect(dog.hits.slice(0, 3).map((h) => h.dotId)).toContain(6);
    expect(jump.hits[0]?.ranks).toEqual({ dense: 1 });
    expect(jump.hits[0]!.score).toBeGreaterThan(jump.hits[9]!.score);
  });

  it('fused: "cat purple" finds the purple dot first with both ranks 1', async () => {
    const { memory } = await indexed();
    const out = await memory.search('sample', 'cat purple', 'fused');
    expect(out.hits[0]).toEqual({ dotId: 2, fusedRank: 1, ranks: { keyword: 1, dense: 1 }, score: expect.closeTo(2 / 61, 10) });
    expect(out.hits[0]?.ranks.sparse).toBeUndefined();
    expect(out.hits.map((h) => h.fusedRank)).toEqual(out.hits.map((_, i) => i + 1));
  });

  it('fused: a phrase about something never made scores below the 0.0170 floor', async () => {
    const { memory } = await indexed();
    const out = await memory.search('sample', 'submarine with lasers', 'fused');
    expect(out.hits.length).toBeGreaterThan(0);
    expect(out.hits[0]!.score).toBeLessThan(0.017);
    expect(out.hits[0]?.ranks.keyword).toBeUndefined();
  });

  it('topK limits the hits', async () => {
    const { memory } = await indexed();
    expect((await memory.search('sample', 'cat', 'dense', 4)).hits).toHaveLength(4);
    expect((await memory.search('sample', 'cat', 'fused', 2)).hits).toHaveLength(2);
  });

  it('two dots with the same sentence tie and the newer one is first', async () => {
    const { memory } = await indexed();
    await memory.upsert('sample', { ...DOCS[1]!, id: 'sample-40', dotId: 40 });
    const out = await memory.search('sample', 'cat purple', 'fused');
    expect(out.hits.slice(0, 2).map((h) => h.dotId)).toEqual([40, 2]);
  });

  it('upsert replaces by id, remove deletes, count counts, namespaces are separate', async () => {
    const { memory } = await indexed();
    expect(await memory.count('sample')).toBe(13);
    await memory.upsert('sample', { ...DOCS[0]!, sentence: 'start a robot game' });
    expect(await memory.count('sample')).toBe(13);
    expect((await memory.search('sample', 'robot', 'keyword')).hits[0]?.dotId).toBe(1);
    await memory.remove('sample', 'sample-1');
    expect(await memory.count('sample')).toBe(12);
    expect((await memory.search('sample', 'robot', 'keyword')).hits).toEqual([]);
    expect(await memory.count('guest-1')).toBe(0);
    expect((await memory.search('guest-1', 'cat', 'fused')).hits).toEqual([]);
  });

  it('stores through the injected store, sync or async', async () => {
    const rows = new Map<string, string>();
    const store: MemoryStore = {
      get: async (ns, id) => rows.get(`${ns}/${id}`),
      put: async (ns, id, json) => void rows.set(`${ns}/${id}`, json),
      delete: async (ns, id) => void rows.delete(`${ns}/${id}`),
      list: async (ns) => [...rows].filter(([k]) => k.startsWith(`${ns}/`)).map(([k, json]) => ({ id: k.slice(ns.length + 1), json })),
    };
    const { memory } = await indexed(store);
    expect(rows.size).toBe(13);
    expect(JSON.parse(rows.get('sample/sample-2')!)).toEqual(DOCS[1]);
    expect((await memory.search('sample', 'cat purple', 'fused')).hits[0]?.dotId).toBe(2);
    const mem = createInMemoryStore();
    mem.put('a', '1', '{}');
    expect(mem.get('a', '1')).toBe('{}');
    expect(mem.list('b')).toEqual([]);
  });

  it('reports each call as a stand-in', async () => {
    const { memory, calls: list } = await indexed();
    await memory.search('sample', 'cat', 'fused');
    expect(list).toHaveLength(14);
    expect(list.every((c) => c.standIn && c.provider === 'pinecone' && c.status === 200)).toBe(true);
    expect(list.at(-1)?.op).toBe('search-fused');
  });
});
