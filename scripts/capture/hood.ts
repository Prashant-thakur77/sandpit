// Pictures of the look-inside pages for a check by eye: /hood, the dot panel, /compare and the game picker,
// at two widths and in each look. They go to .sandpit/shots and are not part of the docs.
// Run: SANDPIT_PORT=<a free port> tsx scripts/capture/hood.ts
import { join } from 'node:path';
import { openBrowser, repoRoot, sleep, startDemoLine } from './lib.js';
import type { Page } from './lib.js';

const OUT = join(repoRoot, '.sandpit', 'shots');
const WIDTHS = [1280, 390];
const LOOKS = (process.env.SANDPIT_SHOT_LOOKS ?? 'sand,sweater,plain').split(',');

const clickText = (selector: string, text: string): string =>
  `(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((n) => (n.textContent || '').trim().startsWith(${JSON.stringify(text)})); if (!el) return false; el.click(); return true; })()`;

async function whole(page: Page, width: number, file: string): Promise<void> {
  await page.resize(width, 900);
  await sleep(250);
  const height = await page.evaluate<number>('Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)');
  await page.resize(width, Math.min(Math.max(height, 600), 6000));
  await sleep(250);
  await page.screenshot(file);
  const wide = await page.evaluate<number>('document.documentElement.scrollWidth - window.innerWidth');
  if (wide > 1) process.stdout.write(`TOO WIDE by ${wide}px: ${file}\n`);
}

const line = await startDemoLine(Number(process.env.SANDPIT_PORT ?? 8795));
const browser = await openBrowser({ width: 1280, height: 900 });
try {
  const { page } = browser;
  for (const look of LOOKS) {
    await page.goto(`${line.url}/hood`);
    await page.evaluate(`localStorage.setItem('sandpit.look', ${JSON.stringify(look)})`);
    for (const width of WIDTHS) {
      const shot = (name: string): string => join(OUT, `${name}-${look}-${width}.png`);
      await page.resize(width, 900);
      await page.goto(`${line.url}/hood`);
      await page.waitFor('document.querySelector(".hood-grid")', 'the hood page');
      await sleep(600);
      await whole(page, width, shot('hood'));

      await page.goto(`${line.url}/`);
      await page.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Look inside')`, 'the line');
      await page.evaluate(clickText('button', 'Look inside'));
      await page.waitFor('document.querySelector(".inside-body")', 'the dot panel');
      await sleep(400);
      await whole(page, width, shot('inside'));

      await page.goto(`${line.url}/`);
      await page.waitFor('document.querySelector(".games summary")', 'the games panel');
      await page.evaluate('document.querySelector(".games details").open = true');
      await page.evaluate('document.querySelector(".games").scrollIntoView()');
      await sleep(300);
      await whole(page, width, shot('games'));

      await page.goto(`${line.url}/compare`);
      await page.waitFor('document.querySelector(".cmp-grid")', 'the compare page');
      await sleep(500);
      await whole(page, width, shot('compare'));
    }
  }
} finally {
  await browser.close();
  await line.close();
}
process.stdout.write(`pictures are in ${OUT}\n`);
