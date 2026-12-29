// Moving along the line: restore to a dot, keep the newest dot on an "ahead" machine, switch machines,
// carry allowed files, bring a folder-kept dot back from the family folder, and go back by memory.
// Order of calls: the line spec sections 2.4 to 2.7 and 4.6. The decisions are in packages/core.
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  buildReceipt, carry, carrySentence, checkSizes, cleanPhrase, confirmIfBroken, decide as decideJump, dotCheckpoint, dotColor,
  expandKeep, lastWorking, line, mayDestroy, stepsBack, afterDestroyPlan, planMove, reconcilePlan, stepText, tellRateWait,
} from '@sandpit/core';
import { buildCommitCommand } from '@sandpit/core';
import type { ForwardMode, PlanDot, GoBackTarget, JumpDecision, MemoryHit, MoveHow, MoveReceipt, PlaytestVerdict, SayEvent } from '@sandpit/core';
import { unpackPlayable } from '@sandpit/kit/schema';
import type { DotFull } from './db.js';
import { currentDot, gameSha, lineDots, pitState, playtest, rememberDot } from './scope.js';
import type { Scope } from './scope.js';
import type { World } from './world.js';

export type MoveCode =
  | 'busy' | 'no-dot' | 'not-yours' | 'carry-refused' | 'carry-too-big' | 'restore-failed' | 'pit-unreachable'
  | 'carry-write-failed' | 'too-old' | 'stuck';

const STATUS: Record<MoveCode, number> = {
  'busy': 409, 'no-dot': 404, 'not-yours': 403, 'carry-refused': 422, 'carry-too-big': 422, 'restore-failed': 502,
  'pit-unreachable': 502, 'carry-write-failed': 502, 'too-old': 410, 'stuck': 502,
};

export class MoveError extends Error {
  code: MoveCode;
  status: number;
  childText: string;
  path?: string;
  constructor(code: MoveCode, childText: string, path?: string) {
    super(code);
    this.name = 'MoveError';
    this.code = code;
    this.status = STATUS[code];
    this.childText = childText;
    if (path !== undefined) this.path = path;
  }
}

export interface MoveInput {
  toDot: number;
  how: MoveHow;
  keep?: string[];
  phrase?: string;
  memory?: unknown;
}

type Step = (text: string) => void;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function planDot(d: DotFull): PlanDot {
  return { id: d.id, seq: d.seq, works: d.works, scope: d.scope, holderSprite: d.holderSprite, hasFolderFile: d.folderFileId !== null };
}

function busyError(): MoveError {
  return new MoveError('busy', 'I am still working on the last one. One moment.');
}

/** Machine dots whose checkpoint is no longer listed on the Sprite become folder-kept. Returns how many checkpoints are listed. */
export async function reconcile(world: World, s: Scope, sprite: string): Promise<number> {
  const listed = (await world.driver.listCheckpoints(sprite)).map((c) => c.id);
  for (const id of reconcilePlan(lineDots(world, s), sprite, listed)) world.db.setDot(id, { scope: 'files' });
  return listed.length;
}

/** After a change on a line that had an ahead machine: the old future's machine is destroyed, its dots stay as dots. */
export async function dropAhead(world: World, s: Scope): Promise<void> {
  const ahead = world.db.kvJson<{ sprite: string; tipDot: number }>(`ahead:${s.game.id}`);
  if (!ahead) return;
  if (mayDestroy(ahead.sprite, world.db.games())) {
    try { await world.driver.destroy(ahead.sprite); } catch { /* a machine that is already gone needs no destroying */ }
  }
  world.db.kvDel(`ahead:${s.game.id}`);
  world.db.kvDel(`at:${ahead.sprite}`);
  const listed = (await world.driver.listCheckpoints(s.sprite)).map((c) => c.id);
  for (const change of afterDestroyPlan(lineDots(world, s), ahead.sprite, listed)) {
    world.db.setDot(change.id, change.scope === 'machine' ? { holderSprite: s.sprite, scope: 'machine' } : { scope: 'files' });
  }
}

/** Builds the game and adds one commit, for files that were written without a patch (carried or brought back). */
export async function buildAndCommit(world: World, sprite: string, dotId: number, sentence: string): Promise<{ ok: boolean; output: string }> {
  if (!world.driver.supportsExec) {
    // The pit builds and commits by its own fixed list; the dot id and the sentence fill the commit subject.
    const asked = await world.pit.scripted(sprite, 'build-commit', { dotId, sentence: sentence.slice(0, 400) });
    const step = asked.steps[0];
    return { ok: asked.ok && step?.code === 0, output: `${step?.stdout ?? ''}${step?.stderr ?? ''}`.trim().slice(-600) };
  }
  const ran = await world.driver.exec(sprite, buildCommitCommand(dotId, sentence), { timeoutMs: 60_000 });
  return { ok: ran.code === 0, output: `${ran.stdout}${ran.stderr}`.trim().slice(-600) };
}

export async function restoreWithRetry(world: World, sprite: string, checkpointId: string): Promise<'ok' | 'gone' | 'failed'> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await world.driver.restore(sprite, checkpointId);
      return 'ok';
    } catch (err) {
      const text = `${(err as { code?: unknown }).code ?? ''} ${err instanceof Error ? err.message : ''}`;
      if (/not[_ -]?found|no checkpoint|404|422/iu.test(text)) return 'gone';
      if (attempt === 0) await sleep(world.driver.kind === 'local' ? 200 : 2000);
    }
  }
  return 'failed';
}

/** Waits until the machine's pit answers after a restore or a start and the game is served. */
export async function untilPlaying(world: World, sprite: string, bootBefore?: string): Promise<boolean> {
  let health = await world.pit.waitHealthy(sprite, { ...(bootBefore !== undefined ? { notBoot: bootBefore } : {}), timeoutMs: 60_000 });
  if (!health) {
    try { await world.driver.start(sprite); } catch { /* reported below */ }
    health = await world.pit.waitHealthy(sprite, { timeoutMs: 30_000 });
  }
  return health !== null;
}

interface Kept { dir: string; files: { path: string; bytes: Uint8Array }[] }

async function readKept(world: World, s: Scope, keep: readonly string[]): Promise<Kept | null> {
  if (keep.length === 0) return null;
  // Anything that is not a keep word or a path on the list is refused before a single call is made.
  for (const word of keep) {
    if (!(carry.KEEP_WORDS as readonly string[]).includes(word) && !carry.allowed(word)) throw new MoveError('carry-refused', line('carry-refused'), word);
  }
  const state = await pitState(world, s.sprite);
  if (!state) throw new MoveError('pit-unreachable', "I can't reach your game's computer right now.");
  const { paths, refused } = expandKeep(keep, state);
  if (refused.length > 0) throw new MoveError('carry-refused', line('carry-refused'), refused[0]);
  const files: Kept['files'] = [];
  for (const path of paths) {
    const bytes = await world.pit.getFile(s.sprite, path);
    if (bytes) files.push({ path, bytes });
  }
  const sizes = checkSizes(files.map((f) => ({ path: f.path, bytes: f.bytes.byteLength })));
  if (!sizes.ok) throw new MoveError('carry-too-big', line('carry-too-big'));
  if (files.length === 0) return null;
  // Written to the Line before anything else, so a crash in the middle loses nothing.
  const dir = join(world.dataDir, 'carry', randomBytes(6).toString('hex'));
  for (const f of files) {
    const target = join(dir, f.path);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, f.bytes);
  }
  return { dir, files };
}

export interface LandExtra {
  summary?: string;
  path?: DotFull['path'];
  color?: string;
  /** A key script the play-test runs after its own. */
  keys?: unknown[];
  /** Checked after the build and before the save. False stops the landing with no dot. */
  verify?: (state: Awaited<ReturnType<typeof pitState>>) => boolean;
}

/** Writes files onto a machine, builds, play-tests, saves, and makes the `carry` dot. Null when it could not be done. */
export async function landFiles(world: World, s: Scope, sprite: string, files: readonly { path: string; bytes: Uint8Array }[], sentence: string, parent: number, extra: LandExtra = {}): Promise<{ dot: DotFull; verdict: PlaytestVerdict } | null> {
  const t0 = Date.now();
  const id = world.db.nextDotId();
  for (const f of files) {
    const put = await world.pit.putFile(sprite, f.path, f.bytes);
    if (!put.ok) return null;
  }
  const built = await buildAndCommit(world, sprite, id, sentence);
  if (!built.ok) return null;
  const state = await pitState(world, sprite);
  if (extra.verify && !extra.verify(state)) return null;
  const verdict = await playtest(world, sprite, extra.keys);
  const checkpointId = dotCheckpoint(id);
  await world.checkpoint(sprite, checkpointId, sentence.slice(0, 100));
  const dots = lineDots(world, s);
  const dot = world.db.tx(() => {
    const made = world.db.insertDot({
      id, gameId: s.game.id, seq: Math.max(0, ...dots.map((d) => d.seq)) + 1, kind: 'carry', sentence, path: extra.path ?? null, summary: extra.summary ?? 'I brought it with you.',
      works: verdict.works, verdict, holderSprite: sprite, checkpointId, scope: 'machine', parentDot: parent, createdAt: world.now(),
      msTotal: Date.now() - t0, usd: 0, steps: [], color: extra.color ?? dotColor(sentence), whereRan: world.where,
    });
    world.db.setGame(s.game.id, { currentDot: id });
    world.db.kvSet(`at:${sprite}`, String(id));
    const sha = gameSha(state);
    if (sha) world.db.kvSet(`sha:${id}`, sha);
    rememberDot(world, id, state);
    return made;
  });
  world.events.emit({ kind: 'dot', sprite, dotId: id, ok: verdict.works, ms: dot.msTotal, text: `Dot ${dot.seq}${verdict.works ? '' : ' (broken)'}: ${sentence}`, data: { seq: dot.seq, works: verdict.works, files: files.length } });
  return { dot, verdict };
}

/** Brings a filed dot back as files: the playable is read from the family folder and unpacked onto the machine. */
async function fromFolder(world: World, s: Scope, sprite: string, target: DotFull, parent: number): Promise<{ dot: DotFull; verdict: PlaytestVerdict } | null> {
  let files: { path: string; bytes: Uint8Array }[];
  try {
    const html = await world.connectors.folder.download(target.folderFileId ?? '', target.folderVersion ?? undefined);
    const src = unpackPlayable(html);
    files = [{ path: 'game.json', bytes: new TextEncoder().encode(`${JSON.stringify(src.game, null, 2)}\n`) }];
    if (typeof src.rules === 'string') files.push({ path: 'rules.js', bytes: new TextEncoder().encode(src.rules) });
    for (const [name, bytes] of Object.entries(src.drawings)) {
      const path = name.startsWith('drawings/') ? name : `drawings/${name}`;
      if (carry.allowed(path)) files.push({ path, bytes });
    }
  } catch {
    return null;
  }
  return landFiles(world, s, sprite, files, `from the family folder: ${target.sentence}`.slice(0, 200), parent, { summary: line('folder-from') }).catch(() => null);
}

function forwardMode(world: World): ForwardMode {
  return world.db.kvGet('forward_mode') === 'restore' ? 'restore' : 'ahead';
}

/**
 * Runs one move. The caller holds the scope's lock.
 * Throws MoveError with the child's words when the move cannot start or could not be done.
 */
async function moveSteps(world: World, s: Scope, input: MoveInput, step: Step): Promise<MoveReceipt> {
  const t0 = Date.now();
  const { db, driver } = world;
  const dots = lineDots(world, s);
  const target = dots.find((d) => d.id === input.toDot) ?? null;
  if (!target) {
    if (db.dot(input.toDot)) throw new MoveError('not-yours', line('move-not-yours'));
    throw new MoveError('no-dot', line('move-no-dot'));
  }
  const current = currentDot(world, s);
  const working = s.sprite;
  const kept = await readKept(world, s, input.keep ?? []);
  const fail = async (err: MoveError): Promise<never> => {
    if (kept) await rm(kept.dir, { recursive: true, force: true });
    throw err;
  };

  const otherKey = db.kvGet(`ahead:${s.game.id}`) !== null || db.kvGet(`behind:${s.game.id}`) !== null;
  const dirty = db.kvGet(`wrecked:${working}`) === '1' || (current?.id === target.id && !(await playtest(world, working)).works);
  const plan = planMove({
    target: planDot(target),
    current: current ? planDot(current) : null,
    working,
    workingAt: Number(db.kvGet(`at:${working}`) ?? '0') || null,
    dirty,
    how: input.how,
    dots: dots.map(planDot),
    ahead: { forwardMode: forwardMode(world), scopeIsMe: s.scope === 'me', maxSprites: world.maxSprites, otherMachine: otherKey, forkDepth: 1 },
  });
  if (plan.kind === 'error') return fail(new MoveError(plan.code, line(plan.code === 'too-old' ? 'too-old' : 'move-no-dot')));

  const hashBefore = db.notebookHash();
  const bootBefore = await driver.bootId(working);
  let sprite = working;
  let checkpointId = '';
  let restored = false;
  let switched = false;
  let aheadSprite: string | null = null;
  let msToPlaying = 0;
  let verdict: PlaytestVerdict;
  let landed = target.id;
  let filesFrom: number | null = null;
  let carryDot: number | null = null;
  const forward = current !== null && target.seq > current.seq;
  step(`${forward ? 'Going forward to' : 'Going back to'}: ${target.sentence}`);

  if (plan.kind === 'stay') {
    verdict = await playtest(world, working);
  } else if (plan.kind === 'restore') {
    if (plan.forkAhead && current) {
      const other = aheadName(world, s.game.id);
      step('I am keeping your newest one before I go back.');
      try {
        if (await driver.get(other)) await driver.destroy(other);
        await driver.fork(working, current.checkpointId, other);
        const info = await driver.get(other);
        if (info && info.status !== 'stopped') await driver.stop(other);
        db.tx(() => {
          db.setDot(current.id, { holderSprite: other });
          db.kvSet(`ahead:${s.game.id}`, JSON.stringify({ sprite: other, tipDot: current.id }));
          db.kvSet(`at:${other}`, String(current.id));
        });
        aheadSprite = other;
      } catch {
        // The move goes on without an ahead machine, and the Notebook's acts say so.
        db.insertAct({ at: world.now(), kind: 'fork-failed', text: line('fork-failed'), because: 'You pulled the line back.', dotId: current.id, gameId: s.game.id });
      }
    }
    checkpointId = target.checkpointId;
    const tRestore = Date.now();
    if (tellRateWait(world.limiter.waitMs())) step(stepText({ kind: 'phase', name: 'rate-wait' }));
    const outcome = await restoreWithRetry(world, working, checkpointId);
    if (outcome === 'gone') {
      // The save is gone from the machine. A dot that was filed comes back from the folder as files.
      await reconcile(world, s, working);
      if (!target.folderFileId) return fail(new MoveError('too-old', line('too-old')));
      step(line('checkpoint-gone'));
      const made = await fromFolder(world, s, working, target, current?.id ?? target.id);
      if (!made) return fail(new MoveError('too-old', line('too-old')));
      const bootNow = await driver.bootId(working);
      const hashNow = db.notebookHash();
      const took = Date.now() - t0;
      const id = db.insertMove({
        gameId: s.game.id, at: world.now(), fromDot: current?.id ?? null, toDot: made.dot.id, how: input.how, phrase: input.phrase ?? null, memory: input.memory ?? null,
        ms: took, bootBefore, bootAfter: bootNow, aheadSprite, checkpointId: '', notebookBefore: hashBefore, notebookAfter: hashNow, kept: [], whereRan: world.where,
      });
      if (kept) await rm(kept.dir, { recursive: true, force: true });
      return buildReceipt({
        moveId: id, how: input.how, fromDot: current?.id ?? null, toDot: made.dot.id, sprite: working, checkpointId: '', restored: false, switched: false, bootBefore, bootAfter: bootNow,
        ms: took, msToPlaying: 0, notebookHashBefore: hashBefore, notebookHashAfter: hashNow, aheadSprite, kept: [], carryDot: made.dot.id, filesFrom: target.id,
        scope: 'files', verdict: made.verdict, where: world.where,
      });
    }
    if (outcome === 'failed') return fail(new MoveError('restore-failed', line('restore-failed')));
    restored = true;
    db.kvDel(`wrecked:${working}`);
    if (!(await untilPlaying(world, working, bootBefore))) return fail(new MoveError('pit-unreachable', line('stuck')));
    await world.pit.gameIndex(working);
    msToPlaying = Date.now() - tRestore;
    for (const id of plan.filesOnly) db.setDot(id, { scope: 'files' });
    await reconcile(world, s, working);
    verdict = await playtest(world, working);
    db.tx(() => {
      db.setGame(s.game.id, { currentDot: target.id });
      db.kvSet(`at:${working}`, String(target.id));
    });
  } else if (plan.kind === 'switch') {
    const other = plan.to;
    step('Waking up the other computer.');
    const tStart = Date.now();
    try {
      await driver.start(other);
    } catch {
      return fail(new MoveError('pit-unreachable', line('stuck')));
    }
    if (!(await untilPlaying(world, other))) return fail(new MoveError('pit-unreachable', line('stuck')));
    if (Number(db.kvGet(`at:${other}`) ?? '0') !== target.id) {
      const outcome = await restoreWithRetry(world, other, target.checkpointId);
      if (outcome !== 'ok') return fail(new MoveError('restore-failed', line('restore-failed')));
      if (!(await untilPlaying(world, other))) return fail(new MoveError('pit-unreachable', line('stuck')));
      restored = true;
      checkpointId = target.checkpointId;
    } else if (!(await driver.listCheckpoints(other)).some((c) => c.id === target.checkpointId)) {
      // A fork does not carry its source's checkpoints: save the dot on the machine that now holds it.
      await world.checkpoint(other, target.checkpointId, target.sentence.slice(0, 100));
    }
    await world.pit.gameIndex(other);
    msToPlaying = Date.now() - tStart;
    await reconcile(world, s, other);
    verdict = await playtest(world, other);
    // Switch: the other machine is now the working one. The machine just left keeps every dot it holds.
    const leftAt = Number(db.kvGet(`at:${working}`) ?? '0');
    const wasAhead = db.kvJson<{ sprite: string }>(`ahead:${s.game.id}`)?.sprite === other;
    db.tx(() => {
      db.setGame(s.game.id, { sprite: other, currentDot: target.id });
      db.kvSet(`at:${other}`, String(target.id));
      if (wasAhead) {
        db.kvDel(`ahead:${s.game.id}`);
        db.kvSet(`behind:${s.game.id}`, JSON.stringify({ sprite: working }));
      } else {
        db.kvDel(`behind:${s.game.id}`);
        db.kvSet(`ahead:${s.game.id}`, JSON.stringify({ sprite: working, tipDot: leftAt }));
      }
    });
    try { await driver.stop(working); } catch { /* a machine that is already stopped is fine */ }
    sprite = other;
    s.sprite = other;
    s.game = db.game(s.game.id) ?? s.game;
    switched = true;
    aheadSprite = other;
  } else {
    // A folder-kept dot: nothing is restored. The present machine gets the old project's files.
    step(`Bringing back the files for: ${target.sentence}`);
    const made = await fromFolder(world, s, working, target, current?.id ?? target.id);
    if (made === null) return fail(new MoveError('too-old', line('too-old')));
    verdict = made.verdict;
    landed = made.dot.id;
    carryDot = made.dot.id;
    filesFrom = target.id;
  }

  const keptPaths: string[] = [];
  if (kept) {
    const made = await landFiles(world, s, sprite, kept.files, carrySentence(kept.files.map((f) => f.path)), landed).catch(() => null);
    await rm(kept.dir, { recursive: true, force: true });
    if (!made) {
      // Put the dot back clean, with no carry dot.
      if (target.scope === 'machine') {
        await restoreWithRetry(world, sprite, target.checkpointId);
        await untilPlaying(world, sprite);
        await playtest(world, sprite);
      }
      throw new MoveError('carry-write-failed', line('carry-write-failed'));
    }
    keptPaths.push(...kept.files.map((f) => f.path));
    carryDot = made.dot.id;
    verdict = made.verdict;
  }

  const bootAfter = await driver.bootId(sprite);
  const hashAfter = db.notebookHash();
  const ms = Date.now() - t0;
  const moveId = db.insertMove({
    gameId: s.game.id, at: world.now(), fromDot: current?.id ?? null, toDot: landed, how: input.how, phrase: input.phrase ?? null, memory: input.memory ?? null,
    ms, bootBefore, bootAfter, aheadSprite, checkpointId, notebookBefore: hashBefore, notebookAfter: hashAfter, kept: keptPaths, whereRan: world.where,
  });
  return buildReceipt({
    moveId, how: input.how, fromDot: current?.id ?? null, toDot: landed, sprite, checkpointId, restored, switched, bootBefore, bootAfter, ms, msToPlaying,
    notebookHashBefore: hashBefore, notebookHashAfter: hashAfter, aheadSprite, kept: keptPaths, carryDot, filesFrom,
    scope: filesFrom !== null ? 'files' : 'machine', verdict, where: world.where,
  });
}

/** One move, with the scope's lock. A second move or a move during a change is refused, not queued. */
export function move(world: World, s: Scope, input: MoveInput, step?: Step): Promise<MoveReceipt> {
  return world.events.within({ scope: s.scope, sprite: s.sprite }, async () => {
    const release = await world.lock(s.scope, 'move');
    if (!release) throw busyError();
    try {
      return await moveLocked(world, s, input, step);
    } finally {
      release();
      await clearCarry(world);
    }
  });
}

/** The machine that keeps a game's newest dot while the line is pulled back. Each game has its own. */
export function aheadName(world: World, gameId: number): string {
  return `${world.db.kvGet(`base:${gameId}`) ?? world.pitName()}-ahead`;
}

/** One move, start to finish, with what came of it written to the feed. The caller holds the scope's lock. */
export async function moveLocked(world: World, s: Scope, input: MoveInput, step: Step = () => {}): Promise<MoveReceipt> {
  const t0 = Date.now();
  const from = s.sprite;
  try {
    const receipt = await moveSteps(world, s, input, step);
    const dot = world.db.dot(receipt.toDot);
    world.events.emit({
      kind: 'go-back', sprite: from, dotId: receipt.toDot, ms: Date.now() - t0, ok: receipt.verdict.works,
      text: `Went ${input.how === 'forward' ? 'forward' : 'back'} to dot ${dot?.seq ?? receipt.toDot} (${input.how}). ${receipt.restored ? 'The whole machine was restored.' : receipt.switched ? 'The other machine was started.' : receipt.scope === 'files' ? 'The files were brought back.' : 'The machine was already there.'}`,
      data: { how: input.how, restored: receipt.restored, switched: receipt.switched, bootChanged: receipt.bootChanged, notebookUnchanged: receipt.notebookUnchanged, msToPlaying: receipt.msToPlaying, where: receipt.where },
    });
    return receipt;
  } catch (err) {
    world.events.emit({ kind: 'go-back', sprite: from, ms: Date.now() - t0, ok: false, text: `The move (${input.how}) could not be done${err instanceof MoveError ? `: ${err.code}` : ''}.`, data: { how: input.how } });
    throw err;
  }
}

async function clearCarry(world: World): Promise<void> {
  const dir = join(world.dataDir, 'carry');
  try {
    if ((await readdir(dir)).length === 0) await rm(dir, { recursive: true, force: true });
  } catch { /* nothing was carried */ }
}

/** The dot a spoken go-back or forward names, when it names one without memory. */
export function targetDot(world: World, s: Scope, target: GoBackTarget | { kind: 'next' } | { kind: 'newest' }): { dotId: number | null; childText?: string } {
  const dots = lineDots(world, s);
  const current = currentDot(world, s);
  if (!current) return { dotId: null, childText: line('memory-one') };
  switch (target.kind) {
    case 'previous': {
      const id = stepsBack(dots, current.id, 1);
      return id === null ? { dotId: null, childText: line('at-start') } : { dotId: id };
    }
    case 'steps': {
      const id = stepsBack(dots, current.id, target.n);
      return id === null ? { dotId: null, childText: line('at-start') } : { dotId: id };
    }
    case 'last-working': {
      return { dotId: lastWorking(dots, current.id) };
    }
    case 'dot':
      return { dotId: target.id };
    case 'next': {
      const next = dots.find((d) => d.seq > current.seq);
      return next ? { dotId: next.id } : { dotId: null, childText: line('at-newest') };
    }
    case 'newest': {
      const newest = dots.filter((d) => d.seq > current.seq).pop();
      return newest ? { dotId: newest.id } : { dotId: null, childText: line('at-newest') };
    }
    default:
      return { dotId: null };
  }
}

export interface MemoryLook {
  phrase: string;
  cleaned: string;
  hits: MemoryHit[];
  decision: JumpDecision;
  /** True when the best hit was the dot the line is already at; that hit is left out before deciding. */
  alreadyThere: boolean;
  ms: number;
  standIn: boolean;
  raw?: unknown;
}

/** Searches memory for a phrase on this line and decides: jump, show a few, or nothing. Never moves. */
export async function memoryLook(world: World, s: Scope, phrase: string, mode: 'fused' | 'keyword' | 'dense' = 'fused'): Promise<MemoryLook> {
  const cleaned = cleanPhrase(phrase);
  // Filing that is still going on is waited for, so a dot made a moment ago can be found.
  await world.idle();
  const found = await world.connectors.memory.search(s.namespace, cleaned, mode, 10);
  const dots = new Map(lineDots(world, s).filter((d) => d.sentence !== '').map((d) => [d.id, d]));
  const onLine = found.hits.filter((h) => dots.has(h.dotId));
  const here = world.db.kvGet(`wrecked:${s.sprite}`) === '1' ? null : currentDot(world, s)?.id ?? null;
  const hits = onLine.filter((h) => h.dotId !== here);
  const decision = confirmIfBroken(decideJump(hits), (id) => dots.get(id)?.works ?? false);
  // "Already there" just when the dot the line is at was itself a good match.
  const alreadyThere = here !== null && onLine[0]?.dotId === here && decideJump(onLine).kind !== 'none';
  // The search and its ranks, as code read them. The phrase is cleaned and cut by the feed.
  const top = hits.slice(0, 3).map((h) => `dot ${dots.get(h.dotId)?.seq ?? h.dotId} (keyword ${h.ranks.keyword ?? '-'}, dense ${h.ranks.dense ?? '-'}, fused ${h.fusedRank})`).join('; ');
  world.events.emit({
    kind: 'memory', sprite: s.sprite, scope: s.scope, ms: found.ms,
    text: hits.length === 0 ? `Searched memory for "${cleaned}". Nothing was found.` : `Searched memory for "${cleaned}". Best: ${top}.`,
    data: { op: 'search', mode, hits: hits.length, decision: decision.kind, standIn: found.standIn, topKeyword: hits[0]?.ranks.keyword ?? null, topDense: hits[0]?.ranks.dense ?? null, topFused: hits[0]?.fusedRank ?? null },
  });
  return { phrase, cleaned, hits, decision, alreadyThere, ms: found.ms, standIn: found.standIn, ...(found.raw !== undefined ? { raw: found.raw } : {}) };
}

/** Go back by memory, on a `say` stream. The caller holds the lock. */
export async function memoryGoBack(world: World, s: Scope, phrase: string, keep: string[], emit: (ev: SayEvent) => void): Promise<void> {
  const dots = lineDots(world, s);
  if (dots.length < 2) {
    emit({ type: 'step', text: line('memory-one') });
    return;
  }
  emit({ type: 'step', text: line('memory-looking') });
  let look: MemoryLook;
  try {
    look = await memoryLook(world, s, phrase);
  } catch {
    emit({ type: 'error', childText: line('memory-error') });
    return;
  }
  const { decision } = look;
  if (decision.kind === 'none') {
    if (look.alreadyThere) {
      emit({ type: 'step', text: line('memory-already') });
      return;
    }
    emit({ type: 'step', text: line('memory-none') });
    emit({ type: 'step', text: line('memory-hint') });
    return;
  }
  if (decision.kind === 'review') {
    const byId = new Map(dots.map((d) => [d.id, d]));
    const options = decision.options.map((id) => byId.get(id)).filter((d): d is DotFull => d !== undefined)
      .map((d) => ({ dotId: d.id, label: d.sentence, sentence: d.sentence, summary: d.summary, works: d.works, color: d.color, move: { toDot: d.id, how: 'memory' as const } }));
    emit({ type: 'review', question: line(decision.why === 'broken' ? 'memory-broken' : 'memory-review'), options });
    return;
  }
  emit({ type: 'step', text: line('memory-jump') });
  const receipt = await moveLocked(world, s, { toDot: decision.dotId, how: 'memory', keep, phrase, memory: look }, (text) => emit({ type: 'step', text }));
  emit({ type: 'moved', move: receipt });
}
