// Starting a new game: the kinds the kit offers, with one line each, and whether a new game may start.
// The names come from the kit's own list at run time; nothing here names a kind.
import { filterOk } from './filter.js';

export interface KindChoice { kind: string; title: string; line: string }

/** The most games one child has side by side. Each game is a machine of its own. */
export const MAX_GAMES = 4;
export const KIND_LINE_MAX = 90;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

function winLine(rules: Rec | undefined): string {
  if (rules?.win === 'reach-flag') return 'Get to the flag.';
  if (rules?.win === 'collect-all') return 'Get all the coins.';
  if (rules?.win === 'survive') return typeof rules.seconds === 'number' ? `Stay alive for ${rules.seconds} seconds.` : 'Stay alive.';
  return 'Play it, then change it.';
}

function tidy(text: string, fallback: string): string {
  const one = text.replace(/\s+/gu, ' ').trim();
  if (one === '' || !filterOk(one)) return fallback;
  return one.length > KIND_LINE_MAX ? `${one.slice(0, KIND_LINE_MAX - 3)}...` : one;
}

/**
 * The picker's rows. `names` is the kit's list; `templates` holds each kind's starting settings;
 * `about` is the kit's own one-line descriptions when it has them. A kind with no description
 * gets one made from its settings: who you are and how you win.
 */
export function kindChoices(names: readonly string[], templates: Readonly<Record<string, unknown>>, about: Readonly<Record<string, unknown>> = {}): KindChoice[] {
  const out: KindChoice[] = [];
  for (const kind of names) {
    if (!/^[a-z][a-z0-9-]{0,23}$/u.test(kind) || out.some((k) => k.kind === kind)) continue;
    const t = isRec(templates[kind]) ? (templates[kind] as Rec) : {};
    const hero = isRec(t.hero) ? t.hero : {};
    const heroName = typeof hero.name === 'string' && hero.name !== '' ? hero.name.toLowerCase() : kind;
    const made = `You are a ${heroName}. ${winLine(isRec(t.rules) ? t.rules : undefined)}`;
    const given = about[kind];
    const said = typeof given === 'string' ? given : isRec(given) && typeof given.line === 'string' ? given.line : isRec(given) && typeof given.description === 'string' ? given.description
      : typeof t.about === 'string' ? t.about : typeof t.description === 'string' ? t.description : '';
    const fallbackTitle = `${kind.charAt(0).toUpperCase()}${kind.slice(1)} game`;
    out.push({ kind, title: tidy(typeof t.name === 'string' ? t.name : '', fallbackTitle), line: tidy(said, made) });
  }
  return out;
}

export function isKind(names: readonly string[], kind: unknown): kind is string {
  return typeof kind === 'string' && names.includes(kind);
}

/** The machine of game number `n` of an alias. Game 1 is the child's starting machine. */
export function gameMachine(pitName: string, n: number): string {
  return n <= 1 ? pitName : `${pitName}-g${n}`;
}

/** The words a child reads when a new game can not start, and when it has. Short words, short sentences. */
export const GAME_WORDS = {
  'guest': 'A guest plays the sample game.',
  'busy': 'I am still working on the last one. One moment.',
  'too-many': `You have ${MAX_GAMES} games. That is the most for now.`,
  'no-kind': 'I do not know that kind of game.',
  'not-here': 'I can not start a new game on this computer yet.',
  'failed': 'I could not start the new game. Your other game is fine.',
  'no-game': 'I can not find that game.',
  'started': 'Your new game is ready.',
  'switched': 'Here is your game.',
} as const;
export type GameWord = keyof typeof GAME_WORDS;

export type StartAnswer = { ok: true } | { ok: false; code: Exclude<GameWord, 'started' | 'switched'>; childText: string };

/** Whether a new game may start now. Guests never start one; a busy line waits; there is a most. */
export function mayStartGame(input: { guest: boolean; busy: boolean; games: number; kindKnown: boolean; canMake: boolean }): StartAnswer {
  const no = (code: Exclude<GameWord, 'started' | 'switched'>): StartAnswer => ({ ok: false, code, childText: GAME_WORDS[code] });
  if (input.guest) return no('guest');
  if (!input.kindKnown) return no('no-kind');
  if (!input.canMake) return no('not-here');
  if (input.busy) return no('busy');
  if (input.games >= MAX_GAMES) return no('too-many');
  return { ok: true };
}
