// The builder's three tools, as plain rules: which paths and commands are allowed.
// Source: hackathon/specs/contracts.md section 6 and addendum 12, hackathon/specs/builder.md section 4.5.
// The pit enforces these; the prompt does not.

export type RunKind =
  | 'build' | 'playtest' | 'npm-install' | 'npm-uninstall' | 'ls' | 'cat'
  | 'node-tool' | 'git-status' | 'git-diff';

const RUN_RULES: readonly { kind: RunKind; pattern: RegExp; timeoutMs: number }[] = [
  { kind: 'build', pattern: /^sandpit build$/u, timeoutMs: 30000 },
  { kind: 'playtest', pattern: /^sandpit playtest --json$/u, timeoutMs: 20000 },
  { kind: 'npm-install', pattern: /^npm install [a-z0-9@/._-]+$/u, timeoutMs: 60000 },
  { kind: 'npm-uninstall', pattern: /^npm uninstall [a-z0-9@/._-]+$/u, timeoutMs: 60000 },
  { kind: 'ls', pattern: /^ls( [A-Za-z0-9._/-]+)?$/u, timeoutMs: 5000 },
  { kind: 'cat', pattern: /^cat [A-Za-z0-9._/-]+$/u, timeoutMs: 5000 },
  { kind: 'node-tool', pattern: /^node tools\/[A-Za-z0-9._-]+\.mjs$/u, timeoutMs: 30000 },
  { kind: 'git-status', pattern: /^git status$/u, timeoutMs: 5000 },
  { kind: 'git-diff', pattern: /^git diff$/u, timeoutMs: 5000 },
];

export const MAX_TOOL_CALLS = 20;
export const MAX_NPM_INSTALLS = 2;
export const MAX_FILE_BYTES = 65536;
export const MAX_OUTPUT_BYTES = 8192;

/** True when a path given to a tool stays inside the game folder. */
export function insideGame(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.startsWith('~') || path.includes('\\') || path.includes('\0')) return false;
  let depth = 0;
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') { depth -= 1; if (depth < 0) return false; } else depth += 1;
  }
  return depth > 0 || path === '.';
}

function cleanPath(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return out.join('/');
}

/** Which allowed command this is, or null when it is not allowed. Any path in it must stay in the game folder. */
export function classifyRun(command: string): { kind: RunKind; timeoutMs: number } | null {
  for (const rule of RUN_RULES) {
    if (!rule.pattern.test(command)) continue;
    if (command.split(' ').slice(1).some((a) => a.startsWith('-') && a !== '--json')) return null;
    if (rule.kind === 'ls' || rule.kind === 'cat') {
      const arg = command.split(' ')[1];
      if (arg !== undefined && !insideGame(arg)) return null;
    }
    if ((rule.kind === 'npm-install' || rule.kind === 'npm-uninstall') && /(^|\/)\.\.?(\/|$)/u.test(command.split(' ')[2] ?? '')) return null;
    return { kind: rule.kind, timeoutMs: rule.timeoutMs };
  }
  return null;
}

/** May the builder read this path? Not under node_modules, .git or dist. */
export function mayRead(path: string): boolean {
  if (!insideGame(path)) return false;
  const top = cleanPath(path).split('/')[0];
  return top !== 'node_modules' && top !== '.git' && top !== 'dist' && top !== undefined;
}

/** May the builder write this path? game.json, rules.js, and its own scripts and sounds. */
export function mayWrite(path: string): boolean {
  if (!insideGame(path)) return false;
  const p = cleanPath(path);
  return p === 'game.json' || p === 'rules.js' || /^tools\/[A-Za-z0-9._-]+\.mjs$/u.test(p);
}
