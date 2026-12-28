import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createOpsLimiter } from '@sandpit/core';
import type { OpKind, OpsLimiter } from '@sandpit/core';
import { DestroyRefusedError, DriverNameError, PathEscapeError, createLocalDriver } from '../src/index.js';
import type { LocalDriver } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));

// sha256 of every file under a folder, keyed by relative path. Folders are listed too, so an
// empty folder that goes missing shows up.
async function hashTree(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      const rel = relative(dir, full);
      if (entry.isDirectory()) {
        out[rel + '/'] = 'dir';
        await walk(full);
      } else if (entry.isFile()) {
        out[rel] = createHash('sha256').update(await readFile(full)).digest('hex');
      } else {
        out[rel] = 'other';
      }
    }
  }
  await walk(dir);
  return out;
}

// A limiter that never waits and records every call.
function spyLimiter(): OpsLimiter & { calls: OpKind[] } {
  const inner = createOpsLimiter({ max: 100000, windowMs: 1 });
  const calls: OpKind[] = [];
  return {
    calls,
    run(kind, fn) {
      calls.push(kind);
      return inner.run(kind, fn);
    },
    waitMs: () => 0,
    room: async () => {},
    stats: () => inner.stats(),
  };
}

let dataDir: string;
let limiter: ReturnType<typeof spyLimiter>;
let driver: LocalDriver;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'sandpit-local-'));
  limiter = spyLimiter();
  driver = createLocalDriver({ dataDir, limiter });
});

afterEach(async () => {
  await driver.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe('local driver: Sprites', () => {
  it('reports what it is', () => {
    expect(driver.kind).toBe('local');
    expect(driver.where).toBe('laptop stand-in');
  });

  it('creates a pit with the expected folders and nothing else', async () => {
    const info = await driver.create('pit-sample', { labels: ['sandpit', 'pit'], template: 'pit' });
    expect(info).toMatchObject({ name: 'pit-sample', labels: ['sandpit', 'pit'], status: 'running' });
    expect(Number.isNaN(Date.parse(info.createdAt))).toBe(false);
    const sprite = join(dataDir, 'sprites', 'pit-sample');
    expect(driver.rootOf('pit-sample')).toBe(join(sprite, 'root'));
    expect(await hashTree(join(sprite, 'root'))).toEqual({
      'home/': 'dir',
      'home/.config/': 'dir',
      'home/.config/sandpit/': 'dir',
      'global/': 'dir',
      'opt/': 'dir',
      'opt/pit/': 'dir',
    });
    expect(existsSync(join(sprite, 'meta.json'))).toBe(true);
    expect(existsSync(join(sprite, 'boot'))).toBe(true);
    expect(existsSync(join(sprite, 'checkpoints'))).toBe(true);
  });

  it('gets, lists by prefix and refuses a second create', async () => {
    await driver.create('pit-sample', { labels: ['a'], template: 'pit' });
    await driver.create('guest-1', { labels: [] });
    await driver.create('guest-2', { labels: [] });
    expect(await driver.get('nobody')).toBeNull();
    expect((await driver.get('guest-1'))?.name).toBe('guest-1');
    expect((await driver.list()).map((s) => s.name)).toEqual(['guest-1', 'guest-2', 'pit-sample']);
    expect((await driver.list('guest-')).map((s) => s.name)).toEqual(['guest-1', 'guest-2']);
    await expect(driver.create('guest-1', { labels: [] })).rejects.toMatchObject({ code: 'already_exists' });
  });

  it('lists nothing before any Sprite exists', async () => {
    expect(await driver.list()).toEqual([]);
  });

  it('validates names and checkpoint ids', async () => {
    await expect(driver.create('../evil', { labels: [] })).rejects.toThrow(DriverNameError);
    await expect(driver.create('Pit', { labels: [] })).rejects.toThrow(DriverNameError);
    await expect(driver.get('a/b')).rejects.toThrow(DriverNameError);
    await driver.create('pit-sample', { labels: [], template: 'pit' });
    await expect(driver.checkpoint('pit-sample', '../x')).rejects.toThrow(DriverNameError);
    await expect(driver.checkpoint('pit-sample', 'a_b')).rejects.toThrow(DriverNameError);
    await expect(driver.restore('pit-sample', '..')).rejects.toThrow(DriverNameError);
    await expect(driver.fork('pit-sample', 'golden', 'Bad_Name')).rejects.toThrow(DriverNameError);
    expect(limiter.calls).toEqual([]);
  });

  it('destroys only throwaway Sprites', async () => {
    await driver.create('pit-sample', { labels: [], template: 'pit' });
    await driver.create('guest-1', { labels: [] });
    await driver.create('pit-sample-b', { labels: [] });
    await expect(driver.destroy('pit-sample')).rejects.toThrow(DestroyRefusedError);
    expect(await driver.get('pit-sample')).not.toBeNull();
    const receipt = await driver.destroy('guest-1');
    expect(receipt.where).toBe('laptop stand-in');
    await driver.destroy('pit-sample-b');
    expect(await driver.get('guest-1')).toBeNull();
    expect(existsSync(join(dataDir, 'sprites', 'guest-1'))).toBe(false);
    await expect(driver.destroy('guest-9')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('destroys any Sprite when the env allows it', async () => {
    const open = createLocalDriver({ dataDir, limiter, env: { SANDPIT_ALLOW_DESTROY_ANY: '1' } });
    await open.create('line', { labels: [], template: 'line' });
    await open.destroy('line');
    expect(await open.get('line')).toBeNull();
  });

  it('has no service URL without a serviceCommand', async () => {
    await driver.create('pit-sample', { labels: [], template: 'pit' });
    expect(() => driver.serviceUrl('pit-sample', 'pit')).toThrow(/serviceCommand/);
  });
});

describe('local driver: exec and files', () => {
  beforeEach(async () => {
    await driver.create('pit-sample', { labels: [], template: 'pit' });
  });

  it('runs a command in root/home with the contract env', async () => {
    const root = driver.rootOf('pit-sample');
    const result = await driver.exec('pit-sample', 'pwd; echo "$HOME"; echo "$SANDPIT_ROOT"; echo "$npm_config_prefix"; echo "$PATH"');
    expect(result.code).toBe(0);
    expect(result.timedOut).toBe(false);
    const lines = result.stdout.trim().split('\n');
    expect(lines.slice(0, 4)).toEqual([join(root, 'home'), join(root, 'home'), root, join(root, 'global')]);
    expect(lines[4]).toContain(join(root, 'global', 'bin'));
    expect(lines[4]).toContain(dirname(process.execPath));
  });

  it('does not pass this process environment to commands', async () => {
    process.env.SANDPIT_TEST_LEAK = 'leaked';
    try {
      const result = await driver.exec('pit-sample', 'echo "[${SANDPIT_TEST_LEAK:-none}]"; echo "[$EXTRA]"', { env: { EXTRA: 'given' } });
      expect(result.stdout).toBe('[none]\n[given]\n');
    } finally {
      delete process.env.SANDPIT_TEST_LEAK;
    }
  });

  it('does not let the caller env replace HOME or SANDPIT_ROOT', async () => {
    const root = driver.rootOf('pit-sample');
    const result = await driver.exec('pit-sample', 'echo "$HOME"; echo "$SANDPIT_ROOT"', { env: { HOME: '/', SANDPIT_ROOT: '/' } });
    expect(result.stdout.trim().split('\n')).toEqual([join(root, 'home'), root]);
  });

  it('exec writes a file, and reports exit code and stderr', async () => {
    const result = await driver.exec('pit-sample', 'mkdir -p game && printf hello > game/a.txt && echo oops >&2; exit 3');
    expect(result).toMatchObject({ code: 3, stdout: '', stderr: 'oops\n', timedOut: false });
    expect(result.ms).toBeGreaterThanOrEqual(0);
    expect(await readFile(join(driver.rootOf('pit-sample'), 'home', 'game', 'a.txt'), 'utf8')).toBe('hello');
  });

  it('runs in a given dir inside root', async () => {
    await driver.exec('pit-sample', 'mkdir -p game/sub');
    const root = driver.rootOf('pit-sample');
    expect((await driver.exec('pit-sample', 'pwd', { dir: 'game/sub' })).stdout.trim()).toBe(join(root, 'home', 'game', 'sub'));
    expect((await driver.exec('pit-sample', 'pwd', { dir: '~/game' })).stdout.trim()).toBe(join(root, 'home', 'game'));
    expect((await driver.exec('pit-sample', 'pwd', { dir: join(root, 'global') })).stdout.trim()).toBe(join(root, 'global'));
  });

  it('kills a command at its time limit', async () => {
    const result = await driver.exec('pit-sample', 'echo started; sleep 20; echo finished', { timeoutMs: 300 });
    expect(result.timedOut).toBe(true);
    expect(result.code).toBe(124);
    expect(result.stdout).toBe('started\n');
    expect(result.ms).toBeLessThan(5000);
  });

  it('writes and reads files, null when missing', async () => {
    const bytes = new Uint8Array([0, 1, 2, 255, 254, 10, 13]);
    await driver.writeFile('pit-sample', 'game/drawings/cat.png', bytes);
    await driver.writeFile('pit-sample', '~/game/game.json', new TextEncoder().encode('{"a":1}'));
    const root = driver.rootOf('pit-sample');
    await driver.writeFile('pit-sample', join(root, 'opt', 'pit', 'marker'), new TextEncoder().encode('m'));
    expect(await driver.readFile('pit-sample', 'game/drawings/cat.png')).toEqual(bytes);
    expect(new TextDecoder().decode((await driver.readFile('pit-sample', 'game/game.json'))!)).toBe('{"a":1}');
    expect(await readFile(join(root, 'opt', 'pit', 'marker'), 'utf8')).toBe('m');
    expect(await driver.readFile('pit-sample', 'game/missing.txt')).toBeNull();
    expect(await driver.readFile('pit-sample', 'game/game.json/inside')).toBeNull();
    await expect(driver.readFile('nobody', 'x')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refuses paths that leave the Sprite folder', async () => {
    const outside = join(dataDir, 'outside.txt');
    await writeFile(outside, 'keep me');
    const one = new Uint8Array([1]);

    await expect(driver.writeFile('pit-sample', '../../../outside.txt', one)).rejects.toThrow(PathEscapeError);
    await expect(driver.writeFile('pit-sample', outside, one)).rejects.toThrow(PathEscapeError);
    await expect(driver.writeFile('pit-sample', '/etc/sandpit-test', one)).rejects.toThrow(PathEscapeError);
    await expect(driver.writeFile('pit-sample', '~/../../../outside.txt', one)).rejects.toThrow(PathEscapeError);
    await expect(driver.readFile('pit-sample', '/etc/passwd')).rejects.toThrow(PathEscapeError);
    await expect(driver.readFile('pit-sample', '../../meta.json')).rejects.toThrow(PathEscapeError);
    await expect(driver.readFile('pit-sample', '../../../../guest-1/root/x')).rejects.toThrow(PathEscapeError);

    await expect(driver.exec('pit-sample', 'pwd', { dir: '../../..' })).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'pwd', { dir: '/tmp' })).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'cat /etc/passwd')).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', `rm -f ${outside}`)).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'rm -rf $HOME/../../../outside.txt')).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'rm -rf "${SANDPIT_ROOT}/.."')).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'cd ../../.. && rm -f outside.txt')).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'echo x > ~/../../../outside.txt')).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'echo x>/tmp/sandpit-test-escape')).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'rm -rf /')).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'cat /bin/../etc/passwd')).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'ls ~root')).rejects.toThrow(PathEscapeError);

    expect(await readFile(outside, 'utf8')).toBe('keep me');
    expect(existsSync('/tmp/sandpit-test-escape')).toBe(false);
  });

  it('refuses paths that leave through a link', async () => {
    const root = driver.rootOf('pit-sample');
    const secret = join(dataDir, 'secret');
    await mkdir(secret);
    await writeFile(join(secret, 'a.txt'), 'keep me');
    await symlink(secret, join(root, 'home', 'way-out'));
    await expect(driver.readFile('pit-sample', 'way-out/a.txt')).rejects.toThrow(PathEscapeError);
    await expect(driver.writeFile('pit-sample', 'way-out/b.txt', new Uint8Array([1]))).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'pwd', { dir: 'way-out' })).rejects.toThrow(PathEscapeError);
    await expect(driver.exec('pit-sample', 'rm -rf $HOME/way-out/a.txt')).rejects.toThrow(PathEscapeError);
    expect(await readFile(join(secret, 'a.txt'), 'utf8')).toBe('keep me');
    expect(existsSync(join(secret, 'b.txt'))).toBe(false);
  });

  it('allows commands that stay inside root, name plain tools or use /dev/null', async () => {
    const result = await driver.exec(
      'pit-sample',
      'mkdir -p "$HOME/game" && /bin/echo hi > $SANDPIT_ROOT/global/note.txt 2>/dev/null && cat ${SANDPIT_ROOT}/global/note.txt && cd game && ls .. >/dev/null',
    );
    expect(result).toMatchObject({ code: 0, stdout: 'hi\n' });
  });
});

describe('local driver: checkpoint, restore, fork', () => {
  const name = 'pit-sample';

  // A small project with nested folders, a binary file and files outside the project folder.
  async function seed(): Promise<void> {
    await driver.create(name, { labels: ['sandpit'], template: 'pit' });
    const made = await driver.exec(
      name,
      [
        'mkdir -p game/drawings game/node_modules/kit/lib game/dist',
        'printf \'{"name":"Cat Game"}\' > game/game.json',
        'printf "export function tick() {}\\n" > game/rules.js',
        'printf "lib" > game/node_modules/kit/lib/index.js',
        'printf "<html></html>" > game/dist/index.html',
        'printf \'{"port":8080}\' > .config/sandpit/pit.json',
        'mkdir -p "$SANDPIT_ROOT/global/bin" && printf "#!/bin/sh\\necho tool\\n" > "$SANDPIT_ROOT/global/bin/tool" && chmod +x "$SANDPIT_ROOT/global/bin/tool"',
        'printf "marker" > "$SANDPIT_ROOT/opt/pit/marker"',
      ].join(' && '),
    );
    expect(made.code).toBe(0);
    await driver.writeFile(name, 'game/drawings/cat.png', new Uint8Array(Array.from({ length: 2048 }, (_, i) => (i * 7) % 256)));
  }

  it('deleteCheckpoint removes the copy and the listing, and nothing else', async () => {
    await seed();
    await driver.checkpoint(name, 'pre2');
    await driver.checkpoint(name, 'd2', 'kept');
    const before = limiter.calls.length;
    const receipt = await driver.deleteCheckpoint(name, 'pre2');
    expect(receipt).toMatchObject({ where: 'laptop stand-in' });
    expect(limiter.calls.length).toBe(before);
    expect((await driver.listCheckpoints(name)).map((c) => c.id)).toEqual(['d2']);
    expect(existsSync(join(dataDir, 'sprites', name, 'checkpoints', 'pre2'))).toBe(false);
    expect(existsSync(join(dataDir, 'sprites', name, 'checkpoints', 'd2'))).toBe(true);
    await expect(driver.deleteCheckpoint(name, 'pre2')).rejects.toMatchObject({ code: 'checkpoint_not_found' });
    await expect(driver.deleteCheckpoint(name, '../d2')).rejects.toBeInstanceOf(DriverNameError);
    // The one that is left still restores.
    await driver.restore(name, 'd2');
  });

  it('restore brings every file back byte for byte after a wreck', async () => {
    await seed();
    const root = driver.rootOf(name);
    const before = await hashTree(root);
    expect(Object.keys(before).length).toBeGreaterThan(15);

    const saved = await driver.checkpoint(name, 'd1', 'the cat game');
    expect(saved).toMatchObject({ id: 'd1', where: 'laptop stand-in' });
    expect(await driver.listCheckpoints(name)).toMatchObject([{ id: 'd1', comment: 'the cat game' }]);
    // The checkpoint is a full copy.
    expect(await hashTree(join(dataDir, 'sprites', name, 'checkpoints', 'd1'))).toEqual(before);

    // Wreck it: change files, delete files, delete a whole folder, and write outside the project
    // folder but inside root.
    const wreck = await driver.exec(
      name,
      [
        'printf "broken" > game/game.json',
        'printf "junk" >> game/rules.js',
        'rm game/dist/index.html',
        'rm -rf game/node_modules',
        'rm -rf game/drawings',
        'printf "stray" > stray.txt',
        'rm -rf "$SANDPIT_ROOT/global/bin"',
        'printf "bad" > "$SANDPIT_ROOT/global/stray.txt"',
        'printf "changed" > "$SANDPIT_ROOT/opt/pit/marker"',
        'mkdir -p "$SANDPIT_ROOT/var/extra" && printf "x" > "$SANDPIT_ROOT/var/extra/file"',
        'rm -rf .config',
      ].join(' && '),
    );
    expect(wreck.code).toBe(0);
    const wrecked = await hashTree(root);
    expect(wrecked).not.toEqual(before);
    expect(wrecked['home/game/node_modules/']).toBeUndefined();
    expect(wrecked['global/stray.txt']).toBeDefined();

    const receipt = await driver.restore(name, 'd1');
    expect(receipt.where).toBe('laptop stand-in');
    expect(await hashTree(root)).toEqual(before);
    // The checkpoint itself is untouched and can be restored again.
    await driver.exec(name, 'rm -rf "$SANDPIT_ROOT/home" "$SANDPIT_ROOT/global" "$SANDPIT_ROOT/opt"');
    expect(await hashTree(root)).toEqual({});
    await driver.restore(name, 'd1');
    expect(await hashTree(root)).toEqual(before);
    // File modes survive too.
    expect((await driver.exec(name, 'tool')).stdout).toBe('tool\n');
    // No leftovers beside root.
    expect((await readdir(join(dataDir, 'sprites', name))).sort()).toEqual(['boot', 'checkpoints', 'meta.json', 'root']);
  });

  it('the boot id changes on restore and on a cold start, not on exec', async () => {
    await seed();
    const boot1 = await driver.bootId(name);
    expect(boot1).toMatch(/^[0-9a-f-]{36}$/);
    await driver.exec(name, 'true');
    expect(await driver.bootId(name)).toBe(boot1);
    await driver.checkpoint(name, 'd1');
    expect(await driver.bootId(name)).toBe(boot1);
    await driver.restore(name, 'd1');
    const boot2 = await driver.bootId(name);
    expect(boot2).not.toBe(boot1);
    await driver.stop(name);
    expect((await driver.get(name))?.status).toBe('stopped');
    await driver.start(name);
    expect((await driver.get(name))?.status).toBe('running');
    const boot3 = await driver.bootId(name);
    expect(boot3).not.toBe(boot2);
    await driver.start(name);
    expect(await driver.bootId(name)).toBe(boot3);
  });

  it('refuses a reused checkpoint id and an unknown one', async () => {
    await seed();
    await driver.checkpoint(name, 'd1');
    await expect(driver.checkpoint(name, 'd1')).rejects.toMatchObject({ code: 'checkpoint_already_exists' });
    await expect(driver.restore(name, 'd2')).rejects.toMatchObject({ code: 'checkpoint_not_found' });
    await expect(driver.fork(name, 'd2', 'guest-1')).rejects.toMatchObject({ code: 'checkpoint_not_found' });
    await expect(driver.checkpoint('nobody', 'd1')).rejects.toMatchObject({ code: 'not_found' });
    expect((await driver.listCheckpoints(name)).map((c) => c.id)).toEqual(['d1']);
  });

  it('a fork is independent of its source', async () => {
    await seed();
    const root = driver.rootOf(name);
    await driver.checkpoint(name, 'golden');
    const atCheckpoint = await hashTree(root);
    // Change the source after the checkpoint: the fork must come from the checkpoint, not from now.
    await driver.exec(name, 'printf "later" > game/later.txt');
    const sourceNow = await hashTree(root);

    const forked = await driver.fork(name, 'golden', 'guest-1');
    expect(forked.sprite).toMatchObject({
      name: 'guest-1',
      labels: ['sandpit'],
      status: 'stopped',
      forkOf: { sprite: name, checkpoint: 'golden' },
    });
    expect(forked.where).toBe('laptop stand-in');
    expect((await driver.get('guest-1'))?.forkOf).toEqual({ sprite: name, checkpoint: 'golden' });
    const forkRoot = driver.rootOf('guest-1');
    expect(await hashTree(forkRoot)).toEqual(atCheckpoint);
    // Nothing else is copied: no checkpoints, and its own boot id.
    expect(await driver.listCheckpoints('guest-1')).toEqual([]);
    expect(await readdir(join(dataDir, 'sprites', 'guest-1', 'checkpoints'))).toEqual([]);
    expect(await driver.bootId('guest-1')).not.toBe(await driver.bootId(name));

    // Wreck the fork: the source and its checkpoint do not change.
    await driver.exec('guest-1', 'rm -rf game && printf "guest" > guest.txt');
    expect(await hashTree(root)).toEqual(sourceNow);
    expect(await hashTree(join(dataDir, 'sprites', name, 'checkpoints', 'golden'))).toEqual(atCheckpoint);
    // Change the source: the fork does not change.
    const forkNow = await hashTree(forkRoot);
    await driver.exec(name, 'rm -rf game');
    expect(await hashTree(forkRoot)).toEqual(forkNow);
    // The fork's exec env points at the fork.
    expect((await driver.exec('guest-1', 'echo "$SANDPIT_ROOT"')).stdout.trim()).toBe(forkRoot);

    await expect(driver.fork(name, 'golden', 'guest-1')).rejects.toMatchObject({ code: 'already_exists' });
    await driver.destroy('guest-1');
    expect(await hashTree(join(dataDir, 'sprites', name, 'checkpoints', 'golden'))).toEqual(atCheckpoint);
  });

  it('keeps only the last 100 checkpoints', async () => {
    await driver.create(name, { labels: [], template: 'pit' });
    for (let i = 1; i <= 103; i++) {
      await driver.writeFile(name, 'game/n.txt', new TextEncoder().encode(String(i)));
      await driver.checkpoint(name, `d${i}`);
    }
    const ids = (await driver.listCheckpoints(name)).map((c) => c.id);
    expect(ids).toHaveLength(100);
    expect(ids[0]).toBe('d4');
    expect(ids[99]).toBe('d103');
    const onDisk = await readdir(join(dataDir, 'sprites', name, 'checkpoints'));
    expect(onDisk.sort()).toEqual([...ids].sort());
    await expect(driver.restore(name, 'd3')).rejects.toMatchObject({ code: 'checkpoint_not_found' });
    await driver.restore(name, 'd4');
    expect(new TextDecoder().decode((await driver.readFile(name, 'game/n.txt'))!)).toBe('4');
  });

  it('sends every checkpoint, restore and fork through the limiter, and nothing else', async () => {
    await seed();
    await driver.exec(name, 'true');
    await driver.readFile(name, 'game/game.json');
    await driver.list();
    await driver.stop(name);
    await driver.start(name);
    expect(limiter.calls).toEqual([]);
    await driver.checkpoint(name, 'd1');
    await driver.checkpoint(name, 'd2');
    await driver.restore(name, 'd1');
    await driver.fork(name, 'd2', 'guest-1');
    await driver.fork(name, 'd1', 'guest-2');
    await driver.restore(name, 'd2');
    await driver.destroy('guest-1');
    expect(limiter.calls).toEqual(['checkpoint', 'checkpoint', 'restore', 'fork', 'fork', 'restore']);
    expect(limiter.stats().byKind).toEqual({ checkpoint: 2, restore: 2, fork: 2 });
  });

  it('waits for the limiter before it copies anything', async () => {
    await seed();
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    const gated = createLocalDriver({
      dataDir,
      limiter: {
        run: async (_kind, fn) => {
          await held;
          return fn();
        },
        waitMs: () => 0,
        room: async () => {},
        stats: () => limiter.stats(),
      },
    });
    const pending = gated.checkpoint(name, 'd1');
    await new Promise((r) => setTimeout(r, 100));
    expect(existsSync(join(dataDir, 'sprites', name, 'checkpoints', 'd1'))).toBe(false);
    release();
    await pending;
    expect(existsSync(join(dataDir, 'sprites', name, 'checkpoints', 'd1'))).toBe(true);
  });
});

describe('local driver: folders a wreck locked', () => {
  const LOCK = 'chmod 000 "$HOME/game"';

  beforeEach(async () => {
    await driver.create('wreck-1', { labels: [], template: 'pit' });
    const made = await driver.exec('wreck-1', 'mkdir -p "$HOME/game/deep" && printf "ok\\n" > "$HOME/game/deep/file" && printf "top\\n" > "$HOME/game/top"');
    expect(made.code, made.stderr).toBe(0);
    await driver.checkpoint('wreck-1', 'good');
  });

  afterEach(async () => {
    // Whatever a test left locked must not stop the temp folder from being removed.
    await driver.exec('wreck-1', 'chmod -R u+rwX "$HOME" 2>/dev/null; true').catch(() => undefined);
  });

  it('restores after the game folder was locked', async () => {
    expect((await driver.exec('wreck-1', LOCK)).code).toBe(0);
    expect((await driver.exec('wreck-1', 'cat "$HOME/game/top"')).code).not.toBe(0);
    await driver.restore('wreck-1', 'good');
    const read = await driver.exec('wreck-1', 'cat "$HOME/game/deep/file" "$HOME/game/top"');
    expect(read.stdout).toBe('ok\ntop\n');
    // Nothing of the old root is left behind.
    expect((await readdir(join(dataDir, 'sprites', 'wreck-1'))).filter((entry) => entry.startsWith('.root-'))).toEqual([]);
  });

  it('destroys after the game folder was locked', async () => {
    expect((await driver.exec('wreck-1', LOCK)).code).toBe(0);
    await driver.destroy('wreck-1');
    expect(await driver.get('wreck-1')).toBeNull();
    expect(existsSync(join(dataDir, 'sprites', 'wreck-1'))).toBe(false);
  });

  it('checkpoints a locked folder as it is, restores it locked, and drops old checkpoints that hold one', async () => {
    const small = createLocalDriver({ dataDir, limiter, keepCheckpoints: 2 });
    expect((await small.exec('wreck-1', LOCK)).code).toBe(0);
    await small.checkpoint('wreck-1', 'locked');
    const game = join(small.rootOf('wreck-1'), 'home', 'game');
    // The machine is still locked, and so is the copy.
    expect((await stat(game)).mode & 0o777).toBe(0);
    expect((await stat(join(dataDir, 'sprites', 'wreck-1', 'checkpoints', 'locked', 'home', 'game'))).mode & 0o777).toBe(0);

    expect((await small.exec('wreck-1', 'chmod 755 "$HOME/game" && rm -rf "$HOME/game"')).code).toBe(0);
    await small.restore('wreck-1', 'locked');
    expect((await stat(game)).mode & 0o777).toBe(0);
    expect((await small.exec('wreck-1', 'chmod 755 "$HOME/game" && cat "$HOME/game/deep/file"')).stdout).toBe('ok\n');

    // Two more checkpoints push "good" and then "locked" out; the locked copy is removed cleanly.
    await small.checkpoint('wreck-1', 'c3');
    await small.checkpoint('wreck-1', 'c4');
    expect((await small.listCheckpoints('wreck-1')).map((c) => c.id)).toEqual(['c3', 'c4']);
    expect((await readdir(join(dataDir, 'sprites', 'wreck-1', 'checkpoints'))).sort()).toEqual(['c3', 'c4']);
  });
});

describe('local driver: the pit service', () => {
  const name = 'pit-sample';
  const fakeService = join(here, 'fake-service.mjs');
  let withService: LocalDriver;
  const seen: { name: string; root: string; port: number; env: Record<string, string> }[] = [];

  beforeEach(() => {
    seen.length = 0;
    withService = createLocalDriver({
      dataDir,
      limiter,
      serviceCommand: (ctx) => {
        seen.push(ctx);
        return ctx.name.startsWith('pit-') || ctx.name.startsWith('guest-') ? { cmd: process.execPath, args: [fakeService] } : null;
      },
    });
  });

  afterEach(async () => {
    await withService.close();
  });

  async function health(url: string): Promise<{ ok: boolean; pid: number; port: number; home: string; root: string }> {
    const res = await fetch(`${url}/health`);
    return (await res.json()) as { ok: boolean; pid: number; port: number; home: string; root: string };
  }

  function alive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  it('starts on a free port, restarts across a restore, and stops', async () => {
    await withService.create(name, { labels: [], template: 'pit' });
    expect(() => withService.serviceUrl(name, 'pit')).toThrow(/not running/);

    await withService.start(name);
    const url1 = withService.serviceUrl(name, 'pit');
    expect(url1).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const first = await health(url1);
    const root = withService.rootOf(name);
    expect(first).toMatchObject({ ok: true, home: join(root, 'home'), root });
    expect(seen[0]).toMatchObject({ name, root, port: first.port });
    expect(seen[0]!.env).toEqual({
      HOME: join(root, 'home'),
      SANDPIT_ROOT: root,
      npm_config_prefix: join(root, 'global'),
      PATH: [join(root, 'global', 'bin'), dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
      PORT: String(first.port),
    });

    // Starting again keeps the same process.
    await withService.start(name);
    expect((await health(withService.serviceUrl(name, 'pit'))).pid).toBe(first.pid);

    await withService.writeFile(name, 'game/game.json', new TextEncoder().encode('one'));
    await withService.checkpoint(name, 'd1');
    await withService.writeFile(name, 'game/game.json', new TextEncoder().encode('two'));
    const bootBefore = await withService.bootId(name);

    await withService.restore(name, 'd1');
    const second = await health(withService.serviceUrl(name, 'pit'));
    expect(second.ok).toBe(true);
    expect(second.pid).not.toBe(first.pid);
    expect(alive(first.pid)).toBe(false);
    expect(await withService.bootId(name)).not.toBe(bootBefore);
    expect(new TextDecoder().decode((await withService.readFile(name, 'game/game.json'))!)).toBe('one');

    await withService.stop(name);
    expect(alive(second.pid)).toBe(false);
    expect(() => withService.serviceUrl(name, 'pit')).toThrow(/not running/);
    expect((await withService.get(name))?.status).toBe('stopped');
    await expect(fetch(`http://127.0.0.1:${second.port}/health`)).rejects.toThrow();

    // A restore of a stopped Sprite does not start the service.
    await withService.restore(name, 'd1');
    expect(() => withService.serviceUrl(name, 'pit')).toThrow(/not running/);
  });

  it('a fork starts stopped and gets its own service when started', async () => {
    await withService.create(name, { labels: [], template: 'pit' });
    await withService.start(name);
    await withService.checkpoint(name, 'golden');
    await withService.fork(name, 'golden', 'guest-1');
    expect(() => withService.serviceUrl('guest-1', 'pit')).toThrow(/not running/);
    await withService.start('guest-1');
    const source = await health(withService.serviceUrl(name, 'pit'));
    const guest = await health(withService.serviceUrl('guest-1', 'pit'));
    expect(guest.pid).not.toBe(source.pid);
    expect(guest.port).not.toBe(source.port);
    expect(guest.root).toBe(withService.rootOf('guest-1'));
    await withService.destroy('guest-1');
    expect(alive(guest.pid)).toBe(false);
    expect(alive(source.pid)).toBe(true);
  });

  it('reports a service that exits before it is ready', async () => {
    const broken = createLocalDriver({
      dataDir,
      limiter,
      serviceCommand: () => ({ cmd: process.execPath, args: ['-e', 'console.error("cannot start"); process.exit(2)'] }),
    });
    await broken.create('pit-broken', { labels: [], template: 'pit' });
    await expect(broken.start('pit-broken')).rejects.toThrow(/cannot start/);
    expect(() => broken.serviceUrl('pit-broken', 'pit')).toThrow(/not running/);
  });

  it('gives up on a service that never answers /health', async () => {
    const silent = createLocalDriver({
      dataDir,
      limiter,
      healthTimeoutMs: 400,
      serviceCommand: () => ({ cmd: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] }),
    });
    await silent.create('pit-silent', { labels: [], template: 'pit' });
    await expect(silent.start('pit-silent')).rejects.toThrow(/did not answer/);
    expect(() => silent.serviceUrl('pit-silent', 'pit')).toThrow(/not running/);
  });

  it('a Sprite whose serviceCommand returns null has no service', async () => {
    await withService.create('line', { labels: [], template: 'line' });
    await withService.start('line');
    expect(() => withService.serviceUrl('line', 'pit')).toThrow(/not running/);
  });
});
