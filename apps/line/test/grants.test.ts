// The Line under a driver that cannot run a command on another machine, as it is when it controls
// Sprites by capability grants. The driver here is the laptop stand-in with exec and file access
// hidden: wrecks, listings and the git recovery go through each pit's own /scripted route, and going
// back is a restore through the driver, which works when the pit service is not answering.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PIT_DOWN_TERMINAL, setRoleCommand } from '@sandpit/core';
import type { MoveReceipt, PlaytestVerdict } from '@sandpit/core';
import type { SpriteDriver } from '@sandpit/drivers';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TWIN, tryStart, controlState, createApp, createWorld, probeControl, recover } from '../src/index.js';
import type { LineView, World } from '../src/index.js';
import { cleanTemp, get, post, sharedBuilds, tempData } from './helpers.js';

interface Wrecked {
  wreck: string;
  steps: { id: string; code: number }[];
  terminal: { mine: { before: string; after: string }; twin: { before: string; after: string } | null };
  verdict: { mine: PlaytestVerdict; twin: PlaytestVerdict | null };
}

let world: World;
let app: Hono;
let dataDir = '';
let raw: SpriteDriver;
/** False while the test sets the pit up the way setup does; true from then on. */
let hidden = false;
/** Machines whose pit service is not answering. A restore brings the service back. */
const pitDown = new Set<string>();
const calls: string[] = [];
const refusedExec: string[] = [];
let visitor = '';
let cookie = '';

const HIDDEN = ['exec', 'writeFile', 'readFile'];

beforeAll(async () => {
  const { kitTgz } = sharedBuilds();
  dataDir = tempData('grants', 500);
  world = createWorld({
    env: { SANDPIT_DRIVER: 'local', SANDPIT_CONNECTORS: 'local', SANDPIT_DATA: dataDir, SANDPIT_ALIAS: 'sample', SANDPIT_KIT_TGZ: kitTgz },
    wrapDriver: (driver) => {
      raw = driver;
      return new Proxy(driver, {
        get(target, prop, receiver) {
          if (prop === 'supportsExec') return !hidden;
          const value: unknown = Reflect.get(target, prop, receiver);
          if (typeof value !== 'function' || typeof prop !== 'string') return value;
          return (...args: unknown[]) => {
            if (hidden && HIDDEN.includes(prop)) {
              refusedExec.push(`${prop}(${String(args[0])})`);
              return Promise.reject(new Error(`${prop} is not available under control by grants`));
            }
            if (['restore', 'fork', 'checkpoint', 'destroy'].includes(prop)) calls.push(`${prop}(${args.filter((a) => typeof a === 'string').slice(0, 3).join(',')})`);
            if (prop === 'serviceUrl' && pitDown.has(String(args[0]))) return 'http://127.0.0.1:9';
            const out = (value as (...a: unknown[]) => unknown).apply(target, args);
            if (prop === 'restore') return (out as Promise<unknown>).then((r) => { pitDown.delete(String(args[0])); return r; });
            // A guest fork made from the child's pit gets the guest role, the way setup gives it one.
            if (prop === 'fork' && args[0] === 'pit-sample') return (out as Promise<unknown>).then(async (r) => { await target.exec(String(args[2]), setRoleCommand('guest')); return r; });
            return out;
          };
        },
      });
    },
  });
  // The golden pit is made while commands can still be run (on Sprites, setup makes it with a token).
  await world.ensurePit(world.pitName());
  hidden = true;
  app = createApp(world);
}, 300_000);

afterAll(async () => {
  await world?.close();
  cleanTemp();
});

async function view(): Promise<LineView> {
  return (await (await get(app, `/api/line?scope=${visitor}&fresh=1`, cookie)).json()) as LineView;
}

describe('the Line when the driver cannot exec', () => {
  it('tells the grown-up page how it controls its computers, and has no self-test on the stand-in', async () => {
    expect(world.driver.supportsExec).toBe(false);
    expect(await probeControl(world)).toBeNull();
    expect(controlState(world).mode).toBe('local');
  });

  it('cannot make a golden pit, and says who does', async () => {
    await expect(world.ensurePit('pit-other', 'other')).rejects.toThrow(/setup:sprites/u);
    await raw.destroy('pit-other').catch(() => undefined);
  });

  it('makes a guest visit: the sample line builds with no exec from the Line', async () => {
    const res = await post(app, '/api/try/start', {});
    if (res.status !== 200) await tryStart(world);
    expect(res.status).toBe(200);
    const started = (await res.json()) as { visitorId: string; fork: string };
    expect(started.fork).toBe('guest-1');
    visitor = started.visitorId;
    cookie = `sandpit_visitor=${visitor}`;
    const v = await view();
    expect(v.dots).toHaveLength(13);
    expect(v.dots.every((d) => d.works)).toBe(true);
    expect(calls).toContain(`fork(guest-1,ready,${TWIN})`);
  }, 300_000);

  it('shows the terminal pane through the pit\'s own listing', async () => {
    const pane = (await (await get(app, `/api/terminal?scope=${visitor}`, cookie)).json()) as { mine: string; twin: string | null };
    expect(pane.mine).toContain('$ ls -la ~/game');
    expect(pane.mine).toContain('game.json');
    expect(pane.mine).not.toContain(dataDir);
    expect(pane.twin).toContain('game.json');
    const child = (await (await get(app, '/api/terminal?scope=me')).json()) as { mine: string };
    expect(child.mine).toContain('game.json');
  });

  it('never wrecks the child\'s own pit: the page refuses, and so does the pit itself', async () => {
    expect((await post(app, '/api/wreck', { scope: 'me', wreck: 'everything' })).status).toBe(403);
    expect(await world.pit.scripted('pit-sample', 'wreck:game-file-broken')).toMatchObject({ reached: true, ok: false, error: 'role-refuses' });
    expect(await world.pit.scripted('pit-sample', 'twin-recover')).toMatchObject({ ok: false, error: 'role-refuses' });
    expect(await world.pit.scripted('guest-1', 'rm -rf ~')).toMatchObject({ ok: false, error: 'unknown-id' });
    expect((await world.pit.playtest('pit-sample')).works).toBe(true);
  });

  it('wrecks the visitor\'s fork and the twin through /scripted, and the terminal shows it', async () => {
    const res = await post(app, '/api/wreck', { scope: visitor, wreck: 'everything' }, cookie);
    expect(res.status).toBe(200);
    const w = (await res.json()) as Wrecked;
    expect(w.steps).toHaveLength(5);
    expect(w.steps.every((s) => s.code === 0)).toBe(true);
    expect(w.verdict.mine.works).toBe(false);
    expect(w.verdict.twin?.works).toBe(false);
    expect(w.terminal.mine.before).toContain('game.json');
    expect(w.terminal.mine.after).toContain('No such file or directory');
    expect(w.terminal.twin?.after).toContain('No such file or directory');
    const home = join(dataDir, 'sprites', 'guest-1', 'root', 'home');
    expect(existsSync(join(home, 'game'))).toBe(false);
    expect(statSync(join(home, 'junk.bin')).size).toBe(5 * 1048576);
  }, 120_000);

  it('runs the twin\'s git recovery through /scripted', async () => {
    const res = await post(app, '/api/twin/recover', { scope: visitor }, cookie);
    expect(res.status).toBe(200);
    const back = (await res.json()) as { commands: string; output: string; verdict: PlaytestVerdict };
    expect(back.commands).toMatch(/^git reset --hard [0-9a-f]{12} && git clean -fd$/u);
    // Git alone does not bring back a deleted project folder: the twin stays broken, and the page says so.
    expect(back.verdict.works).toBe(false);
  }, 120_000);

  it('says in plain words when the pit service is dead, and still goes back by restore', async () => {
    pitDown.add('guest-1');
    const pane = (await (await get(app, `/api/terminal?scope=${visitor}`, cookie)).json()) as { mine: string };
    expect(pane.mine).toBe(PIT_DOWN_TERMINAL);
    const before = calls.length;
    const v = await view();
    const res = await post(app, '/api/move', { scope: visitor, toDot: v.current, how: 'pull' }, cookie);
    expect(res.status).toBe(200);
    const receipt = (await res.json()) as MoveReceipt;
    expect(receipt.restored).toBe(true);
    expect(receipt.verdict.works).toBe(true);
    expect(receipt.bootAfter).not.toBe(receipt.bootBefore);
    expect(calls.slice(before).some((c) => c.startsWith('restore(guest-1,'))).toBe(true);
    expect(pitDown.has('guest-1')).toBe(false);
    const after = (await (await get(app, `/api/terminal?scope=${visitor}`, cookie)).json()) as { mine: string };
    expect(after.mine).toContain('game.json');
  }, 120_000);

  it('ends the visit and starts again after a stop, with no exec from the Line at any point', async () => {
    expect((await post(app, '/api/try/end', { visitorId: visitor }, cookie)).status).toBe(200);
    await recover(world);
    expect(refusedExec).toEqual([]);
  }, 120_000);
});
