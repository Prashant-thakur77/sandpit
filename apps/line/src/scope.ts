// Scopes: `me` is the child's own line; a visitor id is a guest's line on a guest fork.
// A guest's line is the fork's sample dots followed by the visit's own dots.
import { createHash } from 'node:crypto';
import { isFallen, keepPlan, viewDots } from '@sandpit/core';
import type { DotView, Game, PairRow, PlaytestVerdict } from '@sandpit/core';
import { validateGame } from '@sandpit/kit/schema';
import type { DotFull, GameRow, VisitorRow } from './db.js';
import { PitError } from './pit.js';
import type { PitState } from './pit.js';
import type { World } from './world.js';

export interface Scope {
  scope: string;
  visitor: VisitorRow | null;
  /** The game new dots go to and whose `current_dot` is the marker. */
  game: GameRow;
  /** Every game whose dots are on this line, oldest to newest. */
  gameIds: number[];
  /** The working machine. */
  sprite: string;
  /** Memory namespace and the leading part of a memory document id. */
  namespace: string;
  /** False for lines made by setup (the sample line): nothing is counted against a visitor. */
  counted: boolean;
}

export interface VisitKeys { gameId: number; sampleGameId: number }

export function resolveScope(world: World, scope: string): Scope | null {
  if (scope === 'me') {
    const game = world.db.gameByAlias(world.alias);
    if (!game) return null;
    return { scope, visitor: null, game, gameIds: [game.id], sprite: game.sprite, namespace: world.alias, counted: true };
  }
  if (!/^[0-9a-f]{32}$/u.test(scope)) return null;
  const visitor = world.db.visitor(scope);
  if (!visitor || visitor.endedAt !== null || visitor.fork === '') return null;
  const keys = world.db.kvJson<VisitKeys>(`visit:${scope}`);
  const game = keys ? world.db.game(keys.gameId) : null;
  if (!keys || !game) return null;
  return { scope, visitor, game, gameIds: [keys.sampleGameId, keys.gameId], sprite: game.sprite, namespace: visitor.fork, counted: true };
}

/** The scope setup uses to make a fork's sample line. */
export function setupScope(game: GameRow): Scope {
  return { scope: `setup:${game.sprite}`, visitor: null, game, gameIds: [game.id], sprite: game.sprite, namespace: game.alias, counted: false };
}

export function lineDots(world: World, s: Scope): DotFull[] {
  // A night try lives on its own copy. It is not a place on the line until the child keeps it.
  return world.db.dotsOf(s.gameIds).filter((d) => d.kind !== 'night').sort((a, b) => a.seq - b.seq || a.id - b.id);
}

/** The pair as `/api/line` shows it. A pair with no fork runs in turns on the one machine. */
export function pairView(world: World, s: Scope): LineView['pair'] {
  const pair = world.db.openPair(s.game.id);
  if (!pair) return null;
  const a = pair.dotA !== null ? world.db.dot(pair.dotA) : null;
  return { id: pair.id, a: pair.dotA, b: pair.dotB, mode: world.db.kvGet(`pairmode:${pair.id}`) === 'turns' ? 'turns' : 'two', status: pair.status, sentence: pair.sentence, parent: a?.parentDot ?? null };
}

export function currentDot(world: World, s: Scope): DotFull | null {
  const game = world.db.game(s.game.id);
  return game?.currentDot != null ? world.db.dot(game.currentDot) : null;
}

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export const NO_ANSWER: PlaytestVerdict = { works: false, reason: 'threw', detail: 'the pit did not answer', movedPx: 0, hashChanges: 0, ms: 0, checkedBuild: false };

const verdicts = new WeakMap<World, Map<string, PlaytestVerdict>>();
const games = new WeakMap<World, Map<string, Game>>();

function cache<T>(store: WeakMap<World, Map<string, T>>, world: World): Map<string, T> {
  let map = store.get(world);
  if (!map) store.set(world, (map = new Map()));
  return map;
}

/** Runs the play-test on a machine. A pit that does not answer is a verdict, not an exception. */
export async function playtest(world: World, sprite: string, keys?: unknown[]): Promise<PlaytestVerdict> {
  let verdict: PlaytestVerdict;
  const t0 = Date.now();
  try {
    verdict = await world.pit.playtest(sprite, keys);
  } catch (err) {
    if (!(err instanceof PitError)) throw err;
    verdict = NO_ANSWER;
  }
  cache(verdicts, world).set(sprite, verdict);
  // The verdict goes to the feed as the play-test gave it: a failed one is written as failed.
  world.events.emit({
    kind: 'playtest', sprite, ms: Date.now() - t0, ok: verdict.works === true, phase: 'play-test',
    text: verdict.works === true ? 'The play-test passed.' : `The play-test failed: ${verdict.reason}.`,
    data: { reason: verdict.reason, movedPx: verdict.movedPx, hashChanges: verdict.hashChanges, checkedBuild: verdict.checkedBuild },
  });
  return verdict;
}

/** Keeps the settings and the file list of a dot on the Line, for "Look inside" and for comparing two dots. */
export function rememberDot(world: World, dotId: number, state: PitState | null): void {
  if (!state) return;
  world.db.kvSet(`game:${dotId}`, JSON.stringify(state.game));
  world.db.kvSet(`files:${dotId}`, JSON.stringify(state.files.slice(0, 400)));
}

export async function lastVerdict(world: World, sprite: string, fresh = false): Promise<PlaytestVerdict> {
  const known = cache(verdicts, world).get(sprite);
  return known && !fresh ? known : playtest(world, sprite);
}

/** The pit's state, or null when the pit does not answer. */
export async function pitState(world: World, sprite: string): Promise<PitState | null> {
  try {
    return await world.pit.state(sprite);
  } catch (err) {
    if (!(err instanceof PitError)) throw err;
    return null;
  }
}

/** The game settings as they are on the machine now, when they are valid; else the last valid ones seen. */
export async function readGame(world: World, sprite: string): Promise<{ state: PitState | null; game: Game | null; valid: boolean }> {
  const state = await pitState(world, sprite);
  const checked = state ? validateGame(state.game) : null;
  if (state && checked?.ok) {
    const game = state.game as Game;
    cache(games, world).set(sprite, game);
    world.db.kvSet(`lastgame:${sprite}`, JSON.stringify(game));
    return { state, game, valid: true };
  }
  const known = cache(games, world).get(sprite) ?? world.db.kvJson<Game>(`lastgame:${sprite}`);
  return { state, game: known ?? null, valid: false };
}

export function gameSha(state: PitState | null): string | null {
  return state?.files.find((f) => f.path === 'game.json')?.sha256 ?? null;
}

export interface LineView {
  game: { id: number; name: string; sprite: string; alias: string } | null;
  dots: (DotView & { gameSha: string | null; checkpointId: string })[];
  current: number | null;
  ahead: number[];
  counts: { dots: number; moves: number; checkpoints: number; calls: { provider: string; calls: number; standIn: number }[] } & StripCounts;
  notebookHash: string;
  where: string;
  standIns: string[];
  fallen: boolean;
  pair: { id: number; a: number | null; b: number | null; mode: 'two' | 'turns'; status: PairRow['status']; sentence: string; parent: number | null } | null;
  busy: string | null;
  verdict: PlaytestVerdict | null;
  /** Ideas tried at night that wait for keep or bin. Their dots are in `dots` with kind `night`. */
  offers: { parkedId: number; sentence: string; nightDot: number; gameMovedOn: boolean }[];
  left?: unknown;
}

/** The eight counts of the strip at the foot of every page. A guest scope has no hearing, asking or refusing of its own. */
export interface StripCounts { heard: number | null; built: number; saved: number; wentBack: number; remembered: number; filed: number; asked: number | null; saidNo: number | null }

export function stripCounts(world: World, s: Scope): StripCounts {
  const raw = world.db.raw;
  const marks = s.gameIds.map(() => '?').join(',');
  const count = (sql: string, ...args: number[]): number => Number(raw.prepare(sql).get(...args)?.n ?? 0);
  const guest = s.visitor !== null;
  return {
    heard: guest ? null : count("SELECT COUNT(*) AS n FROM calls WHERE provider = 'deepgram' AND op = 'listen' AND status BETWEEN 200 AND 299"),
    built: count(`SELECT COUNT(*) AS n FROM dots WHERE game_id IN (${marks}) AND kind IN ('change','both-a','both-b','night','drawing','carry')`, ...s.gameIds),
    saved: count(`SELECT COUNT(*) AS n FROM dots WHERE game_id IN (${marks}) AND scope = 'machine'`, ...s.gameIds),
    wentBack: count(`SELECT COUNT(*) AS n FROM moves WHERE game_id IN (${marks}) AND how IN ('pull','memory','order','button')`, ...s.gameIds),
    remembered: count(`SELECT COUNT(*) AS n FROM dots WHERE game_id IN (${marks}) AND indexed = 1`, ...s.gameIds),
    filed: count(`SELECT COUNT(*) AS n FROM dots WHERE game_id IN (${marks}) AND folder_file_id IS NOT NULL`, ...s.gameIds),
    asked: guest ? null : count("SELECT COUNT(*) AS n FROM approvals WHERE kind IN ('publish','site')"),
    saidNo: guest ? null : count("SELECT COUNT(*) AS n FROM acts WHERE kind = 'said-no'"),
  };
}

/** The morning offers: ideas tried at night whose copy works. Which of them needs saying again is decided in core. */
export function nightOffers(world: World, s: Scope): LineView['offers'] {
  if (s.visitor || s.scope !== 'me') return [];
  const here = currentDot(world, s);
  const out: LineView['offers'] = [];
  for (const p of world.db.parkedRows()) {
    if (p.gameId !== s.game.id || p.status !== 'tried' || p.nightDot === null) continue;
    const dot = world.db.dot(p.nightDot);
    if (dot?.works) out.push({ parkedId: p.id, sentence: p.sentence, nightDot: dot.id, gameMovedOn: keepPlan(dot, here) === 'say-again' });
  }
  return out;
}

export async function lineView(world: World, s: Scope, fresh = false): Promise<LineView> {
  const pair = pairView(world, s);
  // The second way of a pair is drawn while the pair is open and never after.
  const dots = lineDots(world, s).filter((d) => d.kind !== 'both-b' || (pair !== null && pair.b === d.id));
  const current = currentDot(world, s);
  const ahead = current ? dots.filter((d) => d.seq > current.seq && d.id !== pair?.a && d.id !== pair?.b).map((d) => d.id) : [];
  let checkpoints = 0;
  try { checkpoints = (await world.driver.listCheckpoints(s.sprite)).length; } catch { checkpoints = 0; }
  const verdict = world.busy(s.scope) ? null : await lastVerdict(world, s.sprite, fresh);
  const waiting = nightOffers(world, s);
  const nightDots = waiting.map((o) => world.db.dot(o.nightDot)).filter((d): d is DotFull => d !== null);
  const views = viewDots([...dots, ...nightDots], current?.id ?? null, ahead);
  const byId = new Map([...dots, ...nightDots].map((d) => [d.id, d]));
  return {
    game: { id: s.game.id, name: s.game.name, sprite: s.sprite, alias: s.game.alias },
    dots: views.map((v) => ({ ...v, gameSha: world.db.kvGet(`sha:${v.id}`), checkpointId: byId.get(v.id)?.checkpointId ?? '' })),
    current: current?.id ?? null,
    ahead,
    counts: { dots: dots.length, moves: world.db.movesOf(s.gameIds).length, checkpoints, calls: world.db.callCounts(), ...stripCounts(world, s) },
    notebookHash: world.db.notebookHash(),
    where: world.where,
    standIns: [...world.connectors.standIns],
    fallen: isFallen(current, verdict),
    pair,
    busy: world.busy(s.scope),
    verdict,
    offers: waiting,
  };
}
