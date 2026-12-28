// Stand-in family folder: plain files under a directory the caller passes in
// (SANDPIT_DATA/family-folder). <game>/v<nnn>-<dotId>.html, Drawings/, Cards/, Archive/.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { ConnectorError } from '../gateway.js';
import type { FamilyFolder, FolderDrawing, FolderMode, FolderVersion, OnCall } from '../types.js';
import { folderName, numberedName } from './box.js';

export interface LocalFolderOptions {
  /** The folder root. */
  dir: string;
  onCall?: OnCall;
  now?: () => number;
}

const NUMBERED = /^v(\d+)-(\d+)\.html$/;

export function createLocalFolder(opts: LocalFolderOptions): FamilyFolder {
  const root = resolve(opts.dir);
  const now = opts.now ?? Date.now;
  const note = (op: string, started: number) =>
    opts.onCall?.({ provider: 'box', op, status: 200, ms: now() - started, standIn: true });

  /** A path inside the root, or an error: a file id can never point outside the folder. */
  function inside(fileId: string): string {
    const full = resolve(root, fileId);
    if (full !== root && !full.startsWith(root + sep)) throw new ConnectorError('box', 'download', 400, 'path is outside the folder', 'http');
    return full;
  }
  async function names(dir: string): Promise<string[]> {
    try {
      return (await readdir(dir)).sort();
    } catch {
      return [];
    }
  }
  async function put(dir: string, name: string, bytes: Uint8Array, version: number): Promise<FolderVersion> {
    await mkdir(dir, { recursive: true });
    const full = join(dir, name);
    await writeFile(full, bytes);
    const info = await stat(full);
    return { fileId: relative(root, full).split(sep).join('/'), name, version, at: info.mtime.toISOString(), bytes: info.size };
  }

  return {
    async mode(): Promise<FolderMode> {
      return 'stand-in';
    },

    async fileDot(game, dotId, sentence, playable) {
      const started = now();
      const dir = join(root, folderName(game));
      let highest = 0;
      let mine: number | undefined;
      for (const name of await names(dir)) {
        const m = NUMBERED.exec(name);
        if (!m) continue;
        highest = Math.max(highest, Number(m[1]));
        if (Number(m[2]) === dotId) mine = Number(m[1]);
      }
      const n = mine ?? highest + 1;
      const filed = await put(dir, numberedName(n, dotId), playable, n);
      if (mine === undefined) {
        const stamp = new Date(now()).toISOString().slice(0, 16).replace('T', ' ');
        const notes = join(dir, 'notes.txt');
        const old = await readFile(notes, 'utf8').catch(() => '');
        await writeFile(notes, `${old}v${String(n).padStart(3, '0')}  ${stamp}  ${sentence.replace(/\s+/g, ' ')}\n`);
      }
      note('file-dot', started);
      return { ...filed, ms: now() - started };
    },

    async listVersions(game) {
      const started = now();
      const dir = join(root, folderName(game));
      const out: FolderVersion[] = [];
      for (const name of await names(dir)) {
        const m = NUMBERED.exec(name);
        if (!m) continue;
        const info = await stat(join(dir, name));
        out.push({ fileId: `${folderName(game)}/${name}`, name, version: Number(m[1]), at: info.mtime.toISOString(), bytes: info.size });
      }
      note('list-versions', started);
      return out.sort((a, b) => a.version - b.version);
    },

    async listDrawings(): Promise<FolderDrawing[]> {
      const started = now();
      const dir = join(root, 'Drawings');
      await mkdir(dir, { recursive: true });
      const out: FolderDrawing[] = [];
      for (const name of await names(dir)) {
        const info = await stat(join(dir, name));
        if (info.isFile()) out.push({ fileId: `Drawings/${name}`, name, at: info.mtime.toISOString(), bytes: info.size });
      }
      note('list-drawings', started);
      return out;
    },

    async download(fileId) {
      const started = now();
      const full = inside(fileId);
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await readFile(full));
      } catch {
        throw new ConnectorError('box', 'download', 404, 'that file is not in the folder', 'http');
      }
      note('download', started);
      return bytes;
    },

    async putCard(name, bytes) {
      const started = now();
      const filed = await put(join(root, 'Cards'), name.replace(/[/\\:]/g, '-'), bytes, 1);
      note('put-card', started);
      return filed;
    },

    async archiveDot(game, dotId, tarGz) {
      const started = now();
      const filed = await put(join(root, 'Archive'), `${folderName(game)}-d${dotId}.tar.gz`, tarGz, 1);
      note('archive-dot', started);
      return filed;
    },
  };
}
