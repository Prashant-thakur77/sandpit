// Reads and appends the JSON lines under docs/evidence/.
// Every line written here gets ran_at, where, driver and git_sha.

import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Stamp, Where } from './types.js';

const execFileAsync = promisify(execFile);

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, '..', '..');
export const EVIDENCE_DIR = join(REPO_ROOT, 'docs', 'evidence');

export const WHERES: readonly Where[] = ['laptop stand-in', 'wreck fork', 'guest fork', 'child sprite'];

export function isWhere(value: unknown): value is Where {
  return typeof value === 'string' && (WHERES as readonly string[]).includes(value);
}

/** The place as it appears in a file name: "laptop stand-in" is "laptop-stand-in". */
export const whereSlug = (where: Where) => where.replace(/ /g, '-');
export const wrecksFile = (where: Where) => `wrecks-${whereSlug(where)}.jsonl`;
export const timingsFile = (where: Where) => `timings-${whereSlug(where)}.jsonl`;
export const CONTROLS_FILE = 'controls.jsonl';

/** The commit of the repository the bench ran from, or "unknown" outside a git checkout. */
export async function gitSha(cwd: string = REPO_ROOT): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd });
    return stdout.trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

/** True when bench/RULES.md is committed and unchanged. Bench commands do not write otherwise. */
export async function rulesAreCommitted(cwd: string = REPO_ROOT): Promise<{ ok: boolean; reason: string }> {
  try {
    await execFileAsync('git', ['ls-files', '--error-unmatch', 'bench/RULES.md'], { cwd });
  } catch {
    return { ok: false, reason: 'bench/RULES.md is not committed' };
  }
  try {
    await execFileAsync('git', ['diff', '--quiet', 'HEAD', '--', 'bench/RULES.md'], { cwd });
    return { ok: true, reason: 'bench/RULES.md matches the committed copy' };
  } catch {
    return { ok: false, reason: 'bench/RULES.md differs from the committed copy' };
  }
}

export interface EvidenceWriter {
  readonly dir: string;
  readonly where: Where;
  readonly driver: string;
  readonly gitSha: string;
  /** Adds the stamp, appends one line to the file and returns the line as written. */
  append<T extends object>(file: string, line: T): Promise<T & Stamp>;
}

export interface EvidenceWriterOptions {
  where: Where;
  driver: string;
  /** Default: docs/evidence/ of this repository. */
  dir?: string;
  /** Default: read from git. */
  gitSha?: string;
  now?: () => Date;
}

export async function createEvidenceWriter(options: EvidenceWriterOptions): Promise<EvidenceWriter> {
  if (!isWhere(options.where)) throw new Error(`unknown place ${JSON.stringify(options.where)}: use one of ${WHERES.join(', ')}`);
  const dir = resolve(options.dir ?? EVIDENCE_DIR);
  const sha = options.gitSha ?? (await gitSha());
  const now = options.now ?? (() => new Date());
  // Appends are chained so lines written close together never interleave.
  let chain: Promise<unknown> = Promise.resolve();
  return {
    dir,
    where: options.where,
    driver: options.driver,
    gitSha: sha,
    append<T extends object>(file: string, line: T): Promise<T & Stamp> {
      if (file.includes('/') || file.includes('\\') || file.startsWith('.')) {
        throw new Error(`evidence file name is not valid: ${file}`);
      }
      const stamped = { ...line, ran_at: now().toISOString(), where: options.where, driver: options.driver, git_sha: sha };
      const next = chain.then(async () => {
        await mkdir(dir, { recursive: true });
        await appendFile(join(dir, file), JSON.stringify(stamped) + '\n');
        return stamped;
      });
      chain = next.catch(() => undefined);
      return next;
    },
  };
}

/** Parses JSON lines. A malformed line stops the read with the file name and line number. */
export function parseJsonLines<T = Record<string, unknown>>(text: string, file = 'input'): T[] {
  const out: T[] = [];
  const rows = text.split('\n');
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!.trim();
    if (row === '') continue;
    let value: unknown;
    try {
      value = JSON.parse(row);
    } catch {
      throw new Error(`${file}:${i + 1}: not valid JSON`);
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${file}:${i + 1}: not a JSON object`);
    }
    out.push(value as T);
  }
  return out;
}

/** Every line of one evidence file. A file that does not exist yet reads as no lines. */
export async function readEvidence<T = Record<string, unknown>>(file: string, dir: string = EVIDENCE_DIR): Promise<T[]> {
  let text: string;
  try {
    text = await readFile(join(dir, file), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  return parseJsonLines<T>(text, file);
}
