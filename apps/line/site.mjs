// Bundles the static copy of the pages (web/site.tsx) into one script. The style sheets are written beside it
// as a file, so the static page is styled before its script runs. Used by `pnpm site:build`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

/** Writes the script of the static copy to `outfile`. */
export async function buildSiteBundle(outfile) {
  await build({
    entryPoints: [here('./web/site.tsx')],
    outfile,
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
}

/** The style sheets of the pages as one text: the tokens, then the rules. */
export function siteCss() {
  return `${readFileSync(here('./web/tokens.css'), 'utf8')}\n${readFileSync(here('./web/app.css'), 'utf8')}`;
}

/** The page shell the Line serves, as text. The static copy is made from it. */
export function shellHtml() {
  return readFileSync(here('./web/index.html'), 'utf8');
}
