import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Tests build whole pit folders. Keep them on the project disk, not a small system temp volume.
const tmp = resolve(import.meta.dirname, '.sandpit/tmp/t');
mkdirSync(tmp, { recursive: true });
process.env.TMPDIR = tmp;

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'bench/test/**/*.test.ts', 'scripts/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'hackathon/**', '**/dist/**'],
    testTimeout: 30000,
    pool: 'forks',
    poolOptions: { forks: { minForks: 1, maxForks: 2 } },
  },
});
