// Night shift: whether a run may start, which parked ideas it tries, its budget, how a kept idea
// comes across, which old dots go to the folder, and the words of the dated log.
// Source: hackathon/specs/night-shift.md sections 2.2, 2.5 and 4. Plain code; no model here.
import type { Budget } from './types.js';

export type NightSkip = 'already-ran' | 'order' | 'no-consent' | 'child-up' | 'offers-waiting' | 'spare-busy' | 'no-spare' | 'nothing-parked';
export const NIGHT_SKIPS: readonly NightSkip[] = ['already-ran', 'order', 'no-consent', 'child-up', 'offers-waiting', 'spare-busy', 'no-spare', 'nothing-parked'];
export type NightJob = 'night' | 'tidy' | 'guest-reset' | 'timing-sample' | 'weekly';
export const NIGHT_JOBS: readonly NightJob[] = ['night', 'tidy', 'guest-reset', 'timing-sample', 'weekly'];

/** The whole run stops after this long. */
export const RUN_CAP_MS = 900_000;
export const CHILD_UP_MS = 30 * 60 * 1000;
export const NIGHT_MAX_IDEAS = 3;
export const NIGHT_MAX_FAILS = 2;
export const OFFER_EXPIRES_MS = 7 * 24 * 60 * 60 * 1000;
/** Tidy-up starts archiving at this many checkpoints, and covers the oldest 20. */
export const ARCHIVE_AT = 80;
export const ARCHIVE_SPAN = 20;

export interface NightState {
  /** A `nights` row for this date with job `night` and no `retry` in its detail. */
  alreadyRan: boolean;
  /** The order "no night changes" is active. */
  orderActive: boolean;
  /** A grown-up said yes to the consent record. */
  consent: boolean;
  /** Milliseconds since the newest dot or parked idea was made. Null when there is none. */
  sinceLastMadeMs: number | null;
  /** Parked ideas with status `tried`. */
  offersWaiting: number;
  /** The spare machine exists (a both-ways comparison is open). */
  spareExists: boolean;
  /** Turn-taking mode and the one spare place is taken by another machine. */
  noRoom: boolean;
  /** How many ideas `pickIdeas` gave. */
  ideas: number;
}

export type NightDecision = { run: true } | { run: false; skipped: NightSkip; retry: boolean };

/** The eight checks, in order. `force` passes the date guard and the "child is up" check. */
export function shouldRun(state: NightState, force = false): NightDecision {
  const no = (skipped: NightSkip, retry = false): NightDecision => ({ run: false, skipped, retry });
  if (!force && state.alreadyRan) return no('already-ran');
  if (state.orderActive) return no('order');
  if (!state.consent) return no('no-consent');
  if (!force && state.sinceLastMadeMs !== null && state.sinceLastMadeMs < CHILD_UP_MS) return no('child-up', true);
  if (state.offersWaiting > 0) return no('offers-waiting');
  if (state.spareExists) return no('spare-busy', true);
  if (state.noRoom) return no('no-spare');
  if (state.ideas === 0) return no('nothing-parked');
  return { run: true };
}

export interface NightIdea { id: number; sentence: string; status: string; createdAt: string }

/** Waiting ideas, oldest ones before newer ones, at most three; none that failed twice, expired, or no longer pass the filter. */
export function pickIdeas<T extends NightIdea>(parked: readonly T[], fails: Readonly<Record<number, number>>, expired: readonly number[], filterOk: (sentence: string) => boolean): T[] {
  return parked
    .filter((p) => p.status === 'waiting' && p.sentence.trim() !== '')
    .filter((p) => (fails[p.id] ?? 0) < NIGHT_MAX_FAILS && !expired.includes(p.id) && filterOk(p.sentence))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id)
    .slice(0, NIGHT_MAX_IDEAS);
}

/** The budget of one idea at night. */
export function nightBudget(): Budget {
  return { turns: 12, seconds: 180, usd: 0.30 };
}

/** A kept idea is carried across when the game has not moved since the night; else it is said again on today's game. */
export function keepPlan(nightDot: { parentDot: number | null }, currentDot: { id: number } | null): 'carry' | 'say-again' {
  return currentDot !== null && nightDot.parentDot === currentDot.id ? 'carry' : 'say-again';
}

/** The run stops before the next idea when the cap is used or the child made something meanwhile. */
export function stopEarly(usedMs: number, childMadeSomething: boolean): 'cap' | 'child-up' | null {
  if (usedMs >= RUN_CAP_MS) return 'cap';
  return childMadeSomething ? 'child-up' : null;
}

/** Why an idea did not get built, from the cause the build gave. */
export function ideaReason(code: string | undefined): string {
  if (code === 'no-model') return 'no-builder';
  if (code === 'budget-turns' || code === 'budget-seconds' || code === 'budget-usd') return 'budget';
  if (code === 'review') return 'needs-a-choice';
  return code ?? 'failed';
}

/** An offer nobody decided for seven days is taken back by tidy-up. */
export function offerExpired(triedAt: string, now: string): boolean {
  return Date.parse(now) - Date.parse(triedAt) >= OFFER_EXPIRES_MS;
}

/** The calendar date of a moment in the family's timezone, `yyyy-mm-dd`. An unknown zone falls back to UTC. */
export function localDate(iso: string, timezone: string | null): string {
  const at = new Date(iso);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
    const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

export interface ArchiveDot { id: number; checkpointId: string; scope: string; works: boolean; archived: boolean }

/**
 * Dots to archive now. The platform keeps the newest 100 checkpoints; from 80 on, every working
 * machine-scope dot that holds one of the oldest 20 checkpoints and is not archived yet goes to the folder.
 */
export function toArchive(checkpoints: readonly { id: string; createdAt: string }[], dots: readonly ArchiveDot[]): number[] {
  if (checkpoints.length < ARCHIVE_AT) return [];
  const oldest = new Set([...checkpoints].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, ARCHIVE_SPAN).map((c) => c.id));
  return dots.filter((d) => d.scope === 'machine' && d.works && !d.archived && oldest.has(d.checkpointId)).map((d) => d.id).sort((a, b) => a - b);
}

const SKIP_TEXT: Readonly<Record<NightSkip, string>> = {
  'already-ran': 'Did not run: already ran tonight.',
  'order': 'Did not run: the child asked for no night changes.',
  'no-consent': 'Did not run: consent is not given yet.',
  'child-up': 'Did not run: someone was still making. Will try again in an hour.',
  'offers-waiting': "Did not run: last night's ideas are still waiting for a choice.",
  'spare-busy': 'Did not run: the spare computer was in use.',
  'no-spare': 'Did not run: there is no spare computer in this set-up.',
  'nothing-parked': 'Nothing was parked.',
};

function n(detail: Readonly<Record<string, unknown>>, key: string): number {
  const v = detail[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** The "What happened" column of the dated log, in adult words. Failures are said as failures. */
export function nightText(job: string, ok: boolean, detail: Readonly<Record<string, unknown>>): string {
  if (!ok) return `Failed: ${typeof detail.error === 'string' && detail.error !== '' ? detail.error : 'no reason was recorded'}.`;
  if (typeof detail.skipped === 'string') {
    if (detail.skipped === 'dry-run') return 'Dry run: nothing was changed.';
    return SKIP_TEXT[detail.skipped as NightSkip] ?? `Did not run: ${detail.skipped}.`;
  }
  if (job === 'night') {
    const ideas = Array.isArray(detail.ideas) ? (detail.ideas as { works?: unknown; reason?: unknown }[]) : [];
    const worked = ideas.filter((i) => i.works === true).length;
    const helper = ideas.filter((i) => i.reason === 'no-builder').length;
    return `Tried ${ideas.length} ${ideas.length === 1 ? 'idea' : 'ideas'}. ${worked} worked.${helper > 0 ? ` ${helper} need the helper model, which is not connected.` : ''}`;
  }
  if (job === 'tidy') return `Filed ${n(detail, 'filed')}, indexed ${n(detail, 'indexed')}, archived ${n(detail, 'archived')}. ${n(detail, 'checkpoints')} checkpoints on the game computer.`;
  if (job === 'guest-reset') return `Reset ${n(detail, 'reset')} guest computers.`;
  if (job === 'timing-sample') return `Timed ${n(detail, 'pairs')} saves and ${n(detail, 'pairs')} restores.`;
  if (job === 'weekly') return n(detail, 'cards') > 0 ? 'Made the weekly card.' : 'No weekly card: the game has fewer than two working versions.';
  return 'Ran.';
}
