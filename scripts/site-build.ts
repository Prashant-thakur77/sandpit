// `pnpm site:build`: writes `site/dist/`, a folder any file host can serve with no Line behind it.
// In it: index.html (the page shell, marked as the static copy), app.js and app.css, the recording
// (`replay/`, copied from site/replay), `proof.json` (the tables of "What we measured", built from
// docs/evidence by the code the Line's proof page uses, with the reducers `pnpm claims` uses), the
// hero picture and the picture a link preview shows. The host serves the page shell for a deep link such as
// /proof (see site/wrangler.jsonc); for any other address the app draws a short not-found view.
// The build stops if `pnpm claims` would fail: a document and this page then say the same numbers.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildSiteBundle, shellHtml, siteCss } from '../apps/line/site.mjs';
import { buildProof, createWorld, repoRoot } from '../apps/line/src/index.js';
import type { Proof } from '../apps/line/src/index.js';
import { checkClaims } from './claims-check.js';

export const REPOSITORY = 'https://github.com/Prashant-thakur77/sandpit';
/** The address the static copy is served at. A link preview needs the whole address of its picture. */
export const SITE_URL = 'https://sandpit.prashantthakur.dev';
/** The picture a link preview shows: the first screen of the laptop demo. */
export const PREVIEW_PICTURE = 'assets/first-screen.png';
export const PREVIEW_ALT = "The child's page in the laptop demo, with a sample game and its line of dots.";

/** The words of the home page. They are read from README.md, so the page and the README say the same thing. */
export interface HomeWords { line: string; tagline: string; heroAlt: string; heroNote: string; repo: string }

/** Reads the one-sentence line (the bold paragraph), the tagline under it, and the hero picture's text and note. */
export function homeWords(readme: string): HomeWords {
  const paragraphs = readme.split(/\n\s*\n/u).map((p) => p.trim()).filter((p) => p !== '');
  const at = paragraphs.findIndex((p) => /^\*\*[^*]+\*\*$/u.test(p));
  const line = at >= 0 ? (paragraphs[at] as string).slice(2, -2).trim() : '';
  const tagline = at >= 0 ? paragraphs[at + 1] ?? '' : '';
  const hero = /!\[([^\]]+)\]\(docs\/assets\/hero\.gif\)/u.exec(readme);
  const heroAt = paragraphs.findIndex((p) => p.includes('(docs/assets/hero.gif)'));
  const note = /^\*([^*]+)\*$/u.exec(heroAt >= 0 ? paragraphs[heroAt + 1] ?? '' : '');
  if (line === '' || tagline === '' || /^[#!|*]/u.test(tagline) || !hero || !note) throw new Error('README.md does not have the line, the tagline and the hero picture where the site reads them');
  return { line, tagline, heroAlt: hero[1] as string, heroNote: (note[1] as string).trim(), repo: REPOSITORY };
}

const escapeHtml = (text: string): string => text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');

/** The description and the link-preview tags of the static index.html. The words are the README's. */
export function previewTags(words: HomeWords): string {
  const tags: [string, string, string][] = [
    ['name', 'description', words.line],
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', 'Sandpit'],
    ['property', 'og:url', `${SITE_URL}/`],
    ['property', 'og:title', `Sandpit: ${words.tagline}`],
    ['property', 'og:description', words.line],
    ['property', 'og:image', `${SITE_URL}/${PREVIEW_PICTURE}`],
    ['property', 'og:image:alt', PREVIEW_ALT],
    ['name', 'twitter:card', 'summary_large_image'],
  ];
  return tags.map(([kind, name, content]) => `<meta ${kind}="${name}" content="${escapeHtml(content)}">`).join('\n');
}

/** The static index.html: the Line's page shell with relative files, the flag the app reads, and words for a reader with no script. */
export function staticIndex(shell: string, words: HomeWords): string {
  const flag = JSON.stringify(words).replace(/</gu, '\\u003c');
  const noscript = `<noscript>\n  <h1>Sandpit</h1>\n  <p>${escapeHtml(words.tagline)}</p>\n  <p>${escapeHtml(words.line)}</p>\n  <p>This page needs JavaScript to play the recording. <a href="${words.repo}">Read the code</a>.</p>\n</noscript>`;
  const html = shell
    .replace(/<noscript>[\s\S]*?<\/noscript>/u, noscript)
    .replace('<title>Sandpit</title>', `<title>Sandpit</title>\n<base href="/">\n${previewTags(words)}\n<link rel="icon" href="data:,">\n<link rel="stylesheet" href="./app.css">`)
    .replace('<script type="module" src="/app.js"></script>', `<script>window.__SANDPIT_STATIC__=${flag};</script>\n<script type="module" src="./app.js"></script>`);
  if (!html.includes('__SANDPIT_STATIC__') || !html.includes('./app.css') || html.includes('src="/app.js"')) throw new Error('the page shell has changed: the static index could not be made from it');
  return html;
}

function gitSha(repoDir: string): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

/** The tables that are counted from a Line's database, not from a file. */
const LINE_TABLES: readonly string[] = ['natural', 'visits'];

/** The proof tables from docs/evidence alone: a Line with an empty database and no live results, on the laptop stand-in. */
export async function staticProof(repoDir: string, dataDir: string = join(repoDir, '.sandpit', 'site-build')): Promise<Proof> {
  rmSync(dataDir, { recursive: true, force: true });
  const world = createWorld({ repoDir, env: { SANDPIT_DRIVER: 'local', SANDPIT_CONNECTORS: 'local', SANDPIT_DATA: dataDir, SANDPIT_EVIDENCE: join(repoDir, 'docs', 'evidence'), SANDPIT_GIT_SHA: gitSha(repoDir), SANDPIT_BUILT_AT: new Date().toISOString() } });
  try {
    const proof = await buildProof(world);
    // Tables counted from a Line's own database, and results a Line holds that are not in the repository yet,
    // have no place in a copy with no Line behind it. Every table left is built from a file in docs/evidence.
    return { ...proof, sections: proof.sections.filter((s) => !s.live && !LINE_TABLES.includes(s.key)) };
  } finally {
    await world.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

export interface SiteResult { outDir: string; files: string[] }

export async function buildSite(options: { outDir?: string; replayDir?: string; /** A scratch folder for the empty Line the tables are built with. */ dataDir?: string; print?: (line: string) => void } = {}): Promise<SiteResult> {
  const print = options.print ?? ((text: string) => { process.stdout.write(`${text}\n`); });
  const repoDir = repoRoot();
  const outDir = resolve(options.outDir ?? join(repoDir, 'site', 'dist'));
  const replayDir = resolve(options.replayDir ?? join(repoDir, 'site', 'replay'));
  if (!existsSync(join(replayDir, 'session.json'))) throw new Error('there is no recording: run `pnpm record`');

  const claims = await checkClaims();
  if (!claims.ok) throw new Error(`pnpm claims fails, so the site is not built: ${claims.failures.slice(0, 3).join('; ')}`);

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, 'replay'), { recursive: true });
  mkdirSync(join(outDir, 'assets'), { recursive: true });

  const words = homeWords(readFileSync(join(repoDir, 'README.md'), 'utf8'));
  writeFileSync(join(outDir, 'index.html'), staticIndex(shellHtml(), words));
  await buildSiteBundle(join(outDir, 'app.js'));
  writeFileSync(join(outDir, 'app.css'), siteCss());
  for (const name of readdirSync(replayDir)) {
    if (name === 'session.json' || /^dot-\d+\.html$/u.test(name)) cpSync(join(replayDir, name), join(outDir, 'replay', name));
  }
  const proof = await staticProof(repoDir, options.dataDir);
  writeFileSync(join(outDir, 'proof.json'), `${JSON.stringify(proof)}\n`);
  cpSync(join(repoDir, 'docs', 'assets', 'hero.gif'), join(outDir, 'assets', 'hero.gif'));
  cpSync(join(repoDir, 'docs', 'assets', 'first-screen.png'), join(outDir, PREVIEW_PICTURE));
  // A file host that reads this serves the page shell for /replay and /proof; hash links work without it.

  const files = (readdirSync(outDir, { recursive: true }) as string[]).filter((name) => statSync(join(outDir, name)).isFile()).sort();
  print(`wrote ${outDir}: ${proof.sections.length} proof tables, ${readdirSync(join(outDir, 'replay')).length} recording files`);
  return { outDir, files };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  await buildSite().catch((err: unknown) => {
    process.stderr.write(`site:build: ${err instanceof Error ? err.message : 'failed'}\n`);
    process.exit(1);
  });
}
