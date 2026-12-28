// Which lines are read aloud, and how long a spoken line may be.
// Source: hackathon/specs/hearing.md section 4.5.
import { active } from './orders.js';
import type { OrderRow } from './types.js';

export type SpokenKind =
  | 'opener' | 'error' | 'act' | 'grown-up-answer' | 'morning-offer' | 'read-back'
  | 'what-changed' | 'review' | 'step' | 'heard' | 'page';

export const SPEAK_MAX_CHARS = 200;

/** Off means nothing is fetched or played. Step sentences and the child's own words are never read. */
export function shouldSpeak(kind: SpokenKind, orders: readonly OrderRow[], soundOn: boolean): boolean {
  if (!soundOn) return false;
  switch (kind) {
    case 'opener': case 'error': case 'act': case 'grown-up-answer': case 'morning-offer': case 'read-back':
      return true;
    case 'what-changed': case 'review':
      return active(orders, 'read-aloud') !== null;
    default:
      return false;
  }
}

/** Text is at most 200 characters; longer text is cut at the last full stop before 200. */
export function cutForSpeech(text: string): string {
  const t = text.trim();
  if (t.length <= SPEAK_MAX_CHARS) return t;
  const head = t.slice(0, SPEAK_MAX_CHARS);
  const stop = head.lastIndexOf('.');
  return stop > 0 ? head.slice(0, stop + 1) : head;
}
