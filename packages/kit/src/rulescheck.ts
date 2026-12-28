// The static check for rules.js. Pure text work, safe to use anywhere.

export const BANNED_TOKENS = [
  'import', 'require', 'process', 'globalThis', 'window', 'document', 'fetch', 'XMLHttpRequest',
  'WebSocket', 'eval', 'Function', 'setTimeout', 'setInterval', 'localStorage',
] as const;

export const MAX_RULES_BYTES = 64 * 1024;

// Blanks out comments and the text of strings, keeping code inside ${...} of template strings.
export function stripCommentsAndStrings(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  // Each entry is the brace depth at which a template expression ends.
  const templates: number[] = [];
  let depth = 0;

  const skipQuoted = (quote: string): void => {
    i += 1;
    while (i < n && source[i] !== quote && source[i] !== '\n') {
      if (source[i] === '\\') i += 1;
      i += 1;
    }
    i += 1;
    out += '""';
  };

  // Reads template text until the closing backtick or the next ${.
  const skipTemplateText = (): void => {
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') {
        i += 2;
      } else if (ch === '`') {
        i += 1;
        out += '""';
        return;
      } else if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        templates.push(depth);
        depth += 1;
        out += '""+(';
        return;
      } else {
        i += 1;
      }
    }
  };

  while (i < n) {
    const ch = source[i] as string;
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
    } else if (ch === '"' || ch === "'") {
      skipQuoted(ch);
    } else if (ch === '`') {
      i += 1;
      skipTemplateText();
    } else if (ch === '{') {
      depth += 1;
      out += ch;
      i += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (templates.length > 0 && templates[templates.length - 1] === depth) {
        templates.pop();
        out += ')+';
        i += 1;
        skipTemplateText();
      } else {
        out += ch;
        i += 1;
      }
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

// Returns one line per problem. An empty list means rules.js is allowed.
export function checkRules(source: string): string[] {
  const errors: string[] = [];
  if (new TextEncoder().encode(source).length > MAX_RULES_BYTES) {
    errors.push('it is bigger than 64 KiB');
    return errors;
  }
  const code = stripCommentsAndStrings(source);
  const words = new Set(code.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? []);
  for (const token of BANNED_TOKENS) {
    if (words.has(token)) errors.push(`it uses "${token}"`);
  }
  if (!/(^|[^A-Za-z0-9_$.])export\s+function\s+tick(?![A-Za-z0-9_$])/.test(code)) {
    errors.push('it needs "export function tick"');
  }
  return errors;
}
