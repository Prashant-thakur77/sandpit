// Sentence normalising shared by the sorter and the rule path.
// Source: hackathon/specs/sorter.md section 4.1.

const FILLER = /^(um+|uh+|er+|hey|ok|okay|so|and|well|please|sandpit)[ ,]+/u;
const ASKING = [
  /^(can|could|will|would) you (please )?/u,
  /^i want you to /u,
  /^i('d| would) like you to /u,
  /^let's /u,
  /^lets /u,
];

/** The longest sentence that is sorted, counted on the normalised text. */
export const MAX_SENTENCE = 200;

function stripFiller(s: string): string {
  let out = s;
  for (;;) {
    const next = out.replace(FILLER, '');
    if (next === out) return out;
    out = next;
  }
}

export function normalise(text: string): string {
  let s = text.normalize('NFKC').toLowerCase().replace(/[\u2018\u2019\u201b\u2032`]/gu, "'").replace(/[\u201c\u201d]/gu, '');
  s = s.replace(/[^a-z0-9 ':,\-+]/gu, ' ').replace(/ +/gu, ' ').trim();
  s = stripFiller(s);
  for (const re of ASKING) {
    const next = s.replace(re, '');
    if (next !== s) { s = next; break; }
  }
  s = stripFiller(s);
  s = s.replace(/[ ,]+please$/u, '');
  return s.replace(/ +/gu, ' ').trim();
}

/** The normalised sentence with commas and colons taken out, for patterns that expect plain words. */
export function plainWords(n: string): string {
  return n.replace(/[,:]/gu, ' ').replace(/ +/gu, ' ').trim();
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** True when `word` (one or more words) sits in `n` as whole words; a plural `s` is allowed. */
export function hasWholeWord(n: string, word: string): boolean {
  const w = word.toLowerCase().trim();
  if (w === '') return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRegex(w)}s?($|[^a-z0-9])`, 'u').test(n);
}

export function capitalise(s: string): string {
  return s === '' ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

const NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
];

export const NUMBER_PATTERN = `\\d{1,4}|${NUMBER_WORDS.slice(1).join('|')}`;

/** "three" or "3" to 3; null when it is not a number we know. */
export function parseNumber(word: string): number | null {
  if (/^\d{1,4}$/u.test(word)) return Number(word);
  const i = NUMBER_WORDS.indexOf(word);
  return i >= 0 ? i : null;
}

export function isNumberWord(word: string): boolean {
  return NUMBER_WORDS.includes(word) || word === 'once' || word === 'twice';
}
