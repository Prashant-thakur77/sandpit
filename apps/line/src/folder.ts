// The family folder as the Line sees it: the list of filed versions, and a drawing from the folder
// put into the game. Source: hackathon/specs/family-folder.md. The decisions are in packages/core.
import { checkDrawing, drawingPatch, drawingPath, errorText, line, newestDrawing, preCheckpoint, stepText, summarise, viewDots } from '@sandpit/core';
import type { Game, JsonPatch } from '@sandpit/core';
import { checkpointWithRetry, fileDot, saveDot } from './change.js';
import type { Emit } from './change.js';
import { restoreWithRetry, untilPlaying } from './moves.js';
import { currentDot, lineDots, playtest, readGame } from './scope.js';
import type { Scope } from './scope.js';
import type { World } from './world.js';

const USED = 'drawings.used';

function usedDrawings(world: World): Record<string, number> {
  return world.db.kvJson<Record<string, number>>(USED) ?? {};
}

/**
 * Puts the newest drawing in the family folder into the game. The caller holds the scope's lock.
 * Answers 'ask' when that drawing was used before and the child has not said to use it again.
 */
export async function useDrawing(world: World, s: Scope, target: string | undefined, sentence: string, heardRaw: string | null, emit: Emit, again: boolean): Promise<'done' | 'ask' | 'stopped'> {
  const { db, pit } = world;
  const t0 = Date.now();
  const steps: string[] = [];
  const step = (text: string): void => { steps.push(text); emit({ type: 'step', text }); };
  const stop = (childText: string): 'stopped' => { emit({ type: 'error', childText }); return 'stopped'; };

  step(line('drawing-getting'));
  let drawings;
  try { drawings = await world.connectors.folder.listDrawings(); } catch { return stop(line('folder-error')); }
  const newest = newestDrawing(drawings);
  if (!newest) return stop(line('drawing-none'));
  const used = usedDrawings(world);
  if (!again && used[newest.fileId] !== undefined) return 'ask';
  let bytes: Uint8Array;
  try { bytes = await world.connectors.folder.download(newest.fileId); } catch { return stop(line('folder-error')); }
  const checked = checkDrawing(bytes);
  if (!checked.ok) return stop(line(checked.why === 'not-image' || checked.why === 'unreadable' ? 'drawing-not-image' : 'drawing-too-big'));

  const { game, valid } = await readGame(world, s.sprite);
  if (!game || !valid) return stop(errorText({ code: 'bad-settings' }, null).shown);
  const id = db.nextDotId();
  const path = drawingPath(newest.name, id);
  const patch: JsonPatch | null = drawingPatch(game as Game, target, path);
  if (!patch) return stop(line('drawing-no-target'));

  const pre = preCheckpoint(id);
  if (!(await checkpointWithRetry(world, s.sprite, pre, `before: ${sentence.slice(0, 100)}`, 1))) return stop(errorText({ code: 'checkpoint-failed' }, game as Game).shown);
  const undo = async (childText: string): Promise<'stopped'> => {
    await restoreWithRetry(world, s.sprite, pre);
    await untilPlaying(world, s.sprite);
    await world.deleteCheckpoint(s.sprite, pre);
    return stop(childText);
  };
  step(line('drawing-putting'));
  const put = await pit.putFile(s.sprite, path, bytes);
  if (!put.ok) return undo(errorText({ code: 'pit-unreachable' }, null).shown);
  const applied = await pit.apply(s.sprite, patch, sentence, id);
  if (!applied.ok) return undo(errorText({ code: 'bad-settings' }, game as Game).shown);
  step(stepText({ kind: 'phase', name: 'playtest' }));
  const verdict = await playtest(world, s.sprite);
  const parent = currentDot(world, s);
  const dot = await saveDot(world, s, {
    id, kind: 'drawing', sentence, heardRaw, path: 'rule', patch, summary: summarise(patch, game as Game) || line('drawing-done'), verdict, steps, t0, spend: null,
    sprite: s.sprite, parent: parent?.id ?? null, current: true,
  });
  if (!dot) return undo(errorText({ code: 'checkpoint-failed' }, game as Game).shown);
  if (dot.works) await world.deleteCheckpoint(s.sprite, pre);
  db.kvSet(USED, JSON.stringify({ ...used, [newest.fileId]: id }));
  db.kvSet(`drawing:${id}`, JSON.stringify({ fileId: newest.fileId, name: newest.name, path, bytes: bytes.byteLength, width: checked.width, height: checked.height }));
  const view = viewDots([dot], dot.id)[0];
  if (view) emit({ type: 'dot', dot: view });
  emit({ type: 'step', text: line('drawing-done') });
  if (dot.works) world.background(fileDot(world, s, dot, await pit.pack(s.sprite).catch(() => null)));
  return 'done';
}

/** `GET /api/folder`: what is in the folder now, read live, beside what the line says should be there. */
export async function folderView(world: World, s: Scope): Promise<Record<string, unknown>> {
  const t0 = Date.now();
  const folder = world.connectors.folder;
  const dots = lineDots(world, s);
  const working = dots.filter((d) => d.works && d.kind !== 'both-b' && d.sentence !== '');
  const names = [...new Set(s.gameIds.map((id) => world.db.game(id)?.name).filter((n): n is string => n !== undefined))];
  const listed = (await Promise.all(names.map((name) => folder.listVersions(name)))).flat();
  const filed = new Map(dots.filter((d) => d.folderFileId !== null).map((d) => [`${d.folderFileId}:${d.folderVersion}`, d]));
  const versions = listed.map((v) => {
    const dot = filed.get(`${v.fileId}:${v.version}`) ?? null;
    return { ...v, dotId: dot?.id ?? null, sentence: dot?.sentence ?? null, color: dot?.color ?? null };
  });
  const there = new Set(versions.map((v) => v.dotId).filter((id): id is number => id !== null));
  const notFiled = dots.filter((d) => d.works && d.kind !== 'both-b' && d.folderFileId === null).map((d) => d.id);
  const missing = working.filter((d) => d.folderFileId !== null && !there.has(d.id)).map((d) => d.id);
  const used = usedDrawings(world);
  let drawings: Record<string, unknown>[] = [];
  try { drawings = (await folder.listDrawings()).map((d) => ({ ...d, used: used[d.fileId] !== undefined, usedByDot: used[d.fileId] ?? null })); } catch { drawings = []; }
  const inFolder = versions.filter((v) => v.dotId !== null).length;
  return {
    mode: await folder.mode(), standIn: world.connectors.standIns.includes('folder'), game: s.game.name,
    workingDots: working.length, inFolder, notFiledYet: notFiled, missing,
    // The count check: every working dot is in the folder, waiting to be filed, or named as missing.
    countsMatch: missing.length === 0 && inFolder + notFiled.filter((id) => working.some((d) => d.id === id)).length === working.length,
    versions, drawings, cards: [], readMs: Date.now() - t0,
    dots: dots.length, notFiled,
  };
}
