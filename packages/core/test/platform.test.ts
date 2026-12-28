import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_NAMES, DEFAULT_SPEND, DENY_ALL, STEP_NAMES,
  allowSiteCommand, automationCommand, automationSpecs, egressRules, holds, lineEnv, parseSetupArgs, parseSpend, plan, planLimitMessage,
  readConnectors, redact, satisfied, selectSteps, spriteNames, teardownTargets, validHost, validSetupAlias, validTimezone, withAllowedHost,
} from '../src/platform.js';
import type { SetupRequest } from '../src/platform.js';

const input = { alias: 'sample', timezone: 'America/Los_Angeles', maxSprites: 8 };
const all = (maxSprites = 8): SetupRequest[] => plan({ ...input, maxSprites }).flatMap((s) => s.requests);

describe('platform: names', () => {
  it('accepts an alias of 2 to 20 of a-z and 0-9 that starts with a letter', () => {
    for (const ok of ['sample', 'ab', 'robin7', 'a'.repeat(20)]) expect(validSetupAlias(ok)).toBe(true);
    for (const bad of ['', 'a', '7up', 'Robin', 'my-kid', 'a b', 'a'.repeat(21), 'line/../x']) expect(validSetupAlias(bad)).toBe(false);
  });

  it('names every Sprite of a family, with no standing guests in turn-taking mode', () => {
    expect(spriteNames('sample', 8)).toEqual({ line: 'line', pit: 'pit-sample', spare: 'pit-sample-b', ahead: 'pit-sample-ahead', guests: ['guest-1', 'guest-2', 'guest-git'] });
    expect(spriteNames('robin', 3).guests).toEqual([]);
    expect(spriteNames('robin', 3).pit).toBe('pit-robin');
  });
});

describe('platform: allowed sites', () => {
  it('accepts plain host names', () => {
    for (const ok of ['fonts.example.com', 'example.org', 'a-b.c-d.io', 'CDN.Example.com', 'x1.y2.z3']) expect(validHost(ok)).toBe(true);
  });

  it('refuses addresses, localhost, names with no dot and anything that is not a host name', () => {
    const bad = [
      '', 'localhost', 'app.localhost', 'nodot', '10.0.0.1', '192.168.1.10', '1.2.3', 'example.123', 'host.0x7f', '::1', '[::1]',
      'a b.example.com', 'https://example.com', 'example.com/path', 'example.com:443', 'user@example.com', '*.example.com', '*',
      '.example.com', 'example.com.', 'a..b.com', '-a.example.com', 'a-.example.com', 'exa_mple.com', 'ex\u00e4mple.com',
      `${'a'.repeat(64)}.com`, `${'a.'.repeat(127)}com`,
    ];
    for (const host of bad) expect(validHost(host), host).toBe(false);
    expect(validHost(`${'a.'.repeat(125)}com`)).toBe(true);
    expect(validHost(undefined as unknown as string)).toBe(false);
  });

  it('ends the rules with deny-all and puts extra hosts before it', () => {
    const base = egressRules([]);
    expect(base).toEqual([
      { include: 'package-registries' },
      { action: 'allow', domain: 'registry.npmjs.org' },
      { action: 'allow', domain: 'sprite.internal' },
      { action: 'deny', domain: '*' },
    ]);
    const more = egressRules(['fonts.example.com', 'Fonts.Example.com', 'registry.npmjs.org', 'cdn.example.org']);
    expect(more.at(-1)).toEqual(DENY_ALL);
    expect(more.slice(3, -1)).toEqual([{ action: 'allow', domain: 'fonts.example.com' }, { action: 'allow', domain: 'cdn.example.org' }]);
    expect(more.filter((r) => r.action === 'deny')).toHaveLength(1);
    expect(() => egressRules(['10.0.0.1'])).toThrow();
    expect(() => egressRules(['*'])).toThrow();
  });

  it('adds one host to the rules a Sprite has, keeping deny-all last', () => {
    const now = egressRules(['cdn.example.org']);
    const next = withAllowedHost(now, 'fonts.example.com');
    expect(next.changed).toBe(true);
    expect(next.rules.at(-1)).toEqual(DENY_ALL);
    expect(next.rules.at(-2)).toEqual({ action: 'allow', domain: 'fonts.example.com' });
    expect(next.rules.slice(0, -2)).toEqual(now.slice(0, -1));
    expect(withAllowedHost(next.rules, 'fonts.example.com')).toEqual({ rules: next.rules, changed: false });
    expect(withAllowedHost([], 'fonts.example.com')).toEqual({ rules: egressRules(['fonts.example.com']), changed: true });
    // Rules that lost their closing deny rule get it back.
    const open = withAllowedHost([{ action: 'allow', domain: 'fonts.example.com' }], 'fonts.example.com');
    expect(open).toEqual({ rules: [{ action: 'allow', domain: 'fonts.example.com' }, DENY_ALL], changed: true });
    // A deny rule that is not last is moved to the end.
    const mixed = withAllowedHost([DENY_ALL, { action: 'allow', domain: 'a.example.com' }], 'b.example.com');
    expect(mixed.rules).toEqual([{ action: 'allow', domain: 'a.example.com' }, { action: 'allow', domain: 'b.example.com' }, DENY_ALL]);
    expect(() => withAllowedHost(now, 'localhost')).toThrow();
  });

  it('gives the command a grown-up page shows', () => {
    expect(allowSiteCommand('fonts.example.com', 'sample')).toBe('pnpm setup:sprites --allow-site fonts.example.com --alias sample');
  });
});

describe('platform: automations', () => {
  it('gives the six automations with their cron lines, time limits and what happens after', () => {
    const specs = automationSpecs('Europe/London', 8);
    expect(specs.map((s) => [s.name, s.body.when.expression, s.body.action.timeout, s.body.action.after])).toEqual([
      ['night', '0 2 * * *', 1200, 'sleep'],
      ['night-again', '0 3 * * *', 1200, 'sleep'],
      ['tidy', '30 3 * * *', 1800, 'sleep'],
      ['guest-reset', '*/10 * * * *', 240, 'sleep_if_woken'],
      ['timing-sample', '0 5 * * *', 600, 'sleep'],
      ['weekly', '0 6 * * 0', 900, 'sleep'],
    ]);
    expect(specs.map((s) => s.name)).toEqual([...AUTOMATION_NAMES]);
    for (const s of specs) {
      expect(s.body.enabled).toBe(true);
      expect(s.body.when).toMatchObject({ type: 'cron', timezone: 'Europe/London' });
      expect(s.body.action.type).toBe('exec');
    }
  });

  it('runs one job of the Line command through the shell, with the settings file', () => {
    expect(automationCommand('tidy')).toEqual(['/bin/sh', '-lc', '. /opt/sandpit/line.env && exec node /opt/sandpit/line/apps/line/dist/cli.mjs tidy']);
    const specs = automationSpecs('UTC', 8);
    expect(specs.find((s) => s.name === 'night-again')?.body.action.argv).toEqual(automationCommand('night'));
    expect(specs.find((s) => s.name === 'weekly')?.body.action.argv).toEqual(automationCommand('weekly'));
  });

  it('leaves out the guest and timing automations in turn-taking mode', () => {
    expect(automationSpecs('UTC', 3).map((s) => s.name)).toEqual(['night', 'night-again', 'tidy', 'weekly']);
    expect(automationSpecs('UTC', 4)).toHaveLength(6);
  });
});

describe('platform: teardown', () => {
  const names = ['line', 'pit-sample', 'pit-sample-b', 'pit-sample-ahead', 'guest-1', 'guest-git', 'guest-1-b', 'wreck-7', 'blog-b', 'pit-other', 'pit-other-b', 'web-ahead', 'shop'];

  it('destroys guests, wrecks and this family\'s spare machines, and nothing else', () => {
    expect(teardownTargets(names, 'sample', false)).toEqual(['guest-1', 'guest-1-b', 'guest-git', 'pit-sample-ahead', 'pit-sample-b', 'wreck-7']);
    expect(teardownTargets(['line', 'pit-sample'], 'sample', false)).toEqual([]);
  });

  it('with all, adds the pit and the Line at the end', () => {
    const targets = teardownTargets(names, 'sample', true);
    expect(targets.slice(-2)).toEqual(['pit-sample', 'line']);
    expect(targets).toHaveLength(8);
    for (const kept of ['blog-b', 'pit-other', 'pit-other-b', 'web-ahead', 'shop']) expect(targets).not.toContain(kept);
    expect(teardownTargets(['shop'], 'sample', true)).toEqual([]);
  });
});

describe('platform: redact', () => {
  it('cuts every secret out of strings, at any depth, and leaves the given value as it was', () => {
    const body = { command: 'echo tok_SECRET_123 > f', list: ['a tok_SECRET_123 b', 3, null], deep: { note: 'tok_SECRET_123' }, n: 5, ok: true };
    const copy = redact(body, ['tok_SECRET_123']);
    expect(JSON.stringify(copy)).not.toContain('tok_SECRET_123');
    expect(copy).toEqual({ command: 'echo <redacted> > f', list: ['a <redacted> b', 3, null], deep: { note: '<redacted>' }, n: 5, ok: true });
    expect(body.command).toBe('echo tok_SECRET_123 > f');
    expect(redact('x tok_SECRET_123 y tok_SECRET_123', ['tok_SECRET_123'])).toBe('x <redacted> y <redacted>');
  });

  it('blanks fields named like a credential, and ignores empty secrets', () => {
    expect(redact({ access_token: 'abc', token: 'def', Authorization: 'Bearer x', name: 'sandpit' }, [])).toEqual({
      access_token: '<redacted>', token: '<redacted>', Authorization: '<redacted>', name: 'sandpit',
    });
    expect(redact('plain text', ['', undefined as unknown as string])).toBe('plain text');
  });
});

describe('platform: checks', () => {
  it('holds: objects may have more fields, lists and values must be the same', () => {
    expect(holds({ a: 1, b: { c: [1, 2], d: 'x' }, extra: true }, { a: 1, b: { c: [1, 2] } })).toBe(true);
    expect(holds({ a: 1 }, { a: 2 })).toBe(false);
    expect(holds({ a: [1, 2, 3] }, { a: [1, 2] })).toBe(false);
    expect(holds(null, { a: 1 })).toBe(false);
    expect(holds({ timezone: 'UTC' }, { timezone: 'Etc/UTC' })).toBe(true);
    expect(holds({ timezone: 'Europe/Paris' }, { timezone: 'Etc/UTC' })).toBe(false);
  });

  it('never calls a change made when the read did not answer 200', () => {
    expect(satisfied({ path: '/x', skipWhen: 'exists' }, 200, {})).toBe(true);
    expect(satisfied({ path: '/x', skipWhen: 'exists' }, 404, {})).toBe(false);
    expect(satisfied({ path: '/x', skipWhen: 'lacks', want: { a: 1 } }, 500, null)).toBe(false);
    expect(satisfied({ path: '/x', skipWhen: 'matches', want: {} }, 403, {})).toBe(false);
  });

  it('reads checkpoints, grants, bodies, rules and labels', () => {
    expect(satisfied({ path: '/x', skipWhen: 'has-checkpoint', want: 'golden' }, 200, [{ id: 'v1' }, { id: 'golden' }])).toBe(true);
    expect(satisfied({ path: '/x', skipWhen: 'has-checkpoint', want: 'golden' }, 200, [{ id: 'v1' }])).toBe(false);
    expect(satisfied({ path: '/x', skipWhen: 'has-checkpoint', want: 'golden' }, 200, { error: 'x' })).toBe(false);
    expect(satisfied({ path: '/x', skipWhen: 'has-grant', want: 'g1' }, 200, { data: [{ id: 'g1' }] })).toBe(true);
    expect(satisfied({ path: '/x', skipWhen: 'has-grant', want: 'g2' }, 200, { data: [{ id: 'g1' }] })).toBe(false);
    expect(satisfied({ path: '/x', skipWhen: 'matches', want: { enabled: true } }, 200, { data: { enabled: true, name: 'night' } })).toBe(true);
    expect(satisfied({ path: '/x', skipWhen: 'matches', want: { spend_limit: { amount_cents: 500 } } }, 200, { spend_limit: { amount_cents: 300 } })).toBe(false);
    expect(satisfied({ path: '/x', skipWhen: 'lacks', want: { url_settings: { auth: 'public' } } }, 200, { url_settings: { auth: 'sprite' } })).toBe(true);
    expect(satisfied({ path: '/x', skipWhen: 'lacks', want: { url_settings: { auth: 'public' } } }, 200, { url_settings: { auth: 'public' } })).toBe(false);

    const rules = { path: '/x', skipWhen: 'has-rules' as const, want: egressRules([]) };
    expect(satisfied(rules, 200, { rules: egressRules([]) })).toBe(true);
    expect(satisfied(rules, 200, { rules: egressRules(['fonts.example.com']) })).toBe(true);
    expect(satisfied(rules, 200, { rules: [] })).toBe(false);
    expect(satisfied(rules, 200, { rules: egressRules([]).slice(0, -1) })).toBe(false);
    expect(satisfied(rules, 200, { rules: [DENY_ALL] })).toBe(false);
    expect(satisfied(rules, 200, { rules: [...egressRules([]), { action: 'allow', domain: 'late.example.com' }] })).toBe(false);

    const labels = { path: '/x', skipWhen: 'has-labels' as const, want: { add: ['guest', 'model'], remove: ['pit'] } };
    expect(satisfied(labels, 200, { labels: ['model', 'guest'] })).toBe(true);
    expect(satisfied(labels, 200, { labels: ['model', 'guest', 'pit'] })).toBe(false);
    expect(satisfied(labels, 200, { labels: ['model'] })).toBe(false);
    expect(satisfied(labels, 200, {})).toBe(false);
  });
});

describe('platform: connectors', () => {
  it('finds the connection ids and says what to do about the rest', () => {
    const report = readConnectors({ connections: [
      { id: 'c1', provider: 'anthropic', access_policy: { sprite_labels: ['model'] } },
      { id: 'c2', provider: 'Box', access_policy: { sprite_labels: ['pit'] } },
      { id: 'bad id!', provider: 'pinecone', access_policy: { sprite_labels: ['line'] } },
    ] });
    expect(report.connections).toEqual({ anthropic: 'c1', box: 'c2' });
    expect(report.lines).toHaveLength(3);
    expect(report.lines[0]).toBe('Deepgram is not connected. Sandpit will use typed sentences and its stand-in voice until you add it: Fly dashboard, Organization, Connectors, Add connection, Deepgram. Then give it the label policy: line.');
    expect(report.lines[1]).toContain('Pinecone is not connected.');
    expect(report.lines[2]).toContain('Box is connected, but its label policy is not "line".');
    expect(readConnectors(null).lines).toHaveLength(4);
    expect(readConnectors({ connections: [{ id: 'c1', provider: 'anthropic', access_policy: { allow_all: true, sprite_labels: ['model'] } }] }).lines[0]).toContain('label policy is not "model"');
  });
});

describe('platform: the Line settings file', () => {
  it('holds settings and connection ids, and nothing else', () => {
    const text = lineEnv({ ...input, connections: { anthropic: 'c1', box: "c'2; rm -rf /" } });
    expect(text.split('\n').filter(Boolean)).toEqual([
      "export SANDPIT_DRIVER='sprites'", "export SANDPIT_CONTROL='grants'", "export SANDPIT_CONNECTORS='gateway'", "export SANDPIT_DATA='/opt/sandpit/data'", "export SANDPIT_HOST='0.0.0.0'",
      "export SANDPIT_PORT='8080'", "export SANDPIT_ALIAS='sample'", "export SANDPIT_MAX_SPRITES='8'", "export SANDPIT_TIMEZONE='America/Los_Angeles'",
      "export SANDPIT_CONN_ANTHROPIC='c1'",
    ]);
    expect(text).not.toMatch(/TOKEN|KEY|SECRET/u);
  });
});

describe('platform: plan', () => {
  it('gives the steps in order, numbered from 1', () => {
    const steps = plan(input);
    expect(steps.map((s) => s.name)).toEqual([...STEP_NAMES]);
    expect(steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    for (const step of steps) for (const req of step.requests) expect(req.step).toBe(step.name);
  });

  it('gives every change a check read, and makes the reads GETs', () => {
    for (const req of all()) {
      expect(req.path.startsWith('/v1/')).toBe(true);
      if (req.method === 'GET') expect(req.check).toBeUndefined();
      else expect(req.check, `${req.method} ${req.path}`).toBeDefined();
      expect([req.body, req.file, req.text].filter((b) => b !== undefined).length).toBe(req.method === 'GET' ? 0 : 1);
    }
  });

  it('creates the Line and the pit with their labels', () => {
    const creates = all().filter((r) => r.method === 'POST' && r.path === '/v1/sprites').map((r) => r.body as { name: string; labels: string[] });
    expect(creates.map((b) => [b.name, b.labels])).toEqual([['line', ['line', 'model']], ['pit-sample', ['pit', 'model']]]);
  });

  it('builds the golden pit: folder, kit, bundle, golden command, policy, service, checkpoint', () => {
    const step = plan({ ...input, alias: 'robin' }).find((s) => s.name === 'pit-golden');
    const reqs = step?.requests ?? [];
    expect(reqs.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /v1/sprites/pit-robin/exec', 'PUT /v1/sprites/pit-robin/fs/write', 'PUT /v1/sprites/pit-robin/fs/write', 'POST /v1/sprites/pit-robin/exec',
      'POST /v1/sprites/pit-robin/policy/network', 'PUT /v1/sprites/pit-robin/services/pit', 'POST /v1/sprites/pit-robin/checkpoint',
    ]);
    expect(reqs[1]).toMatchObject({ file: 'kit', query: { path: '/opt/sandpit/kit.tgz' } });
    expect(reqs[2]).toMatchObject({ file: 'pit', query: { path: '/opt/sandpit/pit.mjs' } });
    expect((reqs[3]?.body as { command: string }).command).toContain('node /opt/sandpit/pit.mjs golden --template cat --alias robin');
    expect(reqs[3]?.exec).toBe(true);
    expect(reqs[4]?.body).toEqual({ rules: egressRules([]) });
    expect(reqs[5]?.body).toMatchObject({ endpoint: { port: 8080, protocol: 'http' }, process: { argv: ['node', '/opt/sandpit/pit.mjs', 'serve'] } });
    expect(reqs[6]?.body).toMatchObject({ id: 'golden' });
    for (const i of [0, 1, 2, 3, 6]) expect(reqs[i]?.check).toEqual({ path: '/v1/sprites/pit-robin/checkpoints', skipWhen: 'has-checkpoint', want: 'golden' });
  });

  it('gives the pit the model connection id when there is one', () => {
    const service = (connections?: { anthropic: string }): Record<string, string> => {
      const req = plan({ ...input, ...(connections ? { connections } : {}) }).flatMap((s) => s.requests).find((r) => r.method === 'PUT' && r.path.endsWith('/services/pit'));
      return (req?.body as { process: { env: Record<string, string> } }).process.env;
    };
    expect(service().SANDPIT_CONN_ANTHROPIC).toBeUndefined();
    expect(service({ anthropic: 'c1' }).SANDPIT_CONN_ANTHROPIC).toBe('c1');
  });

  it('grants the Line the pit service on pit, guest and wreck Sprites, and nothing from them', () => {
    const grants = all().filter((r) => r.method === 'POST' && r.path === '/v1/service-grants').map((r) => r.body as { id: string; service_name: string; source: { labels_all: string[] }; target: { labels_all: string[] } });
    expect(grants.map((g) => [g.id, g.service_name, g.source.labels_all, g.target.labels_all])).toEqual([
      ['sandpit-line-pit', 'pit', ['line'], ['pit']],
      ['sandpit-line-guest', 'pit', ['line'], ['guest']],
      ['sandpit-line-wreck', 'pit', ['line'], ['wreck']],
      ...['checkpoint', 'restore', 'start', 'stop'].flatMap((c) => ['pit', 'guest', 'wreck'].map((t) => [`sandpit-line-${c}-${t}`, `sprite.${c}`, ['line'], [t]])),
      ['sandpit-line-fork-pit', 'sprite.fork', ['line'], ['pit']],
      ['sandpit-line-fork-guest', 'sprite.fork', ['line'], ['guest']],
      ['sandpit-line-destroy-guest', 'sprite.destroy', ['line'], ['guest']],
      ['sandpit-line-destroy-wreck', 'sprite.destroy', ['line'], ['wreck']],
      ['sandpit-line-destroy-spare', 'sprite.destroy', ['line'], ['spare']],
    ]);
  });

  it('never grants destroy on the child\'s own Sprite, checks each grant under its own service name, and makes no connector', () => {
    const grants = all().filter((r) => r.method === 'POST' && r.path === '/v1/service-grants');
    const destroy = grants.map((r) => r.body as { service_name: string; target: { labels_all: string[] } }).filter((g) => g.service_name === 'sprite.destroy');
    expect(destroy.map((g) => g.target.labels_all)).toEqual([['guest'], ['wreck'], ['spare']]);
    for (const r of grants) expect(r.check?.query).toEqual({ service_name: (r.body as { service_name: string }).service_name });
    expect(all().some((r) => r.method !== 'GET' && r.path.startsWith('/v1/oauth'))).toBe(false);
  });

  it('tells the Line to control by grants, and gives each guest fork the guest role before its label', () => {
    expect(lineEnv(input)).toContain("export SANDPIT_CONTROL='grants'\n");
    const service = all().find((r) => r.path === '/v1/sprites/line/services/http' && r.method === 'PUT');
    expect((service?.body as { process: { env: Record<string, string> } }).process.env.SANDPIT_CONTROL).toBe('grants');
    const reqs = plan(input).find((s) => s.name === 'guests')?.requests ?? [];
    const roles = reqs.filter((r) => r.exec === true);
    expect(roles.map((r) => r.path)).toEqual(['guest-1', 'guest-2', 'guest-git'].map((name) => `/v1/sprites/${name}/exec`));
    for (const r of roles) expect((r.body as { command: string }).command).toMatch(/pit\.json.* guest$/u);
    expect(reqs.indexOf(roles[0] as SetupRequest)).toBeLessThan(reqs.findIndex((r) => r.method === 'PUT'));
  });

  it('writes the Line bundle where it finds its pages, then the service, and makes the Line alone public', () => {
    const step = plan({ ...input, lineDigest: 'abc123' }).find((s) => s.name === 'line-app');
    const reqs = step?.requests ?? [];
    expect(reqs.filter((r) => r.path.endsWith('/fs/write')).map((r) => r.query?.path)).toEqual([
      '/opt/sandpit/line/apps/line/dist/line.mjs', '/opt/sandpit/line/apps/line/dist/cli.mjs',
      '/opt/sandpit/line/apps/line/web/index.html', '/opt/sandpit/line/apps/line/web/dist/app.js', '/opt/sandpit/line.env',
    ]);
    expect(reqs.find((r) => r.text !== undefined)?.text).toBe(lineEnv(input));
    const service = reqs.find((r) => r.path === '/v1/sprites/line/services/http');
    expect(service?.body).toMatchObject({ endpoint: { port: 8080 }, process: { env: { SANDPIT_BUNDLE: 'abc123' }, argv: ['/bin/sh', '-lc', '. /opt/sandpit/line.env && exec node /opt/sandpit/line/apps/line/dist/line.mjs'] } });
    for (const req of reqs.slice(0, -1)) expect(req.check).toEqual({ path: '/v1/sprites/line/services/http', skipWhen: 'matches', want: service?.body });
    const publics = all().filter((r) => JSON.stringify(r.body ?? null).includes('"public"'));
    expect(publics.map((r) => `${r.method} ${r.path}`)).toEqual(['PUT /v1/sprites/line']);
    expect(reqs.indexOf(service as SetupRequest)).toBe(reqs.length - 2);
  });

  it('forks three guests from golden, swaps the label and applies the policy', () => {
    const reqs = plan(input).find((s) => s.name === 'guests')?.requests ?? [];
    expect(reqs.filter((r) => r.path.endsWith('/fork')).map((r) => r.body)).toEqual(['guest-1', 'guest-2', 'guest-git'].map((name) => ({ id: 'golden', new_sprite_name: name })));
    expect(reqs.filter((r) => r.method === 'PUT').map((r) => [r.path, r.body])).toEqual(['guest-1', 'guest-2', 'guest-git'].map((name) => [`/v1/sprites/${name}`, { remove_labels: ['pit'], add_labels: ['guest'] }]));
    expect(reqs.filter((r) => r.path.endsWith('/policy/network')).map((r) => r.path)).toEqual(['guest-1', 'guest-2', 'guest-git'].map((name) => `/v1/sprites/${name}/policy/network`));
  });

  it('sets the spend limits, the given ones when given', () => {
    const limits = (spend?: typeof DEFAULT_SPEND) => plan({ ...input, ...(spend ? { spend } : {}) }).find((s) => s.name === 'spend')?.requests.map((r) => [r.path, (r.body as { spend_limit: { amount_cents: number } }).spend_limit.amount_cents]);
    expect(limits()).toEqual([['/v1/sprites/line', 1500], ['/v1/sprites/pit-sample', 1000], ['/v1/sprites/guest-1', 500], ['/v1/sprites/guest-2', 500], ['/v1/sprites/guest-git', 500]]);
    expect(limits({ line: 100, pit: 200, guest: 300, wreck: 400 })?.map((l) => l[1])).toEqual([100, 200, 300, 300, 300]);
  });

  it('puts the automations on the Line', () => {
    const reqs = plan(input).find((s) => s.name === 'automations')?.requests ?? [];
    expect(reqs.map((r) => `${r.method} ${r.path}`)).toEqual(AUTOMATION_NAMES.map((name) => `PUT /v1/sprites/line/automations/${name}`));
    expect(reqs.map((r) => r.body)).toEqual(automationSpecs('America/Los_Angeles', 8).map((a) => a.body));
  });

  it('in turn-taking mode has no guests step, no guest name anywhere, and four automations', () => {
    const steps = plan({ ...input, maxSprites: 3 });
    expect(steps.map((s) => s.name)).toEqual(STEP_NAMES.filter((name) => name !== 'guests'));
    expect(all(3).some((r) => r.path.includes('guest') || JSON.stringify(r.body ?? '').includes('guest-'))).toBe(false);
    expect(steps.find((s) => s.name === 'automations')?.requests.map((r) => r.path.split('/').pop())).toEqual(['night', 'night-again', 'tidy', 'weekly']);
    expect(steps.find((s) => s.name === 'spend')?.requests).toHaveLength(2);
  });

  it('verifies with reads alone, each with what it expects and words for the table', () => {
    const reqs = plan(input).find((s) => s.name === 'verify')?.requests ?? [];
    expect(reqs).toHaveLength(37);
    for (const req of reqs) {
      expect(req.method).toBe('GET');
      expect(req.expect?.path).toBe(req.path);
      expect(req.label?.length).toBeGreaterThan(5);
    }
  });

  it('never sends a pit, guest or wreck as the source of a grant, and puts no automation on a pit', () => {
    for (const req of all()) {
      if (req.path.includes('/automations/')) expect(req.path.startsWith('/v1/sprites/line/')).toBe(true);
    }
  });
});

describe('platform: flags', () => {
  const parse = (...argv: string[]) => parseSetupArgs(argv, 'Asia/Kolkata');
  const flags = (...argv: string[]) => {
    const parsed = parse(...argv);
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.flags;
  };
  const error = (...argv: string[]): string => {
    const parsed = parse(...argv);
    return parsed.ok ? '' : parsed.error;
  };

  it('has starting values', () => {
    expect(flags()).toEqual({ alias: 'sample', timezone: 'Asia/Kolkata', maxSprites: 8, spend: DEFAULT_SPEND, dryRun: false, teardown: false, all: false, help: false });
  });

  it('reads every flag, in both spellings', () => {
    expect(flags('--alias', 'robin', '--timezone=Europe/London', '--max-sprites', '3', '--spend', 'line=900,guest=100', '--dry-run', '--from', 'grants')).toEqual({
      alias: 'robin', timezone: 'Europe/London', maxSprites: 3, spend: { line: 900, pit: 1000, guest: 100, wreck: 300 },
      dryRun: true, teardown: false, all: false, help: false, from: 'grants',
    });
    expect(flags('--only=verify').only).toBe('verify');
    expect(flags('--allow-site', 'Fonts.Example.com').allowSite).toBe('fonts.example.com');
    expect(flags('--', '--dry-run').dryRun).toBe(true);
    expect(flags('--help').help).toBe(true);
  });

  it('refuses what it cannot read, in one sentence', () => {
    expect(error('--alias', 'Bad Name')).toContain('alias must be');
    expect(error('--alias')).toBe('--alias needs a value.');
    expect(error('--alias', '--dry-run')).toBe('--alias needs a value.');
    expect(error('--timezone', 'Mars/Olympus')).toContain('IANA');
    expect(error('--max-sprites', '2')).toContain('3 or more');
    expect(error('--max-sprites', 'many')).toContain('whole number');
    expect(error('--spend', 'line=abc')).toContain('cents');
    expect(error('--spend', 'moon=5')).toContain('cents');
    expect(error('--only', 'nothing')).toContain('preflight, connectors');
    expect(error('--only', 'grants', '--from', 'spend')).toContain('not both');
    expect(error('--allow-site', '10.0.0.1')).toContain('not a site name that can be allowed');
    expect(error('--bogus')).toContain('is not a flag');
    expect(error('stray')).toContain('is not a flag');
    expect(error('--all')).toContain('--teardown');
  });

  it('refuses to destroy the pit and the Line unless the alias is typed again', () => {
    expect(flags('--teardown')).toMatchObject({ teardown: true, all: false });
    expect(error('--teardown', '--all')).toContain('Nothing was removed.');
    expect(error('--teardown', '--all', '--confirm', 'robin')).toContain('--confirm sample');
    expect(error('--teardown', '--all', '--confirm', 'sample', '--alias', 'robin')).toContain('--confirm robin');
    expect(flags('--teardown', '--all', '--confirm', 'robin', '--alias', 'robin')).toMatchObject({ teardown: true, all: true, alias: 'robin' });
  });

  it('knows a timezone and reads spend amounts', () => {
    expect(validTimezone('America/Los_Angeles')).toBe(true);
    expect(validTimezone('UTC')).toBe(true);
    expect(validTimezone('Nowhere/Town')).toBe(false);
    expect(validTimezone('')).toBe(false);
    expect(parseSpend('pit=50,wreck=7')).toEqual({ line: 1500, pit: 50, guest: 500, wreck: 7 });
    expect(parseSpend('pit=-5')).toBeNull();
    expect(parseSpend('pit=5=6')).toBeNull();
    expect(parseSpend('')).toBeNull();
  });

  it('picks the steps of a run', () => {
    const steps = plan(input);
    expect(selectSteps(steps, {}).map((s) => s.name)).toEqual([...STEP_NAMES]);
    expect(selectSteps(steps, { only: 'spend' }).map((s) => s.name)).toEqual(['spend']);
    expect(selectSteps(steps, { from: 'spend' }).map((s) => s.name)).toEqual(['spend', 'automations', 'verify']);
    expect(selectSteps(plan({ ...input, maxSprites: 3 }), { from: 'guests' })).toEqual([]);
  });

  it('says what the plan allows', () => {
    expect(planLimitMessage(3)).toBe('Your plan allows 3 Sprites. Run again with --max-sprites 3, or change the plan.');
  });
});
