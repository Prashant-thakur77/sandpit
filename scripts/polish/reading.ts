// The reading check: the Flesch-Kincaid grade of the prose in README.md and docs/*.md.
// Code, tables, headings, links and paths are left out. Target: grade 6 to 8. A file above 8 fails.
// Run: tsx scripts/polish/reading.ts
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPO_ROOT, prose, publicDocs } from './text.js';

export const TARGET_LOW = 6;
export const TARGET_HIGH = 8;

/** A count of syllables by vowel groups, less the usual silent endings. Good enough for a grade, not a dictionary. */
export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (w.length === 0) return 0;
  if (w.length <= 2) return 1;
  let count = (w.match(/[aeiouy]+/g) ?? []).length;
  if (/e$/.test(w)) { if (!/[^aeiouy]le$/.test(w)) count -= 1; }
  else if (/ed$/.test(w)) { if (!/[td]ed$/.test(w) && !/[aeiouy]ed$/.test(w)) count -= 1; }
  else if (/es$/.test(w)) { if (!/[sxzcg]es$/.test(w) && !/[^aeiouy]les$/.test(w) && !/[aeiouy]es$/.test(w)) count -= 1; }
  return Math.max(1, count);
}

export interface Reading { words: number; sentences: number; syllables: number; grade: number }

export function fleschKincaid(text: string): Reading {
  const sentences = text.split(/[.!?]+(?=\s|$)|\n{2,}/).map((s) => s.trim()).filter((s) => /[A-Za-z]/.test(s));
  const words = text.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
  const count = words.reduce((sum, word) => sum + syllables(word), 0);
  if (words.length === 0 || sentences.length === 0) return { words: 0, sentences: 0, syllables: 0, grade: 0 };
  const grade = 0.39 * (words.length / sentences.length) + 11.8 * (count / words.length) - 15.59;
  return { words: words.length, sentences: sentences.length, syllables: count, grade: Math.round(grade * 10) / 10 };
}

export function checkReading(root: string = REPO_ROOT): { lines: string[]; ok: boolean; grades: Record<string, number> } {
  const lines: string[] = [];
  const grades: Record<string, number> = {};
  let ok = true;
  for (const file of publicDocs(root)) {
    const reading = fleschKincaid(prose(readFileSync(join(root, file), 'utf8')));
    grades[file] = reading.grade;
    const pass = reading.grade <= TARGET_HIGH;
    if (!pass) ok = false;
    const note = !pass ? `above ${TARGET_HIGH}` : reading.grade < TARGET_LOW ? `plainer than the target of ${TARGET_LOW} to ${TARGET_HIGH}` : 'in the target';
    lines.push(`${pass ? 'ok  ' : 'FAIL'} ${file.padEnd(24)} grade ${reading.grade.toFixed(1).padStart(4)}  (${reading.words} words, ${reading.sentences} sentences; ${note})`);
  }
  return { lines, ok, grades };
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  const result = checkReading();
  process.stdout.write(`${result.lines.join('\n')}\n${result.ok ? 'Reading check passed.' : `Reading check failed: a file reads above grade ${TARGET_HIGH}.`}\n`);
  process.exit(result.ok ? 0 : 1);
}
