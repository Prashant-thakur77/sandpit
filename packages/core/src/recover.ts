// What the Line does when it starts: bring its database level with the machines that exist.
// Source: hackathon/specs/line.md section 6 (13) and hackathon/specs/guest.md section 6 (13).

export interface PendingChange { scope: string; sprite: string; gameId: number; dotId: number; sentence: string; at: string }

export interface RecoverInput {
  /** Names of every Sprite the driver lists. */
  sprites: readonly string[];
  games: readonly { id: number; sprite: string }[];
  dots: readonly { id: number; gameId: number; scope: 'machine' | 'files'; holderSprite: string }[];
  /** Changes that were started and never finished. */
  pending: readonly PendingChange[];
  /** Visits with no end time. */
  openVisitors: readonly { id: string; fork: string }[];
  /** Second machines the database names: `ahead` and `behind` keys. */
  others: readonly { gameId: number; key: 'ahead' | 'behind'; sprite: string }[];
  /** Pairs that are not kept or dropped. */
  pairs: readonly { id: number; forkSprite: string | null; status: string }[];
}

export type RecoverAction =
  | { kind: 'mark-broken'; change: PendingChange }
  | { kind: 'forget-change'; change: PendingChange }
  | { kind: 'files-only'; dotIds: number[]; sprite: string }
  | { kind: 'forget-other'; gameId: number; key: 'ahead' | 'behind'; sprite: string }
  | { kind: 'end-visit'; visitorId: string; fork: string; restore: boolean }
  | { kind: 'drop-pair'; pairId: number; destroy: string | null };

/**
 * The list of repairs, in the order they are run. A half-finished change on a machine that still
 * exists becomes a broken dot; dots held on a machine that is gone become folder-kept; every open
 * visit is ended and its fork put back; a pair left in the middle is dropped.
 */
export function recoverPlan(input: RecoverInput): RecoverAction[] {
  const have = new Set(input.sprites);
  const out: RecoverAction[] = [];
  for (const change of input.pending) {
    const known = input.dots.some((d) => d.id === change.dotId);
    out.push(have.has(change.sprite) && !known ? { kind: 'mark-broken', change } : { kind: 'forget-change', change });
  }
  const missing = new Map<string, number[]>();
  for (const d of input.dots) {
    if (d.scope !== 'machine' || have.has(d.holderSprite)) continue;
    missing.set(d.holderSprite, [...(missing.get(d.holderSprite) ?? []), d.id]);
  }
  for (const [sprite, dotIds] of missing) out.push({ kind: 'files-only', dotIds, sprite });
  for (const o of input.others) if (!have.has(o.sprite)) out.push({ kind: 'forget-other', gameId: o.gameId, key: o.key, sprite: o.sprite });
  for (const v of input.openVisitors) out.push({ kind: 'end-visit', visitorId: v.id, fork: v.fork, restore: v.fork !== '' && have.has(v.fork) });
  for (const p of input.pairs) {
    if (p.status === 'building') out.push({ kind: 'drop-pair', pairId: p.id, destroy: p.forkSprite !== null && have.has(p.forkSprite) ? p.forkSprite : null });
    else if (p.status === 'ready' && p.forkSprite !== null && !have.has(p.forkSprite)) out.push({ kind: 'drop-pair', pairId: p.id, destroy: null });
  }
  return out;
}
