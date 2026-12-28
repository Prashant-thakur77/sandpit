// Which of the child's words are sent to the hearing call as keyterms.
// Source: hackathon/specs/hearing.md section 4.2.
import type { Game, WordRow } from './types.js';

export type { WordRow } from './types.js';
export type DropWhy = 'crossed' | 'filter' | 'shape' | 'duplicate' | 'over-100' | 'over-tokens';

export const KEYTERM_MAX = 100;
/** The provider's limit is 500 tokens. The estimate over-counts and the cap leaves room to be wrong. */
export const KEYTERM_TOKEN_CAP = 450;
export const KEYTERM_MAX_CHARS = 40;
export const KEYTERM_MAX_PARTS = 4;
export const WORD_MAX_CHARS = 24;

const WORD_CHARS = /^[\p{L}\p{N} '-]+$/u;

function tidy(word: string): string {
  return word.trim().replace(/\s+/gu, ' ');
}

/** A deliberate over-count: each space-separated part costs at least 1, and 1 per 3 letters. */
export function estimateTokens(term: string): number {
  return tidy(term).split(' ').filter((p) => p !== '').reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / 3)), 0);
}

function wellShaped(word: string): boolean {
  return word !== '' && word.length <= KEYTERM_MAX_CHARS && word.split(' ').length <= KEYTERM_MAX_PARTS && WORD_CHARS.test(word);
}

export function selectKeyterms(
  words: readonly WordRow[],
  game: Game | null,
  filterOk: (w: string) => boolean,
): { terms: string[]; tokens: number; dropped: { word: string; why: DropWhy }[] } {
  const dropped: { word: string; why: DropWhy }[] = [];
  const kept: { word: string; row: WordRow; index: number }[] = [];
  words.forEach((row, index) => {
    const word = tidy(row.word);
    if (row.crossedAt !== null) dropped.push({ word: row.word, why: 'crossed' });
    else if (!wellShaped(word)) dropped.push({ word: row.word, why: 'shape' });
    else if (!filterOk(word)) dropped.push({ word: row.word, why: 'filter' });
    else kept.push({ word, row, index });
  });

  const gameNames = game ? [game.hero.name, ...game.things.map((t) => t.name).filter((n): n is string => n !== undefined)].map((n) => n.toLowerCase()) : [];
  const group = (e: { word: string; row: WordRow }): number => {
    if (gameNames.includes(e.word.toLowerCase())) return 0;
    return e.row.source === 'named' ? 1 : e.row.source === 'sample' ? 2 : 3;
  };
  const ordered = [...kept].sort((a, b) => {
    const ga = group(a);
    const gb = group(b);
    if (ga !== gb) return ga - gb;
    if (ga === 0) return gameNames.indexOf(a.word.toLowerCase()) - gameNames.indexOf(b.word.toLowerCase()) || a.index - b.index;
    if (ga === 1) return Date.parse(b.row.createdAt) - Date.parse(a.row.createdAt) || a.index - b.index;
    return a.index - b.index;
  });

  const terms: string[] = [];
  const seen = new Set<string>();
  let tokens = 0;
  for (const e of ordered) {
    const key = e.word.toLowerCase();
    if (seen.has(key)) { dropped.push({ word: e.row.word, why: 'duplicate' }); continue; }
    seen.add(key);
    if (terms.length >= KEYTERM_MAX) { dropped.push({ word: e.row.word, why: 'over-100' }); continue; }
    const t = estimateTokens(e.word);
    if (tokens + t > KEYTERM_TOKEN_CAP) { dropped.push({ word: e.row.word, why: 'over-tokens' }); continue; }
    terms.push(e.word);
    tokens += t;
  }
  return { terms, tokens, dropped };
}

/** May this word be written into the Notebook when the child fixes a heard word? */
export function acceptWord(
  right: string,
  existing: readonly string[],
  filterOk: (w: string) => boolean,
): { ok: true; word: string; isNew: boolean } | { ok: false; why: 'filter' | 'too-long' | 'bad-chars' | 'empty' } {
  const word = tidy(right);
  if (word === '') return { ok: false, why: 'empty' };
  if (word.length > WORD_MAX_CHARS) return { ok: false, why: 'too-long' };
  if (!WORD_CHARS.test(word)) return { ok: false, why: 'bad-chars' };
  if (!filterOk(word)) return { ok: false, why: 'filter' };
  const same = existing.find((w) => w.toLowerCase() === word.toLowerCase());
  return { ok: true, word: same ?? word, isNew: same === undefined };
}
