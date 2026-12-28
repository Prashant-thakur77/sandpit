// Natural breakage: builder changes that left the game broken in ordinary use, and how each came back.
// Counted from plain dot and move rows of the Line database. Nothing here reads a clock or a file.

export interface NaturalDot {
  id: number;
  gameId: number;
  seq: number;
  /** The path the change took: 'rule', 'quick', 'builder', or null for a start dot. */
  path: string | null;
  works: boolean;
}

export interface NaturalMove {
  id: number;
  gameId: number;
  fromDot: number | null;
  toDot: number;
  how: string;
}

/** How one broken builder change was recovered. */
export type NaturalRecovery = 'order' | 'hand' | 'later-dot' | 'none';

export interface NaturalBreak {
  dotId: number;
  gameId: number;
  recovery: NaturalRecovery;
}

export interface NaturalCount {
  /** Dots made by the builder path. */
  builderChanges: number;
  /** Builder dots whose play-test failed. */
  broke: number;
  /** Broken ones restored by the standing order. */
  byOrder: number;
  /** Broken ones the child went back from: a pull, the button, or a go-back by memory. */
  byHand: number;
  /** Broken ones followed by a later working dot on the same game, with no restore. */
  byLaterDot: number;
  notRecovered: number;
  breaks: NaturalBreak[];
}

const HAND: readonly string[] = ['pull', 'button', 'memory'];

/**
 * The counting rule.
 * A builder change is a dot whose path is 'builder'. It broke when its play-test failed.
 * Its recovery is decided by the earliest move that leaves that dot for a working dot of the same game:
 * `order` when the standing order made the move, `hand` when the child did (pull, button or memory).
 * With no such move, a later working dot on the same game counts as `later-dot`. Otherwise `none`.
 * Moves that go forward and guest resets are not recoveries.
 */
export function naturalBreakage(dots: readonly NaturalDot[], moves: readonly NaturalMove[]): NaturalCount {
  const byId = new Map(dots.map((d) => [d.id, d]));
  const ordered = [...moves].sort((a, b) => a.id - b.id);
  const out: NaturalCount = { builderChanges: 0, broke: 0, byOrder: 0, byHand: 0, byLaterDot: 0, notRecovered: 0, breaks: [] };
  for (const dot of [...dots].sort((a, b) => a.gameId - b.gameId || a.seq - b.seq || a.id - b.id)) {
    if (dot.path !== 'builder') continue;
    out.builderChanges += 1;
    if (dot.works) continue;
    out.broke += 1;
    let recovery: NaturalRecovery = 'none';
    const back = ordered.find((m) => {
      if (m.gameId !== dot.gameId || m.fromDot !== dot.id) return false;
      if (m.how !== 'order' && !HAND.includes(m.how)) return false;
      const target = byId.get(m.toDot);
      return target !== undefined && target.gameId === dot.gameId && target.works;
    });
    if (back) recovery = back.how === 'order' ? 'order' : 'hand';
    else if (dots.some((d) => d.gameId === dot.gameId && d.works && (d.seq > dot.seq || (d.seq === dot.seq && d.id > dot.id)))) recovery = 'later-dot';
    if (recovery === 'order') out.byOrder += 1;
    else if (recovery === 'hand') out.byHand += 1;
    else if (recovery === 'later-dot') out.byLaterDot += 1;
    else out.notRecovered += 1;
    out.breaks.push({ dotId: dot.id, gameId: dot.gameId, recovery });
  }
  return out;
}
