import { describe, expect, it } from 'vitest';
import { createOpsLimiter, tellRateWait } from '../src/index.js';

// A clock that only moves when the limiter sleeps.
function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    advance: (ms: number) => {
      t += ms;
    },
    sleeps,
  };
}

describe('createOpsLimiter', () => {
  it('runs the function and returns its result', async () => {
    const clock = fakeClock();
    const limiter = createOpsLimiter({ now: clock.now, sleep: clock.sleep });
    await expect(limiter.run('checkpoint', async () => 42)).resolves.toBe(42);
    expect(limiter.stats().started).toBe(1);
    expect(limiter.stats().byKind.checkpoint).toBe(1);
  });

  it('defaults to 25 a minute', () => {
    const stats = createOpsLimiter().stats();
    expect(stats.max).toBe(25);
    expect(stats.windowMs).toBe(60000);
  });

  it('lets max operations start at once and makes the next one wait for the window', async () => {
    const clock = fakeClock();
    const limiter = createOpsLimiter({ max: 3, windowMs: 1000, now: clock.now, sleep: clock.sleep });
    const startTimes: number[] = [];
    const t0 = clock.now();
    for (let i = 0; i < 3; i++) {
      await limiter.run('checkpoint', async () => {
        startTimes.push(clock.now() - t0);
      });
      clock.advance(100);
    }
    expect(clock.sleeps).toEqual([]);
    await limiter.run('restore', async () => {
      startTimes.push(clock.now() - t0);
    });
    // The first start was at 0, so the fourth may start at 1000.
    expect(startTimes).toEqual([0, 100, 200, 1000]);
    expect(clock.sleeps).toEqual([700]);
    const stats = limiter.stats();
    expect(stats.waited).toBe(1);
    expect(stats.waitedMs).toBe(700);
    expect(stats.byKind).toEqual({ checkpoint: 3, restore: 1, fork: 0 });
  });

  it('never starts more than max in any rolling window, across kinds', async () => {
    const clock = fakeClock();
    const limiter = createOpsLimiter({ max: 5, windowMs: 60000, now: clock.now, sleep: clock.sleep });
    const kinds = ['checkpoint', 'restore', 'fork'] as const;
    const startTimes: number[] = [];
    const runs = [];
    for (let i = 0; i < 23; i++) {
      runs.push(
        limiter.run(kinds[i % 3]!, async () => {
          startTimes.push(clock.now());
          return i;
        }),
      );
    }
    const results = await Promise.all(runs);
    // Everyone ran, in arrival order, and nobody failed.
    expect(results).toEqual(Array.from({ length: 23 }, (_, i) => i));
    expect(startTimes).toHaveLength(23);
    for (let i = 0; i < startTimes.length; i++) {
      const inWindow = startTimes.filter((t) => t >= startTimes[i]! && t < startTimes[i]! + 60000).length;
      expect(inWindow).toBeLessThanOrEqual(5);
    }
    expect(limiter.stats().started).toBe(23);
    expect(limiter.stats().queued).toBe(0);
  });

  it('frees slots as time passes without sleeping', async () => {
    const clock = fakeClock();
    const limiter = createOpsLimiter({ max: 2, windowMs: 1000, now: clock.now, sleep: clock.sleep });
    await limiter.run('fork', async () => undefined);
    await limiter.run('fork', async () => undefined);
    expect(limiter.stats().inWindow).toBe(2);
    clock.advance(1000);
    expect(limiter.stats().inWindow).toBe(0);
    await limiter.run('fork', async () => undefined);
    expect(clock.sleeps).toEqual([]);
  });

  it('passes on a failure from the function and keeps working', async () => {
    const clock = fakeClock();
    const limiter = createOpsLimiter({ max: 2, windowMs: 1000, now: clock.now, sleep: clock.sleep });
    await expect(
      limiter.run('restore', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(limiter.run('restore', async () => 'ok')).resolves.toBe('ok');
    // A failed operation still used a slot: it did start.
    expect(limiter.stats().started).toBe(2);
  });

  it('waits with real timers too', async () => {
    const limiter = createOpsLimiter({ max: 1, windowMs: 60 });
    const t0 = Date.now();
    await limiter.run('checkpoint', async () => undefined);
    await limiter.run('checkpoint', async () => undefined);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(55);
  });

  it('rejects bad options', () => {
    expect(() => createOpsLimiter({ max: 0 })).toThrow();
    expect(() => createOpsLimiter({ windowMs: 0 })).toThrow();
  });
});

describe('waiting and room to spare', () => {
  it('says how long a new caller would wait', async () => {
    const clock = fakeClock();
    const limiter = createOpsLimiter({ max: 3, windowMs: 60000, now: clock.now, sleep: clock.sleep });
    expect(limiter.waitMs()).toBe(0);
    await limiter.run('checkpoint', async () => undefined);
    clock.advance(1000);
    await limiter.run('checkpoint', async () => undefined);
    clock.advance(1000);
    expect(limiter.waitMs()).toBe(0);
    await limiter.run('fork', async () => undefined);
    // Full: the next one starts when the oldest leaves the window.
    expect(limiter.waitMs()).toBe(58000);
    clock.advance(57000);
    expect(limiter.waitMs()).toBe(1000);
    clock.advance(1000);
    expect(limiter.waitMs()).toBe(0);
  });

  it('tells the child only for a wait of more than two seconds', () => {
    expect(tellRateWait(0)).toBe(false);
    expect(tellRateWait(2000)).toBe(false);
    expect(tellRateWait(2001)).toBe(true);
  });

  it('room resolves only when a start would leave the spare slots free', async () => {
    const clock = fakeClock();
    const limiter = createOpsLimiter({ max: 5, windowMs: 1000, now: clock.now, sleep: clock.sleep });
    for (let i = 0; i < 3; i += 1) {
      await limiter.run('checkpoint', async () => undefined);
      clock.advance(100);
    }
    // 3 in the window, 2 to spare wanted: one more start would leave only 1. It waits for the oldest to leave.
    const t0 = clock.now();
    await limiter.room(2);
    expect(clock.now() - t0).toBeGreaterThanOrEqual(700);
    expect(limiter.stats().inWindow).toBe(2);
    // With room there is no wait.
    const sleeps = clock.sleeps.length;
    await limiter.room(2);
    expect(clock.sleeps.length).toBe(sleeps);
    // Waiting for room is not queueing: nothing is counted as having waited.
    expect(limiter.stats().waited).toBe(0);
  });

  it('room stops when told to', async () => {
    const clock = fakeClock();
    const limiter = createOpsLimiter({ max: 1, windowMs: 1000, now: clock.now, sleep: clock.sleep });
    await limiter.run('checkpoint', async () => undefined);
    await expect(limiter.room(0, () => true)).rejects.toThrow('stopped');
  });
});

