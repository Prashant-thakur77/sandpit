// Reciprocal rank fusion. Same rule as packages/core/src/rrf.ts (specs/memory.md section 3);
// kept here so this package has no dependency.

export interface FusedHit { id: number; score: number; ranks: Record<string, number> }

/**
 * lists: clause name to dot ids, best first. score(id) = sum over the clauses that hold it of
 * 1 / (k + rank), rank starting at 1. Sorted by score, then by the smaller best rank, then by
 * the larger id (the newer dot wins a tie).
 */
export function rrf(lists: Record<string, readonly number[]>, k = 60): FusedHit[] {
  const hits = new Map<number, FusedHit>();
  for (const [clause, ids] of Object.entries(lists)) {
    const seen = new Set<number>();
    let rank = 0;
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      rank += 1;
      const hit = hits.get(id) ?? { id, score: 0, ranks: {} };
      hit.score += 1 / (k + rank);
      hit.ranks[clause] = rank;
      hits.set(id, hit);
    }
  }
  const best = (h: FusedHit) => Math.min(...Object.values(h.ranks));
  return [...hits.values()].sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-12) return b.score - a.score;
    return best(a) - best(b) || b.id - a.id;
  });
}
