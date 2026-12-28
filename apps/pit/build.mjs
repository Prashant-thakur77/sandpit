// Bundles the pit service and its command into one file, dist/pit.mjs.
// Node built-ins stay external. The pit never imports esbuild: `sandpit build` runs as its own
// process from the globally installed kit, which brings its own esbuild.
import { chmodSync, mkdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

mkdirSync(here('./dist'), { recursive: true });
const result = await build({
  entryPoints: [here('./src/cli.ts')],
  outfile: here('./dist/pit.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['esbuild'],
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
});
const used = Object.values(result.metafile.outputs).flatMap((out) => out.imports).filter((i) => i.external && !i.path.startsWith('node:') && !builtinModules.includes(i.path));
if (used.length > 0) {
  console.error(`dist/pit.mjs must stand alone, but it imports: ${[...new Set(used.map((i) => i.path))].join(', ')}`);
  process.exit(1);
}
chmodSync(here('./dist/pit.mjs'), 0o755);
