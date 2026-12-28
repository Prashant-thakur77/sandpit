// The platform set-up for one family, as plain decisions: which Sprites exist, what each may reach,
// which requests setup sends and in what order, and which read lets a request be skipped.
// scripts/setup.ts prints this plan in a dry run and sends it in a real run.
// Source: hackathon/specs/platform.md, contracts sections 2, 4 and 13, night-shift.md section 2.1.
import { turnTaking } from './plan.js';
import { setRoleCommand } from './scripted.js';

export const LINE_SPRITE = 'line';
export const SANDPIT_DIR = '/opt/sandpit';
export const KIT_TGZ = `${SANDPIT_DIR}/kit.tgz`;
export const PIT_MJS = `${SANDPIT_DIR}/pit.mjs`;
export const LINE_APP_DIR = `${SANDPIT_DIR}/line`;
export const LINE_ENV = `${SANDPIT_DIR}/line.env`;
export const LINE_DATA = `${SANDPIT_DIR}/data`;
export const LINE_MJS = `${LINE_APP_DIR}/apps/line/dist/line.mjs`;
export const LINE_CLI = `${LINE_APP_DIR}/apps/line/dist/cli.mjs`;
export const SERVICE_PORT = 8080;
export const GOLDEN = 'golden';

export const STEP_NAMES = [
  'preflight', 'connectors', 'line-create', 'pit-create', 'pit-golden', 'grants', 'line-app', 'guests', 'spend', 'automations', 'verify',
] as const;
export type StepName = (typeof STEP_NAMES)[number];

/** A file on the laptop that setup writes to a Sprite. */
export type SetupFile = 'kit' | 'pit' | 'line' | 'cli' | 'index' | 'app';

/** Where each file is on the laptop (from the repo root) and where it goes on a Sprite. `kit` is the newest tarball in the folder. */
export const SETUP_FILES: Record<SetupFile, { local: string; remote: string; build: string }> = {
  kit: { local: '.sandpit/kit', remote: KIT_TGZ, build: 'pnpm --filter @sandpit/kit pack --pack-destination .sandpit/kit' },
  pit: { local: 'apps/pit/dist/pit.mjs', remote: PIT_MJS, build: 'pnpm --filter @sandpit/pit build' },
  line: { local: 'apps/line/dist/line.mjs', remote: LINE_MJS, build: 'pnpm --filter @sandpit/line build' },
  cli: { local: 'apps/line/dist/cli.mjs', remote: LINE_CLI, build: 'pnpm --filter @sandpit/line build' },
  index: { local: 'apps/line/web/index.html', remote: `${LINE_APP_DIR}/apps/line/web/index.html`, build: 'pnpm --filter @sandpit/line build' },
  app: { local: 'apps/line/web/dist/app.js', remote: `${LINE_APP_DIR}/apps/line/web/dist/app.js`, build: 'pnpm --filter @sandpit/line build' },
};

export type SkipWhen = 'exists' | 'has-checkpoint' | 'has-grant' | 'matches' | 'lacks' | 'has-rules' | 'has-labels';

/** A read that decides whether a change is already made. `satisfied` gives the answer. */
export interface SetupCheck {
  path: string;
  query?: Record<string, string>;
  skipWhen: SkipWhen;
  want?: unknown;
}

export interface SetupRequest {
  step: StepName;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  query?: Record<string, string>;
  /** A JSON body. */
  body?: unknown;
  /** The body is the bytes of this laptop file. */
  file?: SetupFile;
  /** The body is the bytes of this text. */
  text?: string;
  /** The answer is a command's result; a non-zero exit status is a failure. */
  exec?: boolean;
  /** The read sent before this request; when it is satisfied the request is skipped. */
  check?: SetupCheck;
  /** For a read in the verify step: what the answer must show, and the words for the table. */
  expect?: SetupCheck;
  label?: string;
}

export interface SetupStep {
  n: number;
  name: StepName;
  requests: SetupRequest[];
}

export interface SpendLimits { line: number; pit: number; guest: number; wreck: number }
export const DEFAULT_SPEND: SpendLimits = { line: 1500, pit: 1000, guest: 500, wreck: 300 };

export interface PlanInput {
  alias: string;
  timezone: string;
  maxSprites: number;
  spend?: SpendLimits;
  /** Connection ids found by the connectors step, by provider. Never a key or a token. */
  connections?: Partial<Record<ConnectorName, string>>;
  /** A digest of the Line's bundle files, so a run can tell whether the Line already holds them. */
  lineDigest?: string;
}

// ---------- names ----------

const SETUP_ALIAS = /^[a-z][a-z0-9]{1,19}$/u;

/** An alias setup accepts: 2 to 20 of a-z and 0-9, starting with a letter. */
export function validSetupAlias(alias: string): boolean {
  return typeof alias === 'string' && SETUP_ALIAS.test(alias);
}

export interface SpriteNames { line: string; pit: string; spare: string; ahead: string; guests: string[] }

/** Every Sprite name of one family. In turn-taking mode there are no standing guest forks. */
export function spriteNames(alias: string, maxSprites: number): SpriteNames {
  const pit = `pit-${alias}`;
  return {
    line: LINE_SPRITE,
    pit,
    spare: `${pit}-b`,
    ahead: `${pit}-ahead`,
    guests: turnTaking(maxSprites) ? [] : ['guest-1', 'guest-2', 'guest-git'],
  };
}

// ---------- allowed sites ----------

const HOST_CHARS = /^[a-z0-9.-]+$/u;

/** A host name a grown-up may allow: letters, digits, dots and hyphens, with a dot, at most 253 chars, not an IP address, not localhost. */
export function validHost(host: string): boolean {
  if (typeof host !== 'string' || host.length === 0 || host.length > 253) return false;
  const h = host.toLowerCase();
  if (!HOST_CHARS.test(h) || !h.includes('.')) return false;
  const labels = h.split('.');
  if (labels.some((l) => l.length === 0 || l.length > 63 || l.startsWith('-') || l.endsWith('-'))) return false;
  const last = labels[labels.length - 1] as string;
  // A name whose last part is a number is an IP address or is read as one.
  if (/^[0-9]+$/u.test(last) || /^0x[0-9a-f]+$/u.test(last)) return false;
  if (last === 'localhost') return false;
  return true;
}

export interface EgressRule { include?: string; action?: 'allow' | 'deny'; domain?: string; [key: string]: unknown }

export const DENY_ALL: EgressRule = { action: 'deny', domain: '*' };

/**
 * The network policy of a pit, guest or wreck Sprite: package registries and the gateway, then any
 * extra allowed hosts, then deny everything else. Throws for a host `validHost` refuses.
 * The preset name and the spellings of `include` and `action` are to confirm on a real Sprite.
 */
export function egressRules(extraHosts: readonly string[]): EgressRule[] {
  const base: EgressRule[] = [
    { include: 'package-registries' },
    { action: 'allow', domain: 'registry.npmjs.org' },
    { action: 'allow', domain: 'sprite.internal' },
  ];
  const seen = new Set(base.map((r) => r.domain));
  for (const raw of extraHosts) {
    if (!validHost(raw)) throw new Error(`not a host name that can be allowed: ${String(raw).slice(0, 80)}`);
    const host = raw.toLowerCase();
    if (seen.has(host)) continue;
    seen.add(host);
    base.push({ action: 'allow', domain: host });
  }
  return [...base, { ...DENY_ALL }];
}

function isDenyAll(rule: unknown): boolean {
  return isObject(rule) && rule.action === 'deny' && rule.domain === '*';
}

/**
 * The rules a Sprite has now, with one more allowed host put before the deny-all rule (which stays last).
 * With no rules yet it gives the standard policy plus the host. `changed` is false when the host is already allowed.
 */
export function withAllowedHost(current: readonly unknown[], host: string): { rules: EgressRule[]; changed: boolean } {
  if (!validHost(host)) throw new Error(`not a host name that can be allowed: ${String(host).slice(0, 80)}`);
  const h = host.toLowerCase();
  const rules = current.filter(isObject) as EgressRule[];
  if (rules.length === 0) return { rules: egressRules([h]), changed: true };
  const kept = rules.filter((r) => !isDenyAll(r));
  const hadDeny = kept.length !== rules.length && isDenyAll(rules[rules.length - 1]);
  const has = kept.some((r) => r.action === 'allow' && r.domain === h);
  const next = [...kept, ...(has ? [] : [{ action: 'allow', domain: h } as EgressRule]), { ...DENY_ALL }];
  return { rules: next, changed: !has || !hadDeny };
}

// ---------- automations ----------

export interface AutomationSpec {
  name: string;
  body: {
    enabled: true;
    when: { type: 'cron'; expression: string; timezone: string };
    action: { type: 'exec'; timeout: number; after: 'sleep' | 'sleep_if_woken'; argv: string[] };
  };
}

export const AUTOMATION_NAMES = ['night', 'night-again', 'tidy', 'guest-reset', 'timing-sample', 'weekly'] as const;

const AUTOMATIONS: readonly { name: (typeof AUTOMATION_NAMES)[number]; cron: string; job: string; timeout: number; after: 'sleep' | 'sleep_if_woken'; standing: boolean }[] = [
  { name: 'night', cron: '0 2 * * *', job: 'night', timeout: 1200, after: 'sleep', standing: false },
  { name: 'night-again', cron: '0 3 * * *', job: 'night', timeout: 1200, after: 'sleep', standing: false },
  { name: 'tidy', cron: '30 3 * * *', job: 'tidy', timeout: 1800, after: 'sleep', standing: false },
  { name: 'guest-reset', cron: '*/10 * * * *', job: 'guest-reset', timeout: 240, after: 'sleep_if_woken', standing: true },
  { name: 'timing-sample', cron: '0 5 * * *', job: 'timing-sample', timeout: 600, after: 'sleep', standing: true },
  { name: 'weekly', cron: '0 6 * * 0', job: 'weekly', timeout: 900, after: 'sleep', standing: false },
];

/** The command an automation runs on the Line: the settings file, then one job of the Line's command. */
export function automationCommand(job: string): string[] {
  return ['/bin/sh', '-lc', `. ${LINE_ENV} && exec node ${LINE_CLI} ${job}`];
}

/**
 * The automations on the Line. Six with standing guest forks; in turn-taking mode the guest and
 * timing ones are left out. The enum spellings (`cron`, `exec`, `sleep`) are to confirm on a real Sprite.
 */
export function automationSpecs(timezone: string, maxSprites: number): AutomationSpec[] {
  const turns = turnTaking(maxSprites);
  return AUTOMATIONS.filter((a) => !(turns && a.standing)).map((a) => ({
    name: a.name,
    body: {
      enabled: true,
      when: { type: 'cron', expression: a.cron, timezone },
      action: { type: 'exec', timeout: a.timeout, after: a.after, argv: automationCommand(a.job) },
    },
  }));
}

// ---------- teardown ----------

/**
 * The Sprites a teardown destroys, in order. Without `all`: guests, wrecks and this family's spare
 * machines. With `all`, the child's pit and the Line come last. Any other name is never touched.
 */
export function teardownTargets(names: readonly string[], alias: string, all: boolean): string[] {
  const pit = `pit-${alias}`;
  const own = [...new Set(names)];
  const spare = own.filter((n) => n !== pit && n !== LINE_SPRITE && (n.startsWith('guest-') || n.startsWith('wreck-') || n === `${pit}-b` || n === `${pit}-ahead`));
  spare.sort();
  if (!all) return spare;
  return [...spare, ...[pit, LINE_SPRITE].filter((n) => own.includes(n))];
}

// ---------- printing ----------

const SECRET_KEY = /^(authorization|access_token|token|secret|password|passphrase|api_key|image_auth)$/iu;

/** A copy of a value fit to print: every secret string is cut out, and fields named like a credential are blanked. */
export function redact<T>(value: T, secrets: readonly string[]): T {
  const known = secrets.filter((s) => typeof s === 'string' && s.length > 0);
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === 'string') {
      if (key !== undefined && SECRET_KEY.test(key)) return '<redacted>';
      let out = v;
      for (const s of known) out = out.split(s).join('<redacted>');
      return out;
    }
    if (Array.isArray(v)) return v.map((item) => walk(item));
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, item]) => [k, walk(item, k)]));
    return v;
  };
  return walk(value) as T;
}

// ---------- checks ----------

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isUtc = (s: string): boolean => s === 'UTC' || s === 'Etc/UTC';

/** True when `have` holds everything in `want`: objects may have more fields, lists and plain values must be the same. */
export function holds(have: unknown, want: unknown): boolean {
  if (Array.isArray(want)) return Array.isArray(have) && have.length === want.length && want.every((w, i) => holds(have[i], w));
  if (isObject(want)) return isObject(have) && Object.entries(want).every(([k, v]) => holds(have[k], v));
  // The API gives Etc/UTC back as UTC.
  if (typeof want === 'string' && typeof have === 'string') return have === want || (isUtc(have) && isUtc(want));
  return have === want;
}

function sameRule(a: unknown, b: unknown): boolean {
  return holds(a, b) && holds(b, a);
}

/** Does the answer to a check's read show the change is already made? Any doubt is "no", so the change is sent. */
export function satisfied(check: SetupCheck, status: number, json: unknown): boolean {
  if (status !== 200) return false;
  const data = isObject(json) && json.data !== undefined ? json.data : json;
  switch (check.skipWhen) {
    case 'exists':
      return true;
    case 'has-checkpoint':
      return Array.isArray(data) && data.some((c) => isObject(c) && c.id === check.want);
    case 'has-grant':
      return Array.isArray(data) && data.some((g) => isObject(g) && g.id === check.want);
    case 'matches':
      return holds(data, check.want);
    case 'lacks':
      return !holds(data, check.want);
    case 'has-rules': {
      const rules = isObject(data) && Array.isArray(data.rules) ? data.rules : [];
      const want = Array.isArray(check.want) ? check.want : [];
      if (rules.length === 0 || !isDenyAll(rules[rules.length - 1])) return false;
      return want.every((w) => rules.some((r) => sameRule(r, w)));
    }
    case 'has-labels': {
      const labels = isObject(data) && Array.isArray(data.labels) ? data.labels : null;
      const want = isObject(check.want) ? check.want : {};
      const add = Array.isArray(want.add) ? want.add : [];
      const remove = Array.isArray(want.remove) ? want.remove : [];
      return labels !== null && add.every((l) => labels.includes(l)) && !remove.some((l) => labels.includes(l));
    }
  }
}

// ---------- connectors ----------

export const CONNECTORS = [
  { name: 'anthropic', title: 'Anthropic', label: 'model', env: 'SANDPIT_CONN_ANTHROPIC', without: 'Sandpit will use its stand-in builder' },
  { name: 'deepgram', title: 'Deepgram', label: 'line', env: 'SANDPIT_CONN_DEEPGRAM', without: 'Sandpit will use typed sentences and its stand-in voice' },
  { name: 'pinecone', title: 'Pinecone', label: 'line', env: 'SANDPIT_CONN_PINECONE', without: 'Sandpit will search memories on its own computer' },
  { name: 'box', title: 'Box', label: 'line', env: 'SANDPIT_CONN_BOX', without: 'Sandpit will keep versions on its own computer' },
] as const;
export type ConnectorName = (typeof CONNECTORS)[number]['name'];

export interface ConnectorReport {
  connections: Partial<Record<ConnectorName, string>>;
  /** One printed line for each connector that is missing or whose label policy is not the wanted one. */
  lines: string[];
}

const CONNECTION_ID = /^[A-Za-z0-9_.:-]{1,128}$/u;

/** Reads the answer of `GET /v1/oauth/connections`: which connectors are there, and what to do about the rest. The provider keys are to confirm on a real Sprite. */
export function readConnectors(json: unknown): ConnectorReport {
  const rows = isObject(json) && Array.isArray(json.connections) ? json.connections.filter(isObject) : [];
  const report: ConnectorReport = { connections: {}, lines: [] };
  for (const c of CONNECTORS) {
    const row = rows.find((r) => typeof r.provider === 'string' && r.provider.toLowerCase() === c.name && typeof r.id === 'string' && CONNECTION_ID.test(r.id));
    if (!row) {
      report.lines.push(`${c.title} is not connected. ${c.without} until you add it: Fly dashboard, Organization, Connectors, Add connection, ${c.title}. Then give it the label policy: ${c.label}.`);
      continue;
    }
    report.connections[c.name] = row.id as string;
    const policy = isObject(row.access_policy) ? row.access_policy : {};
    const labels = Array.isArray(policy.sprite_labels) ? policy.sprite_labels : [];
    if (policy.allow_all === true || labels.length !== 1 || labels[0] !== c.label) {
      report.lines.push(`${c.title} is connected, but its label policy is not "${c.label}". Set it in the Fly dashboard: Organization, Connectors, ${c.title}, Access policy.`);
    }
  }
  return report;
}

// ---------- the Line's settings and the services ----------

/** The Line's settings file. Settings and connection ids, never a key or a token. */
export function lineEnv(input: PlanInput): string {
  const settings: [string, string][] = [
    ['SANDPIT_DRIVER', 'sprites'],
    // The Line controls other Sprites with capability grants and the `sprite-env` tool, and holds no token.
    ['SANDPIT_CONTROL', 'grants'],
    ['SANDPIT_CONNECTORS', 'gateway'],
    ['SANDPIT_DATA', LINE_DATA],
    ['SANDPIT_HOST', '0.0.0.0'],
    ['SANDPIT_PORT', String(SERVICE_PORT)],
    ['SANDPIT_ALIAS', input.alias],
    ['SANDPIT_MAX_SPRITES', String(input.maxSprites)],
    ['SANDPIT_TIMEZONE', input.timezone],
  ];
  for (const c of CONNECTORS) {
    const id = input.connections?.[c.name];
    if (id !== undefined && CONNECTION_ID.test(id)) settings.push([c.env, id]);
  }
  return settings.map(([k, v]) => `export ${k}='${v.replace(/'/gu, '')}'\n`).join('');
}

function pitService(input: PlanInput): unknown {
  const env: Record<string, string> = { HOME: '/home/sprite', SANDPIT_ROOT: '/', PORT: String(SERVICE_PORT), SANDPIT_CONNECTORS: 'gateway' };
  const model = input.connections?.anthropic;
  if (model !== undefined && CONNECTION_ID.test(model)) env.SANDPIT_CONN_ANTHROPIC = model;
  return {
    description: 'Sandpit pit. Builds and serves one game. GET /health -> {ok,bootId,kit,game}. POST /playtest -> verdict JSON. GET /game/ -> the built game.',
    desired_state: 'running',
    restart: 'always',
    // The spelling of `protocol` is to confirm on a real Sprite.
    endpoint: { port: SERVICE_PORT, protocol: 'http' },
    process: { argv: ['node', PIT_MJS, 'serve'], cwd: '/home/sprite', env },
  };
}

function lineService(input: PlanInput): unknown {
  return {
    description: 'Sandpit Line. Pages and JSON API. GET /api/line?scope=me returns the version line as JSON.',
    desired_state: 'running',
    restart: 'always',
    stop_grace_ms: 10000,
    endpoint: { port: SERVICE_PORT, protocol: 'http' },
    process: {
      argv: ['/bin/sh', '-lc', `. ${LINE_ENV} && exec node ${LINE_MJS}`],
      cwd: LINE_APP_DIR,
      env: { SANDPIT_BUNDLE: input.lineDigest ?? 'not-built', SANDPIT_CONTROL: 'grants' },
    },
  };
}

/** The label a spare machine (`-b`, `-ahead`) must carry before the Line may destroy it. */
export const SPARE_LABEL = 'spare';

export interface GrantSpec { id: string; service: string; target: string; description: string }

const CAPABILITY_TARGETS: readonly { capability: string; does: string; targets: readonly string[] }[] = [
  { capability: 'sprite.checkpoint', does: 'checkpoint', targets: ['pit', 'guest', 'wreck'] },
  { capability: 'sprite.restore', does: 'restore', targets: ['pit', 'guest', 'wreck'] },
  { capability: 'sprite.start', does: 'start', targets: ['pit', 'guest', 'wreck'] },
  { capability: 'sprite.stop', does: 'stop', targets: ['pit', 'guest', 'wreck'] },
  { capability: 'sprite.fork', does: 'fork', targets: ['pit', 'guest'] },
  // Never `pit`: the child's own Sprite cannot be destroyed from the Line. A `-b` or `-ahead` fork
  // carries its source's labels, so it is covered only once it has the spare label (to confirm on a real Sprite).
  { capability: 'sprite.destroy', does: 'destroy', targets: ['guest', 'wreck', SPARE_LABEL] },
];

/**
 * Every grant, all from the label `line`: the pit service, then the capabilities the Line uses
 * through `sprite-env`. A capability grant is a service grant whose service name is the capability.
 */
export const GRANTS: readonly GrantSpec[] = [
  { id: 'sandpit-line-pit', service: 'pit', target: 'pit', description: 'The Line reaches the pit service on pit Sprites' },
  { id: 'sandpit-line-guest', service: 'pit', target: 'guest', description: 'The Line reaches the pit service on guest Sprites' },
  { id: 'sandpit-line-wreck', service: 'pit', target: 'wreck', description: 'The Line reaches the pit service on wreck Sprites' },
  ...CAPABILITY_TARGETS.flatMap((c) => c.targets.map((target) => ({
    id: `sandpit-line-${c.does}-${target}`, service: c.capability, target, description: `The Line may ${c.does} ${target} Sprites`,
  }))),
];

/** The path of a grant's delete call. To confirm on a real Sprite. */
export function grantDeletePath(grant: GrantSpec): string {
  return `/v1/service-grants/${grant.service}/${grant.id}`;
}

// ---------- the plan ----------

const sprite = (name: string, rest = ''): string => `/v1/sprites/${name}${rest}`;

const PREPARE = `sudo mkdir -p ${SANDPIT_DIR} && sudo chown "$(id -un)":"$(id -gn)" ${SANDPIT_DIR}`;

/**
 * Every request setup intends, in order. A dry run prints it; a real run sends it, sending each
 * request's check read before it and skipping the request when the check is satisfied.
 */
export function plan(input: PlanInput): SetupStep[] {
  const names = spriteNames(input.alias, input.maxSprites);
  const spend = input.spend ?? DEFAULT_SPEND;
  const rules = egressRules([]);
  const steps: SetupStep[] = [];
  const add = (name: StepName, requests: Omit<SetupRequest, 'step'>[]): void => {
    steps.push({ n: steps.length + 1, name, requests: requests.map((r) => ({ step: name, ...r })) });
  };
  const write = (on: string, file: SetupFile, check: SetupCheck): Omit<SetupRequest, 'step'> => ({
    method: 'PUT', path: sprite(on, '/fs/write'), query: { path: SETUP_FILES[file].remote, mkdirParents: 'true' }, file, check,
  });
  const policy = (on: string): Omit<SetupRequest, 'step'> => ({
    method: 'POST', path: sprite(on, '/policy/network'), body: { rules },
    check: { path: sprite(on, '/policy/network'), skipWhen: 'has-rules', want: rules },
  });

  add('preflight', [{ method: 'GET', path: '/v1/sprites', query: { max_results: '500' } }]);
  add('connectors', [{ method: 'GET', path: '/v1/oauth/connections' }]);

  add('line-create', [{
    method: 'POST', path: '/v1/sprites', body: { name: names.line, labels: ['line', 'model'], config: { max_cpus: 2, max_ram_gb: 2 } },
    check: { path: sprite(names.line), skipWhen: 'exists' },
  }]);
  add('pit-create', [{
    method: 'POST', path: '/v1/sprites', body: { name: names.pit, labels: ['pit', 'model'], config: { max_cpus: 2, max_ram_gb: 4 } },
    check: { path: sprite(names.pit), skipWhen: 'exists' },
  }]);

  // Everything up to the checkpoint is skipped once `golden` exists; the policy and the service have their own reads.
  const golden: SetupCheck = { path: sprite(names.pit, '/checkpoints'), skipWhen: 'has-checkpoint', want: GOLDEN };
  add('pit-golden', [
    { method: 'POST', path: sprite(names.pit, '/exec'), exec: true, body: { command: PREPARE, stream: false, timeout_ms: 60_000 }, check: golden },
    write(names.pit, 'kit', golden),
    write(names.pit, 'pit', golden),
    {
      method: 'POST', path: sprite(names.pit, '/exec'), exec: true, check: golden,
      body: {
        command: `[ -f ${SANDPIT_DIR}/golden.ok ] || { node ${PIT_MJS} golden --template cat --alias ${input.alias} && touch ${SANDPIT_DIR}/golden.ok; }`,
        stream: false,
        timeout_ms: 420_000,
      },
    },
    policy(names.pit),
    { method: 'PUT', path: sprite(names.pit, '/services/pit'), body: pitService(input), check: { path: sprite(names.pit, '/services/pit'), skipWhen: 'matches', want: pitService(input) } },
    { method: 'POST', path: sprite(names.pit, '/checkpoint'), body: { id: GOLDEN, comment: 'the golden pit' }, check: golden },
  ]);

  add('grants', GRANTS.map((g) => ({
    method: 'POST' as const, path: '/v1/service-grants',
    body: { id: g.id, description: g.description, service_name: g.service, source: { labels_all: ['line'] }, target: { labels_all: [g.target] } },
    check: { path: '/v1/service-grants', query: { service_name: g.service }, skipWhen: 'has-grant' as const, want: g.id },
  })));

  // The Line holds the bundle when its service carries the bundle's digest; the service is put last, so a cut-short run writes again.
  const service = lineService(input);
  const bundle: SetupCheck = { path: sprite(names.line, '/services/http'), skipWhen: 'matches', want: service };
  add('line-app', [
    { method: 'POST', path: sprite(names.line, '/exec'), exec: true, body: { command: `${PREPARE} && mkdir -p ${LINE_DATA}`, stream: false, timeout_ms: 60_000 }, check: bundle },
    write(names.line, 'line', bundle),
    write(names.line, 'cli', bundle),
    write(names.line, 'index', bundle),
    write(names.line, 'app', bundle),
    { method: 'PUT', path: sprite(names.line, '/fs/write'), query: { path: LINE_ENV, mkdirParents: 'true' }, text: lineEnv(input), check: bundle },
    { method: 'PUT', path: sprite(names.line, '/services/http'), body: service, check: bundle },
    // The Line is the one Sprite with a public URL. The `url_settings` values are to confirm on a real Sprite.
    { method: 'PUT', path: sprite(names.line), body: { url_settings: { auth: 'public' } }, check: { path: sprite(names.line), skipWhen: 'matches', want: { url_settings: { auth: 'public' } } } },
  ]);

  if (names.guests.length > 0) {
    add('guests', names.guests.flatMap((guest) => [
      { method: 'POST' as const, path: sprite(names.pit, '/fork'), body: { id: GOLDEN, new_sprite_name: guest }, check: { path: sprite(guest), skipWhen: 'exists' as const } },
      // The fork holds the child's settings file; its role is set to guest so its pit will run the scripted wrecks.
      // The label read stands for this too: the role is set before the label, so a labelled guest has its role.
      {
        method: 'POST' as const, path: sprite(guest, '/exec'), exec: true, body: { command: setRoleCommand('guest'), stream: false, timeout_ms: 60_000 },
        check: { path: sprite(guest), skipWhen: 'has-labels' as const, want: { add: ['guest', 'model'], remove: ['pit'] } },
      },
      {
        method: 'PUT' as const, path: sprite(guest), body: { remove_labels: ['pit'], add_labels: ['guest'] },
        check: { path: sprite(guest), skipWhen: 'has-labels' as const, want: { add: ['guest', 'model'], remove: ['pit'] } },
      },
      policy(guest),
    ]));
  }

  const limit = (name: string, cents: number): Omit<SetupRequest, 'step'> => ({
    method: 'PUT', path: sprite(name), body: { spend_limit: { amount_cents: cents } },
    check: { path: sprite(name), skipWhen: 'matches', want: { spend_limit: { amount_cents: cents } } },
  });
  add('spend', [limit(names.line, spend.line), limit(names.pit, spend.pit), ...names.guests.map((g) => limit(g, spend.guest))]);

  add('automations', automationSpecs(input.timezone, input.maxSprites).map((a) => ({
    method: 'PUT' as const, path: sprite(names.line, `/automations/${a.name}`), body: a.body,
    check: { path: sprite(names.line, `/automations/${a.name}`), skipWhen: 'matches' as const, want: a.body },
  })));

  const look = (label: string, path: string, skipWhen: SkipWhen, want?: unknown, query?: Record<string, string>): Omit<SetupRequest, 'step'> => ({
    method: 'GET', path, label, ...(query ? { query } : {}), expect: { path, skipWhen, ...(want !== undefined ? { want } : {}), ...(query ? { query } : {}) },
  });
  add('verify', [
    look('line has the labels line and model', sprite(names.line), 'has-labels', { add: ['line', 'model'], remove: [] }),
    look('line has a public URL', sprite(names.line), 'matches', { url_settings: { auth: 'public' } }),
    look('line runs the http service', sprite(names.line, '/services/http'), 'matches', { desired_state: 'running' }),
    look(`${names.pit} has the labels pit and model`, sprite(names.pit), 'has-labels', { add: ['pit', 'model'], remove: [] }),
    look(`${names.pit} has no public URL`, sprite(names.pit), 'lacks', { url_settings: { auth: 'public' } }),
    look(`${names.pit} has the golden checkpoint`, sprite(names.pit, '/checkpoints'), 'has-checkpoint', GOLDEN),
    look(`${names.pit} runs the pit service`, sprite(names.pit, '/services/pit'), 'matches', { desired_state: 'running' }),
    look(`${names.pit} denies every site that is not allowed`, sprite(names.pit, '/policy/network'), 'has-rules', rules),
    ...GRANTS.map((g) => look(g.service === 'pit' ? `line may call the pit service on ${g.target} Sprites` : `line holds ${g.service} for ${g.target} Sprites`, '/v1/service-grants', 'has-grant', g.id, { service_name: g.service })),
    ...names.guests.map((g) => look(`${g} is a guest and not a pit`, sprite(g), 'has-labels', { add: ['guest', 'model'], remove: ['pit'] })),
    ...automationSpecs(input.timezone, input.maxSprites).map((a) => look(`automation ${a.name} is set`, sprite(names.line, `/automations/${a.name}`), 'matches', { enabled: true, when: a.body.when })),
  ]);

  return steps;
}

// ---------- flags ----------

export interface SetupFlags {
  alias: string;
  timezone: string;
  maxSprites: number;
  spend: SpendLimits;
  dryRun: boolean;
  only?: StepName;
  from?: StepName;
  allowSite?: string;
  teardown: boolean;
  all: boolean;
  help: boolean;
}

export type ParsedFlags = { ok: true; flags: SetupFlags } | { ok: false; error: string };

export function validTimezone(timezone: string): boolean {
  if (typeof timezone !== 'string' || timezone.length === 0 || timezone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** `line=1500,pit=1000` over the starting values. Null when a part cannot be read. */
export function parseSpend(text: string, base: SpendLimits = DEFAULT_SPEND): SpendLimits | null {
  const out = { ...base };
  for (const part of text.split(',')) {
    const [key, value, more] = part.split('=');
    if (more !== undefined || key === undefined || value === undefined || !/^[0-9]{1,7}$/u.test(value)) return null;
    if (key !== 'line' && key !== 'pit' && key !== 'guest' && key !== 'wreck') return null;
    out[key] = Number(value);
  }
  return out;
}

const VALUE_FLAGS = ['alias', 'timezone', 'max-sprites', 'spend', 'only', 'from', 'allow-site', 'confirm'];
const PLAIN_FLAGS = ['dry-run', 'teardown', 'all', 'help'];

/** Reads the command's flags. Every refusal is one plain sentence. `laptopTimezone` is used when `--timezone` is not given. */
export function parseSetupArgs(argv: readonly string[], laptopTimezone: string): ParsedFlags {
  const values = new Map<string, string>();
  const plain = new Set<string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === '--') continue;
    if (!arg.startsWith('--')) return { ok: false, error: `"${arg}" is not a flag. Run with --help to see the flags.` };
    const eq = arg.indexOf('=');
    const name = arg.slice(2, eq < 0 ? undefined : eq);
    if (PLAIN_FLAGS.includes(name) && eq < 0) {
      plain.add(name);
    } else if (VALUE_FLAGS.includes(name)) {
      const value = eq < 0 ? argv[i + 1] : arg.slice(eq + 1);
      if (value === undefined || (eq < 0 && value.startsWith('--'))) return { ok: false, error: `--${name} needs a value.` };
      if (eq < 0) i += 1;
      values.set(name, value);
    } else {
      return { ok: false, error: `--${name} is not a flag. Run with --help to see the flags.` };
    }
  }

  const alias = values.get('alias') ?? 'sample';
  if (!validSetupAlias(alias)) return { ok: false, error: 'The alias must be 2 to 20 of a-z and 0-9, starting with a letter.' };
  const timezone = values.get('timezone') ?? laptopTimezone;
  if (!validTimezone(timezone)) return { ok: false, error: 'The timezone must be an IANA name such as Europe/London.' };
  const maxText = values.get('max-sprites') ?? '8';
  const maxSprites = Number(maxText);
  if (!/^[0-9]{1,3}$/u.test(maxText) || maxSprites < 3) return { ok: false, error: '--max-sprites must be a whole number, 3 or more.' };
  const spend = parseSpend(values.get('spend') ?? 'line=1500', DEFAULT_SPEND);
  if (values.has('spend') && spend === null) return { ok: false, error: '--spend takes amounts in cents, such as line=1500,pit=1000,guest=500,wreck=300.' };

  const flags: SetupFlags = {
    alias, timezone, maxSprites, spend: spend ?? DEFAULT_SPEND,
    dryRun: plain.has('dry-run'), teardown: plain.has('teardown'), all: plain.has('all'), help: plain.has('help'),
  };
  for (const key of ['only', 'from'] as const) {
    const value = values.get(key);
    if (value === undefined) continue;
    if (!(STEP_NAMES as readonly string[]).includes(value)) return { ok: false, error: `--${key} takes one of: ${STEP_NAMES.join(', ')}.` };
    flags[key] = value as StepName;
  }
  if (flags.only && flags.from) return { ok: false, error: 'Give --only or --from, not both.' };
  const site = values.get('allow-site');
  if (site !== undefined) {
    if (!validHost(site)) return { ok: false, error: 'That is not a site name that can be allowed. Give a host name such as fonts.example.com, with no address, port or path.' };
    flags.allowSite = site.toLowerCase();
  }
  if (flags.all && !flags.teardown) return { ok: false, error: '--all goes with --teardown.' };
  if (flags.teardown && flags.all && values.get('confirm') !== alias) {
    return { ok: false, error: `Nothing was removed. To also destroy pit-${alias} and line, type the alias again: --teardown --all --confirm ${alias}` };
  }
  return { ok: true, flags };
}

/** The steps a run covers: one with `--only`, that one and all later with `--from`, otherwise all. */
export function selectSteps(steps: readonly SetupStep[], flags: Pick<SetupFlags, 'only' | 'from'>): SetupStep[] {
  if (flags.only) return steps.filter((s) => s.name === flags.only);
  if (flags.from) {
    const at = steps.findIndex((s) => s.name === flags.from);
    return at < 0 ? [] : steps.slice(at);
  }
  return [...steps];
}

/** What setup says when a create is refused for the plan's Sprite count. */
export function planLimitMessage(allowed: number): string {
  return `Your plan allows ${allowed} Sprites. Run again with --max-sprites 3, or change the plan.`;
}

/** The step a grown-up's approved site needs, as the page shows it. */
export function allowSiteCommand(host: string, alias: string): string {
  return `pnpm setup:sprites --allow-site ${host} --alias ${alias}`;
}
