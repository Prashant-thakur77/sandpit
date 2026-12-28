// The session opener: built from facts by a template. A model may reword it; code checks the
// rewording and throws it away if it holds a number or a word that is not in the facts.
// Source: hackathon/specs/notebook.md section 4.5.
import { OPENER_WORDS } from './data.js';
import { filterOk } from './filter.js';

export interface OpenerFacts {
  /** The current dot's sentence. Leave out for a new game. */
  sentence?: string;
  gameName?: string;
  /** Broken dots in the last finished session. */
  broken: number;
  /** Times the agent went back by itself in that session. */
  wentBack: number;
  /** Night attempts that wait for a yes or no. */
  nightWaiting: number;
}

export const OPENER_MAX_CHARS = 200;
export const OPENER_MAX_SENTENCES = 3;

const WORDS = new Set(OPENER_WORDS.words);
const NUMBER_WORDS = ['once', 'twice', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

function times(n: number): string {
  return n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;
}

/** Up to three template sentences, from the facts alone. */
export function buildOpener(facts: OpenerFacts): string {
  const out: string[] = [];
  if (facts.sentence !== undefined && facts.sentence.trim() !== '') out.push(`Last time you said: "${facts.sentence.trim()}".`);
  else if (facts.gameName !== undefined && facts.gameName.trim() !== '') out.push(`This is your new game, ${facts.gameName.trim()}.`);
  if (facts.broken > 0 && facts.wentBack > 0) out.push(`It broke ${times(facts.broken)} and I went back for you.`);
  else if (facts.broken > 0) out.push(`It broke ${times(facts.broken)}.`);
  if (facts.nightWaiting > 0) out.push('I tried your idea. Here are both.');
  return out.join(' ');
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

function numbersOf(text: string): string[] {
  const out: string[] = [...(text.match(/\d+/gu) ?? [])];
  for (const w of wordsOf(text)) if (NUMBER_WORDS.includes(w)) out.push(w);
  return out;
}

/**
 * May this rewording be used? Only when it is short, asks nothing, passes the filter, and every
 * number and every word of 3 letters or more is in the template, the facts or the plain word list.
 */
export function checkRewrite(rewrite: string, facts: OpenerFacts, template: string = buildOpener(facts)): boolean {
  const text = rewrite.trim();
  if (text === '' || text.length > OPENER_MAX_CHARS) return false;
  if (text.includes('?')) return false;
  const sentences = text.split(/[.!]+(?:\s+|$)/u).filter((s) => s.trim() !== '');
  if (sentences.length > OPENER_MAX_SENTENCES) return false;
  if (!filterOk(text)) return false;

  const allowedNumbers = new Set(numbersOf(template));
  for (const n of numbersOf(text)) if (!allowedNumbers.has(n)) return false;

  const factWords = new Set(wordsOf(`${facts.sentence ?? ''} ${facts.gameName ?? ''} ${template}`));
  for (const w of wordsOf(text)) {
    if (w.length < 3 || /^\d+$/u.test(w)) continue;
    if (NUMBER_WORDS.includes(w)) continue;
    if (!WORDS.has(w) && !factWords.has(w)) return false;
  }
  return true;
}

/** The opener to show: the rewording when it passes the check, else the template. */
export function pickOpener(facts: OpenerFacts, rewrite: string | null): { text: string; used: 'template' | 'rewrite' } {
  const template = buildOpener(facts);
  if (rewrite !== null && checkRewrite(rewrite, facts, template)) return { text: rewrite.trim(), used: 'rewrite' };
  return { text: template, used: 'template' };
}

export function openerPrompt(facts: OpenerFacts): { system: string; user: string; maxTokens: number; timeoutMs: number } {
  return {
    system: 'Rewrite these facts as one or two short sentences for a child of eight. Use only the facts given. Add nothing. No questions. No names other than those given.',
    user: `${JSON.stringify(facts)}\n${buildOpener(facts)}`,
    maxTokens: 120,
    timeoutMs: 3000,
  };
}
