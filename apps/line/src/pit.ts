// The Line's client for one pit service. Every call names the Sprite; the driver gives the base URL.
import type { Budget, JsonPatch, PlaytestVerdict } from '@sandpit/core';
import type { SpriteDriver } from '@sandpit/drivers';

export class PitError extends Error {
  code: 'pit-unreachable' | 'pit-refused';
  status: number;
  constructor(code: 'pit-unreachable' | 'pit-refused', status: number, message: string) {
    super(message);
    this.name = 'PitError';
    this.code = code;
    this.status = status;
  }
}

export interface PitState { game: unknown; hasRules: boolean; head: string | null; files: { path: string; sha256: string }[] }
export interface PitHealth { ok: boolean; bootId: string; kit: string | null; game: string | null }
export interface ApplyAnswer { ok: boolean; errors?: string[]; code?: string; buildMs: number; commit?: string | null }
export interface BuildDone { type: 'done'; ok: boolean; turns: number; seconds: number; usd: number; summary: string; reason?: string; measured?: boolean }
/** What `POST /scripted` gave. `reached` is false when the pit service did not answer at all. */
export interface ScriptedAnswer { reached: boolean; ok: boolean; error?: string; steps: { code: number; stdout: string; stderr: string }[] }
export type BuildEvent = { type: 'step'; text: string } | { type: 'tool'; name: string; ms: number } | { type: 'blocked'; host: string } | BuildDone;

export interface Pit {
  url(sprite: string): string;
  health(sprite: string, timeoutMs?: number): Promise<PitHealth | null>;
  /** Polls `/health` until it answers ok, and with a boot id other than `notBoot` when that is given. */
  waitHealthy(sprite: string, opts?: { notBoot?: string; timeoutMs?: number }): Promise<PitHealth | null>;
  state(sprite: string): Promise<PitState>;
  apply(sprite: string, patch: JsonPatch, sentence: string, dotId: number): Promise<ApplyAnswer>;
  build(sprite: string, body: { sentence: string; dotId: number; budget: Budget; notebookWords: string[] }, onEvent: (ev: BuildEvent) => void): Promise<BuildDone>;
  playtest(sprite: string, keys?: unknown[]): Promise<PlaytestVerdict>;
  pack(sprite: string): Promise<Uint8Array | null>;
  getFile(sprite: string, path: string): Promise<Uint8Array | null>;
  putFile(sprite: string, path: string, bytes: Uint8Array): Promise<{ ok: boolean; error?: string }>;
  /** Asks the pit to run one of its fixed command lists by id. Never throws. */
  scripted(sprite: string, id: string, extra?: Record<string, unknown>, timeoutMs?: number): Promise<ScriptedAnswer>;
  gameIndex(sprite: string): Promise<number>;
  proxy(sprite: string, rest: string): Promise<Response>;
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function createPitClient(driver: SpriteDriver): Pit {
  function url(sprite: string): string {
    try {
      return driver.serviceUrl(sprite, 'pit');
    } catch {
      throw new PitError('pit-unreachable', 0, `the pit service of ${sprite} is not running`);
    }
  }
  async function call(sprite: string, path: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<Response> {
    const base = url(sprite);
    try {
      return await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new PitError('pit-unreachable', 0, `the pit service of ${sprite} did not answer ${path}`);
    }
  }
  const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  const pit: Pit = {
    url,
    async health(sprite, timeoutMs = 2000) {
      try {
        const res = await call(sprite, '/health', {}, timeoutMs);
        if (!res.ok) return null;
        return (await res.json()) as PitHealth;
      } catch {
        return null;
      }
    },
    async waitHealthy(sprite, opts = {}) {
      const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
      for (;;) {
        const h = await pit.health(sprite);
        if (h?.ok && (opts.notBoot === undefined || h.bootId !== opts.notBoot)) return h;
        if (Date.now() >= deadline) return null;
        await sleep(250);
      }
    },
    async state(sprite) {
      const res = await call(sprite, '/state');
      if (!res.ok) throw new PitError('pit-refused', res.status, 'the pit did not give its state');
      return (await res.json()) as PitState;
    },
    async apply(sprite, patch, sentence, dotId) {
      const res = await call(sprite, '/apply', json({ patch, sentence, dotId }));
      try {
        return (await res.json()) as ApplyAnswer;
      } catch {
        return { ok: false, errors: ['the pit gave no answer'], buildMs: 0 };
      }
    },
    async build(sprite, body, onEvent) {
      const failed: BuildDone = { type: 'done', ok: false, turns: 0, seconds: 0, usd: 0, summary: '', reason: 'model-failed' };
      const res = await call(sprite, '/build', json(body), (body.budget.seconds + 30) * 1000);
      if (!res.ok || !res.body) return failed;
      let done: BuildDone | null = null;
      const take = (part: string): void => {
        const line = part.trim();
        if (!line.startsWith('data: ')) return;
        try {
          const ev = JSON.parse(line.slice(6)) as BuildEvent;
          if (ev.type === 'done') done = ev;
          onEvent(ev);
        } catch { /* a broken line is skipped */ }
      };
      // Events are passed on as they arrive, so the child sees each step while it happens.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          let cut = buffer.indexOf('\n\n');
          while (cut >= 0) {
            take(buffer.slice(0, cut));
            buffer = buffer.slice(cut + 2);
            cut = buffer.indexOf('\n\n');
          }
        }
        take(buffer);
      } catch { /* a stream that stopped early has no done event */ }
      return done ?? failed;
    },
    async playtest(sprite, keys) {
      const res = await call(sprite, '/playtest', json(keys && keys.length > 0 ? { keys } : {}));
      if (!res.ok) throw new PitError('pit-refused', res.status, 'the pit did not run the play-test');
      return (await res.json()) as PlaytestVerdict;
    },
    async pack(sprite) {
      const res = await call(sprite, '/pack', { method: 'POST' });
      if (!res.ok) return null;
      return new Uint8Array(await res.arrayBuffer());
    },
    async getFile(sprite, path) {
      const res = await call(sprite, `/files?path=${encodeURIComponent(path)}`);
      if (!res.ok) return null;
      return new Uint8Array(await res.arrayBuffer());
    },
    async putFile(sprite, path, bytes) {
      const res = await call(sprite, `/files?path=${encodeURIComponent(path)}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes });
      try {
        return (await res.json()) as { ok: boolean; error?: string };
      } catch {
        return { ok: false, error: 'no-answer' };
      }
    },
    async scripted(sprite, id, extra = {}, timeoutMs = 90_000) {
      try {
        const res = await call(sprite, '/scripted', json({ ...extra, id }), timeoutMs);
        const body = (await res.json().catch(() => null)) as { ok?: unknown; error?: unknown; steps?: unknown } | null;
        const steps = Array.isArray(body?.steps) ? (body.steps as { code?: unknown; stdout?: unknown; stderr?: unknown }[]).map((s) => ({ code: typeof s.code === 'number' ? s.code : -1, stdout: String(s.stdout ?? ''), stderr: String(s.stderr ?? '') })) : [];
        return { reached: true, ok: res.ok && body?.ok === true, ...(typeof body?.error === 'string' ? { error: body.error } : {}), steps };
      } catch {
        return { reached: false, ok: false, steps: [] };
      }
    },
    async gameIndex(sprite) {
      try {
        const res = await call(sprite, '/game/index.html', {}, 5000);
        await res.arrayBuffer();
        return res.status;
      } catch {
        return 0;
      }
    },
    proxy(sprite, rest) {
      return call(sprite, `/game/${rest}`, {}, 15_000);
    },
  };
  return pit;
}
