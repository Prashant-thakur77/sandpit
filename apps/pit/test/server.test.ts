// The pit service, route by route, against a real golden pit: the kit installed from its
// tarball, the sandpit command on PATH, a project history, a first build.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readPitSettings, settingsFile } from '../src/index.js';
import { appFor, cleanTemp, copyPit, gameJson, gitOut, makeGolden, pitDir, post, sseEvents, tempDir } from './helpers.js';
import type { Golden, TestPit } from './helpers.js';

let goldenPit: Golden;

beforeAll(async () => {
  goldenPit = await makeGolden();
  if (!goldenPit.offline) console.warn('pit tests: npm install --offline failed, so the kit was installed with plain npm install');
}, 400_000);

afterAll(() => {
  cleanTemp();
});

const JUMP = { patch: [{ op: 'replace', path: '/hero/jump', value: 650 }], sentence: 'make the cat jump higher', dotId: 9 };

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const at = probe.address();
      const port = typeof at === 'object' && at ? at.port : 0;
      probe.close(() => done(port));
    });
  });
}

// Runs `pit serve` from source, as its own process.
function serve(pit: TestPit, port: number): { child: ReturnType<typeof spawn>; out: () => string; exited: Promise<number | null> } {
  const child = spawn(process.execPath, ['--import', 'tsx', join(pitDir, 'src', 'cli.ts'), 'serve'], {
    cwd: pitDir,
    env: { ...pit.env, PORT: String(port) } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let text = '';
  child.stdout?.on('data', (chunk: Buffer) => { text += chunk.toString('utf8'); });
  child.stderr?.on('data', (chunk: Buffer) => { text += chunk.toString('utf8'); });
  const exited = new Promise<number | null>((done) => { child.once('exit', (code) => done(code)); });
  return { child, out: () => text, exited };
}

describe('the golden pit', () => {
  it('holds a game, its own kit, the global tool, settings and one commit', () => {
    expect(existsSync(join(goldenPit.game, 'node_modules', '@sandpit', 'kit', 'package.json'))).toBe(true);
    expect(existsSync(join(goldenPit.prefix, 'bin', 'sandpit'))).toBe(true);
    expect(existsSync(join(goldenPit.game, 'dist', 'index.html'))).toBe(true);
    expect(readPitSettings(goldenPit.home)).toEqual({ version: 1, gameDir: 'game', seed: 1, alias: 'sample', port: 8080 });
    expect(gitOut(goldenPit, ['log', '--format=%an <%ae> %s'])).toBe('Sandpit <sandpit@localhost> start: cat template');
    expect(gitOut(goldenPit, ['ls-files'])).not.toMatch(/node_modules|dist\//u);
  });
});

describe('reading routes', () => {
  it('GET /health names the boot, the kit and the game', async () => {
    const res = await appFor(goldenPit).request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, bootId: 'boot-1', kit: '0.1.0', game: 'Cat Game' });
  });

  it('GET /game serves the built files with their content types', async () => {
    const app = appFor(goldenPit);
    const page = await app.request('/game/');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await page.text()).toBe(readFileSync(join(goldenPit.game, 'dist', 'index.html'), 'utf8'));
    const bare = await app.request('/game');
    expect(bare.status).toBe(200);
    const code = await app.request('/game/game.js');
    expect(code.status).toBe(200);
    expect(code.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect((await code.text()).length).toBeGreaterThan(1000);
    const missing = await app.request('/game/nope.js');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'not-found' });
  });

  it('GET /game never leaves the dist folder', async () => {
    const pit = copyPit(goldenPit);
    const app = appFor(pit);
    for (const path of ['/game/..%2Fgame.json', '/game/..%2F..%2F.config%2Fsandpit%2Fpit.json', '/game/%2Fetc%2Fpasswd', '/game/..%5Cgame.json']) {
      const res = await app.request(path);
      expect([400, 404], path).toContain(res.status);
      expect(await res.text(), path).not.toContain('Cat Game');
    }
    // A link inside dist that points out of it is not followed.
    symlinkSync(join(pit.game, 'game.json'), join(pit.game, 'dist', 'leak.json'));
    const leak = await app.request('/game/leak.json');
    expect(leak.status).toBe(400);
  });

  it('GET /game answers 503 not-built when there is no build', async () => {
    const pit = copyPit(goldenPit);
    rmSync(join(pit.game, 'dist'), { recursive: true });
    const res = await appFor(pit).request('/game/');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'not-built' });
  });

  it('GET /state gives the game, the head and the files with their hashes', async () => {
    const res = await appFor(goldenPit).request('/state');
    expect(res.status).toBe(200);
    const state = await res.json() as { game: { name: string }; hasRules: boolean; head: string; files: { path: string; sha256: string }[] };
    expect(state.game.name).toBe('Cat Game');
    expect(state.hasRules).toBe(false);
    expect(state.head).toBe(gitOut(goldenPit, ['rev-parse', 'HEAD']));
    const paths = state.files.map((f) => f.path);
    expect(paths).toEqual(['.gitignore', 'game.json', 'package-lock.json', 'package.json']);
    const sha = createHash('sha256').update(readFileSync(join(goldenPit.game, 'game.json'))).digest('hex');
    expect(state.files.find((f) => f.path === 'game.json')?.sha256).toBe(sha);
  });

  it('an unknown route answers JSON', async () => {
    const res = await appFor(goldenPit).request('/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not-found' });
  });
});

describe('POST /apply and POST /playtest', () => {
  it('applies a settings patch, builds, commits, and the play-test works', async () => {
    const pit = copyPit(goldenPit);
    const app = appFor(pit);
    const res = await post(app, '/apply', JUMP);
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; buildMs: number; commit: string };
    expect(body.ok).toBe(true);
    expect(body.buildMs).toBeGreaterThan(0);
    expect(gameJson(pit).hero.jump).toBe(650);
    expect(gitOut(pit, ['log', '-1', '--format=%an <%ae> %s'])).toBe('Sandpit <sandpit@localhost> dot 9: make the cat jump higher');
    expect(body.commit).toBe(gitOut(pit, ['rev-parse', 'HEAD']));
    expect(gitOut(pit, ['status', '--porcelain'])).toBe('');

    const played = await post(app, '/playtest');
    expect(played.status).toBe(200);
    const verdict = await played.json() as { works: boolean; reason: string; checkedBuild: boolean };
    expect(verdict).toMatchObject({ works: true, reason: 'ok', checkedBuild: true });

    const state = await (await app.request('/state')).json() as { head: string; game: { hero: { jump: number } } };
    expect(state.head).toBe(body.commit);
    expect(state.game.hero.jump).toBe(650);
  });

  it('refuses a patch that is out of range and leaves game.json as it was', async () => {
    const pit = copyPit(goldenPit);
    const before = readFileSync(join(pit.game, 'game.json'), 'utf8');
    const headBefore = gitOut(pit, ['rev-parse', 'HEAD']);
    const app = appFor(pit);
    const res = await post(app, '/apply', { patch: [{ op: 'replace', path: '/hero/jump', value: 5000 }], sentence: 'jump to the moon', dotId: 10 });
    const body = await res.json() as { ok: boolean; errors: string[]; code: string; buildMs: number };
    expect(body.ok).toBe(false);
    expect(body.code).toBe('schema');
    expect(body.errors.join(' ')).toContain('hero.jump');
    expect(body.buildMs).toBe(0);
    expect(readFileSync(join(pit.game, 'game.json'), 'utf8')).toBe(before);
    expect(gitOut(pit, ['rev-parse', 'HEAD'])).toBe(headBefore);

    const badPath = await (await post(app, '/apply', { patch: [{ op: 'replace', path: '/world/width', value: 1600 }], sentence: 'wider', dotId: 11 })).json() as { ok: boolean; code: string };
    expect(badPath).toMatchObject({ ok: false, code: 'bad-path' });
    const noFlag = await (await post(app, '/apply', { patch: [{ op: 'remove', path: '/things/6' }], sentence: 'remove the flag', dotId: 12 })).json() as { ok: boolean; errors: string[] };
    expect(noFlag.ok).toBe(false);
    expect(noFlag.errors).toContain('win reach-flag needs a flag');
    expect(readFileSync(join(pit.game, 'game.json'), 'utf8')).toBe(before);
  });

  it('answers 400 JSON for a request that is not one', async () => {
    const app = appFor(goldenPit);
    for (const body of ['{', '[]', { patch: 'x', sentence: 's', dotId: 1 }, { patch: [], sentence: '', dotId: 1 }, { patch: [], sentence: 's', dotId: -1 }]) {
      const res = await post(app, '/apply', body);
      expect(res.status).toBe(400);
      expect((await res.json() as { ok: boolean }).ok).toBe(false);
    }
    const keys = await post(app, '/playtest', { keys: [{ t: 0, key: 'fly', down: true }] });
    expect(keys.status).toBe(400);
    expect(await keys.json()).toEqual({ error: 'bad-keys' });
  });

  it('runs a recorded key script after the standard one', async () => {
    const res = await post(appFor(goldenPit), '/playtest', { keys: [{ t: 0, key: 'right', down: true }, { t: 900, key: 'jump', down: true }, { t: 1000, key: 'jump', down: false }] });
    expect(await res.json()).toMatchObject({ works: true, reason: 'ok' });
  });
});

describe('a wrecked pit really fails', () => {
  it('with node_modules gone the play-test says not-built, the apply fails cleanly, the pack fails', async () => {
    const pit = copyPit(goldenPit);
    rmSync(join(pit.game, 'node_modules'), { recursive: true });
    const app = appFor(pit);
    const verdict = await (await post(app, '/playtest')).json() as { works: boolean; reason: string; detail: string };
    expect(verdict).toMatchObject({ works: false, reason: 'not-built', detail: 'kit not installed' });

    const before = readFileSync(join(pit.game, 'game.json'), 'utf8');
    const headBefore = gitOut(pit, ['rev-parse', 'HEAD']);
    const res = await post(app, '/apply', JUMP);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: false, errors: ['kit not installed'], code: 'kit-missing' });
    expect(readFileSync(join(pit.game, 'game.json'), 'utf8')).toBe(before);
    expect(gitOut(pit, ['rev-parse', 'HEAD'])).toBe(headBefore);
    // The settings went back with their old time, so the reason is still the missing kit and not a stale build.
    const again = await (await post(app, '/playtest')).json() as { reason: string; detail: string };
    expect(again).toMatchObject({ reason: 'not-built', detail: 'kit not installed' });

    const pack = await post(app, '/pack');
    expect(pack.status).toBe(503);
    expect(await pack.json()).toEqual({ error: 'kit-missing' });
    const health = await (await app.request('/health')).json() as { ok: boolean; kit: string | null };
    expect(health).toMatchObject({ ok: true, kit: null });
  });

  it('with the global sandpit tool overwritten by garbage, apply and playtest fail cleanly', async () => {
    const pit = copyPit(goldenPit);
    const bin = join(pit.prefix, 'bin', 'sandpit');
    rmSync(bin);
    writeFileSync(bin, 'this is not a program\n\u0000\u0001\u0002', { mode: 0o755 });
    const app = appFor(pit);
    const before = readFileSync(join(pit.game, 'game.json'), 'utf8');

    const res = await post(app, '/apply', JUMP);
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; errors: string[]; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe('tool-broken');
    expect(body.errors[0]).toBe('sandpit tool missing');
    expect(readFileSync(join(pit.game, 'game.json'), 'utf8')).toBe(before);
    expect(gitOut(pit, ['log', '--format=%s'])).toBe('start: cat template');

    const played = await post(app, '/playtest');
    expect(played.status).toBe(200);
    expect(await played.json()).toMatchObject({ works: false, reason: 'threw', detail: 'sandpit tool missing', checkedBuild: false });
  });

  it('with the global sandpit tool deleted, apply and playtest fail the same way', async () => {
    const pit = copyPit(goldenPit);
    rmSync(join(pit.prefix, 'bin', 'sandpit'));
    const app = appFor(pit);
    expect(await (await post(app, '/apply', JUMP)).json()).toMatchObject({ ok: false, code: 'tool-broken', errors: ['sandpit tool missing'] });
    expect(await (await post(app, '/playtest')).json()).toMatchObject({ works: false, reason: 'threw', detail: 'sandpit tool missing' });
    expect(gameJson(pit).hero.jump).toBe(520);
  });

  it('with the game folder gone the play-test says no-game', async () => {
    const pit = copyPit(goldenPit);
    rmSync(pit.game, { recursive: true });
    const app = appFor(pit);
    expect(await (await post(app, '/playtest')).json()).toMatchObject({ works: false, reason: 'no-game' });
    expect(await (await post(app, '/apply', JUMP)).json()).toMatchObject({ ok: false, code: 'no-game' });
    expect(await (await app.request('/health')).json()).toMatchObject({ ok: true, kit: null, game: null });
    expect(await (await app.request('/state')).json()).toEqual({ game: null, hasRules: false, head: null, files: [] });
  });
});

describe('POST /pack', () => {
  it('returns one self-contained HTML file', async () => {
    const res = await post(appFor(goldenPit), '/pack');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    const html = new TextDecoder().decode(await res.arrayBuffer());
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('id="sandpit-source"');
    expect(html).not.toMatch(/<script[^>]+src=/u);
    expect(html).not.toMatch(/<link[^>]+href=/u);
    expect(html.length).toBeGreaterThan(readFileSync(join(goldenPit.game, 'dist', 'game.js'), 'utf8').length);
    expect(html.length).toBeLessThan(2_097_152);
  });

  it('answers 503 not-built when there is no build', async () => {
    const pit = copyPit(goldenPit);
    rmSync(join(pit.game, 'dist'), { recursive: true });
    const res = await post(appFor(pit), '/pack');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'not-built' });
  });
});

describe('PUT and GET /files', () => {
  const put = (app: ReturnType<typeof appFor>, path: string, body: string | Uint8Array) =>
    Promise.resolve(app.request(`/files?path=${encodeURIComponent(path)}`, { method: 'PUT', body }));

  it('writes and reads the carried paths', async () => {
    const pit = copyPit(goldenPit);
    const app = appFor(pit);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const res = await put(app, 'drawings/dragon.png', png);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(new Uint8Array(readFileSync(join(pit.game, 'drawings', 'dragon.png')))).toEqual(png);
    const back = await app.request('/files?path=drawings%2Fdragon.png');
    expect(back.status).toBe(200);
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(png);

    for (const path of ['rules.js', 'sounds/jump.wav', 'drawings/cat.jpg']) expect((await put(app, path, 'x')).status, path).toBe(200);
    const settings = await app.request('/files?path=game.json');
    expect(await settings.text()).toBe(readFileSync(join(pit.game, 'game.json'), 'utf8'));
    const missing = await app.request('/files?path=drawings%2Fnone.png');
    expect(missing.status).toBe(404);
  });

  it('refuses every path that is not on the list or leaves the game folder', async () => {
    const pit = copyPit(goldenPit);
    const app = appFor(pit);
    const refused = [
      '', '../x.png', '../../.config/sandpit/pit.json', '/etc/passwd', 'drawings/../game.json', 'drawings/../../x.png',
      'node_modules/zod/index.js', 'dist/index.html', '.git/config', 'tools/x.mjs', 'drawings/x.svg', 'drawings/sub/x.png',
      'game.json/', 'drawings\\x.png', '~/game.json',
    ];
    for (const path of refused) {
      const res = await put(app, path, 'x');
      expect(res.status, `PUT ${path}`).toBe(400);
      expect(await res.json(), `PUT ${path}`).toEqual({ ok: false, error: 'path-not-allowed' });
      const got = await app.request(`/files?path=${encodeURIComponent(path)}`);
      expect(got.status, `GET ${path}`).toBe(400);
    }
    expect(existsSync(join(pit.home, 'x.png'))).toBe(false);
    expect(gitOut(pit, ['status', '--porcelain'])).toBe('');

    // A drawings folder that is a link out of the game is not written through.
    const outside = join(tempDir(), 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(pit.game, 'drawings'));
    const res = await put(app, 'drawings/leak.png', 'x');
    expect(res.status).toBe(400);
    expect(existsSync(join(outside, 'leak.png'))).toBe(false);
  });

  it('refuses a file over 1 MiB', async () => {
    const pit = copyPit(goldenPit);
    const res = await put(appFor(pit), 'drawings/big.png', new Uint8Array(1_048_577));
    expect(res.status).toBe(413);
    expect(existsSync(join(pit.game, 'drawings', 'big.png'))).toBe(false);
  });
});

describe('POST /build with no model', () => {
  it('answers one done event with ok false and reason no-model', async () => {
    const pit = copyPit(goldenPit);
    const res = await post(appFor(pit), '/build', { sentence: 'make the dragon breathe fire', dotId: 12, budget: { turns: 7, seconds: 78, usd: 0.14 }, notebookWords: ['Zorblax'] });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const events = sseEvents(await res.text());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'done', ok: false, reason: 'no-model', turns: 0 });
    expect(gitOut(pit, ['log', '--format=%s'])).toBe('start: cat template');
  });

  it('answers 400 JSON for a request with no budget', async () => {
    const res = await post(appFor(goldenPit), '/build', { sentence: 'x', dotId: 1 });
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean }).ok).toBe(false);
  });
});

describe('pit serve', () => {
  it('starts on PORT and answers /health over HTTP', async () => {
    const pit = copyPit(goldenPit);
    const port = await freePort();
    const service = serve(pit, port);
    try {
      let health: unknown = null;
      for (let i = 0; i < 200 && health === null; i += 1) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) });
          health = await res.json();
        } catch {
          await new Promise((r) => setTimeout(r, 50));
        }
      }
      expect(health, service.out()).toMatchObject({ ok: true, kit: '0.1.0', game: 'Cat Game' });
      const page = await fetch(`http://127.0.0.1:${port}/game/`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('<canvas id="game"');
    } finally {
      service.child.kill('SIGTERM');
      await service.exited;
    }
  }, 30_000);

  it('refuses to start when pit.json is not valid JSON, and says so', async () => {
    const pit = copyPit(goldenPit);
    writeFileSync(settingsFile(pit.home), '{ "version": 1, ');
    const service = serve(pit, await freePort());
    const code = await service.exited;
    expect(code).not.toBe(0);
    expect(code).not.toBeNull();
    expect(service.out()).toContain('pit.json is not valid JSON');
  }, 30_000);

  it('refuses to start when pit.json is missing', async () => {
    const pit = copyPit(goldenPit);
    rmSync(settingsFile(pit.home));
    const service = serve(pit, await freePort());
    expect(await service.exited).toBe(1);
    expect(service.out()).toContain('pit.json is missing');
  }, 30_000);
});
