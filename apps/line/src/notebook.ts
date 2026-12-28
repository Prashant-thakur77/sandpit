// The Notebook, the acts list and the opener. Source: hackathon/specs/notebook.md.
// What is shown, crossed out, purged or said is decided in packages/core.
import type { Hono } from 'hono';
import {
  NOTEBOOK_SAMPLE_BANNER, SESSION_GAP_MS, buildOpener, computeHabits, isCrossTable, line, openerDue, openerPrompt, orderMeaning, parkedLabel, pickOpener,
  purgePlan, sampleNotebook, staysView, undoOk, undoUntil,
} from '@sandpit/core';
import type { Game, OpenerFacts } from '@sandpit/core';
import { QUICK_MODEL, modelText } from './change.js';
import type { Helpers } from './hear.js';
import { currentDot, lineDots, readGame } from './scope.js';
import type { Scope } from './scope.js';
import { speakable } from './spoken.js';
import type { World } from './world.js';

type Crossed = Record<string, string>;

function crossedOf(world: World, key: string): Crossed {
  return world.db.kvJson<Crossed>(key) ?? {};
}

/** Rows crossed out more than ten minutes ago are removed for good. */
export function purgeNotebook(world: World): void {
  const { db } = world;
  const parkedAt = crossedOf(world, 'parked.crossed');
  const plan = purgePlan({
    words: db.wordRows(), orders: db.orders(),
    parked: db.parkedRows().map((p) => ({ id: p.id, status: p.status, nightDot: p.nightDot, crossedAt: parkedAt[String(p.id)] ?? null })),
  }, world.now());
  if (plan.words.length + plan.orders.length + plan.parkedDelete.length + plan.parkedBlank.length === 0) return;
  db.tx(() => {
    for (const w of plan.words) db.raw.prepare('DELETE FROM words WHERE word = ?').run(w);
    for (const id of plan.orders) db.raw.prepare('DELETE FROM orders WHERE id = ?').run(id);
    for (const id of plan.parkedDelete) db.raw.prepare('DELETE FROM parked WHERE id = ?').run(id);
    for (const id of plan.parkedBlank) db.raw.prepare("UPDATE parked SET sentence = '' WHERE id = ?").run(id);
    for (const id of [...plan.parkedDelete, ...plan.parkedBlank]) {
      delete parkedAt[String(id)];
      db.kvDel(`parked.was:${id}`);
    }
    db.kvSet('parked.crossed', JSON.stringify(parkedAt));
  });
}

async function notebookView(world: World): Promise<Record<string, unknown>> {
  const { db } = world;
  purgeNotebook(world);
  const now = world.now();
  const game = db.gameByAlias(world.alias);
  const dots = game ? db.dotsOf([game.id]) : [];
  const moves = game ? db.movesOf([game.id]) : [];
  const acts = db.acts(game?.id ?? null);
  const parked = db.parkedRows();
  const habitsCrossed = crossedOf(world, 'habits.crossed');
  const gamesCrossed = crossedOf(world, 'games.crossed');
  const parkedAt = crossedOf(world, 'parked.crossed');
  let habits: unknown[] = [];
  let notEnough: string[] = [];
  if (game) {
    const read = await readGame(world, game.sprite).catch(() => null);
    if (read?.game) {
      const computed = computeHabits({ dots, moves, parked, game: read.game as Game, currentDot: game.currentDot, crossed: Object.keys(habitsCrossed), now });
      habits = computed.shown;
      notEnough = computed.notEnough;
    }
  }
  const lastRestore = [...moves].reverse().find((m) => m.notebookBefore !== null && m.notebookAfter !== null) ?? null;
  const hash = db.notebookHash();
  return {
    sample: false,
    games: db.games().filter((g) => g.alias === world.alias && gamesCrossed[String(g.id)] === undefined).map((g) => ({ id: g.id, name: g.name, dots: db.dotsOf([g.id]).filter((d) => d.kind !== 'both-b').length, startedAt: g.createdAt })),
    words: db.wordRows().map((w) => ({ ...w, undoUntil: w.crossedAt ? undoUntil(w.crossedAt) : null })),
    habits, notEnough,
    orders: db.orders().map((o) => {
      const used = acts.filter((a) => a.becauseRef === `orders:${o.id}`);
      return { ...o, meaning: orderMeaning(o.key), used: used.length, actIds: used.map((a) => a.id), undoUntil: o.crossedAt ? undoUntil(o.crossedAt) : null };
    }),
    parked: parked.filter((p) => p.sentence !== '').map((p) => ({ ...p, label: parkedLabel(p.status), crossedAt: parkedAt[String(p.id)] ?? null })),
    stays: staysView(lastRestore),
    hash, notebookHash: hash,
  };
}

/** Crosses a line out, or puts it back within ten minutes. */
function cross(world: World, table: string, id: string | number, undo: boolean): { status: 200 | 400 | 404 | 409; body: Record<string, unknown> } {
  const { db } = world;
  const now = world.now();
  if (!isCrossTable(table)) return { status: 400, body: { error: 'bad-table', childText: line('notebook-error') } };
  const missing = { status: 404 as const, body: { error: 'no-row', childText: line('notebook-error') } };
  const late = { status: 409 as const, body: { error: 'too-late', childText: line('notebook-error') } };
  const done = (at: string | null) => ({ status: 200 as const, body: { ok: true, table, id, crossed: at !== null, crossedAt: at, undoUntil: at ? undoUntil(at) : null } });
  if (table === 'words' || table === 'orders') {
    const row = table === 'words' ? db.wordRows().find((w) => w.word === String(id)) : db.orders().find((o) => o.id === Number(id));
    if (!row) return missing;
    if (undo && row.crossedAt !== null && !undoOk(row.crossedAt, now)) return late;
    const at = undo ? null : row.crossedAt ?? now;
    if (table === 'words') db.raw.prepare('UPDATE words SET crossed_at = ? WHERE word = ?').run(at, String(id));
    else db.raw.prepare('UPDATE orders SET crossed_at = ? WHERE id = ?').run(at, Number(id));
    return done(at);
  }
  if (table === 'parked') {
    const row = db.parkedRows().find((p) => p.id === Number(id));
    if (!row) return missing;
    const times = crossedOf(world, 'parked.crossed');
    const key = String(row.id);
    if (undo) {
      if (row.status !== 'crossed') return done(null);
      if (!undoOk(times[key] ?? null, now)) return late;
      const was = db.kvGet(`parked.was:${row.id}`) ?? 'waiting';
      db.raw.prepare('UPDATE parked SET status = ? WHERE id = ?').run(was, row.id);
      delete times[key];
      db.kvDel(`parked.was:${row.id}`);
      db.kvSet('parked.crossed', JSON.stringify(times));
      return done(null);
    }
    if (row.status !== 'crossed') {
      db.kvSet(`parked.was:${row.id}`, row.status);
      db.raw.prepare("UPDATE parked SET status = 'crossed' WHERE id = ?").run(row.id);
      times[key] = now;
      db.kvSet('parked.crossed', JSON.stringify(times));
    }
    return done(times[key] ?? now);
  }
  // Habits and games are not rows of their own: what was crossed out is kept by key.
  const kvKey = table === 'habits' ? 'habits.crossed' : 'games.crossed';
  if (table === 'games' && !db.game(Number(id))) return missing;
  const times = crossedOf(world, kvKey);
  const key = String(id).slice(0, 60);
  if (undo) {
    if (times[key] !== undefined && !undoOk(times[key] ?? null, now)) return late;
    delete times[key];
  } else if (times[key] === undefined) {
    times[key] = now;
  }
  db.kvSet(kvKey, JSON.stringify(times));
  return done(times[key] ?? null);
}

/** The few sentences said when the child comes back. The facts come from the line; a model may only reword them. */
async function opener(world: World, s: Scope): Promise<Record<string, unknown>> {
  const { db } = world;
  const now = world.now();
  const dots = lineDots(world, s).filter((d) => d.kind !== 'both-b');
  const newest = dots[dots.length - 1] ?? null;
  const key = `opener.last:${s.scope}`;
  if (!openerDue(newest && newest.kind !== 'start' ? newest.createdAt : null, db.kvGet(key), now)) return { due: false, text: null };
  // The last finished session: the dots after the last half-hour gap.
  let from = 0;
  for (let i = 1; i < dots.length; i += 1) {
    if (Date.parse(dots[i]?.createdAt ?? '') - Date.parse(dots[i - 1]?.createdAt ?? '') > SESSION_GAP_MS) from = i;
  }
  const last = dots.slice(from).filter((d) => d.kind !== 'start');
  const since = last[0]?.createdAt ?? now;
  const current = currentDot(world, s);
  const facts: OpenerFacts = {
    ...(current && current.sentence !== '' && current.kind !== 'start' ? { sentence: current.sentence } : {}),
    gameName: s.game.name,
    broken: last.filter((d) => !d.works).length,
    wentBack: s.visitor ? 0 : db.acts(s.game.id).filter((a) => a.kind === 'went-back' && a.at >= since).length,
    nightWaiting: s.visitor ? 0 : db.parkedRows().filter((p) => p.status === 'tried').length,
  };
  let rewrite: string | null = null;
  const model = world.connectors.model;
  if (!s.visitor && model.available()) {
    const prompt = openerPrompt(facts);
    try {
      const answer = await model.message({ model: world.env.SANDPIT_MODEL_QUICK || QUICK_MODEL, system: prompt.system, messages: [{ role: 'user', content: prompt.user }], max_tokens: prompt.maxTokens, timeoutMs: prompt.timeoutMs, retry: false });
      rewrite = modelText(answer.content);
    } catch {
      rewrite = null;
    }
  }
  const picked = pickOpener(facts, rewrite);
  const pair = db.openPair(s.game.id);
  const text = pair && pair.status === 'ready' ? `${picked.text} ${line('opener-pair')}` : picked.text;
  db.kvSet(key, now);
  speakable(world, s.scope, text);
  return { due: true, text, used: picked.used, template: buildOpener(facts), facts };
}

export function notebookRoutes(app: Hono, world: World, h: Helpers): void {
  app.get('/api/notebook', async (c) => {
    // Guests see a made-up sample; the child's Notebook is never shown to them.
    if (h.visitorOf(c) !== '') {
      const hash = '';
      return c.json({ sample: true, banner: NOTEBOOK_SAMPLE_BANNER, games: [], habits: [], notEnough: [], ...sampleNotebook(), stays: null, hash, notebookHash: hash });
    }
    return c.json(await notebookView(world));
  });

  app.post('/api/notebook/cross', async (c) => {
    const b = await h.body(c);
    if (h.visitorOf(c) !== '') return c.json({ ok: false, sample: true, childText: line('notebook-sample') });
    const id = typeof b.id === 'number' || typeof b.id === 'string' ? b.id : '';
    const out = cross(world, typeof b.table === 'string' ? b.table : '', id, b.undo === true);
    return c.json({ ...out.body, ...(out.status === 200 ? { notebookHash: world.db.notebookHash() } : {}) }, out.status);
  });

  app.get('/api/acts', (c) => {
    if (h.visitorOf(c) !== '') return c.json({ sample: true, acts: [] });
    const game = world.db.gameByAlias(world.alias);
    return c.json({ sample: false, acts: world.db.acts(game?.id ?? null) });
  });

  app.get('/api/opener', async (c) => {
    const s = h.scopeOf(c, c.req.query('scope'));
    if (s instanceof Response) return s;
    return c.json(await opener(world, s));
  });
}
