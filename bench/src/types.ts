// Shapes shared by the bench scripts, the table functions and the tests.
// The evidence line shapes are the ones in the contracts for docs/evidence/.

import type { SpriteDriver } from '@sandpit/drivers';

export type Where = 'laptop stand-in' | 'wreck fork' | 'guest fork' | 'child sprite';
export type Origin = 'scripted' | 'crew' | 'guest';
export type Arm = 'slider' | 'git' | 'git+reinstall';

export const ARMS: readonly Arm[] = ['slider', 'git', 'git+reinstall'];
export const ORIGINS: readonly Origin[] = ['scripted', 'crew', 'guest'];

/** Added to every evidence line. */
export interface Stamp {
  ran_at: string;
  where: Where;
  driver: string;
  git_sha: string;
}

/** One wreck run, before the stamp is added. */
export interface WreckRun {
  wreck_id: string;
  origin: Origin;
  kind: string;
  arm: Arm;
  run: number;
  /** True when the play-test failed after the wreck. Null when the run stopped before that check. */
  broke: boolean | null;
  /** True when a play-test passed inside the time limit. Null when no recovery was tried. */
  recovered: boolean | null;
  /** Seconds from the start of the recovery to the passing play-test, or to giving up. */
  seconds: number | null;
  /** What the last play-test said. */
  verdict_reason: string;
  /** Present when the run did not finish as planned. */
  error?: string;
  /** Present when the run was measured but its machine could not be destroyed afterwards. */
  cleanup_error?: string;
}
export type WreckLine = WreckRun & Stamp;

export interface TimingRun {
  op: string;
  ms: number | null;
  error?: string;
}
export type TimingLine = TimingRun & Stamp;

export interface ControlRun {
  control: string;
  expected: string;
  got: string;
  pass: boolean;
}
export type ControlLine = ControlRun & Stamp;

/** What the play-test said about one machine. */
export interface Verdict {
  works: boolean;
  reason: string;
}

/** Runs the play-test on a machine. Supplied by the pit; the bench never decides "works" itself. */
export type Playtest = (driver: SpriteDriver, name: string) => Promise<Verdict>;

/** The clean machine every run is forked from. */
export interface Golden {
  sprite: string;
  checkpoint: string;
}

/** Makes the clean machine and its checkpoint. Supplied by the pit. */
export type MakeGolden = (driver: SpriteDriver, name: string) => Promise<Golden>;

export type Expectation = 'recovers' | 'does not' | 'may not break' | 'not broken';

/** One entry of bench/wrecks/scripted.json. `expect` is an expectation written before any run, not a result. */
export interface Wreck {
  id: string;
  kind: string;
  name: string;
  commands: string[];
  guest?: boolean;
  expect?: { slider: Expectation; git: Expectation; gitReinstall: Expectation };
}
