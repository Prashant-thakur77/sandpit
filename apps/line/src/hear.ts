// Hearing and speaking. A clip is held in memory for one call and then dropped: this file has no
// way to write a file, and nothing here puts audio into the database or a log.
// Source: hackathon/specs/hearing.md. The decisions are in packages/core.
import type { Context, Hono } from 'hono';
import {
  HEAR_MAX_BYTES, HEAR_PER_MINUTE, SPEAK_PER_MINUTE, acceptWord, clipRefusal, cutForSpeech, filterOk, line, sampleNotebook, selectKeyterms, shouldPause,
} from '@sandpit/core';
import type { Game, WordRow } from '@sandpit/core';
import { readGame } from './scope.js';
import type { Scope } from './scope.js';
import { underRate, wasSent } from './spoken.js';
import type { World } from './world.js';

export interface Helpers {
  scopeOf(c: Context, name: string | undefined): Scope | Response;
  body(c: Context): Promise<Record<string, unknown>>;
  visitorOf(c: Context): string;
}

const SPOKEN_CACHE = 40;

export function hearRoutes(app: Hono, world: World, h: Helpers): void {
  /** A guest's fixed words, kept for the visit in memory and never in the Notebook. */
  const guestWords = new Map<string, string[]>();
  const spoken = new Map<string, { audio: Uint8Array; mime: string }>();

  const wordsFor = (s: Scope): WordRow[] => {
    if (!s.visitor) return world.db.wordRows();
    const at = world.now();
    const sample = sampleNotebook().words.map((w) => ({ word: w.word, source: 'sample' as const, createdAt: at, crossedAt: null }));
    return [...sample, ...(guestWords.get(s.visitor.id) ?? []).map((word) => ({ word, source: 'sample' as const, createdAt: at, crossedAt: null }))];
  };

  app.post('/api/hear', async (c) => {
    const s = h.scopeOf(c, c.req.query('scope'));
    if (s instanceof Response) return s;
    const mime = c.req.header('content-type') ?? '';
    const declared = Number(c.req.header('content-length') ?? '0');
    const early = clipRefusal(mime, Number.isFinite(declared) ? declared : 0);
    if (early === 'not-audio') return c.json({ error: 'not-audio', childText: line('hear-missed') }, 415);
    if (early === 'too-big') return c.json({ error: 'too-big', childText: line('hear-short') }, 413);
    if (!underRate(world, `hear:${s.scope}`, HEAR_PER_MINUTE)) return c.json({ error: 'slow-down', childText: line('hear-slow-down') }, 429);
    const clip = new Uint8Array(await c.req.arrayBuffer());
    if (clip.byteLength === 0) return c.json({ error: 'not-audio', childText: line('hear-missed') }, 415);
    if (clipRefusal(mime, clip.byteLength) === 'too-big') return c.json({ error: 'too-big', childText: line('hear-short') }, 413);
    const { game } = await readGame(world, s.sprite).catch(() => ({ game: null }));
    const terms = selectKeyterms(wordsFor(s), (game as Game | null) ?? null, filterOk).terms;
    try {
      const heard = await world.connectors.hearing.listen(clip, mime, terms);
      if (!heard) return c.json({ text: '', words: [], keytermsSent: [], ms: 0, standIn: true, childText: line('hear-stand-in') });
      return c.json({ text: heard.text, words: heard.words, keytermsSent: heard.keytermsSent, ms: heard.ms, standIn: heard.standIn, pause: shouldPause(heard.words) });
    } catch {
      return c.json({ error: 'hearing-failed', childText: line('hear-missed') }, 502);
    }
  });

  app.post('/api/speak', async (c) => {
    const b = await h.body(c);
    const s = h.scopeOf(c, typeof b.scope === 'string' ? b.scope : undefined);
    if (s instanceof Response) return s;
    const text = typeof b.text === 'string' ? b.text : '';
    // Only a line this server sent to this scope is read aloud: the route is not a general voice.
    if (text === '' || !wasSent(world, s.scope, text)) return c.json({ error: 'not-mine', childText: line('hear-missed') }, 403);
    if (!underRate(world, `speak:${s.scope}`, SPEAK_PER_MINUTE)) return c.json({ error: 'slow-down', childText: line('hear-slow-down') }, 429);
    const say = cutForSpeech(text);
    let out = spoken.get(say) ?? null;
    if (!out) {
      try { out = await world.connectors.hearing.speak(say); } catch { out = null; }
      if (out) {
        spoken.set(say, out);
        if (spoken.size > SPOKEN_CACHE) spoken.delete(spoken.keys().next().value as string);
      }
    }
    if (!out) return new Response(null, { status: 204 });
    return new Response(out.audio, { status: 200, headers: { 'content-type': out.mime, 'cache-control': 'no-store' } });
  });

  app.post('/api/words/fix', async (c) => {
    const b = await h.body(c);
    const visitorId = h.visitorOf(c);
    const right = typeof b.right === 'string' ? b.right : '';
    const wrong = typeof b.wrong === 'string' ? b.wrong.slice(0, 80) : '';
    const existing = visitorId !== '' ? guestWords.get(visitorId) ?? [] : world.db.wordRows().filter((w) => w.crossedAt === null).map((w) => w.word);
    const got = acceptWord(right, existing, filterOk);
    if (!got.ok) {
      const childText = got.why === 'too-long' ? line('word-too-long') : got.why === 'filter' ? line('filter-refused') : line('word-bad-chars');
      return c.json({ ok: false, why: got.why, childText });
    }
    if (visitorId !== '') {
      // A guest's word lasts for the visit and goes nowhere else.
      if (got.isNew) guestWords.set(visitorId, [...existing, got.word].slice(-20));
      if (guestWords.size > 200) guestWords.delete(guestWords.keys().next().value as string);
      return c.json({ ok: true, word: got.word, wrong, isNew: got.isNew, sample: true });
    }
    world.db.insertWord(got.word, 'fixed', world.now());
    return c.json({ ok: true, word: got.word, wrong, isNew: got.isNew, sample: false });
  });
}
