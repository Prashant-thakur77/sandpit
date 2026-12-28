// Pinecone document index: upsert, fused search with a fallback to separate searches
// merged by reciprocal rank fusion, keyword-only, dense-only, remove, count.
import { ConnectorError, type Transport } from '../gateway.js';
import { rrf } from '../rrf.js';
import type { DotDoc, Memory, MemoryHit, MemoryMode, MemorySearchResult } from '../types.js';

/**
 * Every path, field name and answer shape in this object is our best reading of the
 * sources and is NOT verified. Each one is confirmed in the first-day checks (task
 * 00-verify, docs/evidence/pinecone-fused-request.json); fix them here and nowhere else.
 */
export const SHAPES = {
  versionHeader: 'X-Pinecone-Api-Version',
  version: '2026-10',
  upsertPath: (ns: string) => `namespaces/${encodeURIComponent(ns)}/documents/upsert`,
  searchPath: (ns: string) => `namespaces/${encodeURIComponent(ns)}/documents/search`,
  removePath: (ns: string) => `namespaces/${encodeURIComponent(ns)}/documents/delete`,
  countPath: (ns: string) => `namespaces/${encodeURIComponent(ns)}`,
  upsertBody: (docs: unknown[]) => ({ documents: docs }),
  removeBody: (ids: string[]) => ({ ids }),
  topK: 'top_k',
  clauses: 'score_by',
  fusion: { key: 'fusion', value: { method: 'rrf', k: 60 } },
  include: { key: 'include', fused: { fields: ['dotId'], clause_ranks: true }, single: { fields: ['dotId'] } },
  clause: {
    dense: (text: string) => ({ name: 'dense', type: 'dense', field: 'look', query: { text } }),
    sparse: (text: string) => ({ name: 'sparse', type: 'sparse', field: 'look', query: { text } }),
    keyword: (text: string) => ({ name: 'keyword', type: 'text', fields: ['sentence', 'summary', 'caption'], query: { text } }),
  },
  /** Keys tried, in order, for the hit list in a search answer. */
  hitLists: ['hits', 'matches', 'documents'],
  /** Keys tried on one hit. */
  hitFields: 'fields',
  hitDotId: 'dotId',
  hitId: ['id', '_id'],
  hitScore: ['score', '_score'],
  hitClauseRanks: ['clause_ranks', 'ranks'],
  /** Keys tried for the document count of a namespace. */
  countFields: ['record_count', 'document_count', 'count'],
} as const;

export const RRF_K = 60;
export const CAPTION_MAX = 300;
type Clause = 'dense' | 'sparse' | 'keyword';
const CLAUSES: readonly Clause[] = ['dense', 'sparse', 'keyword'];

export interface PineconeOptions {
  transport: Transport;
  timeoutMs?: number;
  now?: () => number;
}

interface RawHit { dotId: number; score?: number; ranks?: Partial<Record<Clause, number>> }

/** The derived field the dense and sparse clauses search. */
export function lookOf(doc: Pick<DotDoc, 'sentence' | 'summary' | 'caption'>): string {
  const end = (part: string) => (/[.!?]$/.test(part.trim()) ? `${part.trim()} ` : `${part.trim()}. `);
  return `${end(doc.sentence)}${end(doc.summary)}${doc.caption}`;
}

export function fusedBody(text: string, topK: number): Record<string, unknown> {
  return {
    [SHAPES.topK]: topK,
    [SHAPES.clauses]: CLAUSES.map((c) => SHAPES.clause[c](text)),
    [SHAPES.fusion.key]: SHAPES.fusion.value,
    [SHAPES.include.key]: SHAPES.include.fused,
  };
}

export function singleBody(clause: Clause, text: string, topK: number): Record<string, unknown> {
  return {
    [SHAPES.topK]: topK,
    [SHAPES.clauses]: [SHAPES.clause[clause](text)],
    [SHAPES.include.key]: SHAPES.include.single,
  };
}

function first(obj: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) if (obj[key] !== undefined) return obj[key];
  return undefined;
}

/** Reads the hit list out of a search answer, whatever the confirmed key turns out to be. */
export function parseHits(json: unknown): RawHit[] {
  if (!json || typeof json !== 'object') return [];
  const root = json as Record<string, unknown>;
  const inner = root.result && typeof root.result === 'object' ? (root.result as Record<string, unknown>) : root;
  const list = first(inner, SHAPES.hitLists) ?? first(root, SHAPES.hitLists);
  if (!Array.isArray(list)) return [];
  const out: RawHit[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const hit = item as Record<string, unknown>;
    const fields = (hit[SHAPES.hitFields] && typeof hit[SHAPES.hitFields] === 'object' ? hit[SHAPES.hitFields] : {}) as Record<string, unknown>;
    let dotId = Number(fields[SHAPES.hitDotId] ?? hit[SHAPES.hitDotId]);
    if (!Number.isFinite(dotId)) {
      const id = first(hit, SHAPES.hitId);
      const tail = typeof id === 'string' ? /-(\d+)$/.exec(id) : null;
      dotId = tail ? Number(tail[1]) : NaN;
    }
    if (!Number.isFinite(dotId)) continue;
    const score = first(hit, SHAPES.hitScore);
    const rawRanks = first(hit, SHAPES.hitClauseRanks);
    let ranks: RawHit['ranks'];
    if (rawRanks && typeof rawRanks === 'object') {
      ranks = {};
      for (const c of CLAUSES) {
        const r = (rawRanks as Record<string, unknown>)[c];
        if (typeof r === 'number' && r >= 1) ranks[c] = r;
      }
    }
    out.push({ dotId, score: typeof score === 'number' ? score : undefined, ranks });
  }
  return out;
}

/** Fused hits from per-clause lists, scored by our own rrf so thresholds mean one thing. */
export function mergeLists(lists: Partial<Record<Clause, number[]>>, topK: number): MemoryHit[] {
  return rrf(lists as Record<string, number[]>, RRF_K)
    .slice(0, topK)
    .map((h, i) => ({ dotId: h.id, fusedRank: i + 1, ranks: h.ranks as MemoryHit['ranks'], score: h.score }));
}

/** Fused hits scored from the clause ranks Pinecone returned: sum of 1 / (60 + rank). */
function fromClauseRanks(hits: RawHit[], topK: number): MemoryHit[] {
  const scored = hits.map((h) => {
    const ranks = h.ranks ?? {};
    const values = Object.values(ranks);
    return { dotId: h.dotId, ranks, score: values.reduce((n, r) => n + 1 / (RRF_K + r), 0), best: Math.min(...values) };
  });
  scored.sort((a, b) => (Math.abs(b.score - a.score) > 1e-12 ? b.score - a.score : a.best - b.best || b.dotId - a.dotId));
  return scored.slice(0, topK).map((h, i) => ({ dotId: h.dotId, fusedRank: i + 1, ranks: h.ranks, score: h.score }));
}

/** A 4xx that means "this body is not accepted", as opposed to no access, no index or too many calls. */
function bodyRejected(err: unknown): err is ConnectorError {
  return err instanceof ConnectorError && err.status >= 400 && err.status < 500 && ![401, 403, 404, 429].includes(err.status);
}

export function createPineconeMemory(opts: PineconeOptions): Memory {
  const now = opts.now ?? Date.now;
  const call = (op: string, method: string, path: string, body?: unknown) =>
    opts.transport(path, {
      op,
      method,
      headers: { [SHAPES.versionHeader]: SHAPES.version, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs: opts.timeoutMs ?? 8000,
      retryMs: 500,
    });

  async function single(ns: string, clause: Clause, text: string, topK: number) {
    const body = singleBody(clause, text, topK);
    const res = await call(`search-${clause}`, 'POST', SHAPES.searchPath(ns), body);
    return { clause, body, status: res.status, hits: parseHits(res.json) };
  }

  return {
    async upsert(namespace, doc) {
      const caption = doc.caption.length > CAPTION_MAX ? doc.caption.slice(0, CAPTION_MAX) : doc.caption;
      const stored = { ...doc, caption, look: lookOf({ ...doc, caption }) };
      await call('upsert', 'POST', SHAPES.upsertPath(namespace), SHAPES.upsertBody([stored]));
    },

    async search(namespace, phrase, mode: MemoryMode, topK = 10): Promise<MemorySearchResult> {
      const started = now();
      if (mode !== 'fused') {
        const s = await single(namespace, mode, phrase, topK);
        const hits: MemoryHit[] = s.hits.slice(0, topK).map((h, i) => ({
          dotId: h.dotId,
          fusedRank: i + 1,
          ranks: { [mode]: i + 1 },
          score: h.score ?? 1 / (RRF_K + i + 1),
        }));
        return { hits, ms: now() - started, standIn: false, raw: { used: mode, request: s.body, status: s.status } };
      }

      const request = fusedBody(phrase, topK);
      let status: number;
      let why: 'fused-4xx' | 'no-clause-ranks';
      try {
        const res = await call('search-fused', 'POST', SHAPES.searchPath(namespace), request);
        status = res.status;
        const raw = parseHits(res.json);
        if (raw.length === 0 || raw.every((h) => h.ranks && Object.keys(h.ranks).length > 0)) {
          const hits = fromClauseRanks(raw, topK);
          return { hits, ms: now() - started, standIn: false, raw: { used: 'fused', request, status } };
        }
        // Accepted, but without per-clause ranks the dot record cannot be filled.
        why = 'no-clause-ranks';
      } catch (err) {
        if (!bodyRejected(err)) throw err;
        status = err.status;
        why = 'fused-4xx';
      }

      const parts = await Promise.all(CLAUSES.map((c) => single(namespace, c, phrase, topK)));
      const lists: Partial<Record<Clause, number[]>> = {};
      for (const p of parts) if (p.hits.length > 0) lists[p.clause] = p.hits.map((h) => h.dotId);
      return {
        hits: mergeLists(lists, topK),
        ms: now() - started,
        standIn: false,
        raw: {
          used: 'three-merged',
          why,
          request,
          status,
          searches: parts.map((p) => ({ op: `search-${p.clause}`, request: p.body, status: p.status })),
        },
      };
    },

    async remove(namespace, id) {
      await call('remove', 'POST', SHAPES.removePath(namespace), SHAPES.removeBody([id]));
    },

    async count(namespace) {
      try {
        const res = await call('count', 'GET', SHAPES.countPath(namespace));
        const n = res.json && typeof res.json === 'object' ? first(res.json as Record<string, unknown>, SHAPES.countFields) : undefined;
        return typeof n === 'number' ? n : 0;
      } catch (err) {
        // A namespace nobody has written to yet does not exist.
        if (err instanceof ConnectorError && err.status === 404) return 0;
        throw err;
      }
    },
  };
}
