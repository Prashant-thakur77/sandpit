import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createOpsLimiter } from '@sandpit/core';
import type { OpKind, OpsLimiter } from '@sandpit/core';
import {
  CUSTOM_API_PROVIDER,
  DestroyRefusedError,
  DriverNameError,
  SpritesApiError,
  createDriverFromEnv,
  createSpritesDriver,
  directTransport,
  gatewayTransport,
  parseEvents,
  parseExecEvents,
} from '../src/index.js';
import type { SpriteDriver, Transport, TransportOptions } from '../src/index.js';

interface Call {
  method: string;
  path: string;
  body: unknown;
  opts: TransportOptions | undefined;
}

const ndjson = (...events: unknown[]) =>
  new Response(events.map((e) => JSON.stringify(e)).join('\n') + '\n', {
    status: 200,
    headers: { 'content-type': 'application/x-ndjson', 'x-request-id': 'req_123' },
  });
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

// A transport that records every call and answers from a queue.
function fakeTransport() {
  const calls: Call[] = [];
  const queue: (Response | Error)[] = [];
  const transport: Transport = async (method, path, body, opts) => {
    calls.push({ method, path, body, opts });
    const next = queue.shift();
    if (!next) throw new Error(`no response queued for ${method} ${path}`);
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, transport, reply: (...responses: (Response | Error)[]) => queue.push(...responses) };
}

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

// Sample payloads shaped like the 2026-12-01 spec.
const spriteJson = (name: string, status = 'running') => ({
  id: `sprite-${name}`,
  name,
  organization: 'acme',
  ref: `acme/${name}`,
  status,
  labels: ['sandpit', 'pit'],
  created_at: '2026-12-28T10:00:00Z',
  created_at_ms: 1798452000000,
  backend: 'sprites_2',
  url: `https://${name}.sprites.app`,
});
const execStatus = { type: 'exec_status', name: 'pit-sample', ref: 'acme/pit-sample', status: 'running', argv: ['/bin/sh', '-lc', 'x'] };
const execDone = (stdout: string, stderr = '', exit = 0, extra: Record<string, unknown> = {}) => ({
  type: 'exec',
  name: 'pit-sample',
  ref: 'acme/pit-sample',
  argv: ['/bin/sh', '-lc', 'x'],
  exit_status: exit,
  stdout,
  stderr,
  ...extra,
});
const errorEvent = (code: string, message: string) => ({ type: 'error', error: { code, message, details: {}, request_id: 'req_9' } });

let dataDir: string;
let fake: ReturnType<typeof fakeTransport>;
let limiter: ReturnType<typeof spyLimiter>;
let driver: SpriteDriver;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'sandpit-sprites-'));
  fake = fakeTransport();
  limiter = spyLimiter();
  driver = createSpritesDriver({ transport: fake.transport, limiter, dataDir });
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe('sprites driver: requests', () => {
  it('reports what it is', () => {
    expect(driver.kind).toBe('sprites');
    expect(driver.where).toBe('sprites');
  });

  it('create posts the name and labels', async () => {
    fake.reply(json(spriteJson('pit-sample'), 201));
    const info = await driver.create('pit-sample', { labels: ['sandpit', 'pit'], template: 'pit' });
    expect(fake.calls).toEqual([
      { method: 'POST', path: '/v1/sprites', body: { name: 'pit-sample', labels: ['sandpit', 'pit'] }, opts: undefined },
    ]);
    expect(info).toEqual({ name: 'pit-sample', labels: ['sandpit', 'pit'], status: 'running', createdAt: '2026-12-28T10:00:00Z' });
  });

  it('get reads one Sprite and maps its status; 404 is null', async () => {
    fake.reply(json(spriteJson('pit-sample', 'warm')), json(spriteJson('pit-sample', 'cold')), json(spriteJson('pit-sample', 'suspended')));
    fake.reply(json(spriteJson('pit-sample', 'deleting')), json({ error: { code: 'not_found', message: 'no such sprite', details: {}, request_id: null } }, 404));
    expect((await driver.get('pit-sample'))?.status).toBe('stopped');
    expect((await driver.get('pit-sample'))?.status).toBe('stopped');
    expect((await driver.get('pit-sample'))?.status).toBe('suspended');
    expect((await driver.get('pit-sample'))?.status).toBe('unknown');
    expect(await driver.get('pit-sample')).toBeNull();
    for (const call of fake.calls) {
      expect(call).toEqual({ method: 'GET', path: '/v1/sprites/pit-sample', body: undefined, opts: undefined });
    }
  });

  it('list sends the prefix and follows pages', async () => {
    fake.reply(
      json({ sprites: [spriteJson('guest-1'), spriteJson('guest-2', 'cold')], has_more: true, next_continuation_token: 'tok2' }),
      json({ sprites: [spriteJson('guest-git')], has_more: false, next_continuation_token: null }),
    );
    const sprites = await driver.list('guest-');
    expect(sprites.map((s) => [s.name, s.status])).toEqual([
      ['guest-1', 'running'],
      ['guest-2', 'stopped'],
      ['guest-git', 'running'],
    ]);
    expect(fake.calls).toEqual([
      { method: 'GET', path: '/v1/sprites', body: undefined, opts: { query: { max_results: '500', prefix: 'guest-' } } },
      { method: 'GET', path: '/v1/sprites', body: undefined, opts: { query: { max_results: '500', prefix: 'guest-', continuation_token: 'tok2' } } },
    ]);
  });

  it('list without a prefix sends none', async () => {
    fake.reply(json({ sprites: [], has_more: false, next_continuation_token: null }));
    expect(await driver.list()).toEqual([]);
    expect(fake.calls[0]!.opts).toEqual({ query: { max_results: '500' } });
  });

  it('destroy deletes a throwaway Sprite and refuses any other before calling', async () => {
    fake.reply(new Response(null, { status: 204, headers: { 'x-request-id': 'req_del' } }));
    const receipt = await driver.destroy('guest-1');
    expect(receipt).toMatchObject({ where: 'sprites', requestId: 'req_del' });
    expect(fake.calls).toEqual([{ method: 'DELETE', path: '/v1/sprites/guest-1', body: undefined, opts: undefined }]);
    await expect(driver.destroy('pit-sample')).rejects.toThrow(DestroyRefusedError);
    await expect(driver.destroy('line')).rejects.toThrow(DestroyRefusedError);
    expect(fake.calls).toHaveLength(1);
  });

  it('destroy of any Sprite works only with the env switch', async () => {
    const open = createSpritesDriver({ transport: fake.transport, limiter, env: { SANDPIT_ALLOW_DESTROY_ANY: '1' } });
    fake.reply(new Response(null, { status: 204 }));
    await open.destroy('line');
    expect(fake.calls[0]).toMatchObject({ method: 'DELETE', path: '/v1/sprites/line' });
  });

  it('start and stop post to the Sprite and read the stream to the end', async () => {
    fake.reply(
      ndjson({ type: 'sprite_status', accepted: 'start', name: 'pit-sample', status: 'starting' }, { type: 'vm', from: 'stopped', status: 'running', vm: { id: 'vm1' } }),
      ndjson({ type: 'sprite_status', accepted: 'stop', name: 'pit-sample' }, { type: 'sprite_stopped', mode: 'warm', status: 'warm_stopped' }),
    );
    expect(await driver.start('pit-sample')).toMatchObject({ where: 'sprites', requestId: 'req_123' });
    expect(await driver.stop('pit-sample')).toMatchObject({ where: 'sprites' });
    expect(fake.calls).toEqual([
      { method: 'POST', path: '/v1/sprites/pit-sample/start', body: {}, opts: undefined },
      { method: 'POST', path: '/v1/sprites/pit-sample/stop', body: {}, opts: undefined },
    ]);
    expect(limiter.calls).toEqual([]);
  });

  it('checkpoint posts the id and comment', async () => {
    fake.reply(
      ndjson({ type: 'info', data: 'Creating checkpoint...' }, { type: 'info', data: '  ID: d12' }),
      ndjson({ type: 'info', data: '  ID: pre13' }),
    );
    const receipt = await driver.checkpoint('pit-sample', 'd12', 'make the cat blue');
    expect(receipt).toMatchObject({ id: 'd12', where: 'sprites', requestId: 'req_123' });
    expect(typeof receipt.ms).toBe('number');
    await driver.checkpoint('pit-sample', 'pre13');
    expect(fake.calls).toEqual([
      { method: 'POST', path: '/v1/sprites/pit-sample/checkpoint', body: { id: 'd12', comment: 'make the cat blue' }, opts: undefined },
      { method: 'POST', path: '/v1/sprites/pit-sample/checkpoint', body: { id: 'pre13' }, opts: undefined },
    ]);
  });

  it('listCheckpoints maps the rows', async () => {
    fake.reply(
      json([
        { id: 'golden', comment: null, create_time: '2026-12-28T09:00:00Z', is_auto: false },
        { id: 'd1', comment: 'first', create_time: '2026-12-28T09:05:00Z', is_auto: false },
      ]),
    );
    expect(await driver.listCheckpoints('pit-sample')).toEqual([
      { id: 'golden', createdAt: '2026-12-28T09:00:00Z' },
      { id: 'd1', comment: 'first', createdAt: '2026-12-28T09:05:00Z' },
    ]);
    expect(fake.calls).toEqual([{ method: 'GET', path: '/v1/sprites/pit-sample/checkpoints', body: undefined, opts: undefined }]);
  });

  it('deleteCheckpoint deletes one checkpoint by id, outside the limiter', async () => {
    fake.reply(json({}));
    const receipt = await driver.deleteCheckpoint('pit-sample', 'pre13');
    expect(receipt).toMatchObject({ where: 'sprites' });
    expect(fake.calls).toEqual([{ method: 'DELETE', path: '/v1/sprites/pit-sample/checkpoints/pre13', body: undefined, opts: undefined }]);
    await expect(driver.deleteCheckpoint('pit-sample', 'bad id')).rejects.toBeInstanceOf(DriverNameError);
    expect(fake.calls).toHaveLength(1);
    fake.reply(json({ error: { code: 'not_found', message: 'no such checkpoint', details: {}, request_id: null } }, 404));
    await expect(driver.deleteCheckpoint('pit-sample', 'd99')).rejects.toMatchObject({ name: 'SpritesApiError', status: 404 });
  });

  it('restore posts the checkpoint id', async () => {
    fake.reply(ndjson({ type: 'sprite_status', accepted: 'restore' }, { type: 'restore', vm: { id: 'vm2', status: 'running' } }));
    const receipt = await driver.restore('pit-sample', 'd12');
    expect(receipt).toMatchObject({ where: 'sprites', requestId: 'req_123' });
    expect(fake.calls).toEqual([{ method: 'POST', path: '/v1/sprites/pit-sample/restore', body: { id: 'd12' }, opts: undefined }]);
  });

  it('fork posts the checkpoint id and the new name, and returns the new Sprite', async () => {
    fake.reply(ndjson({ type: 'fork', sprite_name: 'guest-1', sprite: spriteJson('guest-1', 'cold') }));
    const result = await driver.fork('pit-sample', 'golden', 'guest-1');
    expect(fake.calls).toEqual([
      { method: 'POST', path: '/v1/sprites/pit-sample/fork', body: { id: 'golden', new_sprite_name: 'guest-1' }, opts: undefined },
    ]);
    expect(result.sprite).toEqual({
      name: 'guest-1',
      labels: ['sandpit', 'pit'],
      status: 'stopped',
      createdAt: '2026-12-28T10:00:00Z',
      forkOf: { sprite: 'pit-sample', checkpoint: 'golden' },
    });
    expect(result.where).toBe('sprites');
  });

  it('exec posts the command with stream off and the options', async () => {
    fake.reply(ndjson(execStatus, execDone('hi\n')), ndjson(execStatus, execDone('', 'bad\n', 2)));
    const plain = await driver.exec('pit-sample', 'echo hi');
    expect(plain).toMatchObject({ code: 0, stdout: 'hi\n', stderr: '', timedOut: false });
    expect(Object.keys(plain).sort()).toEqual(['code', 'ms', 'stderr', 'stdout', 'timedOut']);
    const failed = await driver.exec('pit-sample', 'sandpit build', { timeoutMs: 120000, env: { A: '1' }, dir: 'game' });
    expect(failed).toMatchObject({ code: 2, stdout: '', stderr: 'bad\n', timedOut: false });
    expect(fake.calls).toEqual([
      { method: 'POST', path: '/v1/sprites/pit-sample/exec', body: { command: 'echo hi', stream: false }, opts: undefined },
      {
        method: 'POST',
        path: '/v1/sprites/pit-sample/exec',
        body: { command: 'sandpit build', stream: false, timeout_ms: 120000, env: { A: '1' }, dir: '/home/sprite/game' },
        opts: undefined,
      },
    ]);
  });

  it('exec never asks for more than the 10 minute limit', async () => {
    fake.reply(ndjson(execStatus, execDone('')));
    await driver.exec('pit-sample', 'true', { timeoutMs: 3_600_000 });
    expect(fake.calls[0]!.body).toEqual({ command: 'true', stream: false, timeout_ms: 600000 });
  });

  it('writeFile puts the raw bytes with the path in the query', async () => {
    fake.reply(json({ path: '/home/sprite/game/drawings/cat.png', size: 3, mode: '0644' }), json({ path: '/opt/pit/x', size: 3, mode: '0644' }));
    const bytes = new Uint8Array([1, 2, 3]);
    await driver.writeFile('pit-sample', 'game/drawings/cat.png', bytes);
    await driver.writeFile('pit-sample', '/opt/pit/x', bytes);
    expect(fake.calls).toEqual([
      {
        method: 'PUT',
        path: '/v1/sprites/pit-sample/fs/write',
        body: undefined,
        opts: { raw: bytes, query: { path: '/home/sprite/game/drawings/cat.png', mkdirParents: 'true' } },
      },
      { method: 'PUT', path: '/v1/sprites/pit-sample/fs/write', body: undefined, opts: { raw: bytes, query: { path: '/opt/pit/x', mkdirParents: 'true' } } },
    ]);
  });

  it('readFile runs base64 through exec and decodes it; a missing file is null', async () => {
    const bytes = new Uint8Array([0, 255, 10, 13, 65, 66, 200]);
    const encoded = Buffer.from(bytes).toString('base64');
    fake.reply(ndjson(execStatus, execDone(encoded.slice(0, 4) + '\n' + encoded.slice(4) + '\n')), ndjson(execStatus, execDone('', '', 44)));
    expect(await driver.readFile('pit-sample', "~/game/it's.json")).toEqual(bytes);
    expect(await driver.readFile('pit-sample', 'game/missing.json')).toBeNull();
    const quoted = `'/home/sprite/game/it'\\''s.json'`;
    expect(fake.calls[0]).toEqual({
      method: 'POST',
      path: '/v1/sprites/pit-sample/exec',
      body: { command: `if [ -f ${quoted} ]; then base64 < ${quoted}; else exit 44; fi`, stream: false, max_output_bytes: 10485760 },
      opts: undefined,
    });
    expect(fake.calls[1]!.body).toMatchObject({ command: `if [ -f '/home/sprite/game/missing.json' ]; then base64 < '/home/sprite/game/missing.json'; else exit 44; fi` });
  });

  it('readFile fails loudly on a cut-off or failed read', async () => {
    fake.reply(ndjson(execStatus, execDone('AAAA', '', 0, { truncated: true })), ndjson(execStatus, execDone('', 'Permission denied', 1)));
    await expect(driver.readFile('pit-sample', 'big.bin')).rejects.toThrow(/too large/);
    await expect(driver.readFile('pit-sample', 'locked.bin')).rejects.toThrow(/Permission denied/);
  });

  it('bootId reads the kernel boot id through exec', async () => {
    fake.reply(ndjson(execStatus, execDone('0b5c1a4e-7d7c-4c58-9a57-6f0f8f6f2a11\n')));
    expect(await driver.bootId('pit-sample')).toBe('0b5c1a4e-7d7c-4c58-9a57-6f0f8f6f2a11');
    expect(fake.calls).toEqual([
      { method: 'POST', path: '/v1/sprites/pit-sample/exec', body: { command: 'cat /proc/sys/kernel/random/boot_id', stream: false }, opts: undefined },
    ]);
  });

  it('serviceUrl is the private service host', () => {
    expect(driver.serviceUrl('pit-sample', 'pit')).toBe('http://pit--pit-sample.sprite.internal');
    expect(fake.calls).toEqual([]);
  });

  it('validates names and ids before any call', async () => {
    await expect(driver.create('Bad Name', { labels: [] })).rejects.toThrow(DriverNameError);
    await expect(driver.get('a/b')).rejects.toThrow(DriverNameError);
    await expect(driver.checkpoint('pit-sample', 'a/b')).rejects.toThrow(DriverNameError);
    await expect(driver.restore('pit-sample', '../x')).rejects.toThrow(DriverNameError);
    await expect(driver.fork('pit-sample', 'golden', 'x/../y')).rejects.toThrow(DriverNameError);
    await expect(driver.exec('../x', 'true')).rejects.toThrow(DriverNameError);
    expect(() => driver.serviceUrl('a.b', 'pit')).toThrow(DriverNameError);
    expect(fake.calls).toEqual([]);
    expect(limiter.calls).toEqual([]);
  });
});

describe('sprites driver: rate limiter', () => {
  it('sends every checkpoint, restore and fork through the limiter, and nothing else', async () => {
    fake.reply(
      json(spriteJson('pit-sample'), 201),
      ndjson(execStatus, execDone('')),
      ndjson({ type: 'info', data: '  ID: d1' }),
      ndjson({ type: 'restore', vm: {} }),
      ndjson({ type: 'fork', sprite: spriteJson('guest-1') }),
      ndjson({ type: 'info', data: '  ID: d2' }),
      json([]),
    );
    await driver.create('pit-sample', { labels: [] });
    await driver.exec('pit-sample', 'true');
    expect(limiter.calls).toEqual([]);
    await driver.checkpoint('pit-sample', 'd1');
    await driver.restore('pit-sample', 'd1');
    await driver.fork('pit-sample', 'd1', 'guest-1');
    await driver.checkpoint('pit-sample', 'd2');
    await driver.listCheckpoints('pit-sample');
    expect(limiter.calls).toEqual(['checkpoint', 'restore', 'fork', 'checkpoint']);
  });

  it('does not call the API until the limiter lets it through', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    const gated = createSpritesDriver({
      transport: fake.transport,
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
    fake.reply(ndjson({ type: 'info', data: '  ID: d1' }));
    const pending = gated.checkpoint('pit-sample', 'd1');
    await new Promise((r) => setTimeout(r, 30));
    expect(fake.calls).toEqual([]);
    release();
    await pending;
    expect(fake.calls).toHaveLength(1);
  });
});

describe('sprites driver: errors', () => {
  it('maps a non-2xx response to SpritesApiError with status, code and trimmed text', async () => {
    fake.reply(json({ error: { code: 'already_exists', message: 'name in use', details: {}, request_id: 'r1' } }, 409));
    const err = await driver.create('pit-sample', { labels: [] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SpritesApiError);
    const apiErr = err as SpritesApiError;
    expect(apiErr.status).toBe(409);
    expect(apiErr.code).toBe('already_exists');
    expect(apiErr.body).toContain('name in use');
    expect(apiErr.message).toContain('POST /v1/sprites failed with 409');
  });

  it('trims long error text to 500 chars', async () => {
    fake.reply(new Response('  ' + 'x'.repeat(2000) + '  ', { status: 503 }));
    const err = (await driver.listCheckpoints('pit-sample').catch((e: unknown) => e)) as SpritesApiError;
    expect(err).toBeInstanceOf(SpritesApiError);
    expect(err.status).toBe(503);
    expect(err.body).toBe('x'.repeat(500));
    expect(err.code).toBeUndefined();
  });

  it('reads the code of a message-style error', async () => {
    fake.reply(json({ error: 'checkpoint exists', code: 'checkpoint_already_exists' }, 409));
    const err = (await driver.checkpoint('pit-sample', 'd1').catch((e: unknown) => e)) as SpritesApiError;
    expect(err.status).toBe(409);
    expect(err.code).toBe('checkpoint_already_exists');
  });

  it('throws for every operation on a failing status', async () => {
    const fail = () => json({ error: { code: 'forbidden', message: 'no', details: {}, request_id: null } }, 403);
    const ops: (() => Promise<unknown>)[] = [
      () => driver.create('pit-sample', { labels: [] }),
      () => driver.get('pit-sample'),
      () => driver.list(),
      () => driver.destroy('guest-1'),
      () => driver.start('pit-sample'),
      () => driver.stop('pit-sample'),
      () => driver.checkpoint('pit-sample', 'd1'),
      () => driver.listCheckpoints('pit-sample'),
      () => driver.restore('pit-sample', 'd1'),
      () => driver.fork('pit-sample', 'd1', 'guest-1'),
      () => driver.exec('pit-sample', 'true'),
      () => driver.writeFile('pit-sample', 'a', new Uint8Array([1])),
      () => driver.readFile('pit-sample', 'a'),
      () => driver.bootId('pit-sample'),
    ];
    for (const op of ops) {
      fake.reply(fail());
      await expect(op()).rejects.toMatchObject({ name: 'SpritesApiError', status: 403, code: 'forbidden' });
    }
  });

  it('treats an error event inside a 200 stream as a failure', async () => {
    fake.reply(
      ndjson({ type: 'info', data: 'Creating checkpoint...' }, { type: 'error', code: 'checkpoint_already_exists', error: 'checkpoint d1 already exists' }),
      ndjson({ type: 'sprite_status', accepted: 'restore' }, errorEvent('checkpoint_not_found', 'no checkpoint d9')),
      ndjson(errorEvent('fork_limit', 'too many forks')),
      ndjson(errorEvent('already_running', 'already running')),
      ndjson({ type: 'sprite_status', accepted: 'fork' }),
    );
    await expect(driver.checkpoint('pit-sample', 'd1')).rejects.toMatchObject({
      name: 'SpritesApiError',
      status: 200,
      code: 'checkpoint_already_exists',
      body: 'checkpoint d1 already exists',
    });
    await expect(driver.restore('pit-sample', 'd9')).rejects.toMatchObject({ status: 200, code: 'checkpoint_not_found', body: 'no checkpoint d9' });
    await expect(driver.fork('pit-sample', 'd1', 'guest-1')).rejects.toMatchObject({ status: 200, code: 'fork_limit' });
    await expect(driver.start('pit-sample')).rejects.toMatchObject({ status: 200, code: 'already_running' });
    await expect(driver.fork('pit-sample', 'd1', 'guest-2')).rejects.toThrow(/without a result/);
  });

  it('passes on a transport failure', async () => {
    fake.reply(new Error('socket hang up'));
    await expect(driver.get('pit-sample')).rejects.toThrow('socket hang up');
  });
});

describe('sprites driver: exec result parsing', () => {
  it('reads the final exec event', () => {
    const events = parseEvents([JSON.stringify(execStatus), JSON.stringify(execDone('out\n', 'err\n', 7))].join('\n') + '\n');
    expect(parseExecEvents(events, 12)).toEqual({ code: 7, stdout: 'out\n', stderr: 'err\n', ms: 12, timedOut: false });
  });

  it('uses the final event, not the output events, when the stream was on', () => {
    const events = [execStatus, { type: 'stdout', data: 'a' }, { type: 'stderr', data: 'e' }, { type: 'stdout', data: 'b' }, execDone('ab', 'e', 0)];
    expect(parseExecEvents(events, 1)).toEqual({ code: 0, stdout: 'ab', stderr: 'e', ms: 1, timedOut: false });
  });

  it('decodes base64 output', () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64');
    const events = [execStatus, execDone(b64('héllo\n'), b64('wörld'), 0, { encoding: 'base64' })];
    expect(parseExecEvents(events, 1)).toMatchObject({ stdout: 'héllo\n', stderr: 'wörld' });
  });

  it('maps an exec_timeout error to a timed out result with the output seen so far', () => {
    const events = [execStatus, { type: 'stdout', data: 'started\n' }, { type: 'stderr', data: 'warn\n' }, errorEvent('exec_timeout', 'command killed after 30000 ms')];
    expect(parseExecEvents(events, 30010)).toEqual({ code: 124, stdout: 'started\n', stderr: 'warn\n', ms: 30010, timedOut: true });
  });

  it('returns null when there is no result', () => {
    expect(parseExecEvents([execStatus], 1)).toBeNull();
    expect(parseExecEvents([execStatus, errorEvent('vm_not_running', 'stopped')], 1)).toBeNull();
  });

  it('parseEvents skips blank and broken lines and accepts a single JSON body', () => {
    expect(parseEvents('{"type":"a"}\n\nnot json\n{"type":"b"}\n')).toEqual([{ type: 'a' }, { type: 'b' }]);
    expect(parseEvents('{\n  "type": "exec",\n  "exit_status": 0\n}')).toEqual([{ type: 'exec', exit_status: 0 }]);
    expect(parseEvents('')).toEqual([]);
  });

  it('exec returns a timed out result from the driver', async () => {
    fake.reply(ndjson(execStatus, errorEvent('exec_timeout', 'command killed after 500 ms')));
    const result = await driver.exec('pit-sample', 'sleep 60', { timeoutMs: 500 });
    expect(result).toMatchObject({ code: 124, stdout: '', stderr: '', timedOut: true });
  });

  it('exec throws for any other stream error or an empty stream', async () => {
    fake.reply(ndjson(execStatus, errorEvent('vm_not_running', 'the Sprite is stopped')), ndjson(execStatus));
    await expect(driver.exec('pit-sample', 'true')).rejects.toMatchObject({ name: 'SpritesApiError', status: 200, code: 'vm_not_running' });
    await expect(driver.exec('pit-sample', 'true')).rejects.toThrow(/without a result/);
  });
});

describe('sprites driver: ops log', () => {
  it('appends method, path, status and ms for every request, and nothing else', async () => {
    fake.reply(
      json(spriteJson('pit-sample'), 201),
      ndjson(execStatus, execDone('secret-output')),
      json({ path: '/home/sprite/private.txt', size: 1, mode: '0644' }),
      json({ error: { code: 'not_found', message: 'gone', details: {}, request_id: null } }, 404),
      new Error('network down'),
    );
    await driver.create('pit-sample', { labels: ['label-in-body'] });
    await driver.exec('pit-sample', 'echo command-in-body', { env: { KEY: 'value-in-body' } });
    await driver.writeFile('pit-sample', 'private.txt', new Uint8Array([1]));
    await driver.get('pit-sample');
    await driver.get('pit-sample').catch(() => undefined);
    const text = await readFile(join(dataDir, 'ops.jsonl'), 'utf8');
    const lines = text.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.map((l) => [l.method, l.path, l.status])).toEqual([
      ['POST', '/v1/sprites', 201],
      ['POST', '/v1/sprites/pit-sample/exec', 200],
      ['PUT', '/v1/sprites/pit-sample/fs/write', 200],
      ['GET', '/v1/sprites/pit-sample', 404],
      ['GET', '/v1/sprites/pit-sample', 0],
    ]);
    for (const line of lines) {
      expect(Object.keys(line).sort()).toEqual(['at', 'method', 'ms', 'path', 'status']);
      expect(typeof line.ms).toBe('number');
    }
    for (const word of ['label-in-body', 'command-in-body', 'value-in-body', 'secret-output', 'private.txt']) {
      expect(text).not.toContain(word);
    }
  });

  it('keeps no log without a dataDir', async () => {
    const quiet = createSpritesDriver({ transport: fake.transport, limiter });
    fake.reply(json(spriteJson('pit-sample')));
    await quiet.get('pit-sample');
    await expect(readFile(join(dataDir, 'ops.jsonl'), 'utf8')).rejects.toThrow();
  });
});

describe('transports', () => {
  interface Sent {
    url: string;
    init: RequestInit;
  }

  // A fetch that records what was sent and answers every operation with a fitting sample.
  function fakeFetch() {
    const sent: Sent[] = [];
    const doFetch = async (url: string, init: RequestInit): Promise<Response> => {
      sent.push({ url, init });
      const path = new URL(url).pathname;
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      if (path.endsWith('/exec')) return ndjson(execStatus, execDone('QUJD\n'));
      if (path.endsWith('/fork')) return ndjson({ type: 'fork', sprite: spriteJson('guest-1') });
      if (path.endsWith('/checkpoints')) return json([]);
      if (path.endsWith('/v1/sprites') && init.method === 'GET') return json({ sprites: [], has_more: false, next_continuation_token: null });
      if (path.endsWith('/fs/write')) return json({ path: 'x', size: 1, mode: '0644' });
      if (init.method === 'POST' && !path.endsWith('/v1/sprites')) return ndjson({ type: 'info', data: 'ok' });
      return json(spriteJson('pit-sample'), init.method === 'POST' ? 201 : 200);
    };
    return { sent, doFetch };
  }

  async function everyOperation(d: SpriteDriver): Promise<void> {
    await d.create('pit-sample', { labels: ['sandpit'] });
    await d.get('pit-sample');
    await d.list('pit-');
    await d.start('pit-sample');
    await d.stop('pit-sample');
    await d.checkpoint('pit-sample', 'd1', 'c');
    await d.listCheckpoints('pit-sample');
    await d.restore('pit-sample', 'd1');
    await d.fork('pit-sample', 'd1', 'guest-1');
    await d.exec('pit-sample', 'true');
    await d.writeFile('pit-sample', 'a.bin', new Uint8Array([9]));
    await d.readFile('pit-sample', 'a.bin');
    await d.bootId('pit-sample');
    await d.destroy('guest-1');
  }

  const header = (init: RequestInit, name: string) => new Headers(init.headers).get(name);

  it('direct: bearer token and the version header on every call', async () => {
    const { sent, doFetch } = fakeFetch();
    const transport = directTransport({ token: 'test-token', fetch: doFetch });
    await everyOperation(createSpritesDriver({ transport, limiter: spyLimiter() }));
    expect(sent).toHaveLength(14);
    for (const { url, init } of sent) {
      expect(url.startsWith('https://api.sprites.dev/v1/sprites')).toBe(true);
      expect(header(init, 'Sprites-Api-Version')).toBe('2026-12-01');
      expect(header(init, 'Authorization')).toBe('Bearer test-token');
    }
    expect(sent.map((s) => `${s.init.method} ${s.url.replace('https://api.sprites.dev', '')}`)).toEqual([
      'POST /v1/sprites',
      'GET /v1/sprites/pit-sample',
      'GET /v1/sprites?max_results=500&prefix=pit-',
      'POST /v1/sprites/pit-sample/start',
      'POST /v1/sprites/pit-sample/stop',
      'POST /v1/sprites/pit-sample/checkpoint',
      'GET /v1/sprites/pit-sample/checkpoints',
      'POST /v1/sprites/pit-sample/restore',
      'POST /v1/sprites/pit-sample/fork',
      'POST /v1/sprites/pit-sample/exec',
      'PUT /v1/sprites/pit-sample/fs/write?path=%2Fhome%2Fsprite%2Fa.bin&mkdirParents=true',
      'POST /v1/sprites/pit-sample/exec',
      'POST /v1/sprites/pit-sample/exec',
      'DELETE /v1/sprites/guest-1',
    ]);
    // JSON bodies are JSON, raw bodies are bytes, and calls without a body send none.
    expect(header(sent[0]!.init, 'Content-Type')).toBe('application/json');
    expect(JSON.parse(sent[0]!.init.body as string)).toEqual({ name: 'pit-sample', labels: ['sandpit'] });
    expect(JSON.parse(sent[5]!.init.body as string)).toEqual({ id: 'd1', comment: 'c' });
    expect(sent[1]!.init.body).toBeUndefined();
    expect(header(sent[1]!.init, 'Content-Type')).toBeNull();
    expect(header(sent[10]!.init, 'Content-Type')).toBe('application/octet-stream');
    expect(sent[10]!.init.body).toEqual(new Uint8Array([9]));
  });

  it('direct: honours another base URL and needs a token', async () => {
    const { sent, doFetch } = fakeFetch();
    const transport = directTransport({ token: 't', baseUrl: 'http://localhost:9999/', fetch: doFetch });
    await transport('GET', '/v1/sprites/line');
    expect(sent[0]!.url).toBe('http://localhost:9999/v1/sprites/line');
    expect(() => directTransport({ token: '' })).toThrow();
  });

  it('gateway: custom API path, the version header, and no Authorization header', async () => {
    const { sent, doFetch } = fakeFetch();
    const transport = gatewayTransport({ gatewayBase: 'http://sprite.internal/v1/gateway', connectionId: 'conn_abc123', fetch: doFetch });
    await everyOperation(createSpritesDriver({ transport, limiter: spyLimiter() }));
    expect(CUSTOM_API_PROVIDER).toBe('custom_api');
    expect(sent).toHaveLength(14);
    for (const { url, init } of sent) {
      expect(url.startsWith('http://sprite.internal/v1/gateway/custom_api/conn_abc123/v1/sprites')).toBe(true);
      expect(header(init, 'Sprites-Api-Version')).toBe('2026-12-01');
      expect(header(init, 'Authorization')).toBeNull();
    }
    expect(sent[5]!.url).toBe('http://sprite.internal/v1/gateway/custom_api/conn_abc123/v1/sprites/pit-sample/checkpoint');
    expect(() => gatewayTransport({ gatewayBase: '', connectionId: 'c' })).toThrow();
    expect(() => gatewayTransport({ gatewayBase: 'http://x', connectionId: '' })).toThrow();
  });
});

describe('createDriverFromEnv', () => {
  it('defaults to the local driver', () => {
    const local = createDriverFromEnv({ SANDPIT_DATA: dataDir });
    expect(local.kind).toBe('local');
    expect(local.where).toBe('laptop stand-in');
    expect(createDriverFromEnv({ SANDPIT_DRIVER: 'local', SANDPIT_DATA: dataDir }).kind).toBe('local');
  });

  it('makes the sprites driver with a given transport and the shared limiter', async () => {
    const sprites = createDriverFromEnv({ SANDPIT_DRIVER: 'sprites', SANDPIT_DATA: dataDir }, { transport: fake.transport, limiter });
    expect(sprites.kind).toBe('sprites');
    fake.reply(ndjson({ type: 'info', data: '  ID: d1' }));
    await sprites.checkpoint('pit-sample', 'd1');
    expect(limiter.calls).toEqual(['checkpoint']);
    expect(await readFile(join(dataDir, 'ops.jsonl'), 'utf8')).toContain('/v1/sprites/pit-sample/checkpoint');
  });

  it('picks how a sprites driver controls other Sprites from the env, and says what is missing', () => {
    const base = { SANDPIT_DRIVER: 'sprites', SANDPIT_DATA: dataDir };
    // With no token and nothing asked for, a Line on a Sprite controls by grants and cannot exec.
    expect(createDriverFromEnv(base)).toMatchObject({ kind: 'sprites', where: 'sprites', supportsExec: false, control: 'grants' });
    expect(createDriverFromEnv({ ...base, SANDPIT_CONN_SPRITES: 'conn_1' }).supportsExec).toBe(false);
    expect(createDriverFromEnv({ ...base, SANDPIT_CONTROL: 'grants', SPRITES_TOKEN: 'test-token' }).supportsExec).toBe(false);
    // A token in the environment (a laptop) means the HTTP API, directly.
    expect(createDriverFromEnv({ ...base, SPRITES_TOKEN: 'test-token' })).toMatchObject({ kind: 'sprites', supportsExec: true });
    expect(createDriverFromEnv({ ...base, SANDPIT_CONTROL: 'direct', SPRITES_TOKEN: 'test-token' }).supportsExec).toBe(true);
    expect(() => createDriverFromEnv({ ...base, SANDPIT_CONTROL: 'direct' })).toThrow(/SPRITES_TOKEN/);
    // The gateway way is kept and is used only when asked for by name.
    expect(createDriverFromEnv({ ...base, SANDPIT_CONTROL: 'gateway', SANDPIT_CONN_SPRITES: 'conn_1' }).supportsExec).toBe(true);
    expect(() => createDriverFromEnv({ ...base, SANDPIT_CONTROL: 'gateway' })).toThrow(/SANDPIT_CONN_SPRITES/);
    expect(() => createDriverFromEnv({ ...base, SANDPIT_CONTROL: 'magic' })).toThrow(/unknown SANDPIT_CONTROL/);
    expect(() => createDriverFromEnv({ SANDPIT_DRIVER: 'cloud' })).toThrow(/unknown SANDPIT_DRIVER/);
    expect(createDriverFromEnv({ SANDPIT_DATA: dataDir }).supportsExec).toBe(true);
  });

  it('passes the destroy switch through', async () => {
    const open = createDriverFromEnv(
      { SANDPIT_DRIVER: 'sprites', SANDPIT_DATA: dataDir, SANDPIT_ALLOW_DESTROY_ANY: '1' },
      { transport: fake.transport, limiter },
    );
    fake.reply(new Response(null, { status: 204 }));
    await open.destroy('line');
    expect(fake.calls[0]).toMatchObject({ method: 'DELETE', path: '/v1/sprites/line' });
  });
});
