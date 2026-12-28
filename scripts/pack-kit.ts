// The last step of `pnpm build`: packs the game kit into `.sandpit/kit/`, where `pnpm setup:sprites` reads the
// tarball it writes to the pit. Older tarballs in the folder are removed, so the folder holds the one just built.
// Usage: tsx scripts/pack-kit.ts [folder]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SETUP_FILES } from '../packages/core/src/platform.js';

const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Packs the kit into `dest` (default `.sandpit/kit` in the repository) and returns the tarball's path. */
export function packKit(dest: string = join(repoDir, SETUP_FILES.kit.local)): string {
  const dir = resolve(dest);
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) if (name.endsWith('.tgz')) rmSync(join(dir, name));
  execFileSync('pnpm', ['--filter', '@sandpit/kit', 'pack', '--pack-destination', dir], { cwd: repoDir, stdio: ['ignore', 'ignore', 'inherit'], timeout: 170_000 });
  const made = readdirSync(dir).find((name) => name.endsWith('.tgz'));
  if (!made) throw new Error('packing the kit made no tarball');
  return join(dir, made);
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  try {
    const path = packKit(process.argv[2]);
    process.stdout.write(`packed the kit: ${path.startsWith(repoDir) ? path.slice(repoDir.length + 1) : path}\n`);
  } catch (err) {
    process.stderr.write(`pack-kit: ${err instanceof Error ? err.message : 'failed'}\n`);
    process.exit(1);
  }
}
