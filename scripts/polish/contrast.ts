// The contrast check: runs the pages' own check (apps/line/web/check/contrast.mjs) and passes its result on.
// Run: tsx scripts/polish/contrast.ts
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { REPO_ROOT } from './text.js';

export const CONTRAST_CHECK = 'apps/line/web/check/contrast.mjs';

export function checkContrast(root: string = REPO_ROOT): { ok: boolean; output: string } {
  const run = spawnSync(process.execPath, [join(root, CONTRAST_CHECK)], { cwd: root, encoding: 'utf8' });
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}${run.error ? `${run.error.message}\n` : ''}`;
  return { ok: run.status === 0, output };
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  const result = checkContrast();
  process.stdout.write(result.output);
  process.exit(result.ok ? 0 : 1);
}
