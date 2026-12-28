// The acts log: what the agent did by itself, in child words, each with its "because".
// Source: hackathon/specs/notebook.md section 4.4. These 13 kinds are the whole set.

export type ActKind =
  | 'opener' | 'went-back' | 'both-ways' | 'read-aloud' | 'asked-first' | 'night-skipped'
  | 'night-tried' | 'night-failed' | 'asked-grown-up' | 'card' | 'archive' | 'caught-up' | 'said-no';

export interface ActFacts {
  /** The child's own sentence that set the order. */
  said?: string;
  /** The idea or the sentence the act is about. */
  sentence?: string;
  n?: number;
  /** For `said-no`: why it was not passed on. */
  why?: 'personal-detail' | 'not-about-game';
}

const TABLE: Readonly<Record<ActKind, { text: string; because: string }>> = {
  'opener': { text: 'I told you where your game was left.', because: 'You opened your page.' },
  'went-back': { text: 'Your game broke, so I went back to the last one that worked.', because: 'You told me: "<said>"' },
  'both-ways': { text: 'I made it two ways so you could pick.', because: 'You told me: "<said>"' },
  'read-aloud': { text: 'I read things out loud today.', because: 'You told me: "<said>"' },
  'asked-first': { text: 'I asked before making a big change.', because: 'You told me: "<said>"' },
  'night-skipped': { text: 'I did not try your ideas last night.', because: 'You told me: "<said>"' },
  'night-tried': { text: 'I tried your idea "<sentence>" on a copy while you were away.', because: 'You said to do it later.' },
  'night-failed': { text: 'I tried your idea "<sentence>" but I could not make it work.', because: 'You said to do it later.' },
  'asked-grown-up': { text: 'I asked your grown-up if someone can watch your game.', because: 'You said: "<sentence>"' },
  'card': { text: 'I made a card of day one beside today and put it in your folder.', because: 'It is a new week.' },
  'archive': { text: 'I put an old version in your folder so it is not lost.', because: 'Your game computer keeps its newest saves, so old ones go to the folder.' },
  'caught-up': { text: 'I filed <n> versions that were waiting.', because: 'They were not in your folder yet.' },
  'said-no': { text: 'I did not pass on something you said.', because: 'It had a personal detail in it.' },
};

export const ACT_KINDS: readonly ActKind[] = Object.keys(TABLE) as ActKind[];
export const ACT_RULE_CROSSED = 'A rule you crossed out.';
export const ACT_IDEA_CROSSED = 'An idea you crossed out.';

export function isActKind(kind: string): kind is ActKind {
  return Object.hasOwn(TABLE, kind);
}

/** The finished text and because for an act. Null for a kind that is not one of the 13. */
export function actText(kind: string, facts: ActFacts = {}): { text: string; because: string } | null {
  if (!isActKind(kind)) return null;
  const row = TABLE[kind];
  const fill = (s: string) => s.replace('<said>', facts.said ?? '').replace('<sentence>', facts.sentence ?? '').replace('<n>', String(facts.n ?? 0));
  const because = kind === 'said-no' && facts.why === 'not-about-game' ? 'It was not about your game.' : row.because;
  return { text: fill(row.text), because: fill(because) };
}
