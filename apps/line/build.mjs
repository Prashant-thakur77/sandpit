// Bundles the page's small client into web/dist/app.js.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
mkdirSync(here('./web/dist'), { recursive: true });
await build({
  entryPoints: [here('./web/app.ts')],
  outfile: here('./web/dist/app.js'),
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  legalComments: 'none',
  logLevel: 'warning',
});
