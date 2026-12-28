import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConnectorError, createLocalFolder } from '../src/index.js';
import { calls, tempDir } from './helpers.js';

const html = (s: string) => new TextEncoder().encode(`<!doctype html><title>${s}</title>`);

function setup() {
  const dir = join(tempDir(), 'family-folder');
  const c = calls();
  return { dir, calls: c.list, folder: createLocalFolder({ dir, onCall: c.onCall, now: () => Date.parse('2026-12-29T10:14:00Z') }) };
}

describe('local folder', () => {
  it('mode is stand-in', async () => {
    expect(await setup().folder.mode()).toBe('stand-in');
  });

  it('files each dot as <game>/v<nnn>-<dotId>.html in filing order', async () => {
    const s = setup();
    const a = await s.folder.fileDot('Cat Dash', 7, 'make the cat purple', html('one'));
    const b = await s.folder.fileDot('Cat Dash', 9, 'make the sky pink', html('two'));
    expect(a).toMatchObject({ fileId: 'Cat Dash/v001-7.html', name: 'v001-7.html', version: 1, bytes: html('one').length });
    expect(b).toMatchObject({ fileId: 'Cat Dash/v002-9.html', name: 'v002-9.html', version: 2 });
    expect(readFileSync(join(s.dir, 'Cat Dash', 'v002-9.html'), 'utf8')).toContain('two');
    expect(new Date(a.at).toISOString()).toBe(a.at);
    expect(a.ms).toBeGreaterThanOrEqual(0);
  });

  it('filing the same dot again overwrites its file and keeps its number', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 7, 'a', html('one'));
    await s.folder.fileDot('Cat Dash', 9, 'b', html('two'));
    const again = await s.folder.fileDot('Cat Dash', 7, 'a', html('one, again'));
    expect(again).toMatchObject({ name: 'v001-7.html', version: 1, bytes: html('one, again').length });
    expect(await s.folder.listVersions('Cat Dash')).toHaveLength(2);
  });

  it('listVersions returns the versions oldest first; another game is separate', async () => {
    const s = setup();
    for (let i = 1; i <= 12; i++) await s.folder.fileDot('Cat Dash', 100 + i, `s${i}`, html(`${i}`));
    await s.folder.fileDot('Space: Run', 1, 'x', html('x'));
    const list = await s.folder.listVersions('Cat Dash');
    expect(list.map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(list[9]).toMatchObject({ fileId: 'Cat Dash/v010-110.html', name: 'v010-110.html' });
    expect((await s.folder.listVersions('Space: Run')).map((v) => v.fileId)).toEqual(['Space- Run/v001-1.html']);
    expect(await s.folder.listVersions('Nothing')).toEqual([]);
  });

  it('a version deleted by hand is gone from the list', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 1, 'a', html('one'));
    await s.folder.fileDot('Cat Dash', 2, 'b', html('two'));
    rmSync(join(s.dir, 'Cat Dash', 'v001-1.html'));
    expect((await s.folder.listVersions('Cat Dash')).map((v) => v.version)).toEqual([2]);
  });

  it('keeps notes.txt, which is not listed as a version', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 1, 'make the cat purple', html('one'));
    await s.folder.fileDot('Cat Dash', 2, 'make the sky pink', html('two'));
    expect(readFileSync(join(s.dir, 'Cat Dash', 'notes.txt'), 'utf8')).toBe('v001  2026-12-29 10:14  make the cat purple\nv002  2026-12-29 10:14  make the sky pink\n');
    expect(await s.folder.listVersions('Cat Dash')).toHaveLength(2);
  });

  it('listDrawings shows files dropped into Drawings, and makes the folder', async () => {
    const s = setup();
    expect(await s.folder.listDrawings()).toEqual([]);
    expect(existsSync(join(s.dir, 'Drawings'))).toBe(true);
    writeFileSync(join(s.dir, 'Drawings', 'sample-dragon.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    mkdirSync(join(s.dir, 'Drawings', 'a-folder'));
    const list = await s.folder.listDrawings();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ fileId: 'Drawings/sample-dragon.png', name: 'sample-dragon.png', bytes: 7 });
    expect(await s.folder.download('Drawings/sample-dragon.png')).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  });

  it('download returns a filed version, and a missing file is a 404 error', async () => {
    const s = setup();
    const filed = await s.folder.fileDot('Cat Dash', 1, 'a', html('one'));
    expect(await s.folder.download(filed.fileId)).toEqual(html('one'));
    const err = await s.folder.download('Cat Dash/v099-9.html').catch((e) => e);
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err.status).toBe(404);
  });

  it('download refuses a path outside the folder', async () => {
    const s = setup();
    writeFileSync(join(s.dir, '..', 'secret.txt'), 'x');
    await expect(s.folder.download('../secret.txt')).rejects.toMatchObject({ status: 400 });
    await expect(s.folder.download('/etc/hostname')).rejects.toMatchObject({ status: 400 });
  });

  it('putCard and archiveDot write under Cards and Archive', async () => {
    const s = setup();
    const card = await s.folder.putCard('Cat Dash 2026-12-28.html', html('card'), 'text/html');
    const arc = await s.folder.archiveDot('Cat/Dash', 12, new Uint8Array([0x1f, 0x8b, 1]));
    expect(card).toMatchObject({ fileId: 'Cards/Cat Dash 2026-12-28.html', version: 1 });
    expect(arc).toMatchObject({ fileId: 'Archive/Cat-Dash-d12.tar.gz', name: 'Cat-Dash-d12.tar.gz', bytes: 3 });
    expect(await s.folder.download(arc.fileId)).toEqual(new Uint8Array([0x1f, 0x8b, 1]));
  });

  it('reports each call as a stand-in', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 1, 'a', html('one'));
    await s.folder.listVersions('Cat Dash');
    expect(s.calls).toEqual([
      { provider: 'box', op: 'file-dot', status: 200, ms: 0, standIn: true },
      { provider: 'box', op: 'list-versions', status: 200, ms: 0, standIn: true },
    ]);
  });
});
