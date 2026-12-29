// "Look inside" a dot: what changed since the dot before, in plain words, from the two game settings;
// which files changed; and how the play-test checked it. The kit may add fields to the settings and to
// the verdict; anything this file does not know by name is still shown, in a plain general way.
import { cleanHoodText } from './hoodevents.js';

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const show = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : 'something new');

/** The most lines a diff gives. More than this ends with one line that counts the rest. */
export const DIFF_MAX_LINES = 12;
export const NO_SETTINGS_CHANGE = 'Nothing in the game settings changed.';
export const NO_SETTINGS_KEPT = 'The settings of this dot were not kept, so the change can not be put into words.';

const PLURAL: Readonly<Record<string, string>> = { baddie: 'baddies', enemy: 'baddies', coin: 'coins', platform: 'platforms', flag: 'flags', spike: 'spikes', thing: 'things', life: 'lives' };

function thingWord(t: Rec | undefined): string {
  if (!t) return 'thing';
  if (typeof t.name === 'string' && t.name !== '') return t.name.toLowerCase();
  if (t.kind === 'enemy') return 'baddie';
  if (t.kind === 'decor' && typeof t.shape === 'string') return t.shape;
  return typeof t.kind === 'string' ? t.kind : 'thing';
}

function groupWord(t: Rec): string {
  if (t.kind === 'enemy') return 'baddie';
  if (t.kind === 'decor' && typeof t.shape === 'string') return t.shape;
  return typeof t.kind === 'string' ? t.kind : 'thing';
}

function counted(n: number, word: string): string {
  return `${n} ${n === 1 ? word : PLURAL[word] ?? `${word}s`}`;
}

function wentFrom(who: string, from: unknown, to: unknown): string {
  return `${who} went from ${show(from)} to ${show(to)}.`;
}

function moreLess(who: string, from: unknown, to: unknown, more: string, less: string): string {
  if (typeof from === 'number' && typeof to === 'number') return `${who} ${to > from ? more : less} now (${from} to ${to}).`;
  return `${who} changed.`;
}

function heroLines(before: Rec, after: Rec): string[] {
  const out: string[] = [];
  const name = typeof after.name === 'string' && after.name !== '' ? after.name : 'hero';
  const who = `The ${name.toLowerCase()}`;
  let moved = false;
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const from = before[field];
    const to = after[field];
    if (same(from, to)) continue;
    if (field === 'name') out.push(`The ${show(from).toLowerCase()} is called ${show(to)} now.`);
    else if (field === 'color') out.push(wentFrom(who, from, to));
    else if (field === 'shape') out.push(`${who} has a new shape: ${show(to)}.`);
    else if (field === 'speed') out.push(moreLess(who, from, to, 'is faster', 'is slower'));
    else if (field === 'jump') out.push(moreLess(who, from, to, 'jumps higher', 'jumps lower'));
    else if (field === 'size') out.push(moreLess(who, from, to, 'is bigger', 'is smaller'));
    else if (field === 'lives') out.push(`${who} has ${counted(Number(to), 'life')} now (it was ${show(from)}).`);
    else if (field === 'drawing') out.push(to === undefined ? `${who} does not use a drawing now.` : `${who} uses a drawing now.`);
    else if (field === 'x' || field === 'y') { if (!moved) out.push(`${who} starts in a new place.`); moved = true; }
    else out.push(`${who} has a new ${field}.`);
  }
  return out;
}

function thingLines(before: Rec, after: Rec): string[] {
  const out: string[] = [];
  const who = `The ${thingWord(after)}`;
  let moved = false;
  let sized = false;
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const from = before[field];
    const to = after[field];
    if (same(from, to) || field === 'id') continue;
    if (field === 'color') out.push(wentFrom(who, from, to));
    else if (field === 'x' || field === 'y') { if (!moved) out.push(`${who} moved.`); moved = true; }
    else if (field === 'w' || field === 'h') { if (!sized) out.push(`${who} changed size.`); sized = true; }
    else if (field === 'move') out.push(to === undefined ? `${who} stays still now.` : from === undefined ? `${who} moves now.` : `${who} moves in a new way now.`);
    else if (field === 'name') out.push(`The ${thingWord(before)} is called ${show(to)} now.`);
    else if (field === 'shape') out.push(`${who} has a new shape: ${show(to)}.`);
    else if (field === 'kind') out.push(`The ${thingWord(before)} is a ${groupWord(after)} now.`);
    else if (field === 'points') out.push(`${who} is worth ${show(to)} now.`);
    else if (field === 'drawing') out.push(to === undefined ? `${who} does not use a drawing now.` : `${who} uses a drawing now.`);
    else out.push(`${who} has a new ${field}.`);
  }
  return out;
}

function thingsLines(before: unknown[], after: unknown[]): string[] {
  const out: string[] = [];
  const key = (t: unknown, i: number): string => (isRec(t) && typeof t.id === 'string' ? t.id : `#${i}`);
  const was = new Map(before.map((t, i) => [key(t, i), t]));
  const now = new Map(after.map((t, i) => [key(t, i), t]));
  const added = new Map<string, number>();
  const gone = new Map<string, number>();
  for (const [id, t] of now) if (!was.has(id) && isRec(t)) added.set(groupWord(t), (added.get(groupWord(t)) ?? 0) + 1);
  for (const [id, t] of was) if (!now.has(id) && isRec(t)) gone.set(groupWord(t), (gone.get(groupWord(t)) ?? 0) + 1);
  for (const [word, n] of added) out.push(`${counted(n, word)} ${n === 1 ? 'was' : 'were'} added.`);
  for (const [word, n] of gone) out.push(`${counted(n, word)} ${n === 1 ? 'was' : 'were'} taken away.`);
  for (const [id, t] of now) {
    const old = was.get(id);
    if (isRec(t) && isRec(old) && !same(t, old)) out.push(...thingLines(old, t));
  }
  return out;
}

const WIN: Readonly<Record<string, string>> = { 'reach-flag': 'You win by getting to the flag now.', 'collect-all': 'You win by getting all the coins now.', 'survive': 'You win by staying alive now.' };
const TOUCH: Readonly<Record<string, string>> = { 'lose-life': 'Baddies hurt you now.', 'bounce': 'Baddies bounce you now.', 'nothing': 'Baddies can not hurt you now.' };

/**
 * What changed between two game settings, as short sentences a child can read.
 * An empty list means nothing changed. Either side missing gives one line that says so.
 */
export function gameDiff(before: unknown, after: unknown): string[] {
  if (!isRec(before) || !isRec(after)) return [NO_SETTINGS_KEPT];
  const out: string[] = [];
  for (const top of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const from = before[top];
    const to = after[top];
    if (same(from, to)) continue;
    if (top === 'name') out.push(`The game is called ${show(to)} now.`);
    else if (top === 'hero' && isRec(from) && isRec(to)) out.push(...heroLines(from, to));
    else if (top === 'things' && Array.isArray(from) && Array.isArray(to)) out.push(...thingsLines(from, to));
    else if (top === 'world' && isRec(from) && isRec(to)) {
      for (const field of new Set([...Object.keys(from), ...Object.keys(to)])) {
        if (same(from[field], to[field])) continue;
        if (field === 'sky') out.push(wentFrom('The sky', from.sky, to.sky));
        else if (field === 'ground') out.push(wentFrom('The ground', from.ground, to.ground));
        else if (field === 'gravity') out.push(typeof from.gravity === 'number' && typeof to.gravity === 'number' && to.gravity < from.gravity ? 'Things fall slower now.' : 'Things fall faster now.');
        else out.push(`The world has a new ${field}.`);
      }
    } else if (top === 'rules' && isRec(from) && isRec(to)) {
      for (const field of new Set([...Object.keys(from), ...Object.keys(to)])) {
        if (same(from[field], to[field])) continue;
        if (field === 'win') out.push(WIN[String(to.win)] ?? 'The way to win changed.');
        else if (field === 'touchEnemy') out.push(TOUCH[String(to.touchEnemy)] ?? 'What baddies do changed.');
        else if (field === 'seconds') { if (to.seconds !== undefined) out.push(`The game lasts ${show(to.seconds)} seconds now.`); }
        else out.push(`The rules have a new ${field}.`);
      }
    } else if (top === 'text') out.push('The words on the screen changed.');
    else if (top === 'sounds') out.push('The sounds changed.');
    else if (top === 'version' || top === 'packages') continue;
    else out.push(`The ${top} changed.`);
  }
  const unique = [...new Set(out)];
  if (unique.length <= DIFF_MAX_LINES) return unique;
  return [...unique.slice(0, DIFF_MAX_LINES - 1), `And ${unique.length - (DIFF_MAX_LINES - 1)} more changes.`];
}

export interface FileChange { path: string; change: 'added' | 'changed' | 'removed' }
export const FILES_MAX = 40;

/** The files that differ between two listings, by path and content hash. */
export function filesChanged(before: readonly { path: string; sha256: string }[] | null, after: readonly { path: string; sha256: string }[] | null): FileChange[] | null {
  if (!before || !after) return null;
  const was = new Map(before.map((f) => [f.path, f.sha256]));
  const now = new Map(after.map((f) => [f.path, f.sha256]));
  const out: FileChange[] = [];
  for (const [path, sha] of now) {
    if (!was.has(path)) out.push({ path, change: 'added' });
    else if (was.get(path) !== sha) out.push({ path, change: 'changed' });
  }
  for (const path of was.keys()) if (!now.has(path)) out.push({ path, change: 'removed' });
  return out.sort((a, b) => a.path.localeCompare(b.path)).slice(0, FILES_MAX);
}

export interface Check { name: string; seen: string; ok: boolean | null }
export interface VerdictView { works: boolean; headline: string; reason: string; checks: Check[]; extra: { name: string; seen: string }[] }

const REASONS: Readonly<Record<string, string>> = {
  'ok': 'Everything it looked at was fine.',
  'no-game': 'There was no game to run.',
  'bad-settings': 'The game settings could not be read.',
  'rules-error': 'The game rules had an error.',
  'threw': 'The game stopped with an error.',
  'hero-stuck': 'The hero could not move.',
  'nothing-changed': 'Nothing on the screen changed.',
  'not-built': 'The game was not built.',
};

const KNOWN = new Set(['works', 'reason', 'detail', 'movedPx', 'hashChanges', 'ms', 'checkedBuild']);

function seenText(v: unknown): string {
  if (typeof v === 'string') return cleanHoodText(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v === null || v === undefined) return 'nothing';
  return cleanHoodText(JSON.stringify(v));
}

function label(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/gu, '$1 $2').replace(/[_-]+/gu, ' ').toLowerCase().trim();
  return words === '' ? 'detail' : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/**
 * "How I checked it": the verdict as a list of checks and what was seen. A failed play-test is
 * said to have failed; nothing here turns it into a pass. Fields the kit adds later are listed too.
 */
export function verdictView(verdict: unknown): VerdictView {
  const v: Rec = isRec(verdict) ? verdict : {};
  const works = v.works === true;
  const reason = typeof v.reason === 'string' ? v.reason : 'threw';
  const checks: Check[] = [];
  checks.push({ name: 'The game ran', seen: REASONS[reason] ?? reason, ok: works ? true : reason === 'hero-stuck' || reason === 'nothing-changed' ? true : false });
  if (typeof v.movedPx === 'number') checks.push({ name: 'The hero moved', seen: `${Math.round(v.movedPx)} pixels`, ok: v.movedPx > 0 });
  if (typeof v.hashChanges === 'number') checks.push({ name: 'The game changed while it ran', seen: `${v.hashChanges} changes`, ok: v.hashChanges > 0 });
  if (typeof v.checkedBuild === 'boolean') checks.push({ name: 'The built game was checked', seen: v.checkedBuild ? 'yes' : 'no', ok: v.checkedBuild ? true : null });
  if (typeof v.ms === 'number') checks.push({ name: 'Time the check took', seen: `${Math.round(v.ms)} ms`, ok: null });
  if (typeof v.detail === 'string' && v.detail !== '') checks.push({ name: 'What it said', seen: cleanHoodText(v.detail), ok: null });
  const extra: { name: string; seen: string }[] = [];
  for (const [name, value] of Object.entries(v)) {
    if (KNOWN.has(name)) continue;
    // A list of named checks from the kit is shown as checks.
    if (Array.isArray(value) && value.length > 0 && value.every((c) => isRec(c) && typeof c.name === 'string')) {
      for (const c of (value as Rec[]).slice(0, 20)) {
        const seen = c.seen ?? c.detail ?? c.value ?? (typeof c.ok === 'boolean' ? (c.ok ? 'yes' : 'no') : '');
        checks.push({ name: cleanHoodText(String(c.name)), seen: seenText(seen), ok: typeof c.ok === 'boolean' ? c.ok : null });
      }
    } else if (extra.length < 20) extra.push({ name: label(name), seen: seenText(value) });
  }
  return { works, headline: works ? 'The play-test passed.' : 'The play-test failed.', reason, checks, extra };
}

/** The line that says how a change was made. */
export const PATH_WORDS: Readonly<Record<string, string>> = {
  rule: 'A rule knew this one. No model was asked.',
  quick: 'One small change to the settings, from one short model answer.',
  builder: 'The builder did it, step by step, on the game computer.',
};

export function costLine(cost: { usd: number | null; turns: number; seconds: number } | null): string {
  if (!cost) return 'No cost was kept for this dot.';
  if (cost.turns === 0) return 'No model was asked, so it cost nothing.';
  const turns = `${cost.turns} model ${cost.turns === 1 ? 'turn' : 'turns'}, ${cost.seconds} seconds`;
  return cost.usd === null ? `${turns}. The price was not measured.` : `${turns}. About ${cost.usd.toFixed(3)} US dollars (estimate).`;
}
