// Compares our tracked files with a folder of study material and reports any file
// that is identical, or shares a run of 8 or more matching non-trivial lines.
// Usage: tsx scripts/check-reference.ts <reference-dir>
// Exits 0 when nothing matches, 1 when something does, 2 when the folder is missing.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

const RUN = 8;
const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.sh', '.css', '.html', '.md', '.sql', '.json', '.yml', '.yaml', '.toml']);
const SKIP_NAMES = new Set(['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb', 'LICENSE', 'tsconfig.json', 'tsconfig.base.json', '.gitignore', '.gitkeep']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'vendor', 'target']);

// A line counts only if it carries real content: long enough and not just brackets or imports.
function meaningful(line: string): string | null {
  const t = line.trim().replace(/\s+/g, ' ');
  if (t.length < 24) return null;
  if (/^(import |export \* |from |\/\/|#|\*|\/\*|<\/?[a-z]+>?$|[{}()\[\];,]+$)/.test(t)) return null;
  return t;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const s = statSync(p, { throwIfNoEntry: false });
    if (!s) continue;
    if (s.isDirectory()) walk(p, out);
    else if (s.isFile() && s.size < 1_000_000 && TEXT_EXT.has(extname(name)) && !SKIP_NAMES.has(name)) out.push(p);
  }
  return out;
}

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

function main(): number {
  const ref = process.argv[2];
  if (!ref || !existsSync(ref)) {
    console.log(`reference folder not found: ${ref ?? '(none given)'}`);
    return 2;
  }
  const ours = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && TEXT_EXT.has(extname(f)) && !SKIP_NAMES.has(f.split('/').pop() ?? ''));

  // Index every run of RUN meaningful lines in the reference folder by hash.
  const fileHashes = new Map<string, string>();
  const runs = new Map<string, string>();
  for (const f of walk(ref)) {
    const body = readFileSync(f);
    fileHashes.set(sha(body), f);
    const lines = body.toString('utf8').split('\n').map(meaningful).filter((l): l is string => l !== null);
    for (let i = 0; i + RUN <= lines.length; i++) runs.set(sha(lines.slice(i, i + RUN).join('\n')), f);
  }

  const hits: string[] = [];
  for (const f of ours) {
    if (!existsSync(f)) continue;
    const body = readFileSync(f);
    const same = fileHashes.get(sha(body));
    if (same && body.length > 200) {
      hits.push(`${f}: identical to ${same}`);
      continue;
    }
    const lines = body.toString('utf8').split('\n').map(meaningful).filter((l): l is string => l !== null);
    for (let i = 0; i + RUN <= lines.length; i++) {
      const m = runs.get(sha(lines.slice(i, i + RUN).join('\n')));
      if (m) {
        hits.push(`${f}: ${RUN} matching lines with ${m} (starts "${lines[i]?.slice(0, 60)}")`);
        break;
      }
    }
  }

  console.log(`checked ${ours.length} tracked files against ${fileHashes.size} reference files`);
  for (const h of hits) console.log(`MATCH ${h}`);
  console.log(hits.length === 0 ? 'no matches' : `${hits.length} matches`);
  return hits.length === 0 ? 0 : 1;
}

process.exit(main());
