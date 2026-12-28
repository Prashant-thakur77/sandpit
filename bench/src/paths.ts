// The paths run: every sentence of the two sets is said to the Line's change loop with no model,
// each on its own fresh fork of the clean checkpoint, and what became of it is written down.
// It measures how much of what is asked the plain-code rule path covers by itself.

import { errorText } from '@sandpit/core';
import type { Game, SayEvent } from '@sandpit/core';
import { say } from '../../apps/line/src/change.js';
import { readGame, setupScope } from '../../apps/line/src/scope.js';
import type { GameRow } from '../../apps/line/src/db.js';
import type { EvidenceWriter } from './evidence.js';
import { MODEL_NONE } from './line.js';
import type { World } from './line.js';
import { waitForRoom } from './pit-hooks.js';
import type { PathLine, PathOutcome, PathRun, SentenceOrigin } from './types.js';

export const PATHS_FILE = 'paths.jsonl';

export interface SetSentence { id: string; text: string; size: string }
export interface SentenceSet { written_by: string; sentences: SetSentence[] }

export function checkSet(set: SentenceSet, name: string): SetSentence[] {
  if (!set || !Array.isArray(set.sentences) || set.sentences.length === 0) throw new Error(`${name}: no sentences`);
  const seen = new Set<string>();
  for (const s of set.sentences) {
    if (typeof s.id !== 'string' || typeof s.text !== 'string' || typeof s.size !== 'string' || s.text.trim() === '') throw new Error(`${name}: every sentence needs an id, a text and a size`);
    if (seen.has(s.id)) throw new Error(`${name}: the id ${s.id} is there twice`);
    seen.add(s.id);
  }
  return set.sentences;
}

export interface Reading {
  outcome: PathOutcome;
  path: string | null;
  works: boolean | null;
  category?: string;
  said?: string;
}

/**
 * Reads the Line's own events for one sentence. `noModelText` is what the Line says when no rule
 * matched and no model is set; any other stop after "change" came from a rule that matched and declined.
 */
export function readEvents(events: readonly SayEvent[], noModelText: string): Reading {
  const find = <T extends SayEvent['type']>(type: T) => events.find((ev): ev is Extract<SayEvent, { type: T }> => ev.type === type);
  const sorted = find('sorted');
  const dot = find('dot');
  const review = find('review');
  const refused = find('refused');
  const error = find('error');
  if (dot) return { outcome: dot.dot.path === 'rule' ? 'rule' : 'error', path: dot.dot.path, works: dot.dot.works };
  if (!sorted) {
    if (refused) return { outcome: 'refused', path: null, works: null };
    if (review) return { outcome: 'review', path: null, works: null };
    return { outcome: 'error', path: null, works: null, ...(error ? { said: error.childText } : {}) };
  }
  if (sorted.as !== 'change') return { outcome: 'not-a-change', path: null, works: null, category: sorted.as };
  if (review) return { outcome: 'review', path: null, works: null };
  if (error && error.childText === noModelText) return { outcome: 'needs-helper', path: null, works: null, said: error.childText };
  if (error) return { outcome: 'rule-said-no', path: null, works: null, said: error.childText };
  return { outcome: 'error', path: null, works: null };
}

export interface PathsOptions {
  world: World;
  sets: readonly { origin: SentenceOrigin; sentences: readonly SetSentence[] }[];
  writer: EvidenceWriter;
  onLine?: (line: PathLine) => void;
}

/** Says every sentence, own set first, and appends one line each to `paths.jsonl`. */
export async function runPaths(options: PathsOptions): Promise<PathLine[]> {
  const { world, writer } = options;
  if (world.connectors.model.available()) throw new Error('a model is set: this run is the no-model run');
  const pit = await world.ensurePit(world.pitName());
  const lines: PathLine[] = [];

  for (const set of options.sets) {
    for (const sentence of set.sentences) {
      // The driver destroys only short-lived names; `wreck-` is the bench's prefix for a fork of the clean checkpoint.
      const name = `wreck-paths-${sentence.id}`.toLowerCase();
      const run: PathRun = { sentence_id: sentence.id, origin: set.origin, size: sentence.size, path: null, works: null, seconds: null, usd: 0, outcome: 'error', model: MODEL_NONE };
      try {
        if (await world.driver.get(name)) await world.driver.destroy(name);
        await world.driver.fork(pit.sprite, 'golden', name);
        await world.driver.start(name);
        const game = world.db.insertGame({ alias: name, name: `Paths ${sentence.id}`, sprite: name, createdAt: world.now() });
        await world.startDot(game);
        const scope = setupScope(world.db.game(game.id) as GameRow);
        const before = await readGame(world, name);
        const noModelText = errorText({ code: 'no-model' }, before.game as Game | null).shown;

        // The saves a change takes go through the rate limiter. Its queue is waited out before the clock starts.
        await waitForRoom(world.limiter, 4);
        const events: SayEvent[] = [];
        const t0 = performance.now();
        await say(world, scope, { text: sentence.text }, (ev) => { events.push(ev); });
        run.seconds = Math.round(performance.now() - t0) / 1000;
        Object.assign(run, readEvents(events, noModelText));
      } catch (err) {
        run.outcome = 'error';
        run.error = err instanceof Error ? err.message.slice(0, 300) : 'failed';
      }
      try {
        await world.idle();
        if (await world.driver.get(name)) await world.driver.destroy(name);
      } catch (err) {
        run.cleanup_error = err instanceof Error ? err.message.slice(0, 300) : 'failed';
      }
      const line = await writer.append(PATHS_FILE, run);
      lines.push(line);
      options.onLine?.(line);
    }
  }
  return lines;
}
