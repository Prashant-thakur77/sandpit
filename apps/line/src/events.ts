// The event feed of "Under the hood": every step the Line takes is written as one typed event.
// What an event may hold is decided in packages/core (hoodevents.ts); this file stores, numbers and hands them on.
// A step inherits whose work it is (scope, machine, run) from the sentence or move it happened inside.
import { AsyncLocalStorage } from 'node:async_hooks';
import { HOOD_CAP, HOOD_PAGE, callFailed, makeHoodEvent } from '@sandpit/core';
import type { HoodEvent, HoodInput, OpsLimiter } from '@sandpit/core';
import type { SpriteDriver } from '@sandpit/drivers';
import type { Db } from './db.js';

export interface EventCtx { scope: string; sprite: string; run: number; dotId: number | null }

export interface Events {
  /** Writes one event. Never throws; null when it could not be written. */
  emit(input: HoodInput): HoodEvent | null;
  since(id: number, limit?: number, newest?: boolean): HoodEvent[];
  ofRun(run: number): HoodEvent[];
  count(): number;
  subscribe(fn: (ev: HoodEvent) => void): () => void;
  /** Runs work as one run of a scope on a machine. Inside a run that is already going, the work joins it. */
  within<T>(who: { scope: string; sprite: string }, work: () => Promise<T>): Promise<T>;
  /** The run the caller is inside, if any. */
  ctx(): EventCtx | undefined;
  /** Names the dot the run is making, so later steps carry it. */
  setDot(dotId: number): void;
  /** Runs work and writes one event with how long it took. `after` adds what the result says. */
  timed<T>(input: HoodInput, work: () => Promise<T>, after?: (result: T) => Partial<HoodInput>): Promise<T>;
}

const store = new AsyncLocalStorage<EventCtx>();

export function createEvents(db: Db, now: () => string): Events {
  const listeners = new Set<(ev: HoodEvent) => void>();
  const events: Events = {
    emit(input) {
      try {
        const ctx = store.getStore();
        const made = makeHoodEvent({
          ...input,
          scope: input.scope ?? ctx?.scope ?? 'line',
          sprite: input.sprite ?? ctx?.sprite ?? '',
          run: input.run ?? ctx?.run ?? null,
          dotId: input.dotId ?? ctx?.dotId ?? null,
        }, now());
        if (!made) return null;
        const ev = db.insertEvent(made, HOOD_CAP);
        for (const fn of listeners) { try { fn(ev); } catch { /* a reader that failed does not stop the Line */ } }
        return ev;
      } catch {
        return null;
      }
    },
    since: (id, limit = HOOD_PAGE, newest = false) => db.eventsSince(Math.max(0, Math.floor(id)), Math.min(HOOD_PAGE, Math.max(1, Math.floor(limit))), newest),
    ofRun: (run) => db.eventsOfRun(run),
    count: () => db.eventCount(),
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    within(who, work) {
      if (store.getStore()) return work();
      const run = db.tx(() => {
        const next = Number(db.kvGet('hood.run') ?? '0') + 1;
        db.kvSet('hood.run', String(next));
        return next;
      });
      return store.run({ scope: who.scope, sprite: who.sprite, run, dotId: null }, work);
    },
    ctx: () => store.getStore(),
    setDot(dotId) {
      const ctx = store.getStore();
      if (ctx) ctx.dotId = dotId;
    },
    async timed(input, work, after) {
      const t0 = Date.now();
      try {
        const result = await work();
        events.emit({ ...input, ms: Date.now() - t0, ...(after ? after(result) : {}) });
        return result;
      } catch (err) {
        events.emit({ ...input, ms: Date.now() - t0, ok: false });
        throw err;
      }
    },
  };
  return events;
}

/** A wait this long for a free slot is written to the feed. */
const WAIT_SEEN_MS = 250;

/** The ops limiter, with every wait for a free slot written to the feed. The counts stay the limiter's own. */
export function watchLimiter(inner: OpsLimiter, events: Events): OpsLimiter {
  return {
    run(kind, fn) {
      const t0 = Date.now();
      return inner.run(kind, () => {
        const waited = Date.now() - t0;
        if (waited >= WAIT_SEEN_MS) events.emit({ kind: 'limiter-wait', ms: waited, text: `Waited for a free slot before a ${kind}.`, data: { op: kind } });
        return fn();
      });
    },
    waitMs: () => inner.waitMs(),
    room: (spare, stopped) => inner.room(spare, stopped),
    stats: () => inner.stats(),
  };
}

type Told = (args: unknown[]) => { kind: string; sprite: string; text: string; data?: Record<string, unknown> };
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const WATCHED: Record<string, Told> = {
  checkpoint: (a) => ({ kind: 'save', sprite: str(a[0]), text: `Saved the whole machine as ${str(a[1])}.`, data: { save: str(a[1]) } }),
  restore: (a) => ({ kind: 'restore', sprite: str(a[0]), text: `Put the machine back to the save ${str(a[1])}.`, data: { save: str(a[1]) } }),
  fork: (a) => ({ kind: 'fork', sprite: str(a[0]), text: `Copied the machine at ${str(a[1])} to ${str(a[2])}.`, data: { save: str(a[1]), to: str(a[2]) } }),
  start: (a) => ({ kind: 'wake', sprite: str(a[0]), text: 'Asked the machine to start.' }),
  stop: (a) => ({ kind: 'sleep', sprite: str(a[0]), text: 'Asked the machine to stop.' }),
  create: (a) => ({ kind: 'machine', sprite: str(a[0]), text: 'Made a new machine.', data: { op: 'create' } }),
  destroy: (a) => ({ kind: 'machine', sprite: str(a[0]), text: 'Removed a machine.', data: { op: 'destroy' } }),
};

/** A machine sleeps after 30 seconds idle, so an ask to start inside that time changes nothing and is not shown again. */
export const WAKE_QUIET_MS = 30_000;

/** The driver, with each save, restore, copy, start, stop, make and remove written to the feed with its time. */
export function watchDriver(driver: SpriteDriver, events: Events): SpriteDriver {
  // Each page load asks an awake machine to start again. One ask a machine is shown for each quiet spell.
  const askedAt = new Map<string, number>();
  const repeat = (kind: string, sprite: string, at: number): boolean => {
    if (kind !== 'wake') { askedAt.delete(sprite); return false; }
    const last = askedAt.get(sprite);
    askedAt.set(sprite, at);
    return last !== undefined && at - last < WAKE_QUIET_MS;
  };
  return new Proxy(driver, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      const told = typeof prop === 'string' ? WATCHED[prop] : undefined;
      if (typeof value !== 'function' || !told) return value;
      return (...args: unknown[]) => {
        const t0 = Date.now();
        const what = told(args);
        const again = repeat(what.kind, what.sprite, t0);
        const done = (ok: boolean): void => { if (again && ok) return; events.emit({ ...what, ms: Date.now() - t0, ok, data: { ...(what.data ?? {}), where: target.where } }); };
        let result: unknown;
        try { result = (value as (...a: unknown[]) => unknown).apply(target, args); } catch (err) { done(false); throw err; }
        if (result instanceof Promise) return result.then((v: unknown) => { done(true); return v; }, (err: unknown) => { done(false); throw err; });
        done(true);
        return result;
      };
    },
  });
}

/** One connector call as an event. The call is counted once, in the `calls` table; this is the same call in the feed. */
export function callEvent(events: Events, call: { provider: string; op: string; status: number; ms: number; standIn: boolean }): void {
  events.emit({
    kind: 'call', ms: call.ms, ok: !callFailed(call.status),
    text: `${call.provider} ${call.op} answered ${call.status}${call.standIn ? ' (stand-in)' : ''}.`,
    data: { provider: call.provider, op: call.op, status: call.status, standIn: call.standIn },
  });
}
