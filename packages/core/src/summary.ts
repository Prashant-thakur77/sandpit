// "What changed", written from a JSON patch by a template, for when no model is there to write it.
// Source: the memory spec section 4 and the builder spec section 4.2.
import { line } from './childwords.js';
import type { Game, JsonPatch, JsonPatchOp, Thing } from './types.js';

export const SUMMARY_MAX = 80;

function thingName(t: Thing | undefined): string {
  if (!t) return 'thing';
  return t.name ?? (t.kind === 'decor' ? t.shape : t.kind === 'enemy' ? 'baddie' : t.kind === 'pit' ? 'hole' : t.kind === 'bouncer' ? 'ball' : t.kind);
}

function the(name: string, named: boolean): string {
  return named ? name : `The ${name.toLowerCase()}`;
}

const HERO_WORDS: Readonly<Record<string, string>> = { color: 'colour', shape: 'shape', size: 'size', speed: 'speed', jump: 'jump', lives: 'lives', name: 'name', x: 'start place', y: 'start place' };
const THING_WORDS: Readonly<Record<string, string>> = { color: 'colour', shape: 'shape', kind: 'kind', name: 'name', points: 'points', x: 'place', y: 'place', w: 'size', h: 'size' };

function show(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v) : 'something new';
}

function changed(subject: string, from: unknown, to: unknown): string {
  return from === undefined ? `${subject} is ${show(to)} now.` : `${subject} changed from ${show(from)} to ${show(to)}.`;
}

function one(op: JsonPatchOp, before: Game): string | null {
  const p = op.path;
  let m: RegExpExecArray | null;
  if (p === '/things/-' && op.op === 'add') return `There is a new ${thingName(op.value as Thing)}.`;
  if ((m = /^\/things\/(\d+)$/u.exec(p)) && op.op === 'remove') return `${the(thingName(before.things[Number(m[1])]), false)} is gone.`;
  if ((m = /^\/things\/(\d+)\/move(\/.*)?$/u.exec(p))) {
    const t = before.things[Number(m[1])];
    const who = the(thingName(t), t?.name !== undefined);
    if (op.op === 'remove') return `${who} stays still now.`;
    return m[2] ? `${who} moves in a new way now.` : `${who} moves now.`;
  }
  if ((m = /^\/things\/(\d+)\/(\w+)$/u.exec(p))) {
    const t = before.things[Number(m[1])];
    const field = m[2] ?? '';
    const who = the(thingName(t), t?.name !== undefined);
    const from = t ? (t as unknown as Record<string, unknown>)[field] : undefined;
    if (op.op === 'remove') return `${who} has no ${THING_WORDS[field] ?? field} now.`;
    return changed(`${who} ${THING_WORDS[field] ?? field}`, from, op.value);
  }
  if ((m = /^\/hero\/(\w+)$/u.exec(p))) {
    const field = m[1] ?? '';
    const who = the(before.hero.name, true);
    if (field === 'drawing') return op.op === 'remove' ? `${who} does not use a drawing now.` : `${who} uses your drawing now.`;
    return changed(`The ${before.hero.name.toLowerCase()} ${HERO_WORDS[field] ?? field}`, (before.hero as unknown as Record<string, unknown>)[field], op.value);
  }
  if (p === '/world/sky') return changed('The sky', before.world.sky, op.value);
  if (p === '/world/ground') return changed('The ground', before.world.ground, op.value);
  if (p === '/world/gravity') return typeof op.value === 'number' && op.value < before.world.gravity ? 'Things fall slower now.' : 'Things fall faster now.';
  if (p === '/rules/win') return op.value === 'collect-all' ? 'You win by getting all the coins now.' : op.value === 'reach-flag' ? 'You win by getting to the flag now.' : 'You win by staying alive now.';
  if (p === '/rules/seconds') return op.op === 'remove' ? null : `The game lasts ${show(op.value)} seconds now.`;
  if (p === '/rules/touchEnemy') return op.value === 'bounce' ? 'Baddies bounce you now.' : op.value === 'nothing' ? 'Baddies can not hurt you now.' : 'Baddies hurt you now.';
  if (p === '/name') return `The game is called ${show(op.value)} now.`;
  if (p === '/text/title') return null;
  if (p === '/text/win') return `When you win it says "${show(op.value)}" now.`;
  if (p === '/text/lose') return `When you lose it says "${show(op.value)}" now.`;
  return null;
}

/**
 * One or two short sentences that say what a patch did, from the patch and the game before it.
 * Example: "The cat colour changed from orange to purple."
 */
export function summarise(patch: JsonPatch, before: Game): string {
  const adds = patch.filter((op) => op.op === 'add' && op.path === '/things/-');
  const out: string[] = [];
  if (adds.length > 1) {
    const names = new Set(adds.map((op) => thingName(op.value as Thing)));
    out.push(names.size === 1 ? `There are ${adds.length} new ${[...names][0]}s.` : `There are ${adds.length} new things.`);
  }
  let g = before;
  for (const op of patch) {
    if (!(adds.length > 1 && adds.includes(op))) {
      const s = one(op, g);
      if (s !== null && !out.includes(s)) out.push(s);
    }
    try { g = stepGame(g, op); } catch { /* the summary still stands on what was read so far */ }
  }
  if (out.length === 0) return line('default-summary');
  let text = out[0] ?? '';
  for (const s of out.slice(1)) {
    if (`${text} ${s}`.length > SUMMARY_MAX) break;
    text = `${text} ${s}`;
  }
  return text.length > SUMMARY_MAX ? line('default-summary') : text;
}

/** Follows removes so that later indexes name the right thing. */
function stepGame(g: Game, op: JsonPatchOp): Game {
  const m = /^\/things\/(\d+)$/u.exec(op.path);
  if (m && op.op === 'remove') return { ...g, things: g.things.filter((_, i) => i !== Number(m[1])) };
  if (op.path === '/things/-' && op.op === 'add') return { ...g, things: [...g.things, op.value as Thing] };
  return g;
}
