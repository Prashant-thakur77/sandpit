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

/** Who wrote a sentence of the paths run: us, or a writer that saw only a short description of the product. */
export type SentenceOrigin = 'own' | 'outside';

/**
 * What became of one sentence said to the change loop with no model:
 * `rule` (the plain-code rule path made a dot), `needs-helper` (no rule matched and no model is set),
 * `rule-said-no` (a rule matched and declined: nothing to change, no room, at a limit),
 * `refused` (the personal-detail filter), `review` (the sorter was unsure and showed a choice),
 * `not-a-change` (the sorter put it in another category) and `error` (the run stopped early).
 */
export type PathOutcome = 'rule' | 'needs-helper' | 'rule-said-no' | 'refused' | 'review' | 'not-a-change' | 'error';

export const PATH_OUTCOMES: readonly PathOutcome[] = ['rule', 'needs-helper', 'rule-said-no', 'refused', 'review', 'not-a-change', 'error'];

/** One sentence of the paths run, before the stamp is added. */
export interface PathRun {
  sentence_id: string;
  origin: SentenceOrigin;
  size: string;
  /** The path the change took, when a dot was made. */
  path: string | null;
  /** What the play-test said of the dot. Null when no dot was made. */
  works: boolean | null;
  /** From the sentence going in until the Line's last event, by our own clock. */
  seconds: number | null;
  usd: number;
  outcome: PathOutcome;
  /** The sorter's category when it was not a change. */
  category?: string;
  /** What the Line told the child when no dot was made. */
  said?: string;
  model: 'none';
  error?: string;
  cleanup_error?: string;
}
export type PathLine = PathRun & Stamp;

export type MemoryMode = 'fused' | 'keyword' | 'dense';
export const MEMORY_MODES: readonly MemoryMode[] = ['fused', 'keyword', 'dense'];

/** One search of one go-back phrase, before the stamp is added. */
export interface MemoryRun {
  phrase_id: string;
  origin: string;
  mode: MemoryMode;
  /** Phrases with an even number in order of arrival set the thresholds; the odd ones are reported. */
  split: 'tune' | 'report';
  right_dot: number;
  /** The place of the right dot among the hits, 1 for the best. Null when it was not among them. */
  rank_of_right: number | null;
  decision: 'jump' | 'review' | 'none';
  jumped: boolean;
  jumped_right: boolean;
  /** True when the right dot is the one the line was already at, which a search leaves out. */
  right_is_current: boolean;
  error?: string;
}
export type MemoryLine = MemoryRun & Stamp;
