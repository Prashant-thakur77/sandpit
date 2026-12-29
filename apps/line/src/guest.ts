// Guests: a visitor gets a guest fork with the sample line, may wreck it, and pulls the line back.
// The git twin is the same game on a second fork whose one way back is git.
// Source: the guest spec. Guests never reach the child's Sprite or Notebook.
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { GUEST_PREP_SPARE, LISTING, LOOK, PIT_DOWN_TERMINAL, WRECK_PREFIX, aboutSeconds, budgetLeft, guestMay, line, liveState, mayTakeFork, queueHasRoom, setRoleCommand, twinHead, twinRecoverCommands, visitLimit } from '@sandpit/core';
import type { Game, PlaytestVerdict, VisitorLeft } from '@sandpit/core';
import { validateGame } from '@sandpit/kit/schema';
import { changeLocked } from './change.js';
import type { GameRow, VisitorRow } from './db.js';
import { buildAndCommit } from './moves.js';
import { currentDot, lineDots, pitState, playtest, resolveScope, setupScope } from './scope.js';
import type { Scope } from './scope.js';
import type { World } from './world.js';

export const GUEST_FORKS = ['guest-1', 'guest-2'] as const;
export const TWIN = 'guest-git';

/** The sample line: the 12 sentences of guest.md 2.1, every one handled by the rule path. */
export const SAMPLE_SENTENCES: readonly string[] = [
  'make the sky pink',
  'make the cat jump higher',
  'add three coins',
  'make the ground green',
  'make the cat purple',
  'make the cat faster',
  'add a dog that walks',
  'make the cat bigger',
  'make the sky dark blue',
  'add a flag at the end',
  'make the cat green',
  'call the game Cat Dash',
];

export class GuestError extends Error {
  status: number;
  code: string;
  childText: string;
  constructor(status: number, code: string, childText: string) {
    super(code);
    this.name = 'GuestError';
    this.status = status;
    this.code = code;
    this.childText = childText;
  }
}

interface Ready { tipDot: number; gameId: number }
interface TwinState { visitorId: string; head: string | null; at: string }

/** The name this process runs under. A listing never shows it. */
function machineUser(): string {
  try { return userInfo().username; } catch { return ''; }
}

export { LISTING, LOOK };

/** Runs a fixed look command on a machine and returns what a terminal would show, at most 2000 characters. */
export async function look(world: World, sprite: string, command: string = LOOK): Promise<string> {
  try {
    let ran: { stdout: string; stderr: string };
    if (world.driver.supportsExec) {
      ran = await world.driver.exec(sprite, command, { timeoutMs: 15_000 });
    } else {
      // The Line cannot run a command there, so the pit runs its own fixed listing. A pit that a
      // wreck took down cannot answer; the pane says so, and going back still works without it.
      const asked = await world.pit.scripted(sprite, command === LISTING ? 'listing' : 'look', {}, 20_000);
      if (!asked.reached) return PIT_DOWN_TERMINAL;
      const step = asked.steps[0];
      if (!asked.ok || !step) return 'this computer did not answer';
      ran = step;
    }
    let text = `${ran.stdout}${ran.stderr}`.replace(/\u001b\[[0-9;]*[A-Za-z]/gu, '');
    // The stand-in's machines are folders on this laptop; the listing shows paths as the machine sees them.
    const root = join(world.dataDir, 'sprites', sprite, 'root');
    text = text.split(`${root}/home`).join('~').split(root).join('');
    // A link that points outside the machine's folder would carry this laptop's user name in its path.
    const user = machineUser();
    if (user.length >= 3) text = text.split(`/home/${user}`).join('/home/user').split(`/Users/${user}`).join('/Users/user');
    return text.slice(0, 2000);
  } catch {
    return 'this computer did not answer';
  }
}

interface ScriptedWreck { id: string; name: string; commands: string[]; guest: boolean }

/** The scripted wrecks, read from bench/wrecks/scripted.json each time. Nothing a visitor types is ever run. */
export async function scriptedWrecks(world: World): Promise<ScriptedWreck[]> {
  const text = await readFile(join(world.repoDir, 'bench', 'wrecks', 'scripted.json'), 'utf8');
  return JSON.parse(text) as ScriptedWreck[];
}

export interface WreckSteps { id: string; steps: { id: string; code: number }[] }

/**
 * Runs one scripted wreck on a machine: through the driver where it can run commands, otherwise by
 * asking the machine's own pit for the list with that id. A step the pit refused or could not be
 * asked for has code -1.
 */
export async function runWreck(world: World, sprite: string, wreck: ScriptedWreck): Promise<{ id: string; code: number }[]> {
  const steps: { id: string; code: number }[] = [];
  const stepId = (i: number): string => (wreck.commands.length === 1 ? wreck.id : `${wreck.id}-${i + 1}`);
  if (!world.driver.supportsExec) {
    const asked = await world.pit.scripted(sprite, `${WRECK_PREFIX}${wreck.id}`);
    for (const i of wreck.commands.keys()) steps.push({ id: stepId(i), code: asked.ok ? asked.steps[i]?.code ?? -1 : -1 });
    if (asked.ok) world.db.kvSet(`wrecked:${sprite}`, '1');
    return steps;
  }
  for (const [i, command] of wreck.commands.entries()) {
    const ran = await world.driver.exec(sprite, command, { timeoutMs: 30_000, env: world.driver.kind === 'local' ? { SANDPIT_JUNK_MB: '5' } : {} });
    steps.push({ id: stepId(i), code: ran.code });
  }
  world.db.kvSet(`wrecked:${sprite}`, '1');
  return steps;
}

function left(world: World, visitor: VisitorRow): VisitorLeft {
  return budgetLeft(visitor, world.now());
}

const stopped = new WeakSet<World>();
const preparing = new WeakMap<World, Promise<void>>();

/** Waits until the limiter has room to spare, so making guest machines never holds up a change. */
function polite(world: World): Promise<void> {
  return world.limiter.room(GUEST_PREP_SPARE, () => stopped.has(world));
}

/**
 * Makes a guest fork from the golden checkpoint and builds the sample line on it, then saves `ready`.
 * A fork carries no checkpoints over, so each sample dot is saved on the fork itself: one save a dot,
 * with no save before each change. That is 15 limited operations for a fork.
 */
async function ensureFork(world: World, name: string): Promise<Ready> {
  const key = `ready:${name}`;
  const known = world.db.kvJson<Ready>(key);
  const there = await world.driver.get(name);
  if (known && there) {
    await world.driver.start(name);
    return known;
  }
  const pit = await world.ensurePit(world.pitName());
  if (there && !world.driver.supportsExec) {
    // Under control by grants the Line cannot set a label or a role on a fork it makes. A guest fork
    // that setup made already has both, so it is used as it is and never destroyed and made again.
  } else {
    if (there) await world.driver.destroy(name);
    await polite(world);
    await world.driver.fork(pit.sprite, 'golden', name);
    // The fork holds the child's settings file. Its role is set to guest, so its own pit will run the scripted wrecks.
    if (world.driver.supportsExec) await world.driver.exec(name, setRoleCommand('guest'), { timeoutMs: 30_000 });
  }
  await world.driver.start(name);
  const game = world.db.insertGame({ alias: name, name: `Sample game ${name}`, sprite: name, createdAt: world.now() });
  await polite(world);
  await world.startDot(game);
  const s = setupScope(world.db.game(game.id) as GameRow);
  for (const sentence of SAMPLE_SENTENCES) {
    const made = await changeLocked(world, s, sentence, null, () => {}, { pre: false, beforeSave: () => polite(world) });
    if (!made.dot || !made.dot.works) throw new Error(`the sample line could not be made on ${name}: "${sentence}"`);
  }
  await world.idle();
  await polite(world);
  await world.checkpoint(name, 'ready', 'the sample line');
  const tip = currentDot(world, s);
  const ready: Ready = { tipDot: tip?.id ?? 0, gameId: game.id };
  world.db.kvSet(key, JSON.stringify(ready));
  world.db.kvDel(`wrecked:${name}`);
  return ready;
}

/**
 * The git twin: the same sample line as commits in its own project history, and one `ready` checkpoint.
 * It is a fork of a guest fork's `ready` checkpoint, so the sample line is not built a second time.
 */
async function ensureTwin(world: World, from: string): Promise<void> {
  if (world.db.kvGet(`ready:${TWIN}`) !== null && (await world.driver.get(TWIN))) {
    await world.driver.start(TWIN);
    return;
  }
  if (await world.driver.get(TWIN)) await world.driver.destroy(TWIN);
  await polite(world);
  await world.driver.fork(from, 'ready', TWIN);
  await world.driver.start(TWIN);
  if (!(await world.pit.waitHealthy(TWIN, { timeoutMs: 30_000 }))) throw new Error('the twin did not come up');
  await polite(world);
  await world.checkpoint(TWIN, 'ready', 'the sample line');
  world.db.kvSet(`ready:${TWIN}`, '1');
  world.db.kvDel(`wrecked:${TWIN}`);
}

export interface TryStart {
  visitorId: string;
  fork: string;
  live: boolean;
  state: 'live' | 'recording' | 'stand-in';
  queue?: { place: number; aboutSeconds: number };
  left?: VisitorLeft;
}

const setups = new WeakMap<World, Promise<unknown>>();
/** Fork setup is one at a time, so two visitors arriving together do not make the same machine twice. */
function oneAtATime<T>(world: World, work: () => Promise<T>): Promise<T> {
  const next = (setups.get(world) ?? Promise.resolve()).then(work, work);
  setups.set(world, next.catch(() => undefined));
  return next;
}

/**
 * Makes every guest fork, its sample line and the git twin ahead of time, so a visitor finds a machine
 * that is ready. It runs behind everything else: each operation waits for room to spare in the limiter.
 * Safe to call again; machines that are ready are left alone.
 */
export function prepareGuests(world: World): Promise<void> {
  const running = preparing.get(world);
  if (running) return running;
  const work = (async () => {
    if (guestState(world) === 'recording') return;
    for (const [i, name] of GUEST_FORKS.entries()) {
      // One step at a time, so a visitor who arrives in the middle waits for one machine and not for all of them.
      await oneAtATime(world, () => ensureFork(world, name));
      if (i === 0) await oneAtATime(world, () => ensureTwin(world, name));
    }
  })().finally(() => { preparing.delete(world); });
  preparing.set(world, work);
  return work;
}

/** Stops the making of guest machines (the Line is closing) and waits for the step in hand to end. */
export async function stopGuestPrep(world: World): Promise<void> {
  stopped.add(world);
  await (preparing.get(world) ?? Promise.resolve()).catch(() => undefined);
  await (setups.get(world) ?? Promise.resolve()).catch(() => undefined);
}

/** What the page is told about the guest machines: live, a recording, or the laptop stand-in. */
export function guestState(world: World): 'live' | 'recording' | 'stand-in' {
  const { db } = world;
  const now = Date.parse(world.now());
  const rows = db.raw.prepare('SELECT started_at, usd, fork, ended_at FROM visitors').all();
  const today = world.now().slice(0, 10);
  return liveState({
    driver: world.driver.kind === 'local' ? 'local' : 'sprites', maxSprites: world.maxSprites,
    forkAnswers: db.kvGet('guest.forkAnswers') !== '0',
    guestUsdToday: rows.filter((r) => String(r.started_at).slice(0, 10) === today).reduce((sum, r) => sum + Number(r.usd), 0),
    visitsLastHour: rows.filter((r) => r.fork !== '' && now - Date.parse(String(r.started_at)) < 3_600_000).length,
    queueLength: rows.filter((r) => r.ended_at === null && r.fork === '').length,
  });
}

/**
 * `POST /api/try/start`: gives the visitor a guest fork, or a place in the queue.
 * `addressKey` is the key the visit is counted under (never the address itself).
 */
export async function tryStart(world: World, visitorId?: string, addressKey?: string): Promise<TryStart> {
  const { db } = world;
  const state = guestState(world);
  const base = { live: state === 'live', state };
  const again = visitorId ? db.visitor(visitorId) : null;
  if (again && again.endedAt === null && again.fork !== '') {
    db.setVisitor(again.id, { lastSeenAt: world.now() });
    return { visitorId: again.id, fork: again.fork, ...base, left: left(world, again) };
  }
  // With no machines to spare the page plays a recording, and no fork is made.
  if (state === 'recording') return { visitorId: '', fork: '', ...base };
  return oneAtATime(world, async () => {
    const open = db.openVisitors();
    const taken = new Set(open.map((v) => v.fork));
    const waiting = open.filter((v) => v.fork === '').map((v) => v.id);
    const queued = again !== null && again.endedAt === null;
    const id = queued ? (again as VisitorRow).id : randomBytes(16).toString('hex');
    const fork = mayTakeFork(waiting, id) ? GUEST_FORKS.find((name) => !taken.has(name)) : undefined;
    const historyKey = addressKey ? `visits:${addressKey}` : null;
    const now = Date.parse(world.now());
    const history = historyKey ? (db.kvJson<number[]>(historyKey) ?? []).filter((t) => now - t < 86_400_000) : [];
    if (!queued && !visitLimit(history, now).ok) throw new GuestError(429, 'visits-used', line('guest-visits-used'));
    if (!fork) {
      if (!queued) {
        if (!queueHasRoom(waiting.length)) throw new GuestError(429, 'queue-full', line('guest-queue-full'));
        db.insertVisitor({ id, fork: '', at: world.now() });
      } else {
        db.setVisitor(id, { lastSeenAt: world.now() });
      }
      const place = (waiting.includes(id) ? waiting.indexOf(id) : waiting.length) + 1;
      return { visitorId: id, fork: '', ...base, queue: { place, aboutSeconds: aboutSeconds(place, open.filter((v) => v.fork !== ''), world.now()) } };
    }
    let ready: Ready;
    try {
      ready = await ensureFork(world, fork);
      await ensureTwin(world, fork);
      db.kvDel('guest.forkAnswers');
    } catch (err) {
      // A fork that does not come up turns the page to its recording until one answers again.
      // A Line that is closing stopped the work itself; that says nothing about the forks.
      if (!stopped.has(world)) db.kvSet('guest.forkAnswers', '0');
      throw err;
    }
    const at = world.now();
    if (queued) db.raw.prepare('UPDATE visitors SET fork = ?, started_at = ?, last_seen_at = ? WHERE id = ?').run(fork, at, at, id);
    else db.insertVisitor({ id, fork, at });
    if (historyKey) db.kvSet(historyKey, JSON.stringify([...history, now].slice(-20)));
    const sample = db.game(ready.gameId) as GameRow;
    const game = db.insertGame({ alias: fork, name: sample.name, sprite: fork, createdAt: at });
    db.setGame(game.id, { currentDot: ready.tipDot });
    db.kvSet(`visit:${id}`, JSON.stringify({ gameId: game.id, sampleGameId: sample.id }));
    db.kvSet(`at:${fork}`, String(ready.tipDot));
    return { visitorId: id, fork, ...base, left: left(world, db.visitor(id) as VisitorRow) };
  });
}

function twinHeldBy(world: World, visitorId: string): TwinState | null {
  const held = world.db.kvJson<TwinState>('lock.twin');
  if (!held) return null;
  if (Date.now() - Date.parse(held.at) > 180_000 && held.visitorId !== visitorId) return null;
  return held;
}

export interface WreckResult {
  wreck: string;
  steps: { id: string; code: number }[];
  terminal: { mine: { before: string; after: string }; twin: { before: string; after: string } | null };
  verdict: { mine: PlaytestVerdict; twin: PlaytestVerdict | null };
  twinBusy: boolean;
  left: VisitorLeft;
  where: string;
}

async function evidence(world: World, row: Record<string, unknown>): Promise<void> {
  const dir = join(world.dataDir, 'evidence');
  await mkdir(dir, { recursive: true });
  await appendFile(join(dir, 'wrecks-guest.jsonl'), `${JSON.stringify({ ran_at: world.now(), where: world.driver.kind === 'local' ? 'laptop stand-in' : 'guest fork', driver: world.driver.kind, origin: 'guest', ...row })}\n`);
}

/** `POST /api/wreck`: one scripted wreck on the visitor's fork and on the git twin. */
export function wreck(world: World, s: Scope, wreckId: string): Promise<WreckResult> {
  return world.events.within({ scope: s.scope, sprite: s.sprite }, () => wreckRun(world, s, wreckId));
}

async function wreckRun(world: World, s: Scope, wreckId: string): Promise<WreckResult> {
  const { db } = world;
  if (!s.visitor) throw new GuestError(403, 'not-yours', line('guest-not-allowed'));
  const visitor = db.visitor(s.visitor.id) as VisitorRow;
  const may = guestMay('wreck', visitor, world.now());
  if (!may.ok) throw new GuestError(429, 'budget', may.childText);
  const chosen = (await scriptedWrecks(world)).find((w) => w.id === wreckId && w.guest);
  if (!chosen) throw new GuestError(400, 'no-such-wreck', line('guest-not-allowed'));
  const release = await world.lock(s.scope, 'wreck');
  if (!release) throw new GuestError(409, 'busy', 'I am still working on the last one. One moment.');
  try {
    const fork = s.sprite;
    // The twin serves one visitor at a time.
    const held = twinHeldBy(world, visitor.id);
    const twin = held === null || held.visitorId === visitor.id;
    let head: string | null = null;
    if (twin) {
      await ensureTwin(world, fork);
      if (db.kvGet(`wrecked:${TWIN}`) === '1' || held !== null) {
        await world.driver.restore(TWIN, 'ready');
        await world.pit.waitHealthy(TWIN, { timeoutMs: 30_000 });
        db.kvDel(`wrecked:${TWIN}`);
      }
      // Bring the twin level with the visitor's game, as one more commit.
      const mine = await pitState(world, fork);
      if (mine && validateGame(mine.game).ok) {
        for (const path of ['game.json', ...(mine.hasRules ? ['rules.js'] : []), ...mine.files.map((f) => f.path).filter((p) => p.startsWith('drawings/'))]) {
          const bytes = await world.pit.getFile(fork, path);
          if (bytes) await world.pit.putFile(TWIN, path, bytes);
        }
        await buildAndCommit(world, TWIN, 0, 'level with the visitor');
      }
      head = (await pitState(world, TWIN))?.head ?? null;
      db.kvSet('lock.twin', JSON.stringify({ visitorId: visitor.id, head, at: world.now() } satisfies TwinState));
    }
    const before = { mine: await look(world, fork), twin: twin ? await look(world, TWIN) : null };
    const tWreck = Date.now();
    const steps = await runWreck(world, fork, chosen);
    world.events.emit({ kind: 'wreck', sprite: fork, ms: Date.now() - tWreck, text: `The visitor wrecked the machine (${chosen.id}): ${steps.length} commands ran on it.`, data: { wreck: chosen.id, steps: steps.length } });
    if (twin) await runWreck(world, TWIN, chosen);
    const after = { mine: await look(world, fork), twin: twin ? await look(world, TWIN) : null };
    const verdict = { mine: await playtest(world, fork), twin: twin ? await playtest(world, TWIN) : null };
    db.setVisitor(visitor.id, { wrecks: visitor.wrecks + 1, lastSeenAt: world.now() });
    await evidence(world, { wreck_id: chosen.id, kind: 'scripted', arm: 'slider', broke: !verdict.mine.works, recovered: null, verdict_reason: verdict.mine.reason });
    if (verdict.twin) await evidence(world, { wreck_id: chosen.id, kind: 'scripted', arm: 'git', broke: !verdict.twin.works, recovered: null, verdict_reason: verdict.twin.reason });
    return {
      wreck: chosen.id,
      steps,
      terminal: { mine: { before: before.mine, after: after.mine }, twin: twin ? { before: before.twin ?? '', after: after.twin ?? '' } : null },
      verdict,
      twinBusy: !twin,
      left: left(world, db.visitor(visitor.id) as VisitorRow),
      where: world.where,
    };
  } finally {
    release();
  }
}

export interface TwinRecovery { commands: string; output: string; verdict: PlaytestVerdict; terminal: string; childText: string }

/** `POST /api/twin/recover`: the twin's one way back is git. Then one build, then the play-test. */
export async function twinRecover(world: World, s: Scope): Promise<TwinRecovery> {
  if (!s.visitor) throw new GuestError(403, 'not-yours', line('guest-not-allowed'));
  const held = twinHeldBy(world, s.visitor.id);
  if (!held || held.visitorId !== s.visitor.id) throw new GuestError(409, 'twin-busy', 'The twin is busy with another visitor.');
  const head = twinHead(held.head);
  const commands = `git reset --hard ${(head ?? 'HEAD').slice(0, 12)} && git clean -fd`;
  const [resetCommand, buildCommand] = twinRecoverCommands(head) as [string, string];
  let ran: { stdout: string; stderr: string };
  if (world.driver.supportsExec) {
    ran = await world.driver.exec(TWIN, resetCommand, { timeoutMs: 30_000 });
    await world.driver.exec(TWIN, buildCommand, { timeoutMs: 60_000 });
  } else {
    // The twin's own pit runs the same two commands. A pit that does not answer leaves the twin as it is.
    const asked = await world.pit.scripted(TWIN, 'twin-recover', head ? { head } : {}, 120_000);
    ran = asked.steps[0] ?? { stdout: '', stderr: asked.reached ? 'the twin would not run git' : 'the twin did not answer' };
  }
  const verdict = await playtest(world, TWIN);
  const root = join(world.dataDir, 'sprites', TWIN, 'root');
  const output = `${ran.stdout}${ran.stderr}`.split(`${root}/home`).join('~').split(root).join('').trim().slice(0, 1000);
  await evidence(world, { wreck_id: 'recovery', kind: 'scripted', arm: 'git', broke: true, recovered: verdict.works, verdict_reason: verdict.reason });
  return {
    commands, output, verdict, terminal: await look(world, TWIN),
    childText: verdict.works ? 'Git fixed this one too.' : 'Git could not bring this back.',
  };
}

/** Ends a visit: the fork goes back to `ready`, the visit's dots are blanked, and its memory is removed. */
export async function reset(world: World, visitorId: string): Promise<boolean> {
  const { db } = world;
  const visitor = db.visitor(visitorId);
  if (!visitor || visitor.endedAt !== null) return false;
  const s = resolveScope(world, visitorId);
  if (!s) {
    db.setVisitor(visitorId, { endedAt: world.now(), live: false });
    return true;
  }
  const release = await world.lock(s.scope, 'reset', 120_000);
  try {
    const t0 = Date.now();
    const ready = db.kvJson<Ready>(`ready:${visitor.fork}`);
    const bootBefore = await world.driver.bootId(visitor.fork);
    const hash = db.notebookHash();
    await world.driver.restore(visitor.fork, 'ready');
    await world.pit.waitHealthy(visitor.fork, { timeoutMs: 30_000 });
    db.kvDel(`wrecked:${visitor.fork}`);
    await playtest(world, visitor.fork);
    if (db.kvJson<TwinState>('lock.twin')?.visitorId === visitorId) {
      await world.driver.restore(TWIN, 'ready');
      await world.pit.waitHealthy(TWIN, { timeoutMs: 30_000 });
      db.kvDel(`wrecked:${TWIN}`);
      db.kvDel('lock.twin');
    }
    // A pair left open goes with the visit, and so does its spare machine.
    const pair = db.openPair(s.game.id);
    if (pair) {
      db.setPair(pair.id, { status: 'dropped' });
      const spare = pair.forkSprite ?? `${visitor.fork}-b`;
      if (await world.driver.get(spare).catch(() => null)) await world.driver.destroy(spare).catch(() => undefined);
    }
    const mine = lineDots(world, s).filter((d) => d.gameId === s.game.id);
    for (const dot of mine) {
      db.setDot(dot.id, { sentence: '', heardRaw: null, summary: '', caption: '', steps: [] });
      await world.connectors.memory.remove(s.namespace, `${s.namespace}-${dot.id}`).catch(() => undefined);
      // The visit's saves are let go, so `ready` stays inside the newest 100.
      await world.deleteCheckpoint(visitor.fork, dot.checkpointId).catch(() => false);
      await world.deleteCheckpoint(visitor.fork, `pre${dot.id}`).catch(() => false);
    }
    db.insertMove({
      gameId: s.game.id, at: world.now(), fromDot: currentDot(world, s)?.id ?? null, toDot: ready?.tipDot ?? 0, how: 'guest-reset', ms: Date.now() - t0,
      bootBefore, bootAfter: await world.driver.bootId(visitor.fork), aheadSprite: null, checkpointId: 'ready', notebookBefore: hash, notebookAfter: db.notebookHash(), kept: [], whereRan: world.where,
    });
    db.setVisitor(visitorId, { endedAt: world.now(), live: false });
    if (ready) db.kvSet(`at:${visitor.fork}`, String(ready.tipDot));
    return true;
  } finally {
    release?.();
  }
}

/** Ends every visit that ran out of time or went quiet for 10 minutes. */
export async function resetIdle(world: World, idleMs = 600_000): Promise<number> {
  let ended = 0;
  for (const v of world.db.openVisitors()) {
    const quiet = Date.parse(world.now()) - Date.parse(v.lastSeenAt) > idleMs;
    const over = v.fork !== '' && budgetLeft(v, world.now()).seconds === 0;
    if (quiet || over) {
      if (await reset(world, v.id).catch(() => false)) ended += 1;
    }
  }
  return ended;
}
