// pnpm checkup: checks that this checkout can run Sandpit, and prints one plain line for each check.
// A needed check that fails makes the exit code 1. A note never does.
// Connector ids and keys are named when set. Their values are never read into a line.
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export type Env = Record<string, string | undefined>;
export interface Check { name: string; ok: boolean; needed: boolean; text: string }

export const NODE_MIN = 22;
export const DRIVERS = ['local', 'sprites'] as const;
export const CONNECTOR_MODES = ['gateway', 'direct', 'local', 'replay'] as const;
export const CONNECTION_NAMES = ['SANDPIT_CONN_ANTHROPIC', 'SANDPIT_CONN_DEEPGRAM', 'SANDPIT_CONN_PINECONE', 'SANDPIT_CONN_BOX', 'SANDPIT_CONN_SPRITES', 'SANDPIT_CONN_WRECKER'] as const;
/** What `pnpm build` leaves behind, from the repo root. */
export const BUILD_FILES = ['apps/line/dist/line.mjs', 'apps/line/dist/cli.mjs', 'apps/line/web/dist/app.js', 'apps/pit/dist/pit.mjs'] as const;

export function checkNode(version: string): Check {
  const major = Number(version.replace(/^v/u, '').split('.')[0]);
  const ok = Number.isInteger(major) && major >= NODE_MIN;
  return { name: 'node', ok, needed: true, text: ok ? `Node ${version} is new enough` : `Node ${version} is too old: Sandpit needs Node ${NODE_MIN} or newer` };
}

export function checkBuild(repoDir: string, has: (path: string) => boolean = existsSync): Check {
  const missing = BUILD_FILES.filter((file) => !has(join(repoDir, file)));
  const ok = missing.length === 0;
  return { name: 'build', ok, needed: true, text: ok ? 'the build is there' : `the build is missing ${missing.join(', ')}: run pnpm build` };
}

/** The port a Line would listen on: SANDPIT_PORT when it names one, else 8787. */
export function wantedPort(env: Env): number {
  const named = (env.SANDPIT_PORT ?? '').trim();
  const port = /^\d{1,5}$/u.test(named) ? Number(named) : NaN;
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 8787;
}

export function checkPort(port: number, free: boolean): Check {
  return { name: 'port', ok: free, needed: false, text: free ? `port ${port} is free` : `port ${port} is in use: stop what holds it or set SANDPIT_PORT` };
}

export function checkModes(env: Env): Check {
  const driver = env.SANDPIT_DRIVER || 'local';
  const connectors = env.SANDPIT_CONNECTORS || 'local';
  const bad: string[] = [];
  if (!(DRIVERS as readonly string[]).includes(driver)) bad.push(`SANDPIT_DRIVER must be one of ${DRIVERS.join(', ')}`);
  if (!(CONNECTOR_MODES as readonly string[]).includes(connectors)) bad.push(`SANDPIT_CONNECTORS must be one of ${CONNECTOR_MODES.join(', ')}`);
  const ok = bad.length === 0;
  const where = driver === 'local' ? 'the laptop stand-in' : 'Sprites';
  return { name: 'modes', ok, needed: true, text: ok ? `modes: driver ${driver} (${where}), connectors ${connectors}` : bad.join('; ') };
}

/** Which connector ids are set. Names go in the line, values never do. */
export function checkConnections(env: Env): Check {
  const set = CONNECTION_NAMES.filter((name) => (env[name] ?? '') !== '');
  const unset = CONNECTION_NAMES.filter((name) => (env[name] ?? '') === '');
  const gateway = (env.SANDPIT_CONNECTORS || 'local') === 'gateway';
  const said = `connector ids set: ${set.length ? set.join(', ') : 'none'}`;
  if (!gateway) return { name: 'connectors', ok: true, needed: false, text: `${said} (not used in this mode)` };
  const ok = unset.length === 0;
  return { name: 'connectors', ok, needed: false, text: ok ? said : `${said}; not set: ${unset.join(', ')} (stand-ins take their place)` };
}

export function checkStart(result: { ok: boolean; where?: string; ms?: number; why?: string }): Check {
  return {
    name: 'start', ok: result.ok, needed: true,
    text: result.ok ? `a Line started and stopped (${result.where ?? 'laptop stand-in'}) in ${result.ms ?? 0} ms` : `a Line did not start on the stand-in: ${result.why ?? 'no reason given'}`,
  };
}

export interface ProbeResult { ran: boolean; toolFound?: boolean; failed?: string[]; why?: string }

export function checkControl(driver: string, probe: ProbeResult): Check {
  if (driver !== 'sprites') return { name: 'control', ok: true, needed: false, text: 'control probe skipped: not on a Sprite' };
  if (probe.why) return { name: 'control', ok: false, needed: true, text: `control probe failed: ${probe.why}` };
  if (!probe.ran) return { name: 'control', ok: true, needed: false, text: 'control probe skipped: this driver uses the HTTP API with a token' };
  if (!probe.toolFound) return { name: 'control', ok: false, needed: true, text: 'control probe failed: the sprite tool was not found' };
  const failed = probe.failed ?? [];
  return { name: 'control', ok: failed.length === 0, needed: true, text: failed.length === 0 ? 'control probe passed' : `control probe failed for: ${failed.join(', ')}` };
}

export function line(check: Check): string {
  return `${check.ok ? 'ok  ' : check.needed ? 'FAIL' : 'note'} ${check.text}`;
}

/** 1 when a needed check failed, else 0. */
export function exitCode(checks: Check[]): number {
  return checks.some((check) => check.needed && !check.ok) ? 1 : 0;
}

const portFree = (port: number): Promise<boolean> => new Promise((done) => {
  const server = createServer();
  server.once('error', () => done(false));
  server.listen(port, '127.0.0.1', () => { server.close(() => done(true)); });
});

/** A short reason with nothing key-like in it. */
const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split('\n')[0]!.replace(/[A-Za-z0-9_-]{24,}/gu, '[hidden]').slice(0, 160);

async function startAndStop(repoDir: string): Promise<{ ok: boolean; where?: string; ms?: number; why?: string }> {
  const t0 = Date.now();
  try {
    const { startLine } = await import('../apps/line/src/index.js');
    const env = { SANDPIT_DRIVER: 'local', SANDPIT_CONNECTORS: 'local', SANDPIT_DATA: join(repoDir, '.sandpit', 'doctor'), SANDPIT_ALIAS: 'doctor', SANDPIT_PORT: '0' };
    const running = await startLine(env, { port: 0, pit: false });
    try {
      const res = await fetch(`${running.url}/api/health`);
      const body = (await res.json()) as { ok?: boolean; where?: string };
      if (!res.ok || body.ok !== true) return { ok: false, why: `the health check answered ${res.status}` };
      return { ok: true, where: body.where ?? 'the laptop stand-in', ms: Date.now() - t0 };
    } finally {
      await running.close();
    }
  } catch (err) {
    return { ok: false, why: reason(err) };
  }
}

async function controlProbe(env: Env): Promise<ProbeResult> {
  try {
    const { createWorld, probeControl } = await import('../apps/line/src/index.js');
    const world = createWorld({ env });
    try {
      const report = await probeControl(world);
      if (!report) return { ran: false };
      return { ran: true, toolFound: report.toolFound, failed: report.forms.filter((form) => form.probed && form.ok === false).map((form) => form.name) };
    } finally {
      await world.close();
    }
  } catch (err) {
    return { ran: false, why: reason(err) };
  }
}

export async function runDoctor(options: { env?: Env; repoDir?: string; print?: (text: string) => void } = {}): Promise<{ checks: Check[]; code: number }> {
  const env = options.env ?? process.env;
  const repoDir = options.repoDir ?? join(import.meta.dirname, '..');
  const print = options.print ?? ((text: string) => { process.stdout.write(`${text}\n`); });
  const checks: Check[] = [];
  const add = (check: Check): void => { checks.push(check); print(line(check)); };
  add(checkNode(process.version));
  const build = checkBuild(repoDir);
  add(build);
  const port = wantedPort(env);
  add(checkPort(port, await portFree(port)));
  const modes = checkModes(env);
  add(modes);
  add(checkConnections(env));
  add(checkStart(build.ok ? await startAndStop(repoDir) : { ok: false, why: 'there is no build to start' }));
  const driver = env.SANDPIT_DRIVER || 'local';
  add(checkControl(driver, driver === 'sprites' && modes.ok ? await controlProbe(env) : { ran: false }));
  const code = exitCode(checks);
  print(code === 0 ? 'checkup: all needed checks passed' : 'checkup: a needed check failed');
  return { checks, code };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { code } = await runDoctor();
  process.exit(code);
}
