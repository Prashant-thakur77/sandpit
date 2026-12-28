import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, MAX_NPM_INSTALLS, MAX_OUTPUT_BYTES, MAX_TOOL_CALLS, classifyRun, insideGame, mayRead, mayWrite } from '../src/tools.js';

describe('tools: commands the builder may run', () => {
  it.each([
    ['sandpit build', 'build', 30000], ['sandpit playtest --json', 'playtest', 20000], ['npm install left-pad', 'npm-install', 60000],
    ['npm install @scope/pkg', 'npm-install', 60000], ['npm uninstall left-pad', 'npm-uninstall', 60000], ['ls', 'ls', 5000],
    ['ls drawings', 'ls', 5000], ['cat game.json', 'cat', 5000], ['cat tools/make.mjs', 'cat', 5000], ['node tools/make-sound.mjs', 'node-tool', 30000],
    ['git status', 'git-status', 5000], ['git diff', 'git-diff', 5000],
  ])('"%s" is %s', (command, kind, timeoutMs) => {
    expect(classifyRun(command)).toEqual({ kind, timeoutMs });
  });

  it.each([
    'rm -rf .', 'sandpit build && ls', 'sandpit build; ls', 'sandpit playtest', 'npm install', 'npm install a b', 'npm install --global x',
    'npm install ../evil', 'npm install ./local', 'npm install https://example.com/x.tgz', 'npm run build', 'ls -la', 'cat -n', 'npm install -g', 'npm uninstall --save', 'ls ..', 'ls /etc', 'cat ../../secret',
    'cat /etc/passwd', 'cat a b', 'cat $(ls)', 'node rules.js', 'node tools/../rules.js', 'node tools/x.js', 'node -e 1', 'git push', 'git diff HEAD',
    'git status -s', 'curl example.com', ' sandpit build', 'sandpit build ', 'SANDPIT BUILD', '', 'cat game.json | sh', 'ls `pwd`', 'cat ~/x',
  ])('"%s" is not allowed', (command) => {
    expect(classifyRun(command)).toBeNull();
  });

  it('the caps', () => {
    expect([MAX_TOOL_CALLS, MAX_NPM_INSTALLS, MAX_FILE_BYTES, MAX_OUTPUT_BYTES]).toEqual([20, 2, 65536, 8192]);
  });
});

describe('tools: paths', () => {
  it.each(['game.json', 'drawings/a.png', './rules.js', 'a/../game.json', 'tools/x.mjs', '.'])('"%s" is inside the game', (p) => {
    expect(insideGame(p)).toBe(true);
  });

  it.each(['', '/etc/passwd', '..', '../x', 'a/../../x', '~/x', 'a\\b', 'a\0b', 'a/..', './'])('"%s" is not inside the game', (p) => {
    expect(insideGame(p)).toBe(false);
  });

  it.each(['game.json', 'rules.js', 'package.json', 'drawings/a.png', 'sounds/x.wav', 'tools/x.mjs', './game.json'])('may read "%s"', (p) => {
    expect(mayRead(p)).toBe(true);
  });

  it.each(['node_modules/x/index.js', '.git/config', 'dist/game.js', './node_modules/a', 'x/../.git/HEAD', '../game.json', '/game.json', ''])('may not read "%s"', (p) => {
    expect(mayRead(p)).toBe(false);
  });

  it.each(['game.json', 'rules.js', './rules.js', 'tools/make.mjs', 'x/../game.json'])('may write "%s"', (p) => {
    expect(mayWrite(p)).toBe(true);
  });

  it.each(['package.json', 'drawings/a.png', 'tools/x.js', 'tools/a/b.mjs', 'index.html', 'node_modules/x.mjs', '.git/hooks/pre-commit', '../game.json', 'game.json.bak', 'sub/game.json', 'dist/rules.js'])('may not write "%s"', (p) => {
    expect(mayWrite(p)).toBe(false);
  });
});
