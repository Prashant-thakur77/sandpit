// The family folder and memory on a real local Line: filed versions read live, "not filed yet",
// a drawing from the folder put into the game, a dot brought back as files when its save is gone,
// and memory hits that say whether they are ahead of where the game is.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createOpsLimiter, line } from '@sandpit/core';
import type { Game } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanTemp, dotOf, get, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

const PIT = 'pit-sample';
// A 1 by 1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const VISITOR = `sandpit_visitor=${'12'.repeat(16)}`;

let t: TestLine;
let folderDown = false;
const ids: Record<string, number> = {};

const json = async (res: Response): Promise<Record<string, unknown>> => (await res.json()) as Record<string, unknown>;
async function change(text: string): Promise<number> {
  const dot = dotOf(await sayEvents(t.app, { scope: 'me', text }));
  expect(dot.works).toBe(true);
  await t.world.idle();
  return dot.id;
}
async function game(): Promise<Game> {
  return (await t.world.pit.state(PIT)).game as Game;
}
async function sha(): Promise<string | undefined> {
  return (await t.world.pit.state(PIT)).files.find((f) => f.path === 'game.json')?.sha256;
}
const folder = async () => json(await get(t.app, '/api/folder?scope=me'));

beforeAll(async () => {
  t = await makeLine('folder', {
    needMb: 500,
    limiter: createOpsLimiter({ max: 500 }),
    wrapConnectors: (c) => ({
      ...c,
      folder: { ...c.folder, mode: () => c.folder.mode(), listVersions: (g) => c.folder.listVersions(g), listDrawings: () => c.folder.listDrawings(), download: (id, v) => c.folder.download(id, v),
        putCard: (n, b, m) => c.folder.putCard(n, b, m), archiveDot: (g, d, b) => c.folder.archiveDot(g, d, b),
        fileDot: (g, d, s, p) => (folderDown ? Promise.reject(new Error('the folder did not answer')) : c.folder.fileDot(g, d, s, p)) },
    }),
  });
}, 420_000);

afterAll(async () => {
  await t.close();
  cleanTemp();
});

describe('the family folder', () => {
  it('lists each filed version beside its dot, and the counts add up', async () => {
    ids.faster = await change('make the cat faster');
    ids.green = await change('make the cat green');
    const view = await folder();
    expect(view).toMatchObject({ standIn: true, workingDots: 3, inFolder: 2, missing: [], countsMatch: true, dots: 3 });
    const versions = view.versions as { dotId: number; sentence: string; version: number; bytes: number; color: string }[];
    expect(versions.map((v) => v.dotId).sort()).toEqual([ids.faster, ids.green]);
    expect(versions.find((v) => v.dotId === ids.green)).toMatchObject({ sentence: 'make the cat green' });
    expect(versions.every((v) => v.bytes > 1000)).toBe(true);
    // The start dot was never filed: it is named, not hidden.
    expect(view.notFiledYet).toHaveLength(1);
    expect(view.notFiled).toEqual(view.notFiledYet);
    expect(typeof view.readMs).toBe('number');
  });

  it('says "not filed yet" for a dot the folder did not take, and still counts it', async () => {
    folderDown = true;
    ids.bigger = await change('make the cat bigger');
    folderDown = false;
    const view = await folder();
    expect(view.notFiledYet).toContain(ids.bigger);
    expect(view).toMatchObject({ workingDots: 4, inFolder: 2, countsMatch: true });
    expect(t.world.db.dot(ids.bigger ?? 0)).toMatchObject({ folderFileId: null, works: true });
    expect(await json(await get(t.app, `/api/dot/${ids.bigger}`))).toMatchObject({ filing: { folder: { ok: false } } });
  });

  it('is not shown to a guest asking for the child\'s scope', async () => {
    expect((await get(t.app, '/api/folder?scope=me', VISITOR)).status).toBe(403);
  });
});

describe('a drawing from the folder', () => {
  it('says so when the folder has no drawing', async () => {
    const events = await sayEvents(t.app, { scope: 'me', text: 'use my drawing for the cat' });
    expect(events.find((e) => e.type === 'sorted')).toMatchObject({ as: 'drawing' });
    expect(events.find((e) => e.type === 'error')).toEqual({ type: 'error', childText: line('drawing-none') });
    expect(events.some((e) => e.type === 'dot')).toBe(false);
  });

  it('refuses a file that is not a picture and leaves the game as it was', async () => {
    const dir = join(t.dataDir, 'family-folder', 'Drawings');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'notes.png'), 'this is not a picture');
    const before = await sha();
    const saves = (await t.world.driver.listCheckpoints(PIT)).length;
    const events = await sayEvents(t.app, { scope: 'me', text: 'use my drawing for the cat' });
    expect(events.find((e) => e.type === 'error')).toEqual({ type: 'error', childText: line('drawing-not-image') });
    expect(await sha()).toBe(before);
    expect((await t.world.driver.listCheckpoints(PIT)).length).toBe(saves);
  });

  it('puts the newest drawing on the hero as a new dot, with the picture inside the project', async () => {
    const dir = join(t.dataDir, 'family-folder', 'Drawings');
    await new Promise((r) => setTimeout(r, 30));
    writeFileSync(join(dir, 'My Dragon.png'), PNG);
    const events = await sayEvents(t.app, { scope: 'me', text: 'use my drawing for the cat' });
    const steps = events.filter((e) => e.type === 'step').map((e) => (e.type === 'step' ? e.text : ''));
    expect(steps).toEqual(expect.arrayContaining([line('drawing-getting'), line('drawing-putting'), line('drawing-done')]));
    const dot = dotOf(events);
    ids.drawing = dot.id;
    expect(dot).toMatchObject({ works: true });
    expect(t.world.db.dot(dot.id)).toMatchObject({ kind: 'drawing', works: true });
    const now = await game();
    expect(now.hero).toMatchObject({ shape: 'drawing', drawing: `drawings/my-dragon-${dot.id}.png` });
    const stored = await t.world.pit.getFile(PIT, `drawings/my-dragon-${dot.id}.png`);
    expect(stored && Buffer.from(stored).equals(PNG)).toBe(true);
    await t.world.idle();
    const view = await folder();
    expect(view.drawings).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'My Dragon.png', used: true, usedByDot: dot.id })]));
    expect((view.versions as { dotId: number }[]).map((v) => v.dotId)).toContain(dot.id);
    expect((await json(await get(t.app, `/api/dot/${dot.id}`))).drawing).toMatchObject({ name: 'My Dragon.png', width: 1, height: 1 });
  });

  it('asks before using the same drawing twice', async () => {
    const events = await sayEvents(t.app, { scope: 'me', text: 'use my drawing for the cat' });
    expect(events.some((e) => e.type === 'dot')).toBe(false);
    expect(events.find((e) => e.type === 'review')).toMatchObject({ question: line('drawing-used') });
    const no = await sayEvents(t.app, { scope: 'me', text: 'no' });
    expect(no.some((e) => e.type === 'dot')).toBe(false);
  });
});

describe('a dot whose save is gone', () => {
  it('comes back as files from the family folder, as a new dot', async () => {
    const want = ids.green ?? 0;
    const wantSha = t.world.db.kvGet(`sha:${want}`);
    expect(t.world.db.dot(want)?.folderFileId).not.toBeNull();
    await t.world.driver.deleteCheckpoint(PIT, `d${want}`);
    const before = t.world.db.dotsOf([t.world.db.gameByAlias('sample')?.id ?? 0]).length;
    const res = await post(t.app, '/api/move', { scope: 'me', toDot: want, how: 'pull' });
    expect(res.status).toBe(200);
    const receipt = await json(res);
    expect(receipt).toMatchObject({ scope: 'files', verdict: { works: true } });
    const dots = t.world.db.dotsOf([t.world.db.gameByAlias('sample')?.id ?? 0]);
    expect(dots.length).toBe(before + 1);
    const made = dots.at(-1);
    expect(made).toMatchObject({ kind: 'carry', works: true, summary: line('folder-from') });
    expect(receipt.toDot).toBe(made?.id);
    expect(await sha()).toBe(wantSha);
    expect((await game()).hero.shape).not.toBe('drawing');
  });

  it('is too old when it was never filed', async () => {
    const want = ids.bigger ?? 0;
    await t.world.driver.deleteCheckpoint(PIT, `d${want}`);
    const res = await post(t.app, '/api/move', { scope: 'me', toDot: want, how: 'pull' });
    expect(res.status).toBe(410);
    expect(await json(res)).toMatchObject({ error: 'too-old', childText: line('too-old') });
  });
});

describe('memory', () => {
  it('marks each hit with what was said there and whether it is ahead of the game', async () => {
    const back = await post(t.app, '/api/move', { scope: 'me', toDot: ids.faster, how: 'pull' });
    expect(back.status).toBe(200);
    const found = await json(await get(t.app, `/api/memory?scope=me&q=${encodeURIComponent('the drawing')}`));
    const hits = found.hits as { dotId: number; sentence: string; isAhead: boolean; works: boolean }[];
    const hit = hits.find((h) => h.dotId === ids.drawing);
    expect(hit).toMatchObject({ sentence: 'use my drawing for the cat', isAhead: true, works: true });
    expect(hits.every((h) => typeof h.isAhead === 'boolean' && h.sentence !== '')).toBe(true);
    expect(hits.find((h) => h.dotId === ids.faster)).toBeUndefined();
    expect((await get(t.app, '/api/memory?scope=me&q=cat', VISITOR)).status).toBe(403);
  });
});
