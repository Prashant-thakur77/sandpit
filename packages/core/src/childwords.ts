// Every sentence a child reads or hears when something happens, keyed, with its spoken form.
// Source: the copy sections of the specs, held in data/childwords.json.
// Nothing shown to a child comes from a raw exception.
import { CHILD_WORDS } from './data.js';
import { classifyRun } from './tools.js';
import type { Category, Game, PlaytestVerdict } from './types.js';

export type StepKey = keyof typeof CHILD_WORDS.steps;
export type LineKey = keyof typeof CHILD_WORDS.lines;
export type ErrorButton = 'go-back' | 'try-again';

export type ErrorCode =
  | 'budget-turns' | 'budget-seconds' | 'budget-usd' | 'guest-budget' | 'bad-settings'
  | 'needs-flag' | 'needs-coin' | 'rules-error' | 'threw' | 'hero-stuck' | 'nothing-changed'
  | 'not-built' | 'kit-missing' | 'no-game' | 'tool-broken' | 'no-model' | 'model-failed'
  | 'npm-failed' | 'pit-unreachable' | 'checkpoint-failed' | 'dot-not-saved' | 'disk-full'
  | 'at-limit' | 'no-room' | 'not-found' | 'needed' | 'full' | 'busy'
  | 'nothing-to-see' | 'no-score' | 'cannot-win' | 'falls-forever' | 'unclear';

export interface ErrorCause {
  code: ErrorCode;
  /** The word the child used, for the rule notes. */
  word?: string;
  /** Who the note is about, when it is not the hero. */
  who?: string;
  /** True when a broken dot was made, so going back is offered. */
  brokenDot?: boolean;
}

export interface ErrorWords {
  /** The row in the table, E1 to E28. */
  code: string;
  shown: string;
  spoken: string;
  buttons: ErrorButton[];
  /** True when "Your game is the same as before." follows on screen. */
  nothingChanged: boolean;
}

interface ErrorRow { id: string; code: string; shown: string; spoken: string; buttons: string[]; nothingChanged?: boolean }

export const ERROR_ROWS: readonly ErrorRow[] = CHILD_WORDS.errors;
export const ERROR_CODES: readonly ErrorCode[] = ERROR_ROWS.map((r) => r.code as ErrorCode);
export const STEPS: Readonly<Record<StepKey, string>> = CHILD_WORDS.steps;

/** A fixed line, as shown. */
export function line(key: LineKey): string {
  return CHILD_WORDS.lines[key];
}

/** A fixed line, as spoken. The spoken form drops marks a voice reads badly. */
export function spokenLine(key: LineKey): string {
  const spoken: Record<string, string> = CHILD_WORDS.spoken;
  return spoken[key] ?? CHILD_WORDS.lines[key];
}

export const LINE_KEYS: readonly LineKey[] = Object.keys(CHILD_WORDS.lines) as LineKey[];

export interface StepEvent {
  kind: 'tool' | 'phase';
  /** A tool name (read_file, write_file, run) or a phase name. */
  name: string;
  /** The path or the command. */
  arg?: string;
  /** The tool returned an error, or a play-test in the loop said not works. */
  failed?: boolean;
  /** The tool call was not allowed. */
  refused?: boolean;
}

const PHASES: Readonly<Record<string, StepKey>> = {
  'pre-checkpoint': 'pre-checkpoint',
  'rule-matched': 'rule-matched',
  'quick-chosen': 'quick-chosen',
  'builder-start': 'builder-start',
  'playtest': 'playtest',
  'rate-wait': 'rate-wait',
  'd-checkpoint': 'd-checkpoint',
  'takeover': 'takeover',
};

function fileName(path: string | undefined): string {
  return (path ?? '').replace(/^(\.\/)+/u, '');
}

/** The key of the step sentence for one thing that happened. */
export function stepKey(ev: StepEvent): StepKey {
  if (ev.kind === 'phase') return PHASES[ev.name] ?? 'look-around';
  if (ev.refused) return 'refused';
  if (ev.name === 'read_file') {
    const f = fileName(ev.arg);
    return f === 'game.json' ? 'read-game' : f === 'rules.js' ? 'read-rules' : 'look-around';
  }
  if (ev.name === 'write_file') {
    if (ev.failed) return 'did-not-fit';
    const f = fileName(ev.arg);
    return f === 'game.json' ? 'write-game' : f === 'rules.js' ? 'write-rules' : 'write-other';
  }
  if (ev.name === 'run') {
    const run = classifyRun(ev.arg ?? '');
    if (!run) return 'refused';
    switch (run.kind) {
      case 'build': return ev.failed ? 'did-not-fit' : 'build';
      case 'playtest': return ev.failed ? 'not-yet' : 'playtest';
      case 'npm-install': return 'npm-install';
      case 'npm-uninstall': return 'npm-uninstall';
      case 'node-tool': return 'node-tool';
      default: return 'look-around';
    }
  }
  return 'refused';
}

/** The sentence the child sees for one thing that happened. Table in builder.md 4.5. */
export function stepText(ev: StepEvent): string {
  return STEPS[stepKey(ev)];
}

/** The step sentence for a builder tool call, from the tool's name and input. */
export function toolStep(name: string, input: { path?: unknown; command?: unknown }, result?: { error?: boolean; refused?: boolean }): string {
  const arg = typeof input.path === 'string' ? input.path : typeof input.command === 'string' ? input.command : undefined;
  return stepText({ kind: 'tool', name, ...(arg !== undefined ? { arg } : {}), failed: result?.error === true, refused: result?.refused === true });
}

/** The same sentence is never sent twice in a row. Returns null when `next` repeats `previous`. */
export function nextStep(previous: string | null, next: string): string | null {
  return previous === next ? null : next;
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/gu, (whole, key: string) => vars[key] ?? whole);
}

/** The row for a failure, in words a child can read and hear. Table in builder.md 4.6. */
export function errorText(cause: ErrorCause, game: Pick<Game, 'hero'> | null): ErrorWords {
  const row = ERROR_ROWS.find((r) => r.code === cause.code);
  if (!row) throw new Error(`no child words for ${cause.code}`);
  const hero = cause.who ?? game?.hero.name ?? 'It';
  const vars = { hero, word: cause.word ?? 'that' };
  const buttons: ErrorButton[] = [];
  for (const b of row.buttons) {
    if (b === 'go-back' || (b === 'go-back-if-broken' && cause.brokenDot === true)) buttons.push('go-back');
    else if (b === 'try-again') buttons.push('try-again');
  }
  return { code: row.id, shown: fill(row.shown, vars), spoken: fill(row.spoken, vars), buttons, nothingChanged: row.nothingChanged === true };
}

/** Which failure a play-test verdict is. Null when the verdict says it works. */
export function causeOfVerdict(verdict: Pick<PlaytestVerdict, 'works' | 'reason' | 'detail'>): ErrorCause | null {
  if (verdict.works) return null;
  const detail = verdict.detail ?? '';
  if (/ENOSPC/u.test(detail)) return { code: 'disk-full', brokenDot: true };
  switch (verdict.reason) {
    case 'bad-settings': return { code: 'bad-settings', brokenDot: true };
    case 'rules-error': return { code: 'rules-error', brokenDot: true };
    case 'threw': return { code: /sandpit tool missing/u.test(detail) ? 'tool-broken' : 'threw', brokenDot: true };
    case 'hero-stuck': return { code: 'hero-stuck', brokenDot: true };
    case 'nothing-changed': return { code: 'nothing-changed', brokenDot: true };
    case 'not-built': return { code: /kit not installed/u.test(detail) ? 'kit-missing' : 'not-built', brokenDot: true };
    case 'no-game': return { code: 'no-game', brokenDot: true };
    case 'nothing-to-see': return { code: 'nothing-to-see', brokenDot: true };
    case 'no-score': return { code: 'no-score', brokenDot: true };
    case 'cannot-win': return { code: 'cannot-win', brokenDot: true };
    case 'falls-forever': return { code: 'falls-forever', brokenDot: true };
    default: return { code: 'bad-settings', brokenDot: true };
  }
}

/** Which failure a list of settings errors is, when nothing was changed. */
export function causeOfSchemaErrors(errors: readonly string[]): ErrorCause {
  if (errors.some((e) => e.includes('win reach-flag needs a flag'))) return { code: 'needs-flag' };
  if (errors.some((e) => e.includes('win collect-all needs a coin'))) return { code: 'needs-coin' };
  return { code: 'bad-settings' };
}

/** The label on the sorted strip while a category is at work. */
export function sortedLabel(category: Category): string {
  return CHILD_WORDS.sortedLabels[category];
}

/** The button label for a category in a review. Null for the one that is never a button. */
export function reviewLabel(category: Category): string | null {
  const labels: Record<string, string> = CHILD_WORDS.reviewLabels;
  return labels[category] ?? null;
}

export const KNOWN_RULES: readonly string[] = CHILD_WORDS.knownRules;

/** Every child-facing string in the table, for copy checks. */
export function allChildCopy(): string[] {
  return [
    ...Object.values(CHILD_WORDS.steps),
    ...ERROR_ROWS.flatMap((r) => [r.shown, r.spoken]),
    ...Object.values(CHILD_WORDS.lines),
    ...Object.values(CHILD_WORDS.spoken),
    ...Object.values(CHILD_WORDS.sortedLabels),
    ...Object.values(CHILD_WORDS.reviewLabels),
    ...CHILD_WORDS.knownRules,
  ];
}
