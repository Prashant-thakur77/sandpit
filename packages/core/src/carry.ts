// Carry forward ("keep this"): which files may travel with the child across a move.
// Source: hackathon/specs/contracts.md addendum 11 (the list) and hackathon/specs/line.md section 4.6.

export type KeepWord = 'drawings' | 'rules' | 'settings';
export interface CarryFile { path: string; bytes: number }

export const CARRY_MAX_FILES = 12;
export const CARRY_MAX_FILE_BYTES = 1048576;
export const CARRY_MAX_TOTAL_BYTES = 4194304;

const FILE = '[a-z0-9][a-z0-9._-]{0,63}';
const ALLOWED = new RegExp(`^(game\\.json|rules\\.js|package\\.json|drawings/${FILE}\\.(png|jpg)|sounds/${FILE}\\.wav)$`, 'u');

/** True when the path is plain: no way out of the game folder, no odd characters. */
export function safePath(path: string): boolean {
  if (typeof path !== 'string' || path === '' || path.length > 200) return false;
  if (path.startsWith('/') || path.startsWith('~') || path.includes('\\') || path.includes('\0') || path.includes('//')) return false;
  return !path.split('/').some((part) => part === '' || part === '.' || part === '..');
}

/** May this file be carried? The list is drawings, game.json, rules.js, package.json and sounds. */
export function allowed(path: string): boolean {
  return safePath(path) && ALLOWED.test(path);
}

export const KEEP_WORDS: readonly KeepWord[] = ['drawings', 'rules', 'settings'];

/**
 * Turns keep words and exact paths into the list of files to carry.
 * `refused` holds anything that is not on the list; a move with a refused path does not start.
 */
export function expandKeep(words: readonly string[], state: { hasRules: boolean; files: readonly { path: string }[] }): { paths: string[]; refused: string[] } {
  const paths: string[] = [];
  const refused: string[] = [];
  const add = (p: string) => { if (!paths.includes(p)) paths.push(p); };
  for (const word of words) {
    if (word === 'drawings') {
      for (const f of state.files) if (f.path.startsWith('drawings/') && allowed(f.path)) add(f.path);
    } else if (word === 'rules') {
      if (state.hasRules) add('rules.js');
    } else if (word === 'settings') add('game.json');
    else if (allowed(word)) add(word);
    else refused.push(word);
  }
  return { paths, refused };
}

/** At most 12 files, each at most 1 MiB, 4 MiB in all. */
export function checkSizes(files: readonly CarryFile[]): { ok: true } | { ok: false; error: 'carry-too-big'; why: 'files' | 'file' | 'total' } {
  if (files.length > CARRY_MAX_FILES) return { ok: false, error: 'carry-too-big', why: 'files' };
  if (files.some((f) => f.bytes > CARRY_MAX_FILE_BYTES)) return { ok: false, error: 'carry-too-big', why: 'file' };
  if (files.reduce((sum, f) => sum + f.bytes, 0) > CARRY_MAX_TOTAL_BYTES) return { ok: false, error: 'carry-too-big', why: 'total' };
  return { ok: true };
}

/** The sentence of the dot made by a carry: "kept my drawings and my rules". */
export function carrySentence(paths: readonly string[]): string {
  const names: string[] = [];
  if (paths.some((p) => p.startsWith('drawings/'))) names.push('my drawings');
  if (paths.includes('rules.js')) names.push('my rules');
  if (paths.includes('game.json')) names.push('my game settings');
  if (paths.some((p) => p.startsWith('sounds/'))) names.push('my sounds');
  if (paths.includes('package.json')) names.push('my parts');
  return `kept ${names.join(' and ')}`.trim();
}
