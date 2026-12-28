// Checks that should come out empty. These two need only a driver, a clean checkpoint and the
// play-test. If either fails, the wreck tables can not be trusted and scoring stops.

import type { SpriteDriver } from '@sandpit/drivers';
import type { EvidenceWriter } from './evidence.js';
import { CONTROLS_FILE } from './evidence.js';
import { GOOD_CHECKPOINT, nextForkName, runOne } from './run-wrecks.js';
import type { RunOptions } from './run-wrecks.js';
import type { ControlLine, ControlRun, Golden, Wreck } from './types.js';

export const NOOP_WRECK: Wreck = { id: 'no-op', kind: 'control', name: 'Do nothing', commands: ['true'] };
export const NOOP_RUNS = 20;

/** The wreck that does nothing, through the full run procedure. It must never be flagged as broken. */
export async function noopWreckControl(options: RunOptions, runs: number = NOOP_RUNS): Promise<ControlRun> {
  let broke = 0;
  let errored = 0;
  for (let run = 1; run <= runs; run++) {
    const line = await runOne(options, NOOP_WRECK, 'slider', run);
    if (line.broke === true) broke++;
    if (line.error) errored++;
  }
  return {
    control: 'noop-wreck',
    expected: `0 of ${runs} runs flagged broken, 0 stopped with an error`,
    got: `${broke} of ${runs} runs flagged broken, ${errored} stopped with an error`,
    pass: broke === 0 && errored === 0,
  };
}

const HASH_COMMAND = 'find "$HOME" "$SANDPIT_ROOT" -type f -exec sha256sum {} + | sort -u';

/** sha256 of every file under the home folder and the Sandpit root, keyed by path. */
export async function hashMachine(driver: SpriteDriver, name: string): Promise<Map<string, string>> {
  const result = await driver.exec(name, HASH_COMMAND, { timeoutMs: 300_000 });
  if (result.timedOut) throw new Error('hashing the machine ran out of time');
  const out = new Map<string, string>();
  for (const row of result.stdout.split('\n')) {
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(row);
    if (match) out.set(match[2]!, match[1]!);
  }
  return out;
}

/** How many paths differ between two hash lists: changed, missing or new. */
export function countDifferences(before: Map<string, string>, after: Map<string, string>): number {
  let differ = 0;
  for (const [path, hash] of before) if (after.get(path) !== hash) differ++;
  for (const path of after.keys()) if (!before.has(path)) differ++;
  return differ;
}

export interface RestoreControlOptions {
  driver: SpriteDriver;
  golden: Golden;
  /** For the harness's own tests: runs between the restore and the second hash. */
  afterRestore?: (driver: SpriteDriver, name: string) => Promise<void>;
}

/** Restoring to the checkpoint just taken must leave every file's sha256 unchanged. */
export async function restoreToCurrentControl(options: RestoreControlOptions): Promise<ControlRun> {
  const { driver, golden } = options;
  const expected = '0 files differ';
  let fork: string | null = null;
  try {
    fork = (await nextForkName(driver)).name;
    await driver.fork(golden.sprite, golden.checkpoint, fork);
    await driver.start(fork);
    await driver.checkpoint(fork, GOOD_CHECKPOINT, 'restore-to-current control');
    const before = await hashMachine(driver, fork);
    await driver.restore(fork, GOOD_CHECKPOINT);
    if (options.afterRestore) await options.afterRestore(driver, fork);
    const after = await hashMachine(driver, fork);
    const differ = countDifferences(before, after);
    if (before.size === 0) {
      return { control: 'restore-to-current', expected, got: 'no files were hashed', pass: false };
    }
    return {
      control: 'restore-to-current',
      expected,
      got: `${differ} ${differ === 1 ? 'file differs' : 'files differ'} of ${before.size}`,
      pass: differ === 0,
    };
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    return { control: 'restore-to-current', expected, got: `stopped with an error: ${text.slice(0, 300)}`, pass: false };
  } finally {
    if (fork) {
      try {
        if (await driver.get(fork)) await driver.destroy(fork);
      } catch {
        // Left for the next clean-up; the control's result stands.
      }
    }
  }
}

export interface RunControlsOptions extends RunOptions {
  writer: EvidenceWriter;
  noopRuns?: number;
}

/** Runs both controls and writes one line each to controls.jsonl. */
export async function runControls(options: RunControlsOptions): Promise<{ allPass: boolean; lines: ControlLine[] }> {
  const lines: ControlLine[] = [];
  lines.push(await options.writer.append(CONTROLS_FILE, await noopWreckControl(options, options.noopRuns ?? NOOP_RUNS)));
  lines.push(
    await options.writer.append(CONTROLS_FILE, await restoreToCurrentControl({ driver: options.driver, golden: options.golden })),
  );
  return { allPass: lines.every((line) => line.pass), lines };
}
