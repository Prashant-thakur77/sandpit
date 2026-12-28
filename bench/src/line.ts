// A Line of the bench's own, in-process: the local driver, the local connectors and no model.
// The paths run, the memory line and the memory run all work through the Line's own functions
// (apps/line/src), so what is measured is the product's code and not a copy of it.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWorld } from '../../apps/line/src/world.js';
import type { World } from '../../apps/line/src/world.js';
import { EVIDENCE_DIR, REPO_ROOT } from './evidence.js';
import { pitBundle } from './pit-hooks.js';

export type { World };

export const MODEL_NONE = 'none' as const;

/** The data folder of one bench line: `.sandpit/bench/<name>/` unless SANDPIT_DATA names another root. */
export function lineDataDir(name: string, env: Record<string, string | undefined> = process.env, repoRoot: string = REPO_ROOT): string {
  const root = env.SANDPIT_BENCH_DATA || join(repoRoot, '.sandpit', 'bench');
  return join(root, name);
}

export interface BenchLineOptions {
  dataDir: string;
  alias?: string;
  repoRoot?: string;
}

/**
 * Opens the world of a bench line. Nothing of the caller's environment is handed on, so no
 * model key, gateway or connection can reach it: the model is the stand-in that is not there.
 */
export function openBenchLine(options: BenchLineOptions): World {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const world = createWorld({
    repoDir: repoRoot,
    env: {
      SANDPIT_DRIVER: 'local',
      SANDPIT_CONNECTORS: 'local',
      SANDPIT_DATA: options.dataDir,
      SANDPIT_ALIAS: options.alias ?? 'sample',
      // The stand-in's own port is never opened by the bench; this keeps it off the demo's.
      SANDPIT_PORT: '8911',
    },
  });
  if (world.driver.kind !== 'local' || world.where !== 'laptop stand-in') throw new Error('the bench line runs on the local driver only');
  if (world.connectors.model.available()) throw new Error('a model is set: this run is the no-model run');
  return world;
}

export function needPitBundle(repoRoot: string = REPO_ROOT): void {
  const bundle = pitBundle(repoRoot);
  if (!existsSync(bundle)) throw new Error(`${bundle} is missing: run "pnpm --filter @sandpit/pit build" first`);
}

/** True when an evidence file already holds a line. A measurement that was run is not run over. */
export function alreadyRun(file: string, dir: string = EVIDENCE_DIR): boolean {
  const path = join(dir, file);
  return existsSync(path) && readFileSync(path, 'utf8').trim() !== '';
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
