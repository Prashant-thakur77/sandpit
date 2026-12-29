// The deterministic simulation: fixed step, seeded random, plain boxes.

import { validateThing } from './gameschema.js';
import { DEFAULT_GOAL, DEFAULT_GROW, DEFAULT_PACE, GROUND_Y, MAX_THINGS, PACE_MAX, PACE_MIN, STEP, WORLD_H, WORLD_W } from './types.js';
import type { Game, Input, RulesApi, RulesModule, SimEvent, SimState, SimStats, Thing } from './types.js';

export const MAX_DT = 1 / 30;
export const MAX_FALL = 1600;
const EPS = 1e-6;

// Host side of the rules.js api. These never throw: a refusal comes back as text.
export interface ApiBridge {
  spawn(thingJson: string): string | null;
  remove(id: string): void;
  say(text: string): void;
  random(): number;
}

// Where rules.js runs. The play-test uses a confined one; the browser and tests use a plain one.
export interface RulesHost {
  // A deep copy of plain data, made inside the place rules.js runs.
  fresh<T>(value: T): T;
  attach(state: SimState, input: Input, bridge: ApiBridge): void;
  setup(): void;
  tick(dt: number): void;
}

export interface Sim {
  readonly state: SimState;
  // Things that happened during the last step (for sounds).
  readonly events: SimEvent[];
  readonly steps: number;
  // The value of state.time when rules.js last called say, or -1.
  readonly saidAt: number;
  // Counts of what happened so far, for the play-test.
  readonly stats: SimStats;
  // The id of the platform the hero stands on, or null.
  readonly standingOn: string | null;
  // How fast the run, the fall or the ball is right now. 0 in a game with no mode.
  readonly pace: number;
  step(input: Partial<Input>, dt?: number): void;
  hash(): string;
  random(): number;
}

// mulberry32: a small seeded generator.
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// FNV-1a, 32 bit, as 8 hex chars.
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function isHost(value: RulesModule | RulesHost): value is RulesHost {
  return typeof (value as RulesHost).attach === 'function';
}

// Runs a rules module in the same place as the caller, with no confinement.
export function plainHost(rules: RulesModule, packages: Record<string, unknown> = {}): RulesHost {
  let state: SimState | null = null;
  let input: Input | null = null;
  let api: RulesApi | null = null;
  return {
    fresh<T>(value: T): T {
      return JSON.parse(JSON.stringify(value)) as T;
    },
    attach(s, i, bridge) {
      state = s;
      input = i;
      api = {
        spawn(thing) {
          const refused = bridge.spawn(JSON.stringify(thing));
          if (refused) throw new Error(refused);
        },
        remove(id) {
          bridge.remove(String(id));
        },
        say(text) {
          bridge.say(String(text));
        },
        random() {
          return bridge.random();
        },
        use(name) {
          const key = String(name);
          if (!Object.prototype.hasOwnProperty.call(packages, key)) {
            throw new Error(`package ${key} is not listed in game.json`);
          }
          return packages[key];
        },
      };
    },
    setup() {
      if (rules.setup && state && api) rules.setup(state, api);
    },
    tick(dt) {
      if (rules.tick && state && input && api) rules.tick(state, input, dt, api);
    },
  };
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function touches(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// Like touches, but a shared edge or a rounding sliver does not count.
function inside(a: Box, b: Box): boolean {
  return a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS && a.y < b.y + b.h - EPS && a.y + a.h > b.y + EPS;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const GROUND: Box = { x: 0, y: GROUND_Y, w: WORLD_W, h: WORLD_H - GROUND_Y };

// game must already be validated. rules is what rules.js exports (or a RulesHost).
export function createSim(
  game: Game,
  rules?: RulesModule | RulesHost | null,
  seed = 1,
  packages: Record<string, unknown> = {},
): Sim {
  const host: RulesHost = rules ? (isHost(rules) ? rules : plainHost(rules, packages)) : plainHost({});
  const hasRules = Boolean(rules);
  const random = mulberry32(seed);
  const size = game.hero.size;
  const events: SimEvent[] = [];
  const mode = game.mode;
  const stats: SimStats = { falls: 0, hits: 0, caught: 0, missed: 0, passed: 0, bounces: 0, drops: 0 };
  const paceNow = (): number => {
    if (!mode) return 0;
    const start = game.world.pace ?? DEFAULT_PACE[mode];
    const grow = game.world.grow ?? DEFAULT_GROW[mode];
    return clamp(start + grow * state.time, PACE_MIN, PACE_MAX);
  };

  const state = host.fresh<SimState>({
    hero: { x: game.hero.x, y: game.hero.y, vx: 0, vy: 0, onGround: false, facing: 1, hurtTimer: 0 },
    things: game.things,
    score: 0,
    lives: game.hero.lives,
    time: 0,
    won: false,
    lost: false,
    said: null,
    vars: {},
  });
  const input = host.fresh<Input>({ left: false, right: false, jump: false });

  // Where each moving thing started, and the platform the hero stands on.
  const bases = new WeakMap<object, { x: number; y: number }>();
  for (const thing of state.things) bases.set(thing, { x: thing.x, y: thing.y });
  let stand: Thing | null = null;
  let steps = 0;
  let saidAt = -1;
  // True from the moment the hero drops below the ground into a pit.
  let inPit = false;
  // The way each bouncer is going.
  const going = new WeakMap<object, { vx: number; vy: number }>();

  const heroBox = (): Box => ({ x: state.hero.x, y: state.hero.y, w: size, h: size });

  const baseOf = (thing: Thing): { x: number; y: number } => {
    let base = bases.get(thing);
    if (!base) {
      base = { x: thing.x, y: thing.y };
      bases.set(thing, base);
    }
    return base;
  };

  // The ground is missing under the middle of the hero. A hero that was just hurt is safe for a moment.
  const overPit = (): boolean => {
    if (state.hero.hurtTimer > 0) return false;
    const mid = state.hero.x + size / 2;
    for (const thing of state.things) {
      if (thing.kind === 'pit' && mid >= thing.x && mid <= thing.x + thing.w) return true;
    }
    return false;
  };

  const isHazard = (thing: Thing): boolean => thing.kind === 'enemy' || thing.kind === 'spike' || thing.kind === 'pit';
  const isFaller = (thing: Thing): boolean => thing.kind === 'coin' || thing.kind === 'enemy' || thing.kind === 'spike';
  const reach = (thing: Thing): number => (thing.move && thing.move.dx !== 0 ? thing.move.range : 0);

  // Runner: a thing that left on the left comes back in on the right, with room to land between hazards.
  const comeBack = (thing: Thing): void => {
    const base = baseOf(thing);
    let from = WORLD_W;
    if (isHazard(thing)) {
      const gap = clamp(paceNow() * 0.9, 180, 560);
      for (const other of state.things) {
        if (other === thing || !isHazard(other)) continue;
        from = Math.max(from, baseOf(other).x + other.w + reach(other) + gap);
      }
    }
    base.x = from + reach(thing) + random() * 160;
    thing.x = base.x;
  };

  // Catcher: a thing starts again above the top, at a new place.
  const dropAgain = (thing: Thing): void => {
    const base = baseOf(thing);
    const room = Math.max(0, WORLD_W - thing.w - reach(thing));
    base.x = (thing.move && thing.move.dx === -1 ? reach(thing) : 0) + random() * room;
    base.y = -thing.h - random() * 200;
    thing.x = base.x;
    thing.y = base.y;
  };

  // Bounce: the ball starts again from where the game put it, going up.
  const launch = (thing: Thing, index: number): void => {
    const base = baseOf(thing);
    thing.x = base.x;
    thing.y = base.y;
    const pace = paceNow();
    going.set(thing, { vx: (index % 2 === 0 ? 1 : -1) * pace * 0.6, vy: -pace * 0.8 });
  };

  // A coin was caught. Coins come back unless the game is won by getting them all.
  const collect = (thing: Thing): void => {
    state.score += thing.points ?? 1;
    stats.caught += 1;
    events.push('coin');
    const stays = mode !== undefined && game.rules.win !== 'collect-all';
    if (!stays) {
      const at = state.things.indexOf(thing);
      if (at >= 0) state.things.splice(at, 1);
    } else if (mode === 'runner') {
      comeBack(thing);
    } else if (mode === 'catcher') {
      dropAgain(thing);
    } else {
      const base = baseOf(thing);
      base.x = random() * (WORLD_W - thing.w);
      base.y = 40 + random() * 180;
      thing.x = base.x;
      thing.y = base.y;
    }
  };

  // Is the hero resting on something at the start?
  {
    const box = heroBox();
    const rests = (solid: Box): boolean =>
      Math.abs(box.y + box.h - solid.y) < 0.01 && box.x < solid.x + solid.w && box.x + box.w > solid.x;
    if (rests(GROUND) && !overPit()) state.hero.onGround = true;
    for (const thing of state.things) {
      if (thing.kind === 'platform' && rests(thing)) {
        state.hero.onGround = true;
        stand = thing;
      }
    }
  }

  const bridge: ApiBridge = {
    spawn(thingJson) {
      try {
        if (state.things.length >= MAX_THINGS) return 'too many things';
        let parsed: unknown;
        try {
          parsed = JSON.parse(thingJson);
        } catch {
          return 'spawn needs a thing';
        }
        const checked = validateThing(parsed);
        if (!checked.ok) return `spawn: ${checked.errors[0] ?? 'the thing is not valid'}`;
        if (state.things.some((t) => t.id === checked.thing.id)) {
          return `thing id ${checked.thing.id} is used twice`;
        }
        const thing = host.fresh(checked.thing);
        bases.set(thing, { x: thing.x, y: thing.y });
        state.things.push(thing);
        return null;
      } catch (err) {
        return `spawn failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
    remove(id) {
      for (let i = state.things.length - 1; i >= 0; i -= 1) {
        if (state.things[i]?.id === id) state.things.splice(i, 1);
      }
    },
    say(text) {
      state.said = text.slice(0, 60);
      saidAt = state.time;
    },
    random,
  };

  host.attach(state, input, bridge);

  // In a catcher or a bounce game the hero stays where it is when it is hurt.
  const loseLife = (back = true): void => {
    state.lives -= 1;
    events.push('hurt');
    if (state.lives > 0) {
      if (back) {
        state.hero.x = game.hero.x;
        state.hero.y = game.hero.y;
        state.hero.vy = 0;
        stand = null;
      }
      state.hero.hurtTimer = 1.0;
    }
  };

  // The ball of a bounce game: walls, platforms, the hero, coins and the ground.
  const moveBouncer = (thing: Thing, index: number, dt: number): void => {
    let v = going.get(thing);
    if (!v) {
      launch(thing, index);
      v = going.get(thing) ?? { vx: 0, vy: -1 };
    }
    const pace = paceNow();
    // Keep the pace, and never let the ball go flat.
    const len = Math.hypot(v.vx, v.vy) || 1;
    v.vx = (v.vx / len) * pace;
    v.vy = (v.vy / len) * pace;
    if (Math.abs(v.vy) < 0.35 * pace) {
      v.vy = (v.vy > 0 ? 1 : -1) * 0.35 * pace;
      v.vx = (v.vx < 0 ? -1 : 1) * Math.sqrt(pace * pace - v.vy * v.vy);
    }
    const beforeX = thing.x;
    const beforeY = thing.y;
    thing.x += v.vx * dt;
    thing.y += v.vy * dt;
    if (thing.x < 0) { thing.x = 0; v.vx = Math.abs(v.vx); }
    if (thing.x + thing.w > WORLD_W) { thing.x = WORLD_W - thing.w; v.vx = -Math.abs(v.vx); }
    if (thing.y < 0) { thing.y = 0; v.vy = Math.abs(v.vy); }
    for (const other of [...state.things]) {
      if (other === thing || !touches(thing, other)) continue;
      if (other.kind === 'coin') {
        collect(other);
      } else if (other.kind === 'platform' || other.kind === 'enemy') {
        if (beforeY + thing.h <= other.y + EPS) { thing.y = other.y - thing.h; v.vy = -Math.abs(v.vy); }
        else if (beforeY >= other.y + other.h - EPS) { thing.y = other.y + other.h; v.vy = Math.abs(v.vy); }
        else if (beforeX + thing.w <= other.x + EPS) { thing.x = other.x - thing.w; v.vx = -Math.abs(v.vx); }
        else { thing.x = other.x + other.w; v.vx = Math.abs(v.vx); }
        thing.x = clamp(thing.x, 0, WORLD_W - thing.w);
      }
    }
    const hero = heroBox();
    if (v.vy > 0 && touches(thing, hero) && beforeY + thing.h <= hero.y + hero.h / 2) {
      // Where the ball lands on the hero steers it.
      const rel = clamp((thing.x + thing.w / 2 - (hero.x + hero.w / 2)) / (hero.w / 2 + thing.w / 2), -1, 1);
      v.vx = pace * 0.75 * rel;
      v.vy = -Math.sqrt(Math.max(0, pace * pace - v.vx * v.vx));
      thing.y = hero.y - thing.h;
      stats.bounces += 1;
      events.push('jump');
    }
    if (thing.y + thing.h >= GROUND_Y) {
      stats.drops += 1;
      loseLife(false);
      launch(thing, index);
    }
  };

  const step = (held: Partial<Input>, dtIn: number = STEP): void => {
    // 1. A finished game does not change.
    events.length = 0;
    if (state.won || state.lost) return;
    const dt = Math.min(dtIn, MAX_DT);
    if (!(dt > 0)) return;
    const hero = state.hero;
    const left = Boolean(held.left);
    const right = Boolean(held.right);
    const jump = Boolean(held.jump);
    input.left = left;
    input.right = right;
    input.jump = jump;

    // 2. Time.
    state.time += dt;

    // 3. Moving things. In a runner the world slides left, in a catcher things fall.
    let carryX = 0;
    let carryY = 0;
    const pace = paceNow();
    let bouncerIndex = 0;
    for (const thing of [...state.things]) {
      if (mode === 'bounce' && thing.kind === 'bouncer') {
        moveBouncer(thing, bouncerIndex, dt);
        bouncerIndex += 1;
        if (state.lives <= 0) break;
        continue;
      }
      const slides = mode === 'runner' && thing.kind !== 'decor';
      const falls = mode === 'catcher' && isFaller(thing);
      const move = thing.move;
      const moves = Boolean(move && move.range > 0 && move.speed > 0);
      if (!slides && !falls && !moves) continue;
      const base = baseOf(thing);
      if (slides) base.x -= pace * dt;
      if (falls) base.y += pace * dt;
      let nx = base.x;
      let ny = base.y;
      if (move && moves) {
        const p = (state.time * move.speed) % (2 * move.range);
        const off = p <= move.range ? p : 2 * move.range - p;
        nx += move.dx * off;
        ny += move.dy * off;
      }
      if (thing === stand) {
        carryX = nx - thing.x;
        carryY = ny - thing.y;
      }
      thing.x = nx;
      thing.y = ny;
      if (slides && thing.kind !== 'flag' && base.x + thing.w + reach(thing) < 0) {
        if (isHazard(thing)) {
          state.score += 1;
          stats.passed += 1;
        }
        if (thing === stand) stand = null;
        comeBack(thing);
      }
      if (falls && thing.y + thing.h >= GROUND_Y) {
        if (thing.kind === 'coin') stats.missed += 1;
        dropAgain(thing);
      }
    }

    // 4. A platform carries the hero that stands on it.
    if (stand && state.things.includes(stand)) {
      hero.x += carryX;
      hero.y += carryY;
    } else {
      stand = null;
    }

    // 5. Sideways.
    hero.vx = (right ? game.hero.speed : 0) - (left ? game.hero.speed : 0);
    hero.x = clamp(hero.x + hero.vx * dt, 0, WORLD_W - size);
    for (const thing of state.things) {
      if (thing.kind !== 'platform' || !inside(heroBox(), thing)) continue;
      const toLeft = thing.x - size;
      const toRight = thing.x + thing.w;
      hero.x = Math.abs(hero.x - toLeft) <= Math.abs(hero.x - toRight) ? toLeft : toRight;
      hero.x = clamp(hero.x, 0, WORLD_W - size);
    }
    if (hero.vx > 0) hero.facing = 1;
    else if (hero.vx < 0) hero.facing = -1;

    // 6. Up and down.
    if (jump && hero.onGround) {
      hero.vy = -game.hero.jump;
      if (game.hero.jump > 0) events.push('jump');
    }
    hero.vy = Math.min(hero.vy + game.world.gravity * dt, MAX_FALL);
    hero.y += hero.vy * dt;
    if (hero.y < 0) {
      hero.y = 0;
      hero.vy = 0;
    }
    const goingDown = hero.vy >= 0;
    let landed = false;
    let landedOn: Thing | null = null;
    const settle = (solid: Box, thing: Thing | null): void => {
      if (!inside(heroBox(), solid)) return;
      if (goingDown) {
        hero.y = solid.y - size;
        hero.vy = 0;
        landed = true;
        landedOn = thing;
      } else {
        hero.y = solid.y + solid.h;
        hero.vy = 0;
      }
    };
    if (!inPit && hero.y + size > GROUND_Y + 8 && overPit()) inPit = true;
    if (!inPit && !overPit()) settle(GROUND, null);
    for (const thing of state.things) {
      if (thing.kind === 'platform') settle(thing, thing);
    }
    hero.onGround = landed;
    stand = landed ? landedOn : null;
    // A hero that fell out of the bottom of the world loses a life.
    if (hero.y > WORLD_H) {
      inPit = false;
      stats.falls += 1;
      loseLife();
    }

    // 7. The blink after losing a life runs down.
    hero.hurtTimer = Math.max(0, hero.hurtTimer - dt);

    // 8. What the hero touches, in the order of the list.
    for (const thing of [...state.things]) {
      if (state.lives <= 0) break;
      if (!touches(heroBox(), thing)) continue;
      const stay = mode === 'catcher' || mode === 'bounce';
      if (thing.kind === 'coin') {
        collect(thing);
      } else if (thing.kind === 'spike') {
        if (hero.hurtTimer <= 0) {
          stats.hits += 1;
          loseLife(!stay);
        }
        if (mode === 'catcher') dropAgain(thing);
      } else if (thing.kind === 'enemy') {
        if (game.rules.touchEnemy === 'lose-life') {
          if (hero.hurtTimer <= 0) {
            stats.hits += 1;
            loseLife(!stay);
          }
          if (mode === 'catcher') dropAgain(thing);
        } else if (game.rules.touchEnemy === 'bounce') {
          hero.vy = -0.6 * game.hero.jump;
          hero.onGround = false;
          stand = null;
        }
      } else if (thing.kind === 'flag') {
        if (game.rules.win === 'reach-flag') state.won = true;
      }
    }

    // 9. Custom behaviour.
    if (hasRules) host.tick(dt);

    // 10. End checks.
    if (state.lives <= 0) {
      state.lost = true;
      state.won = false;
    } else if (game.rules.win === 'collect-all') {
      if (!state.things.some((t) => t.kind === 'coin')) state.won = true;
    } else if (game.rules.win === 'survive') {
      if (state.time >= (game.rules.seconds ?? 30) - EPS) state.won = true;
    } else if (game.rules.win === 'score') {
      if (state.score >= (game.rules.goal ?? DEFAULT_GOAL)) state.won = true;
    }
    // The timer ran out before the game was won.
    if (!state.won && !state.lost && game.rules.timer !== undefined && state.time >= game.rules.timer - EPS) {
      state.lost = true;
    }
    if (state.lost) events.push('lose');
    else if (state.won) events.push('win');
    steps += 1;
  };

  const fixed = (n: number): string => (Number.isFinite(n) ? n.toFixed(2) : String(n));

  const hash = (): string => {
    let text = `${fixed(state.hero.x)},${fixed(state.hero.y)}|${state.lives}|${state.score}|${state.won}|${state.lost}`;
    for (const thing of state.things) text += `|${thing.id}:${fixed(thing.x)},${fixed(thing.y)}`;
    let vars: string;
    try {
      vars = JSON.stringify(state.vars) ?? 'null';
    } catch {
      vars = 'unreadable';
    }
    return fnv1a(`${text}|${vars}`);
  };

  const sim: Sim = {
    state,
    events,
    get steps() {
      return steps;
    },
    get saidAt() {
      return saidAt;
    },
    stats,
    get standingOn() {
      return stand && state.things.includes(stand) ? stand.id : null;
    },
    get pace() {
      return paceNow();
    },
    step,
    hash,
    random,
  };

  if (hasRules) host.setup();
  return sim;
}
