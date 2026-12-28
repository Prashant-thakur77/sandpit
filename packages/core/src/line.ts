// The Line: which dot is "the last one that worked", what a move receipt says, how dots are shown.
// Source: hackathon/specs/line.md sections 3 and 4.1, hackathon/specs/builder.md section 4.7.
import type { DotRow, DotView, MoveReceipt, PlaytestVerdict } from './types.js';

export { dotColor } from './dotcolor.js';

function byId(dots: readonly DotRow[]): Map<number, DotRow> {
  return new Map(dots.map((d) => [d.id, d]));
}

/** A dot can be moved to when it is a machine dot, or a files-only dot with a file in the folder. */
export function canMoveTo(dot: DotRow): boolean {
  return dot.scope !== 'files' || (dot.folderFileId !== undefined && dot.folderFileId !== null);
}

/**
 * The nearest dot along `parent_dot` from the current one that works and can still be moved to.
 * With none, the start dot. Null only when the line is empty.
 */
export function lastWorking(dots: readonly DotRow[], currentId: number): number | null {
  const map = byId(dots);
  const seen = new Set<number>();
  const current = map.get(currentId);
  let at = current?.works && canMoveTo(current) ? current : current?.parentDot !== null && current ? map.get(current.parentDot) : undefined;
  if (current?.works && canMoveTo(current)) return current.id;
  while (at && !seen.has(at.id)) {
    seen.add(at.id);
    if (at.works && canMoveTo(at)) return at.id;
    at = at.parentDot !== null ? map.get(at.parentDot) : undefined;
  }
  const start = dots.find((d) => d.kind === 'start' && (current === undefined || d.gameId === current.gameId)) ?? dots.find((d) => d.kind === 'start');
  return start?.id ?? null;
}

/** The last working dot before a broken one: the dot to go back to. Never the broken dot itself. */
export function lastWorkingBefore(dots: readonly DotRow[], brokenId: number): number | null {
  const broken = byId(dots).get(brokenId);
  if (!broken || broken.parentDot === null) return null;
  const parent = byId(dots).get(broken.parentDot);
  if (!parent) return null;
  const found = lastWorking(dots, parent.id);
  const dot = found !== null ? byId(dots).get(found) : undefined;
  return dot && dot.works && dot.id !== brokenId ? dot.id : null;
}

/** The dot n steps back along `parent_dot`. Null when the line is not that long. */
export function stepsBack(dots: readonly DotRow[], currentId: number, n: number): number | null {
  if (!Number.isInteger(n) || n < 1) return null;
  const map = byId(dots);
  let at = map.get(currentId);
  for (let i = 0; i < n; i += 1) {
    if (!at || at.parentDot === null) return null;
    at = map.get(at.parentDot);
  }
  return at?.id ?? null;
}

/** True when the current dot is marked as working and a fresh play-test says it does not. */
export function isFallen(currentDot: Pick<DotRow, 'works'> | null, verdict: Pick<PlaytestVerdict, 'works'> | null): boolean {
  return currentDot !== null && verdict !== null && currentDot.works && !verdict.works;
}

/** The dots as the page draws them. `ahead` holds the ids later than the current marker. */
export function viewDots(dots: readonly DotRow[], current: number | null, ahead: readonly number[] = [], hidden: readonly number[] = []): DotView[] {
  return dots
    .filter((d) => !hidden.includes(d.id))
    .sort((a, b) => a.seq - b.seq || a.id - b.id)
    .map((d) => ({
      id: d.id,
      seq: d.seq,
      kind: d.kind,
      sentence: d.sentence,
      summary: d.summary ?? '',
      works: d.works,
      scope: d.scope ?? 'machine',
      holder: d.holderSprite ?? '',
      createdAt: d.createdAt,
      color: d.color ?? '#888888',
      path: d.path,
      folderVersion: d.folderVersion ?? null,
      isCurrent: d.id === current,
      isAhead: ahead.includes(d.id),
    }));
}

export type ReceiptInput = Omit<MoveReceipt, 'bootChanged' | 'seconds' | 'notebookUnchanged'>;

/** Fills in what a receipt works out from its own values: whether the boot id changed, the seconds, whether the Notebook is the same. */
export function buildReceipt(input: ReceiptInput): MoveReceipt {
  return {
    ...input,
    bootChanged: input.bootBefore !== '' && input.bootAfter !== '' && input.bootBefore !== input.bootAfter,
    seconds: Math.round(input.ms / 100) / 10,
    notebookUnchanged: input.notebookHashBefore !== '' && input.notebookHashBefore === input.notebookHashAfter,
  };
}

/** The receipt card on the child's side. Yes is said only when the values say so. */
export function receiptLines(receipt: MoveReceipt, sentence: string): string[] {
  return [
    receipt.how === 'forward' ? 'You went forward' : 'You went back',
    `To: ${sentence}`,
    `Save name: ${receipt.checkpointId === '' ? 'none' : receipt.checkpointId}`,
    `The computer started fresh: ${receipt.bootChanged ? 'yes' : 'no'}`,
    `It took ${receipt.seconds.toFixed(1)} seconds`,
    `Your Notebook is the same as before: ${receipt.notebookUnchanged ? 'yes' : 'no'}`,
  ];
}

const CHECKPOINT_ID = /^[A-Za-z0-9-]{1,64}$/u;

export function dotCheckpoint(dotId: number): string { return `d${dotId}`; }
export function preCheckpoint(dotId: number): string { return `pre${dotId}`; }
export function validCheckpointId(id: string): boolean { return CHECKPOINT_ID.test(id); }

/**
 * After a change's `d<id>` checkpoint is taken its `pre<id>` checkpoint is deleted,
 * unless the dot is broken: then `pre<id>` is kept.
 */
export function deletePreCheckpoint(dot: Pick<DotRow, 'works'>): boolean {
  return dot.works;
}

/** May this Sprite be destroyed? Never one that holds a game; only guests, wrecks and spare machines. */
export function mayDestroy(name: string, games: readonly { sprite: string }[]): boolean {
  if (games.some((g) => g.sprite === name)) return false;
  return name.startsWith('guest-') || name.startsWith('wreck-') || name.endsWith('-b') || name.endsWith('-ahead');
}
