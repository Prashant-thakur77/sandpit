// Rolling-window rate limiter for platform operations.
// The platform allows 30 checkpoint, restore and fork operations a minute.
// This limiter lets at most `max` of them start in any window of `windowMs`.
// Callers that arrive when the window is full wait their turn; they never fail.

export type OpKind = 'checkpoint' | 'restore' | 'fork';

export interface OpsLimiterOptions {
  /** Most operations that may start inside one window. Default 25. */
  max?: number;
  /** Window length in milliseconds. Default 60000. */
  windowMs?: number;
  /** Clock, in milliseconds. Default Date.now. */
  now?: () => number;
  /** Waits the given number of milliseconds. Default uses setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

export interface OpsStats {
  /** Operations started since the limiter was made. */
  started: number;
  /** Operations that had to wait before starting. */
  waited: number;
  /** Total time spent waiting, in milliseconds. */
  waitedMs: number;
  /** Operations started inside the current window. */
  inWindow: number;
  /** Operations waiting for a slot right now. */
  queued: number;
  byKind: Record<OpKind, number>;
  max: number;
  windowMs: number;
}

export interface OpsLimiter {
  /** Waits for a free slot in the window, then runs `fn` and returns its result. */
  run<T>(kind: OpKind, fn: () => Promise<T>): Promise<T>;
  /** How long a caller that arrives now would wait before it starts, in milliseconds. 0 when there is room. */
  waitMs(): number;
  /**
   * Resolves once an operation could start at once and still leave `spare` slots of the window free.
   * Work nobody is waiting on (making guest machines ahead of time) asks this before each operation,
   * so a child's change never queues behind it. Rejects when `stopped` says so.
   */
  room(spare: number, stopped?: () => boolean): Promise<void>;
  stats(): OpsStats;
}

/** A wait longer than this is told to the child as a step, so the page is never blank. */
export const RATE_WAIT_TELL_MS = 2000;

/**
 * Slots of every window that making guest machines leaves free: three changes a minute.
 * A cold start needs 18 (the golden save, 15 for the first fork, 2 for the twin), which fits in the other 19.
 */
export const GUEST_PREP_SPARE = 6;

/** Whether a wait for a save is long enough to say so. */
export function tellRateWait(waitMs: number): boolean {
  return waitMs > RATE_WAIT_TELL_MS;
}

export function createOpsLimiter(options: OpsLimiterOptions = {}): OpsLimiter {
  const max = options.max ?? 25;
  const windowMs = options.windowMs ?? 60000;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  if (!Number.isInteger(max) || max < 1) throw new Error('ops limiter: max must be a whole number of 1 or more');
  if (!(windowMs > 0)) throw new Error('ops limiter: windowMs must be more than 0');

  // Start times of the operations inside the current window, oldest first.
  let starts: number[] = [];
  // Admissions are chained so waiting callers start in the order they arrived.
  let gate: Promise<void> = Promise.resolve();
  let started = 0;
  let waited = 0;
  let waitedMs = 0;
  let queued = 0;
  const byKind: Record<OpKind, number> = { checkpoint: 0, restore: 0, fork: 0 };

  function prune(at: number): void {
    starts = starts.filter((t) => at - t < windowMs);
  }

  async function admit(kind: OpKind): Promise<void> {
    const arrived = now();
    let didWait = false;
    for (;;) {
      const at = now();
      prune(at);
      if (starts.length < max) {
        starts.push(at);
        started += 1;
        byKind[kind] += 1;
        if (didWait) {
          waited += 1;
          waitedMs += Math.max(0, at - arrived);
        }
        return;
      }
      didWait = true;
      const oldest = starts[0] ?? at;
      await sleep(Math.max(1, oldest + windowMs - at));
    }
  }

  return {
    run<T>(kind: OpKind, fn: () => Promise<T>): Promise<T> {
      queued += 1;
      const turn = gate.then(() => admit(kind));
      // A failed admission must not block the callers behind it.
      gate = turn.then(
        () => undefined,
        () => undefined,
      );
      return turn
        .finally(() => {
          queued -= 1;
        })
        .then(fn);
    },
    waitMs(): number {
      const at = now();
      prune(at);
      // Everyone already waiting goes first.
      const over = starts.length + queued + 1 - max;
      if (over <= 0) return 0;
      const frees = starts[Math.min(over, starts.length) - 1];
      if (frees === undefined) return windowMs;
      return Math.max(1, frees + windowMs - at) + (over > starts.length ? windowMs : 0);
    },
    async room(spare: number, stopped?: () => boolean): Promise<void> {
      const keep = Math.min(Math.max(0, Math.floor(spare)), max - 1);
      for (;;) {
        if (stopped?.()) throw new Error('ops limiter: stopped');
        const at = now();
        prune(at);
        if (starts.length + queued + 1 <= max - keep) return;
        const oldest = starts[0];
        // Short naps, so a stop is seen soon.
        await sleep(Math.min(250, oldest === undefined ? 50 : Math.max(1, oldest + windowMs - at)));
      }
    },
    stats(): OpsStats {
      prune(now());
      return { started, waited, waitedMs, inWindow: starts.length, queued, byKind: { ...byKind }, max, windowMs };
    },
  };
}
