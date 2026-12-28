// Guest machines are made ahead of time and behind everything else, so a visitor's change never
// queues behind the making of a sample line; and a save that does have to queue says so.
import { GUEST_PREP_SPARE, createOpsLimiter, stepText } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GUEST_FORKS, SAMPLE_SENTENCES, TWIN, prepareGuests, tryStart } from '../src/index.js';
import { cleanTemp, dotOf, makeLine, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

// The limiter's clock: real time plus every wait it was asked to make, so a wait of a minute takes no time.
let skipped = 0;
const waits: number[] = [];
const limiter = createOpsLimiter({
  now: () => Date.now() + skipped,
  sleep: async (ms) => { waits.push(ms); skipped += ms; },
});
const limited = (calls: string[], sprite: string): string[] => calls.filter((c) => /^(checkpoint|restore)\(/u.test(c) ? c.includes(`(${sprite},`) : c.startsWith('fork(') && c.endsWith(`,${sprite})`));
const WAIT_STEP = stepText({ kind: 'phase', name: 'rate-wait' });

let t: TestLine;

beforeAll(async () => {
  t = await makeLine('guestprep', { needMb: 700, limiter });
}, 300_000);

afterAll(async () => {
  await t?.close();
  cleanTemp();
});

describe('guest machines made ahead of time', () => {
  it('builds both forks and the twin behind a burst of saves, with room left for a change', async () => {
    // A burst like the demo's: 23 saves inside a few seconds.
    for (let i = 0; i < 23; i += 1) await limiter.run('checkpoint', async () => undefined);
    let most = 0;
    const watch = setInterval(() => { most = Math.max(most, limiter.stats().inWindow); }, 5);
    const before = limiter.stats().inWindow;
    await prepareGuests(t.world);
    clearInterval(watch);
    expect(before).toBe(24);

    // One fork, one save for the start dot, one for each sample sentence and `ready`: 15, with no save before each change.
    for (const name of GUEST_FORKS) {
      const ops = limited(t.calls, name);
      expect(ops).toHaveLength(SAMPLE_SENTENCES.length + 3);
      expect(ops[0]).toBe(`fork(pit-sample,golden,${name})`);
      expect(ops[ops.length - 1]).toBe(`checkpoint(${name},ready,the sample line)`);
      expect(ops.filter((c) => c.includes(',pre'))).toEqual([]);
    }
    // The twin is a fork of a ready checkpoint: two operations and no second build of the sample line.
    expect(limited(t.calls, TWIN)).toEqual([`fork(guest-1,ready,${TWIN})`, `checkpoint(${TWIN},ready,the sample line)`]);
    const log = await t.world.driver.exec(TWIN, 'cd "$HOME/game" && git log --oneline | wc -l');
    expect(Number(log.stdout.trim())).toBe(SAMPLE_SENTENCES.length + 1);

    // The making waited for room and never queued inside the limiter, so nobody stood behind it.
    expect(limiter.stats().waited).toBe(0);
    expect(waits.length).toBeGreaterThan(0);
    expect(limiter.stats().inWindow).toBeLessThanOrEqual(limiter.stats().max - GUEST_PREP_SPARE);
  }, 240_000);

  it('gives a visitor a ready fork at once, and the first change does not wait', async () => {
    const callsBefore = t.calls.length;
    const waitsBefore = waits.length;
    const started = await tryStart(t.world);
    expect(started.fork).toBe('guest-1');
    expect(t.calls.slice(callsBefore).filter((c) => /^(checkpoint|restore|fork)\(/u.test(c))).toEqual([]);

    const t0 = Date.now();
    const events = await sayEvents(t.app, { scope: started.visitorId, text: 'make the cat red' }, `sandpit_visitor=${started.visitorId}`);
    expect(dotOf(events)).toMatchObject({ works: true, path: 'rule' });
    expect(events.some((e) => e.type === 'step' && e.text === WAIT_STEP)).toBe(false);
    // Two limited operations for the change (the save before and the save after), neither of them queued.
    expect(limited(t.calls.slice(callsBefore), 'guest-1')).toHaveLength(2);
    expect(waits.length).toBe(waitsBefore);
    expect(limiter.stats().waited).toBe(0);
    expect(Date.now() - t0).toBeLessThan(10_000);
  }, 60_000);

  it('says so when a save has to queue for more than two seconds', async () => {
    // An empty window, then a burst that fills it: every slot is taken for the next minute.
    skipped += limiter.stats().windowMs;
    while (limiter.stats().inWindow < limiter.stats().max) await limiter.run('checkpoint', async () => undefined);
    expect(limiter.waitMs()).toBeGreaterThan(2000);
    const events = await sayEvents(t.app, { scope: 'me', text: 'make the sky pink' });
    const steps = events.filter((e) => e.type === 'step').map((e) => (e.type === 'step' ? e.text : ''));
    expect(steps).toContain(WAIT_STEP);
    expect(WAIT_STEP).toBe('Lots of saving going on. One moment.');
    expect(steps.indexOf(WAIT_STEP)).toBeLessThan(steps.indexOf(stepText({ kind: 'phase', name: 'd-checkpoint' })));
    expect(dotOf(events).works).toBe(true);
    expect(limiter.stats().waited).toBeGreaterThan(0);
  }, 60_000);
});
