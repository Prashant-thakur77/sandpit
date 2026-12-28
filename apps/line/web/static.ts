// The static copy of the pages: a folder on a file host, with no Line behind it.
// The built index.html of that copy sets `window.__SANDPIT_STATIC__`; the Line's own page does not.
// Files are named from where the app script sits, so the same code reads them from the Line and from a file host.

/** What the static index.html hands the app: the words of the home page, taken from README.md when the site is built. */
export interface StaticInfo { line: string; tagline: string; heroAlt: string; heroNote: string; repo: string }

declare global {
  interface Window { __SANDPIT_STATIC__?: StaticInfo }
}

export const STATIC: StaticInfo | null = typeof window !== 'undefined' && window.__SANDPIT_STATIC__ ? window.__SANDPIT_STATIC__ : null;

/** The address of a file that sits beside the app script: `replay/session.json`, `proof.json`, `assets/hero.gif`. */
export function asset(path: string): string {
  return new URL(path, import.meta.url).href;
}

/** The path of the folder the app script sits in: `/` on a host that serves the copy at its root. */
export function staticBase(): string {
  try {
    return new URL('.', import.meta.url).pathname;
  } catch {
    return '/';
  }
}

/** The path the app shows when a static address names no page. No page has this path, so the not-found view is drawn. */
export const NOT_FOUND = '/not-found';

/**
 * The page a static address names. A path in the hash wins; else the page it was on; else a deep link such as
 * `/proof`; else the home page when the address is the folder the copy sits in (`base`). Any other address names no page.
 */
export function staticPath(hash: string, pathname: string, was: string | null, base = '/'): string {
  if (hash.startsWith('#/')) return hash.slice(1).replace(/\/+$/u, '') || '/';
  if (was !== null) return was;
  const m = /\/(replay|proof)\/?$/u.exec(pathname);
  if (m) return `/${m[1]}`;
  const root = base.endsWith('/') ? base : `${base}/`;
  const at = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return at === root || pathname === `${root}index.html` ? '/' : NOT_FOUND;
}
