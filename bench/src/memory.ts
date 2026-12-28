// The memory run: each go-back phrase is searched on the kept memory line three ways (fused,
// keyword only, dense only) through the Line's own search, and the jump rule's answer is written down.
// Nothing moves: the search and the decision are read, and the line stays where it is.

import { decideSingle } from '@sandpit/core';
import { memoryLook } from '../../apps/line/src/moves.js';
import { currentDot } from '../../apps/line/src/scope.js';
import type { Scope } from '../../apps/line/src/scope.js';
import type { EvidenceWriter } from './evidence.js';
import type { World } from './line.js';
import { MEMORY_MODES } from './types.js';
import type { MemoryLine, MemoryRun } from './types.js';

export const MEMORY_FILE = 'memory.jsonl';

export interface Phrase { id: string | number; text: string; dot: number }

/** A phrases file is a list, or an object with the list under `phrases`. */
export function readPhrases(value: unknown, name = 'phrases'): Phrase[] {
  const list = Array.isArray(value) ? value : (value as { phrases?: unknown } | null)?.phrases;
  if (!Array.isArray(list) || list.length === 0) throw new Error(`${name}: no phrases`);
  const seen = new Set<string>();
  return list.map((raw, i) => {
    const p = raw as Partial<Phrase> | null;
    if (!p || (typeof p.id !== 'string' && typeof p.id !== 'number') || typeof p.text !== 'string' || p.text.trim() === '' || typeof p.dot !== 'number' || !Number.isInteger(p.dot)) {
      throw new Error(`${name}: phrase ${i + 1} needs an id, a text and a dot`);
    }
    if (seen.has(String(p.id))) throw new Error(`${name}: the id ${p.id} is there twice`);
    seen.add(String(p.id));
    return { id: p.id, text: p.text, dot: p.dot };
  });
}

/**
 * The split, made before any search runs: a phrase's number is its place in order of arrival,
 * counted from 1. Even numbers set the thresholds; only odd numbers are reported.
 */
export function splitOf(arrival: number): 'tune' | 'report' {
  return arrival % 2 === 0 ? 'tune' : 'report';
}

export interface MemoryOptions {
  world: World;
  scope: Scope;
  phrases: readonly Phrase[];
  origin: string;
  writer: EvidenceWriter;
  onLine?: (line: MemoryLine) => void;
}

/** Three searches a phrase, one line each. A search that fails is a line with an error, not a dropped one. */
export async function runMemory(options: MemoryOptions): Promise<MemoryLine[]> {
  const { world, scope, writer } = options;
  const splits = options.phrases.map((_, i) => splitOf(i + 1));
  const here = currentDot(world, scope)?.id ?? null;
  const lines: MemoryLine[] = [];
  for (const [i, phrase] of options.phrases.entries()) {
    for (const mode of MEMORY_MODES) {
      const run: MemoryRun = {
        phrase_id: String(phrase.id), origin: options.origin, mode, split: splits[i]!, right_dot: phrase.dot,
        rank_of_right: null, decision: 'none', jumped: false, jumped_right: false, right_is_current: phrase.dot === here,
      };
      try {
        const look = await memoryLook(world, scope, phrase.text, mode);
        const at = look.hits.findIndex((hit) => hit.dotId === phrase.dot);
        run.rank_of_right = at >= 0 ? at + 1 : null;
        // The fused search is judged by the Line's jump rule; a single way of looking by the single-mode rule.
        const decision = mode === 'fused' ? look.decision : decideSingle(look.hits);
        run.decision = decision.kind;
        run.jumped = decision.kind === 'jump';
        run.jumped_right = decision.kind === 'jump' && decision.dotId === phrase.dot;
      } catch (err) {
        run.error = err instanceof Error ? err.message.slice(0, 300) : 'failed';
      }
      const line = await writer.append(MEMORY_FILE, run);
      lines.push(line);
      options.onLine?.(line);
    }
  }
  return lines;
}
