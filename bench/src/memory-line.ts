// The memory line: one line of working dots made by the rule path alone, kept on disk so the
// memory run can search it later. The Line writes each dot's summary and caption itself.
// Two files come out: the captions and summaries without the sentences, and the sentences apart.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SayEvent } from '@sandpit/core';
import { say } from '../../apps/line/src/change.js';
import { move } from '../../apps/line/src/moves.js';
import { currentDot, lineDots, resolveScope } from '../../apps/line/src/scope.js';
import type { World } from './line.js';

export const MEMORY_LINE_DOTS = 40;

export interface LineDot { dot: number; sentence: string; summary: string; caption: string }

export interface MemoryLineResult {
  dots: LineDot[];
  /** Candidates that made no working rule dot, with what happened. */
  skipped: { text: string; what: string }[];
  said: number;
}

export interface MemoryLineOptions {
  world: World;
  candidates: readonly string[];
  want?: number;
  log?: (line: string) => void;
}

/** Says the candidates in order on the line of scope `me` until `want` working rule dots are on it. */
export async function buildMemoryLine(options: MemoryLineOptions): Promise<MemoryLineResult> {
  const { world } = options;
  const want = options.want ?? MEMORY_LINE_DOTS;
  const log = options.log ?? (() => {});
  if (world.connectors.model.available()) throw new Error('a model is set: the memory line is made by the rule path alone');
  await world.ensurePit(world.pitName());
  const scope = resolveScope(world, 'me');
  if (!scope) throw new Error('the line has no game');

  const made: number[] = [];
  const skipped: { text: string; what: string }[] = [];
  let said = 0;
  for (const text of options.candidates) {
    if (made.length >= want) break;
    said += 1;
    const before = currentDot(world, scope)?.id ?? null;
    const events: SayEvent[] = [];
    await say(world, scope, { text }, (ev) => { events.push(ev); });
    await world.idle();
    const dot = events.find((ev): ev is Extract<SayEvent, { type: 'dot' }> => ev.type === 'dot')?.dot;
    if (dot && dot.works && dot.path === 'rule') {
      made.push(dot.id);
      log(`dot ${dot.id} works "${text}"`);
      continue;
    }
    if (dot && before !== null) {
      // A dot that does not work stays on the line as it would for a child; the line is pulled back before the next sentence.
      await move(world, scope, { toDot: before, how: 'pull' });
      skipped.push({ text, what: 'the dot did not pass the play-test; the line was pulled back' });
    } else {
      const error = events.find((ev): ev is Extract<SayEvent, { type: 'error' }> => ev.type === 'error');
      const sorted = events.find((ev): ev is Extract<SayEvent, { type: 'sorted' }> => ev.type === 'sorted');
      skipped.push({ text, what: error?.childText ?? (sorted ? `sorted as ${sorted.as}` : 'no dot was made') });
    }
    log(`skipped "${text}": ${skipped[skipped.length - 1]!.what}`);
  }

  const byId = new Map(lineDots(world, scope).map((d) => [d.id, d]));
  const dots = made.map((id) => byId.get(id)).filter((d) => d !== undefined)
    .map((d) => ({ dot: d.id, sentence: d.sentence, summary: d.summary, caption: d.caption }));
  return { dots, skipped, said };
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** The captions file holds no sentence; the truth file holds nothing else. */
export function exportMemoryLine(dots: readonly LineDot[], captionsPath: string, truthPath: string): void {
  writeJson(captionsPath, dots.map((d) => ({ dot: d.dot, caption: d.caption, summary: d.summary })));
  writeJson(truthPath, dots.map((d) => ({ dot: d.dot, sentence: d.sentence })));
}
