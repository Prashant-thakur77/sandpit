// Hearing: when a heard sentence waits for the child, how big a clip may be, and how often.
// Source: hackathon/specs/hearing.md sections 3, 4.3 and 4.5. No model has a part in hearing.

export const HEAR_MAX_BYTES = 262144;
export const HEAR_PER_MINUTE = 20;
export const SPEAK_PER_MINUTE = 30;
export const RATE_WINDOW_MS = 60000;
export const SPOKEN_RING = 20;
export const SPOKEN_KEEP_MS = 5 * 60 * 1000;
export const LOW_CONFIDENCE = 0.5;

/** True when any heard word is under half sure: the page waits for the child before it sends. */
export function shouldPause(words: readonly { confidence: number }[]): boolean {
  return words.some((w) => w.confidence < LOW_CONFIDENCE);
}

/** Why a clip is refused before it is listened to. Null when it may be heard. */
export function clipRefusal(contentType: string | null | undefined, bytes: number): 'not-audio' | 'too-big' | null {
  if (typeof contentType !== 'string' || !contentType.toLowerCase().startsWith('audio/')) return 'not-audio';
  return bytes > HEAR_MAX_BYTES ? 'too-big' : null;
}

/** A rolling limit. Returns the times to keep; `ok` is false when this request is one too many. */
export function rateOk(times: readonly number[], now: number, max: number, windowMs: number = RATE_WINDOW_MS): { ok: boolean; times: number[] } {
  const recent = times.filter((t) => now - t < windowMs && t <= now);
  if (recent.length >= max) return { ok: false, times: recent };
  return { ok: true, times: [...recent, now] };
}

export interface SpokenLine { text: string; at: number }

/** Adds a line the server sent to a scope, keeping the newest 20 from the last 5 minutes. */
export function rememberSpoken(ring: readonly SpokenLine[], text: string, now: number): SpokenLine[] {
  const t = text.trim();
  const live = ring.filter((l) => now - l.at < SPOKEN_KEEP_MS && l.text !== t);
  return t === '' ? live : [...live, { text: t, at: now }].slice(-SPOKEN_RING);
}

/** The Line speaks its own lines and nothing else. */
export function maySpeak(ring: readonly SpokenLine[], text: string, now: number): boolean {
  const t = text.trim();
  return t !== '' && ring.some((l) => l.text === t && now - l.at < SPOKEN_KEEP_MS);
}
