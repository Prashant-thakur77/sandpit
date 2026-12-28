import { describe, expect, it } from 'vitest';
import { BOX_SHAPES, ConnectorError, buildMultipart, createBoxFolder, createConnectors, createMemoryKv, detectMode, folderName, gatewayFetch, numberedName, type FolderKv } from '../src/index.js';
import { calls, fakeFetch, headerNames, noSleep, type Reply, type Seen } from './helpers.js';

const BASE = 'http://gw.test/v1/gateway';
const ROOT = `${BASE}/box/bx1/`;
const html = (s: string) => new TextEncoder().encode(`<!doctype html><title>${s}</title>`);
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1');

interface Part { name: string; filename?: string; type?: string; body: string }

/** Strict multipart parser: fails the test if the body is not well formed. */
function parseMultipart(req: Seen): Part[] {
  const m = /^multipart\/form-data; boundary=(.+)$/.exec(req.headers['content-type'] ?? '');
  if (!m) throw new Error('no multipart content type');
  const text = latin1(req.body as Uint8Array);
  const boundary = `--${m[1]}`;
  if (!text.startsWith(`${boundary}\r\n`)) throw new Error('body does not start with the boundary');
  if (!text.endsWith(`\r\n${boundary}--\r\n`)) throw new Error('body does not end with the closing boundary');
  const inner = text.slice(boundary.length + 2, text.length - (boundary.length + 6));
  return inner.split(`\r\n${boundary}\r\n`).map((chunk) => {
    const cut = chunk.indexOf('\r\n\r\n');
    if (cut < 0) throw new Error('part has no blank line');
    const head = chunk.slice(0, cut);
    return {
      name: /name="([^"]*)"/.exec(head)?.[1] ?? '',
      filename: /filename="([^"]*)"/.exec(head)?.[1],
      type: /content-type: (.+)/i.exec(head)?.[1],
      body: chunk.slice(cut + 4),
    };
  });
}

interface FakeFile { id: string; name: string; parent: string; versions: { id: string; body: string; at: string }[] }

/** A small in-memory Box: folders, files, versions. No delete route exists. */
function fakeBox(options: { versions?: 'kept' | 'forbidden' | 'none' } = {}) {
  const folders = new Map<string, { name: string; parent: string }>();
  const files = new Map<string, FakeFile>();
  let next = 100;
  let clock = Date.parse('2026-12-29T10:00:00Z');
  const tick = () => new Date((clock += 60_000)).toISOString();
  const entry = (f: FakeFile) => {
    const cur = f.versions.at(-1)!;
    return { id: f.id, type: 'file', name: f.name, size: cur.body.length, modified_at: cur.at, content_modified_at: cur.at, file_version: { id: cur.id } };
  };
  const handler = (req: Seen): Reply => {
    const path = req.url.slice(ROOT.length);
    let m: RegExpExecArray | null;
    if (req.method === 'POST' && path === 'folders') {
      const body = JSON.parse(req.body as string) as { name: string; parent: { id: string } };
      for (const [id, f] of folders) {
        if (f.name === body.name && f.parent === body.parent.id) return { status: 409, json: { code: 'item_name_in_use', context_info: { conflicts: [{ id, type: 'folder' }] } } };
      }
      const id = String(next++);
      folders.set(id, { name: body.name, parent: body.parent.id });
      return { status: 201, json: { id, type: 'folder', name: body.name } };
    }
    if (req.method === 'GET' && (m = /^folders\/(\w+)\/items\?/.exec(path))) {
      const parent = m[1]!;
      const entries = [
        ...[...folders].filter(([, f]) => f.parent === parent).map(([id, f]) => ({ id, type: 'folder', name: f.name })),
        ...[...files.values()].filter((f) => f.parent === parent).map(entry),
      ];
      return { json: { total_count: entries.length, entries } };
    }
    if (req.method === 'POST' && path === 'upload/files/content') {
      const parts = parseMultipart(req);
      const attrs = JSON.parse(parts[0]!.body) as { name: string; parent: { id: string } };
      const same = [...files.values()].find((f) => f.name === attrs.name && f.parent === attrs.parent.id);
      if (same) return { status: 409, json: { code: 'item_name_in_use', context_info: { conflicts: { id: same.id, type: 'file' } } } };
      const f: FakeFile = { id: String(next++), name: attrs.name, parent: attrs.parent.id, versions: [{ id: `v${next++}`, body: parts[1]!.body, at: tick() }] };
      files.set(f.id, f);
      return { status: 201, json: { total_count: 1, entries: [entry(f)] } };
    }
    if (req.method === 'POST' && (m = /^upload\/files\/(\w+)\/content$/.exec(path))) {
      const f = files.get(m[1]!);
      if (!f) return { status: 404, json: { code: 'not_found' } };
      const parts = parseMultipart(req);
      f.versions.push({ id: `v${next++}`, body: parts[1]!.body, at: tick() });
      return { status: 201, json: { total_count: 1, entries: [entry(f)] } };
    }
    if (req.method === 'GET' && (m = /^files\/(\w+)\/versions\?/.exec(path))) {
      const f = files.get(m[1]!);
      if (!f) return { status: 404, json: {} };
      if (options.versions === 'forbidden') return { status: 403, json: { code: 'access_denied_insufficient_permissions' } };
      const past = options.versions === 'none' ? [] : f.versions.slice(0, -1);
      // Newest first, as Box lists them, so the connector has to sort.
      return { json: { total_count: past.length, entries: [...past].reverse().map((v) => ({ id: v.id, size: v.body.length, created_at: v.at, modified_at: v.at })) } };
    }
    if (req.method === 'GET' && (m = /^files\/(\w+)\/content(?:\?version=(\w+))?$/.exec(path))) {
      const f = files.get(m[1]!);
      const v = m[2] ? f?.versions.find((x) => x.id === m![2]) : f?.versions.at(-1);
      if (!f || !v) return { status: 404, json: {} };
      return { bytes: new Uint8Array(Buffer.from(v.body, 'latin1')), contentType: 'application/octet-stream' };
    }
    if (req.method === 'GET' && (m = /^files\/(\w+)\?/.exec(path))) {
      const f = files.get(m[1]!);
      return f ? { json: entry(f) } : { status: 404, json: {} };
    }
    return { status: 400, json: { code: 'unexpected', path, method: req.method } };
  };
  return { handler, folders, files };
}

function setup(options: { versions?: 'kept' | 'forbidden' | 'none' } = {}, kv: FolderKv = createMemoryKv()) {
  const box = fakeBox(options);
  const f = fakeFetch(box.handler);
  const c = calls();
  const make = () =>
    createBoxFolder({
      transport: (path, init) => gatewayFetch('box', 'bx1', path, init, { base: BASE, fetch: f.fetch, onCall: c.onCall, sleep: noSleep }),
      kv,
      boundary: () => 'sandpit',
      now: () => Date.parse('2026-12-29T10:14:00Z'),
    });
  const paths = () => f.seen.map((r) => `${r.method} ${r.url.slice(ROOT.length).replace(/\?.*$/, '')}`);
  return { folder: make(), make, box, seen: f.seen, calls: c.list, paths, kv };
}

describe('box multipart', () => {
  it('is well formed: attributes part, then file part, then the closing boundary', () => {
    const body = buildMultipart('sandpit', { name: 'Cat Dash.html' }, 'Cat Dash.html', 'text/html', html('x'));
    expect(latin1(body)).toBe(
      '--sandpit\r\n' +
        'content-disposition: form-data; name="attributes"\r\n\r\n' +
        '{"name":"Cat Dash.html"}\r\n' +
        '--sandpit\r\n' +
        'content-disposition: form-data; name="file"; filename="Cat Dash.html"\r\n' +
        'content-type: text/html\r\n\r\n' +
        '<!doctype html><title>x</title>\r\n' +
        '--sandpit--\r\n',
    );
  });

  it('carries every byte value through unchanged', () => {
    const bytes = new Uint8Array(256).map((_, i) => i);
    const body = buildMultipart('b', { name: 'a.bin' }, 'a.bin', 'application/octet-stream', bytes);
    const start = latin1(body).indexOf('\r\n\r\n', latin1(body).indexOf('name="file"')) + 4;
    expect(body.slice(start, start + 256)).toEqual(bytes);
    expect(body.length).toBe(start + 256 + '\r\n--b--\r\n'.length);
  });

  it('escapes quotes and line breaks in the file name', () => {
    const text = latin1(buildMultipart('b', { name: 'x' }, 'my "best"\r\ngame.html', 'text/html', html('x')));
    expect(text).toContain('filename="my %22best%22  game.html"');
  });
});

describe('box names and mode rules', () => {
  it('folderName and numberedName', () => {
    expect(folderName('Cat/Dash: 2')).toBe('Cat-Dash- 2');
    expect(numberedName(14, 37)).toBe('v014-37.html');
    expect(BOX_SHAPES.rootParent).toBe('0');
  });

  it('detectMode follows the spec table', () => {
    expect(detectMode({ status: 403 })).toBe('numbered');
    expect(detectMode({ status: 200, totalCount: 0 })).toBe('unknown-yet');
    expect(detectMode({ status: 200, totalCount: 0 }, { status: 200, totalCount: 1 })).toBe('versions');
    expect(detectMode({ status: 200, totalCount: 0 }, { status: 200, totalCount: 0 })).toBe('numbered');
  });
});

describe('box fileDot', () => {
  it('first dot: makes Sandpit and the game folder, then uploads a new file', async () => {
    const s = setup();
    const filed = await s.folder.fileDot('Cat Dash', 7, 'make the cat purple', html('one'));
    expect(s.paths().slice(0, 4)).toEqual(['POST folders', 'POST folders', 'POST upload/files/content', 'GET files/102/versions']);
    expect(JSON.parse(s.seen[0]!.body as string)).toEqual({ name: 'Sandpit', parent: { id: '0' } });
    expect(JSON.parse(s.seen[1]!.body as string)).toEqual({ name: 'Cat Dash', parent: { id: '100' } });
    expect(s.seen[2]?.url).toBe(`${ROOT}upload/files/content`);
    expect(s.seen[2]?.headers).toEqual({ 'content-type': 'multipart/form-data; boundary=sandpit' });
    const parts = parseMultipart(s.seen[2]!);
    expect(parts.map((p) => p.name)).toEqual(['attributes', 'file']);
    expect(JSON.parse(parts[0]!.body)).toEqual({ name: 'Cat Dash.html', parent: { id: '101' } });
    expect(parts[1]).toMatchObject({ filename: 'Cat Dash.html', type: 'text/html', body: '<!doctype html><title>one</title>' });
    expect(s.seen[3]?.url).toBe(`${ROOT}files/102/versions?fields=id,size,created_at,modified_at`);
    expect(filed).toMatchObject({ fileId: '102', name: 'Cat Dash.html', version: 1, bytes: 33, at: '2026-12-29T10:01:00.000Z' });
    expect(filed.ms).toBeGreaterThanOrEqual(0);
  });

  it('one upload cannot tell the mode, so it is not yet reported as versions', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 7, 'a', html('one'));
    expect(await s.folder.mode()).toBe('numbered');
    expect(await s.kv.get('folder.mode')).toBeUndefined();
  });

  it('second dot: uploads a new version of the same file and finds versions mode', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 7, 'a', html('one'));
    const before = s.seen.length;
    const second = await s.folder.fileDot('Cat Dash', 8, 'b', html('two'));
    const mine = s.seen.slice(before);
    expect(mine[0]?.url).toBe(`${ROOT}upload/files/102/content`);
    const parts = parseMultipart(mine[0]!);
    expect(parts.map((p) => p.name)).toEqual(['attributes', 'file']);
    expect(JSON.parse(parts[0]!.body)).toEqual({ name: 'Cat Dash.html' });
    expect(second).toMatchObject({ fileId: '102', name: 'Cat Dash.html', version: 2 });
    expect(await s.folder.mode()).toBe('versions');
    expect(s.box.files.get('102')?.versions).toHaveLength(2);
  });

  it('later dots in versions mode make no further mode checks', async () => {
    const s = setup();
    for (let i = 1; i <= 3; i++) await s.folder.fileDot('Cat Dash', i, `s${i}`, html(`${i}`));
    const before = s.seen.length;
    const fourth = await s.folder.fileDot('Cat Dash', 4, 's4', html('4'));
    expect(fourth.version).toBe(4);
    expect(s.paths().slice(before)).toEqual(['POST upload/files/102/content', 'POST upload/files/104/content']);
  });

  it('a 403 on the version list means numbered mode, and the dot is filed as a numbered file', async () => {
    const s = setup({ versions: 'forbidden' });
    const first = await s.folder.fileDot('Cat Dash', 7, 'a', html('one'));
    expect(await s.folder.mode()).toBe('numbered');
    expect(first).toMatchObject({ name: 'v001-7.html', version: 1 });
    const second = await s.folder.fileDot('Cat Dash', 9, 'b', html('two'));
    expect(second).toMatchObject({ name: 'v002-9.html', version: 2 });
    const names = [...s.box.files.values()].map((f) => f.name).sort();
    expect(names).toEqual(['Cat Dash.html', 'notes.txt', 'v001-7.html', 'v002-9.html']);
    // The one file is kept as "latest" and overwritten each time.
    expect(s.box.files.get('102')?.versions.at(-1)?.body).toContain('two');
  });

  it('no past version after the second upload also means numbered mode', async () => {
    const s = setup({ versions: 'none' });
    await s.folder.fileDot('Cat Dash', 1, 'a', html('one'));
    expect(await s.kv.get('folder.mode')).toBeUndefined();
    const second = await s.folder.fileDot('Cat Dash', 2, 'b', html('two'));
    expect(await s.folder.mode()).toBe('numbered');
    expect(second.name).toBe('v001-2.html');
  });

  it('filing the same dot again in numbered mode reuses its numbered file', async () => {
    const s = setup({ versions: 'forbidden' });
    await s.folder.fileDot('Cat Dash', 7, 'a', html('one'));
    const again = await s.folder.fileDot('Cat Dash', 7, 'a', html('one again'));
    expect(again).toMatchObject({ name: 'v001-7.html', version: 1 });
    expect([...s.box.files.values()].filter((f) => /^v\d+/.test(f.name))).toHaveLength(1);
  });

  it('a 409 on the first upload leads to exactly one version upload, never a second name', async () => {
    const first = setup();
    await first.folder.fileDot('Cat Dash', 1, 'a', html('one'));
    // A second Line with an empty kv meets the file that is already there.
    const f = fakeFetch(first.box.handler);
    const other = createBoxFolder({
      transport: (path, init) => gatewayFetch('box', 'bx1', path, init, { base: BASE, fetch: f.fetch }),
      boundary: () => 'sandpit',
      notes: false,
    });
    const filed = await other.fileDot('Cat Dash', 2, 'b', html('two'));
    const uploads = f.seen.filter((r) => r.url.includes('upload/'));
    expect(uploads.map((r) => r.url.slice(ROOT.length))).toEqual(['upload/files/content', 'upload/files/102/content']);
    expect([...first.box.files.values()].filter((x) => x.name.startsWith('Cat Dash')).map((x) => x.name)).toEqual(['Cat Dash.html']);
    expect(filed).toMatchObject({ fileId: '102', version: 2 });
    expect(await other.mode()).toBe('versions');
  });

  it('an existing folder (409) is found from the conflict without listing', async () => {
    const first = setup();
    await first.folder.fileDot('Cat Dash', 1, 'a', html('one'));
    const f = fakeFetch(first.box.handler);
    const other = createBoxFolder({ transport: (path, init) => gatewayFetch('box', 'bx1', path, init, { base: BASE, fetch: f.fetch }) });
    await other.listDrawings();
    expect(f.seen.map((r) => `${r.method} ${r.url.slice(ROOT.length).replace(/\?.*$/, '')}`)).toEqual(['POST folders', 'POST folders', 'GET folders/106/items']);
    expect([...first.box.folders.values()].filter((x) => x.name === 'Sandpit')).toHaveLength(1);
  });

  it('folder ids are cached: in the connector, and in the kv for the next process', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 1, 'a', html('one'));
    await s.folder.fileDot('Cat Dash', 2, 'b', html('two'));
    expect(s.paths().filter((p) => p === 'POST folders')).toHaveLength(2);
    expect(await s.kv.get('folder.root')).toBe('100');
    expect(await s.kv.get('folder.game.Cat Dash')).toBe('101');
    expect(await s.kv.get('folder.file.Cat Dash')).toBe('102');
    const fresh = s.make();
    await fresh.fileDot('Cat Dash', 3, 'c', html('three'));
    expect(s.paths().filter((p) => p === 'POST folders')).toHaveLength(2);
  });

  it('keeps notes.txt with one line per filed dot', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 1, 'make the cat purple', html('one'));
    await s.folder.fileDot('Cat Dash', 2, 'make the sky pink', html('two'));
    const notes = [...s.box.files.values()].find((f) => f.name === 'notes.txt')!;
    expect(notes.versions).toHaveLength(2);
    expect(notes.versions.at(-1)?.body).toBe('v001  2026-12-29 10:14  make the cat purple\nv002  2026-12-29 10:14  make the sky pink\n');
  });

  it('a failing note does not fail the filing', async () => {
    const box = fakeBox();
    const f = fakeFetch((req) => (typeof req.body !== 'string' && req.body && latin1(req.body).includes('notes.txt') ? { status: 500, text: 'no' } : box.handler(req)));
    const folder = createBoxFolder({ transport: (path, init) => gatewayFetch('box', 'bx1', path, init, { base: BASE, fetch: f.fetch, sleep: noSleep }) });
    await expect(folder.fileDot('Cat Dash', 1, 'a', html('one'))).resolves.toMatchObject({ version: 1 });
  });

  it('a file removed in Box (404) is replaced by a new file', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 1, 'a', html('one'));
    await s.folder.fileDot('Cat Dash', 2, 'b', html('two'));
    s.box.files.delete('102');
    const filed = await s.folder.fileDot('Cat Dash', 3, 'c', html('three'));
    expect(filed.fileId).not.toBe('102');
    expect(filed.version).toBe(1);
    expect(await s.kv.get('folder.file.Cat Dash')).toBe(filed.fileId);
  });

  it('refuses an upload over the 30 MiB cap before any upload request', async () => {
    const s = setup();
    const err = await s.folder.putCard('big.html', new Uint8Array(30 * 1024 * 1024 + 1), 'text/html').catch((e) => e);
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err.status).toBe(413);
    expect(s.seen.filter((r) => r.url.includes('upload/'))).toHaveLength(0);
  });

  it('the game folder name is sanitised', async () => {
    const s = setup();
    await s.folder.fileDot('Cat/Dash: 2', 1, 'a', html('one'));
    expect([...s.box.folders.values()].map((f) => f.name)).toEqual(['Sandpit', 'Cat-Dash- 2']);
    expect(s.box.files.get('102')?.name).toBe('Cat-Dash- 2.html');
  });
});

describe('box reading', () => {
  it('listVersions in versions mode numbers 1..n oldest first', async () => {
    const s = setup();
    for (let i = 1; i <= 3; i++) await s.folder.fileDot('Cat Dash', i, `s${i}`, html(`dot ${i}`));
    const before = s.seen.length;
    const list = await s.folder.listVersions('Cat Dash');
    expect(s.seen.slice(before).map((r) => r.url.slice(ROOT.length))).toEqual([
      'files/102/versions?fields=id,size,created_at,modified_at',
      'files/102?fields=id,name,size,modified_at,file_version',
    ]);
    expect(list.map((v) => v.version)).toEqual([1, 2, 3]);
    expect(list.every((v) => v.fileId === '102' && v.name === 'Cat Dash.html')).toBe(true);
    expect(list[0]!.at < list[1]!.at && list[1]!.at < list[2]!.at).toBe(true);
    expect(list[2]?.bytes).toBe(html('dot 3').length);
  });

  it('download of a past version sends its Box version id; the latest sends none', async () => {
    const s = setup();
    for (let i = 1; i <= 3; i++) await s.folder.fileDot('Cat Dash', i, `s${i}`, html(`dot ${i}`));
    const ids = s.box.files.get('102')!.versions.map((v) => v.id);
    const before = s.seen.length;
    const first = await s.folder.download('102', 1);
    const latest = await s.folder.download('102', 3);
    const plain = await s.folder.download('102');
    expect(s.seen.slice(before).map((r) => r.url.slice(ROOT.length))).toEqual([`files/102/content?version=${ids[0]}`, 'files/102/content', 'files/102/content']);
    expect(new TextDecoder().decode(first)).toContain('dot 1');
    expect(new TextDecoder().decode(latest)).toContain('dot 3');
    expect(plain).toEqual(latest);
    expect(s.seen.slice(before).every((r) => r.method === 'GET')).toBe(true);
  });

  it('download of a version that does not exist is a 404 error with no request', async () => {
    const s = setup();
    await s.folder.fileDot('Cat Dash', 1, 'a', html('one'));
    await s.folder.fileDot('Cat Dash', 2, 'b', html('two'));
    const before = s.seen.length;
    await expect(s.folder.download('102', 9)).rejects.toMatchObject({ status: 404 });
    expect(s.seen.length).toBe(before);
  });

  it('listVersions in numbered mode reads the numbered files', async () => {
    const s = setup({ versions: 'forbidden' });
    await s.folder.fileDot('Cat Dash', 7, 'a', html('one'));
    await s.folder.fileDot('Cat Dash', 9, 'b', html('two!'));
    const list = await s.folder.listVersions('Cat Dash');
    expect(list.map((v) => [v.name, v.version, v.bytes])).toEqual([
      ['v001-7.html', 1, html('one').length],
      ['v002-9.html', 2, html('two!').length],
    ]);
    expect(new TextDecoder().decode(await s.folder.download(list[0]!.fileId))).toContain('one');
  });

  it('listVersions for a game nobody filed is empty and creates nothing', async () => {
    const s = setup();
    expect(await s.folder.listVersions('Nothing Yet')).toEqual([]);
    expect(s.seen.every((r) => r.method === 'GET')).toBe(true);
  });

  it('listDrawings lists the files in Sandpit/Drawings', async () => {
    const s = setup();
    await s.folder.listDrawings();
    const drawings = [...s.box.folders].find(([, f]) => f.name === 'Drawings')![0];
    s.box.files.set('900', { id: '900', name: 'dragon.jpg', parent: drawings, versions: [{ id: 'v1', body: 'x'.repeat(911), at: '2026-12-29T09:02:00-08:00' }] });
    const before = s.seen.length;
    const list = await s.folder.listDrawings();
    expect(s.seen[before]?.url).toBe(`${ROOT}folders/${drawings}/items?fields=id,name,type,size,modified_at,content_modified_at&limit=1000`);
    expect(list).toEqual([{ fileId: '900', name: 'dragon.jpg', at: '2026-12-29T17:02:00.000Z', bytes: 911 }]);
  });

  it('putCard uploads into Cards with the given type', async () => {
    const s = setup();
    const card = await s.folder.putCard('Cat Dash 2026-12-28.html', html('card'), 'text/html');
    const up = s.seen.find((r) => r.url.endsWith('upload/files/content'))!;
    const parts = parseMultipart(up);
    const cards = [...s.box.folders].find(([, f]) => f.name === 'Cards')![0];
    expect(JSON.parse(parts[0]!.body)).toEqual({ name: 'Cat Dash 2026-12-28.html', parent: { id: cards } });
    expect(parts[1]?.type).toBe('text/html');
    expect(card).toMatchObject({ name: 'Cat Dash 2026-12-28.html', version: 1, bytes: html('card').length });
  });

  it('archiveDot uploads <game>-d<dotId>.tar.gz into Archive', async () => {
    const s = setup();
    const tar = new Uint8Array([0x1f, 0x8b, 8, 0, 255, 254]);
    const filed = await s.folder.archiveDot('Cat/Dash', 12, tar);
    const parts = parseMultipart(s.seen.find((r) => r.url.endsWith('upload/files/content'))!);
    const archive = [...s.box.folders].find(([, f]) => f.name === 'Archive')![0];
    expect(JSON.parse(parts[0]!.body)).toEqual({ name: 'Cat-Dash-d12.tar.gz', parent: { id: archive } });
    expect(parts[1]).toMatchObject({ filename: 'Cat-Dash-d12.tar.gz', type: 'application/gzip' });
    expect(Buffer.from(parts[1]!.body, 'latin1')).toEqual(Buffer.from(tar));
    expect(filed.name).toBe('Cat-Dash-d12.tar.gz');
  });
});

describe('box rules across a whole flow', () => {
  it('no request has an Authorization header in gateway mode and none uses DELETE', async () => {
    const s = setup();
    for (let i = 1; i <= 3; i++) await s.folder.fileDot('Cat Dash', i, `s${i}`, html(`${i}`));
    await s.folder.listVersions('Cat Dash');
    await s.folder.listDrawings();
    await s.folder.download('102', 1);
    await s.folder.putCard('c.html', html('c'), 'text/html');
    await s.folder.archiveDot('Cat Dash', 1, new Uint8Array([1, 2]));
    expect(s.seen.length).toBeGreaterThan(15);
    for (const req of s.seen) {
      expect(headerNames(req)).not.toContain('authorization');
      expect(req.method).not.toBe('DELETE');
      expect(req.url.startsWith(ROOT)).toBe(true);
    }
    expect(s.calls.every((c) => c.provider === 'box' && !c.standIn)).toBe(true);
    expect(new Set(s.calls.map((c) => c.op))).toContain('file-dot');
  });

  it('direct mode sends the Bearer token and uses the upload host for uploads', async () => {
    const f = fakeFetch((req) => {
      if (req.url === 'https://api.box.com/2.0/folders') return { status: 201, json: { id: '5' } };
      return { status: 201, json: { entries: [{ id: '6', name: 'c.html', size: 3, modified_at: '2026-12-29T10:00:00Z', file_version: { id: 'v1' } }] } };
    });
    const { folder, standIns } = createConnectors({ mode: 'direct', keys: { box: 'tok' }, fetch: f.fetch });
    await folder.putCard('c.html', html('c'), 'text/html');
    expect(standIns).not.toContain('folder');
    expect(f.seen.map((r) => r.url)).toEqual(['https://api.box.com/2.0/folders', 'https://api.box.com/2.0/folders', 'https://upload.box.com/api/2.0/files/content']);
    expect(f.seen.every((r) => r.headers.authorization === 'Bearer tok')).toBe(true);
  });
});
