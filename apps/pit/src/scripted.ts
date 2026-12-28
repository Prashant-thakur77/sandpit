// The fixed command lists this pit will run for the Line, by id. The wrecks are the ones in
// bench/wrecks/scripted.json, taken into the bundle when it is built: a pit on a Sprite reads no
// such file at run time, and nothing sent to the service is ever run as a command.
import { LISTING, LOOK, buildCommitCommand, twinHead, twinRecoverCommands } from '@sandpit/core';
import type { ScriptedDecision } from '@sandpit/core';
import wrecksJson from '../../../bench/wrecks/scripted.json' with { type: 'json' };

export interface ScriptedWreck { id: string; name: string; commands: string[]; guest: boolean }

export const SCRIPTED_WRECKS: readonly ScriptedWreck[] = wrecksJson.map((w) => ({ id: w.id, name: w.name, commands: [...w.commands], guest: w.guest }));

type Allowed = Extract<ScriptedDecision, { ok: true }>;

/**
 * The commands of an allowed list, and how long each may run. Null when a list needs a value the
 * request did not give in the right shape (a commit id that is not hex, a dot id that is not a number).
 */
export function scriptedCommands(allowed: Allowed, body: Record<string, unknown>): { commands: string[]; timeoutMs: number } | null {
  if (allowed.kind === 'wreck') {
    const wreck = SCRIPTED_WRECKS.find((w) => w.id === allowed.wreckId);
    return wreck ? { commands: [...wreck.commands], timeoutMs: 30_000 } : null;
  }
  if (allowed.id === 'look') return { commands: [LOOK], timeoutMs: 15_000 };
  if (allowed.id === 'listing') return { commands: [LISTING], timeoutMs: 15_000 };
  if (allowed.id === 'twin-recover') {
    if (body.head !== undefined && body.head !== null && twinHead(body.head) === null) return null;
    return { commands: twinRecoverCommands(twinHead(body.head)), timeoutMs: 60_000 };
  }
  const { dotId, sentence } = body;
  if (typeof dotId !== 'number' || !Number.isInteger(dotId) || dotId < 0 || dotId > 1e9 || typeof sentence !== 'string' || sentence.length > 400) return null;
  return { commands: [buildCommitCommand(dotId, sentence)], timeoutMs: 60_000 };
}
