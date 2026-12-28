// Path checks for the local stand-in driver.
// Everything the driver reads, writes, copies or runs must stay inside one Sprite's own root folder.

import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export class PathEscapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathEscapeError';
  }
}

// True if `child` is `parent` itself or sits below it. Both must be absolute and are compared as written.
export function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel));
}

// Resolves symlinks in the part of `target` that exists and returns the real absolute path.
function realOfExistingPart(target: string): string {
  let existing = resolve(target);
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) break;
    rest.unshift(existing.slice(parent.length).replace(/^[\\/]+/, ''));
    existing = parent;
  }
  return join(realpathSync(existing), ...rest);
}

// Throws unless `target` is inside `root`, both as written and after following symlinks.
export function assertInside(root: string, target: string, what: string): string {
  const abs = resolve(target);
  if (!isInside(root, abs)) throw new PathEscapeError(`${what} is outside the Sprite's folder: ${target}`);
  const realRoot = realpathSync(root);
  if (!isInside(realRoot, realOfExistingPart(abs))) {
    throw new PathEscapeError(`${what} leads outside the Sprite's folder through a link: ${target}`);
  }
  return abs;
}

// Turns a path given to writeFile, readFile or exec `dir` into an absolute path inside `root`.
// "~/x" and relative paths are taken from root/home. Absolute paths must already be inside root.
export function resolveSpritePath(root: string, path: string, what = 'path'): string {
  if (typeof path !== 'string' || path.length === 0 || path.includes('\0')) {
    throw new PathEscapeError(`${what} is empty or not valid`);
  }
  const home = join(root, 'home');
  let abs: string;
  if (path === '~') abs = home;
  else if (path.startsWith('~/')) abs = resolve(home, path.slice(2));
  else if (isAbsolute(path)) abs = resolve(path);
  else abs = resolve(home, path);
  return assertInside(root, abs, what);
}

// Paths outside root that a scripted command may still name: shells, common tools and a few devices.
const ALLOWED_OUTSIDE_FILES = new Set([
  '/dev/null',
  '/dev/zero',
  '/dev/urandom',
  '/dev/stdin',
  '/dev/stdout',
  '/dev/stderr',
  '/proc/sys/kernel/random/boot_id',
]);
const ALLOWED_OUTSIDE_DIRS = ['/bin', '/usr/bin'];

function allowedOutside(abs: string): boolean {
  if (ALLOWED_OUTSIDE_FILES.has(abs)) return true;
  return ALLOWED_OUTSIDE_DIRS.some((dir) => dirname(abs) === dir);
}

// Refuses a command that names a path outside `root`.
// $HOME, ${HOME}, $SANDPIT_ROOT, ${SANDPIT_ROOT} and a leading "~" are expanded first, then every
// word that is an absolute path or contains ".." is resolved (from `cwd` when relative) and checked.
// This reads the command text only. It is a guard against mistakes in scripted commands, not a sandbox.
export function assertCommandStaysInside(command: string, root: string, cwd: string): void {
  if (typeof command !== 'string' || command.includes('\0')) throw new PathEscapeError('command is not valid');
  const home = join(root, 'home');
  const expanded = command
    .replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, home)
    .replace(/\$\{SANDPIT_ROOT\}|\$SANDPIT_ROOT(?![A-Za-z0-9_])/g, root)
    // Closing tags in text such as "</html>" are not paths.
    .replace(/<\/[A-Za-z][A-Za-z0-9-]*>/g, ' ');
  const words = expanded.split(/[\s"'`;|&()<>=,{}]+/).filter((w) => w.length > 0);
  for (let word of words) {
    if (word === '~' || word.startsWith('~/')) word = home + word.slice(1);
    else if (word.startsWith('~')) throw new PathEscapeError(`command names another user's home: ${word}`);
    const hasDotDot = word.split('/').includes('..');
    if (!word.startsWith('/') && !hasDotDot) continue;
    const abs = resolve(cwd, word);
    if (isInside(root, abs)) {
      assertInside(root, abs, 'a path in the command');
      continue;
    }
    if (!hasDotDot && allowedOutside(abs)) continue;
    throw new PathEscapeError(`command names a path outside the Sprite's folder: ${word}`);
  }
}
