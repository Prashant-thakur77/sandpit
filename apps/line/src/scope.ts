// Scopes: `me` is the child's own line; a visitor id is a guest's line on a guest fork.
// A guest's line is the fork's sample dots followed by the visit's own dots.
import { createHash } from 'node:crypto';
import { isFallen, viewDots } from '@sandpit/core';
import type { DotView, Game, PlaytestVerdict } from '@sandpit/core';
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
  return world.db.dotsOf(s.gameIds).sort((a, b) => a.seq - b.seq || a.id - b.id);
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
export async function playtest(world: World, sprite: string): Promise<PlaytestVerdict> {
  let verdict: PlaytestVerdict;
  try {
    verdict = await world.pit.playtest(sprite);
  } catch (err) {
    if (!(err instanceof PitError)) throw err;
    verdict = NO_ANSWER;
  }
  cache(verdicts, world).set(sprite, verdict);
  return verdict;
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
  counts: { dots: number; moves: number; checkpoints: number; calls: { provider: string; calls: number; standIn: number }[] };
  notebookHash: string;
  where: string;
  standIns: string[];
  fallen: boolean;
  pair: null;
  busy: string | null;
  verdict: PlaytestVerdict | null;
  left?: unknown;
}

export async function lineView(world: World, s: Scope, fresh = false): Promise<LineView> {
  const dots = lineDots(world, s);
  const current = currentDot(world, s);
  const ahead = current ? dots.filter((d) => d.seq > current.seq).map((d) => d.id) : [];
  let checkpoints = 0;
  try { checkpoints = (await world.driver.listCheckpoints(s.sprite)).length; } catch { checkpoints = 0; }
  const verdict = world.busy(s.scope) ? null : await lastVerdict(world, s.sprite, fresh);
  const views = viewDots(dots, current?.id ?? null, ahead);
  const byId = new Map(dots.map((d) => [d.id, d]));
  return {
    game: { id: s.game.id, name: s.game.name, sprite: s.sprite, alias: s.game.alias },
    dots: views.map((v) => ({ ...v, gameSha: world.db.kvGet(`sha:${v.id}`), checkpointId: byId.get(v.id)?.checkpointId ?? '' })),
    current: current?.id ?? null,
    ahead,
    counts: { dots: dots.length, moves: world.db.movesOf(s.gameIds).length, checkpoints, calls: world.db.callCounts() },
    notebookHash: world.db.notebookHash(),
    where: world.where,
    standIns: [...world.connectors.standIns],
    fallen: isFallen(current, verdict),
    pair: null,
    busy: world.busy(s.scope),
    verdict,
  };
}
