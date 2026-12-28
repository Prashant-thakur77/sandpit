// The Line's command for the automations: one job a run, one `nights` row, one JSON line.
// `cli night|tidy|guest-reset|timing-sample|weekly [--force] [--dry-run]`
// Exit 0 when the job ran or was skipped for a stated reason, 1 when it failed, 2 for a bad command.
import { NIGHT_JOBS } from '@sandpit/core';
import type { NightJob } from '@sandpit/core';
import { runJob } from './night.js';
import { createWorld } from './world.js';
import type { Env } from './world.js';

export const USAGE = `usage: cli ${NIGHT_JOBS.join('|')} [--force] [--dry-run]`;

export async function main(argv: string[], env: Env = process.env, out: (text: string) => void = (text) => { process.stdout.write(text); }): Promise<number> {
  const [job, ...flags] = argv;
  const unknown = flags.filter((f) => f !== '--force' && f !== '--dry-run');
  if (!job || !(NIGHT_JOBS as readonly string[]).includes(job) || unknown.length > 0) {
    out(`${USAGE}\n`);
    return 2;
  }
  const world = createWorld({ env });
  try {
    // The server may have the same database open: wait for it and do not fail.
    world.db.raw.exec('PRAGMA busy_timeout = 5000');
    const dryRun = flags.includes('--dry-run');
    const game = world.db.gameByAlias(world.alias);
    // Tidy-up and the weekly card read the child's machine; the night run and the samples work on forks.
    if (game && !dryRun && (job === 'tidy' || job === 'weekly')) await world.driver.start(game.sprite).catch(() => undefined);
    const result = await runJob(world, job as NightJob, { force: flags.includes('--force'), dryRun });
    out(`${JSON.stringify(result)}\n`);
    return result.ok ? 0 : 1;
  } finally {
    await world.close().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2)).then((code) => { process.exit(code); }, () => { process.exit(1); });
}
