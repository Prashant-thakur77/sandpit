// The Line's HTTP API (contracts section 8 with addenda 11 and 13) and the one plain page.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { MAX_SENTENCE, budgetLeft, errorText, guestScopeOk, line, receiptLines } from '@sandpit/core';
import type { Category, MoveHow, SayEvent } from '@sandpit/core';
import { CATEGORIES } from '@sandpit/core';
import { say } from './change.js';
import { GuestError, LISTING, TWIN, look, reset, tryStart, twinRecover, wreck } from './guest.js';
import { MoveError, memoryLook, move } from './moves.js';
import { PitError } from './pit.js';
import { lineDots, lineView, resolveScope } from './scope.js';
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
    if (s.visitor) world.db.setVisitor(s.visitor.id, { lastSeenAt: world.now() });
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
    return c.json(s.visitor ? { ...view, left: budgetLeft(s.visitor, world.now()) } : view);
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

  app.post('/api/try/start', async (c) => {
    const b = await body(c);
    const asked = typeof b.visitorId === 'string' && /^[0-9a-f]{32}$/u.test(b.visitorId) ? b.visitorId : visitorOf(c);
    const started = await tryStart(world, asked === '' ? undefined : asked);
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
    const dots = lineDots(world, s);
    const folder = world.connectors.folder;
    const names = [...new Set(s.gameIds.map((id) => world.db.game(id)?.name).filter((n): n is string => n !== undefined))];
    const versions = (await Promise.all(names.map((name) => folder.listVersions(name)))).flat();
    return c.json({
      mode: await folder.mode(), versions, dots: dots.length,
      notFiled: dots.filter((d) => d.works && d.folderFileId === null).map((d) => d.id),
      standIn: world.connectors.standIns.includes('folder'),
    });
  });

  app.get('/api/memory', async (c) => {
    const s = scopeOf(c, c.req.query('scope'));
    if (s instanceof Response) return s;
    const q = (c.req.query('q') ?? '').slice(0, MAX_SENTENCE);
    const mode = c.req.query('mode');
    if (q.trim() === '') return c.json({ error: 'no-phrase' }, 400);
    try {
      return c.json(await memoryLook(world, s, q, mode === 'keyword' || mode === 'dense' ? mode : 'fused'));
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
      folderVersion: dot.folderVersion,
    });
  });

  app.get('/api/notebook', (c) => {
    const guest = visitorOf(c) !== '';
    // Guests see a sample; the child's Notebook is never shown to them.
    if (guest) return c.json({ sample: true, words: [], orders: [{ id: 0, key: 'go-back-when-broken', said: 'if it breaks, go back', created_at: '', crossed_at: null }], parked: [], hash: '' });
    return c.json({ sample: false, ...world.db.notebook(), hash: world.db.notebookHash() });
  });

  app.get('/api/acts', (c) => {
    if (visitorOf(c) !== '') return c.json({ sample: true, acts: [] });
    const game = world.db.gameByAlias(world.alias);
    return c.json({ sample: false, acts: game ? world.db.acts(game.id) : [] });
  });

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
    if (name === 'me' || name === 'me-ahead') {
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

  // Routes the hero loop does not need yet.
  const later = (c: Context) => c.json({ error: 'not-built-yet' }, 501);
  app.post('/api/hear', later);
  app.post('/api/speak', later);
  app.post('/api/both/keep', later);
  app.post('/api/notebook/cross', later);
  app.post('/api/words/fix', later);
  app.get('/api/proof', later);
  app.post('/api/night/decide', later);
  app.all('/api/grown-ups/*', later);
  app.get('/watch/:alias', later);

  const page = async (c: Context): Promise<Response> => c.html(await readFile(join(webDir, 'index.html'), 'utf8'));
  app.get('/', page);
  app.get('/try', page);
  app.get('/app.js', async (c) => {
    const file = join(webDir, 'dist', 'app.js');
    if (!existsSync(file)) return c.json({ error: 'not-built', hint: 'pnpm --filter @sandpit/line build' }, 503);
    return new Response(await readFile(file), { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' } });
  });

  return app;
}
