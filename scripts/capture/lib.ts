// Drives a headless Chrome that is already on this machine through the DevTools protocol.
// No dependency: the browser is started with --remote-debugging-port and spoken to over Node's own WebSocket.
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** The first Chrome found on this machine, or null. */
export function findChrome(): string | null {
  if (process.env.SANDPIT_CHROME) return process.env.SANDPIT_CHROME;
  for (const name of ['google-chrome', 'chromium', 'chromium-browser']) {
    const found = spawnSync('which', [name], { encoding: 'utf8' });
    const path = found.stdout.trim();
    if (found.status === 0 && path) return path;
  }
  return null;
}

interface Pending { resolve(value: unknown): void; reject(err: Error): void }

export interface Page {
  send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  /** Runs an expression in the page and returns its value. Promises are awaited. */
  evaluate<T = unknown>(expression: string): Promise<T>;
  goto(url: string): Promise<void>;
  /** Waits until the expression is truthy in the page. */
  waitFor(expression: string, what: string, timeoutMs?: number): Promise<void>;
  /** A PNG of the window as it is now. */
  screenshot(file: string): Promise<void>;
  key(key: string, code: string, keyCode: number, modifiers?: number): Promise<void>;
  type(text: string): Promise<void>;
  resize(width: number, height: number): Promise<void>;
}

export interface Browser { page: Page; close(): Promise<void> }

/** Starts headless Chrome with a throwaway profile and connects to its first page. */
export async function openBrowser(options: { width: number; height: number; port?: number }): Promise<Browser> {
  const chrome = findChrome();
  if (!chrome) throw new Error('no Chrome found: looked for google-chrome, chromium and chromium-browser');
  const port = options.port ?? 9300 + Math.floor(Math.random() * 400);
  // The throwaway profile sits on the project disk (ignored by git), not on a small system temp volume.
  const profiles = join(repoRoot, '.sandpit', 'capture');
  mkdirSync(profiles, { recursive: true });
  const profile = mkdtempSync(join(profiles, 'chrome-'));
  const child: ChildProcess = spawn(chrome, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    `--window-size=${options.width},${options.height}`,
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    'about:blank',
  ], { stdio: 'ignore' });

  let target: { webSocketDebuggerUrl?: string; type?: string } | undefined;
  for (let i = 0; i < 100 && !target; i++) {
    await sleep(100);
    try {
      const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { webSocketDebuggerUrl?: string; type?: string }[];
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch { /* not listening yet */ }
  }
  const stop = async (): Promise<void> => {
    child.kill('SIGTERM');
    await sleep(300);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  if (!target?.webSocketDebuggerUrl) {
    await stop();
    throw new Error(`Chrome at ${chrome} did not open a DevTools port`);
  }

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((done, fail) => {
    socket.addEventListener('open', () => done(), { once: true });
    socket.addEventListener('error', () => fail(new Error('could not connect to Chrome')), { once: true });
  });
  let nextId = 1;
  const pending = new Map<number, Pending>();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } };
    if (message.id === undefined) return;
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  });
  const send = <T>(method: string, params: Record<string, unknown> = {}): Promise<T> =>
    new Promise<T>((done, fail) => {
      const id = nextId++;
      pending.set(id, { resolve: (value) => done(value as T), reject: fail });
      socket.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async <T>(expression: string): Promise<T> => {
    const out = await send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (out.exceptionDetails) throw new Error(`page script failed: ${out.exceptionDetails.exception?.description ?? out.exceptionDetails.text}`);
    return out.result.value as T;
  };
  const waitFor = async (expression: string, what: string, timeoutMs = 30000): Promise<void> => {
    const end = Date.now() + timeoutMs;
    for (;;) {
      if (await evaluate<boolean>(`Boolean(${expression})`).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await sleep(150);
    }
  };
  const resize = async (width: number, height: number): Promise<void> => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await resize(options.width, options.height);
  // Headless Chrome may report reduced motion. The pages are shown as most visitors see them.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }, { name: 'prefers-color-scheme', value: 'light' }] });

  const page: Page = {
    send,
    evaluate,
    waitFor,
    resize,
    async goto(url) {
      await send('Page.navigate', { url });
      await waitFor('document.readyState === "complete"', `${url} to load`);
    },
    async screenshot(file) {
      const shot = await send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, Buffer.from(shot.data, 'base64'));
    },
    async key(key, code, keyCode, modifiers = 0) {
      const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    async type(text) {
      for (const char of text) {
        await send('Input.dispatchKeyEvent', { type: 'char', text: char });
        await sleep(30);
      }
    },
  };
  return {
    page,
    async close() {
      try { socket.close(); } catch { /* already closed */ }
      await stop();
    },
  };
}

export interface DemoLine { url: string; close(): Promise<void> }

/**
 * The sample line for captures and page checks. With SANDPIT_URL set, that running Line is used.
 * Otherwise a new one is started on its own port and data folder and closed afterwards.
 */
export async function startDemoLine(port = Number(process.env.SANDPIT_CAPTURE_PORT ?? 8793)): Promise<DemoLine> {
  if (process.env.SANDPIT_URL) return { url: process.env.SANDPIT_URL.replace(/\/$/, ''), close: async () => {} };
  const { runDemo } = await import('../demo.js');
  const lines: string[] = [];
  const result = await runDemo({ port, dataRoot: join(repoRoot, '.sandpit', 'capture'), print: (text) => { lines.push(text); } });
  if (!result.ok) {
    await result.line.close();
    throw new Error(`the sample line did not come up clean:\n${lines.join('\n')}`);
  }
  return { url: result.line.url, close: () => result.line.close() };
}
