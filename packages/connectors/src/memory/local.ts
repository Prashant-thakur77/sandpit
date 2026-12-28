// Stand-in memory, and the keyword-only baseline: BM25 for keyword, hashed character
// 3-gram vectors for dense, reciprocal rank fusion of both for fused. Storage goes through
// an injected store so the Line can keep the documents in its own database.
import { rrf } from '../rrf.js';
import { lookOf } from './pinecone.js';
import type { DotDoc, Memory, MemoryHit, MemoryMode, MemorySearchResult, OnCall } from '../types.js';

type Awaitable<T> = T | Promise<T>;

/** Rows keyed by namespace and document id; the value is the document as JSON text. */
export interface MemoryStore {
  get(namespace: string, id: string): Awaitable<string | undefined>;
  put(namespace: string, id: string, json: string): Awaitable<void>;
  delete(namespace: string, id: string): Awaitable<void>;
  list(namespace: string): Awaitable<{ id: string; json: string }[]>;
}

export function createInMemoryStore(): MemoryStore {
  const spaces = new Map<string, Map<string, string>>();
  const space = (ns: string) => {
    let s = spaces.get(ns);
    if (!s) spaces.set(ns, (s = new Map()));
    return s;
  };
  return {
    get: (ns, id) => space(ns).get(id),
    put: (ns, id, json) => void space(ns).set(id, json),
    delete: (ns, id) => void space(ns).delete(id),
    list: (ns) => [...space(ns).entries()].map(([id, json]) => ({ id, json })),
  };
}

export const BM25 = { K1: 1.2, B: 0.75 };
export const DIMS = 512;
export const RRF_K = 60;
const STOP = new Set('the a an was were is it my i there had has to of and'.split(' '));

/** Lower-cased runs of letters and digits, stop words removed. */
export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => !STOP.has(t));
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 512 counts of hashed character 3-grams of the lower-cased, space-padded text, L2-normalised. */
export function embed(text: string): Float64Array {
  const v = new Float64Array(DIMS);
  const padded = ` ${text.toLowerCase()} `;
  for (let i = 0; i + 3 <= padded.length; i++) {
    const slot = fnv1a(padded.slice(i, i + 3)) % DIMS;
    v[slot] = (v[slot] ?? 0) + 1;
  }
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm);
  if (norm > 0) for (let i = 0; i < DIMS; i++) v[i] = (v[i] ?? 0) / norm;
  return v;
}

export function cosine(a: Float64Array, b: Float64Array): number {
  let dot = 0;
  for (let i = 0; i < DIMS; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot;
}

interface Scored { dotId: number; score: number }
const byScore = (a: Scored, b: Scored) => b.score - a.score || b.dotId - a.dotId;

/** BM25 over sentence + summary + caption. Only documents sharing a query word are returned. */
export function keywordRank(docs: readonly DotDoc[], phrase: string): Scored[] {
  const query = [...new Set(tokens(phrase))];
  if (query.length === 0 || docs.length === 0) return [];
  const bags = docs.map((d) => tokens(`${d.sentence} ${d.summary} ${d.caption}`));
  const avg = bags.reduce((n, b) => n + b.length, 0) / bags.length || 1;
  const out: Scored[] = [];
  const df = new Map<string, number>();
  for (const q of query) df.set(q, bags.filter((b) => b.includes(q)).length);
  bags.forEach((bag, i) => {
    let score = 0;
    for (const q of query) {
      const tf = bag.filter((t) => t === q).length;
      if (tf === 0) continue;
      const n = df.get(q) ?? 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score += (idf * tf * (BM25.K1 + 1)) / (tf + BM25.K1 * (1 - BM25.B + (BM25.B * bag.length) / avg));
    }
    if (score > 0) out.push({ dotId: (docs[i] as DotDoc).dotId, score });
  });
  return out.sort(byScore);
}

/** Cosine of the hashed 3-gram vectors. Every document is returned, best first. */
export function denseRank(docs: readonly DotDoc[], phrase: string): Scored[] {
  const q = embed(phrase);
  return docs
    .map((d) => ({ dotId: d.dotId, score: cosine(q, embed(lookOf(d))) }))
    .sort(byScore);
}

export interface LocalMemoryOptions {
  store?: MemoryStore;
  onCall?: OnCall;
  now?: () => number;
}

export function createLocalMemory(opts: LocalMemoryOptions = {}): Memory {
  const store = opts.store ?? createInMemoryStore();
  const now = opts.now ?? Date.now;
  const note = (op: string, started: number) =>
    opts.onCall?.({ provider: 'pinecone', op, status: 200, ms: now() - started, standIn: true });
  const load = async (ns: string): Promise<DotDoc[]> => (await store.list(ns)).map((row) => JSON.parse(row.json) as DotDoc);

  return {
    async upsert(namespace, doc) {
      const started = now();
      await store.put(namespace, doc.id, JSON.stringify(doc));
      note('upsert', started);
    },
    async search(namespace, phrase, mode: MemoryMode, topK = 10): Promise<MemorySearchResult> {
      const started = now();
      const docs = await load(namespace);
      let hits: MemoryHit[];
      if (mode === 'fused') {
        const lists = {
          keyword: keywordRank(docs, phrase).slice(0, topK).map((s) => s.dotId),
          dense: denseRank(docs, phrase).slice(0, topK).map((s) => s.dotId),
        };
        hits = rrf(lists, RRF_K)
          .slice(0, topK)
          .map((h, i) => ({ dotId: h.id, fusedRank: i + 1, ranks: h.ranks as MemoryHit['ranks'], score: h.score }));
      } else {
        const ranked = (mode === 'keyword' ? keywordRank(docs, phrase) : denseRank(docs, phrase)).slice(0, topK);
        hits = ranked.map((s, i) => ({ dotId: s.dotId, fusedRank: i + 1, ranks: { [mode]: i + 1 }, score: s.score }));
      }
      note(`search-${mode}`, started);
      return { hits, ms: now() - started, standIn: true, raw: { used: 'stand-in', mode, phrase } };
    },
    async remove(namespace, id) {
      const started = now();
      await store.delete(namespace, id);
      note('remove', started);
    },
    async count(namespace) {
      return (await store.list(namespace)).length;
    },
  };
}
