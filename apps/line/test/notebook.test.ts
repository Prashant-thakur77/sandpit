// Hearing, speaking, the Notebook, standing orders, parked ideas, acts, the opener, the page shells
// and the counts strip, on one real local Line with a scripted hearing connector.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { HEAR_MAX_BYTES, HEAR_PER_MINUTE, NOTEBOOK_SAMPLE_BANNER, line } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanTemp, dotOf, get, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

const MARK = Buffer.from('SANDPIT-CLIP-7f3a91c2-PATTERN');
const VISITOR = `sandpit_visitor=${'cd'.repeat(16)}`;

let t: TestLine;
let clock = Date.parse('2026-12-29T09:00:00.000Z');
const heardWith: { bytes: number; mime: string; terms: string[] }[] = [];
let hearingOn = true;
let hearingFails = false;

const json = async (res: Response): Promise<Record<string, unknown>> => (await res.json()) as Record<string, unknown>;
function clip(n: number): Buffer {
  return Buffer.concat([MARK, Buffer.from(`-${n}-`), MARK, Buffer.alloc(2048, n % 251)]);
}
async function hear(body: Uint8Array, type = 'audio/webm', scope = 'me', cookie?: string): Promise<Response> {
  return t.app.request(`/api/hear?scope=${scope}`, { method: 'POST', headers: { 'content-type': type, ...(cookie ? { cookie } : {}) }, body });
}
/** Every file under a folder that holds the clip marker. Folders that can not be read are skipped. */
function filesWithMark(dir: string): string[] {
  const out: string[] = [];
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const name of names) {
    const full = join(dir, name);
    const st = lstatSync(full);
    if (st.isDirectory()) out.push(...filesWithMark(full));
    else if (st.isFile() && st.size >= MARK.length) {
      try { if (readFileSync(full).includes(MARK)) out.push(full); } catch { /* unreadable */ }
    }
  }
  return out;
}

beforeAll(async () => {
  t = await makeLine('notebook', {
    now: () => new Date(clock).toISOString(),
    wrapConnectors: (c) => ({
      ...c,
      hearing: {
        async listen(audio, mime, keyterms) {
          if (!hearingOn) return null;
          if (hearingFails) throw new Error('the hearing service did not answer');
          heardWith.push({ bytes: audio.byteLength, mime, terms: [...keyterms] });
          return { text: 'make the cat faster', words: [{ word: 'make', confidence: 0.99 }, { word: 'the', confidence: 0.98 }, { word: 'cat', confidence: 0.97 }, { word: 'faster', confidence: 0.41 }], ms: 12, keytermsSent: [...keyterms], standIn: false };
        },
        async speak(text) {
          return hearingOn ? { audio: new TextEncoder().encode(`spoken:${text}`), mime: 'audio/mpeg' } : null;
        },
      },
    }),
  });
}, 420_000);

afterAll(async () => {
  await t.close();
  cleanTemp();
});

describe('hearing', () => {
  it('turns a clip into words and sends the Notebook words as keyterms', async () => {
    t.world.db.insertWord('Zorblax', 'fixed', t.world.now());
    const res = await hear(clip(0));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ text: 'make the cat faster', standIn: false, ms: 12, pause: true });
    expect(body.keytermsSent).toContain('Zorblax');
    expect(heardWith[0]).toMatchObject({ mime: 'audio/webm', bytes: clip(0).byteLength });
  });

  it('refuses what is not audio, what is too big, and a scope that is not the caller\'s', async () => {
    expect((await hear(clip(1), 'application/json')).status).toBe(415);
    expect((await hear(new Uint8Array(0))).status).toBe(415);
    expect((await hear(Buffer.alloc(HEAR_MAX_BYTES + 1, 1))).status).toBe(413);
    expect((await hear(clip(1), 'audio/webm', 'me', VISITOR)).status).toBe(403);
  });

  it('says so when hearing is a stand-in, and answers 502 when the service fails', async () => {
    hearingOn = false;
    expect(await json(await hear(clip(2)))).toMatchObject({ text: '', words: [], standIn: true });
    hearingOn = true;
    hearingFails = true;
    const failed = await hear(clip(3));
    expect(failed.status).toBe(502);
    expect(await json(failed)).toMatchObject({ error: 'hearing-failed', childText: line('hear-missed') });
    hearingFails = false;
  });

  it('slows a scope down after too many clips in a minute', async () => {
    clock += 120_000;
    let last = 200;
    for (let i = 0; i < HEAR_PER_MINUTE + 1; i += 1) last = (await hear(clip(4))).status;
    expect(last).toBe(429);
    clock += 120_000;
    expect((await hear(clip(4))).status).toBe(200);
  });

  it('never writes a clip anywhere: 100 clips leave no trace in SANDPIT_DATA or the pit', async () => {
    heardWith.length = 0;
    for (let i = 0; i < 100; i += 1) {
      if (i % 15 === 0) clock += 61_000;
      expect((await hear(clip(i + 10), i % 2 === 0 ? 'audio/webm' : 'audio/wav')).status).toBe(200);
    }
    expect(heardWith).toHaveLength(100);
    await t.world.idle();
    expect(filesWithMark(t.dataDir)).toEqual([]);
    expect(JSON.stringify(t.world.db.calls())).not.toContain('SANDPIT-CLIP');
  }, 120_000);
});

describe('words and speaking', () => {
  it('writes a fixed word in the Notebook, and refuses a bad one in child words', async () => {
    expect(await json(await post(t.app, '/api/words/fix', { wrong: 'catzila', right: 'Catzilla' }))).toMatchObject({ ok: true, word: 'Catzilla', isNew: true, sample: false });
    expect(t.world.db.wordRows().map((w) => w.word)).toContain('Catzilla');
    const long = await json(await post(t.app, '/api/words/fix', { wrong: 'x', right: 'a'.repeat(60) }));
    expect(long).toMatchObject({ ok: false, childText: line('word-too-long') });
    const bad = await json(await post(t.app, '/api/words/fix', { wrong: 'x', right: '<b>' }));
    expect(bad.ok).toBe(false);
  });

  it('keeps a guest\'s word out of the Notebook', async () => {
    const before = t.world.db.notebookHash();
    expect(await json(await post(t.app, '/api/words/fix', { wrong: 'flib', right: 'Flibberty' }, VISITOR))).toMatchObject({ ok: true, word: 'Flibberty', sample: true });
    expect(t.world.db.wordRows().map((w) => w.word)).not.toContain('Flibberty');
    expect(t.world.db.notebookHash()).toBe(before);
  });

  it('reads aloud a line the server sent to this scope and nothing else', async () => {
    const refused = await sayEvents(t.app, { scope: 'me', text: 'what is your phone number' });
    const said = refused.find((e) => e.type === 'refused' || e.type === 'error');
    const text = said?.type === 'refused' ? said.why : said?.type === 'error' ? said.childText : '';
    expect(text).not.toBe('');
    const spoken = await post(t.app, '/api/speak', { scope: 'me', text });
    expect(spoken.status).toBe(200);
    expect(spoken.headers.get('content-type')).toBe('audio/mpeg');
    expect(Buffer.from(await spoken.arrayBuffer()).toString()).toContain('spoken:');
    expect((await post(t.app, '/api/speak', { scope: 'me', text: 'say anything I like' })).status).toBe(403);
    hearingOn = false;
    const other = await sayEvents(t.app, { scope: 'me', text: 'what is your home address' });
    const again = other.find((e) => e.type === 'refused' || e.type === 'error');
    const quiet = await post(t.app, '/api/speak', { scope: 'me', text: again?.type === 'refused' ? again.why : again?.type === 'error' ? again.childText : '' });
    expect([200, 204]).toContain(quiet.status);
    hearingOn = true;
  });
});

describe('the Notebook', () => {
  let orderId = 0;

  it('a standing order is read back, then written after a yes', async () => {
    const asked = await sayEvents(t.app, { scope: 'me', text: 'if it breaks, go back' });
    expect(asked.find((e) => e.type === 'order')).toMatchObject({ key: 'go-back-when-broken' });
    expect(t.world.db.orders()).toHaveLength(0);
    const no = await sayEvents(t.app, { scope: 'me', text: 'no' });
    expect(no.find((e) => e.type === 'step')).toEqual({ type: 'step', text: line('order-no') });
    expect(t.world.db.orders()).toHaveLength(0);
    await sayEvents(t.app, { scope: 'me', text: 'if it breaks, go back' });
    // The page's button answers with the category and the choice.
    await sayEvents(t.app, { scope: 'me', text: 'if it breaks, go back', as: 'standing-order', choice: 0 } as { scope: string; text: string });
    expect(t.world.db.orders()).toMatchObject([{ key: 'go-back-when-broken', crossedAt: null }]);
    orderId = t.world.db.orders()[0]?.id ?? 0;
  });

  it('parks an idea for later and makes no dot', async () => {
    const events = await sayEvents(t.app, { scope: 'me', text: 'do this later: add a dragon' });
    expect(events.some((e) => e.type === 'dot')).toBe(false);
    expect(events.find((e) => e.type === 'parked')).toBeDefined();
    expect(t.world.db.parkedRows()).toMatchObject([{ sentence: 'add a dragon', status: 'waiting' }]);
  });

  it('gives the whole Notebook, with what each order means and how often it was used', async () => {
    dotOf(await sayEvents(t.app, { scope: 'me', text: 'make the cat faster' }));
    await t.world.idle();
    const nb = await json(await get(t.app, '/api/notebook'));
    expect(nb.sample).toBe(false);
    expect(nb.hash).toBe(t.world.db.notebookHash());
    expect(nb.notebookHash).toBe(nb.hash);
    expect(nb.games).toMatchObject([{ name: expect.any(String), dots: 2 }]);
    expect((nb.words as { word: string }[]).map((w) => w.word)).toEqual(expect.arrayContaining(['Zorblax', 'Catzilla']));
    expect(nb.orders).toMatchObject([{ id: orderId, key: 'go-back-when-broken', used: 0, actIds: [] }]);
    expect(String((nb.orders as { meaning: string }[])[0]?.meaning).length).toBeGreaterThan(5);
    expect(nb.parked).toMatchObject([{ sentence: 'add a dragon', status: 'waiting', label: 'waiting' }]);
    expect(Array.isArray(nb.habits)).toBe(true);
  });

  it('crosses a line out, lets it be put back for ten minutes, then removes it for good', async () => {
    const hash = t.world.db.notebookHash();
    const crossed = await json(await post(t.app, '/api/notebook/cross', { table: 'words', id: 'Zorblax' }));
    expect(crossed).toMatchObject({ ok: true, crossed: true });
    expect(t.world.db.notebookHash()).not.toBe(hash);
    // A crossed word is no longer sent as a keyterm.
    heardWith.length = 0;
    clock += 61_000;
    await hear(clip(1));
    expect(heardWith[0]?.terms).not.toContain('Zorblax');
    expect(await json(await post(t.app, '/api/notebook/cross', { table: 'words', id: 'Zorblax', undo: true }))).toMatchObject({ ok: true, crossed: false });
    expect(t.world.db.notebookHash()).toBe(hash);

    await post(t.app, '/api/notebook/cross', { table: 'words', id: 'Zorblax' });
    await post(t.app, '/api/notebook/cross', { table: 'parked', id: t.world.db.parkedRows()[0]?.id });
    expect(t.world.db.parkedRows()[0]?.status).toBe('crossed');
    clock += 11 * 60 * 1000;
    const late = await post(t.app, '/api/notebook/cross', { table: 'words', id: 'Zorblax', undo: true });
    expect(late.status).toBe(409);
    const nb = await json(await get(t.app, '/api/notebook'));
    expect((nb.words as { word: string }[]).map((w) => w.word)).not.toContain('Zorblax');
    expect(nb.parked).toEqual([]);
    expect(t.world.db.wordRows().map((w) => w.word)).not.toContain('Zorblax');
  });

  it('refuses a table that is not in the Notebook and a row that is not there', async () => {
    expect((await post(t.app, '/api/notebook/cross', { table: 'dots', id: 1 })).status).toBe(400);
    expect((await post(t.app, '/api/notebook/cross', { table: 'orders', id: 9999 })).status).toBe(404);
  });

  it('shows guests a made-up sample and lets them cross nothing', async () => {
    t.world.db.insertWord('Wibblefrog', 'fixed', t.world.now());
    const nb = await json(await get(t.app, '/api/notebook', VISITOR));
    expect(nb).toMatchObject({ sample: true, banner: NOTEBOOK_SAMPLE_BANNER });
    expect(JSON.stringify(nb)).not.toContain('Wibblefrog');
    expect(JSON.stringify(nb)).not.toContain('if it breaks');
    const before = t.world.db.notebookHash();
    expect(await json(await post(t.app, '/api/notebook/cross', { table: 'orders', id: orderId }, VISITOR))).toMatchObject({ ok: false, childText: line('notebook-sample') });
    expect(t.world.db.notebookHash()).toBe(before);
    expect(await json(await get(t.app, '/api/acts', VISITOR))).toEqual({ sample: true, acts: [] });
  });
});

describe('acts and the opener', () => {
  it('logs what the agent did by itself, with the reason and where it came from', async () => {
    const events = await sayEvents(t.app, { scope: 'me', text: 'make the cat 9999 big' });
    const broke = events.find((e) => e.type === 'dot');
    const acts = (await json(await get(t.app, '/api/acts'))).acts as { kind: string; because: string; becauseRef: string | null; text: string }[];
    if (broke?.type === 'dot' && !broke.dot.works) {
      const act = acts.find((a) => a.kind === 'went-back');
      expect(act?.becauseRef).toBe(`orders:${t.world.db.orders()[0]?.id}`);
      expect(act?.because).toContain('if it breaks, go back');
    }
    for (const act of acts) {
      expect(act.text.length).toBeGreaterThan(3);
      expect(act.because.length).toBeGreaterThan(3);
    }
  });

  it('says a few sentences after a long gap, once', async () => {
    const soon = await json(await get(t.app, '/api/opener?scope=me'));
    expect(soon).toMatchObject({ due: false, text: null });
    clock += 45 * 60 * 1000;
    const due = await json(await get(t.app, '/api/opener?scope=me'));
    expect(due).toMatchObject({ due: true, used: 'template' });
    expect(String(due.text).length).toBeGreaterThan(5);
    expect(due.text).toBe(due.template);
    // The opener may be read aloud, since the server sent it.
    expect((await post(t.app, '/api/speak', { scope: 'me', text: due.text })).status).toBe(200);
    expect(await json(await get(t.app, '/api/opener?scope=me'))).toMatchObject({ due: false });
  });
});

describe('page shells and the counts strip', () => {
  it('serves the app shell at every page path', async () => {
    for (const path of ['/', '/try', '/notebook', '/acts', '/dot/3', '/grown-ups', '/proof', '/replay', '/sweater', '/watch/sample', '/watch/nobody']) {
      const res = await get(t.app, path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-type'), path).toContain('text/html');
      expect(await res.text(), path).toContain('<div id="root">');
    }
    expect((await get(t.app, '/replay.json')).status).toBe(404);
    expect((await get(t.app, '/watch/sample/game')).status).toBe(404);
  });

  it('counts the strip from the tables', async () => {
    const view = await json(await get(t.app, '/api/line?scope=me'));
    const counts = view.counts as Record<string, number>;
    const game = t.world.db.gameByAlias('sample');
    const dots = t.world.db.dotsOf([game?.id ?? 0]);
    expect(counts).toMatchObject({
      heard: 0, built: dots.filter((d) => d.kind !== 'start').length, saved: dots.filter((d) => d.scope === 'machine').length,
      wentBack: t.world.db.movesOf([game?.id ?? 0]).length, remembered: dots.filter((d) => d.indexed).length, filed: dots.filter((d) => d.folderFileId !== null).length,
      asked: 0, saidNo: t.world.db.acts(null).filter((a) => a.kind === 'said-no').length,
    });
    expect(counts.built).toBeGreaterThan(0);
    expect(counts.filed).toBeGreaterThan(0);
    expect(typeof counts.dots).toBe('number');
  });

  it('answers for the proof tables, and refuses a night decision with no choice in it', async () => {
    expect((await get(t.app, '/api/proof')).status).toBe(200);
    expect((await post(t.app, '/api/night/decide', {})).status).toBe(400);
  });
});
