// What the Line puts right when it starts after stopping in the middle of something.
// The list of repairs is decided by `recoverPlan` in packages/core; this file carries them out.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { line, mayDestroy, recoverPlan } from '@sandpit/core';
import type { PendingChange, PlaytestVerdict, RecoverAction } from '@sandpit/core';
import { saveDot } from './change.js';
import { reset } from './guest.js';
import { currentDot, resolveScope } from './scope.js';
import type { World } from './world.js';

const INTERRUPTED: PlaytestVerdict = { works: false, reason: 'threw', detail: 'the change was cut short', movedPx: 0, hashChanges: 0, ms: 0, checkedBuild: false };

/** Runs every repair once. Answers what was done, for the start-up log and for tests. */
export async function recover(world: World): Promise<RecoverAction[]> {
  const { db, driver } = world;
  // A list that cannot be read says nothing about which machines are gone, so nothing is repaired on a guess.
  let listed: { name: string }[];
  try { listed = await driver.list(); } catch { return []; }
  const sprites = listed.map((i) => i.name);
  const games = db.games();
  const kv = db.raw.prepare("SELECT key, value FROM kv WHERE key LIKE 'changing:%' OR key LIKE 'ahead:%' OR key LIKE 'behind:%'").all();
  const pending: PendingChange[] = [];
  const others: { gameId: number; key: 'ahead' | 'behind'; sprite: string }[] = [];
  for (const row of kv) {
    const key = String(row.key);
    let value: unknown = null;
    try { value = JSON.parse(String(row.value)); } catch { value = null; }
    if (key.startsWith('changing:')) {
      const p = value as Partial<PendingChange> | null;
      if (p && typeof p.sprite === 'string' && typeof p.dotId === 'number' && typeof p.scope === 'string') pending.push({ scope: p.scope, sprite: p.sprite, gameId: Number(p.gameId ?? 0), dotId: p.dotId, sentence: String(p.sentence ?? ''), at: String(p.at ?? '') });
      else db.kvDel(key);
    } else {
      const sprite = (value as { sprite?: unknown } | null)?.sprite;
      const which = key.startsWith('ahead:') ? 'ahead' : 'behind';
      if (typeof sprite === 'string') others.push({ gameId: Number(key.slice(which.length + 1)), key: which, sprite });
    }
  }
  const plan = recoverPlan({
    sprites, games,
    dots: db.dotsOf(games.map((g) => g.id)).map((d) => ({ id: d.id, gameId: d.gameId, scope: d.scope, holderSprite: d.holderSprite })),
    pending, openVisitors: db.openVisitors().map((v) => ({ id: v.id, fork: v.fork })), others,
    pairs: db.pairs().map((p) => ({ id: p.id, forkSprite: p.forkSprite, status: p.status })),
  });

  for (const action of plan) {
    try {
      if (action.kind === 'forget-change') {
        db.kvDel(`changing:${action.change.sprite}`);
      } else if (action.kind === 'mark-broken') {
        const { change } = action;
        const s = change.scope === 'me' ? resolveScope(world, 'me') : null;
        if (s && s.sprite === change.sprite) {
          // The machine is saved as it was left, and the line shows that dot as broken; the save from before it is kept.
          await driver.start(change.sprite).catch(() => undefined);
          await world.pit.waitHealthy(change.sprite, { timeoutMs: 20_000 }).catch(() => null);
          await saveDot(world, s, {
            id: change.dotId, kind: 'change', sentence: change.sentence, heardRaw: null, path: null, patch: null, summary: line('change-interrupted'), verdict: INTERRUPTED,
            steps: [line('change-interrupted')], t0: Date.now(), spend: null, sprite: change.sprite, parent: currentDot(world, s)?.id ?? null, current: true,
          });
        }
        db.kvDel(`changing:${change.sprite}`);
      } else if (action.kind === 'files-only') {
        for (const id of action.dotIds) db.setDot(id, { scope: 'files' });
      } else if (action.kind === 'forget-other') {
        db.kvDel(`${action.key}:${action.gameId}`);
      } else if (action.kind === 'end-visit') {
        const ended = action.restore ? await reset(world, action.visitorId).catch(() => false) : false;
        if (!ended) db.setVisitor(action.visitorId, { endedAt: world.now(), live: false });
      } else {
        const pair = db.pair(action.pairId);
        if (action.destroy !== null && mayDestroy(action.destroy, db.games())) await driver.destroy(action.destroy).catch(() => undefined);
        if (pair) {
          db.setPair(pair.id, { status: 'dropped' });
          if (pair.dotA !== null) db.setDot(pair.dotA, { kind: 'change' });
          if (pair.dotB !== null) db.setDot(pair.dotB, { scope: 'files' });
          db.kvDel(`pairmode:${pair.id}`);
          db.kvDel(`pairact:${pair.id}`);
          await rm(join(world.dataDir, 'both', String(pair.dotA ?? 0)), { recursive: true, force: true });
        }
      }
    } catch { /* one repair that fails does not stop the others */ }
  }
  if (plan.length > 0) db.kvSet('recovered.at', world.now());
  return plan;
}
