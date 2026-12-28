// Shared by the copy and reading checks: which documents are read, and how markdown is cut down to its prose.
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** README.md and every markdown file directly under docs/. */
export function publicDocs(root: string = REPO_ROOT): string[] {
  const out: string[] = [];
  if (existsSync(join(root, 'README.md'))) out.push('README.md');
  const docs = join(root, 'docs');
  if (existsSync(docs)) for (const name of readdirSync(docs).sort()) if (name.endsWith('.md')) out.push(`docs/${name}`);
  return out;
}

const blankLines = (part: string): string => part.replace(/[^\n]/g, '');

/** Markdown without code blocks, HTML comments, inline code, link targets and image targets. Line numbers are kept. */
export function withoutCode(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, blankLines)
    .replace(/<!--[\s\S]*?-->/g, blankLines)
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ');
}

/** The sentences a person reads: no code, no tables, no headings, no list marks. */
export function prose(markdown: string): string {
  const lines = withoutCode(markdown).split('\n');
  const kept: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '') { kept.push(''); continue; }
    if (line.startsWith('|') || line.startsWith('#')) { kept.push(''); continue; }
    let text = line.replace(/^([-*+]|\d+\.)\s+/, '').replace(/\*\*|__|\*/g, '');
    // A list item or a paragraph that ends without a full stop still ends a sentence.
    if (/^([-*+]|\d+\.)\s+/.test(line) && !/[.!?]$/.test(text)) text += '.';
    kept.push(text);
  }
  return kept.join('\n').replace(/\n{2,}/g, '\n\n');
}
