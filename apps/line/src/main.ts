// Starts the Line: the world from the environment, one local pit, the HTTP server.
import { serve } from '@hono/node-server';
import { tidyPairs } from './both.js';
import { probeControl } from './control.js';
import { newSetupCode } from './grownups.js';
import { prepareGuests, resetIdle, stopGuestPrep } from './guest.js';
import { purgeNotebook } from './notebook.js';
import { recover } from './recover.js';
import { createApp } from './server.js';
import { createWorld } from './world.js';
import type { Env, World, WorldOptions } from './world.js';

export interface RunningLine {
  world: World;
  port: number;
  url: string;
  close(): Promise<void>;
}

/** Makes the world, makes sure the child's pit is there, and listens. Port 0 picks a free port. */
export async function startLine(env: Env, options: Omit<WorldOptions, 'env'> & { port?: number; pit?: boolean; /** Make the guest machines ahead of time, behind everything else. */ guests?: boolean } = {}): Promise<RunningLine> {
  const world = createWorld({ ...options, env });
  // Under control by grants: each read-only command form is tried once, so a wrong form shows on the grown-up page at once.
  await probeControl(world).catch(() => null);
  if (options.pit !== false) await world.ensurePit(world.pitName());
  // What an earlier run left in the middle is put right: a cut-short change, open visits, a half-made pair.
  await recover(world).catch(() => []);
  const app = createApp(world);
  const wanted = options.port ?? world.port;
  const { server, port } = await new Promise<{ server: ReturnType<typeof serve>; port: number }>((done, fail) => {
    const s = serve({ fetch: app.fetch, port: wanted, hostname: env.SANDPIT_HOST || '127.0.0.1' }, (info) => done({ server: s, port: info.port }));
    s.on('error', fail);
  });
  const timer = setInterval(() => {
    void resetIdle(world).catch(() => 0);
    void tidyPairs(world).catch(() => 0);
    try { purgeNotebook(world); } catch { /* tried again next minute */ }
  }, 60_000);
  timer.unref();
  // Guest machines are made before a visitor asks for one. A failure here is tried again by the first visit.
  if (options.guests === true) void prepareGuests(world).catch(() => undefined);
  return {
    world, port, url: `http://localhost:${port}`,
    async close() {
      clearInterval(timer);
      await stopGuestPrep(world);
      await new Promise<void>((done) => { server.close(() => done()); setTimeout(done, 1500).unref(); });
      await world.close();
    },
  };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const line = await startLine(process.env, { guests: process.env.SANDPIT_GUEST_PREP !== '0' });
  process.stdout.write(`the Line is at ${line.url} (${line.world.where})\n`);
  // A new install prints its one-time setup link; the code is good once and for a day.
  if (line.world.db.kvGet('setup.state') === null) process.stdout.write(`grown-up setup: ${line.url}/grown-ups?setup=${newSetupCode(line.world)}\n`);
  const stop = (): void => { void line.close().then(() => process.exit(0)); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
