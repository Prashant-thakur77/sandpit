// "Under the hood": the event feed, the machines and their saves, the gauge, the connector table, the last
// change as bars, the spend meter, a dot looked at from the inside, two dots side by side, and health.
// What may be shown, and to whom, is decided in packages/core (hoodevents.ts, gamediff.ts). A guest gets
// the events of their own visit on their own guest machine and nothing of the child's machine or Notebook.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context, Hono } from 'hono';
import {
  HOOD_CAP, HOOD_GROUPS, HOOD_LABELS, HOOD_PAGE, NO_SETTINGS_CHANGE, PATH_WORDS, awakeLabel, budgetFor, budgetLeft, callStats, costLine, filesChanged, gameDiff, healthOf,
  line, mayShowEvent, opsGauge, saveAudit, spendByDay, verdictView, waterfall, whereLabel,
} from '@sandpit/core';
import type { CallStat, HoodEvent, HoodViewer, SaveRow } from '@sandpit/core';
import type { DotFull } from './db.js';
import { GUEST_FORKS, TWIN } from './guest.js';
import { lineDots, resolveScope } from './scope.js';
import type { Scope } from './scope.js';
import type { World } from './world.js';

export interface HoodHelpers { visitorOf(c: Context): string }

interface Who { viewer: HoodViewer; scope: Scope | null }

/** Who is asking: a request with a visitor cookie is that guest and nobody else; without one it is the child's own page. */
function whoOf(world: World, h: HoodHelpers, c: Context): Who | null {
  const visitorId = h.visitorOf(c);
  if (visitorId === '') return { viewer: { kind: 'me' }, scope: resolveScope(world, 'me') };
  const scope = resolveScope(world, visitorId);
  if (!scope?.visitor) return null;
  return { viewer: { kind: 'guest', fork: scope.visitor.fork, since: scope.visitor.startedAt }, scope };
}

function visible(world: World, viewer: HoodViewer, since: number, newest: boolean): HoodEvent[] {
  if (viewer.kind === 'me') return world.events.since(since, HOOD_PAGE, newest);
  const all = world.db.eventsSince(since, HOOD_CAP).filter((e) => mayShowEvent(e, viewer));
  return newest ? all.slice(-HOOD_PAGE) : all.slice(0, HOOD_PAGE);
}

let versionRead: string | null = null;
function versionOf(world: World): string {
  if (versionRead !== null) return versionRead;
  for (const file of [join(world.repoDir, 'package.json'), join(world.repoDir, 'apps', 'line', 'package.json')]) {
    try {
      const v = (JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown }).version;
      if (typeof v === 'string') return (versionRead = v);
    } catch { /* the next place is tried */ }
  }
  return (versionRead = '0.0.0');
}

export function health(world: World): ReturnType<typeof healthOf> {
  return healthOf({
    version: versionOf(world), driver: world.driver.kind, connectors: world.connectors.mode, where: world.where,
    startedAtMs: world.startedAt, nowMs: Date.now(), dots: world.db.dotCount(), events: world.events.count(),
  });
}

interface Machine {
  name: string; role: string; where: string; awake: string; bootId: string | null; working: boolean;
  saves: SaveRow[]; flags: number; dots: number;
}

async function machine(world: World, name: string, role: string, dots: DotFull[], working: boolean, isCopy = false): Promise<Machine | null> {
  const info = await world.driver.get(name).catch(() => null);
  if (!info) return null;
  let saves: { id: string }[] = [];
  try { saves = await world.driver.listCheckpoints(name); } catch { saves = []; }
  // A boot id is asked for when the machine is known to be awake: asking a sleeping one would wake it.
  let bootId: string | null = null;
  if (info.status === 'running') { try { bootId = await world.driver.bootId(name); } catch { bootId = null; } }
  const rows = saveAudit(name, saves, dots, isCopy);
  return {
    name, role, where: whereLabel(world.where), awake: awakeLabel(info.status), bootId, working,
    saves: rows, flags: rows.filter((r) => r.flag !== null).length, dots: dots.filter((d) => d.holderSprite === name && d.scope === 'machine').length,
  };
}

async function machines(world: World, who: Who): Promise<Machine[]> {
  const out: (Machine | null)[] = [];
  if (who.viewer.kind === 'guest') {
    if (who.scope) out.push(await machine(world, who.viewer.fork, 'Your guest computer', lineDots(world, who.scope), true));
    return out.filter((m): m is Machine => m !== null);
  }
  const { db } = world;
  const mine = db.games().filter((g) => g.alias === world.alias);
  const active = who.scope?.game.id ?? null;
  const seen = new Set<string>();
  for (const game of mine) {
    const dots = db.dotsOf([game.id]);
    const names: [string, string][] = [[game.sprite, game.id === active ? `The game computer of "${game.name}"` : `The game computer of "${game.name}" (not the game on the page now)`]];
    const ahead = db.kvJson<{ sprite: string }>(`ahead:${game.id}`);
    const behind = db.kvJson<{ sprite: string }>(`behind:${game.id}`);
    if (ahead) names.push([ahead.sprite, 'Keeps the newest dot while the line is pulled back']);
    if (behind) names.push([behind.sprite, 'Keeps the older dots']);
    const pair = db.openPair(game.id);
    if (pair?.forkSprite) names.push([pair.forkSprite, 'A copy that holds the second way']);
    for (const [name, role] of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      out.push(await machine(world, name, role, dots, name === game.sprite && game.id === active, name !== game.sprite));
    }
  }
  for (const name of [...GUEST_FORKS, TWIN]) {
    if (seen.has(name)) continue;
    const games = db.games().filter((g) => g.sprite === name).map((g) => g.id);
    out.push(await machine(world, name, name === TWIN ? 'The guest twin that keeps git alone' : 'A guest computer', db.dotsOf(games), false));
  }
  return out.filter((m): m is Machine => m !== null);
}

function spend(world: World, who: Who): Record<string, unknown> {
  const { db } = world;
  if (who.viewer.kind === 'guest') {
    const v = who.scope?.visitor ?? null;
    return { viewer: 'guest', perChange: budgetFor('guest'), left: v ? budgetLeft(v, world.now()) : null, usedUsd: v?.usd ?? 0, changes: v?.changes ?? 0, wrecks: v?.wrecks ?? 0, estimate: true };
  }
  const mineIds = new Set(db.games().filter((g) => g.alias === world.alias).map((g) => g.id));
  const all = db.dotsOf(db.games().map((g) => g.id));
  const mine = all.filter((d) => mineIds.has(d.gameId));
  const last = [...mine].reverse().find((d) => d.kind !== 'start') ?? null;
  const today = world.now().slice(0, 10);
  return {
    viewer: 'me', perChange: budgetFor('me'), guestPerChange: budgetFor('guest'),
    last: last ? { dotId: last.id, sentence: last.sentence, cost: db.kvJson<{ usd: number | null; turns: number; seconds: number }>(`cost:${last.id}`) } : null,
    todayUsd: mine.filter((d) => d.createdAt.slice(0, 10) === today).reduce((sum, d) => sum + d.usd, 0),
    totalUsd: mine.reduce((sum, d) => sum + d.usd, 0),
    guestUsd: all.filter((d) => !mineIds.has(d.gameId)).reduce((sum, d) => sum + d.usd, 0),
    days: spendByDay(all.map((d) => ({ createdAt: d.createdAt, usd: d.usd, guest: !mineIds.has(d.gameId) })), world.now(), 7),
    estimate: true,
  };
}

function calls(world: World, who: Who, seen: HoodEvent[]): CallStat[] {
  // The child's page reads the Line's own count of calls. A guest's table is made from the events they may see.
  if (who.viewer.kind === 'me') return callStats(world.db.calls());
  return callStats(seen.filter((e) => e.kind === 'call').map((e) => ({ provider: String(e.data.provider ?? ''), status: Number(e.data.status ?? 0), ms: e.ms ?? 0, standIn: e.data.standIn === true })));
}

export async function hoodView(world: World, who: Who): Promise<Record<string, unknown>> {
  const seen = visible(world, who.viewer, 0, true);
  // The newest sentence that went on to be built. A sentence that was only kept for later has no steps to show.
  const back = [...seen].reverse();
  const run = (back.find((e) => e.kind === 'path' && e.run !== null) ?? back.find((e) => e.kind === 'sentence' && e.run !== null))?.run ?? null;
  const ofRun = run !== null ? world.events.ofRun(run).filter((e) => mayShowEvent(e, who.viewer)) : [];
  const guest = who.viewer.kind === 'guest';
  return {
    viewer: who.viewer.kind,
    where: world.where,
    whereLabel: whereLabel(world.where),
    line: {
      ...health(world), whereLabel: whereLabel(world.where),
      // The Notebook lives on the Line. Its size is shown to the child's page and never to a guest.
      ...(guest ? {} : { notebook: { words: world.db.wordRows().filter((w) => w.crossedAt === null).length, orders: world.db.orders().filter((o) => o.crossedAt === null).length, parked: world.db.parkedRows().length, hash: world.db.notebookHash().slice(0, 19) } }),
    },
    machines: await machines(world, who),
    ops: opsGauge(world.limiter.stats()),
    calls: calls(world, who, seen),
    standIns: [...world.connectors.standIns],
    waterfall: run !== null ? waterfall(ofRun, run) : null,
    spend: spend(world, who),
    groups: HOOD_GROUPS,
    labels: HOOD_LABELS,
    cap: HOOD_CAP,
    lastEvent: seen.at(-1)?.id ?? 0,
  };
}

/** The dots a viewer may look inside: a guest their own line, the child every game of theirs. */
function dotFor(world: World, who: Who, id: number): DotFull | null {
  const dot = Number.isInteger(id) ? world.db.dot(id) : null;
  if (!dot) return null;
  if (who.viewer.kind === 'guest') return who.scope?.gameIds.includes(dot.gameId) ? dot : null;
  return world.db.game(dot.gameId)?.alias === world.alias ? dot : null;
}

function before(world: World, dot: DotFull): DotFull | null {
  if (dot.parentDot !== null) return world.db.dot(dot.parentDot);
  const line = world.db.dotsOf([dot.gameId]).filter((d) => d.seq < dot.seq && d.kind !== 'night');
  return line.at(-1) ?? null;
}

function settings(world: World, dot: DotFull): unknown {
  return world.db.kvJson<unknown>(`game:${dot.id}`);
}

type Files = { path: string; sha256: string }[];
const brief = (d: DotFull): Record<string, unknown> => ({ id: d.id, seq: d.seq, sentence: d.sentence, works: d.works, createdAt: d.createdAt, kind: d.kind, color: d.color, summary: d.summary });

function hasCopy(world: World, dot: DotFull): boolean {
  return world.dotPlayable(dot.id) !== null || dot.folderFileId !== null;
}

export function inside(world: World, dot: DotFull): Record<string, unknown> {
  const { db } = world;
  const prev = before(world, dot);
  const how = db.kvJson<{ before?: unknown; path?: string | null }>(`how:${dot.id}`);
  const was = (prev ? settings(world, prev) : null) ?? how?.before ?? null;
  const now = settings(world, dot);
  const changed = dot.kind === 'start' ? ['This is where the game started.'] : gameDiff(was, now);
  const cost = db.kvJson<{ usd: number | null; turns: number; seconds: number }>(`cost:${dot.id}`);
  const told = [...world.events.since(0, HOOD_PAGE, true)].reverse().find((e) => e.kind === 'path' && e.dotId === dot.id && e.data.takeover !== true);
  const files = filesChanged(prev ? db.kvJson<Files>(`files:${prev.id}`) : null, db.kvJson<Files>(`files:${dot.id}`));
  return {
    dot: { ...brief(dot), path: dot.path, msTotal: dot.msTotal, whereRan: dot.whereRan, save: dot.checkpointId, holder: dot.scope === 'files' ? 'the family folder' : dot.holderSprite },
    prev: prev ? brief(prev) : null,
    pathLine: dot.path ? PATH_WORDS[dot.path] ?? '' : dot.kind === 'start' ? 'The game was made from a starter.' : 'Files were brought here. No change was built.',
    pathWhy: typeof told?.data.why === 'string' ? told.data.why : '',
    cost, costLine: dot.kind === 'start' ? 'Starting a game costs nothing.' : costLine(cost),
    changed: changed.length === 0 ? [NO_SETTINGS_CHANGE] : changed,
    files,
    // A failed play-test is shown as failed. The dot's own flag and the verdict are the same fact.
    check: verdictView(dot.verdict),
    steps: dot.steps,
    playable: hasCopy(world, dot),
  };
}

async function playable(world: World, dot: DotFull): Promise<Uint8Array | null> {
  const kept = world.dotPlayable(dot.id);
  if (kept) return kept;
  if (dot.folderFileId === null) return null;
  try { return await world.connectors.folder.download(dot.folderFileId, dot.folderVersion ?? undefined); } catch { return null; }
}

/** A packed game runs in a frame that may run its own script and reach nothing else. */
export const PLAY_HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:",
};

export function hoodRoutes(app: Hono, world: World, h: HoodHelpers): void {
  const notYours = (c: Context): Response => c.json({ error: 'not-yours', childText: line('move-not-yours') }, 403);
  const cached = new Map<string, { at: number; view: Record<string, unknown> }>();

  app.get('/api/health', (c) => c.json(health(world)));

  app.get('/api/events', (c) => {
    const who = whoOf(world, h, c);
    if (!who) return notYours(c);
    const given = c.req.query('since');
    const since = Number(given ?? '0');
    const events = visible(world, who.viewer, Number.isFinite(since) && since > 0 ? since : 0, given === undefined);
    return c.json({ viewer: who.viewer.kind, events, last: events.at(-1)?.id ?? (Number.isFinite(since) ? Math.max(0, since) : 0), cap: HOOD_CAP });
  });

  // The live feed, as server-sent events: what is already there past `since`, then each new event as it is written.
  app.get('/api/events/stream', (c) => {
    const who = whoOf(world, h, c);
    if (!who) return notYours(c);
    const asked = Number(c.req.query('since') ?? c.req.header('last-event-id') ?? '0');
    const encoder = new TextEncoder();
    let stop = (): void => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let open = true;
        const write = (text: string): void => {
          if (!open) return;
          try { controller.enqueue(encoder.encode(text)); } catch { stop(); }
        };
        const send = (ev: HoodEvent): void => { if (mayShowEvent(ev, who.viewer)) write(`id: ${ev.id}\ndata: ${JSON.stringify(ev)}\n\n`); };
        write('retry: 3000\n\n');
        for (const ev of visible(world, who.viewer, Number.isFinite(asked) && asked > 0 ? asked : 0, !(asked > 0))) send(ev);
        const off = world.events.subscribe(send);
        const beat = setInterval(() => write(': beat\n\n'), 15_000);
        beat.unref();
        stop = (): void => {
          if (!open) return;
          open = false;
          off();
          clearInterval(beat);
          try { controller.close(); } catch { /* already closed */ }
        };
        c.req.raw.signal.addEventListener('abort', stop, { once: true });
      },
      cancel() { stop(); },
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
  });

  const view = async (who: Who): Promise<Record<string, unknown>> => {
    const key = who.viewer.kind === 'me' ? 'me' : `${who.viewer.fork}:${who.viewer.since}`;
    const have = cached.get(key);
    // The machines are asked at most once a second, however many pages are open.
    if (have && Date.now() - have.at < 1000) return have.view;
    const made = await hoodView(world, who);
    cached.set(key, { at: Date.now(), view: made });
    if (cached.size > 20) cached.delete(cached.keys().next().value as string);
    return made;
  };

  app.get('/api/hood', async (c) => {
    const who = whoOf(world, h, c);
    if (!who) return notYours(c);
    return c.json(await view(who));
  });

  app.get('/api/hood/download', async (c) => {
    const who = whoOf(world, h, c);
    if (!who) return notYours(c);
    const events = who.viewer.kind === 'me' ? world.db.eventsSince(0, HOOD_CAP) : world.db.eventsSince(0, HOOD_CAP).filter((e) => mayShowEvent(e, who.viewer));
    const body = { made_at: world.now(), where: world.where, ...(await hoodView(world, who)), events };
    return new Response(`${JSON.stringify(body, null, 2)}\n`, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': 'attachment; filename="sandpit-what-happened.json"' } });
  });

  app.get('/api/dot/:id/inside', (c) => {
    const who = whoOf(world, h, c);
    if (!who) return notYours(c);
    const id = Number(c.req.param('id'));
    const dot = dotFor(world, who, id);
    if (!dot) return Number.isInteger(id) && world.db.dot(id) ? notYours(c) : c.json({ error: 'no-dot', childText: line('move-no-dot') }, 404);
    return c.json(inside(world, dot));
  });

  app.get('/api/dot/:id/play', async (c) => {
    const who = whoOf(world, h, c);
    if (!who) return notYours(c);
    const dot = dotFor(world, who, Number(c.req.param('id')));
    if (!dot) return notYours(c);
    const bytes = await playable(world, dot);
    if (!bytes) return c.json({ error: 'no-copy', childText: 'There is no copy of this one to play.' }, 404);
    return new Response(bytes, { status: 200, headers: PLAY_HEADERS });
  });

  // The dots a viewer may pick from, for comparing two of them. No scope is named: the cookie says whose line it is.
  app.get('/api/dots', (c) => {
    const who = whoOf(world, h, c);
    if (!who?.scope) return who ? c.json({ dots: [] }) : notYours(c);
    return c.json({ game: who.scope.game.name, dots: lineDots(world, who.scope).map((d) => ({ ...brief(d), playable: hasCopy(world, d) })) });
  });

  app.get('/api/compare', (c) => {
    const who = whoOf(world, h, c);
    if (!who) return notYours(c);
    const a = dotFor(world, who, Number(c.req.query('a')));
    const b = dotFor(world, who, Number(c.req.query('b')));
    if (!a || !b) return c.json({ error: 'no-dot', childText: line('move-no-dot') }, 404);
    const changed = a.id === b.id ? [] : gameDiff(settings(world, a), settings(world, b));
    return c.json({
      a: { ...brief(a), playable: hasCopy(world, a), check: verdictView(a.verdict).headline },
      b: { ...brief(b), playable: hasCopy(world, b), check: verdictView(b.verdict).headline },
      changed: changed.length === 0 ? [a.id === b.id ? 'This is the same dot twice.' : NO_SETTINGS_CHANGE] : changed,
      files: filesChanged(world.db.kvJson<Files>(`files:${a.id}`), world.db.kvJson<Files>(`files:${b.id}`)),
    });
  });
}
