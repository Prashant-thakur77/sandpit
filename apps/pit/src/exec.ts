// Child processes for the pit: the sandpit command, npm and git, each found on PATH.
// They run as real separate programs, so a wrecked tool or a missing folder really fails.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type Env = Record<string, string | undefined>;

export interface Ran {
  code: number;
  stdout: string;
  stderr: string;
  ms: number;
  timedOut: boolean;
  /** The program could not be started at all. */
  missing: boolean;
}

export interface RunOptions {
  cwd: string;
  env: Env;
  timeoutMs: number;
  /** Bytes kept of each stream. Default 1 MiB. */
  maxBytes?: number;
  /** Extra variables for this one program. */
  extra?: Record<string, string>;
  /** Hand the program the whole environment. Only for the platform's own tool, which may need names we do not know. */
  wholeEnv?: boolean;
}

const PASSED_ON = ['HOME', 'PATH', 'SANDPIT_ROOT', 'LANG', 'TMPDIR'];

/** The environment a child program sees: where things are, and nothing else from this process. */
export function childEnv(env: Env, extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (PASSED_ON.includes(key) || key.toLowerCase().startsWith('npm_config_')) out[key] = value;
  }
  return { ...out, ...extra };
}

/** Runs one program with no shell. Never throws: a program that cannot start is `missing`. */
export function run(command: string, args: readonly string[], opts: RunOptions): Promise<Ran> {
  const started = performance.now();
  const maxBytes = opts.maxBytes ?? 1_048_576;
  return new Promise<Ran>((done) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let finished = false;
    const finish = (code: number, missing: boolean): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done({ code, stdout, stderr, ms: Math.round(performance.now() - started), timedOut, missing });
    };
    let child: ReturnType<typeof spawn>;
    const timer = setTimeout(() => {
      timedOut = true;
      const pid = child?.pid;
      if (pid) {
        try { process.kill(-pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
      }
    }, Math.max(1, opts.timeoutMs));
    try {
      child = spawn(command, [...args], {
        cwd: opts.cwd,
        env: opts.wholeEnv ? { ...(Object.fromEntries(Object.entries(opts.env).filter(([, v]) => v !== undefined)) as Record<string, string>), ...(opts.extra ?? {}) } : childEnv(opts.env, opts.extra),
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      finish(127, true);
      return;
    }
    child.stdout?.on('data', (chunk: Buffer) => { if (stdout.length < maxBytes) stdout += chunk.toString('utf8'); });
    child.stderr?.on('data', (chunk: Buffer) => { if (stderr.length < maxBytes) stderr += chunk.toString('utf8'); });
    child.once('error', () => finish(127, true));
    child.once('close', (code) => finish(timedOut ? 124 : code ?? 1, false));
  });
}

/** The last line of the output that is a JSON object, or null. */
export function lastJsonLine(text: string): unknown {
  const lines = text.trim().split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = (lines[i] ?? '').trim();
    if (!line.startsWith('{')) continue;
    try { return JSON.parse(line) as unknown; } catch { /* keep looking */ }
  }
  return null;
}

export const GIT_AUTHOR = { name: 'Sandpit', email: 'sandpit@localhost' } as const;

/** Runs git in the game folder with a fixed identity. Git never looks above the game folder. */
export function git(gameDir: string, env: Env, args: readonly string[], timeoutMs = 15_000): Promise<Ran> {
  return run('git', ['-c', `user.name=${GIT_AUTHOR.name}`, '-c', `user.email=${GIT_AUTHOR.email}`, '-c', 'commit.gpgsign=false', ...args], {
    cwd: gameDir,
    env,
    timeoutMs,
    extra: {
      GIT_CEILING_DIRECTORIES: dirname(gameDir),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
}

/** `git add -A` and one commit for a dot. Returns the new head, or null when the project has no history to add to. */
export async function commitDot(gameDir: string, env: Env, dotId: number, sentence: string): Promise<string | null> {
  if (!existsSync(join(gameDir, '.git'))) return null;
  const subject = `dot ${dotId}: ${sentence.replace(/\s+/gu, ' ').trim()}`.slice(0, 240);
  const added = await git(gameDir, env, ['add', '-A']);
  if (added.code !== 0) return null;
  const made = await git(gameDir, env, ['commit', '-q', '--allow-empty', '--no-verify', '-m', subject]);
  if (made.code !== 0) return null;
  return head(gameDir, env);
}

/** The commit the game folder is on, or null. */
export async function head(gameDir: string, env: Env): Promise<string | null> {
  if (!existsSync(join(gameDir, '.git'))) return null;
  const out = await git(gameDir, env, ['rev-parse', '--verify', 'HEAD'], 5000);
  const sha = out.stdout.trim();
  return out.code === 0 && /^[0-9a-f]{40,64}$/u.test(sha) ? sha : null;
}
