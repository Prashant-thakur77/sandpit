// "Under the hood": the event feed and the page that shows what the Line is doing.
// Everything decided here is plain code: what an event may hold, who may see it, how many are kept,
// what counts as slow, how the last change is drawn as bars, how full the minute of platform
// operations is, how connector calls are summed, and which save has no dot or dot has no save.
import { FILTER_HEARD_TEXT, filterOk } from './filter.js';

/** Every kind of step the feed knows. An event of any other kind is not written. */
export const HOOD_KINDS = [
  'sentence', 'filter', 'sort', 'budget', 'save-before', 'path', 'builder-turn', 'playtest', 'save-after', 'dot',
  'go-back', 'wreck', 'restore', 'fork', 'save', 'memory', 'folder', 'limiter-wait', 'call', 'sleep', 'wake', 'machine', 'game',
] as const;
export type HoodKind = (typeof HOOD_KINDS)[number];

/** Whose work a step was: the child's line, a guest visit, or the Line's own housekeeping. Never an id. */
export type HoodScope = 'me' | 'guest' | 'line';

export type HoodValue = string | number | boolean | null;

export interface HoodEvent {
  id: number;
  /** ISO time the step ended. */
  at: string;
  kind: HoodKind;
  scope: HoodScope;
  /** The machine the step was about, or '' when it was about none. */
  sprite: string;
  dotId: number | null;
  /** Steps of one sentence share a run number. */
  run: number | null;
  /** The part of a change the step belongs to, or ''. */
  phase: string;
  ms: number | null;
  ok: boolean;
  text: string;
  data: Record<string, HoodValue>;
}

export interface HoodInput {
  kind: string;
  scope?: string;
  sprite?: string;
  dotId?: number | null;
  run?: number | null;
  phase?: string;
  ms?: number | null;
  ok?: boolean;
  text?: string;
  data?: Record<string, unknown>;
}

/** Events kept in the database. The oldest are dropped past this. */
export const HOOD_CAP = 2000;
/** The most events one answer of the feed carries. */
export const HOOD_PAGE = 500;
export const HOOD_TEXT_MAX = 160;

const VISITOR_ID = /[0-9a-f]{32}/giu;
const SECRET_LIKE = /\b(?:sk|pk|rk|dg|pcsk)[-_][A-Za-z0-9_-]{8,}|\bBearer\s+\S+|[A-Za-z0-9_-]{40,}/gu;
const DROPPED_KEY = /^(?:audio|token|api_?key|key|secret|pass(?:phrase|word)?|cookie|visitor(?:_?id)?|authorization|headers?)$/iu;

/**
 * The short text of an event as it may be stored: one line, cut short, with no visitor id and nothing
 * that looks like a key. A text the personal-detail filter refuses is replaced whole.
 */
export function cleanHoodText(text: string): string {
  const one = String(text ?? '').replace(/\s+/gu, ' ').trim();
  if (one === '') return '';
  // Ids and keys are taken out before the filter reads the line, so a long id is not read as a phone number.
  const safe = one.replace(VISITOR_ID, 'visitor').replace(SECRET_LIKE, '[hidden]');
  if (!filterOk(safe)) return FILTER_HEARD_TEXT;
  return safe.length > HOOD_TEXT_MAX ? `${safe.slice(0, HOOD_TEXT_MAX - 3)}...` : safe;
}

/** The small facts of an event: plain values under plain names. Sound, keys, cookies and visitor ids are left out. */
export function cleanHoodData(data: Record<string, unknown> | undefined): Record<string, HoodValue> {
  const out: Record<string, HoodValue> = {};
  if (!data) return out;
  for (const [name, value] of Object.entries(data)) {
    if (DROPPED_KEY.test(name) || Object.keys(out).length >= 12) continue;
    if (typeof value === 'string') out[name] = cleanHoodText(value);
    else if (typeof value === 'number' && Number.isFinite(value)) out[name] = Math.round(value * 1000) / 1000;
    else if (typeof value === 'boolean' || value === null) out[name] = value;
  }
  return out;
}

export function isHoodKind(kind: string): kind is HoodKind {
  return (HOOD_KINDS as readonly string[]).includes(kind);
}

/** The scope label of an event. A visit's id becomes the word `guest`; the id itself is never kept. */
export function hoodScope(scope: string | undefined): HoodScope {
  if (scope === 'me') return 'me';
  if (scope === 'guest' || /^[0-9a-f]{32}$/u.test(scope ?? '')) return 'guest';
  return 'line';
}

/** One event, ready to store. Null when the kind is not one the feed knows. */
export function makeHoodEvent(input: HoodInput, at: string): Omit<HoodEvent, 'id'> | null {
  if (!isHoodKind(input.kind)) return null;
  const ms = typeof input.ms === 'number' && Number.isFinite(input.ms) ? Math.max(0, Math.round(input.ms)) : null;
  return {
    at, kind: input.kind, scope: hoodScope(input.scope),
    sprite: /^[a-z0-9][a-z0-9-]{0,62}$/u.test(input.sprite ?? '') ? (input.sprite as string) : '',
    dotId: typeof input.dotId === 'number' && Number.isInteger(input.dotId) && input.dotId > 0 ? input.dotId : null,
    run: typeof input.run === 'number' && Number.isInteger(input.run) && input.run > 0 ? input.run : null,
    phase: /^[a-z-]{1,24}$/u.test(input.phase ?? '') ? (input.phase as string) : '',
    ms, ok: input.ok !== false, text: cleanHoodText(input.text ?? ''), data: cleanHoodData(input.data),
  };
}

/** Who is looking at the feed: the child's own page, or a guest on one guest machine since their visit began. */
export type HoodViewer = { kind: 'me' } | { kind: 'guest'; fork: string; since: string };

/**
 * Whether a viewer may see an event. A guest sees the steps of their own visit on their own guest
 * machine and nothing else: not the child's machine, not the Notebook, not another visit.
 */
export function mayShowEvent(ev: Pick<HoodEvent, 'scope' | 'sprite' | 'at'>, viewer: HoodViewer): boolean {
  if (viewer.kind === 'me') return true;
  return ev.scope === 'guest' && viewer.fork !== '' && ev.sprite === viewer.fork && ev.at >= viewer.since;
}

/** A step that takes longer than this many milliseconds is marked slow. */
export const SLOW_MS: Readonly<Record<string, number>> = {
  'filter': 50, 'sort': 1500, 'budget': 50, 'save-before': 3000, 'save-after': 3000, 'save': 3000, 'path': 2000, 'builder-turn': 20000,
  'playtest': 5000, 'restore': 5000, 'fork': 10000, 'go-back': 8000, 'memory': 1500, 'folder': 4000, 'call': 4000, 'limiter-wait': 2000,
  'wreck': 10000, 'wake': 5000, 'sleep': 5000, 'machine': 15000,
};
export const SLOW_DEFAULT_MS = 5000;

export function isSlow(kind: string, ms: number | null): boolean {
  return ms !== null && ms > (SLOW_MS[kind] ?? SLOW_DEFAULT_MS);
}

/** The name of each kind on the page. */
export const HOOD_LABELS: Readonly<Record<HoodKind, string>> = {
  'sentence': 'Sentence in', 'filter': 'Personal-detail filter', 'sort': 'Sort the sentence', 'budget': 'Budget check', 'save-before': 'Save before',
  'path': 'Make the change', 'builder-turn': 'Builder turn', 'playtest': 'Play-test', 'save-after': 'Save after', 'dot': 'New dot',
  'go-back': 'Go back', 'wreck': 'Wreck', 'restore': 'Restore', 'fork': 'Copy the machine', 'save': 'Save', 'memory': 'Memory search',
  'folder': 'Family folder', 'limiter-wait': 'Waited for a free slot', 'call': 'Connector call', 'sleep': 'Machine stopped', 'wake': 'Machine started',
  'machine': 'Machine', 'game': 'Game',
};

/** The groups the page filters by. Each kind is in one group. */
export const HOOD_GROUPS: Readonly<Record<string, readonly HoodKind[]>> = {
  change: ['sentence', 'filter', 'sort', 'budget', 'path', 'builder-turn', 'playtest', 'dot', 'game'],
  saves: ['save-before', 'save-after', 'save', 'restore', 'fork', 'go-back', 'wreck', 'limiter-wait'],
  machines: ['sleep', 'wake', 'machine'],
  partners: ['call', 'memory', 'folder'],
};

export function hoodGroup(kind: string): string {
  for (const [group, kinds] of Object.entries(HOOD_GROUPS)) if ((kinds as readonly string[]).includes(kind)) return group;
  return 'change';
}

export type ChangePathName = 'rule' | 'quick' | 'builder';

/** Why a change took the path it took, in plain words. */
export function pathWhy(path: ChangePathName, facts: { ruleMatched: boolean; hasModel: boolean; tookOver?: boolean }): string {
  if (path === 'rule') return facts.tookOver ? 'A rule knew this sentence. The play-test failed, so the builder had one more go.' : 'A rule knew this sentence, so no model was asked.';
  if (path === 'quick') return facts.tookOver ? 'No rule knew it, so a model gave one small change. The play-test failed, so the builder had one more go.' : 'No rule knew it, so a model gave one small change to the settings.';
  return facts.ruleMatched ? 'A rule matched but could not be used, so the builder did it.' : 'No rule knew it and one small change was not enough, so the builder did it.';
}

/** The kinds that are drawn as bars of a change, in the order they happen. */
const BAR_KINDS: readonly HoodKind[] = ['filter', 'sort', 'budget', 'save-before', 'path', 'builder-turn', 'playtest', 'save-after', 'go-back', 'memory', 'folder', 'limiter-wait'];

export interface WaterfallBar { kind: HoodKind; label: string; ms: number; startMs: number; ok: boolean; slow: boolean; text: string }
export interface Waterfall {
  run: number;
  sentence: string;
  at: string;
  path: string | null;
  why: string;
  /** What the play-test said, when one ran. Null when there was no play-test. */
  works: boolean | null;
  dotId: number | null;
  totalMs: number;
  bars: WaterfallBar[];
}

/**
 * The last sentence as bars: one bar for each timed step of its run, placed by when it started.
 * `run` picks a run; without it the newest run that has a sentence is used. Null when there is none.
 */
export function waterfall(events: readonly HoodEvent[], run?: number): Waterfall | null {
  const picked = run ?? [...events].reverse().find((e) => e.kind === 'sentence' && e.run !== null)?.run ?? null;
  if (picked === null) return null;
  const mine = events.filter((e) => e.run === picked);
  const first = mine.find((e) => e.kind === 'sentence');
  if (!first) return null;
  const t0 = Date.parse(first.at);
  const path = mine.find((e) => e.kind === 'path');
  const verdict = [...mine].reverse().find((e) => e.kind === 'playtest');
  const dot = [...mine].reverse().find((e) => e.kind === 'dot');
  const bars: WaterfallBar[] = [];
  for (const e of mine) {
    if (e.ms === null || !BAR_KINDS.includes(e.kind)) continue;
    const startMs = Math.max(0, Date.parse(e.at) - e.ms - t0);
    bars.push({ kind: e.kind, label: HOOD_LABELS[e.kind], ms: e.ms, startMs, ok: e.ok, slow: isSlow(e.kind, e.ms), text: e.text });
  }
  const totalMs = bars.reduce((most, b) => Math.max(most, b.startMs + b.ms), 0);
  return {
    run: picked, sentence: first.text, at: first.at,
    path: typeof path?.data.path === 'string' ? path.data.path : null,
    why: typeof path?.data.why === 'string' ? path.data.why : '',
    works: verdict ? verdict.ok : null,
    dotId: dot?.dotId ?? null, totalMs, bars,
  };
}

/** The platform's own limit on saves, restores and copies in a minute. The Line stops short of it. */
export const PLATFORM_OPS_A_MINUTE = 30;

export interface OpsGauge { used: number; limit: number; platformLimit: number; queued: number; waited: number; waitedMs: number; level: 'ok' | 'near' | 'full'; text: string }

/** How full the last minute is. `near` from four fifths of the Line's own limit. */
export function opsGauge(stats: { inWindow: number; max: number; queued: number; waited: number; waitedMs: number }): OpsGauge {
  const used = Math.max(0, stats.inWindow);
  const level = used >= stats.max ? 'full' : used >= Math.ceil(stats.max * 0.8) ? 'near' : 'ok';
  const text = level === 'full' ? 'The minute is full. The next save waits its turn.' : level === 'near' ? 'The minute is nearly full.' : 'There is room.';
  return { used, limit: stats.max, platformLimit: PLATFORM_OPS_A_MINUTE, queued: stats.queued, waited: stats.waited, waitedMs: Math.round(stats.waitedMs), level, text };
}

export interface CallStat { provider: string; calls: number; failures: number; medianMs: number; standIn: 'all' | 'some' | 'none' }

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

/** A call failed when its status is not in the 200s or 300s. A status of 0 means no answer came. */
export function callFailed(status: number): boolean {
  return !(status >= 200 && status < 400);
}

/** Connector calls by provider: how many, how many failed, the middle time, and whether a stand-in answered. */
export function callStats(calls: readonly { provider: string; status: number; ms: number; standIn: boolean }[]): CallStat[] {
  const by = new Map<string, { status: number; ms: number; standIn: boolean }[]>();
  for (const c of calls) by.set(c.provider, [...(by.get(c.provider) ?? []), c]);
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([provider, list]) => {
    const standIns = list.filter((c) => c.standIn).length;
    return {
      provider, calls: list.length, failures: list.filter((c) => callFailed(c.status)).length, medianMs: median(list.map((c) => c.ms)),
      standIn: standIns === 0 ? 'none' : standIns === list.length ? 'all' : 'some',
    };
  });
}

export type SaveFlag = 'save-without-dot' | 'dot-without-save';
export interface SaveRow { saveId: string | null; dotId: number | null; seq: number | null; sentence: string; note: string; flag: SaveFlag | null }

/** Saves that are not a dot's own save and are still expected on a machine. */
export const SYSTEM_SAVES: Readonly<Record<string, string>> = { golden: 'The starting save.', ready: 'The sample line, ready for a guest.' };

/**
 * The saves on one machine set beside the dots they belong to. A save no dot explains is flagged,
 * and so is a dot that says its save is on this machine when the machine does not list it.
 */
export function saveAudit(
  sprite: string,
  saves: readonly { id: string }[],
  dots: readonly { id: number; seq: number; sentence: string; checkpointId: string; holderSprite: string; scope: string }[],
  /** True for a copy made to hold dots (the machine kept while the line is pulled back): the copy itself is the save. */
  isCopy = false,
): SaveRow[] {
  const rows: SaveRow[] = [];
  const here = dots.filter((d) => d.holderSprite === sprite && d.scope === 'machine');
  const listed = new Set(saves.map((s) => s.id));
  for (const save of saves) {
    const dot = here.find((d) => d.checkpointId === save.id);
    if (dot) {
      rows.push({ saveId: save.id, dotId: dot.id, seq: dot.seq, sentence: dot.sentence, note: '', flag: null });
      continue;
    }
    const pre = /^pre(\d+)$/u.exec(save.id);
    const preDot = pre ? dots.find((d) => d.id === Number(pre[1])) : undefined;
    if (preDot) rows.push({ saveId: save.id, dotId: preDot.id, seq: preDot.seq, sentence: preDot.sentence, note: 'The save taken before this change. It is kept because the change was broken or two ways are open.', flag: null });
    else if (Object.hasOwn(SYSTEM_SAVES, save.id)) rows.push({ saveId: save.id, dotId: null, seq: null, sentence: '', note: SYSTEM_SAVES[save.id] ?? '', flag: null });
    else {
      // A dot that moved to another machine keeps its number; its old save here is still a save of that dot.
      const moved = dots.find((d) => d.checkpointId === save.id);
      if (moved) rows.push({ saveId: save.id, dotId: moved.id, seq: moved.seq, sentence: moved.sentence, note: moved.scope === 'files' ? 'This dot is kept as files now.' : `This dot is held on ${moved.holderSprite} now.`, flag: null });
      else rows.push({ saveId: save.id, dotId: null, seq: null, sentence: '', note: 'No dot belongs to this save.', flag: 'save-without-dot' });
    }
  }
  for (const dot of here) {
    if (listed.has(dot.checkpointId)) continue;
    if (isCopy) rows.push({ saveId: null, dotId: dot.id, seq: dot.seq, sentence: dot.sentence, note: 'This machine is a copy made to hold this dot. The copy itself is the save.', flag: null });
    else rows.push({ saveId: null, dotId: dot.id, seq: dot.seq, sentence: dot.sentence, note: `The dot says its save is ${dot.checkpointId}, and the machine does not list it.`, flag: 'dot-without-save' });
  }
  return rows;
}

export interface HealthInput { version: string; driver: string; connectors: string; where: string; startedAtMs: number; nowMs: number; dots: number; events: number }
export interface Health { ok: boolean; version: string; driver: string; connectors: string; where: string; uptimeSeconds: number; dots: number; events: number }

/** What `GET /api/health` says. Each field is named here, so nothing else can ride along. */
export function healthOf(input: HealthInput): Health {
  return {
    ok: true, version: /^[0-9A-Za-z.+-]{1,40}$/u.test(input.version) ? input.version : '0.0.0',
    driver: input.driver === 'sprites' ? 'sprites' : 'local',
    connectors: ['gateway', 'direct', 'local', 'replay'].includes(input.connectors) ? input.connectors : 'local',
    where: input.where === 'sprites' ? 'sprites' : 'laptop stand-in',
    uptimeSeconds: Math.max(0, Math.round((input.nowMs - input.startedAtMs) / 1000)),
    dots: Math.max(0, Math.floor(input.dots)), events: Math.max(0, Math.floor(input.events)),
  };
}

/** Where a machine runs, as the page says it. A stand-in is never called a Sprite. */
export function whereLabel(where: string): string {
  return where === 'sprites' ? 'Sprite' : 'Laptop stand-in (a folder on this laptop)';
}

/** Whether a machine is awake, from what the driver says. Unknown stays unknown. */
export function awakeLabel(status: string | null | undefined): 'awake' | 'asleep' | 'not known' {
  if (status === 'running') return 'awake';
  if (status === 'stopped' || status === 'suspended') return 'asleep';
  return 'not known';
}
