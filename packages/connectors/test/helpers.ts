import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CallRecord, FetchLike } from '../src/index.js';

export interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
}
export interface Reply {
  status?: number;
  json?: unknown;
  bytes?: Uint8Array;
  text?: string;
  contentType?: string;
  /** Never answer; reject when the caller aborts. */
  hang?: boolean;
  /** Reject at once, as a network failure would. */
  fail?: boolean;
}

/** A fetch that records every request and answers from a handler. No network. */
export function fakeFetch(handler: (req: Seen, n: number) => Reply) {
  const seen: Seen[] = [];
  const fetch: FetchLike = async (url, init) => {
    const req: Seen = { url, method: init.method, headers: { ...init.headers }, body: init.body };
    seen.push(req);
    const reply = handler(req, seen.length);
    if (reply.fail) throw new TypeError('fetch failed');
    if (reply.hang) {
      await new Promise<void>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    const bytes =
      reply.bytes ??
      new TextEncoder().encode(reply.json !== undefined ? JSON.stringify(reply.json) : (reply.text ?? ''));
    const contentType = reply.contentType ?? (reply.json !== undefined ? 'application/json' : reply.bytes ? 'application/octet-stream' : 'text/plain');
    return {
      status: reply.status ?? 200,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    };
  };
  return { fetch, seen };
}

export function calls() {
  const list: CallRecord[] = [];
  return { list, onCall: (c: CallRecord) => void list.push(c) };
}

export const noSleep = async () => {};

export function tempDir(prefix = 'sandpit-connectors-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function allFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...allFiles(full));
    else out.push(full);
  }
  return out;
}

/** True when any file under dir holds the needle bytes. */
export function dirContains(dir: string, needle: Uint8Array): boolean {
  const n = Buffer.from(needle);
  return allFiles(dir).some((f) => readFileSync(f).includes(n));
}

export function headerNames(req: Seen): string[] {
  return Object.keys(req.headers).map((h) => h.toLowerCase());
}

export function bodyJson(req: Seen): unknown {
  return JSON.parse(typeof req.body === 'string' ? req.body : new TextDecoder().decode(req.body));
}

/** A clip of distinctive bytes standing in for recorded speech. */
export function fakeAudio(length = 512): Uint8Array {
  const a = new Uint8Array(length);
  for (let i = 0; i < length; i++) a[i] = (i * 37 + 11) % 251;
  a.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  return a;
}
