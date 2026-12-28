// Bundles the pages (React, with the style sheets as text) into web/dist/app.js, and the Line
// itself into dist/line.mjs (the server) and dist/cli.mjs (the automations' command), one file each.
// Node built-ins stay external; everything else is inside, so a Sprite needs node and these files.
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
mkdirSync(here('./web/dist'), { recursive: true });
await build({
  entryPoints: [here('./web/app.tsx')],
  outfile: here('./web/dist/app.js'),
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  loader: { '.css': 'text' },
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
  logLevel: 'warning',
});

// dist/<name>.mjs sits two folders under apps/, as src/<name>.ts does, so `new URL('../../..', import.meta.url)`
// in the bundle names the same root and the server finds apps/line/web beside it.
const nodeBundles = [
  ['./src/main.ts', './dist/line.mjs'],
  ['./src/cli.ts', './dist/cli.mjs'],
].filter(([entry]) => existsSync(here(entry)));

mkdirSync(here('./dist'), { recursive: true });
for (const [entry, outfile] of nodeBundles) {
  const result = await build({
    entryPoints: [here(entry)],
    outfile: here(outfile),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    // A bundled CommonJS dependency may call require(); an ES module has none until it is made.
    banner: { js: "import { createRequire as __sandpitCreateRequire } from 'node:module';\nconst require = __sandpitCreateRequire(import.meta.url);" },
    legalComments: 'none',
    logLevel: 'warning',
    metafile: true,
  });
  const used = Object.values(result.metafile.outputs).flatMap((out) => out.imports).filter((i) => i.external && !i.path.startsWith('node:') && !builtinModules.includes(i.path));
  if (used.length > 0) {
    console.error(`${outfile} must stand alone, but it imports: ${[...new Set(used.map((i) => i.path))].join(', ')}`);
    process.exit(1);
  }
  chmodSync(here(outfile), 0o755);
}
