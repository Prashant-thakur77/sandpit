// The deeper checks of the play-test: a scripted player for each kind of game, and a list of
// what was checked and what was seen, in plain words. Plain code decides; nothing here guesses.

import { createSim } from './sim.js';
import type { Sim } from './sim.js';
import { DEFAULT_GOAL, GROUND_Y, WORLD_W } from './types.js';
import type { Game, Input, PlaytestCheck, Thing, VerdictReason } from './types.js';

export type MakeSim = (game: Game, seed: number) => Sim;

export interface ChecksResult {
  checks: PlaytestCheck[];
  // The first check that decides and failed.
  fail?: { reason: VerdictReason; detail: string };
}

export interface ChecksOptions {
  // True when the game has its own rules.js: runs are kept short and the win check is a note.
  hasRules?: boolean;
}

const IDLE: Input = { left: false, right: false, jump: false };
const isHazard = (t: Thing): boolean => t.kind === 'enemy' || t.kind === 'spike' || t.kind === 'pit';
const isBad = (t: Thing): boolean => t.kind === 'enemy' || t.kind === 'spike';
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const secs = (n: number): string => {
  const r = Math.round(n);
  return `${r} second${r === 1 ? '' : 's'}`;
};
const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;

function runnerKeys(game: Game, sim: Sim): Input {
  const hero = sim.state.hero;
  const size = game.hero.size;
  const air = game.world.gravity > 0 ? (2 * game.hero.jump) / game.world.gravity : 0;
  // Hazards that sit close together are jumped as one.
  const spans: { x: number; end: number }[] = [];
  const hazards = sim.state.things.filter(isHazard).sort((a, b) => a.x - b.x);
  for (const t of hazards) {
    const last = spans[spans.length - 1];
    if (last && t.x - last.end < size + 24) last.end = Math.max(last.end, t.x + t.w);
    else spans.push({ x: t.x, end: t.x + t.w });
  }
  let jump = false;
  for (const span of spans) {
    const gap = span.x - (hero.x + size);
    const width = span.end - span.x;
    const lead = Math.max(6, (air / 2) * sim.pace - (size + width) / 2);
    if (gap <= lead && gap > -width) jump = true;
  }
  return { left: false, right: false, jump: jump && hero.onGround };
}

function catcherKeys(game: Game, sim: Sim): Input {
  const hero = sim.state.hero;
  const size = game.hero.size;
  const cx = hero.x + size / 2;
  const pace = Math.max(1, sim.pace);
  for (const t of sim.state.things) {
    if (!isBad(t) || (t.kind === 'enemy' && game.rules.touchEnemy !== 'lose-life')) continue;
    const close = t.y + t.h > hero.y - 150 && t.y < hero.y + size;
    const tc = t.x + t.w / 2;
    if (close && Math.abs(tc - cx) < size / 2 + t.w / 2 + 16) {
      // Step out from under it, away from the nearer wall when it is right overhead.
      let right = cx >= tc;
      if (right && hero.x >= WORLD_W - size - 1) right = false;
      if (!right && hero.x <= 1) right = true;
      return { left: !right, right, jump: false };
    }
  }
  let best: Thing | null = null;
  for (const t of sim.state.things) {
    if (t.kind !== 'coin') continue;
    const time = Math.max(0, hero.y - (t.y + t.h)) / pace;
    const reachable = Math.abs(t.x + t.w / 2 - cx) <= game.hero.speed * time + size / 2;
    if (reachable && (!best || t.y > best.y)) best = t;
  }
  if (!best) return IDLE;
  const dx = best.x + best.w / 2 - cx;
  return { left: dx < -6, right: dx > 6, jump: false };
}

function bounceKeys(game: Game, sim: Sim): Input {
  const hero = sim.state.hero;
  const size = game.hero.size;
  const ball = sim.state.things.find((t) => t.kind === 'bouncer');
  if (!ball) return IDLE;
  const bc = ball.x + ball.w / 2;
  let coin: Thing | null = null;
  for (const t of sim.state.things) {
    if (t.kind === 'coin' && (!coin || Math.abs(t.x - ball.x) < Math.abs(coin.x - ball.x))) coin = t;
  }
  // Stand a little to one side of the ball, so it heads for a coin.
  const want = coin ? clamp((coin.x + coin.w / 2 - bc) / 260, -0.8, 0.8) : 0;
  const target = bc - want * (size / 2 + ball.w / 2) * 0.9;
  const dx = target - (hero.x + size / 2);
  return { left: dx < -4, right: dx > 4, jump: false };
}

function walkerKeys(game: Game, sim: Sim, memory: { x: number; still: number }): Input {
  const hero = sim.state.hero;
  const size = game.hero.size;
  const cx = hero.x + size / 2;
  const win = game.rules.win;
  let target: Thing | null = null;
  for (const t of sim.state.things) {
    const wanted = win === 'reach-flag' ? t.kind === 'flag' : win === 'survive' ? false : t.kind === 'coin';
    if (!wanted) continue;
    const d = Math.abs(t.x + t.w / 2 - cx) + Math.abs(t.y - hero.y);
    if (!target || d < Math.abs(target.x + target.w / 2 - cx) + Math.abs(target.y - hero.y)) target = t;
  }
  const dx = target ? target.x + target.w / 2 - cx : 0;
  const right = dx > 4;
  const left = dx < -4;
  let jump = false;
  if (target && target.y + target.h < hero.y - 4 && Math.abs(dx) < 150) jump = true;
  for (const t of sim.state.things) {
    if (!isHazard(t)) continue;
    const level = t.kind === 'pit' || (t.y + t.h > hero.y && t.y < hero.y + size);
    const ahead = right ? t.x - (hero.x + size) : left ? hero.x - (t.x + t.w) : Math.abs(t.x + t.w / 2 - cx) - size / 2 - t.w / 2;
    if (level && ahead < 46 && ahead > -t.w) jump = true;
  }
  // Walking into something: try a jump.
  if ((left || right) && Math.abs(hero.x - memory.x) < 0.01) memory.still += 1;
  else memory.still = 0;
  memory.x = hero.x;
  if (memory.still > 3) jump = true;
  return { left, right, jump: jump && hero.onGround };
}

// The scripted player: a function that reads the game and picks the keys to hold.
export function createBot(game: Game): (sim: Sim) => Input {
  const memory = { x: Number.NaN, still: 0 };
  if (game.mode === 'runner') return (sim) => runnerKeys(game, sim);
  if (game.mode === 'catcher') return (sim) => catcherKeys(game, sim);
  if (game.mode === 'bounce') return (sim) => bounceKeys(game, sim);
  return (sim) => walkerKeys(game, sim, memory);
}

interface Run {
  won: boolean;
  lost: boolean;
  time: number;
  score: number;
  lives: number;
  sim: Sim;
}

function play(sim: Sim, keys: (sim: Sim) => Input, seconds: number): Run {
  const steps = Math.ceil(seconds * 60);
  for (let i = 0; i < steps && !sim.state.won && !sim.state.lost; i += 1) sim.step(keys(sim));
  return { won: sim.state.won, lost: sim.state.lost, time: sim.state.time, score: sim.state.score, lives: sim.state.lives, sim };
}

function pointsOf(things: Thing[]): number {
  let sum = 0;
  for (const t of things) if (t.kind === 'coin') sum += t.points ?? 1;
  return sum;
}

// Can a hero stand on this moving platform for one trip there and back?
function standCheck(game: Game, platform: Thing): { ok: boolean; seen: string } {
  const size = game.hero.size;
  const probe: Game = structuredClone(game);
  delete probe.mode;
  probe.things = game.things.filter((t) => t.kind === 'platform').map((t) => structuredClone(t));
  probe.rules = { win: 'survive', seconds: 600, touchEnemy: 'nothing' };
  probe.hero.x = clamp(platform.x + platform.w / 2 - size / 2, 0, WORLD_W - size);
  probe.hero.y = platform.y - size;
  if (probe.hero.y < 0) return { ok: false, seen: 'There is no room to stand on it.' };
  const box = { x: probe.hero.x, y: probe.hero.y, w: size, h: size };
  for (const t of probe.things) {
    if (t.id !== platform.id && box.x < t.x + t.w && box.x + box.w > t.x && box.y < t.y + t.h && box.y + box.h > t.y) {
      return { ok: false, seen: `${t.id} is in the way of standing on it.` };
    }
  }
  const move = platform.move;
  const trip = move && move.speed > 0 ? (2 * move.range) / move.speed : 1;
  const steps = Math.min(600, Math.ceil(trip * 60) + 30);
  const sim = createSim(probe, null, 1);
  let on = 0;
  for (let i = 0; i < steps; i += 1) {
    sim.step(IDLE);
    if (sim.standingOn === platform.id) on += 1;
  }
  if (on >= steps * 0.9) return { ok: true, seen: `The test player stood on it for ${secs(steps / 60)} while it moved.` };
  return { ok: false, seen: 'The test player fell off it.' };
}

// Runs the checks for one game. makeSim gives a fresh run of the real game with its rules.
export function runChecks(game: Game, makeSim: MakeSim, seed: number, opts: ChecksOptions = {}): ChecksResult {
  const checks: PlaytestCheck[] = [];
  let fail: ChecksResult['fail'];
  const add = (id: string, name: string, seen: string, ok: boolean, decides: boolean, reason?: VerdictReason): void => {
    checks.push({ id, name, seen, ok, decides });
    if (!ok && decides && !fail && reason) fail = { reason, detail: seen };
  };
  const mode = game.mode;
  const hasRules = opts.hasRules === true;
  const hero = game.hero.name;
  const things = game.things;
  const coins = things.filter((t) => t.kind === 'coin');
  const scoring = coins.filter((t) => (t.points ?? 1) > 0);
  const hazards = things.filter(isHazard);
  const goal = game.rules.goal ?? DEFAULT_GOAL;

  // 1. Is there anything to play with?
  // A game with rules.js may make its things as it runs, so these two checks are notes for it.
  const strict = mode !== undefined && !hasRules;
  if (mode === 'runner') {
    const n = hazards.length + coins.length;
    add('see', 'Things come along', n > 0 ? `${many(n, 'thing')} slide in from the right.` : 'Nothing comes along to jump over or to get.', n > 0, strict, 'nothing-to-see');
  } else if (mode === 'catcher') {
    const n = things.filter((t) => t.kind === 'coin' || isBad(t)).length;
    add('see', 'Things fall from the sky', n > 0 ? `${many(n, 'thing')} fall from the sky.` : 'Nothing falls from the sky.', n > 0, strict, 'nothing-to-see');
  } else if (mode === 'bounce') {
    const n = things.filter((t) => t.kind === 'bouncer').length;
    add('see', 'There is a ball to bounce', n > 0 ? `${many(n, 'ball')} to bounce.` : 'There is no ball to bounce.', n > 0, strict, 'nothing-to-see');
  } else {
    add('see', 'There is something to see', `${hero} and ${many(things.length, 'thing')} are in the game.`, true, false);
  }

  // 2. Is there a way to score, when the game is won by points?
  if (game.rules.win === 'score') {
    if (mode === 'runner') {
      const ok = hazards.length > 0 || scoring.length > 0;
      add('score', 'There is a way to score', ok ? 'You get a point for each thing you pass and each coin you get.' : 'There is nothing to pass and no coin, so there is no way to score.', ok, strict, 'no-score');
    } else if (mode === 'catcher' || mode === 'bounce') {
      const ok = scoring.length > 0;
      const word = mode === 'catcher' ? 'catch' : 'hit';
      add('score', 'There is a way to score', ok ? `You get points for each good thing you ${word}.` : `There is nothing good to ${word}, so there is no way to score.`, ok, strict, 'no-score');
    } else {
      const sum = pointsOf(things);
      if (sum === 0) add('score', 'There is a way to score', 'Nothing in the game gives points.', false, !hasRules, 'no-score');
      else add('score', 'There are enough points to win', `There are ${many(sum, 'point')} to get. You need ${goal}.`, sum >= goal, !hasRules, 'cannot-win');
    }
  }

  // 3. Standing still: the hero must not drop out of the world, and a timer must run out.
  const timer = game.rules.timer;
  {
    const wait = hasRules ? 10 : Math.max(10, timer !== undefined ? timer + 0.5 : 0);
    const idle = play(makeSim(game, seed), () => IDLE, wait);
    const falls = idle.sim.stats.falls;
    const fellOut = idle.lost && falls > 0 && falls >= game.hero.lives && idle.time <= 10;
    add(
      'fall', `${hero} stays in the world`,
      fellOut ? `${hero} fell out of the world ${many(falls, 'time')} in ${secs(idle.time)} with no key pressed.` : `${hero} stood still for ${secs(Math.min(10, idle.time))} and did not fall out.`,
      !fellOut, true, 'falls-forever',
    );
    if (timer !== undefined) {
      if (wait < timer) add('timer', 'The timer runs out', `The timer is ${secs(timer)} long. It was not run to the end.`, true, false);
      else if (idle.won) add('timer', 'The timer runs out', `The game was won after ${secs(idle.time)}, before the timer ran out.`, true, false);
      else add('timer', 'The timer runs out', idle.lost ? `The game stopped after ${secs(idle.time)} with no key pressed.` : `The game was still going after ${secs(idle.time)}.`, idle.lost, false);
    }
  }

  // 4. Moving platforms can be stood on.
  if (mode !== 'runner') {
    const movers = things.filter((t) => t.kind === 'platform' && t.move && t.move.range > 0 && t.move.speed > 0).slice(0, 4);
    for (const platform of movers) {
      const result = standCheck(game, platform);
      add(`stand-${platform.id}`, `The moving platform ${platform.id} can be stood on`, result.seen, result.ok, false);
    }
  }

  // 5. The scripted player plays the game.
  if (!fail) {
    let budget = mode ? 120 : 60;
    if (game.rules.win === 'survive') budget = (game.rules.seconds ?? 30) + 2;
    if (timer !== undefined) budget = Math.min(budget, timer + 1);
    if (hasRules) budget = Math.min(budget, 30);
    const tries = mode && !hasRules ? 3 : 1;
    let best: Run | null = null;
    for (let i = 0; i < tries; i += 1) {
      const run = play(makeSim(game, seed + i), createBot(game), budget);
      if (!best || (run.won && !best.won) || (run.won === best.won && run.score > best.score)) best = run;
      if (run.won) break;
    }
    if (best) {
      const stats = best.sim.stats;
      if (mode === 'runner') add('pass', 'Things can be jumped over', `The test player got past ${many(stats.passed, 'thing')}.`, stats.passed > 0 || best.won, false);
      if (mode === 'catcher') add('catch', 'Falling things can be caught', `The test player caught ${many(stats.caught, 'thing')}.`, stats.caught > 0 || best.won, false);
      if (mode === 'bounce') add('bounce', 'The ball can be kept up', `The test player hit the ball ${many(stats.bounces, 'time')}.`, stats.bounces > 0 || best.won, false);
      const decides = mode !== undefined && !hasRules;
      let ok = best.won;
      let seen: string;
      const points = game.rules.win === 'score' ? ` with ${best.score} of ${goal} points` : '';
      if (best.won) seen = `The test player won in ${secs(best.time)}.`;
      else if (best.lost && best.lives <= 0) seen = `The test player lost every life after ${secs(best.time)}${points}.`;
      else if (best.lost) seen = `The timer ran out after ${secs(best.time)}${points}.`;
      else if (game.rules.win === 'score' && best.score > 0 && timer === undefined) {
        ok = true;
        seen = `The test player got ${best.score} of ${goal} points in ${secs(best.time)} and was still going.`;
      } else seen = `The test player did not win in ${secs(best.time)}${points}.`;
      add('win', 'The game can be won', seen, ok, decides, 'cannot-win');
    }
  }

  return fail ? { checks, fail } : { checks };
}
