// pnpm setup:sprites: makes the Sprites, labels, service and capability grants, network policy, spend limits and automations
// for one family, from the plan in packages/core/src/platform.ts. A dry run prints that plan and sends nothing.
// The organisation token is read from the environment, goes into the Authorization header and nowhere else.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  AUTOMATION_NAMES, GRANTS, LINE_SPRITE, SETUP_FILES, STEP_NAMES,
  allowSiteCommand, egressRules, grantDeletePath, lineEnv, parseSetupArgs, plan, planLimitMessage, readConnectors, redact, satisfied, selectSteps,
  spriteNames, teardownTargets, withAllowedHost,
} from '../packages/core/src/platform.js';
import type { PlanInput, SetupFile, SetupFlags, SetupRequest, SetupStep } from '../packages/core/src/platform.js';
import { directTransport } from '../packages/drivers/src/sprites-api/transport.js';
import type { Transport } from '../packages/drivers/src/sprites-api/transport.js';

export interface SetupFiles {
  /** The bytes of a built file on the laptop, or null when it is not built. */
  read(file: SetupFile): Uint8Array | null;
}

export interface SetupDeps {
  /** Sends the requests. Default: the Sprites API with SPRITES_TOKEN from `env`. */
  transport?: Transport;
  env?: Record<string, string | undefined>;
  /** Gets every printed line. Default: standard output. */
  out?: (line: string) => void;
  files?: SetupFiles;
  /** Used by the default transport. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  /** The laptop's IANA timezone. Default: read from the system. */
  timezone?: string;
}

const USAGE = [
  'pnpm setup:sprites [flags]',
  '  --alias <alias>        the child\'s alias (default sample)',
  '  --timezone <iana>      for the automations (default: this laptop\'s)',
  '  --max-sprites <n>      3 switches on turn-taking (default 8)',
  '  --spend k=v,...        monthly limits in cents (default line=1500,pit=1000,guest=500,wreck=300)',
  '  --dry-run              print every request, send nothing',
  `  --only <step>          run one step: ${STEP_NAMES.join(', ')}`,
  '  --from <step>          run that step and every later one',
  '  --allow-site <host>    add one allowed site to the pit and the guest forks',
  '  --teardown             remove the automations, guests, wrecks and spare machines',
  '  --teardown --all --confirm <alias>   also destroy the pit and the Line',
  'The organisation token is read from SPRITES_TOKEN in this shell. Setup does not read .env files.',
];

const repoDir = fileURLToPath(new URL('..', import.meta.url));

/** The built files as they are on disk under `root` (default: the repository). */
export function diskFiles(root: string = repoDir): SetupFiles {
  return {
    read(file) {
      let path = join(root, SETUP_FILES[file].local);
      if (file === 'kit') {
        if (!existsSync(path)) return null;
        const packed = readdirSync(path).filter((name) => name.endsWith('.tgz')).map((name) => join(path, name));
        packed.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
        if (packed[0] === undefined) return null;
        path = packed[0];
      }
      return existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
    },
  };
}

class Failure extends Error {
  constructor(readonly status: number, readonly detail: string) {
    super(detail);
  }
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

function events(text: string): Json[] {
  const out: Json[] = [];
  for (const line of text.split('\n')) {
    const value = line.trim() ? parseJson(line) : null;
    if (isObject(value)) out.push(value);
  }
  return out;
}

const code = (status: number): string => (status > 0 ? ` (${status})` : '');
const firstLine = (text: string): string => (text.trim().split('\n')[0] ?? '').slice(0, 300);
const lastLine = (text: string): string => (text.trim().split('\n').pop() ?? '').slice(0, 300);

function fullPath(path: string, query?: Record<string, string>): string {
  const parts = Object.entries(query ?? {}).map(([k, v]) => `${k}=${v}`);
  return parts.length > 0 ? `${path}?${parts.join('&')}` : path;
}

/** A digest of what the Line is given, so a later run can tell whether the Line already holds it. */
function lineDigest(files: SetupFiles, envText: string): string {
  const hash = createHash('sha256');
  for (const file of ['line', 'cli', 'index', 'app'] as const) {
    const bytes = files.read(file);
    if (bytes === null) return 'not-built';
    hash.update(`${file}:${bytes.length}:`).update(bytes);
  }
  return hash.update(envText).digest('hex').slice(0, 32);
}

function planFor(input: PlanInput, files: SetupFiles): SetupStep[] {
  return plan({ ...input, lineDigest: lineDigest(files, lineEnv(input)) });
}

/** Runs setup. Returns the exit code: 0 done, 1 refused or failed, 2 the plan's Sprite count was reached. */
export async function runSetup(argv: string[], deps: SetupDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const token = env.SPRITES_TOKEN ?? '';
  const secrets = token ? [token] : [];
  const write = deps.out ?? ((line: string) => { process.stdout.write(`${line}\n`); });
  const say = (line: string): void => write(redact(line, secrets));
  const files = deps.files ?? diskFiles();
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }));
  const laptopZone = deps.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';

  const parsed = parseSetupArgs(argv, laptopZone);
  if (!parsed.ok) {
    say(parsed.error);
    return 1;
  }
  const flags = parsed.flags;
  if (flags.help) {
    for (const line of USAGE) say(line);
    return 0;
  }
  const input: PlanInput = { alias: flags.alias, timezone: flags.timezone, maxSprites: flags.maxSprites, spend: flags.spend };
  const names = spriteNames(flags.alias, flags.maxSprites);
  const guestNames = spriteNames(flags.alias, 8).guests;

  // ---------- dry runs: print, send nothing ----------

  const would = (n: string, step: string, method: string, path: string, body = ''): void => {
    say(`${n.padStart(2)} ${step.padEnd(12)} WOULD ${method.padEnd(6)} ${path}${body ? ` ${body}` : ''}`);
  };
  const bodyText = (req: SetupRequest): string => {
    if (req.file !== undefined) {
      const bytes = files.read(req.file);
      return bytes === null ? '<file not built>' : `<${bytes.length} bytes>`;
    }
    if (req.text !== undefined) return `<${Buffer.byteLength(req.text)} bytes>`;
    return req.body === undefined ? '' : JSON.stringify(redact(req.body, secrets));
  };

  if (flags.dryRun) {
    if (flags.teardown) {
      say(`sandpit teardown (dry run) alias=${flags.alias}`);
      for (const name of AUTOMATION_NAMES) {
        would('', 'automations', 'GET', `/v1/sprites/${LINE_SPRITE}/automations/${name}`);
        would('', 'automations', 'DELETE', `/v1/sprites/${LINE_SPRITE}/automations/${name}`);
      }
      would('', 'sprites', 'GET', '/v1/sprites?max_results=500');
      would('', 'sprites', 'DELETE', `/v1/sprites/{guest-*,wreck-*,${names.spare},${names.ahead}}`);
      if (flags.all) {
        for (const service of new Set(GRANTS.map((g) => g.service))) {
          would('', 'grants', 'GET', `/v1/service-grants?service_name=${service}`);
          for (const g of GRANTS.filter((x) => x.service === service)) would('', 'grants', 'DELETE', grantDeletePath(g));
        }
        would('', 'sprites', 'DELETE', `/v1/sprites/${names.pit}`);
        would('', 'sprites', 'DELETE', `/v1/sprites/${LINE_SPRITE}`);
      }
      say('0 calls sent.');
      return 0;
    }
    if (flags.allowSite !== undefined) {
      say(`sandpit allow-site (dry run) alias=${flags.alias} site=${flags.allowSite}`);
      const rules = JSON.stringify({ rules: egressRules([flags.allowSite]) });
      would('', 'allow-site', 'GET', `/v1/sprites/${names.pit}/policy/network`);
      would('', 'allow-site', 'POST', `/v1/sprites/${names.pit}/policy/network`, rules);
      for (const guest of guestNames) {
        would('', 'allow-site', 'GET', `/v1/sprites/${guest}`);
        would('', 'allow-site', 'GET', `/v1/sprites/${guest}/policy/network`);
        would('', 'allow-site', 'POST', `/v1/sprites/${guest}/policy/network`, rules);
      }
      say('A real run sends each Sprite its current rules with the allow rule put before the deny-all rule. A guest fork that does not exist is left out.');
      say('0 calls sent.');
      return 0;
    }
    const steps = selectSteps(planFor(input, files), flags);
    say(`sandpit setup (dry run) alias=${flags.alias} max-sprites=${flags.maxSprites} timezone=${flags.timezone}`);
    say('A GET before a change is its check: when the answer shows the change is already made, the change is skipped.');
    for (const step of steps) {
      for (const req of step.requests) {
        if (req.check) would(String(step.n), step.name, 'GET', fullPath(req.check.path, req.check.query));
        would(String(step.n), step.name, req.method, fullPath(req.path, req.query), bodyText(req));
      }
    }
    say(`0 calls sent. ${steps.length} steps would run.`);
    return 0;
  }

  // ---------- real runs ----------

  let transport = deps.transport;
  if (!transport) {
    if (!token) {
      say('SPRITES_TOKEN is not set. Setup needs your Fly organisation token in this shell and does not read .env files.');
      say('Export it, then run again: export SPRITES_TOKEN=<your token>   (or try --dry-run, which needs no token)');
      return 1;
    }
    transport = directTransport(deps.fetch ? { token, fetch: deps.fetch } : { token });
  }
  const sender = transport;
  let changes = 0;

  // Sends one request. A 429 waits as long as the answer says; a busy 503 waits 2 seconds; five tries each.
  async function send(method: string, path: string, opts: { body?: unknown; raw?: Uint8Array; query?: Record<string, string> } = {}): Promise<{ status: number; text: string; json: unknown }> {
    for (let attempt = 0; ; attempt += 1) {
      const transportOpts = { ...(opts.raw ? { raw: opts.raw } : {}), ...(opts.query ? { query: opts.query } : {}) };
      const res = await sender(method, path, opts.raw ? undefined : opts.body, transportOpts);
      const text = await res.text().catch(() => '');
      if ((res.status === 429 || res.status === 503) && attempt < 5) {
        const asked = Number(res.headers.get('retry-after'));
        await sleep(res.status === 429 ? Math.min(Math.max(Number.isFinite(asked) ? asked : 2, 1), 60) * 1000 : 2000);
        continue;
      }
      if (method !== 'GET') changes += 1;
      return { status: res.status, text, json: parseJson(text) };
    }
  }

  const ok = (status: number): boolean => status >= 200 && status <= 299;

  async function change(method: string, path: string, opts: { body?: unknown; raw?: Uint8Array; query?: Record<string, string>; exec?: boolean } = {}): Promise<void> {
    const res = await send(method, path, opts);
    if (!ok(res.status)) throw new Failure(res.status, firstLine(res.text));
    // Some answers are a stream of JSON lines that can end in an error after a 200.
    const stream = events(res.text);
    const error = stream.find((e) => e.type === 'error');
    if (error) {
      const nested = isObject(error.error) ? error.error : error;
      throw new Failure(res.status, String(nested.message ?? nested.code ?? error.error ?? 'error').slice(0, 300));
    }
    if (opts.exec) {
      const done = stream.find((e) => e.type === 'exec');
      const code = typeof done?.exit_status === 'number' ? done.exit_status : -1;
      if (code !== 0) throw new Failure(res.status, `the command ended with exit status ${code}: ${lastLine(`${String(done?.stdout ?? '')}\n${String(done?.stderr ?? '')}`)}`);
    }
  }

  try {
    if (flags.teardown) return await teardown();
    if (flags.allowSite !== undefined) return await allowSite(flags.allowSite);
    return await setup();
  } catch (err) {
    if (err instanceof Failure) {
      say(`FAILED${code(err.status)} ${err.detail}`);
      return 1;
    }
    say(`FAILED: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }

  // ---------- set up ----------

  async function setup(): Promise<number> {
    say(`Setting up Sandpit for alias ${flags.alias} on your Fly organisation.`);
    let steps = planFor(input, files);
    const selected = new Set(selectSteps(steps, flags).map((s) => s.name));
    // The two opening reads always run: later steps need the Sprite count and the connection ids.
    selected.add('preflight');
    selected.add('connectors');
    let sprites = 0;
    let ran = 0;
    let lineUrl = '';

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i] as SetupStep;
      if (!selected.has(step.name)) continue;
      ran += 1;
      const before = changes;
      let note = '';
      let failedChecks = 0;
      try {
        for (const req of step.requests) {
          if (req.method === 'GET') {
            const res = await send('GET', req.path, req.query ? { query: req.query } : {});
            if (req.expect) {
              const pass = satisfied(req.expect, res.status, res.json);
              if (!pass) failedChecks += 1;
              say(`   ${pass ? 'ok     ' : 'missing'}  ${req.label ?? req.path}`);
              if (req.path === `/v1/sprites/${LINE_SPRITE}` && isObject(res.json) && typeof res.json.url === 'string') lineUrl = res.json.url;
              continue;
            }
            if (!ok(res.status)) throw new Failure(res.status, firstLine(res.text));
            if (step.name === 'preflight') {
              const list = isObject(res.json) && Array.isArray(res.json.sprites) ? res.json.sprites : [];
              sprites = list.length;
              note = ` (the token works; ${sprites} Sprites in the organisation)`;
            }
            if (step.name === 'connectors') {
              const report = readConnectors(res.json);
              for (const line of report.lines) say(`   ${line}`);
              input.connections = report.connections;
              steps = planFor(input, files);
            }
            continue;
          }
          if (req.check) {
            const seen = await send('GET', req.check.path, req.check.query ? { query: req.check.query } : {});
            if (satisfied(req.check, seen.status, seen.json)) continue;
          }
          let raw: Uint8Array | undefined;
          if (req.file !== undefined) {
            const bytes = files.read(req.file);
            if (bytes === null) throw new Failure(0, `${SETUP_FILES[req.file].local} is not built. Run: ${SETUP_FILES[req.file].build}`);
            raw = bytes;
          } else if (req.text !== undefined) {
            raw = new TextEncoder().encode(req.text);
          }
          await change(req.method, req.path, { ...(raw ? { raw } : { body: req.body }), ...(req.query ? { query: req.query } : {}), ...(req.exec ? { exec: true } : {}) });
          if (req.method === 'POST' && (req.path === '/v1/sprites' || req.path.endsWith('/fork'))) sprites += 1;
        }
      } catch (err) {
        if (!(err instanceof Failure)) throw err;
        say(`${String(step.n).padStart(2)} ${step.name}: FAILED${code(err.status)} ${err.detail}`);
        if (err.status === 402) {
          say(planLimitMessage(sprites));
          return 2;
        }
        say(`Nothing later was sent. When that is put right, carry on with: pnpm setup:sprites --from ${step.name} --alias ${flags.alias}`);
        return 1;
      }
      if (failedChecks > 0) {
        say(`${String(step.n).padStart(2)} ${step.name}: ${failedChecks} of ${step.requests.length} checks did not pass`);
        say(`${ran} steps, ${changes} changes.`);
        return 1;
      }
      say(`${String(step.n).padStart(2)} ${step.name}: ${changes > before ? 'done' : step.requests.some((r) => r.method !== 'GET') ? 'already done' : 'done'}${note}`);
    }

    say(`${ran} steps, ${changes} changes.`);
    if (selected.has('verify')) {
      say('Sandpit is set up.');
      if (lineUrl) say(`Child's page: ${lineUrl}`);
      const dollars = (cents: number): string => `$${(cents / 100).toFixed(2).replace(/\.00$/u, '')}`;
      say(`Monthly spend limits: line ${dollars(flags.spend.line)}, game computer ${dollars(flags.spend.pit)}, each guest computer ${dollars(flags.spend.guest)}.`);
    }
    return 0;
  }

  // ---------- allow one more site ----------

  async function allowSite(host: string): Promise<number> {
    const targets = [names.pit];
    for (const guest of guestNames) {
      const seen = await send('GET', `/v1/sprites/${guest}`);
      if (seen.status === 200) targets.push(guest);
    }
    for (const name of targets) {
      const path = `/v1/sprites/${name}/policy/network`;
      const now = await send('GET', path);
      if (!ok(now.status)) throw new Failure(now.status, `${name}: ${firstLine(now.text)}`);
      const current = isObject(now.json) && Array.isArray(now.json.rules) ? now.json.rules : [];
      const next = withAllowedHost(current, host);
      if (!next.changed) {
        say(`${name}: ${host} was already allowed`);
        continue;
      }
      await change('POST', path, { body: { rules: next.rules } });
      say(`${name}: ${host} is now allowed`);
    }
    say(`${changes} changes. The same step again: ${allowSiteCommand(host, flags.alias)}`);
    return 0;
  }

  // ---------- tear down ----------

  async function teardown(): Promise<number> {
    for (const name of AUTOMATION_NAMES) {
      const path = `/v1/sprites/${LINE_SPRITE}/automations/${name}`;
      const seen = await send('GET', path);
      if (seen.status !== 200) continue;
      await change('DELETE', path);
      say(`automation ${name}: removed`);
    }
    const all: string[] = [];
    let page: string | null = null;
    for (let i = 0; i < 20; i += 1) {
      const query: Record<string, string> = { max_results: '500', ...(page ? { continuation_token: page } : {}) };
      const res = await send('GET', '/v1/sprites', { query });
      if (!ok(res.status)) throw new Failure(res.status, firstLine(res.text));
      const body = isObject(res.json) ? res.json : {};
      for (const row of Array.isArray(body.sprites) ? body.sprites : []) {
        if (isObject(row) && typeof row.name === 'string') all.push(row.name);
      }
      page = body.has_more === true && typeof body.next_continuation_token === 'string' ? body.next_continuation_token : null;
      if (page === null) break;
    }
    const targets = teardownTargets(all, flags.alias, flags.all);
    const spares = targets.filter((n) => n !== names.pit && n !== LINE_SPRITE);
    for (const name of spares) {
      await change('DELETE', `/v1/sprites/${name}`);
      say(`${name}: destroyed`);
    }
    if (flags.all) {
      for (const service of new Set(GRANTS.map((g) => g.service))) {
        const listed = await send('GET', '/v1/service-grants', { query: { service_name: service } });
        for (const g of GRANTS.filter((x) => x.service === service)) {
          if (!satisfied({ path: '/v1/service-grants', skipWhen: 'has-grant', want: g.id }, listed.status, listed.json)) continue;
          // The path of a grant's delete call is to confirm on a real Sprite.
          await change('DELETE', grantDeletePath(g));
          say(`grant ${g.id}: removed`);
        }
      }
      for (const name of targets.filter((n) => n === names.pit || n === LINE_SPRITE)) {
        await change('DELETE', `/v1/sprites/${name}`);
        say(`${name}: destroyed`);
      }
    } else {
      say(`Kept: ${LINE_SPRITE} and ${names.pit}. To destroy them too: pnpm setup:sprites --teardown --all --confirm ${flags.alias} --alias ${flags.alias}`);
    }
    say('Removed. Still yours to remove: the Box folder Sandpit, the Pinecone index sandpit-dots, and the connectors in the Fly dashboard.');
    return 0;
  }
}

export type { SetupFlags };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runSetup(process.argv.slice(2));
}
