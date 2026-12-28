// The two things the bench needs from the pit: a clean machine to fork from and the play-test.
// The bench scripts take both as arguments. These defaults stand in until the pit's own
// functions are passed in by the command line entry (src/cli.ts).

import type { Golden, MakeGolden, Playtest, Verdict } from './types.js';

export const PIT_HOOKS_NOT_WIRED = 'pit hooks not wired';

export const makeGolden: MakeGolden = async (): Promise<Golden> => {
  throw new Error(PIT_HOOKS_NOT_WIRED);
};

export const playtest: Playtest = async (): Promise<Verdict> => {
  throw new Error(PIT_HOOKS_NOT_WIRED);
};
