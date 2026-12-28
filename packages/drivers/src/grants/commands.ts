// The command forms for the preinstalled `sprite-env` tool, read from commands.json, and the
// tolerant readers for what the tool prints. No form has been checked on a real Sprite; this file
// builds exactly what the data says, so a wrong form is corrected in the data alone.
// It imports nothing from Node, so the pit service bundles it too.
import commandsJson from './commands.json' with { type: 'json' };
import type { CheckpointInfo, SpriteInfo } from '../types.js';

export interface CommandForm {
  argv: string[];
  /** Words added when the named value is given. */
  optional?: Record<string, string[]>;
  /** True only after the form has been seen to work on a real Sprite. */
  verified: boolean;
  /** Safe to run in a self-test: it changes nothing. */
  readOnly: boolean;
  /** `reported`: seen in use by others. `guess`: our best guess. */
  source: string;
  note: string;
}

export const COMMAND_NAMES = [
  'help', 'restore', 'destroy', 'fork', 'checkpoint', 'start', 'stop', 'listCheckpoints', 'deleteCheckpoint', 'get', 'list',
  'selfCheckpoint', 'selfListCheckpoints',
] as const;
export type CommandName = (typeof COMMAND_NAMES)[number];
export type CommandSet = Record<CommandName, CommandForm>;

export const COMMANDS: CommandSet = commandsJson.forms;

/** The forms that are not yet seen to work, by name. */
export function unverifiedCommands(commands: CommandSet = COMMANDS): CommandName[] {
  return COMMAND_NAMES.filter((name) => !commands[name].verified);
}

export interface RunResult { code: number; stdout: string; stderr: string }
/** Runs one program with no shell. `argv[0]` is the program. */
export type RunCommand = (argv: string[], opts?: { timeoutMs?: number }) => Promise<RunResult>;

const PLACEHOLDER = /\{([A-Za-z]+)\}/gu;

function fill(word: string, vars: Record<string, string | undefined>, name: string): string {
  return word.replace(PLACEHOLDER, (_all, key: string) => {
    const value = vars[key];
    if (value === undefined) throw new Error(`the ${name} command needs a value for {${key}}`);
    return value;
  });
}

/** A value that stands alone as one word and is never read as a flag. */
function plain(value: string): string {
  return value.replace(/[\u0000-\u001f]/gu, ' ').replace(/^-+/u, '').slice(0, 200);
}

/**
 * The argv for a command, from the data. Each word is passed to the program as it is: there is no
 * shell, so a value cannot add a command. A value that is missing for the fixed part is an error;
 * an optional part is left out when its value is not given.
 */
export function buildArgv(name: CommandName, vars: Record<string, string | undefined> = {}, commands: CommandSet = COMMANDS): string[] {
  const form = commands[name];
  if (!form || !Array.isArray(form.argv) || form.argv.length === 0) throw new Error(`no command form for ${name}`);
  const clean: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(vars)) clean[key] = value === undefined ? undefined : plain(value);
  const argv = form.argv.map((word) => fill(word, clean, name));
  for (const [key, words] of Object.entries(form.optional ?? {})) {
    if (clean[key] === undefined || clean[key] === '') continue;
    argv.push(...words.map((word) => fill(word, clean, name)));
  }
  return argv;
}

// ---------- readers: JSON when it parses, else text ----------

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** The output as JSON, or undefined when it is not JSON. A stream of JSON lines gives its last line. */
export function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  try { return JSON.parse(trimmed) as unknown; } catch { /* try the last line */ }
  const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] ?? '';
  if (!last.startsWith('{') && !last.startsWith('[')) return undefined;
  try { return JSON.parse(last) as unknown; } catch { return undefined; }
}

function rowsOf(value: unknown, keys: readonly string[]): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return null;
  for (const key of keys) if (Array.isArray(value[key])) return value[key] as unknown[];
  return null;
}

const ID_WORD = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/u;
const NAME_WORD = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const HEADER = /^(id|name|checkpoint|checkpoints|sprite|sprites|status|created|comment)$/iu;

/** The first word of each line of a table that is not a heading or a rule. */
function firstWords(text: string, shape: RegExp): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const word = line.trim().split(/[\s|,]+/u).filter(Boolean)[0];
    if (word === undefined || HEADER.test(word) || !shape.test(word)) continue;
    out.push(word);
  }
  return out;
}

/** Checkpoints from a list command's output. */
export function parseCheckpointList(text: string): CheckpointInfo[] {
  const rows = rowsOf(parseJson(text), ['checkpoints', 'data', 'items']);
  if (rows) {
    return rows.flatMap((row): CheckpointInfo[] => {
      if (typeof row === 'string') return [{ id: row, createdAt: '' }];
      if (!isObject(row)) return [];
      const id = str(row.id) ?? str(row.name);
      if (id === undefined) return [];
      const info: CheckpointInfo = { id, createdAt: str(row.create_time) ?? str(row.created_at) ?? str(row.createdAt) ?? '' };
      const comment = str(row.comment);
      if (comment !== undefined) info.comment = comment;
      return [info];
    });
  }
  return firstWords(text, ID_WORD).map((id) => ({ id, createdAt: '' }));
}

/** Sprite names from a list command's output. */
export function parseSpriteNames(text: string): string[] {
  const rows = rowsOf(parseJson(text), ['sprites', 'data', 'items']);
  if (rows) return rows.flatMap((row) => (typeof row === 'string' ? [row] : isObject(row) && typeof row.name === 'string' ? [row.name] : []));
  return firstWords(text, NAME_WORD);
}

function statusOf(word: string | undefined): SpriteInfo['status'] {
  switch ((word ?? '').toLowerCase()) {
    case 'running': return 'running';
    case 'warm': case 'cold': case 'stopped': case 'warm_stopped': return 'stopped';
    case 'suspended': return 'suspended';
    default: return 'unknown';
  }
}

/** One Sprite from a get command's output. */
export function parseSpriteInfo(text: string, name: string): SpriteInfo {
  const value = parseJson(text);
  const row = isObject(value) ? (isObject(value.data) ? value.data : isObject(value.sprite) ? value.sprite : value) : null;
  if (row) {
    return {
      name: str(row.name) ?? name,
      labels: Array.isArray(row.labels) ? row.labels.filter((l): l is string => typeof l === 'string') : [],
      status: statusOf(str(row.status)),
      createdAt: str(row.created_at) ?? str(row.createdAt) ?? '',
    };
  }
  const word = /\b(running|warm_stopped|warm|cold|stopped|suspended)\b/iu.exec(text)?.[1];
  return { name, labels: [], status: statusOf(word), createdAt: '' };
}

/** The id a checkpoint command says it saved under, or null when the output does not say. */
export function parseCheckpointId(text: string): string | null {
  const value = parseJson(text);
  if (isObject(value)) {
    const nested = isObject(value.checkpoint) ? value.checkpoint : isObject(value.data) ? value.data : value;
    const id = str(nested.id) ?? str(value.id);
    if (id !== undefined) return id;
  }
  return null;
}

/** Does this output say the thing asked for is not there? */
export function looksNotFound(text: string): boolean {
  return /not[_ -]?found|no such|does not exist|unknown sprite|\b404\b/iu.test(text);
}
