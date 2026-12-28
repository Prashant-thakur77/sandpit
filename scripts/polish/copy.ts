// The copy check: words that must not be published, emojis and em dashes.
// It reads README.md, docs/*.md and the visible strings of the built web bundle (apps/line/web/dist/app.js).
// Run: tsx scripts/polish/copy.ts
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPO_ROOT, publicDocs, withoutCode } from './text.js';

export const BUNDLE = 'apps/line/web/dist/app.js';

/** Words and phrases public copy never uses. Matched as whole words, any case. */
export const BANNED: readonly string[] = [
  'first', 'only', 'unbreakable', 'cannot break', "can't break", 'safe for kids', 'kid-safe', 'kidsafe',
  'COPPA', 'GDPR', 'compliant', 'compliance', 'certified',
];

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORDS = new RegExp(`(?<![A-Za-z])(${BANNED.map(escape).join('|')})(?![A-Za-z])`, 'gi');
const EM_DASH = /\u2014/g;
const EMOJI = /\p{Extended_Pictographic}/gu;

export interface CopyProblem { file: string; line: number; what: string; text: string }

function scan(file: string, line: number, words: string, marks: string, out: CopyProblem[]): void {
  for (const match of words.matchAll(WORDS)) out.push({ file, line, what: `the word "${match[0]}"`, text: words.trim().slice(0, 120) });
  if (EM_DASH.test(marks)) out.push({ file, line, what: 'an em dash', text: marks.trim().slice(0, 120) });
  if (EMOJI.test(marks)) out.push({ file, line, what: 'an emoji', text: marks.trim().slice(0, 120) });
  EM_DASH.lastIndex = 0;
  EMOJI.lastIndex = 0;
}

/** A markdown document. Words are looked for outside code, paths and links; dashes and emojis everywhere. */
export function checkMarkdown(file: string, markdown: string): CopyProblem[] {
  const out: CopyProblem[] = [];
  const raw = markdown.split('\n');
  const cut = withoutCode(markdown).split('\n');
  raw.forEach((line, i) => scan(file, i + 1, cut[i] ?? '', line, out));
  return out;
}

/** String literals of a minified bundle that read like words for a person: two words or more. */
export function visibleStrings(js: string): string[] {
  const out: string[] = [];
  const literal = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  for (const match of js.matchAll(literal)) {
    // Escapes are read as the characters they stand for, so "\\u2014" in the bundle is still an em dash.
    const text = (match[1] ?? match[2] ?? match[3] ?? '').replace(/\\u\{?([0-9a-fA-F]{4,6})\}?/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
    if (/[A-Za-z]{2,}[^A-Za-z]*\s[^A-Za-z]*[A-Za-z]{2,}/.test(text)) out.push(text);
  }
  return out;
}

// Text that ships inside the bundle from a library and is never shown on a page.
const LIBRARY_TEXT = [/^React\.Children\.only expected/, /^Minified React error/];

export function checkBundle(file: string, js: string): CopyProblem[] {
  const out: CopyProblem[] = [];
  for (const text of visibleStrings(js)) {
    if (LIBRARY_TEXT.some((known) => known.test(text))) continue;
    scan(file, 0, text, text, out);
  }
  return out;
}

export function checkCopy(root: string = REPO_ROOT): { problems: CopyProblem[]; lines: string[]; ok: boolean } {
  const problems: CopyProblem[] = [];
  const lines: string[] = [];
  for (const file of publicDocs(root)) {
    const found = checkMarkdown(file, readFileSync(join(root, file), 'utf8'));
    lines.push(`${found.length === 0 ? 'ok  ' : 'FAIL'} ${file}`);
    problems.push(...found);
  }
  const bundle = join(root, BUNDLE);
  if (existsSync(bundle)) {
    const js = readFileSync(bundle, 'utf8');
    const found = checkBundle(BUNDLE, js);
    lines.push(`${found.length === 0 ? 'ok  ' : 'FAIL'} ${BUNDLE} (${visibleStrings(js).length} strings)`);
    problems.push(...found);
  } else {
    lines.push(`FAIL ${BUNDLE} is not built: run pnpm build`);
    problems.push({ file: BUNDLE, line: 0, what: 'no built bundle to read', text: '' });
  }
  for (const p of problems) if (p.text) lines.push(`  ${p.file}${p.line ? `:${p.line}` : ''} has ${p.what}: ${p.text}`);
  return { problems, lines, ok: problems.length === 0 };
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  const result = checkCopy();
  process.stdout.write(`${result.lines.join('\n')}\n${result.ok ? 'Copy check passed.' : `Copy check failed: ${result.problems.length} problem(s).`}\n`);
  process.exit(result.ok ? 0 : 1);
}
