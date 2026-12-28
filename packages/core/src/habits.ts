// Habits: counts made by code from the dots and moves. The model never writes or words a habit.
// Source: hackathon/specs/notebook.md section 4.2. No habit is about speed, time of day, mistakes or mood.
import type { DotRow, Game, MoveRow, ParkedRow } from './types.js';

export type HabitKey =
  | 'keeps-first-of-both' | 'after-broken-goes-back' | 'small-changes' | 'session-length'
  | 'favourite-thing' | 'says-later' | 'goes-back-by-saying';

export interface Habit {
  key: HabitKey;
  text: string;
  k: number;
  n: number;
  refs: { dots: number[]; moves: number[] };
}

export interface HabitInput {
  dots: readonly DotRow[];
  moves: readonly MoveRow[];
  parked: readonly ParkedRow[];
  game: Game;
  /** The dot the game is at now. */
  currentDot: number | null;
  /** Habit keys the child crossed out. */
  crossed: readonly string[];
  /** ISO time. */
  now: string;
}

/** The fewest things a habit is counted from. */
export const HABIT_MIN_SAMPLE = 5;
export const HABIT_HIGH = 0.6;
export const HABIT_LOW = 0.4;
export const SESSION_GAP_MS = 30 * 60 * 1000;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const HABIT_KEYS: readonly HabitKey[] = [
  'keeps-first-of-both', 'after-broken-goes-back', 'small-changes', 'session-length',
  'favourite-thing', 'says-later', 'goes-back-by-saying',
];

type Count = { n: number; k: number; refs: { dots: number[]; moves: number[] }; text: string | null };

function ms(iso: string): number {
  return Date.parse(iso);
}

/** Shown when at least 6 in 10 or at most 4 in 10 go one way; in between there is nothing to say. */
function twoSided(n: number, k: number, high: string, low: string): string | null {
  if (n === 0) return null;
  if (k / n >= HABIT_HIGH) return high;
  if (k / n <= HABIT_LOW) return low;
  return null;
}

function keepsFirst(dots: readonly DotRow[], currentDot: number | null): Count {
  const refs = { dots: [] as number[], moves: [] as number[] };
  const used = new Set<number>();
  let n = 0;
  let k = 0;
  for (const a of dots.filter((d) => d.kind === 'both-a')) {
    const b = dots.find((d) => d.kind === 'both-b' && d.parentDot === a.parentDot && d.gameId === a.gameId && d.id > a.id && !used.has(d.id));
    if (!b) continue;
    used.add(b.id);
    const keptB = dots.some((d) => d.kind === 'carry' && d.parentDot === b.id);
    const keptA = !keptB && (currentDot === a.id || dots.some((d) => d.id > a.id && d.id !== b.id && d.parentDot === a.id));
    if (!keptA && !keptB) continue;
    n += 1;
    if (keptA) k += 1;
    refs.dots.push(a.id, b.id);
  }
  const text = twoSided(n, k, `When I make it two ways, you keep Way 1 ${k} of ${n} times.`, `When I make it two ways, you keep Way 2 ${n - k} of ${n} times.`);
  return { n, k, refs, text };
}

type Event = { at: number; order: number; dot?: DotRow; move?: MoveRow };

function afterBroken(dots: readonly DotRow[], moves: readonly MoveRow[]): Count {
  const refs = { dots: [] as number[], moves: [] as number[] };
  const events: Event[] = [
    ...dots.map((dot) => ({ at: ms(dot.createdAt), order: dot.id * 2, dot })),
    ...moves.map((move) => ({ at: ms(move.at), order: move.id * 2 + 1, move })),
  ];
  const seqOf = new Map(dots.map((d) => [d.id, d.seq]));
  let n = 0;
  let k = 0;
  for (const broken of dots) {
    if (broken.works || !(broken.kind === 'change' || broken.kind === 'both-a' || broken.kind === 'drawing')) continue;
    const at = ms(broken.createdAt);
    const next = events
      .filter((e) => (e.dot ?? e.move)?.gameId === broken.gameId && e.dot?.id !== broken.id && (e.at > at || (e.at === at && e.dot !== undefined && e.dot.id > broken.id) || (e.at === at && e.move !== undefined)))
      .sort((x, y) => x.at - y.at || x.order - y.order)[0];
    if (!next) continue;
    if (next.move?.how === 'order') continue;
    n += 1;
    refs.dots.push(broken.id);
    const m = next.move;
    if (m && (m.how === 'pull' || m.how === 'memory' || m.how === 'button') && (seqOf.get(m.toDot) ?? Infinity) < broken.seq) {
      k += 1;
      refs.moves.push(m.id);
    }
  }
  const text = twoSided(n, k, `After a broken one, you go back ${k} of ${n} times.`, `After a broken one, you keep going ${n - k} of ${n} times.`);
  return { n, k, refs, text };
}

function smallChanges(dots: readonly DotRow[]): Count {
  const counted = dots.filter((d) => d.kind === 'change' && d.path !== null);
  const small = counted.filter((d) => d.path === 'rule' || d.path === 'quick');
  const n = counted.length;
  const k = small.length;
  const text = twoSided(n, k, `Most of your changes are small ones: ${k} of ${n}.`, `Most of your changes are big ones: ${n - k} of ${n}.`);
  return { n, k, refs: { dots: counted.map((d) => d.id), moves: [] }, text };
}

/** Runs of sentences with no gap of 30 minutes or more. The run still going is left out. */
export function sessions(dots: readonly DotRow[], parked: readonly ParkedRow[], now: string): number[] {
  const times = [
    ...dots.filter((d) => d.kind === 'change' || d.kind === 'both-a' || d.kind === 'drawing').map((d) => ms(d.createdAt)),
    ...parked.map((p) => ms(p.createdAt)),
  ].sort((a, b) => a - b);
  const runs: number[] = [];
  let count = 0;
  let last = -Infinity;
  for (const t of times) {
    if (count > 0 && t - last >= SESSION_GAP_MS) { runs.push(count); count = 0; }
    count += 1;
    last = t;
  }
  if (count > 0 && ms(now) - last >= SESSION_GAP_MS) runs.push(count);
  return runs;
}

function sessionLength(dots: readonly DotRow[], parked: readonly ParkedRow[], now: string): Count {
  const runs = sessions(dots, parked, now);
  const n = runs.length;
  const sorted = [...runs].sort((a, b) => a - b);
  const mid = Math.floor(n / 2);
  const median = n === 0 ? 0 : n % 2 === 1 ? (sorted[mid] ?? 0) : Math.ceil(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
  return { n, k: median, refs: { dots: [], moves: [] }, text: `You usually say about ${median} things each time.` };
}

/** The earliest whole word in a sentence that names the hero, a thing, the sky or the ground. */
export function targetOf(sentence: string, game: Game): string | null {
  const names = new Set<string>(['sky', 'ground', game.hero.name.toLowerCase(), game.hero.shape]);
  for (const t of game.things) {
    if (t.name) names.add(t.name.toLowerCase());
    names.add(t.shape);
  }
  const s = ` ${sentence.toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, ' ').replace(/\s+/gu, ' ')} `;
  let best: { at: number; name: string } | null = null;
  for (const name of names) {
    const at = s.indexOf(` ${name} `);
    if (at >= 0 && (best === null || at < best.at || (at === best.at && name.length > best.name.length))) best = { at, name };
  }
  return best?.name ?? null;
}

function favouriteThing(dots: readonly DotRow[], game: Game): Count {
  const counts = new Map<string, number[]>();
  for (const d of dots) {
    if (d.kind !== 'change') continue;
    const target = targetOf(d.sentence, game);
    if (target !== null) counts.set(target, [...(counts.get(target) ?? []), d.id]);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1].length - a[1].length);
  const n = ranked.reduce((sum, [, ids]) => sum + ids.length, 0);
  const top = ranked[0];
  const k = top?.[1].length ?? 0;
  const next = ranked[1]?.[1].length ?? 0;
  const shown = top !== undefined && n > 0 && k / n >= HABIT_LOW && k >= next + 2;
  return { n, k, refs: { dots: top?.[1] ?? [], moves: [] }, text: shown ? `You change the ${top[0]} the most: ${k} of ${n}.` : null };
}

function saysLater(parked: readonly ParkedRow[], now: string): Count {
  const rows = parked.filter((p) => p.status !== 'crossed');
  const end = ms(now);
  const k = rows.filter((p) => { const t = ms(p.createdAt); return t <= end && end - t <= WEEK_MS; }).length;
  return { n: rows.length, k, refs: { dots: [], moves: [] }, text: k >= 1 ? `You said "later" ${k} times this week.` : null };
}

function goesBackBySaying(moves: readonly MoveRow[]): Count {
  const back = moves.filter((m) => m.how === 'pull' || m.how === 'memory' || m.how === 'button');
  const n = back.length;
  const k = back.filter((m) => m.how === 'memory').length;
  const text = twoSided(n, k, `You go back by saying it ${k} of ${n} times.`, `You go back by pulling the line ${n - k} of ${n} times.`);
  return { n, k, refs: { dots: [], moves: back.map((m) => m.id) }, text };
}

/**
 * Every habit that passes its rule, and the keys of those that do not have enough to count yet.
 * A crossed-out habit is in neither list.
 */
export function computeHabits(input: HabitInput): { shown: Habit[]; notEnough: HabitKey[] } {
  const counts: Record<HabitKey, Count> = {
    'keeps-first-of-both': keepsFirst(input.dots, input.currentDot),
    'after-broken-goes-back': afterBroken(input.dots, input.moves),
    'small-changes': smallChanges(input.dots),
    'session-length': sessionLength(input.dots, input.parked, input.now),
    'favourite-thing': favouriteThing(input.dots, input.game),
    'says-later': saysLater(input.parked, input.now),
    'goes-back-by-saying': goesBackBySaying(input.moves),
  };
  const shown: Habit[] = [];
  const notEnough: HabitKey[] = [];
  for (const key of HABIT_KEYS) {
    if (input.crossed.includes(key)) continue;
    const c = counts[key];
    if (c.n < HABIT_MIN_SAMPLE) { notEnough.push(key); continue; }
    if (c.text !== null) shown.push({ key, text: c.text, k: c.k, n: c.n, refs: c.refs });
  }
  return { shown, notEnough };
}
