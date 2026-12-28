// The words of the replay that depend on the recording file: the bar, and the name of each step. No page code here, so tests can read it.
import { A } from './copy/adult';

/** The places a recording can say it ran on that are real Sprites. Anything else is shown as the laptop stand-in. */
export const SPRITE_PLACES: readonly string[] = ['guest fork', 'child sprite', 'wreck fork'];

export interface BarText { title: string; sub: string; standIn: boolean }

/** The two lines of the bar. The date is the one in the file; a recording is called real when its file says it ran on a Sprite. */
export function replayBarText(where: string | null | undefined, date: string): BarText {
  const standIn = !SPRITE_PLACES.includes(String(where ?? ''));
  return standIn
    ? { title: A.replayBarStandIn(date), sub: A.replaySubStandIn, standIn }
    : { title: A.replayBar(date), sub: A.replaySub, standIn };
}

export interface FrameLike { t: number; kind?: string; wreck?: string; event?: { type: string } & Record<string, unknown> }

/** What the step list says for one recorded event. Null for an event that is kept out of the list (it still plays). */
export function stepLabel(f: FrameLike): string | null {
  const e = f.event;
  if (f.kind === 'say') {
    if (e?.type === 'heard') return `Typed: ${String(e.text ?? '')}`;
    if (e?.type === 'step') return String(e.text ?? '');
    if (e?.type === 'dot') return `A new dot: ${String((e.dot as { sentence?: string } | undefined)?.sentence ?? '')}`;
    if (e?.type === 'moved') return A.replayStep.move ?? null;
    if (e?.type === 'review') return A.replayStep.review ?? null;
    return null;
  }
  if (f.kind === 'line' || f.kind === 'terminal') return null;
  if (f.kind === 'wreck') return `${A.replayStep.wreck ?? ''}${f.wreck ? ` (${f.wreck})` : ''}`;
  if (f.kind && A.replayStep[f.kind]) return A.replayStep[f.kind] ?? null;
  return f.kind?.endsWith('-refused') ? 'The Line said no.' : null;
}
