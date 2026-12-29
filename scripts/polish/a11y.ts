// The page check: a small set of rules run on each page in a headless Chrome that is already on this machine.
//   1. every button and link has a name
//   2. every input has a label
//   3. every image or drawing that carries meaning has a text for it
//   4. the page has one h1
//   5. focus can be seen on each of the first ten tab stops
// This is not a full accessibility audit. It looks at each page as it loads, with the sample line.
// Run: tsx scripts/polish/a11y.ts   (SANDPIT_URL=<a running Line> to use that one)
import { resolve } from 'node:path';
import { openBrowser, sleep, startDemoLine } from '../capture/lib.js';
import type { Page } from '../capture/lib.js';

export const PAGES = (process.env.SANDPIT_A11Y_PAGES ?? '/,/try,/notebook,/acts,/proof,/grown-ups,/replay,/sweater,/hood,/compare').split(',');
export const TAB_STOPS = 10;

export interface PageProblem { page: string; rule: string; what: string }

// Runs in the page. Returns one line per broken rule.
const RULES = `(() => {
  const out = [];
  const shown = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden || n.getAttribute('aria-hidden') === 'true') return false;
      const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden') return false;
    }
    return true;
  };
  const byIds = (ids) => (ids || '').split(/\\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
  const textOf = (el) => {
    let text = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3) text += node.textContent;
      else if (node.nodeType === 1) {
        if (node.getAttribute('aria-hidden') === 'true') continue;
        if (node.tagName === 'IMG') text += node.getAttribute('alt') ?? '';
        else if (node.tagName.toLowerCase() === 'svg') text += node.getAttribute('aria-label') ?? node.querySelector('title')?.textContent ?? '';
        else text += textOf(node);
      }
    }
    return text;
  };
  const name = (el) => (el.getAttribute('aria-label') || byIds(el.getAttribute('aria-labelledby')) || textOf(el) || el.getAttribute('title') || '').trim();
  const tell = (el) => {
    const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).join('.') : '';
    return '<' + el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls + '>';
  };

  for (const el of document.querySelectorAll('button, a[href], [role="button"], [role="link"], [role="tab"], summary')) {
    if (shown(el) && name(el) === '') out.push({ rule: 'name', what: 'no name on ' + tell(el) });
  }
  for (const el of document.querySelectorAll('input, select, textarea')) {
    if (!shown(el) || el.type === 'hidden') continue;
    const label = (el.labels && [...el.labels].map((l) => l.textContent).join(' ').trim()) || el.getAttribute('aria-label') || byIds(el.getAttribute('aria-labelledby')) || el.getAttribute('title') || '';
    if (label.trim() === '') out.push({ rule: 'label', what: 'no label on ' + tell(el) });
  }
  for (const el of document.querySelectorAll('img')) {
    if (shown(el) && !el.hasAttribute('alt')) out.push({ rule: 'image', what: 'no alt on ' + tell(el) });
  }
  for (const el of document.querySelectorAll('svg, canvas, [role="img"]')) {
    if (!shown(el)) continue;
    const role = el.getAttribute('role');
    if (role === 'presentation' || role === 'none') continue;
    const text = el.getAttribute('aria-label') || byIds(el.getAttribute('aria-labelledby')) || el.querySelector(':scope > title')?.textContent || el.getAttribute('title') || '';
    if (text.trim() === '') out.push({ rule: 'image', what: 'a drawing with no title and not marked as decoration: ' + tell(el) + ' in ' + tell(el.parentElement) });
  }
  for (const el of document.querySelectorAll('iframe')) {
    if (shown(el) && !(el.getAttribute('title') || el.getAttribute('aria-label'))) out.push({ rule: 'image', what: 'no title on ' + tell(el) });
  }
  const h1 = [...document.querySelectorAll('h1')].filter(shown).length;
  if (h1 !== 1) out.push({ rule: 'h1', what: 'the page has ' + h1 + ' h1 headings' });
  return out;
})()`;

// Runs in the page after a Tab press. Says what has focus and whether the focus can be seen.
const FOCUS = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return { none: true };
  if (el.tagName === 'IFRAME') return { frame: true };
  const s = getComputedStyle(el);
  const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
  const shadow = s.boxShadow !== 'none';
  const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).join('.') : '';
  return { seen: outline || shadow, outlineOnly: outline, who: '<' + el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls + '> ' + (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40) };
})()`;

async function checkPage(page: Page, base: string, path: string): Promise<PageProblem[]> {
  const out: PageProblem[] = [];
  await page.goto(`${base}${path}`);
  await page.waitFor(`document.querySelector('main, #root > *, #app > *, body > div')`, `${path} to draw`, 20000).catch(() => {});
  await sleep(1500);
  for (const found of await page.evaluate<{ rule: string; what: string }[]>(RULES)) out.push({ page: path, ...found });

  await page.evaluate(`(document.activeElement && document.activeElement.blur && document.activeElement.blur(), window.focus(), true)`);
  const seenBefore = new Set<string>();
  for (let i = 1; i <= TAB_STOPS; i++) {
    await page.key('Tab', 'Tab', 9);
    await sleep(120);
    const focus = await page.evaluate<{ none?: boolean; frame?: boolean; seen?: boolean; who?: string }>(FOCUS);
    if (process.env.SANDPIT_A11Y_VERBOSE) process.stdout.write(`  ${path} tab ${i}: ${focus.none ? 'nothing' : focus.frame ? 'a frame' : `${focus.seen ? 'ring' : 'NO RING'} ${focus.who ?? ''}`}\n`);
    if (focus.none) { if (i === 1) out.push({ page: path, rule: 'focus', what: 'Tab moved focus to nothing' }); break; }
    if (focus.frame) continue;
    if (!focus.seen && focus.who && !seenBefore.has(focus.who)) {
      seenBefore.add(focus.who);
      out.push({ page: path, rule: 'focus', what: `tab stop ${i} shows no focus ring: ${focus.who}` });
    }
  }
  return out;
}

export async function checkPages(): Promise<{ ok: boolean; lines: string[]; problems: PageProblem[] }> {
  const lines: string[] = [];
  const problems: PageProblem[] = [];
  const line = await startDemoLine();
  try {
    const browser = await openBrowser({ width: 1280, height: 900 });
    try {
      for (const path of PAGES) {
        const found = await checkPage(browser.page, line.url, path);
        lines.push(`${found.length === 0 ? 'ok  ' : 'FAIL'} ${path}`);
        for (const p of found) lines.push(`  [${p.rule}] ${p.what}`);
        problems.push(...found);
      }
    } finally {
      await browser.close();
    }
  } finally {
    await line.close();
  }
  return { ok: problems.length === 0, lines, problems };
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  checkPages().then((result) => {
    process.stdout.write(`${result.lines.join('\n')}\n${result.ok ? 'Page check passed.' : `Page check failed: ${result.problems.length} problem(s) on the pages.`}\n`);
    process.exit(result.ok ? 0 : 1);
  }, (err: unknown) => {
    process.stderr.write(`Page check could not run: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
