// The family folder in Box: one playable per working dot (as a new version of one file, or
// as numbered files on accounts with no version history), drawings in, cards and archives
// out. This connector never deletes and never changes sharing.
import { randomBytes } from 'node:crypto';
import { ConnectorError, type ConnectorResponse, type Transport } from '../gateway.js';
import type { FamilyFolder, FolderDrawing, FolderMode, FolderVersion } from '../types.js';

type Awaitable<T> = T | Promise<T>;

/** Where folder ids, the file id, the mode and the version ids are kept (the Line's kv table). */
export interface FolderKv {
  get(key: string): Awaitable<string | undefined>;
  set(key: string, value: string): Awaitable<void>;
}

export function createMemoryKv(): FolderKv {
  const map = new Map<string, string>();
  return { get: (k) => map.get(k), set: (k, v) => void map.set(k, v) };
}

/**
 * Paths and answer fields that are not yet verified against the Box connector. They are
 * confirmed in the first-day checks (task 00-verify); fix them here and nowhere else.
 */
export const SHAPES = {
  /** Put '2.0/' here if the gateway wants the version prefix on non-upload paths. */
  prefix: '',
  rootParent: '0',
  itemFields: 'id,name,type,size,modified_at,content_modified_at',
  versionFields: 'id,size,created_at,modified_at',
  fileFields: 'id,name,size,modified_at,file_version',
} as const;

export const ROOT_NAME = 'Sandpit';
export const UPLOAD_CAP = 30 * 1024 * 1024;

/** The game's folder and file name: / \ : become -. */
export function folderName(game: string): string {
  return game.replace(/[/\\:]/g, '-');
}

/** v014-37.html */
export function numberedName(n: number, dotId: number): string {
  return `v${String(n).padStart(3, '0')}-${dotId}.html`;
}

const NUMBERED = /^v(\d+)-(\d+)\.html$/;

/** Mode rules from specs/family-folder.md 2.2. */
export function detectMode(
  afterFirst: { status: number; totalCount?: number },
  afterSecond?: { status: number; totalCount?: number },
): 'versions' | 'numbered' | 'unknown-yet' {
  if (afterFirst.status >= 400) return 'numbered';
  if ((afterFirst.totalCount ?? 0) >= 1) return 'versions';
  if (!afterSecond) return 'unknown-yet';
  if (afterSecond.status >= 400) return 'numbered';
  return (afterSecond.totalCount ?? 0) >= 1 ? 'versions' : 'numbered';
}

/**
 * A multipart/form-data body built by hand: the `attributes` part first, then the `file`
 * part, as Box requires.
 */
export function buildMultipart(
  boundary: string,
  attributes: Record<string, unknown>,
  filename: string,
  mime: string,
  bytes: Uint8Array,
): Uint8Array {
  const safe = filename.replace(/[\r\n]/g, ' ').replace(/"/g, '%22');
  const enc = new TextEncoder();
  const head = enc.encode(
    `--${boundary}\r\ncontent-disposition: form-data; name="attributes"\r\n\r\n${JSON.stringify(attributes)}\r\n` +
      `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="${safe}"\r\ncontent-type: ${mime}\r\n\r\n`,
  );
  const tail = enc.encode(`\r\n--${boundary}--\r\n`);
  const out = new Uint8Array(head.length + bytes.length + tail.length);
  out.set(head, 0);
  out.set(bytes, head.length);
  out.set(tail, head.length + bytes.length);
  return out;
}

export interface BoxOptions {
  transport: Transport;
  kv?: FolderKv;
  /** Multipart boundary maker. Default: "sandpit-" plus 16 random hex characters. */
  boundary?: () => string;
  /** Keep notes.txt in the game folder up to date. Default true. */
  notes?: boolean;
  /** Bytes replay returns for a download. */
  replayBytes?: Uint8Array;
  now?: () => number;
}

interface BoxEntry {
  id: string;
  type?: string;
  name?: string;
  size?: number;
  modified_at?: string;
  content_modified_at?: string;
  created_at?: string;
  file_version?: { id?: string };
}

function conflictId(json: unknown): string | undefined {
  const conflicts = (json as { context_info?: { conflicts?: unknown } } | undefined)?.context_info?.conflicts;
  const one = Array.isArray(conflicts) ? conflicts[0] : conflicts;
  const id = (one as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined;
}

const is = (err: unknown, status: number): err is ConnectorError => err instanceof ConnectorError && err.status === status;

export function createBoxFolder(opts: BoxOptions): FamilyFolder {
  const kv = opts.kv ?? createMemoryKv();
  const now = opts.now ?? Date.now;
  const boundary = opts.boundary ?? (() => `sandpit-${randomBytes(8).toString('hex')}`);
  const cache = new Map<string, string>();
  const iso = (s: string | undefined) => {
    const t = s ? Date.parse(s) : NaN;
    return new Date(Number.isFinite(t) ? t : now()).toISOString();
  };

  async function kvGet(key: string): Promise<string | undefined> {
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const stored = await kv.get(key);
    if (stored !== undefined) cache.set(key, stored);
    return stored;
  }
  async function kvSet(key: string, value: string): Promise<void> {
    cache.set(key, value);
    await kv.set(key, value);
  }

  const api = (op: string, method: string, path: string, body?: unknown): Promise<ConnectorResponse> =>
    opts.transport(`${SHAPES.prefix}${path}`, {
      op,
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs: 15_000,
    });

  async function items(folderId: string): Promise<BoxEntry[]> {
    const res = await api('list-items', 'GET', `folders/${folderId}/items?fields=${SHAPES.itemFields}&limit=1000`);
    const entries = (res.json as { entries?: unknown } | undefined)?.entries;
    return Array.isArray(entries) ? (entries as BoxEntry[]).map((e) => ({ ...e, id: String(e.id) })) : [];
  }

  /** Finds a folder by name under a parent, making it when asked; the id is cached. */
  async function folder(parentId: string, name: string, key: string, create: boolean): Promise<string | undefined> {
    const known = await kvGet(key);
    if (known) return known;
    let id: string | undefined;
    if (create) {
      try {
        const res = await api('make-folder', 'POST', 'folders', { name, parent: { id: parentId } });
        const made = (res.json as { id?: unknown } | undefined)?.id;
        id = made === undefined ? undefined : String(made);
      } catch (err) {
        if (!is(err, 409)) throw err;
        id = conflictId(err.json);
      }
    }
    id ??= (await items(parentId)).find((e) => e.type === 'folder' && e.name === name)?.id;
    if (id) await kvSet(key, id);
    return id;
  }

  async function sub(name: string, key: string, create: boolean): Promise<string | undefined> {
    const root = await folder(SHAPES.rootParent, ROOT_NAME, 'folder.root', create);
    return root ? folder(root, name, key, create) : undefined;
  }
  const gameFolder = (fname: string, create: boolean) => sub(fname, `folder.game.${fname}`, create);
  async function need(id: string | undefined, op: string): Promise<string> {
    if (!id) throw new ConnectorError('box', op, 404, 'folder not found', 'http');
    return id;
  }

  function send(op: string, path: string, attributes: Record<string, unknown>, name: string, mime: string, bytes: Uint8Array) {
    if (bytes.length > UPLOAD_CAP) throw new ConnectorError('box', op, 413, 'over the 30 MiB upload cap', 'http');
    const b = boundary();
    return opts.transport(path, {
      op,
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${b}` },
      body: buildMultipart(b, attributes, name, mime, bytes),
      timeoutMs: 60_000,
      retry: false,
      keyExtra: JSON.stringify(attributes),
    });
  }
  const entryOf = (res: ConnectorResponse): BoxEntry => {
    const e = ((res.json as { entries?: BoxEntry[] } | undefined)?.entries ?? [])[0];
    if (!e || e.id === undefined) throw new ConnectorError('box', 'upload', res.status, 'upload answer had no file entry', 'http', res.json);
    return { ...e, id: String(e.id) };
  };

  async function uploadVersion(op: string, fileId: string, name: string, mime: string, bytes: Uint8Array): Promise<BoxEntry> {
    return entryOf(await send(op, `upload/files/${fileId}/content`, { name }, name, mime, bytes));
  }

  /** New file, or a new version of the file that already holds the name. Never "name (1)". */
  async function upload(op: string, folderId: string, name: string, mime: string, bytes: Uint8Array): Promise<BoxEntry & { existed: boolean }> {
    try {
      const res = await send(op, 'upload/files/content', { name, parent: { id: folderId } }, name, mime, bytes);
      return { ...entryOf(res), existed: false };
    } catch (err) {
      if (!is(err, 409)) throw err;
      const id = conflictId(err.json) ?? (await items(folderId)).find((e) => e.type === 'file' && e.name === name)?.id;
      if (!id) throw err;
      return { ...(await uploadVersion(`${op}-version`, id, name, mime, bytes)), existed: true };
    }
  }

  async function probeVersions(fileId: string): Promise<{ status: number; totalCount?: number; entries: BoxEntry[] }> {
    try {
      const res = await api('list-versions', 'GET', `files/${fileId}/versions?fields=${SHAPES.versionFields}`);
      const json = (res.json ?? {}) as { total_count?: number; entries?: BoxEntry[] };
      const entries = Array.isArray(json.entries) ? json.entries.map((e) => ({ ...e, id: String(e.id) })) : [];
      return { status: res.status, totalCount: typeof json.total_count === 'number' ? json.total_count : entries.length, entries };
    } catch (err) {
      if (err instanceof ConnectorError && err.status >= 400 && err.status < 500) return { status: err.status, entries: [] };
      throw err;
    }
  }

  /** Past versions oldest first, then the current one; the Box version ids are kept for download. */
  async function readVersions(fileId: string): Promise<FolderVersion[]> {
    const past = (await probeVersions(fileId)).entries.sort((a, b) => Date.parse(a.created_at ?? '') - Date.parse(b.created_at ?? ''));
    const res = await api('get-file', 'GET', `files/${fileId}?fields=${SHAPES.fileFields}`);
    const cur = (res.json ?? {}) as BoxEntry;
    const name = cur.name ?? '';
    const out: FolderVersion[] = past.map((p, i) => ({ fileId, name, version: i + 1, at: iso(p.created_at ?? p.modified_at), bytes: p.size ?? 0 }));
    out.push({ fileId, name, version: past.length + 1, at: iso(cur.modified_at), bytes: cur.size ?? 0 });
    await kvSet(`folder.versions.${fileId}`, JSON.stringify([...past.map((p) => p.id), String(cur.file_version?.id ?? '')]));
    return out;
  }

  async function versionIds(fileId: string): Promise<string[]> {
    const stored = await kvGet(`folder.versions.${fileId}`);
    return stored ? (JSON.parse(stored) as string[]) : [];
  }

  async function addNote(fname: string, folderId: string, version: number, sentence: string): Promise<void> {
    const stamp = new Date(now()).toISOString().slice(0, 16).replace('T', ' ');
    const line = `v${String(version).padStart(3, '0')}  ${stamp}  ${sentence.replace(/\s+/g, ' ')}\n`;
    const enc = new TextEncoder();
    const textKey = `folder.notes.${fname}`;
    const idKey = `folder.notesFile.${fname}`;
    let text = ((await kvGet(textKey)) ?? '') + line;
    const id = await kvGet(idKey);
    if (id) {
      await uploadVersion('file-notes', id, 'notes.txt', 'text/plain', enc.encode(text));
    } else {
      try {
        const res = await send('file-notes', 'upload/files/content', { name: 'notes.txt', parent: { id: folderId } }, 'notes.txt', 'text/plain', enc.encode(text));
        await kvSet(idKey, entryOf(res).id);
      } catch (err) {
        if (!is(err, 409)) throw err;
        const existing = conflictId(err.json);
        if (!existing) throw err;
        const old = await opts.transport(`${SHAPES.prefix}files/${existing}/content`, { op: 'download', method: 'GET', binary: true, timeoutMs: 15_000, standInBytes: new Uint8Array() });
        text = new TextDecoder().decode(old.bytes) + line;
        await uploadVersion('file-notes', existing, 'notes.txt', 'text/plain', enc.encode(text));
        await kvSet(idKey, existing);
      }
    }
    await kvSet(textKey, text);
  }

  const storedMode = async () => (await kvGet('folder.mode')) as 'versions' | 'numbered' | undefined;

  return {
    /** Unknown until the second filed dot; until then this answers "numbered", never an unproven "versions". */
    async mode(): Promise<FolderMode> {
      return (await storedMode()) || 'numbered';
    },

    async fileDot(game, dotId, sentence, playable) {
      const started = now();
      const fname = folderName(game);
      const mainName = `${fname}.html`;
      const folderId = await need(await gameFolder(fname, true), 'file-dot');
      const fileKey = `folder.file.${fname}`;
      const filedKey = `folder.filed.${fname}`;

      // The one file: a new version per dot in versions mode, "latest" in numbered mode.
      let fileId = await kvGet(fileKey);
      let entry: BoxEntry | undefined;
      let existed = fileId !== undefined;
      if (fileId) {
        try {
          entry = await uploadVersion('file-dot-version', fileId, mainName, 'text/html', playable);
        } catch (err) {
          if (!is(err, 404)) throw err;
          // Removed in Box by the parent: start a new file and check the mode again.
          await kvSet('folder.mode', '');
          await kvSet(filedKey, '0');
          fileId = undefined;
        }
      }
      if (!entry) {
        const up = await upload('file-dot', folderId, mainName, 'text/html', playable);
        entry = up;
        existed = up.existed;
        fileId = up.id;
        await kvSet(fileKey, fileId);
        if (!existed) await kvSet(`folder.versions.${fileId}`, '[]');
      }
      const id = fileId as string;
      const filed = Number((await kvGet(filedKey)) ?? 0) + 1;
      await kvSet(filedKey, String(filed));

      let mode = (await storedMode()) || undefined;
      if (!mode) {
        const probe = await probeVersions(id);
        const found = filed >= 2 || existed ? detectMode({ status: 200, totalCount: 0 }, probe) : detectMode(probe);
        if (found !== 'unknown-yet') {
          mode = found;
          await kvSet('folder.mode', mode);
        }
      }

      let result: FolderVersion;
      if (mode === 'numbered') {
        const listed = await items(folderId);
        let n = 0;
        let same: BoxEntry | undefined;
        for (const e of listed) {
          const m = NUMBERED.exec(e.name ?? '');
          if (!m) continue;
          if (Number(m[2]) === dotId) same = e;
          n = Math.max(n, Number(m[1]));
        }
        const number = same ? Number(NUMBERED.exec(same.name ?? '')?.[1]) : n + 1;
        const name = same?.name ?? numberedName(number, dotId);
        const up = same
          ? await uploadVersion('file-dot-numbered', same.id, name, 'text/html', playable)
          : await upload('file-dot-numbered', folderId, name, 'text/html', playable);
        result = { fileId: up.id, name, version: number, at: iso(up.modified_at), bytes: up.size ?? playable.length };
      } else {
        let ids = await versionIds(id);
        if (existed && ids.length === 0) {
          // The file is older than our record of it: read its real history once.
          await readVersions(id);
          ids = await versionIds(id);
        } else {
          ids.push(String(entry.file_version?.id ?? ''));
          await kvSet(`folder.versions.${id}`, JSON.stringify(ids));
        }
        result = { fileId: id, name: entry.name ?? mainName, version: Math.max(ids.length, 1), at: iso(entry.modified_at), bytes: entry.size ?? playable.length };
      }

      if (opts.notes !== false) {
        try {
          await addNote(fname, folderId, result.version, sentence);
        } catch {
          // The note is a convenience for the parent; the version is already filed.
        }
      }
      return { ...result, ms: now() - started };
    },

    async listVersions(game) {
      const fname = folderName(game);
      const mode = (await storedMode()) || undefined;
      if (mode === 'numbered') {
        const folderId = await gameFolder(fname, false);
        if (!folderId) return [];
        const out: FolderVersion[] = [];
        for (const e of await items(folderId)) {
          const m = NUMBERED.exec(e.name ?? '');
          if (m) out.push({ fileId: e.id, name: e.name ?? '', version: Number(m[1]), at: iso(e.content_modified_at ?? e.modified_at), bytes: e.size ?? 0 });
        }
        return out.sort((a, b) => a.version - b.version);
      }
      let fileId = await kvGet(`folder.file.${fname}`);
      if (!fileId) {
        const folderId = await gameFolder(fname, false);
        if (!folderId) return [];
        fileId = (await items(folderId)).find((e) => e.type === 'file' && e.name === `${fname}.html`)?.id;
        if (!fileId) return [];
        await kvSet(`folder.file.${fname}`, fileId);
      }
      return readVersions(fileId);
    },

    async listDrawings(): Promise<FolderDrawing[]> {
      const folderId = await need(await sub('Drawings', 'folder.drawings', true), 'list-drawings');
      return (await items(folderId))
        .filter((e) => e.type === 'file')
        .map((e) => ({ fileId: e.id, name: e.name ?? '', at: iso(e.content_modified_at ?? e.modified_at), bytes: e.size ?? 0 }));
    },

    async download(fileId, version) {
      let query = '';
      if (version !== undefined) {
        let ids = await versionIds(fileId);
        if (ids.length === 0 && (await storedMode()) === 'versions') {
          await readVersions(fileId);
          ids = await versionIds(fileId);
        }
        const versionId = ids[version - 1];
        if (ids.length > 0 && !versionId && version !== ids.length) {
          throw new ConnectorError('box', 'download', 404, `version ${version} is not in the folder`, 'http');
        }
        if (versionId && version < ids.length) query = `?version=${encodeURIComponent(versionId)}`;
      }
      const res = await opts.transport(`${SHAPES.prefix}files/${fileId}/content${query}`, {
        op: 'download',
        method: 'GET',
        binary: true,
        timeoutMs: 60_000,
        standInBytes: opts.replayBytes ?? new TextEncoder().encode('<!doctype html><title>replay</title>'),
      });
      return res.bytes;
    },

    async putCard(name, bytes, mime) {
      const folderId = await need(await sub('Cards', 'folder.cards', true), 'put-card');
      const up = await upload('put-card', folderId, name, mime, bytes);
      return { fileId: up.id, name: up.name ?? name, version: 1, at: iso(up.modified_at), bytes: up.size ?? bytes.length };
    },

    async archiveDot(game, dotId, tarGz) {
      const folderId = await need(await sub('Archive', 'folder.archive', true), 'archive-dot');
      const name = `${folderName(game)}-d${dotId}.tar.gz`;
      const up = await upload('archive-dot', folderId, name, 'application/gzip', tarGz);
      return { fileId: up.id, name: up.name ?? name, version: 1, at: iso(up.modified_at), bytes: up.size ?? tarGz.length };
    },
  };
}
