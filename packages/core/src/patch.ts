// JSON Patch for game settings: apply, and the check every patch passes before it leaves the Line.
// Source: the builder spec section 4.3.
// Ranges are enforced by the `validate` function handed in (the kit's validateGame); this file
// does not import the kit, so the dependency order stays core then kit.
import { BUDGET_DATA } from './data.js';
import { checkDeep } from './filter.js';
import type { Game, JsonPatch, JsonPatchOp, ValidateGame } from './types.js';

export type PatchCode = 'too-many-ops' | 'bad-op' | 'bad-path' | 'bad-value' | 'no-change' | 'schema' | 'filter';
export type PatchCheck = { ok: true; game: Game; patch: JsonPatch } | { ok: false; code: PatchCode; errors: string[] };

export interface CheckPatchOptions {
  /** 80 for rule patches, 12 for model patches. */
  maxOps: number;
  /** The files that exist under drawings/, as `drawings/<file>.png`. */
  drawings: string[];
  /** The settings check. Pass the kit's validateGame. */
  validate: ValidateGame;
}

export const MAX_OPS_RULE: number = BUDGET_DATA.patchOps.rule;
export const MAX_OPS_MODEL: number = BUDGET_DATA.patchOps.model;

type Op = JsonPatchOp['op'];

/** The allowed paths and the operations each may take. Anything else is refused. */
export const ALLOWED_PATHS: readonly { pattern: RegExp; ops: readonly Op[] }[] = [
  { pattern: /^\/name$/u, ops: ['replace'] },
  { pattern: /^\/world\/(sky|ground|gravity)$/u, ops: ['replace'] },
  { pattern: /^\/world\/(weather|scene|pace|grow)$/u, ops: ['add', 'replace', 'remove'] },
  { pattern: /^\/hero\/(name|shape|color|size|speed|jump|lives|x|y)$/u, ops: ['replace'] },
  { pattern: /^\/hero\/drawing$/u, ops: ['add', 'replace', 'remove'] },
  { pattern: /^\/things\/-$/u, ops: ['add'] },
  { pattern: /^\/things\/\d+$/u, ops: ['remove'] },
  { pattern: /^\/things\/\d+\/(kind|shape|color|x|y|w|h)$/u, ops: ['replace'] },
  { pattern: /^\/things\/\d+\/(name|points|drawing|text)$/u, ops: ['add', 'replace', 'remove'] },
  { pattern: /^\/things\/\d+\/move$/u, ops: ['add', 'replace', 'remove'] },
  { pattern: /^\/things\/\d+\/move\/(dx|dy|range|speed)$/u, ops: ['replace'] },
  { pattern: /^\/rules\/(win|touchEnemy)$/u, ops: ['replace'] },
  { pattern: /^\/rules\/(seconds|goal|timer)$/u, ops: ['add', 'replace', 'remove'] },
  { pattern: /^\/audio$/u, ops: ['add', 'replace'] },
  { pattern: /^\/audio\/(on|music|tune)$/u, ops: ['add', 'replace', 'remove'] },
  { pattern: /^\/audio\/pitch$/u, ops: ['add', 'replace'] },
  { pattern: /^\/audio\/pitch\/(jump|coin|hurt|win|lose)$/u, ops: ['add', 'replace', 'remove'] },
  { pattern: /^\/text\/(title|win|lose)$/u, ops: ['replace'] },
];

export function pathAllowed(op: string, path: string): boolean {
  return ALLOWED_PATHS.some((row) => row.pattern.test(path) && (row.ops as readonly string[]).includes(op));
}

function parts(path: string): string[] {
  if (!path.startsWith('/')) throw new Error(`bad path ${path}`);
  return path.slice(1).split('/').map((p) => p.replace(/~1/gu, '/').replace(/~0/gu, '~'));
}

function index(key: string, length: number, path: string, allowEnd: boolean): number {
  if (!/^(0|[1-9]\d*)$/u.test(key)) throw new Error(`no such path ${path}`);
  const i = Number(key);
  if (i > length || (i === length && !allowEnd)) throw new Error(`no such path ${path}`);
  return i;
}

function applyOne(doc: unknown, op: JsonPatchOp): void {
  const keys = parts(op.path);
  const last = keys.pop();
  if (last === undefined) throw new Error('the whole game cannot be replaced');
  let node: unknown = doc;
  for (const key of keys) {
    if (Array.isArray(node)) node = node[index(key, node.length, op.path, false)];
    else if (typeof node === 'object' && node !== null && Object.hasOwn(node, key)) node = (node as Record<string, unknown>)[key];
    else throw new Error(`no such path ${op.path}`);
  }
  if (Array.isArray(node)) {
    if (op.op === 'add') {
      if (last === '-') node.push(op.value);
      else node.splice(index(last, node.length, op.path, true), 0, op.value);
    } else if (op.op === 'replace') node[index(last, node.length, op.path, false)] = op.value;
    else node.splice(index(last, node.length, op.path, false), 1);
    return;
  }
  if (typeof node !== 'object' || node === null) throw new Error(`no such path ${op.path}`);
  const obj = node as Record<string, unknown>;
  if (last === '__proto__' || last === 'constructor' || last === 'prototype') throw new Error(`no such path ${op.path}`);
  if (op.op === 'add') obj[last] = op.value;
  else if (!Object.hasOwn(obj, last)) throw new Error(`no such path ${op.path}`);
  else if (op.op === 'replace') obj[last] = op.value;
  else delete obj[last];
}

/** Applies add, replace and remove. Pure: the game handed in is not changed. Throws on a path that does not exist. */
export function applyPatch(game: Game, patch: JsonPatch): Game {
  const doc = structuredClone(game);
  for (const op of patch) {
    if (op.op !== 'add' && op.op !== 'replace' && op.op !== 'remove') throw new Error(`operation ${String((op as { op: unknown }).op)} is not allowed`);
    applyOne(doc, op.op === 'remove' ? op : { ...op, value: structuredClone(op.value) });
  }
  return doc;
}

/** JSON with keys in a fixed order, used to see whether a patch changed anything. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function sameGame(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

function fail(code: PatchCode, ...errors: string[]): PatchCheck {
  return { ok: false, code, errors };
}

/** The eight checks of builder.md 4.3, in order. The first one that fails names the code. */
export function checkPatch(patch: unknown, game: Game, opts: CheckPatchOptions): PatchCheck {
  if (!Array.isArray(patch) || patch.length === 0) return fail('bad-op', 'a patch is a list of 1 or more operations');
  if (patch.length > opts.maxOps) return fail('too-many-ops', `a patch may hold at most ${opts.maxOps} operations`);

  const ops: JsonPatch = [];
  for (const raw of patch as unknown[]) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return fail('bad-op', 'each operation must be an object');
    const o = raw as Record<string, unknown>;
    if (o.op !== 'add' && o.op !== 'replace' && o.op !== 'remove') return fail('bad-op', `operation ${String(o.op)} is not allowed`);
    if (Object.keys(o).some((k) => k !== 'op' && k !== 'path' && k !== 'value')) return fail('bad-op', 'an operation holds op, path and value and nothing else');
    if (typeof o.path !== 'string' || !pathAllowed(o.op, o.path)) return fail('bad-path', `${o.op} ${String(o.path)} is not allowed`);
    if (o.op === 'remove') ops.push({ op: 'remove', path: o.path });
    else {
      if (o.value === undefined) return fail('bad-value', `${o.op} ${o.path} needs a value`);
      ops.push({ op: o.op, path: o.path, value: o.value });
    }
  }

  for (const op of ops) {
    if (op.op === 'remove') continue;
    const refused = checkDeep(op.value);
    if (!refused.ok) return fail('filter', refused.rule);
  }

  for (const op of ops) {
    if (op.op === 'remove') continue;
    const named: unknown[] = [];
    if (op.path.endsWith('/drawing')) named.push(op.value);
    else if (op.path === '/things/-' && typeof op.value === 'object' && op.value !== null && 'drawing' in op.value) named.push((op.value as { drawing: unknown }).drawing);
    for (const d of named) {
      if (typeof d !== 'string' || !opts.drawings.includes(d)) return fail('bad-value', `there is no drawing ${String(d)}`);
    }
  }

  let next: Game;
  try {
    next = applyPatch(game, ops);
  } catch (err) {
    return fail('bad-path', err instanceof Error ? err.message : 'a path does not exist');
  }

  const checked = opts.validate(next);
  if (!checked.ok) return fail('schema', ...checked.errors);
  if (sameGame(next, game)) return fail('no-change', 'the patch changes nothing');
  return { ok: true, game: checked.game ?? next, patch: ops };
}
