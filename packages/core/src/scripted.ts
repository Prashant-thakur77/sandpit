// The fixed command lists a pit runs for the Line when the Line cannot run a command on another
// Sprite itself (control by capability grants has no exec). The lists are fixed here and in
// bench/wrecks/scripted.json; nothing a visitor or the Line sends is ever run as a command.
// This file decides which list a pit may run, by the role in its settings file.

/** What a pit is: the child's own Sprite, a guest fork, or a wreck fork. */
export const PIT_ROLES = ['child', 'guest', 'wreck'] as const;
export type PitRole = (typeof PIT_ROLES)[number];

/** The role a settings file gives. Anything that is not a known role is the child's: the one that refuses wrecks. */
export function pitRole(value: unknown): PitRole {
  return typeof value === 'string' && (PIT_ROLES as readonly string[]).includes(value) ? (value as PitRole) : 'child';
}

/**
 * The same look every time, so the listings can be read side by side.
 * Listings are long ones with the owner and group columns left out (`ls -lagG`): mode, size, date and name.
 */
export const LOOK = [
  `echo '$ ls -la ~/game'; ls -lagG "$HOME/game" 2>&1 | head -12`,
  `echo '$ ls ~/game/node_modules'; ls "$HOME/game/node_modules" 2>&1 | head -5`,
  `echo '$ sandpit --version'; sandpit --version 2>&1 | head -2`,
  `echo '$ head -c 60 ~/.config/sandpit/pit.json'; head -c 60 "$HOME/.config/sandpit/pit.json" 2>&1 | tr -c '[:print:]\\n' '?'; echo`,
  `echo '$ ls -la ~/junk.bin'; ls -lagG "$HOME/junk.bin" 2>&1`,
].join('\n');

/** The terminal pane: the game folder, the global bin folder and the settings folder. */
export const LISTING = [
  `echo '$ ls -la ~/game'; ls -lagG "$HOME/game" 2>&1 | head -14`,
  `echo '$ ls -la $SANDPIT_ROOT/global/bin'; ls -lagG "$SANDPIT_ROOT/global/bin" 2>&1 | head -8`,
  `echo '$ ls -la ~/.config/sandpit'; ls -lagG "$HOME/.config/sandpit" 2>&1 | head -8`,
].join('\n');

const GIT_HEAD = /^[0-9a-f]{7,64}$/u;

/** A commit id the git twin may be reset to, or null. Only hex, so it can sit in a command. */
export function twinHead(value: unknown): string | null {
  return typeof value === 'string' && GIT_HEAD.test(value) ? value : null;
}

/** The git twin's one way back, then one build. `head` must come from `twinHead`. */
export function twinRecoverCommands(head: string | null): string[] {
  return [`cd "$HOME/game" && git reset --hard ${head ?? 'HEAD'} && git clean -fd`, 'cd "$HOME/game" && sandpit build'];
}

const GIT = 'git -c user.name=Sandpit -c user.email=sandpit@localhost -c commit.gpgsign=false';

/** The subject of a commit made for a dot, cut down to characters that are plain inside double quotes. */
export function commitSubject(dotId: number, sentence: string): string {
  return `dot ${dotId}: ${sentence}`.replace(/[^A-Za-z0-9 :,._-]/gu, ' ').slice(0, 200);
}

/** One build and one commit, for files that were written without a patch. */
export function buildCommitCommand(dotId: number, sentence: string): string {
  return `cd "$HOME/game" && sandpit build && ${GIT} add -A && ${GIT} commit -q --allow-empty --no-verify -m "${commitSubject(dotId, sentence)}"`;
}

/**
 * Sets the role in a pit's settings file. Run by setup, and by the Line where it can run commands.
 * No word of it starts with a slash, so the stand-in's guard on paths outside a machine lets it through.
 */
export function setRoleCommand(role: PitRole): string {
  const script = 'const fs=require("fs");const f=require("path").join(process.env.HOME,".config","sandpit","pit.json");const j=JSON.parse(fs.readFileSync(f,"utf8"));j.role=process.argv[1];fs.writeFileSync(f,JSON.stringify(j,null,2)+"\\n")';
  return `node -e '${script}' ${pitRole(role)}`;
}

/** The ids of the lists that are not wrecks. A wreck's id is `wreck:<id from scripted.json>`. */
export const SCRIPTED_FIXED = ['look', 'listing', 'twin-recover', 'build-commit'] as const;
export const WRECK_PREFIX = 'wreck:';

export interface ScriptedWreckInfo { id: string; guest: boolean }

export type ScriptedDecision =
  | { ok: true; kind: 'fixed'; id: (typeof SCRIPTED_FIXED)[number] }
  | { ok: true; kind: 'wreck'; wreckId: string }
  | { ok: false; error: 'unknown-id' | 'role-refuses' };

/**
 * May a pit with this role run the list with this id?
 * Looks may run anywhere. The git recovery and every wreck run on a guest or wreck fork only, and a
 * guest fork runs only the wrecks marked for guests. The child's own Sprite never runs a wreck.
 */
export function scriptedAllowed(id: unknown, role: PitRole, wrecks: readonly ScriptedWreckInfo[]): ScriptedDecision {
  if (typeof id !== 'string' || id.length === 0 || id.length > 80) return { ok: false, error: 'unknown-id' };
  if (id === 'look' || id === 'listing' || id === 'build-commit') return { ok: true, kind: 'fixed', id };
  if (id === 'twin-recover') return role === 'child' ? { ok: false, error: 'role-refuses' } : { ok: true, kind: 'fixed', id };
  if (!id.startsWith(WRECK_PREFIX)) return { ok: false, error: 'unknown-id' };
  const wreck = wrecks.find((w) => w.id === id.slice(WRECK_PREFIX.length));
  if (!wreck) return { ok: false, error: 'unknown-id' };
  if (role === 'child') return { ok: false, error: 'role-refuses' };
  if (role === 'guest' && !wreck.guest) return { ok: false, error: 'role-refuses' };
  return { ok: true, kind: 'wreck', wreckId: wreck.id };
}

/** What the terminal pane says when the pit service on a machine is not answering. */
export const PIT_DOWN_TERMINAL = 'The helper on this computer is not answering, so it cannot show its files.\nIt may be broken. Pull the line back and the whole computer comes back.';
