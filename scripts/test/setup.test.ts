import { describe, expect, it } from 'vitest';
import type { Transport } from '../../packages/drivers/src/sprites-api/transport.js';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { packKit } from '../pack-kit.js';
import { diskFiles, runSetup } from '../setup.js';
import type { SetupDeps, SetupFiles } from '../setup.js';

const TOKEN = 'tok_SECRET_123';

interface FakeSprite {
  name: string;
  labels: string[];
  url: string;
  url_settings: { auth: string };
  spend_limit: { amount_cents: number | null };
  checkpoints: { id: string; create_time: string }[];
  services: Record<string, unknown>;
  automations: Record<string, unknown>;
  rules: unknown[];
  files: Record<string, Uint8Array>;
}

interface Call { method: string; path: string; body?: unknown; raw?: Uint8Array; auth?: string }

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const lines = (...events: unknown[]): Response => new Response(events.map((e) => JSON.stringify(e)).join('\n') + '\n', { status: 200 });

// A small stand-in for the Sprites API that keeps its state in memory and records every call.
function fakeApi() {
  const sprites = new Map<string, FakeSprite>();
  let grants: { id: string; service_name: string }[] = [];
  const calls: Call[] = [];
  const refuse = new Map<string, { status: number; body: string }>();

  const make = (name: string, labels: string[]): FakeSprite => ({
    name, labels: [...labels], url: `https://${name}.example.test`, url_settings: { auth: 'sprite' }, spend_limit: { amount_cents: null },
    checkpoints: [], services: {}, automations: {}, rules: [], files: {},
  });

  function handle(method: string, path: string, query: Record<string, string>, body: unknown, raw?: Uint8Array): Response {
    const b = (body ?? {}) as Record<string, unknown>;
    if (path === '/v1/sprites' && method === 'GET') return json(200, { sprites: [...sprites.values()].map((s) => ({ name: s.name })), has_more: false, next_continuation_token: null, running_limit: 10 });
    if (path === '/v1/sprites' && method === 'POST') {
      const name = String(b.name);
      const no = refuse.get(`create:${name}`);
      if (no) return new Response(no.body, { status: no.status });
      if (sprites.has(name)) return json(409, { error: 'exists' });
      sprites.set(name, make(name, b.labels as string[]));
      return json(201, sprites.get(name));
    }
    if (path === '/v1/oauth/connections' && method === 'GET') {
      return json(200, { connections: [
        { id: 'conn_model_1', provider: 'anthropic', access_policy: { sprite_labels: ['model'] } },
        { id: 'conn_box_1', provider: 'box', access_policy: { sprite_labels: ['line'] } },
      ] });
    }
    if (path === '/v1/service-grants' && method === 'GET') return json(200, { data: grants.filter((g) => g.service_name === query.service_name) });
    if (path === '/v1/service-grants' && method === 'POST') {
      grants.push({ id: String(b.id), service_name: String(b.service_name) });
      return lines({ type: 'grant', id: b.id });
    }
    const grant = /^\/v1\/service-grants\/([a-z.]+)\/([a-z-]+)$/u.exec(path);
    if (grant && method === 'DELETE') {
      grants = grants.filter((g) => !(g.service_name === grant[1] && g.id === grant[2]));
      return json(200, { ok: true });
    }
    const m = /^\/v1\/sprites\/([a-z0-9-]+)(\/.*)?$/u.exec(path);
    if (!m) return json(404, { error: 'not_found' });
    const s = sprites.get(m[1] as string);
    if (!s) return json(404, { error: 'not_found' });
    const rest = m[2] ?? '';
    if (rest === '' && method === 'GET') return json(200, { name: s.name, labels: s.labels, url: s.url, url_settings: s.url_settings, spend_limit: s.spend_limit });
    if (rest === '' && method === 'DELETE') {
      sprites.delete(s.name);
      return new Response(null, { status: 204 });
    }
    if (rest === '' && method === 'PUT') {
      const remove = (b.remove_labels ?? []) as string[];
      const add = (b.add_labels ?? []) as string[];
      s.labels = [...new Set([...s.labels.filter((l) => !remove.includes(l)), ...add])];
      if (b.spend_limit) s.spend_limit = b.spend_limit as FakeSprite['spend_limit'];
      if (b.url_settings) s.url_settings = b.url_settings as FakeSprite['url_settings'];
      return json(200, s);
    }
    if (rest === '/checkpoints' && method === 'GET') return json(200, s.checkpoints);
    if (rest === '/checkpoint' && method === 'POST') {
      s.checkpoints.push({ id: String(b.id), create_time: '2026-12-29T00:00:00Z' });
      return lines({ type: 'info', data: 'saving' }, { type: 'complete', data: String(b.id) });
    }
    if (rest === '/fork' && method === 'POST') {
      const name = String(b.new_sprite_name);
      if (!s.checkpoints.some((c) => c.id === b.id)) return json(404, { error: 'checkpoint_not_found' });
      sprites.set(name, { ...make(name, s.labels), services: { ...s.services }, rules: [...s.rules], checkpoints: [...s.checkpoints] });
      return lines({ type: 'complete', sprite: { name } });
    }
    if (rest === '/exec' && method === 'POST') {
      const no = refuse.get(`exec:${s.name}`);
      if (no) return lines({ type: 'exec', exit_status: 1, stdout: '', stderr: no.body });
      return lines({ type: 'exec_status', status: 'running' }, { type: 'exec', exit_status: 0, stdout: 'ok\n', stderr: '' });
    }
    if (rest === '/fs/write' && method === 'PUT') {
      s.files[String(query.path)] = raw ?? new Uint8Array();
      return json(200, { path: query.path, size: raw?.length ?? 0, mode: '0644' });
    }
    if (rest === '/policy/network' && method === 'GET') return json(200, { rules: s.rules });
    if (rest === '/policy/network' && method === 'POST') {
      s.rules = b.rules as unknown[];
      return json(200, { rules: s.rules });
    }
    const named = /^\/(services|automations)\/([a-z-]+)$/u.exec(rest);
    if (named) {
      const bag = named[1] === 'services' ? s.services : s.automations;
      const key = named[2] as string;
      if (method === 'GET') return key in bag ? json(200, { data: bag[key] }) : json(404, { error: 'not_found' });
      if (method === 'PUT') {
        bag[key] = { name: key, ...b };
        return named[1] === 'services' ? lines({ type: 'complete' }) : json(200, { data: bag[key] });
      }
      if (method === 'DELETE') {
        delete bag[key];
        return new Response(null, { status: 204 });
      }
    }
    return json(404, { error: 'not_found' });
  }

  const record = (call: Call, query: Record<string, string>): Response => {
    const parts = Object.entries(query).map(([k, v]) => `${k}=${v}`);
    const shown = parts.length > 0 ? `${call.path}?${parts.join('&')}` : call.path;
    calls.push({ ...call, path: shown });
    return handle(call.method, call.path, query, call.body, call.raw);
  };

  const transport: Transport = async (method, path, body, opts) => record({ method, path, ...(body !== undefined ? { body } : {}), ...(opts?.raw ? { raw: opts.raw } : {}) }, opts?.query ?? {});

  // The same API behind a fetch, for runs that build their own transport from the token.
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const headers = init.headers as Record<string, string>;
    const isBytes = init.body instanceof Uint8Array;
    return record({
      method: String(init.method), path: u.pathname, auth: headers.Authorization ?? '',
      ...(isBytes ? { raw: init.body as Uint8Array } : typeof init.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {}),
    }, Object.fromEntries(u.searchParams));
  };

  return { sprites, calls, refuse, transport, fetch, grants: () => grants, add: (name: string, labels: string[] = []) => sprites.set(name, make(name, labels)) };
}

const files: SetupFiles = { read: (file) => new TextEncoder().encode(`built ${file}`) };

async function run(argv: string[], deps: SetupDeps): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const code = await runSetup(argv, { files, timezone: 'America/Los_Angeles', env: {}, sleep: async () => {}, out: (line) => out.push(line), ...deps });
  return { code, out };
}

const sent = (calls: Call[]): string[] => calls.map((c) => `${c.method} ${c.path}`);
const changesOf = (calls: Call[]): string[] => sent(calls).filter((line) => !line.startsWith('GET '));
/** The requests a dry run printed, as "METHOD path". */
const printed = (out: string[]): string[] => out.flatMap((line) => {
  const m = / WOULD ([A-Z]+)\s+(\S+)/u.exec(line);
  return m ? [`${m[1]} ${m[2]}`] : [];
});

const w = (sprite: string, path: string): string => `PUT /v1/sprites/${sprite}/fs/write?path=${path}&mkdirParents=true`;
// A fork copies its source's network policy, so a real run reads the guest's policy and has nothing to send.
const guest = (name: string, real: boolean): string[] => [
  `GET /v1/sprites/${name}`, 'POST /v1/sprites/pit-sample/fork',
  `GET /v1/sprites/${name}`, `POST /v1/sprites/${name}/exec`,
  `GET /v1/sprites/${name}`, `PUT /v1/sprites/${name}`,
  `GET /v1/sprites/${name}/policy/network`, ...(real ? [] : [`POST /v1/sprites/${name}/policy/network`]),
];
const AUTOMATIONS = ['night', 'night-again', 'tidy', 'guest-reset', 'timing-sample', 'weekly'];
const TURNS = ['night', 'night-again', 'tidy', 'weekly'];
// The pit service on three labels, then each capability the Line uses, one grant a target label.
const GRANT_SERVICES = [
  ...Array<string>(3).fill('pit'),
  ...['sprite.checkpoint', 'sprite.restore', 'sprite.start', 'sprite.stop'].flatMap((c) => Array<string>(3).fill(c)),
  ...Array<string>(2).fill('sprite.fork'),
  ...Array<string>(3).fill('sprite.destroy'),
];
const GRANT_READS = GRANT_SERVICES.map((service) => `GET /v1/service-grants?service_name=${service}`);
const GRANT_STEP = GRANT_READS.flatMap((read) => [read, 'POST /v1/service-grants']);
const HTTP = 'GET /v1/sprites/line/services/http';
const GOLDEN = 'GET /v1/sprites/pit-sample/checkpoints';

function fullPlan(guests: string[], automations: string[], real = false): string[] {
  return [
    'GET /v1/sprites?max_results=500',
    'GET /v1/oauth/connections',
    'GET /v1/sprites/line', 'POST /v1/sprites',
    'GET /v1/sprites/pit-sample', 'POST /v1/sprites',
    GOLDEN, 'POST /v1/sprites/pit-sample/exec',
    GOLDEN, w('pit-sample', '/opt/sandpit/kit.tgz'),
    GOLDEN, w('pit-sample', '/opt/sandpit/pit.mjs'),
    GOLDEN, 'POST /v1/sprites/pit-sample/exec',
    'GET /v1/sprites/pit-sample/policy/network', 'POST /v1/sprites/pit-sample/policy/network',
    'GET /v1/sprites/pit-sample/services/pit', 'PUT /v1/sprites/pit-sample/services/pit',
    GOLDEN, 'POST /v1/sprites/pit-sample/checkpoint',
    ...GRANT_STEP,
    HTTP, 'POST /v1/sprites/line/exec',
    HTTP, w('line', '/opt/sandpit/line/apps/line/dist/line.mjs'),
    HTTP, w('line', '/opt/sandpit/line/apps/line/dist/cli.mjs'),
    HTTP, w('line', '/opt/sandpit/line/apps/line/web/index.html'),
    HTTP, w('line', '/opt/sandpit/line/apps/line/web/dist/app.js'),
    HTTP, w('line', '/opt/sandpit/line.env'),
    HTTP, 'PUT /v1/sprites/line/services/http',
    'GET /v1/sprites/line', 'PUT /v1/sprites/line',
    ...guests.flatMap((name) => guest(name, real)),
    ...['line', 'pit-sample', ...guests].flatMap((name) => [`GET /v1/sprites/${name}`, `PUT /v1/sprites/${name}`]),
    ...automations.flatMap((name) => [`GET /v1/sprites/line/automations/${name}`, `PUT /v1/sprites/line/automations/${name}`]),
    // verify
    'GET /v1/sprites/line', 'GET /v1/sprites/line', HTTP,
    'GET /v1/sprites/pit-sample', 'GET /v1/sprites/pit-sample', GOLDEN,
    'GET /v1/sprites/pit-sample/services/pit', 'GET /v1/sprites/pit-sample/policy/network',
    ...GRANT_READS,
    ...guests.map((name) => `GET /v1/sprites/${name}`),
    ...automations.map((name) => `GET /v1/sprites/line/automations/${name}`),
  ];
}
const GUESTS = ['guest-1', 'guest-2', 'guest-git'];

describe('setup: dry run', () => {
  it('prints every request in order, sends nothing, and needs no token', async () => {
    const api = fakeApi();
    const { code, out } = await run(['--dry-run'], { transport: api.transport });
    expect(code).toBe(0);
    expect(api.calls).toEqual([]);
    expect(out[0]).toBe('sandpit setup (dry run) alias=sample max-sprites=8 timezone=America/Los_Angeles');
    expect(printed(out)).toEqual(fullPlan(GUESTS, AUTOMATIONS));
    expect(out.at(-1)).toBe('0 calls sent. 11 steps would run.');
    expect(out).toContain(' 3 line-create  WOULD POST   /v1/sprites {"name":"line","labels":["line","model"],"config":{"max_cpus":2,"max_ram_gb":2}}');
    expect(out).toContain(' 5 pit-golden   WOULD PUT    /v1/sprites/pit-sample/fs/write?path=/opt/sandpit/pit.mjs&mkdirParents=true <9 bytes>');
  });

  it('exits 0 with no token and no transport, and says when a bundle is not built', async () => {
    const { code, out } = await run(['--dry-run'], { files: { read: () => null } });
    expect(code).toBe(0);
    expect(out.filter((line) => line.endsWith('<file not built>'))).toHaveLength(6);
    expect(out.some((line) => line.includes('/opt/sandpit/line.env&mkdirParents=true <') && line.endsWith('bytes>'))).toBe(true);
  });

  it('finds the kit tarball that the build packs, so the dry run does not call it missing', async () => {
    const repo = resolve(import.meta.dirname, '..', '..');
    const build = (JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { scripts: { build: string } }).scripts.build;
    expect(build).toContain('scripts/pack-kit.ts');
    // A stand-in for the repository root, holding nothing but the tarball the build's last step packs.
    const root = join(repo, '.sandpit', 'tmp', `setup-kit-${process.pid}`);
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
    try {
      const packed = packKit(join(root, '.sandpit', 'kit'));
      expect(packed.endsWith('.tgz')).toBe(true);
      const { code, out } = await run(['--dry-run'], { files: diskFiles(root) });
      expect(code).toBe(0);
      const kit = out.filter((line) => line.includes('path=/opt/sandpit/kit.tgz&'));
      expect(kit.length).toBeGreaterThan(0);
      for (const line of kit) expect(line).toMatch(/<\d+ bytes>$/u);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 180_000);

  it('prints the steps of --only and --from', async () => {
    const only = await run(['--dry-run', '--only', 'grants'], {});
    expect(printed(only.out)).toEqual(GRANT_STEP);
    expect(only.out.some((line) => line.includes('custom_api') || line.includes('/v1/oauth/connections/'))).toBe(false);
    const from = await run(['--dry-run', '--from', 'automations'], {});
    expect(from.out.at(-1)).toBe('0 calls sent. 2 steps would run.');
  });

  it('refuses flags it does not know', async () => {
    const bad = await run(['--dry-run', '--alias', 'Bad Name'], {});
    expect(bad.code).toBe(1);
    expect((await run(['--bogus'], {})).code).toBe(1);
    expect((await run(['--only', 'nothing'], {})).code).toBe(1);
  });
});

describe('setup: real run against the fake API', () => {
  it('sends the same requests the dry run printed, in the same order', async () => {
    const api = fakeApi();
    const { code, out } = await run([], { transport: api.transport });
    expect(code).toBe(0);
    expect(sent(api.calls)).toEqual(fullPlan(GUESTS, AUTOMATIONS, true));
    expect(out).toContain('11 steps, 57 changes.');
    expect(out).toContain(' 5 pit-golden: done');
    expect([...api.sprites.keys()]).toEqual(['line', 'pit-sample', 'guest-1', 'guest-2', 'guest-git']);
    expect(api.sprites.get('line')?.labels).toEqual(['line', 'model']);
    expect(api.sprites.get('pit-sample')?.labels).toEqual(['pit', 'model']);
    expect(api.sprites.get('guest-git')?.labels).toEqual(['model', 'guest']);
    expect(api.sprites.get('line')?.url_settings.auth).toBe('public');
    for (const name of ['pit-sample', ...GUESTS]) expect(api.sprites.get(name)?.url_settings.auth).not.toBe('public');
    expect(api.grants().map((g) => g.id).slice(0, 3)).toEqual(['sandpit-line-pit', 'sandpit-line-guest', 'sandpit-line-wreck']);
    expect(api.grants().map((g) => `${g.service_name} ${g.id}`).slice(3)).toEqual([
      ...['checkpoint', 'restore', 'start', 'stop'].flatMap((c) => ['pit', 'guest', 'wreck'].map((t) => `sprite.${c} sandpit-line-${c}-${t}`)),
      'sprite.fork sandpit-line-fork-pit', 'sprite.fork sandpit-line-fork-guest',
      'sprite.destroy sandpit-line-destroy-guest', 'sprite.destroy sandpit-line-destroy-wreck', 'sprite.destroy sandpit-line-destroy-spare',
    ]);
    expect(api.sprites.get('line')?.spend_limit.amount_cents).toBe(1500);
    expect(api.sprites.get('guest-1')?.spend_limit.amount_cents).toBe(500);
    for (const name of ['pit-sample', ...GUESTS]) expect(api.sprites.get(name)?.rules.at(-1)).toEqual({ action: 'deny', domain: '*' });
    expect(api.sprites.get('line')?.rules).toEqual([]);
    const env = new TextDecoder().decode(api.sprites.get('line')?.files['/opt/sandpit/line.env']);
    expect(env).toContain("export SANDPIT_ALIAS='sample'");
    expect(env).toContain("export SANDPIT_CONTROL='grants'");
    expect(env).toContain("export SANDPIT_CONN_ANTHROPIC='conn_model_1'");
    expect(env).toContain("export SANDPIT_CONN_BOX='conn_box_1'");
    expect(out.some((line) => line.includes('Deepgram is not connected.'))).toBe(true);
    expect(out.some((line) => line.includes('Pinecone is not connected.'))).toBe(true);
  });

  it('a second run sends reads and nothing else, and says 0 changes', async () => {
    const api = fakeApi();
    await run([], { transport: api.transport });
    api.calls.length = 0;
    const { code, out } = await run([], { transport: api.transport });
    expect(code).toBe(0);
    expect(api.calls.length).toBeGreaterThan(0);
    expect(changesOf(api.calls)).toEqual([]);
    expect(out).toContain('11 steps, 0 changes.');
    expect(out).toContain(' 5 pit-golden: already done');
  });

  it('writes the Line again when a bundle file changed', async () => {
    const api = fakeApi();
    await run([], { transport: api.transport });
    api.calls.length = 0;
    await run([], { transport: api.transport, files: { read: (file) => new TextEncoder().encode(`newer ${file}`) } });
    expect(changesOf(api.calls).filter((line) => line.includes('/sprites/line/')).length).toBe(7);
    expect(changesOf(api.calls).some((line) => line.includes('pit-sample'))).toBe(false);
  });

  it('with --max-sprites 3 makes no guests and four automations', async () => {
    const api = fakeApi();
    const dry = await run(['--dry-run', '--max-sprites', '3'], { transport: api.transport });
    expect(printed(dry.out)).toEqual(fullPlan([], TURNS));
    expect(dry.out.at(-1)).toBe('0 calls sent. 10 steps would run.');
    const { code, out } = await run(['--max-sprites', '3'], { transport: api.transport });
    expect(code).toBe(0);
    expect(sent(api.calls)).toEqual(fullPlan([], TURNS));
    expect([...api.sprites.keys()]).toEqual(['line', 'pit-sample']);
    expect(Object.keys(api.sprites.get('line')?.automations ?? {})).toEqual(TURNS);
    expect(out).toContain('10 steps, 43 changes.');
    expect(new TextDecoder().decode(api.sprites.get('line')?.files['/opt/sandpit/line.env'])).toContain("export SANDPIT_MAX_SPRITES='3'");
  });

  it('puts six automations with their cron lines, timezone and command', async () => {
    const api = fakeApi();
    await run(['--timezone', 'Europe/London'], { transport: api.transport });
    const puts = api.calls.filter((c) => c.method === 'PUT' && c.path.includes('/automations/'));
    expect(puts.map((c) => [c.path.split('/').pop(), (c.body as { when: { expression: string } }).when.expression])).toEqual([
      ['night', '0 2 * * *'], ['night-again', '0 3 * * *'], ['tidy', '30 3 * * *'],
      ['guest-reset', '*/10 * * * *'], ['timing-sample', '0 5 * * *'], ['weekly', '0 6 * * 0'],
    ]);
    for (const put of puts) {
      const body = put.body as { enabled: boolean; when: { type: string; timezone: string }; action: { type: string; argv: string[] } };
      expect(body.enabled).toBe(true);
      expect(body.when).toMatchObject({ type: 'cron', timezone: 'Europe/London' });
      expect(body.action.type).toBe('exec');
      expect(body.action.argv.slice(0, 2)).toEqual(['/bin/sh', '-lc']);
      expect(body.action.argv[2]).toMatch(/^\. \/opt\/sandpit\/line\.env && exec node \/opt\/sandpit\/line\/apps\/line\/dist\/cli\.mjs [a-z-]+$/u);
    }
    expect((puts[3]?.body as { action: { timeout: number; after: string } }).action).toMatchObject({ timeout: 240, after: 'sleep_if_woken' });
    expect((puts[0]?.body as { action: { timeout: number; after: string } }).action).toMatchObject({ timeout: 1200, after: 'sleep' });
  });

  it('stops at a failing step with its name, status and the body\'s opening line', async () => {
    const api = fakeApi();
    api.refuse.set('create:line', { status: 500, body: 'the host is full\nmore detail' });
    const { code, out } = await run([], { transport: api.transport });
    expect(code).toBe(1);
    expect(out).toContain(' 3 line-create: FAILED (500) the host is full');
    expect(sent(api.calls).at(-1)).toBe('POST /v1/sprites');
    expect(api.sprites.size).toBe(0);
  });

  it('stops when the golden command fails on the Sprite', async () => {
    const api = fakeApi();
    api.refuse.set('exec:pit-sample', { status: 200, body: 'npm could not install' });
    const { code, out } = await run([], { transport: api.transport });
    expect(code).toBe(1);
    expect(out.some((line) => line.startsWith(' 5 pit-golden: FAILED (200) the command ended with exit status 1: npm could not install'))).toBe(true);
    expect(api.sprites.get('pit-sample')?.checkpoints).toEqual([]);
  });

  it('a 402 on the pit create exits 2 with the plan message, and --from pit-create finishes later', async () => {
    const api = fakeApi();
    api.refuse.set('create:pit-sample', { status: 402, body: '{"error":"sprite_limit_reached"}' });
    const stopped = await run([], { transport: api.transport });
    expect(stopped.code).toBe(2);
    expect(stopped.out).toContain(' 4 pit-create: FAILED (402) {"error":"sprite_limit_reached"}');
    expect(stopped.out).toContain('Your plan allows 1 Sprites. Run again with --max-sprites 3, or change the plan.');
    expect([...api.sprites.keys()]).toEqual(['line']);

    api.refuse.clear();
    api.calls.length = 0;
    const resumed = await run(['--from', 'pit-create'], { transport: api.transport });
    expect(resumed.code).toBe(0);
    expect(sent(api.calls).slice(0, 4)).toEqual(['GET /v1/sprites?max_results=500', 'GET /v1/oauth/connections', 'GET /v1/sprites/pit-sample', 'POST /v1/sprites']);
    expect(sent(api.calls)).toEqual([...fullPlan(GUESTS, AUTOMATIONS, true).slice(0, 2), ...fullPlan(GUESTS, AUTOMATIONS, true).slice(4)]);
    expect([...api.sprites.keys()]).toEqual(['line', 'pit-sample', 'guest-1', 'guest-2', 'guest-git']);

    api.calls.length = 0;
    const again = await run([], { transport: api.transport });
    expect(changesOf(api.calls)).toEqual([]);
    expect(again.out).toContain('11 steps, 0 changes.');
  });

  it('waits and tries again on a 429', async () => {
    const api = fakeApi();
    let refused = 0;
    const waits: number[] = [];
    const flaky: Transport = async (method, path, body, opts) => {
      if (method === 'POST' && path === '/v1/sprites' && refused < 2) {
        refused += 1;
        return new Response('{"error":"rate_limited"}', { status: 429, headers: { 'retry-after': '3' } });
      }
      return api.transport(method, path, body, opts);
    };
    const { code } = await run(['--only', 'line-create'], { transport: flaky, sleep: async (ms) => { waits.push(ms); } });
    expect(code).toBe(0);
    expect(waits).toEqual([3000, 3000]);
    expect(api.sprites.has('line')).toBe(true);
  });
});

describe('setup: --allow-site', () => {
  it('puts the allow rule before deny-all on the pit and the guest forks, and a later run keeps it', async () => {
    const api = fakeApi();
    await run([], { transport: api.transport });
    api.calls.length = 0;
    const { code, out } = await run(['--allow-site', 'fonts.example.com'], { transport: api.transport });
    expect(code).toBe(0);
    expect(changesOf(api.calls)).toEqual(['pit-sample', ...GUESTS].map((name) => `POST /v1/sprites/${name}/policy/network`));
    for (const name of ['pit-sample', ...GUESTS]) {
      const rules = api.sprites.get(name)?.rules ?? [];
      expect(rules.at(-1)).toEqual({ action: 'deny', domain: '*' });
      expect(rules.at(-2)).toEqual({ action: 'allow', domain: 'fonts.example.com' });
      expect(rules).toHaveLength(5);
    }
    expect(api.sprites.get('line')?.rules).toEqual([]);
    expect(out).toContain('pit-sample: fonts.example.com is now allowed');

    api.calls.length = 0;
    const twice = await run(['--allow-site', 'fonts.example.com'], { transport: api.transport });
    expect(changesOf(api.calls)).toEqual([]);
    expect(twice.out).toContain('pit-sample: fonts.example.com was already allowed');

    api.calls.length = 0;
    await run([], { transport: api.transport });
    expect(changesOf(api.calls)).toEqual([]);
    expect(api.sprites.get('pit-sample')?.rules).toContainEqual({ action: 'allow', domain: 'fonts.example.com' });
  });

  it('leaves out guest forks that do not exist', async () => {
    const api = fakeApi();
    await run(['--max-sprites', '3'], { transport: api.transport });
    api.calls.length = 0;
    await run(['--allow-site', 'fonts.example.com', '--max-sprites', '3'], { transport: api.transport });
    expect(changesOf(api.calls)).toEqual(['POST /v1/sprites/pit-sample/policy/network']);
  });

  it('rejects a bad host and sends nothing', async () => {
    const api = fakeApi();
    for (const host of ['10.0.0.1', 'localhost', 'no-dot', 'a b.example.com', 'https://fonts.example.com', 'fonts.example.com/x']) {
      const { code, out } = await run(['--allow-site', host], { transport: api.transport });
      expect(code).toBe(1);
      expect(out[0]).toContain('not a site name that can be allowed');
    }
    expect(api.calls).toEqual([]);
  });

  it('prints the request in a dry run', async () => {
    const api = fakeApi();
    const { code, out } = await run(['--allow-site', 'fonts.example.com', '--dry-run', '--alias', 'robin'], { transport: api.transport });
    expect(code).toBe(0);
    expect(api.calls).toEqual([]);
    const post = out.find((line) => line.includes('WOULD POST   /v1/sprites/pit-robin/policy/network')) ?? '';
    const body = JSON.parse(post.slice(post.indexOf('{'))) as { rules: unknown[] };
    expect(body.rules.at(-2)).toEqual({ action: 'allow', domain: 'fonts.example.com' });
    expect(body.rules.at(-1)).toEqual({ action: 'deny', domain: '*' });
  });
});

describe('setup: --teardown', () => {
  async function installed() {
    const api = fakeApi();
    await run([], { transport: api.transport });
    for (const name of ['wreck-3', 'pit-sample-b', 'pit-sample-ahead', 'guest-1-b', 'blog-b', 'pit-other', 'pit-other-ahead', 'shop']) api.add(name);
    api.calls.length = 0;
    return api;
  }

  it('removes the automations and destroys guests, wrecks and this family\'s spare machines, nothing else', async () => {
    const api = await installed();
    const { code, out } = await run(['--teardown'], { transport: api.transport });
    expect(code).toBe(0);
    const deletes = changesOf(api.calls);
    expect(deletes.slice(0, 6)).toEqual(AUTOMATIONS.map((name) => `DELETE /v1/sprites/line/automations/${name}`));
    expect(deletes.slice(6).sort()).toEqual(['guest-1', 'guest-1-b', 'guest-2', 'guest-git', 'pit-sample-ahead', 'pit-sample-b', 'wreck-3'].map((name) => `DELETE /v1/sprites/${name}`));
    expect([...api.sprites.keys()].sort()).toEqual(['blog-b', 'line', 'pit-other', 'pit-other-ahead', 'pit-sample', 'shop']);
    expect(api.sprites.get('line')?.automations).toEqual({});
    expect(api.grants()).toHaveLength(20);
    expect(out.at(-1)).toContain('Removed. Still yours to remove');
  });

  it('refuses --all without the alias typed again, and sends nothing', async () => {
    const api = await installed();
    for (const argv of [['--teardown', '--all'], ['--teardown', '--all', '--confirm', 'other'], ['--teardown', '--all', '--confirm', 'sample', '--alias', 'robin']]) {
      const { code, out } = await run(argv, { transport: api.transport });
      expect(code).toBe(1);
      expect(out[0]).toContain('Nothing was removed.');
    }
    expect(api.calls).toEqual([]);
    expect(api.sprites.has('pit-sample')).toBe(true);
  });

  it('with --all and the alias typed again also destroys the pit and the Line, last', async () => {
    const api = await installed();
    const { code } = await run(['--teardown', '--all', '--confirm', 'sample'], { transport: api.transport });
    expect(code).toBe(0);
    expect(changesOf(api.calls).slice(-2)).toEqual(['DELETE /v1/sprites/pit-sample', 'DELETE /v1/sprites/line']);
    expect([...api.sprites.keys()].sort()).toEqual(['blog-b', 'pit-other', 'pit-other-ahead', 'shop']);
    expect(api.grants()).toEqual([]);
  });

  it('prints the plan in a dry run', async () => {
    const api = await installed();
    const { code, out } = await run(['--teardown', '--dry-run'], { transport: api.transport });
    expect(code).toBe(0);
    expect(api.calls).toEqual([]);
    expect(out.some((line) => line.includes('DELETE /v1/sprites/{guest-*,wreck-*,pit-sample-b,pit-sample-ahead}'))).toBe(true);
    expect(out.some((line) => line.endsWith('/v1/sprites/line') || line.endsWith('/v1/sprites/pit-sample'))).toBe(false);
  });
});

describe('setup: the organisation token', () => {
  const env = { SPRITES_TOKEN: TOKEN };
  const holdsToken = (value: unknown): boolean => {
    if (value instanceof Uint8Array) return new TextDecoder().decode(value).includes(TOKEN);
    return value !== undefined && JSON.stringify(value).includes(TOKEN);
  };

  it('is in no printed line and no request body, file or command', async () => {
    const api = fakeApi();
    const out: string[] = [];
    out.push(...(await run(['--dry-run'], { transport: api.transport, env })).out);
    out.push(...(await run([], { transport: api.transport, env })).out);
    out.push(...(await run(['--allow-site', 'fonts.example.com'], { transport: api.transport, env })).out);
    out.push(...(await run(['--teardown', '--dry-run'], { transport: api.transport, env })).out);
    out.push(...(await run(['--teardown', '--all', '--confirm', 'sample'], { transport: api.transport, env })).out);
    expect(out.length).toBeGreaterThan(100);
    expect(out.filter((line) => line.includes(TOKEN))).toEqual([]);
    expect(api.calls.filter((c) => c.path.includes(TOKEN) || holdsToken(c.body) || holdsToken(c.raw))).toEqual([]);
    expect(api.calls.filter((c) => c.path.endsWith('/exec')).length).toBe(6);
    expect(api.calls.filter((c) => c.path.includes('/fs/write')).length).toBe(7);
  });

  it('is cut out of an answer that echoes it', async () => {
    const api = fakeApi();
    api.refuse.set('create:line', { status: 401, body: `bad token ${TOKEN}` });
    const { code, out } = await run([], { transport: api.transport, env });
    expect(code).toBe(1);
    expect(out).toContain(' 3 line-create: FAILED (401) bad token <redacted>');
    expect(out.some((line) => line.includes(TOKEN))).toBe(false);
  });

  it('goes into the Authorization header and nowhere else when setup builds its own transport', async () => {
    const api = fakeApi();
    const urls: string[] = [];
    const versions: string[] = [];
    const fetch = async (url: string, init: RequestInit): Promise<Response> => {
      urls.push(url);
      versions.push((init.headers as Record<string, string>)['Sprites-Api-Version'] ?? '');
      return api.fetch(url, init);
    };
    const { code, out } = await run([], { fetch, env });
    expect(code).toBe(0);
    expect(sent(api.calls)).toEqual(fullPlan(GUESTS, AUTOMATIONS, true));
    expect(api.calls.every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(urls.every((url) => url.startsWith('https://api.sprites.dev/v1/') && !url.includes(TOKEN))).toBe(true);
    expect(new Set(versions)).toEqual(new Set(['2026-12-01']));
    expect(api.calls.filter((c) => holdsToken(c.body) || holdsToken(c.raw))).toEqual([]);
    expect(out.some((line) => line.includes(TOKEN))).toBe(false);
  });

  it('a real run with no token stops with exit 1 and names the variable', async () => {
    let fetched = 0;
    const { code, out } = await run([], { fetch: async () => { fetched += 1; return new Response('{}'); } });
    expect(code).toBe(1);
    expect(out[0]).toContain('SPRITES_TOKEN is not set');
    expect(fetched).toBe(0);
  });
});
