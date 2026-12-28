// Pictures of the static copy, to look it over: the home page, the recording part way through, and what we measured,
// each at a wide and a narrow window. Written to `.sandpit/shots/`. Fails if any page asked the server for an API path.
// Usage: pnpm site:build && tsx scripts/capture/site.ts
import { join } from 'node:path';
import { serveSite } from '../site-serve.js';
import { openBrowser, repoRoot, sleep } from './lib.js';

const site = await serveSite(join(repoRoot, 'site', 'dist'));
const out = join(repoRoot, '.sandpit', 'shots');
const browser = await openBrowser({ width: 1280, height: 900 });
let failed = false;
try {
  const { page } = browser;
  for (const [width, height] of [[1280, 900], [390, 844]] as const) {
    await page.resize(width, height);
    await page.goto(`${site.url}/`);
    await page.waitFor('document.querySelector("h1")', 'the home page');
    await sleep(400);
    await page.screenshot(join(out, `home-${width}.png`));

    await page.goto(`${site.url}/#/replay`);
    await page.waitFor('document.querySelector(".replay-steps")', 'the recording');
    await page.evaluate('[...document.querySelectorAll(".replay-controls button")][0].click()');
    await sleep(6500);
    await page.screenshot(join(out, `replay-${width}.png`));
    await page.evaluate('[...document.querySelectorAll(".replay-controls button")][1].click()');
    await page.evaluate('window.scrollTo(0, 700)');
    await sleep(300);
    await page.screenshot(join(out, `replay-low-${width}.png`));

    for (const [name, words] of [['wreck', 'red button'], ['back', 'pulled back'], ['folder', 'family folder']] as const) {
      await page.evaluate(`window.scrollTo(0, 0); [...document.querySelectorAll(".replay-steps button")].find((b) => b.textContent.includes(${JSON.stringify(words)})).click()`);
      await sleep(500);
      await page.screenshot(join(out, `replay-${name}-${width}.png`));
    }
    await page.evaluate('window.scrollTo(0, 600)');
    await sleep(200);
    await page.screenshot(join(out, `replay-folder-low-${width}.png`));

    // A deep link by path, as a host that reads `_redirects` serves it.
    await page.goto(`${site.url}/proof`);
    await page.waitFor('document.querySelector("table")', 'the proof tables');
    await sleep(300);
    await page.screenshot(join(out, `proof-${width}.png`));
    await page.evaluate('window.scrollTo(0, 1400)');
    await sleep(200);
    await page.screenshot(join(out, `proof-low-${width}.png`));
  }
} catch (err) {
  failed = true;
  process.stderr.write(`capture: ${err instanceof Error ? err.message : 'failed'}\n`);
} finally {
  await browser.close();
  await site.close();
}
const api = site.asked.filter((path) => path.startsWith('/api/'));
process.stdout.write(`asked for: ${[...new Set(site.asked)].join(' ')}\n`);
if (api.length > 0) { process.stderr.write(`a static page asked for ${api.join(', ')}\n`); failed = true; }
process.exit(failed ? 1 : 0);
