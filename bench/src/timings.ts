// The timing run: N checkpoint and restore pairs on one fork of the clean checkpoint.
// Every attempt is a line. A failed attempt has ms null and an error. Nothing is dropped.

import type { SpriteDriver } from '@sandpit/drivers';
import { safePlaytest } from './arms.js';
import type { EvidenceWriter } from './evidence.js';
import { timingsFile } from './evidence.js';
import { nextForkName } from './run-wrecks.js';
import type { Golden, Playtest, TimingLine, TimingRun } from './types.js';

export const TIMING_PAIRS = 100;
/** After a restore the game must play again within this long, or the attempt is a failure. */
export const PLAYING_LIMIT_MS = 60_000;
export const PLAYING_POLL_MS = 250;

export interface TimingsOptions {
  driver: SpriteDriver;
  golden: Golden;
  playtest: Playtest;
  writer: EvidenceWriter;
  /** Pairs to run. Default 100. */
  n?: number;
  /** Makes a small change so there is something to save. Default: writes a number to a file in the home folder. */
  change?: (driver: SpriteDriver, name: string, step: number) => Promise<void>;
  playingLimitMs?: number;
  playingPollMs?: number;
  /**
   * Awaited before each timed checkpoint and restore, outside the clock. The command line entry
   * uses it to wait until the rate limiter has room, so our own queue is never timed.
   */
  beforeOp?: () => Promise<void>;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function defaultChange(driver: SpriteDriver, name: string, step: number): Promise<void> {
  await driver.exec(name, `printf '%s\\n' ${step} > "$HOME/timing-change.txt"`, { timeoutMs: 30_000 });
}

export async function runTimings(options: TimingsOptions): Promise<TimingLine[]> {
  const { driver, golden, playtest, writer } = options;
  const n = options.n ?? TIMING_PAIRS;
  const change = options.change ?? defaultChange;
  const limit = options.playingLimitMs ?? PLAYING_LIMIT_MS;
  const poll = options.playingPollMs ?? PLAYING_POLL_MS;
  const file = timingsFile(writer.where);
  const out: TimingLine[] = [];
  const write = async (line: TimingRun) => {
    out.push(await writer.append(file, line));
  };

  let fork: string | null = null;
  try {
    fork = (await nextForkName(driver)).name;
    const t0 = Date.now();
    try {
      await driver.fork(golden.sprite, golden.checkpoint, fork);
      await write({ op: 'fork', ms: Date.now() - t0 });
    } catch (err) {
      await write({ op: 'fork', ms: null, error: message(err) });
      fork = null;
      return out;
    }
    await driver.start(fork);

    for (let i = 1; i <= n; i++) {
      const id = `t${i}`;
      let saved = false;
      try {
        await change(driver, fork, i * 2 - 1);
        if (options.beforeOp) await options.beforeOp();
        const start = Date.now();
        await driver.checkpoint(fork, id, 'timing run');
        await write({ op: 'checkpoint', ms: Date.now() - start });
        saved = true;
      } catch (err) {
        await write({ op: 'checkpoint', ms: null, error: message(err) });
      }
      if (!saved) {
        await write({ op: 'restore', ms: null, error: 'no checkpoint to restore' });
        await write({ op: 'restore-to-playing', ms: null, error: 'no checkpoint to restore' });
        continue;
      }
      try {
        await change(driver, fork, i * 2);
      } catch {
        // The restore is still timed; it just has less to undo.
      }
      if (options.beforeOp) await options.beforeOp();
      const start = Date.now();
      try {
        await driver.restore(fork, id);
        await write({ op: 'restore', ms: Date.now() - start });
      } catch (err) {
        await write({ op: 'restore', ms: null, error: message(err) });
        await write({ op: 'restore-to-playing', ms: null, error: 'the restore failed' });
        continue;
      }
      let playing: number | null = null;
      let reason = 'no-answer';
      for (;;) {
        const verdict = await safePlaytest(playtest, driver, fork);
        const elapsed = Date.now() - start;
        reason = verdict.reason;
        if (verdict.works) {
          playing = elapsed;
          break;
        }
        if (elapsed >= limit) break;
        await sleep(Math.min(poll, limit - elapsed));
      }
      if (playing !== null) await write({ op: 'restore-to-playing', ms: playing });
      else await write({ op: 'restore-to-playing', ms: null, error: `the game did not play again in time (${reason})` });
    }
    return out;
  } finally {
    if (fork) {
      try {
        if (await driver.get(fork)) await driver.destroy(fork);
      } catch {
        // Left for the next clean-up; the lines already written stand.
      }
    }
  }
}
