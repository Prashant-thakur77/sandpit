// Command line entry for the bench scripts.
//   tsx src/cli.ts wrecks [--origin scripted] [--only <id>] [--runs 3]
//   tsx src/cli.ts controls
//   tsx src/cli.ts timings [--n 100]
//   tsx src/cli.ts report
// The driver comes from SANDPIT_DRIVER (default: the laptop stand-in). The stand-in keeps its
// machines in SANDPIT_DATA (default: .sandpit/bench/ in this repository).
// Nothing is written unless bench/RULES.md is committed and unchanged.

import { createOpsLimiter } from '@sandpit/core';
import { createDriverFromEnv } from '@sandpit/drivers';
import type { SpriteDriver } from '@sandpit/drivers';
import { runControls } from './controls.js';
import { createEvidenceWriter, rulesAreCommitted } from './evidence.js';
import { benchDataDir, createPitHooks, pitServiceCommand, waitForRoom } from './pit-hooks.js';
import { report } from './report.js';
import { loadScriptedWrecks, runWrecks } from './run-wrecks.js';
import { armRunCounts } from './tables.js';
import { runTimings } from './timings.js';
import type { Origin, Where } from './types.js';

const GOLDEN_SPRITE = 'pit-golden';

function flag(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'report') {
    process.stdout.write(await report());
    return 0;
  }
  if (command !== 'wrecks' && command !== 'controls' && command !== 'timings') {
    console.error('usage: cli.ts wrecks|controls|timings|report [--origin scripted] [--only <id>] [--runs 3] [--n 100]');
    return 2;
  }
  const rules = await rulesAreCommitted();
  if (!rules.ok) {
    console.error(`not running: ${rules.reason}. Commit the rules before any run.`);
    return 2;
  }

  const dataDir = benchDataDir(process.env);
  const limiter = createOpsLimiter();
  const driver: SpriteDriver = createDriverFromEnv(
    { ...process.env, SANDPIT_DATA: dataDir },
    { limiter, serviceCommand: pitServiceCommand() },
  );
  const { makeGolden, playtest } = createPitHooks({ dataDir, log: (line) => console.log(line) });
  const where: Where = driver.kind === 'local' ? 'laptop stand-in' : 'wreck fork';
  const writer = await createEvidenceWriter({ where, driver: driver.kind });
  try {
    const golden = await makeGolden(driver, GOLDEN_SPRITE);
    // A slider run needs one restore; the wait for room happens before the recovery clock starts.
    const base = { driver, golden, playtest, origin: 'scripted' as Origin, beforeRecovery: () => waitForRoom(limiter, 1) };

    if (command === 'timings') {
      const n = Number(flag(args, 'n') ?? 100);
      const lines = await runTimings({ driver, golden, playtest, writer, n, beforeOp: () => waitForRoom(limiter, 1) });
      const failed = lines.filter((line) => line.ms === null).length;
      console.log(`wrote ${lines.length} timing lines (${where}); ${failed} failed`);
      return 0;
    }

    // The controls run before every scoring run. If one fails, scoring stops.
    const controls = await runControls({ ...base, writer });
    for (const line of controls.lines) console.log(`${line.pass ? 'pass' : 'FAIL'} ${line.control}: ${line.got}`);
    if (!controls.allPass) {
      console.error('a control failed: not scoring');
      return 1;
    }
    if (command === 'controls') return 0;

    const origin = (flag(args, 'origin') ?? 'scripted') as Origin;
    if (origin !== 'scripted') {
      console.error('only the scripted list is run from here');
      return 2;
    }
    const only = flag(args, 'only');
    const all = loadScriptedWrecks();
    const wrecks = only ? all.filter((wreck) => wreck.id === only) : all;
    if (wrecks.length === 0) {
      console.error(`no wreck with the id ${only}`);
      return 2;
    }
    const runs = Number(flag(args, 'runs') ?? 3);
    const lines = await runWrecks({
      ...base,
      origin,
      wrecks,
      writer,
      runs,
      onLine: (line) =>
        console.log(
          `${line.wreck_id} ${line.arm} run ${line.run}: broke ${line.broke} recovered ${line.recovered} ${line.error ?? line.verdict_reason}`,
        ),
    });
    for (const count of armRunCounts(lines)) {
      console.log(`${count.arm}: recovered ${count.recovered} of ${count.of} runs; ${count.notBroken} not broken; ${count.errored} stopped with an error`);
    }
    return 0;
  } finally {
    await (driver as SpriteDriver & { close?: () => Promise<void> }).close?.();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  },
);
