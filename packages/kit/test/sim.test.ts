import { describe, expect, it } from 'vitest';
import { createSim, mulberry32, standardInput } from '../src/index.js';
import type { Game, Input, RulesModule } from '../src/index.js';
import { template, valid } from './helpers.js';

const idle: Input = { left: false, right: false, jump: false };
const right: Input = { left: false, right: true, jump: false };
const left: Input = { left: true, right: false, jump: false };
const jump: Input = { left: false, right: false, jump: true };

function cat(change?: (g: any) => void): Game {
  const game = template('cat');
  change?.(game);
  return valid(game);
}

function run(sim: ReturnType<typeof createSim>, input: Input, steps: number): void {
  for (let i = 0; i < steps; i += 1) sim.step(input);
}

describe('movement', () => {
  it('walks right at the hero speed (K5)', () => {
    const sim = createSim(cat());
    const before = sim.hash();
    run(sim, right, 120);
    expect(Math.abs(sim.state.hero.x - 480)).toBeLessThan(1);
    expect(sim.hash()).not.toBe(before);
    expect(sim.state.hero.facing).toBe(1);
  });

  it('faces left when walking left and stops at the edge of the world', () => {
    const sim = createSim(cat());
    run(sim, left, 60);
    expect(sim.state.hero.x).toBe(0);
    expect(sim.state.hero.facing).toBe(-1);
  });

  it('stands still when left and right are both held', () => {
    const sim = createSim(cat());
    run(sim, { left: true, right: true, jump: false }, 30);
    expect(sim.state.hero.x).toBe(40);
    expect(sim.state.hero.vx).toBe(0);
  });

  it('jumps about 92 px with the default settings (K6)', () => {
    const sim = createSim(cat());
    expect(sim.state.hero.onGround).toBe(true);
    sim.step(jump);
    let top = sim.state.hero.y;
    for (let i = 0; i < 40; i += 1) {
      sim.step(idle);
      top = Math.min(top, sim.state.hero.y);
    }
    expect(top).toBeGreaterThanOrEqual(362 - 97);
    expect(top).toBeLessThanOrEqual(362 - 90);
  });

  it('cannot jump in the air and does not jump with jump 0', () => {
    const sim = createSim(cat());
    sim.step(jump);
    const vy = sim.state.hero.vy;
    sim.step(jump);
    expect(sim.state.hero.vy).toBeGreaterThan(vy);

    const flat = createSim(cat((g) => { g.hero.jump = 0; }));
    run(flat, jump, 30);
    expect(flat.state.hero.y).toBe(362);
  });

  it('falls under gravity and lands on the ground', () => {
    const sim = createSim(cat((g) => { g.hero.y = 100; }));
    expect(sim.state.hero.onGround).toBe(false);
    sim.step(idle);
    expect(sim.state.hero.vy).toBeCloseTo(1400 / 60, 6);
    expect(sim.state.hero.y).toBeCloseTo(100 + 1400 / 3600, 6);
    run(sim, idle, 120);
    expect(sim.state.hero.y).toBe(362);
    expect(sim.state.hero.vy).toBe(0);
    expect(sim.state.hero.onGround).toBe(true);
  });

  it('never falls faster than 1600 px a second', () => {
    const sim = createSim(cat((g) => { g.world.gravity = 3000; g.hero.y = 0; g.hero.size = 16; }));
    let fastest = 0;
    for (let i = 0; i < 40; i += 1) {
      sim.step(idle);
      fastest = Math.max(fastest, sim.state.hero.vy);
    }
    expect(fastest).toBeLessThanOrEqual(1600);
  });

  it('lands on a platform', () => {
    const sim = createSim(cat((g) => { g.hero.x = 230; g.hero.y = 150; }));
    run(sim, idle, 90);
    expect(sim.state.hero.y).toBe(330 - 48);
    expect(sim.state.hero.onGround).toBe(true);
    // And can jump from it.
    sim.step(jump);
    expect(sim.state.hero.vy).toBeLessThan(0);
  });

  it('bumps its head on a platform from below', () => {
    const sim = createSim(cat((g) => { g.hero.x = 230; }));
    sim.step(jump);
    let top = 362;
    for (let i = 0; i < 40; i += 1) {
      sim.step(idle);
      top = Math.min(top, sim.state.hero.y);
    }
    // p1 sits at y 330 to 350, so the hero's top stops at 350.
    expect(top).toBe(350);
    expect(sim.state.hero.y).toBe(362);
  });

  it('is pushed out of a wall sideways', () => {
    const game = cat((g) => {
      g.things.push({ id: 'wall', kind: 'platform', shape: 'box', color: 'grey', x: 150, y: 250, w: 20, h: 160 });
    });
    const sim = createSim(game);
    run(sim, right, 60);
    expect(sim.state.hero.x).toBe(150 - 48);
    expect(sim.state.hero.y).toBe(362);
  });

  it('rides a moving platform', () => {
    const game = cat((g) => {
      g.things.push({
        id: 'lift', kind: 'platform', shape: 'box', color: 'grey', x: 100, y: 200, w: 100, h: 16,
        move: { dx: 1, dy: 0, range: 200, speed: 100 },
      });
      g.hero.x = 120;
      g.hero.y = 200 - 48;
    });
    const sim = createSim(game);
    expect(sim.state.hero.onGround).toBe(true);
    run(sim, idle, 60);
    const lift = sim.state.things.find((t) => t.id === 'lift');
    expect(lift?.x).toBeCloseTo(200, 3);
    expect(sim.state.hero.x).toBeCloseTo(220, 1);
    expect(sim.state.hero.y).toBeCloseTo(152, 6);
  });

  it('moves a thing out and back over its range', () => {
    const sim = createSim(cat());
    const blob = sim.state.things.find((t) => t.id === 'b1');
    run(sim, idle, 120);
    expect(blob?.x).toBeCloseTo(640, 3);
    run(sim, idle, 120);
    expect(blob?.x).toBeCloseTo(520, 3);
  });

  it('clamps a long step to a thirtieth of a second', () => {
    const sim = createSim(cat());
    sim.step(idle, 1);
    expect(sim.state.time).toBeCloseTo(1 / 30, 9);
  });
});

describe('determinism', () => {
  it('gives the same 600 hashes for the same seed and keys (K7)', () => {
    const hashes = (seed: number): string[] => {
      const rules: RulesModule = {
        tick(state, _input, _dt, api) {
          state.vars['r'] = api.random();
        },
      };
      const sim = createSim(cat(), rules, seed);
      const out: string[] = [];
      for (let i = 0; i < 600; i += 1) {
        sim.step(standardInput(i));
        out.push(sim.hash());
      }
      return out;
    };
    const a = hashes(7);
    const b = hashes(7);
    expect(a).toHaveLength(600);
    expect(a).toEqual(b);
    expect(hashes(8)).not.toEqual(a);
    for (const h of a) expect(h).toMatch(/^[0-9a-f]{8}$/);
  });

  it('seeds the random numbers', () => {
    const a = mulberry32(1);
    const b = mulberry32(1);
    const c = mulberry32(2);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect([c(), c(), c()]).not.toEqual(first);
    for (const n of first) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });

  it('leaves time out of the hash, so a still game does not look alive', () => {
    const game = cat((g) => { g.things = g.things.filter((t: any) => !t.move); });
    const sim = createSim(game);
    sim.step(idle);
    const before = sim.hash();
    run(sim, idle, 30);
    expect(sim.hash()).toBe(before);
  });
});

describe('touching things', () => {
  it('loses one life on an enemy, goes back to the start, and is safe for a second (K8)', () => {
    const sim = createSim(cat());
    sim.state.hero.x = 520;
    sim.state.hero.y = 362;
    sim.step(idle);
    expect(sim.state.lives).toBe(2);
    expect(sim.state.hero.x).toBe(40);
    expect(sim.state.hero.y).toBe(362);
    expect(sim.state.hero.hurtTimer).toBe(1);
    expect(sim.events).toContain('hurt');
    for (let i = 0; i < 30; i += 1) {
      const blob = sim.state.things.find((t) => t.id === 'b1');
      sim.state.hero.x = blob?.x ?? 520;
      sim.state.hero.y = 362;
      sim.step(idle);
    }
    expect(sim.state.lives).toBe(2);
  });

  it('bounces off an enemy when the rule says bounce', () => {
    const sim = createSim(cat((g) => { g.rules.touchEnemy = 'bounce'; }));
    sim.state.hero.x = 520;
    sim.step(idle);
    expect(sim.state.lives).toBe(3);
    expect(sim.state.hero.vy).toBeCloseTo(-0.6 * 520, 6);
    expect(sim.state.hero.onGround).toBe(false);
  });

  it('walks through an enemy when the rule says nothing', () => {
    const sim = createSim(cat((g) => { g.rules.touchEnemy = 'nothing'; }));
    sim.state.hero.x = 520;
    run(sim, idle, 10);
    expect(sim.state.lives).toBe(3);
    expect(sim.state.hero.y).toBe(362);
  });

  it('picks up a coin for its points', () => {
    const sim = createSim(cat((g) => { g.things[4].points = 5; }));
    sim.state.hero.x = 590;
    sim.step(idle);
    expect(sim.state.score).toBe(5);
    expect(sim.state.things.some((t) => t.id === 'c3')).toBe(false);
    expect(sim.events).toContain('coin');
  });

  it('wins collect-all when the last coin is taken, then freezes (K9)', () => {
    const game = cat((g) => {
      g.rules.win = 'collect-all';
      for (const t of g.things) {
        if (t.kind === 'coin') {
          t.x = 50;
          t.y = 370;
        }
      }
    });
    const sim = createSim(game);
    sim.step(idle);
    expect(sim.state.score).toBe(3);
    expect(sim.state.won).toBe(true);
    expect(sim.events).toContain('win');
    const frozen = sim.hash();
    const time = sim.state.time;
    run(sim, right, 5);
    expect(sim.hash()).toBe(frozen);
    expect(sim.state.time).toBe(time);
  });

  it('wins at the flag only when the rule is reach-flag', () => {
    const sim = createSim(cat());
    sim.state.hero.x = 730;
    sim.step(idle);
    expect(sim.state.won).toBe(true);

    const other = createSim(cat((g) => { g.rules.win = 'collect-all'; }));
    other.state.hero.x = 730;
    other.step(idle);
    expect(other.state.won).toBe(false);
  });

  it('loses a life on a spike once a second and loses the game at zero lives', () => {
    const game = cat((g) => {
      g.things.push({ id: 's1', kind: 'spike', shape: 'spike', color: 'grey', x: 40, y: 394, w: 48, h: 16 });
    });
    const sim = createSim(game);
    sim.step(idle);
    expect(sim.state.lives).toBe(2);
    run(sim, idle, 40);
    expect(sim.state.lives).toBe(2);
    let lostAt = -1;
    for (let i = 41; i < 140 && lostAt < 0; i += 1) {
      sim.step(idle);
      if (sim.state.lost) lostAt = i;
    }
    expect(sim.state.lives).toBe(0);
    expect(sim.state.lost).toBe(true);
    expect(sim.state.won).toBe(false);
    expect(lostAt).toBeGreaterThanOrEqual(119);
    expect(sim.events).toContain('lose');
    const frozen = sim.hash();
    run(sim, right, 5);
    expect(sim.hash()).toBe(frozen);
  });

  it('starts with the lives from the settings', () => {
    const sim = createSim(cat((g) => { g.hero.lives = 7; }));
    expect(sim.state.lives).toBe(7);
  });

  it('wins survive when the seconds are up', () => {
    const sim = createSim(valid(template('space')));
    run(sim, idle, 1790);
    expect(sim.state.won).toBe(false);
    run(sim, idle, 10);
    expect(sim.state.won).toBe(true);
    expect(sim.state.time).toBeCloseTo(30, 6);
  });

  it('ignores platforms and decor as things to touch', () => {
    const sim = createSim(cat());
    sim.state.hero.x = 90;
    run(sim, idle, 5);
    expect(sim.state.lives).toBe(3);
    expect(sim.state.score).toBe(0);
  });
});

describe('rules.js api', () => {
  it('runs setup once and tick every step', () => {
    const rules: RulesModule = {
      setup(state) {
        state.vars['setups'] = ((state.vars['setups'] as number) ?? 0) + 1;
      },
      tick(state, input, dt) {
        state.vars['ticks'] = ((state.vars['ticks'] as number) ?? 0) + 1;
        state.vars['dt'] = dt;
        state.vars['right'] = input.right;
      },
    };
    const sim = createSim(cat(), rules);
    run(sim, right, 3);
    expect(sim.state.vars).toEqual({ setups: 1, ticks: 3, dt: 1 / 60, right: true });
  });

  it('spawns, removes and says', () => {
    const rules: RulesModule = {
      setup(_state, api) {
        api.spawn({ id: 'extra', kind: 'coin', shape: 'star', color: 'yellow', x: 300, y: 100, w: 24, h: 24 });
        api.remove('c1');
        api.say('x'.repeat(100));
      },
    };
    const sim = createSim(cat(), rules);
    expect(sim.state.things.find((t) => t.id === 'extra')?.points).toBe(1);
    expect(sim.state.things.some((t) => t.id === 'c1')).toBe(false);
    expect(sim.state.said).toHaveLength(60);
    expect(sim.saidAt).toBe(0);
  });

  it('refuses a thing that is not valid and a repeated id', () => {
    const errors: string[] = [];
    const rules: RulesModule = {
      setup(_state, api) {
        for (const thing of [
          { id: 'far', kind: 'coin', shape: 'coin', color: 'gold', x: 790, y: 0, w: 24, h: 24 },
          { id: 'p1', kind: 'coin', shape: 'coin', color: 'gold', x: 0, y: 0, w: 24, h: 24 },
          'nonsense',
        ]) {
          try {
            api.spawn(thing);
          } catch (err) {
            errors.push((err as Error).message);
          }
        }
      },
    };
    const sim = createSim(cat(), rules);
    expect(sim.state.things).toHaveLength(9);
    expect(errors[0]).toContain('outside the world');
    expect(errors[1]).toContain('used twice');
    expect(errors).toHaveLength(3);
  });

  it('stops at 80 things with "too many things"', () => {
    const rules: RulesModule = {
      tick(state, _input, _dt, api) {
        const n = ((state.vars['n'] as number) ?? 0) + 1;
        state.vars['n'] = n;
        api.spawn({ id: `s${n}`, kind: 'decor', shape: 'star', color: 'white', x: 10, y: 10, w: 8, h: 8 });
      },
    };
    const sim = createSim(cat(), rules);
    let message = '';
    try {
      for (let i = 0; i < 200; i += 1) sim.step(idle);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toBe('too many things');
    expect(sim.state.things).toHaveLength(80);
  });

  it('hands out listed packages through api.use', () => {
    const seen: unknown[] = [];
    const rules: RulesModule = {
      setup(_state, api) {
        seen.push(api.use('tiny'));
        try {
          api.use('other');
        } catch (err) {
          seen.push((err as Error).message);
        }
      },
    };
    createSim(cat(), rules, 1, { tiny: { ok: true } });
    expect(seen).toEqual([{ ok: true }, 'package other is not listed in game.json']);
  });

  it('lets rules win or lose the game', () => {
    const rules: RulesModule = {
      tick(state) {
        if (state.time > 0.5) state.lives = 0;
      },
    };
    const sim = createSim(cat(), rules);
    run(sim, idle, 40);
    expect(sim.state.lost).toBe(true);
  });
});
