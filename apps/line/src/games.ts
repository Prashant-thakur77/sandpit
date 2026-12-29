// "Start a new game" and "My games": the kinds the kit offers, a new game on a machine of its own,
// and switching between the child's games. Each game keeps its own line of dots.
// Whether a new game may start is decided in packages/core (kinds.ts). Guests never reach these routes.
import type { Context, Hono } from 'hono';
import { GAME_WORDS, MAX_GAMES, gameMachine, isKind, kindChoices, mayStartGame } from '@sandpit/core';
import type { KindChoice } from '@sandpit/core';
import { validateGame } from '@sandpit/kit/schema';
import { session } from './change.js';
import type { GameRow } from './db.js';
import { buildAndCommit, untilPlaying } from './moves.js';
import { pitState, resolveScope } from './scope.js';
import type { World } from './world.js';

export interface GameHelpers { visitorOf(c: Context): string; body(c: Context): Promise<Record<string, unknown>> }

interface Kit { names: string[]; templates: Record<string, unknown>; about: Record<string, unknown>; text(kind: string): string | null }

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

let kitRead: Promise<Kit | null> | null = null;
/**
 * The kit's own list of game kinds, read from the kit package as it is now. The name of the package is put
 * together at run time so the Line's one-file bundle does not carry the kit's build tools; a Line that has
 * no kit beside it offers no new games.
 */
export function readKit(): Promise<Kit | null> {
  kitRead ??= (async (): Promise<Kit | null> => {
    try {
      const kit = (await import(['@sandpit', 'kit'].join('/'))) as Rec;
      const names = Array.isArray(kit.TEMPLATE_NAMES) ? kit.TEMPLATE_NAMES.filter((n): n is string => typeof n === 'string') : [];
      const templates = isRec(kit.TEMPLATES) ? kit.TEMPLATES : {};
      // A richer list, when the kit has one: one-line descriptions by kind.
      const about: Rec = {};
      for (const key of ['TEMPLATE_INFO', 'TEMPLATE_ABOUT', 'TEMPLATE_LINES', 'KIND_INFO', 'GAME_KINDS']) {
        const found = kit[key];
        if (isRec(found)) Object.assign(about, found);
        else if (Array.isArray(found)) for (const row of found) if (isRec(row) && typeof (row.kind ?? row.name ?? row.id) === 'string') about[String(row.kind ?? row.name ?? row.id)] = row;
      }
      const templateText = kit.templateText;
      const text = (kind: string): string | null => {
        try {
          if (typeof templateText === 'function') return String((templateText as (k: string) => unknown)(kind));
          return templates[kind] !== undefined ? `${JSON.stringify(templates[kind], null, 2)}\n` : null;
        } catch {
          return null;
        }
      };
      return names.length > 0 ? { names, templates, about, text } : null;
    } catch {
      return null;
    }
  })();
  return kitRead;
}

export async function kinds(): Promise<KindChoice[]> {
  const kit = await readKit();
  return kit ? kindChoices(kit.names, kit.templates, kit.about) : [];
}

function myGames(world: World): GameRow[] {
  return world.db.games().filter((g) => g.alias === world.alias);
}

export function gamesView(world: World, choices: KindChoice[]): Record<string, unknown> {
  const active = world.db.gameByAlias(world.alias)?.id ?? null;
  const games = myGames(world).map((g) => {
    const dots = world.db.dotsOf([g.id]).filter((d) => d.kind !== 'night');
    return { id: g.id, name: g.name, kind: world.db.kvGet(`kind:${g.id}`) ?? null, dots: dots.length, lastSaid: [...dots].reverse().find((d) => d.kind !== 'start')?.sentence ?? '', createdAt: g.createdAt, active: g.id === active };
  });
  // A new game is a copy of the starting save with another kind's settings. A Line that can not copy a machine offers none.
  return { games, kinds: choices, max: MAX_GAMES, canStart: choices.length > 0 && games.length < MAX_GAMES };
}

/** The game's line and words start clean when the child changes games: nothing said about one game is carried to another. */
function forget(world: World): void {
  const sess = session(world, 'me');
  delete sess.lastSentence;
  delete sess.lastTarget;
  delete sess.lastFiredOrder;
  world.db.kvDel('pending:me');
}

/** Makes a new game of a kind on a machine of its own and makes it the child's game. Throws when it could not be made. */
export async function startGame(world: World, kind: string, settings: string): Promise<GameRow> {
  const { db, driver } = world;
  const source = [world.pitName(), ...myGames(world).map((g) => g.sprite)];
  let from: string | null = null;
  for (const name of source) {
    const listed = await driver.listCheckpoints(name).catch(() => []);
    if (listed.some((cp) => cp.id === 'golden')) { from = name; break; }
  }
  if (from === null) throw new Error('no starting save to copy');
  let n = myGames(world).length + 1;
  let name = gameMachine(world.pitName(), n);
  while (await driver.get(name)) { n += 1; name = gameMachine(world.pitName(), n); }
  try {
    await driver.fork(from, 'golden', name);
    await driver.start(name);
    if (!(await untilPlaying(world, name))) throw new Error('the new machine did not start');
    const put = await world.pit.putFile(name, 'game.json', new TextEncoder().encode(settings));
    if (!put.ok) throw new Error('the settings could not be written');
    const built = await buildAndCommit(world, name, 0, `start: ${kind} game`);
    if (!built.ok) throw new Error('the new game did not build');
    const state = await pitState(world, name);
    if (!state || !validateGame(state.game).ok) throw new Error('the new game has bad settings');
    await world.checkpoint(name, 'golden', `the ${kind} game`);
    const gameName = typeof (state.game as { name?: unknown }).name === 'string' ? (state.game as { name: string }).name : `${kind} game`;
    const game = db.insertGame({ alias: world.alias, name: gameName, sprite: name, createdAt: world.now() });
    db.kvSet(`base:${game.id}`, name);
    db.kvSet(`kind:${game.id}`, kind);
    await world.startDot(game, 'golden', `a ${kind} game`);
    db.kvSet(`activegame:${world.alias}`, String(game.id));
    forget(world);
    world.events.emit({ kind: 'game', scope: 'me', sprite: name, text: `Started a new ${kind} game on a machine of its own. The other games keep their lines.`, data: { kind, games: myGames(world).length } });
    return db.game(game.id) as GameRow;
  } catch (err) {
    // A half-made machine is removed. No game points at it yet.
    if (!db.games().some((g) => g.sprite === name)) { try { await driver.destroy(name); } catch { /* nothing was made */ } }
    world.events.emit({ kind: 'game', scope: 'me', sprite: name, ok: false, text: `A new ${kind} game could not be started.`, data: { kind } });
    throw err;
  }
}

export function gameRoutes(app: Hono, world: World, h: GameHelpers): void {
  const guestNo = (c: Context): Response => c.json({ error: 'not-yours', childText: GAME_WORDS.guest }, 403);

  app.get('/api/games', async (c) => {
    if (h.visitorOf(c) !== '') return guestNo(c);
    return c.json(gamesView(world, await kinds()));
  });

  app.post('/api/games/new', async (c) => {
    const b = await h.body(c);
    const guest = h.visitorOf(c) !== '';
    const kit = guest ? null : await readKit();
    const kindKnown = kit !== null && isKind(kit.names, b.kind);
    const settings = kindKnown ? kit.text(b.kind as string) : null;
    const may = mayStartGame({ guest, busy: world.busy('me') !== null, games: myGames(world).length, kindKnown, canMake: kit !== null && (!kindKnown || settings !== null) });
    if (!may.ok) return c.json({ ok: false, error: may.code, childText: may.childText }, may.code === 'guest' ? 403 : may.code === 'busy' ? 409 : may.code === 'no-kind' ? 400 : 409);
    const kind = b.kind as string;
    return world.events.within({ scope: 'me', sprite: world.pitName() }, async () => {
      const release = await world.lock('me', 'new-game');
      if (!release) return c.json({ ok: false, error: 'busy', childText: GAME_WORDS.busy }, 409);
      try {
        const game = await startGame(world, kind, settings as string);
        return c.json({ ok: true, childText: GAME_WORDS.started, game: { id: game.id, name: game.name, kind }, ...gamesView(world, await kinds()) });
      } catch {
        return c.json({ ok: false, error: 'failed', childText: GAME_WORDS.failed }, 502);
      } finally {
        release();
      }
    });
  });

  app.post('/api/games/switch', async (c) => {
    if (h.visitorOf(c) !== '') return guestNo(c);
    const b = await h.body(c);
    const game = myGames(world).find((g) => g.id === b.gameId);
    if (!game) return c.json({ ok: false, error: 'no-game', childText: GAME_WORDS['no-game'] }, 404);
    const release = await world.lock('me', 'switch-game');
    if (!release) return c.json({ ok: false, error: 'busy', childText: GAME_WORDS.busy }, 409);
    try {
      // The machine of the game is woken before the page asks it for anything.
      try { await world.driver.start(game.sprite); } catch { /* the page says so when the game does not answer */ }
      await untilPlaying(world, game.sprite);
      world.db.kvSet(`activegame:${world.alias}`, String(game.id));
      forget(world);
      world.events.emit({ kind: 'game', scope: 'me', sprite: game.sprite, text: `Switched to the game "${game.name}".`, data: { gameId: game.id } });
      const now = resolveScope(world, 'me');
      return c.json({ ok: true, childText: GAME_WORDS.switched, game: { id: now?.game.id ?? game.id, name: game.name }, ...gamesView(world, await kinds()) });
    } finally {
      release();
    }
  });
}
