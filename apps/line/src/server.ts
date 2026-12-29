// The Line's HTTP API (contracts section 8 with addenda 11 and 13) and the one plain page.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { GUEST_REQUESTS_PER_MINUTE, MAX_SENTENCE, addressKey, budgetLeft, errorText, guestScopeOk, line, receiptLines, viewDots } from '@sandpit/core';
import type { Category, MoveHow, SayEvent } from '@sandpit/core';
import { CATEGORIES } from '@sandpit/core';
import { keepNeither, keepPair, packedWay, waySprite } from './both.js';
import { say } from './change.js';
import { folderView } from './folder.js';
import { gameRoutes } from './games.js';
import { grownUpRoutes } from './grownups.js';
import { GuestError, LISTING, TWIN, guestState, look, reset, tryStart, twinRecover, wreck } from './guest.js';
import { hearRoutes } from './hear.js';
import { hoodRoutes } from './hood.js';
import { MoveError, memoryLook, move } from './moves.js';
import { decide, offerSprite } from './night.js';
import { notebookRoutes } from './notebook.js';
import { proofRoutes } from './proof.js';
import { recordRoutes } from './record.js';
import { PitError } from './pit.js';
import { currentDot, lineDots, lineView, resolveScope } from './scope.js';
import { underRate } from './spoken.js';
import type { Scope } from './scope.js';
import type { World } from './world.js';

const HOWS: readonly MoveHow[] = ['pull', 'memory', 'order', 'button', 'forward'];
const COOKIE = 'sandpit_visitor';

function visitorOf(c: Context): string {
  const header = c.req.header('cookie') ?? '';
  const m = new RegExp(`(?:^|; )${COOKIE}=([0-9a-f]{32})`, 'u').exec(header);
  return m?.[1] ?? '';
}

export function createApp(world: World): Hono {
  const app = new Hono();
  const webDir = join(world.repoDir, 'apps', 'line', 'web');

  app.onError((err, c) => {
    if (err instanceof MoveError) return c.json({ error: err.code, childText: err.childText, ...(err.path !== undefined ? { path: err.path } : {}) }, err.status as 409);
    if (err instanceof GuestError) return c.json({ error: err.code, childText: err.childText }, err.status as 409);
    if (err instanceof PitError) return c.json({ error: 'pit-unreachable', childText: errorText({ code: 'pit-unreachable' }, null).shown }, 502);
    process.stderr.write(`line: ${c.req.method} ${c.req.path} failed: ${err instanceof Error ? err.name : 'error'}\n`);
    return c.json({ error: 'internal', childText: errorText({ code: 'pit-unreachable' }, null).shown }, 500);
  });
  app.notFound((c) => c.json({ error: 'not-found' }, 404));
  // With SANDPIT_RECORD=1 one guest session is written to replay.json as it goes.
  recordRoutes(app, world);

  /**
   * The scope a request may use. A request that carries a visitor cookie is a guest and may name
   * its own visit and nothing else; `me` is the child's line.
   */
  function scopeOf(c: Context, name: string | undefined): Scope | Response {
    const scope = name ?? '';
    const visitorId = visitorOf(c);
    if (visitorId !== '' && !guestScopeOk(scope, visitorId)) return c.json({ error: 'not-yours', childText: line('move-not-yours') }, 403);
    const s = resolveScope(world, scope);
    if (!s) return c.json({ error: scope === 'me' ? 'no-game' : 'not-yours', childText: line('move-not-yours') }, scope === 'me' ? 404 : 403);
    if (s.visitor) {
      if (!underRate(world, `req:${s.visitor.id}`, GUEST_REQUESTS_PER_MINUTE)) return c.json({ error: 'slow-down', childText: line('slow-down') }, 429);
      world.db.setVisitor(s.visitor.id, { lastSeenAt: world.now() });
    }
    return s;
  }
  async function body(c: Context): Promise<Record<string, unknown>> {
    try {
      const v: unknown = await c.req.json();
      return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  app.get('/api/line', async (c) => {
    const s = scopeOf(c, c.req.query('scope'));
    if (s instanceof Response) return s;
    const view = await lineView(world, s, c.req.query('fresh') === '1');
    return c.json(s.visitor ? { ...view, left: budgetLeft(s.visitor, world.now()), live: guestState(world) === 'live', state: guestState(world) } : view);
  });

  app.post('/api/say', async (c) => {
    const b = await body(c);
    const s = scopeOf(c, typeof b.scope === 'string' ? b.scope : undefined);
    if (s instanceof Response) return s;
    const text = typeof b.text === 'string' ? b.text : '';
    if (text.length > 500 || (s.visitor !== null && text.length > MAX_SENTENCE)) return c.json({ error: 'too-long', childText: line('too-long') }, 400);
    const as = typeof b.as === 'string' && (CATEGORIES as readonly string[]).includes(b.as) ? (b.as as Category) : undefined;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let open = true;
        const emit = (ev: SayEvent): void => {
          if (!open) return;
          try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`)); } catch { open = false; }
        };
        // The change carries on even when the reader goes away.
        void say(world, s, { text, ...(typeof b.heardRaw === 'string' ? { heardRaw: b.heardRaw } : {}), ...(as ? { as } : {}), ...(typeof b.choice === 'number' ? { choice: b.choice } : {}) }, emit)
          .finally(() => {
            open = false;
            try { controller.close(); } catch { /* the reader went away */ }
          });
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
  });

  app.post('/api/move', async (c) => {
    const b = await body(c);
    const s = scopeOf(c, typeof b.scope === 'string' ? b.scope : undefined);
    if (s instanceof Response) return s;
    const toDot = typeof b.toDot === 'number' && Number.isInteger(b.toDot) ? b.toDot : -1;
    const how = HOWS.includes(b.how as MoveHow) ? (b.how as MoveHow) : 'pull';
    const keep = Array.isArray(b.keep) ? b.keep.filter((k): k is string => typeof k === 'string').slice(0, 12) : [];
    // A dot picked from a memory review: the search that offered it is stored with the move.
    const phrase = how === 'memory' && typeof b.phrase === 'string' && b.phrase.trim() !== '' ? b.phrase.slice(0, MAX_SENTENCE) : undefined;
    const memory = phrase !== undefined ? await memoryLook(world, s, phrase).catch(() => null) : null;
    const receipt = await move(world, s, { toDot, how, keep, ...(phrase !== undefined ? { phrase } : {}), ...(memory ? { memory } : {}) });
    const dot = world.db.dot(receipt.toDot);
    return c.json({ ...receipt, lines: receiptLines(receipt, dot?.sentence ?? '') });
  });

  app.post('/api/wreck', async (c) => {
    const b = await body(c);
    const scope = typeof b.scope === 'string' ? b.scope : '';
    // For guests: the child's own machine is never wrecked from a page.
    if (scope === 'me') return c.json({ error: 'not-yours', childText: line('guest-not-allowed') }, 403);
    const s = scopeOf(c, scope);
    if (s instanceof Response) return s;
    return c.json(await wreck(world, s, typeof b.wreck === 'string' ? b.wreck : ''));
  });

  app.post('/api/twin/recover', async (c) => {
    const b = await body(c);
    const s = scopeOf(c, typeof b.scope === 'string' ? b.scope : undefined);
    if (s instanceof Response) return s;
    return c.json(await twinRecover(world, s));
  });

  // Where the guest machines are, asked by the start screen before any visit: real ones, a recording, or the laptop stand-in.
  app.get('/api/try/state', (c) => {
    const state = guestState(world);
    return c.json({ state, live: state === 'live', where: world.where });
  });

  app.post('/api/try/start', async (c) => {
    const b = await body(c);
    const asked = typeof b.visitorId === 'string' && /^[0-9a-f]{32}$/u.test(b.visitorId) ? b.visitorId : visitorOf(c);
    const from = (c.req.header('fly-client-ip') ?? c.req.header('x-forwarded-for') ?? '').split(',')[0]?.trim() ?? '';
    const started = await tryStart(world, asked === '' ? undefined : asked, from === '' ? undefined : addressKey(from, world.secret()));
    if (started.visitorId !== '') c.header('set-cookie', `${COOKIE}=${started.visitorId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=900`);
    return c.json(started);
  });

  app.post('/api/try/end', async (c) => {
    const b = await body(c);
    const id = typeof b.visitorId === 'string' ? b.visitorId : visitorOf(c);
    const cookie = visitorOf(c);
    if (cookie !== '' && cookie !== id) return c.json({ error: 'not-yours' }, 403);
    const ended = await reset(world, id);
    c.header('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return c.json({ ok: ended });
  });

  app.get('/api/folder', async (c) => {
    const s = scopeOf(c, c.req.query('scope'));
    if (s instanceof Response) return s;
    try {
      return c.json(await folderView(world, s));
    } catch {
      return c.json({ error: 'folder', childText: line('folder-error') }, 502);
    }
  });

  app.post('/api/both/keep', async (c) => {
    const b = await body(c);
    const s = scopeOf(c, typeof b.scope === 'string' ? b.scope : undefined);
    if (s instanceof Response) return s;
    const keys = Array.isArray(b.keys) ? b.keys.slice(0, 2000) : [];
    const release = await world.lock(s.scope, 'keep');
    if (!release) return c.json({ error: 'busy', childText: errorText({ code: 'busy' }, null).shown }, 409);
    try {
      if (b.which !== 'a' && b.which !== 'b') {
        if (!world.db.openPair(s.game.id)) return c.json({ error: 'no-pair', childText: line('move-no-dot') }, 404);
        const receipt = await keepNeither(world, s);
        return c.json({ ok: true, kept: 'neither', childText: line('kept-neither'), ...(receipt ? { receipt: { ...receipt, lines: receiptLines(receipt, world.db.dot(receipt.toDot)?.sentence ?? '') } } : {}) });
      }
      const kept = await keepPair(world, s, b.which, keys);
      if (!kept.ok) return c.json({ ok: false, error: kept.error, childText: kept.childText }, kept.status);
      await world.idle();
      const dot = world.db.dot(kept.dot.id) ?? kept.dot;
      return c.json({
        ok: true, kept: kept.kept, dot: viewDots([dot], currentDot(world, s)?.id ?? dot.id)[0], dotId: dot.id, destroyed: kept.destroyed,
        childText: line(kept.kept === 'a' ? 'kept-way-1' : 'kept-way-2'),
        ...(kept.sameFiles !== undefined ? { sameFiles: kept.sameFiles } : {}), ...(kept.verdict ? { verdict: kept.verdict } : {}),
        ...(kept.receipt ? { receipt: { ...kept.receipt, lines: receiptLines(kept.receipt, dot.sentence) } } : {}),
      });
    } finally {
      release();
    }
  });

  app.get('/api/memory', async (c) => {
    const s = scopeOf(c, c.req.query('scope'));
    if (s instanceof Response) return s;
    const q = (c.req.query('q') ?? '').slice(0, MAX_SENTENCE);
    const mode = c.req.query('mode');
    if (q.trim() === '') return c.json({ error: 'no-phrase' }, 400);
    try {
      const found = await memoryLook(world, s, q, mode === 'keyword' || mode === 'dense' ? mode : 'fused');
      // Each hit says what was said there and whether it is ahead of where the game is now.
      const dots = new Map(lineDots(world, s).map((d) => [d.id, d]));
      const here = currentDot(world, s);
      return c.json({ ...found, hits: found.hits.map((hit) => {
        const d = dots.get(hit.dotId);
        return { ...hit, sentence: d?.sentence ?? '', works: d?.works ?? false, seq: d?.seq ?? null, isAhead: here !== null && d !== undefined && d.seq > here.seq };
      }) });
    } catch {
      return c.json({ error: 'memory', childText: line('memory-error') }, 502);
    }
  });

  app.get('/api/dot/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const dot = Number.isInteger(id) ? world.db.dot(id) : null;
    if (!dot) return c.json({ error: 'no-dot', childText: line('move-no-dot') }, 404);
    const visitorId = visitorOf(c);
    const mine = resolveScope(world, visitorId === '' ? 'me' : visitorId);
    if (!mine || !mine.gameIds.includes(dot.gameId)) return c.json({ error: 'not-yours', childText: line('move-not-yours') }, 403);
    const moves = world.db.movesOf(mine.gameIds).filter((m) => m.toDot === id);
    return c.json({
      dot, gameSha: world.db.kvGet(`sha:${id}`), filing: world.db.kvJson(`filing:${id}`), moves,
      memory: moves.filter((m) => m.how === 'memory').map((m) => m.memory),
      folderVersion: dot.folderVersion, cost: world.db.kvJson(`cost:${id}`), drawing: world.db.kvJson(`drawing:${id}`),
    });
  });

  const helpers = { scopeOf, body, visitorOf };
  hoodRoutes(app, world, helpers);
  gameRoutes(app, world, helpers);
  hearRoutes(app, world, helpers);
  notebookRoutes(app, world, helpers);
  grownUpRoutes(app, world, helpers);

  app.get('/api/terminal', async (c) => {
    const s = scopeOf(c, c.req.query('scope'));
    if (s instanceof Response) return s;
    const twin = s.visitor !== null && world.db.kvGet(`ready:${TWIN}`) !== null;
    return c.json({ mine: await look(world, s.sprite, LISTING), twin: twin ? await look(world, TWIN, LISTING) : null, where: world.where });
  });

  const proxy = async (c: Context): Promise<Response> => {
    const name = c.req.param('scope') ?? '';
    const visitorId = visitorOf(c);
    let sprite: string | null = null;
    const way = /^(.+)-([ab])$/u.exec(name);
    if (way && (way[1] === 'me' || /^[0-9a-f]{32}$/u.test(way[1] ?? ''))) {
      // One way of an open pair: its own machine, or the packed copy when one machine takes turns.
      const owner = way[1] as string;
      if (owner === 'me' ? visitorId !== '' : visitorId !== owner) return c.json({ error: 'not-yours' }, 403);
      const s = resolveScope(world, owner);
      if (!s) return c.json({ error: 'not-yours' }, 403);
      const which = way[2] as 'a' | 'b';
      const packed = await packedWay(world, s.game.id, which);
      const rest = new URL(c.req.url).pathname.replace(/^\/pit\/[^/]+\/game\/?/u, '');
      if (packed) {
        if (rest !== '' && rest !== 'index.html') return c.json({ error: 'not-found' }, 404);
        return new Response(packed, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
      }
      sprite = waySprite(world, s, which);
      // With no pair open, `me-b` is the copy that holds a night idea: woken and set to the idea asked for.
      if (!sprite && owner === 'me' && which === 'b' && !world.db.openPair(s.game.id)) {
        const idea = Number(c.req.query('idea'));
        sprite = await offerSprite(world, s, Number.isInteger(idea) && idea > 0 ? idea : undefined);
      }
      if (!sprite) return c.json({ error: 'no-pair' }, 404);
    } else if (name === 'me' || name === 'me-ahead') {
      if (visitorId !== '') return c.json({ error: 'not-yours' }, 403);
      const game = world.db.gameByAlias(world.alias);
      const other = game ? world.db.kvJson<{ sprite: string }>(`ahead:${game.id}`) ?? world.db.kvJson<{ sprite: string }>(`behind:${game.id}`) : null;
      sprite = name === 'me' ? game?.sprite ?? null : other?.sprite ?? null;
    } else {
      const twin = name.endsWith('-git');
      const id = twin ? name.slice(0, -4) : name;
      if (visitorId !== '' && visitorId !== id) return c.json({ error: 'not-yours' }, 403);
      const s = resolveScope(world, id);
      sprite = s?.visitor ? (twin ? TWIN : s.sprite) : null;
    }
    if (!sprite) return c.json({ error: 'not-yours' }, 403);
    const rest = new URL(c.req.url).pathname.replace(/^\/pit\/[^/]+\/game\/?/u, '');
    try {
      const res = await world.pit.proxy(sprite, rest);
      const headers = new Headers();
      for (const h of ['content-type', 'cache-control', 'x-content-type-options']) {
        const v = res.headers.get(h);
        if (v) headers.set(h, v);
      }
      return new Response(res.body, { status: res.status, headers });
    } catch {
      return c.json({ error: 'pit-unreachable' }, 503);
    }
  };
  app.get('/pit/:scope/game', proxy);
  app.get('/pit/:scope/game/*', proxy);

  proofRoutes(app, world);

  // Keep or bin an idea tried at night. A keep is the one thing that brings night work onto the child's machine.
  app.post('/api/night/decide', async (c) => {
    const b = await body(c);
    // Guests have no night shift.
    if (visitorOf(c) !== '') return c.json({ error: 'not-yours', childText: line('guest-not-allowed') }, 403);
    const s = scopeOf(c, 'me');
    if (s instanceof Response) return s;
    const parkedId = typeof b.parkedId === 'number' && Number.isInteger(b.parkedId) ? b.parkedId : -1;
    const decision = b.decision === 'keep' || b.keep === true ? 'keep' : b.decision === 'bin' || b.keep === false ? 'bin' : null;
    if (decision === null) return c.json({ error: 'bad-decision' }, 400);
    const release = await world.lock(s.scope, 'night-decide');
    if (!release) return c.json({ error: 'busy', childText: errorText({ code: 'busy' }, null).shown }, 409);
    try {
      const done = await decide(world, s, parkedId, decision);
      if (!done.ok) return c.json({ ok: false, error: done.error, childText: done.childText }, done.status);
      await world.idle();
      const dot = done.dot ? world.db.dot(done.dot.id) ?? done.dot : null;
      return c.json({ ok: true, status: done.status, childText: done.childText, ...(done.how ? { how: done.how } : {}), ...(dot ? { dotId: dot.id, dot: viewDots([dot], currentDot(world, s)?.id ?? dot.id)[0] } : {}) });
    } finally {
      release();
    }
  });

  const page = async (c: Context): Promise<Response> => c.html(await readFile(join(webDir, 'index.html'), 'utf8'));
  app.get('/', page);
  for (const path of ['/try', '/notebook', '/acts', '/grown-ups', '/proof', '/replay', '/sweater', '/hood', '/compare', '/dot/:id', '/watch/:alias']) app.get(path, page);
  app.get('/replay.json', async (c) => {
    const file = join(world.dataDir, 'replay.json');
    if (!existsSync(file)) return c.json({ error: 'not-found' }, 404);
    return new Response(await readFile(file), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  });
  // The recording the replay page plays: the files `pnpm record` wrote into site/replay, served as files.
  // A Line that has recorded a visit of its own and has no such folder serves that recording, with no games.
  const replayDir = join(world.repoDir, 'site', 'replay');
  app.get('/replay/session.json', async (c) => {
    const file = [join(replayDir, 'session.json'), join(world.dataDir, 'replay.json')].find((f) => existsSync(f));
    if (!file) return c.json({ error: 'not-found' }, 404);
    return new Response(await readFile(file), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  });
  app.get('/replay/:file', async (c) => {
    const name = c.req.param('file');
    const file = join(replayDir, name);
    if (!/^dot-\d+\.html$/u.test(name) || !existsSync(file)) return c.json({ error: 'not-found' }, 404);
    // A packed game is shown in a frame that may run its own script and reach nothing else.
    return new Response(await readFile(file), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:" } });
  });
  app.get('/app.js', async (c) => {
    const file = join(webDir, 'dist', 'app.js');
    if (!existsSync(file)) return c.json({ error: 'not-built', hint: 'pnpm --filter @sandpit/line build' }, 503);
    return new Response(await readFile(file), { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' } });
  });

  return app;
}
