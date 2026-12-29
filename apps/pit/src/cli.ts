#!/usr/bin/env node
// The pit command: `pit serve` runs the service, `pit golden` makes the golden pit content.
import { serve } from '@hono/node-server';
import { createConnectors } from '@sandpit/connectors';
import type { ConnectorMode, Model } from '@sandpit/connectors';
import { GOLDEN_TEMPLATES, GoldenError, golden } from './golden.js';
import type { GoldenTemplate } from './golden.js';
import { createPit } from './server.js';
import { SettingsError, readPitSettings } from './settings.js';

const USAGE = [
  'usage:',
  '  pit serve',
  `  pit golden [--kind ${GOLDEN_TEMPLATES.join('|')}] [--alias <alias>] [--port <port>]`,
].join('\n');

const DEFAULT_BUILDER_MODEL = 'claude-sonnet-5-6';
const MODES: readonly ConnectorMode[] = ['gateway', 'direct', 'local', 'replay'];

type Env = Record<string, string | undefined>;

function homeOf(env: Env): string {
  const home = env.HOME;
  if (!home) throw new Error('HOME is not set');
  return home;
}

/** The model the builder uses, from the environment. With nothing set there is none, and `/build` says so. */
export function modelFromEnv(env: Env): Model {
  const mode = (MODES as readonly string[]).includes(env.SANDPIT_CONNECTORS ?? '') ? (env.SANDPIT_CONNECTORS as ConnectorMode) : 'local';
  const config: Parameters<typeof createConnectors>[0] = { mode };
  if (env.SANDPIT_GATEWAY) config.gatewayBase = env.SANDPIT_GATEWAY;
  if (env.SANDPIT_CONN_ANTHROPIC) config.connections = { anthropic: env.SANDPIT_CONN_ANTHROPIC };
  if (env.SANDPIT_FIXTURES) config.fixturesDir = env.SANDPIT_FIXTURES;
  // Direct mode is for laptop development only; a Sprite never holds a key.
  if (mode === 'direct' && env.ANTHROPIC_API_KEY) config.keys = { anthropic: env.ANTHROPIC_API_KEY };
  return createConnectors(config).model;
}

function parseFlags(args: string[], names: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as string;
    const eq = arg.indexOf('=');
    const name = arg.startsWith('--') ? arg.slice(2, eq < 0 ? undefined : eq) : '';
    if (!names.includes(name)) throw new UsageError(`unknown option ${arg}`);
    const value = eq < 0 ? args[i + 1] : arg.slice(eq + 1);
    if (value === undefined) throw new UsageError(`--${name} needs a value`);
    if (eq < 0) i += 1;
    out.set(name, value);
  }
  return out;
}

class UsageError extends Error {}

function runServe(env: Env): Promise<number> {
  const home = homeOf(env);
  const settings = readPitSettings(home);
  const port = Number(env.PORT ?? settings.port ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError('PORT is not a port number');
  // A real Sprite's root is "/" and its service is reached from the Line; anywhere else stays on this machine.
  const hostname = env.PIT_HOST ?? (env.SANDPIT_ROOT === '/' ? '0.0.0.0' : '127.0.0.1');
  const app = createPit({ home, env, model: modelFromEnv(env), modelId: env.SANDPIT_MODEL_BUILDER || DEFAULT_BUILDER_MODEL, role: settings.role ?? 'child' });
  return new Promise<number>((done) => {
    const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
      process.stdout.write(`pit listening on ${hostname}:${info.port}\n`);
    });
    server.on('error', (err: Error) => {
      process.stderr.write(`pit: could not listen on port ${port}: ${(err as { code?: string }).code ?? err.name}\n`);
      done(1);
    });
    const stop = (): void => {
      server.close(() => done(0));
      setTimeout(() => done(0), 1500).unref();
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  });
}

async function runGolden(args: string[], env: Env): Promise<number> {
  const flags = parseFlags(args, ['template', 'kind', 'alias', 'port']);
  const template = flags.get('kind') ?? flags.get('template') ?? 'cat';
  if (!(GOLDEN_TEMPLATES as readonly string[]).includes(template)) throw new UsageError(`unknown template ${template}`);
  const port = Number(flags.get('port') ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError('--port is not a port number');
  const result = await golden({
    home: homeOf(env),
    env,
    template: template as GoldenTemplate,
    alias: flags.get('alias') ?? env.SANDPIT_ALIAS ?? 'sample',
    port,
    log: (text) => { process.stdout.write(`${text}\n`); },
  });
  process.stdout.write(`golden pit ready: ${result.gameDir} at ${result.head.slice(0, 12)}, play-test works${result.offline ? '' : ' (npm used the registry)'}\n`);
  return 0;
}

export async function main(argv: string[], env: Env = process.env): Promise<number> {
  const [command, ...args] = argv;
  try {
    if (command === 'serve' && args.length === 0) return await runServe(env);
    if (command === 'golden') return await runGolden(args, env);
    process.stderr.write(`${command === undefined ? '' : `unknown command ${command}\n`}${USAGE}\n`);
    return 2;
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`${err.message}\n${USAGE}\n`);
      return 2;
    }
    if (err instanceof SettingsError || err instanceof GoldenError) {
      process.stderr.write(`${err.message}\n`);
      return 1;
    }
    process.stderr.write(`pit: ${err instanceof Error ? err.message : 'failed'}\n`);
    return 1;
  }
}

main(process.argv.slice(2)).then((code) => {
  process.exit(code);
});
