// Replay recording: with SANDPIT_RECORD=1 the Line writes one guest session to SANDPIT_DATA/replay.json.
// Kept: each stream event of a change with its time offset, moves, wrecks and what came of them,
// the terminal listings, the line snapshots, and the "Under the hood" events of the visit's own guest machine. Never kept: sound, request bodies, headers, cookies,
// or the visitor's id (a fixed word stands in for it).
// Source: the guest spec section 2.10.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { HOOD_LABELS, mayShowEvent } from '@sandpit/core';
import type { World } from './world.js';

export const REPLAY_FILE = 'replay.json';
/** The word written wherever the visitor's id would be. */
export const VISITOR_WORD = 'visitor';

export interface ReplayEvent { t: number; kind: string; [key: string]: unknown }
export interface Replay { recorded_at: string; where: string; ended: boolean; events: ReplayEvent[] }

/** The routes whose answers are kept. `/api/hear` and `/api/speak` are not here, so sound is never read. */
const KEPT: Record<string, string> = {
  'GET /api/line': 'line',
  'GET /api/terminal': 'terminal',
  'GET /api/memory': 'memory',
  'GET /api/folder': 'folder',
  'POST /api/move': 'move',
  'POST /api/wreck': 'wreck',
  'POST /api/twin/recover': 'twin-recover',
  'POST /api/both/keep': 'keep',
};

const DROPPED = /^(?:headers?|cookies?|set-cookie|audio|visitorid|visitor_id|visitor)$/iu;

/** A copy with no header, cookie, sound or visitor-id field, and with the visitor's id replaced wherever it is written. */
export function scrub(value: unknown, visitorId: string): unknown {
  if (typeof value === 'string') return visitorId !== '' ? value.split(visitorId).join(VISITOR_WORD) : value;
  if (Array.isArray(value)) return value.map((v) => scrub(v, visitorId));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      if (DROPPED.test(key)) continue;
      out[scrub(key, visitorId) as string] = scrub(v, visitorId);
    }
    return out;
  }
  return value;
}

export interface Recorder {
  /** The visit being recorded, or '' before one starts and after it ends. */
  visitor(): string;
  start(visitorId: string, more?: Record<string, unknown>): void;
  add(visitorId: string, kind: string, data: Record<string, unknown>): void;
  end(visitorId: string): void;
  /** Resolves when everything added so far is on disk. */
  flushed(): Promise<void>;
}

/** A recorder for one session. The file is written whole to a temp name and renamed, after every event. */
export function createRecorder(world: World): Recorder {
  const file = join(world.dataDir, REPLAY_FILE);
  let visitor = '';
  let done = false;
  let t0 = 0;
  let replay: Replay | null = null;
  let lastLine = '';
  let chain: Promise<void> = Promise.resolve();
  const write = (): void => {
    if (!replay) return;
    const text = JSON.stringify(replay);
    chain = chain.then(async () => {
      await mkdir(world.dataDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, text);
      await rename(tmp, file);
    }).catch(() => undefined);
  };
  const push = (kind: string, data: Record<string, unknown>): void => {
    if (!replay) return;
    replay.events.push({ ...(scrub(data, visitor) as Record<string, unknown>), t: Date.now() - t0, kind });
    write();
  };
  return {
    visitor: () => (done ? '' : visitor),
    start(visitorId, more = {}) {
      if (visitor !== '' || done || visitorId === '') return;
      visitor = visitorId;
      t0 = Date.now();
      replay = { recorded_at: world.now(), where: world.where, ended: false, events: [] };
      push('start', more);
    },
    add(visitorId, kind, data) {
      if (done || visitor === '' || visitorId !== visitor) return;
      if (kind === 'line') {
        // The page asks for the line every few seconds; a snapshot that says nothing new is not kept twice.
        const same = JSON.stringify(data);
        if (same === lastLine) return;
        lastLine = same;
      }
      push(kind, data);
    },
    end(visitorId) {
      if (done || visitor === '' || visitorId !== visitor || !replay) return;
      replay.ended = true;
      push('end', {});
      done = true;
    },
    flushed: () => chain,
  };
}

const recorders = new WeakMap<World, Recorder>();
/** The recorder of a Line started with SANDPIT_RECORD=1, or null. */
export function recorderOf(world: World): Recorder | null {
  return recorders.get(world) ?? null;
}

/** Reads a stream of `data:` events as they pass and hands each one on. */
async function readEvents(body: ReadableStream<Uint8Array>, each: (event: Record<string, unknown>) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const take = (part: string): void => {
    const data = part.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
    if (data === '') return;
    try {
      const ev: unknown = JSON.parse(data);
      if (ev && typeof ev === 'object' && !Array.isArray(ev)) each(ev as Record<string, unknown>);
    } catch { /* a broken event is skipped */ }
  };
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let cut = buffer.indexOf('\n\n');
    while (cut >= 0) { take(buffer.slice(0, cut)); buffer = buffer.slice(cut + 2); cut = buffer.indexOf('\n\n'); }
  }
  if (buffer.trim() !== '') take(buffer);
}

/**
 * Hooks recording into the app. Call it before the routes are registered.
 * Without SANDPIT_RECORD=1 it does nothing at all.
 */
export function recordRoutes(app: Hono, world: World): void {
  if (world.env.SANDPIT_RECORD !== '1') return;
  const recorder = createRecorder(world);
  recorders.set(world, recorder);
  // The event feed is recorded too: the steps of this visit on its own guest machine, as a guest would see them.
  let seen: { fork: string; since: string } | null = null;
  world.events.subscribe((ev) => {
    const who = recorder.visitor();
    if (who === '' || !seen || !mayShowEvent(ev, { kind: 'guest', fork: seen.fork, since: seen.since })) return;
    recorder.add(who, 'hood', { hood: { kind: ev.kind, label: HOOD_LABELS[ev.kind], sprite: ev.sprite, dotId: ev.dotId, run: ev.run, phase: ev.phase, ms: ev.ms, ok: ev.ok, text: ev.text, data: ev.data } });
  });
  const answer = async (res: Response): Promise<Record<string, unknown> | null> => {
    try {
      const v: unknown = await res.clone().json();
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  app.use('/api/*', async (c, next) => {
    const route = `${c.req.method} ${c.req.path}`;
    const kind = KEPT[route];
    const isSay = route === 'POST /api/say';
    const isStart = route === 'POST /api/try/start';
    const isEnd = route === 'POST /api/try/end';
    if (!kind && !isSay && !isStart && !isEnd) { await next(); return; }
    // Whose request this is. The id is used to pick the session and is never written.
    let who = c.req.query('scope') ?? '';
    if (c.req.method === 'POST') {
      try {
        const b = (await c.req.json()) as Record<string, unknown> | null;
        if (b && typeof b === 'object') who = typeof b.scope === 'string' ? b.scope : typeof b.visitorId === 'string' ? b.visitorId : who;
      } catch { /* no body */ }
    }
    if (isEnd && who === '') who = /(?:^|; )sandpit_visitor=([0-9a-f]{32})/u.exec(c.req.header('cookie') ?? '')?.[1] ?? '';
    await next();
    const res = c.res;
    if (isStart) {
      const got = res.ok ? await answer(res) : null;
      if (got && typeof got.visitorId === 'string' && typeof got.fork === 'string' && got.fork !== '') {
        if (recorder.visitor() === '') seen = { fork: got.fork, since: world.db.visitor(got.visitorId)?.startedAt ?? world.now() };
        recorder.start(got.visitorId, { fork: got.fork, state: got.state, left: got.left });
      }
      return;
    }
    if (who === '' || who !== recorder.visitor()) return;
    if (isEnd) { if (res.ok) recorder.end(who); return; }
    if (isSay) {
      if (!res.ok || !res.body) return;
      const [toReader, toFile] = res.body.tee();
      c.res = new Response(toReader, { status: res.status, headers: res.headers });
      void readEvents(toFile, (event) => recorder.add(who, 'say', { event })).catch(() => undefined);
      return;
    }
    const got = await answer(res);
    if (!got) return;
    if (!res.ok) { recorder.add(who, `${kind}-refused`, { status: res.status, error: got.error, childText: got.childText }); return; }
    if (kind === 'line') recorder.add(who, kind, { line: got });
    else if (kind === 'terminal') recorder.add(who, kind, { terminal: { mine: got.mine, twin: got.twin } });
    else if (kind === 'move') recorder.add(who, kind, { receipt: got });
    else if (kind === 'wreck') {
      const term = got.terminal as { mine?: { before?: string; after?: string }; twin?: { before?: string; after?: string } | null } | undefined;
      recorder.add(who, kind, { wreck: got.wreck, steps: got.steps, verdict: got.verdict, twinBusy: got.twinBusy, before: { mine: term?.mine?.before, twin: term?.twin?.before ?? null }, terminal: { mine: term?.mine?.after, twin: term?.twin?.after ?? null } });
    } else recorder.add(who, kind as string, { result: got });
  });
}
