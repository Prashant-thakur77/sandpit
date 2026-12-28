// The grown-up routes: setup, signing in, approvals, the watch link and "delete everything".
// Source: hackathon/specs/grown-ups.md. Who may do what is decided in packages/core.
import { createHash, randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Context, Hono } from 'hono';
import {
  CONSENT_BOXES, CONSENT_SHA256, CONSENT_VERSION, COOKIE_NAME, SETUP_CODE_MS, addFail, addressKey, budgetFor, checkPassphrase, connectionsView, consentOf, cookieAttributes,
  deleteChecklist, hashPassphrase, isSetupState, line, loginAllowed, mayDecide, mayDestroy, mayShow, newSession, newestPublish, nextSetup, postAllowed, recentFails,
  setupCodeLive, signSession, spendByDay, tickItem, validAlias, validPassphrase, verifyCookie, watchDot, watchHtml, watchView,
} from '@sandpit/core';
import type { ChecklistItem, CookieCheck, LoginFail, SetupState } from '@sandpit/core';
import { sitesView, validHost } from '@sandpit/core';
import { controlState } from './control.js';
import type { Helpers } from './hear.js';
import { nightLog, runJob } from './night.js';
import { restoreWithRetry, untilPlaying } from './moves.js';
import type { World } from './world.js';

const WATCH_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };

function sha(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function setupState(world: World): SetupState {
  const stored = world.db.kvGet('setup.state');
  return isSetupState(stored) ? stored : 'code';
}

/** Makes the one-time setup code (good for 24 hours) and returns it once. Only its hash is kept. */
export function newSetupCode(world: World): string {
  const code = randomBytes(9).toString('base64url');
  world.db.kvSet('setup.code', JSON.stringify({ hash: sha(`${code}${world.secret()}`), expiresAt: new Date(Date.parse(world.now()) + SETUP_CODE_MS).toISOString(), used: false }));
  return code;
}

function nowSeconds(world: World): number {
  return Math.floor(Date.parse(world.now()) / 1000);
}

function epoch(world: World): number {
  return Number(world.db.kvGet('parent.epoch') ?? '0');
}

function cookieOf(c: Context): string {
  const header = c.req.header('cookie') ?? '';
  const m = new RegExp(`(?:^|; )${COOKIE_NAME}=([A-Za-z0-9_.-]+)`, 'u').exec(header);
  return m?.[1] ?? '';
}

function sessionOf(world: World, c: Context): CookieCheck | null {
  const value = cookieOf(c);
  if (value === '') return null;
  return verifyCookie(value, world.secret(), nowSeconds(world), epoch(world), world.db.kvJson<string[]>('parent.revoked') ?? []);
}

function isLocal(world: World, c: Context): boolean {
  const host = new URL(c.req.url).hostname;
  return world.driver.kind === 'local' && (host === 'localhost' || host === '127.0.0.1');
}

function signIn(world: World, c: Context): void {
  const session = newSession(randomBytes(12).toString('hex'), nowSeconds(world), epoch(world));
  c.header('set-cookie', `${COOKIE_NAME}=${signSession(session, world.secret())}; ${cookieAttributes(isLocal(world, c))}`);
}

/** The address a request came from, as a key that is not the address. */
function keyOf(world: World, c: Context): string {
  const forwarded = (c.req.header('fly-client-ip') ?? c.req.header('x-forwarded-for') ?? '').split(',')[0]?.trim() ?? '';
  return addressKey(forwarded === '' ? 'local' : forwarded, world.secret());
}

function ownOrigins(world: World, c: Context): string[] {
  const url = new URL(c.req.url);
  const proto = c.req.header('x-forwarded-proto');
  const host = c.req.header('x-forwarded-host') ?? c.req.header('host');
  const out = [url.origin];
  if (host) out.push(`${proto ?? url.protocol.replace(':', '')}://${host}`);
  if (world.env.SANDPIT_ORIGIN) out.push(world.env.SANDPIT_ORIGIN.replace(/\/$/u, ''));
  return out;
}

export function grownUpRoutes(app: Hono, world: World, h: Helpers): void {
  const { db } = world;
  const signedOut = (c: Context) => c.json({ error: 'signed-out', setup: setupState(world), signedIn: false }, 401);
  const notAllowed = (c: Context) => c.json({ error: 'not-allowed' }, 403);
  const headersOk = (c: Context): boolean => ownOrigins(world, c).some((own) => postAllowed({ xSandpit: c.req.header('x-sandpit') ?? null, origin: c.req.header('origin') ?? null }, own));
  /** A signed-in POST: no session is 401 and comes before the header check, which is 403. A guest is never a grown-up. */
  const guard = (c: Context): Response | null => {
    if (h.visitorOf(c) !== '') return notAllowed(c);
    if (!sessionOf(world, c)?.ok) return signedOut(c);
    if (!headersOk(c)) return notAllowed(c);
    return null;
  };

  const fails = (): LoginFail[] => recentFails(db.kvJson<LoginFail[]>('login.fails') ?? [], Date.parse(world.now()));
  /** Checks a passphrase under the sign-in limits. */
  const tryPassphrase = (c: Context, given: string): { ok: true } | { ok: false; res: Response } => {
    const key = keyOf(world, c);
    const now = Date.parse(world.now());
    const list = fails();
    const allowed = loginAllowed(list, key, now);
    if (!allowed.ok) return { ok: false, res: c.json({ error: 'locked', retrySeconds: allowed.retrySeconds }, 429) };
    const stored = db.kvGet('parent.hash');
    if (stored !== null && given.length <= 200 && checkPassphrase(given, stored)) return { ok: true };
    const next = addFail(list, key, now);
    db.kvSet('login.fails', JSON.stringify(next));
    return { ok: false, res: c.json({ error: 'wrong', triesLeft: loginAllowed(next, key, now).triesLeft }, 401) };
  };

  const watchState = (): { on: boolean; url: string | null; approvalId?: number } => {
    const approvals = db.approvals();
    const newest = newestPublish(world.alias, approvals);
    const on = mayShow(world.alias, approvals);
    const base = (world.env.SANDPIT_ORIGIN ?? '').replace(/\/$/u, '');
    return { on, url: on ? `${base}/watch/${world.alias}` : null, ...(newest && newest.decision !== null ? { approvalId: newest.id } : {}) };
  };

  const fullState = async (): Promise<Record<string, unknown>> => {
    const approvals = db.approvals();
    const game = db.gameByAlias(world.alias);
    const mine = game ? db.dotsOf([game.id]) : [];
    const mineIds = new Set(db.games().filter((g) => g.alias === world.alias).map((g) => g.id));
    const all = db.dotsOf(db.games().map((g) => g.id)).map((d) => ({ createdAt: d.createdAt, usd: d.usd, guest: !mineIds.has(d.gameId) }));
    const consent = consentOf(approvals);
    const last = [...mine].reverse().find((d) => d.kind !== 'start') ?? null;
    let mode = 'stand-in';
    let needsReconnect = false;
    try { mode = await world.connectors.folder.mode(); } catch { needsReconnect = true; }
    return {
      setup: 'done', signedIn: true, alias: world.alias, standIn: world.driver.kind === 'local',
      waiting: approvals.filter((a) => a.decision === null && (a.kind === 'publish' || a.kind === 'site')),
      watch: watchState(),
      consent: consent.decision === null ? null : { ...consent, version: CONSENT_VERSION, sha256: CONSENT_SHA256 },
      // The list and each request's status are decided in core; an approved site comes with the exact command to run.
      sites: sitesView(approvals, db.kvJson<Record<string, string>>('sites.applied') ?? {}, world.alias, world.now(), world.driver.kind === 'local'),
      spend: {
        days: spendByDay(all, world.now()),
        ...(last ? { lastChangeUsd: last.usd } : {}),
        limits: { 'me usd a change': budgetFor('me').usd, 'guest usd a change': budgetFor('guest').usd },
        estimate: true,
      },
      connections: connectionsView(world.connectors.standIns, world.driver.kind === 'local' ? 'local' : 'sprites'),
      folder: { mode, needsReconnect },
      // How the Line controls other Sprites, and which command forms the last self-test found working.
      control: controlState(world),
      deleteChecklist: db.kvJson<ChecklistItem[]>('delete.checklist'),
      nights: nightLog(world, 30),
    };
  };

  app.get('/api/grown-ups/state', async (c) => {
    if (h.visitorOf(c) !== '') return notAllowed(c);
    const setup = setupState(world);
    const session = sessionOf(world, c);
    if (setup !== 'done') {
      // The wizard: nothing about the child is in this answer.
      return c.json({
        setup, signedIn: false, alias: world.alias, standIn: world.driver.kind === 'local',
        connections: connectionsView(world.connectors.standIns, world.driver.kind === 'local' ? 'local' : 'sprites'),
        making: db.kvJson('setup.making') ?? { steps: [], failed: false },
      });
    }
    if (!session?.ok) return signedOut(c);
    return c.json(await fullState());
  });

  app.post('/api/grown-ups/setup', async (c) => {
    if (h.visitorOf(c) !== '') return notAllowed(c);
    const b = await h.body(c);
    const step = typeof b.step === 'string' ? b.step : '';
    const setup = setupState(world);

    if (setup === 'done') {
      const refused = guard(c);
      if (refused) return refused;
      if (step === 'change-passphrase') {
        const next = typeof b.passphrase === 'string' ? b.passphrase : '';
        if (!validPassphrase(next) || (typeof b.again === 'string' && b.again !== next)) return c.json({ error: 'weak', message: 'Use at least 12 characters or 4 words.' }, 400);
        const tried = tryPassphrase(c, typeof b.current === 'string' ? b.current : '');
        if (!tried.ok) return tried.res;
        db.kvSet('parent.hash', hashPassphrase(next, randomBytes(16)));
        db.kvSet('parent.epoch', String(epoch(world) + 1));
        signIn(world, c);
        return c.json({ ok: true });
      }
      if (step === 'withdraw-consent') {
        db.insertApproval({ kind: 'consent', payload: { version: CONSENT_VERSION, sha256: CONSENT_SHA256, withdrawn: true }, at: world.now(), decision: 'no' });
        return c.json({ ok: true, consent: consentOf(db.approvals()) });
      }
      if (step === 'consent') {
        if (b.guardian !== true || b.agree !== true) return c.json({ error: 'both-boxes', message: 'Tick both boxes to carry on.' }, 400);
        db.insertApproval({ kind: 'consent', payload: { version: CONSENT_VERSION, sha256: CONSENT_SHA256, boxes: CONSENT_BOXES }, at: world.now(), decision: 'yes' });
        return c.json({ ok: true, consent: consentOf(db.approvals()) });
      }
      if (step === 'tick') {
        const list = db.kvJson<ChecklistItem[]>('delete.checklist') ?? [];
        const item = typeof b.item === 'number' ? list[b.item]?.item ?? '' : typeof b.item === 'string' ? b.item : '';
        const next = tickItem(list, item);
        db.kvSet('delete.checklist', JSON.stringify(next));
        return c.json({ ok: true, deleteChecklist: next });
      }
      if (step === 'remove-word') {
        const word = typeof b.word === 'string' ? b.word : '';
        const removed = db.raw.prepare('DELETE FROM words WHERE word = ?').run(word).changes;
        return c.json({ ok: Number(removed) > 0 });
      }
      if (step === 'run-night') {
        // "Run tonight's jobs now": the same jobs the automations run, in this process.
        const night = await runJob(world, 'night', { force: true });
        const tidy = await runJob(world, 'tidy');
        return c.json({ ok: night.ok && tidy.ok, night, tidy, nights: nightLog(world, 30) });
      }
      if (step === 'site-applied') {
        // Recorded after the installer ran the command; the policy itself is changed by that command alone.
        const host = typeof b.host === 'string' ? b.host.toLowerCase() : '';
        const approved = db.approvals().some((a) => a.kind === 'site' && a.decision === 'yes' && typeof a.payload === 'object' && String(a.payload.host ?? '').toLowerCase() === host);
        if (!validHost(host) || !approved) return c.json({ error: 'not-approved' }, 400);
        db.kvSet('sites.applied', JSON.stringify({ ...(db.kvJson<Record<string, string>>('sites.applied') ?? {}), [host]: world.now() }));
        return c.json({ ok: true });
      }
      return c.json({ error: 'bad-step' }, 400);
    }

    // The wizard. Every step is a POST with the header and the Line's own Origin.
    if (!headersOk(c)) return notAllowed(c);
    if (step !== setup) return c.json({ error: 'bad-step', setup }, 409);
    if (setup === 'code') {
      const key = keyOf(world, c);
      const now = Date.parse(world.now());
      const list = fails();
      const allowed = loginAllowed(list, key, now);
      if (!allowed.ok) return c.json({ error: 'locked', retrySeconds: allowed.retrySeconds }, 429);
      const stored = db.kvJson<{ hash: string; expiresAt: string; used: boolean }>('setup.code');
      const given = typeof b.code === 'string' ? b.code.trim() : '';
      if (!stored || !setupCodeLive(stored, world.now()) || given === '' || sha(`${given}${world.secret()}`) !== stored.hash) {
        db.kvSet('login.fails', JSON.stringify(addFail(list, key, now)));
        return c.json({ error: 'bad-code', message: 'That setup code is not right, or it is too old.' }, 403);
      }
      db.kvSet('setup.code', JSON.stringify({ ...stored, used: true }));
      db.kvSet('setup.state', nextSetup(setup, step));
      signIn(world, c);
      return c.json({ ok: true, setup: setupState(world) });
    }
    // After the code, the rest of the wizard belongs to the session the code started.
    if (!sessionOf(world, c)?.ok) return signedOut(c);
    if (setup === 'passphrase') {
      const pass = typeof b.passphrase === 'string' ? b.passphrase : '';
      if (!validPassphrase(pass) || (typeof b.again === 'string' && b.again !== pass)) return c.json({ error: 'weak', message: 'Use at least 12 characters or 4 words.' }, 400);
      db.kvSet('parent.hash', hashPassphrase(pass, randomBytes(16)));
    } else if (setup === 'consent') {
      if (b.guardian !== true || b.agree !== true) return c.json({ error: 'both-boxes', message: 'Tick both boxes to carry on.' }, 400);
      db.insertApproval({ kind: 'consent', payload: { version: CONSENT_VERSION, sha256: CONSENT_SHA256, boxes: CONSENT_BOXES }, at: world.now(), decision: 'yes' });
    } else if (setup === 'making') {
      try {
        await world.ensurePit(world.pitName());
        db.kvSet('setup.making', JSON.stringify({ steps: ['The game computer is ready.', 'The starting game plays.'], failed: false }));
      } catch {
        db.kvSet('setup.making', JSON.stringify({ steps: [], failed: true }));
        return c.json({ error: 'making-failed', message: 'The game computer could not be made. Try again.' }, 502);
      }
    }
    db.kvSet('setup.state', nextSetup(setup, step));
    return c.json({ ok: true, setup: setupState(world) });
  });

  app.post('/api/grown-ups/login', async (c) => {
    if (h.visitorOf(c) !== '') return notAllowed(c);
    if (!headersOk(c)) return notAllowed(c);
    if (setupState(world) !== 'done') return c.json({ error: 'setup', setup: setupState(world) }, 409);
    const b = await h.body(c);
    const tried = tryPassphrase(c, typeof b.passphrase === 'string' ? b.passphrase : '');
    if (!tried.ok) return tried.res;
    signIn(world, c);
    return c.json({ ok: true, signedIn: true });
  });

  app.post('/api/grown-ups/logout', (c) => {
    const session = sessionOf(world, c);
    if (session?.ok) {
      if (!headersOk(c)) return notAllowed(c);
      const revoked = db.kvJson<string[]>('parent.revoked') ?? [];
      db.kvSet('parent.revoked', JSON.stringify([...revoked, session.payload.sid].slice(-200)));
    }
    c.header('set-cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    return c.json({ ok: true, signedIn: false });
  });

  app.post('/api/grown-ups/decide', async (c) => {
    if (h.visitorOf(c) !== '') return notAllowed(c);
    const b = await h.body(c);
    const id = typeof b.approvalId === 'number' ? b.approvalId : -1;
    const approval = db.approvals().find((a) => a.id === id) ?? null;
    const session = sessionOf(world, c);
    const may = mayDecide(session, approval);
    if (!may.ok && may.status === 401) return signedOut(c);
    if (!headersOk(c)) return notAllowed(c);
    if (!may.ok) return c.json({ error: may.status === 404 ? 'no-approval' : 'already-decided' }, may.status);
    if (b.decision !== 'yes' && b.decision !== 'no') return c.json({ error: 'bad-decision' }, 400);
    db.decideApproval(id, b.decision, world.now());
    if (approval?.kind === 'publish') {
      const said = line(b.decision === 'yes' ? 'grown-up-yes' : 'grown-up-no');
      db.insertAct({ at: world.now(), kind: 'grown-up-decided', text: said, because: line('asking-grown-up'), becauseRef: `approvals:${id}`, outcome: b.decision, gameId: db.gameByAlias(world.alias)?.id ?? null });
    }
    const sites = sitesView(db.approvals(), db.kvJson<Record<string, string>>('sites.applied') ?? {}, world.alias, world.now(), world.driver.kind === 'local');
    const command = approval?.kind === 'site' ? sites.requests.find((r) => r.id === id)?.command ?? null : null;
    return c.json({ ok: true, approval: db.approvals().find((a) => a.id === id), watch: watchState(), ...(approval?.kind === 'site' ? { sites, command } : {}) });
  });

  app.post('/api/grown-ups/passphrase', async (c) => {
    const refused = guard(c);
    if (refused) return refused;
    const b = await h.body(c);
    const next = typeof b.new === 'string' ? b.new : '';
    if (!validPassphrase(next)) return c.json({ error: 'weak', message: 'Use at least 12 characters or 4 words.' }, 400);
    const tried = tryPassphrase(c, typeof b.old === 'string' ? b.old : '');
    if (!tried.ok) return tried.res;
    db.kvSet('parent.hash', hashPassphrase(next, randomBytes(16)));
    // Every other session ends: the epoch moves on and this one is signed again.
    db.kvSet('parent.epoch', String(epoch(world) + 1));
    signIn(world, c);
    return c.json({ ok: true });
  });

  app.post('/api/grown-ups/delete-all', async (c) => {
    const refused = guard(c);
    if (refused) return refused;
    const b = await h.body(c);
    if (b.confirm !== world.alias) return c.json({ error: 'confirm', message: 'Type the game name exactly to delete everything.' }, 400);
    const release = await world.lock('me', 'delete-all', 30_000);
    if (!release) return c.json({ error: 'busy', message: 'A change is running. Try again in a moment.' }, 409);
    try {
      await world.idle();
      const approvalId = db.insertApproval({ kind: 'delete-all', payload: { alias: world.alias }, at: world.now(), decision: 'yes' });
      const games = db.games().filter((g) => g.alias === world.alias);
      const pitName = world.pitName();
      // Memory entries, one by one; what could not be removed goes on the checklist.
      const indexed = db.dotsOf(games.map((g) => g.id)).filter((d) => d.indexed);
      let removed = 0;
      for (const d of indexed) {
        try { await world.connectors.memory.remove(world.alias, `${world.alias}-${d.id}`); removed += 1; } catch { /* counted as not removed */ }
      }
      // Spare machines always go. The child's own machine goes only when the installer allowed it.
      const destroyed: string[] = [];
      const destroyPit = world.env.SANDPIT_ALLOW_DESTROY_ANY === '1';
      for (const info of await world.driver.list().catch(() => [])) {
        const spare = info.name === `${pitName}-b` || info.name === `${pitName}-ahead`;
        if ((spare && mayDestroy(info.name, [])) || (destroyPit && info.name === pitName)) {
          try { await world.driver.destroy(info.name); destroyed.push(info.name); } catch { /* left for the checklist */ }
        }
      }
      let pitKept = false;
      if (!destroyPit && (await world.driver.get(pitName).catch(() => null))) {
        // The machine stays, as it was when it was new: back to the golden save, every other save deleted.
        pitKept = (await restoreWithRetry(world, pitName, 'golden')) === 'ok' && (await untilPlaying(world, pitName));
        for (const cp of await world.driver.listCheckpoints(pitName).catch(() => [])) if (cp.id !== 'golden') await world.deleteCheckpoint(pitName, cp.id);
      }
      const gameIds = games.map((g) => g.id);
      db.tx(() => {
        for (const id of gameIds) {
          for (const table of ['dots', 'moves', 'parked', 'pairs']) db.raw.prepare(`DELETE FROM ${table} WHERE game_id = ?`).run(id);
          db.raw.prepare('DELETE FROM games WHERE id = ?').run(id);
        }
        for (const table of ['words', 'orders', 'acts', 'calls', 'nights']) db.raw.prepare(`DELETE FROM ${table}`).run();
        db.raw.prepare('DELETE FROM parked').run();
        db.raw.prepare('DELETE FROM approvals WHERE id != ?').run(approvalId);
        const keep = new Set(['parent.hash', 'parent.epoch', 'parent.revoked', 'setup.state', 'next_dot_id', 'login.fails']);
        for (const row of db.raw.prepare('SELECT key FROM kv').all()) {
          const key = String(row.key);
          if (!keep.has(key) && !key.startsWith('ready:') && !key.startsWith('visit:')) db.kvDel(key);
        }
      });
      for (const dir of ['playables', 'both', 'carry']) await rm(join(world.dataDir, dir), { recursive: true, force: true });
      const checklist = deleteChecklist(world.alias, removed, indexed.length);
      db.kvSet('delete.checklist', JSON.stringify(checklist));
      // A fresh start dot, so the child's page still opens on a game.
      if (pitKept) await world.ensurePit(pitName).catch(() => undefined);
      return c.json({ ok: true, approvalId, destroyed, pitDestroyed: destroyed.includes(pitName), memory: { removed, total: indexed.length }, deleteChecklist: checklist });
    } finally {
      release();
    }
  });

  // The watch link: the game and the alias, and only after a grown-up said yes. Off and unknown look the same.
  const hidden = (c: Context) => new Response(watchHtml(null, false), { status: 404, headers: WATCH_HEADERS });
  const shown = (alias: string) => {
    if (!validAlias(alias) || alias !== world.alias || !mayShow(alias, db.approvals())) return null;
    const game = db.gameByAlias(alias);
    if (!game) return null;
    return { game, dot: watchDot(db.dotsOf([game.id])) };
  };
  // `/watch/:alias` itself is the app shell (server.ts). These are the routes it calls: 404 until a yes.
  app.get('/watch/:alias/info', (c) => {
    const alias = c.req.param('alias') ?? '';
    const view = shown(alias);
    if (!view) return c.json({ error: 'not-found' }, 404);
    return c.json({ ...watchView(view.game, alias), hasGame: view.dot !== null && world.keptPlayable(view.game.id) !== null });
  });
  const watchGame = (c: Context): Response => {
    const view = shown(c.req.param('alias') ?? '');
    const bytes = view ? world.keptPlayable(view.game.id) : null;
    if (!view || !view.dot || !bytes) return hidden(c);
    // The playable is one packed file, kept by the Line: nothing on the child's machine is reached from here.
    const rest = new URL(c.req.url).pathname.replace(/^\/watch\/[^/]+\/game\/?/u, '');
    if (rest !== '' && rest !== 'index.html') return hidden(c);
    return new Response(bytes, { status: 200, headers: { ...WATCH_HEADERS, 'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:" } });
  };
  app.get('/watch/:alias/game', watchGame);
  app.get('/watch/:alias/game/*', watchGame);
}
