// Records the guest page on the laptop stand-in and builds docs/assets/hero.gif, first-screen.png and try.png.
// Steps: type "make the cat jump higher", Go, wait for the dot, hold Wreck everything, wait for the broken game,
// pull the line back one dot, wait for the game to play. Run: pnpm capture (or pnpm capture --stills for the two pictures alone)
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openBrowser, repoRoot, sleep, startDemoLine } from './lib.js';
import type { Page } from './lib.js';

const ASSETS = join(repoRoot, 'docs', 'assets');
const WORK = join(repoRoot, '.sandpit', 'capture', 'frames');
const WIDTH = 1280;
const HEIGHT = 1150;
const GIF_WIDTH = 800;
const FPS = 8;
/** Of each wait for the computer, this much of its start and its end is kept. The middle is cut so the GIF stays near ten seconds. */
const KEEP_START_MS = 350;
const KEEP_END_MS = 350;
const SENTENCE = 'make the cat jump higher';

interface Frame { file: string; at: number; bytes: number }

interface Cut { from: number; to: number; what: string }

/** Takes screenshots one after another until stopped. A wait can be marked so its middle is left out of the GIF. */
function record(page: Page): { frames: Frame[]; cuts: Cut[]; wait<T>(what: string, job: () => Promise<T>): Promise<T>; stop(): Promise<void> } {
  const frames: Frame[] = [];
  const cuts: Cut[] = [];
  let running = true;
  const loop = (async () => {
    while (running) {
      const file = join(WORK, `f${String(frames.length).padStart(4, '0')}.png`);
      const at = Date.now();
      try {
        await page.screenshot(file);
        frames.push({ file, at, bytes: statSync(file).size });
      } catch { /* the page was busy; the next frame will do */ }
      await sleep(60);
    }
  })();
  return {
    frames,
    cuts,
    // Keeps the start and the end of a wait and drops what lies between.
    async wait(what, job) {
      const from = Date.now();
      const out = await job();
      const to = Date.now();
      process.stdout.write(`waited ${((to - from) / 1000).toFixed(1)} s for ${what}\n`);
      if (to - from > KEEP_START_MS + KEEP_END_MS) cuts.push({ from: from + KEEP_START_MS, to: to - KEEP_END_MS, what });
      return out;
    },
    stop: async () => { running = false; await loop; },
  };
}

const centre = (selector: string): string => `(() => { const el = ${selector}; if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`;

async function point(page: Page, selector: string, what: string): Promise<{ x: number; y: number }> {
  const at = await page.evaluate<{ x: number; y: number } | null>(centre(selector));
  if (!at) throw new Error(`could not find ${what}`);
  return at;
}

async function mouse(page: Page, type: 'mousePressed' | 'mouseReleased' | 'mouseMoved', x: number, y: number): Promise<void> {
  await page.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: type === 'mouseMoved' ? 0 : 1 });
}

const button = (text: string): string => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`;
const DOTS = `document.querySelectorAll('.track .dot').length`;
const CURRENT = `(document.querySelector('.dot-current')?.getAttribute('aria-label') ?? '')`;
const MINE_COVER = `document.querySelector('.try-mine .game-cover')`;

function ffmpeg(args: string[]): void {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`ffmpeg failed: ${run.stderr || run.error?.message || 'unknown'}`);
}

function buildGif(all: Frame[], cuts: Cut[], out: string): { seconds: number; cutMs: number } {
  // Each frame is shown until the next one was taken. Frames from the middle of a marked wait are left out.
  const frames = all.filter((frame) => !cuts.some((cut) => frame.at > cut.from && frame.at < cut.to));
  const lines: string[] = ['ffconcat version 1.0'];
  let total = 0;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    const next = frames[i + 1];
    let ms = next ? next.at - frame.at : 800;
    const cut = next ? cuts.find((c) => frame.at <= c.from && next.at >= c.to) : undefined;
    if (cut) ms -= cut.to - cut.from;
    ms = Math.max(40, ms);
    total += ms;
    lines.push(`file '${frame.file}'`, `duration ${(ms / 1000).toFixed(3)}`);
  }
  lines.push(`file '${frames[frames.length - 1]!.file}'`);
  const list = join(WORK, 'frames.txt');
  writeFileSync(list, `${lines.join('\n')}\n`);
  const palette = join(WORK, 'palette.png');
  const scale = `fps=${FPS},scale=${GIF_WIDTH}:-1:flags=lanczos`;
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-vf', `${scale},palettegen=max_colors=128:stats_mode=diff`, palette]);
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-i', palette, '-lavfi', `${scale}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, '-loop', '0', out]);
  return { seconds: total / 1000, cutMs: cuts.reduce((sum, cut) => sum + (cut.to - cut.from), 0) };
}

async function main(): Promise<void> {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  mkdirSync(ASSETS, { recursive: true });
  const line = await startDemoLine();
  const browser = await openBrowser({ width: WIDTH, height: 800 }).catch(async (err: unknown) => { await line.close(); throw err; });
  const { page } = browser;
  try {
    // Stills first: the first screen and the guest page before a visit starts.
    await page.goto(`${line.url}/`);
    await page.waitFor(`${DOTS} > 0`, 'the first screen');
    await sleep(1200);
    // A parked idea from the night shift may be on show. Put it aside so the picture is the game itself.
    if (await page.evaluate<boolean>(`Boolean(${button('Not now')})`)) {
      await page.evaluate(`${button('Not now')}.click()`);
      await page.waitFor(`!${button('Not now')}`, 'the parked idea to go');
      await sleep(1200);
    }
    // The page is taller than the window. Grow the window so the game, the box and the line of dots are in one picture.
    const bottom = await page.evaluate<number>(`Math.ceil((document.querySelector('.track')?.closest('section, .line, div')?.getBoundingClientRect().bottom ?? 0) + window.scrollY)`);
    const full = await page.evaluate<number>(`document.documentElement.scrollHeight`);
    await page.resize(WIDTH, Math.min(Math.max(bottom + 48, 800), full, 1600));
    await sleep(600);
    await page.screenshot(join(ASSETS, 'first-screen.png'));
    await page.resize(WIDTH, 800);

    await page.goto(`${line.url}/try`);
    await page.waitFor(button('Try it yourself'), 'the Try it yourself button');
    await sleep(600);
    await page.screenshot(join(ASSETS, 'try.png'));
    // `pnpm capture --stills` stops here and leaves hero.gif as it is.
    if (process.argv.includes('--stills')) {
      process.stdout.write(`docs/assets: ${readdirSync(ASSETS).join(', ')}\n`);
      return;
    }

    // The visit.
    await page.resize(WIDTH, HEIGHT);
    await page.evaluate(`${button('Try it yourself')}.click()`);
    await page.waitFor(`document.querySelector('.try-grid') && ${DOTS} > 0`, 'the guest computer', 180000);
    await page.waitFor(`!${MINE_COVER}`, 'the game to load', 60000);
    await sleep(1000);
    const before = await page.evaluate<number>(DOTS);

    const recorder = record(page);
    await sleep(700);

    // 1. Type the sentence and press Go.
    await page.evaluate(`document.querySelector('#talk').focus()`);
    await page.type(SENTENCE);
    await sleep(400);
    const go = await point(page, button('Go'), 'the Go button');
    await mouse(page, 'mousePressed', go.x, go.y);
    await mouse(page, 'mouseReleased', go.x, go.y);

    // 2. The dot lands.
    await recorder.wait('the new dot', async () => {
      await page.waitFor(`${DOTS} === ${before + 1} && ${CURRENT}.includes(${JSON.stringify(SENTENCE)}) && ${CURRENT}.includes('Works')`, 'the new dot', 90000);
      await page.waitFor(`!${MINE_COVER}`, 'the changed game to load', 60000);
    });
    await sleep(700);

    // 3. Hold Wreck everything for the second it asks for.
    const wreck = await point(page, `document.querySelector('.wreck-btn')`, 'the Wreck everything button');
    await mouse(page, 'mouseMoved', wreck.x, wreck.y);
    await mouse(page, 'mousePressed', wreck.x, wreck.y);
    await sleep(1250);
    await mouse(page, 'mouseReleased', wreck.x, wreck.y);
    // With reduced motion the page asks "Wreck it?" in place of the hold. Answer it.
    await sleep(300);
    if (await page.evaluate<boolean>(`Boolean(${button('Yes')})`)) {
      const yes = await point(page, button('Yes'), 'the Yes button');
      await mouse(page, 'mousePressed', yes.x, yes.y);
      await mouse(page, 'mouseReleased', yes.x, yes.y);
    }

    // 4. The game is broken.
    await recorder.wait('the broken game', async () => {
      await page.waitFor(`${MINE_COVER} && ${MINE_COVER}.textContent.includes('This game is broken')`, 'the broken game', 120000);
      await page.waitFor(`document.querySelector('.wreck-btn').getAttribute('aria-busy') !== 'true'`, 'the wreck to finish', 120000);
    });
    await sleep(900);

    // 5. Pull the line back one dot: drag the marker onto the dot before it.
    const marker = await point(page, `document.querySelector('.dot-current .marker')`, 'the marker on the line');
    const target = await point(page, `document.querySelectorAll('.track .dot')[${before - 1}]`, 'the dot before');
    await mouse(page, 'mouseMoved', marker.x, marker.y);
    await mouse(page, 'mousePressed', marker.x, marker.y);
    for (let i = 1; i <= 8; i++) {
      await mouse(page, 'mouseMoved', marker.x + ((target.x - marker.x) * i) / 8, marker.y);
      await sleep(70);
    }
    await mouse(page, 'mouseReleased', target.x, marker.y);

    // 6. The game plays again.
    await recorder.wait('the game to play again', async () => {
      await page.waitFor(`${DOTS} >= ${before} && !${CURRENT}.includes(${JSON.stringify(SENTENCE)}) && ${CURRENT}.includes('Works') && !${MINE_COVER}`, 'the game to play again', 120000);
    });
    await sleep(900);
    await recorder.stop();
    // End the visit so the guest computer is free for the next visitor.
    await page.evaluate(`${button('I am done')}?.click()`).catch(() => {});
    await sleep(500);

    const gif = join(ASSETS, 'hero.gif');
    const built = buildGif(recorder.frames, recorder.cuts, gif);
    const bytes = statSync(gif).size;
    const real = (recorder.frames[recorder.frames.length - 1]!.at - recorder.frames[0]!.at) / 1000;
    process.stdout.write(`frames: ${recorder.frames.length} over ${real.toFixed(1)} s; ${(built.cutMs / 1000).toFixed(1)} s of waiting cut\n`);
    process.stdout.write(`docs/assets/hero.gif: ${built.seconds.toFixed(1)} s, ${GIF_WIDTH} px wide, ${(bytes / 1048576).toFixed(2)} MB\n`);
    process.stdout.write(`docs/assets: ${readdirSync(ASSETS).join(', ')}\n`);
    if (bytes >= 4 * 1048576) throw new Error('hero.gif is 4 MB or more');
  } finally {
    await browser.close();
    await line.close();
  }
}

main().then(() => process.exit(0), (err: unknown) => {
  process.stderr.write(`capture: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
