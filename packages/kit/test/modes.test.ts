// The game kinds beyond the platformer, the newer mechanics, sounds and scenery.

import { afterAll, describe, expect, it } from 'vitest';
import {
  GAME_KINDS, KIND_LINES, SCENES, SOUND_NAMES, TEMPLATE_NAMES, TUNES, WEATHERS,
  audioPlan, buildGame, createBot, createSim, drawScene, drawWeather, musicNotes, playtest, runChecks, soundNotes,
  validateGame,
} from '../src/index.js';
import type { Game, Input, Pen, Sim } from '../src/index.js';
import { cleanTemp, project, template, valid } from './helpers.js';

afterAll(cleanTemp);

const idle: Input = { left: false, right: false, jump: false };

function made(name: (typeof TEMPLATE_NAMES)[number], change?: (g: any) => void): Game {
  const game = template(name);
  change?.(game);
  return valid(game);
}

function run(sim: Sim, input: Input | ((sim: Sim) => Input), seconds: number): void {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps && !sim.state.won && !sim.state.lost; i += 1) {
    sim.step(typeof input === 'function' ? input(sim) : input);
  }
}

const makeSim = (g: Game, s: number): Sim => createSim(g, null, s);

function recorder(): { pen: Pen; calls: Record<string, number>; texts: string[] } {
  const calls: Record<string, number> = {};
  const texts: string[] = [];
  const pen = new Proxy({}, {
    get(_target, prop: string) {
      if (prop === 'fillText') {
        return (text: string) => {
          calls[prop] = (calls[prop] ?? 0) + 1;
          texts.push(text);
        };
      }
      return () => {
        calls[prop] = (calls[prop] ?? 0) + 1;
      };
    },
    set() {
      return true;
    },
  }) as unknown as Pen;
  return { pen, calls, texts };
}

describe('the list of kinds', () => {
  it('has one line for every template, in short plain words', () => {
    expect(GAME_KINDS.map((k) => k.kind)).toEqual([...TEMPLATE_NAMES]);
    expect(TEMPLATE_NAMES).toEqual(['cat', 'space', 'maze', 'runner', 'catcher', 'bounce']);
    for (const kind of GAME_KINDS) {
      expect(KIND_LINES[kind.kind]).toBe(kind.line);
      expect(kind.line.length, kind.kind).toBeLessThanOrEqual(80);
      expect(kind.line, kind.kind).toMatch(/^[A-Za-z ,.]+$/);
      for (const sentence of kind.line.split('.').filter((s) => s.trim())) {
        expect(sentence.trim().split(' ').length, sentence).toBeLessThanOrEqual(8);
      }
      for (const word of kind.line.split(/[ ,.]+/)) expect(word.length, word).toBeLessThanOrEqual(8);
    }
  });

  it('every template is a valid game', () => {
    for (const name of TEMPLATE_NAMES) expect(validateGame(template(name)).ok, name).toBe(true);
  });
});

describe('the runner', () => {
  it('slides things in from the right and gets faster', () => {
    const game = made('runner');
    const sim = createSim(game, null, 1);
    const spike = (): number => sim.state.things.find((t) => t.id === 's1')!.x;
    const before = spike();
    const pace = sim.pace;
    run(sim, idle, 0.5);
    expect(spike()).toBeLessThan(before);
    expect(sim.state.hero.x).toBe(120);
    run(sim, createBot(game), 5);
    expect(sim.pace).toBeGreaterThan(pace);
  });

  it('gives a point for each thing passed and can be won', () => {
    const game = made('runner');
    const sim = createSim(game, null, 1);
    run(sim, createBot(game), 60);
    expect(sim.stats.passed).toBeGreaterThan(0);
    expect(sim.state.score).toBeGreaterThanOrEqual(12);
    expect(sim.state.won).toBe(true);
  });

  it('takes lives when nothing is jumped', () => {
    const sim = createSim(made('runner'), null, 1);
    run(sim, idle, 60);
    expect(sim.stats.hits).toBeGreaterThan(0);
    expect(sim.state.lost).toBe(true);
    expect(sim.state.lives).toBe(0);
  });

  it('is the same run for the same seed', () => {
    const game = made('runner');
    const a = createSim(game, null, 7);
    const b = createSim(game, null, 7);
    run(a, createBot(game), 8);
    run(b, createBot(game), 8);
    expect(a.hash()).toBe(b.hash());
  });
});

describe('the catcher', () => {
  it('drops things from the sky and counts the catches', () => {
    const game = made('catcher');
    const sim = createSim(game, null, 1);
    const coin = sim.state.things.find((t) => t.kind === 'coin')!;
    const y = coin.y;
    run(sim, idle, 0.5);
    expect(sim.state.things.find((t) => t.id === coin.id)!.y).not.toBe(y);
    run(sim, createBot(game), 60);
    expect(sim.stats.caught).toBeGreaterThan(0);
    expect(sim.state.won).toBe(true);
    expect(sim.state.score).toBeGreaterThanOrEqual(10);
  });

  it('counts a good thing that reaches the ground as missed', () => {
    const sim = createSim(made('catcher', (g) => {
      g.hero.x = 0;
      for (const t of g.things) if (t.kind === 'coin') t.x = 700;
      g.things = g.things.filter((t: any) => t.kind !== 'enemy');
    }), null, 1);
    run(sim, idle, 12);
    expect(sim.stats.missed).toBeGreaterThan(0);
  });
});

describe('the bounce game', () => {
  it('moves the ball and lets the test player keep it up', () => {
    const game = made('bounce');
    const sim = createSim(game, null, 1);
    const ball = (): { x: number; y: number } => sim.state.things.find((t) => t.kind === 'bouncer')!;
    const start = { ...ball() };
    run(sim, idle, 0.3);
    expect([ball().x, ball().y]).not.toEqual([start.x, start.y]);
    run(sim, createBot(game), 60);
    expect(sim.stats.bounces).toBeGreaterThan(0);
    expect(sim.state.won).toBe(true);
  });

  it('takes a life each time the ball drops', () => {
    const sim = createSim(made('bounce', (g) => {
      g.hero.x = 0;
    }), null, 1);
    run(sim, idle, 60);
    expect(sim.stats.drops).toBeGreaterThan(0);
    expect(sim.state.lost).toBe(true);
  });
});

describe('newer mechanics in a platformer', () => {
  it('a timer ends the game when it runs out', () => {
    const sim = createSim(made('cat', (g) => {
      g.rules.timer = 5;
    }), null, 1);
    run(sim, idle, 4.5);
    expect(sim.state.lost).toBe(false);
    run(sim, idle, 1);
    expect(sim.state.lost).toBe(true);
  });

  it('a score game is won at the goal', () => {
    const sim = createSim(made('cat', (g) => {
      g.rules = { win: 'score', touchEnemy: 'lose-life', goal: 1 };
      g.things = [{ id: 'c1', kind: 'coin', shape: 'coin', color: 'gold', x: g.hero.x + 60, y: g.hero.y + 10, w: 24, h: 24, points: 1 }];
    }), null, 1);
    run(sim, { left: false, right: true, jump: false }, 3);
    expect(sim.state.won).toBe(true);
    expect(sim.state.score).toBe(1);
  });

  it('a hole in the ground takes a life and puts the hero back', () => {
    const sim = createSim(made('cat', (g) => {
      g.things.push({ id: 'h1', kind: 'pit', shape: 'box', color: 'black', x: 0, y: 410, w: 160, h: 40 });
    }), null, 1);
    run(sim, idle, 4);
    expect(sim.stats.falls).toBeGreaterThan(0);
    expect(sim.state.lives).toBeLessThan(3);
  });

  it('a sign keeps its words and stays within the length', () => {
    const sign = { id: 'g1', kind: 'decor', shape: 'sign', color: 'brown', x: 300, y: 300, w: 96, h: 48, text: 'This way' };
    const cat = template('cat');
    const ok = validateGame({ ...cat, things: [...cat.things, sign] });
    expect(ok.ok && ok.game.things.find((t) => t.id === 'g1')?.text).toBe('This way');
    const long = validateGame({ ...cat, things: [...cat.things, { ...sign, text: 'x'.repeat(200) }] });
    expect(long.ok).toBe(false);
  });

  it('refuses values outside the ranges', () => {
    const bad: ((g: any) => void)[] = [
      (g) => { g.world.pace = 100000; },
      (g) => { g.world.weather = 'hail of frogs'; },
      (g) => { g.world.scene = 'moonbase'; },
      (g) => { g.rules.timer = -1; },
      (g) => { g.rules.goal = 0; },
      (g) => { g.audio = { pitch: { jump: 9 } }; },
      (g) => { g.audio = { tune: 'loud' }; },
      (g) => { g.mode = 'racing'; },
    ];
    for (const change of bad) {
      const game = template('runner');
      change(game);
      expect(validateGame(game).ok, change.toString()).toBe(false);
    }
  });
});

describe('the deeper checks', () => {
  it('pass for every template and say what was seen', () => {
    for (const name of TEMPLATE_NAMES) {
      const result = runChecks(made(name), makeSim, 1);
      expect(result.fail, name).toBeUndefined();
      expect(result.checks.length, name).toBeGreaterThanOrEqual(3);
      for (const check of result.checks) {
        expect(check.name.length, check.id).toBeGreaterThan(0);
        expect(check.seen, check.id).toMatch(/\.$/);
        expect(`${check.name} ${check.seen}`).not.toMatch(/\u2014/);
      }
      const ids = result.checks.map((c) => c.id);
      expect(ids).toContain('see');
      expect(ids).toContain('fall');
      expect(ids).toContain('win');
    }
  });

  it('the test player wins each of the three newer kinds', () => {
    for (const name of ['runner', 'catcher', 'bounce'] as const) {
      const win = runChecks(made(name), makeSim, 1).checks.find((c) => c.id === 'win')!;
      expect(win, name).toMatchObject({ ok: true, decides: true });
      expect(win.seen, name).toMatch(/^The test player won in \d+ seconds?\.$/);
    }
  });

  it('nothing-to-see: a runner, catcher or bounce game with nothing in it', () => {
    for (const name of ['runner', 'catcher', 'bounce'] as const) {
      const result = runChecks(made(name, (g) => {
        g.things = g.things.filter((t: any) => t.kind === 'decor' || (name === 'bounce' && t.kind === 'coin'));
      }), makeSim, 1);
      expect(result.fail?.reason, name).toBe('nothing-to-see');
    }
  });

  it('no-score: a catcher with only bad things, and a platformer with no points', () => {
    const catcher = runChecks(made('catcher', (g) => {
      g.things = g.things.filter((t: any) => t.kind !== 'coin');
    }), makeSim, 1);
    expect(catcher.fail?.reason).toBe('no-score');
    const cat = runChecks(made('cat', (g) => {
      g.rules = { win: 'score', touchEnemy: 'lose-life', goal: 5 };
      g.things = g.things.filter((t: any) => t.kind !== 'coin');
    }), makeSim, 1);
    expect(cat.fail?.reason).toBe('no-score');
  });

  it('cannot-win: fewer points in the game than the goal', () => {
    const result = runChecks(made('cat', (g) => {
      g.rules = { win: 'score', touchEnemy: 'lose-life', goal: 50 };
    }), makeSim, 1);
    expect(result.fail?.reason).toBe('cannot-win');
    expect(result.fail?.detail).toMatch(/You need 50\./);
  });

  it('cannot-win: a runner timer too short to reach the goal', () => {
    const result = runChecks(made('runner', (g) => {
      g.rules.timer = 5;
      g.rules.goal = 50;
    }), makeSim, 1);
    expect(result.fail?.reason).toBe('cannot-win');
    expect(result.checks.find((c) => c.id === 'win')).toMatchObject({ ok: false, decides: true });
  });

  it('falls-forever: the hero starts over a hole', () => {
    const result = runChecks(made('cat', (g) => {
      g.things.push({ id: 'h1', kind: 'pit', shape: 'box', color: 'black', x: 0, y: 410, w: 160, h: 40 });
    }), makeSim, 1);
    expect(result.fail?.reason).toBe('falls-forever');
    expect(result.checks.find((c) => c.id === 'fall')?.seen).toMatch(/fell out of the world/);
    // The scripted player is not run once a deciding check failed.
    expect(result.checks.find((c) => c.id === 'win')).toBeUndefined();
  });

  it('checks that a moving platform can be stood on', () => {
    const result = runChecks(made('cat', (g) => {
      g.things.push({ id: 'm1', kind: 'platform', shape: 'box', color: 'brown', x: 300, y: 300, w: 120, h: 20, move: { dx: 1, dy: 0, range: 80, speed: 60 } });
    }), makeSim, 1);
    const stand = result.checks.find((c) => c.id === 'stand-m1');
    expect(stand).toMatchObject({ ok: true, decides: false });
    expect(stand?.seen).toMatch(/stood on it/);
  });

  it('checks that a timer runs out', () => {
    const result = runChecks(made('cat', (g) => {
      g.rules.timer = 8;
    }), makeSim, 1);
    expect(result.checks.find((c) => c.id === 'timer')).toMatchObject({ ok: true });
  });

  it('a game with its own rules gets notes, not a verdict, from the win check', () => {
    const result = runChecks(made('runner', (g) => {
      g.things = [];
    }), makeSim, 1, { hasRules: true });
    expect(result.fail).toBeUndefined();
    expect(result.checks.find((c) => c.id === 'see')).toMatchObject({ ok: false, decides: false });
  });
});

describe('the play-test verdict for the newer kinds', () => {
  it('works for a built runner and lists its checks', async () => {
    const dir = project(template('runner'));
    await buildGame(dir);
    const verdict = await playtest(dir);
    expect(verdict).toMatchObject({ works: true, reason: 'ok', checkedBuild: true });
    expect(verdict.checks?.map((c) => c.id)).toEqual(expect.arrayContaining(['see', 'score', 'fall', 'pass', 'win']));
  });

  it('does not work when a catcher has nothing to catch', async () => {
    const game = template('catcher');
    game.things = [];
    const dir = project(game);
    await buildGame(dir);
    const verdict = await playtest(dir);
    expect(verdict).toMatchObject({ works: false, reason: 'nothing-to-see', detail: 'Nothing falls from the sky.' });
    expect(verdict.checks?.[0]).toMatchObject({ id: 'see', ok: false });
  });

  it('does not work when the bounce game has no ball', async () => {
    const game = template('bounce');
    game.things = game.things.filter((t: any) => t.kind !== 'bouncer');
    const dir = project(game);
    await buildGame(dir);
    expect(await playtest(dir)).toMatchObject({ works: false, reason: 'nothing-to-see' });
  });

  it('does not work when the goal cannot be reached', async () => {
    const game = template('cat');
    game.rules = { win: 'score', touchEnemy: 'lose-life', goal: 50 };
    const dir = project(game);
    await buildGame(dir);
    expect(await playtest(dir)).toMatchObject({ works: false, reason: 'cannot-win' });
  });
});

describe('sounds', () => {
  it('has notes for each sound, made in code', () => {
    expect([...SOUND_NAMES].sort()).toEqual(['coin', 'hurt', 'jump', 'lose', 'win']);
    for (const name of SOUND_NAMES) {
      const notes = soundNotes(name);
      expect(notes.length, name).toBeGreaterThan(0);
      for (const note of notes) {
        expect(note.from).toBeGreaterThan(20);
        expect(note.len).toBeGreaterThan(0);
        expect(note.gain).toBeLessThanOrEqual(0.3);
      }
    }
  });

  it('a higher pitch makes a higher sound, inside the range', () => {
    const base = soundNotes('jump')[0]!.from;
    expect(soundNotes('jump', 1.5)[0]!.from).toBeCloseTo(base * 1.5);
    expect(soundNotes('jump', 99)[0]!.from).toBeCloseTo(base * 2);
    expect(soundNotes('jump', 0)[0]!.from).toBeCloseTo(base * 0.5);
    expect(soundNotes('jump', Number.NaN)[0]!.from).toBeCloseTo(base);
  });

  it('has a loop for each tune', () => {
    for (const tune of TUNES) {
      const loop = musicNotes(tune);
      expect(loop.seconds).toBeGreaterThan(1);
      expect(loop.notes.length).toBeGreaterThan(4);
      for (const note of loop.notes) expect(note.at + note.len).toBeLessThanOrEqual(loop.seconds);
    }
  });

  it('sounds are on and music is off unless the settings say so', () => {
    expect(audioPlan({})).toMatchObject({ on: true, music: false, tune: 'happy' });
    expect(audioPlan({ audio: { music: true, tune: 'spooky' } })).toMatchObject({ on: true, music: true, tune: 'spooky' });
    expect(audioPlan({ audio: { pitch: { jump: 1.6 } } }).pitch).toMatchObject({ jump: 1.6, coin: 1 });
  });

  it('one setting turns every sound and the music off', () => {
    expect(audioPlan({ audio: { on: false, music: true } })).toMatchObject({ on: false, music: false });
  });

  it('the sim says when to play each sound', () => {
    const game = made('runner');
    const sim = createSim(game, null, 1);
    const heard = new Set<string>();
    const bot = createBot(game);
    for (let i = 0; i < 60 * 60 && !sim.state.won && !sim.state.lost; i += 1) {
      sim.step(bot(sim));
      for (const event of sim.events) heard.add(event);
    }
    expect(heard.has('jump')).toBe(true);
    expect(heard.has('win')).toBe(true);
  });
});

describe('scenes and weather', () => {
  it('draws each scene', () => {
    for (const scene of SCENES) {
      const { pen, calls } = recorder();
      expect(() => drawScene(pen, scene, '#87ceeb', 40)).not.toThrow();
      expect(calls['fill'] ?? 0, scene).toBeGreaterThan(0);
    }
  });

  it('draws each kind of weather, the same way for the same time', () => {
    for (const weather of WEATHERS) {
      const a = recorder();
      const b = recorder();
      expect(() => drawWeather(a.pen, weather, 2.5)).not.toThrow();
      drawWeather(b.pen, weather, 2.5);
      expect(a.calls).toEqual(b.calls);
      const drawn = Object.values(a.calls).reduce((sum, n) => sum + n, 0);
      if (weather === 'clear' || weather === 'none') expect(drawn).toBe(0);
      else expect(drawn, weather).toBeGreaterThan(10);
    }
  });
});
