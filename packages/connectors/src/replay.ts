// Record and replay of connector responses. A fixture holds the response only: never a
// request body, a request header, a key, or audio. Binary responses are stored as a length
// and a sha256, and replay hands back stand-in bytes.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export class ReplayMiss extends Error {
  readonly provider: string;
  readonly op: string;
  readonly key: string;
  constructor(provider: string, op: string, key: string) {
    super(`no recorded response for ${provider} ${op} (${key.slice(0, 12)})`);
    this.name = 'ReplayMiss';
    this.provider = provider;
    this.op = op;
    this.key = key;
  }
}

export interface Fixture {
  provider: string;
  op: string;
  method: string;
  status: number;
  contentType: string;
  json?: unknown;
  text?: string;
  binary?: { length: number; sha256: string };
}

export interface Recorder {
  readonly mode: 'record' | 'replay';
  readonly dir: string;
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** JSON with object keys sorted at every level, so equal bodies hash the same. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/**
 * Fixture key: sha256 of provider + method + path + canonical body. A binary body (audio,
 * an upload) is never hashed; such a call is keyed by provider, method and path, plus an
 * optional keyExtra the caller chooses (for example the upload's file name).
 */
export function fixtureKey(
  provider: string,
  method: string,
  path: string,
  body: string | Uint8Array | undefined,
  keyExtra?: string,
): string {
  let canonical = '';
  if (typeof body === 'string') {
    try {
      canonical = canonicalJson(JSON.parse(body));
    } catch {
      canonical = body;
    }
  }
  return sha256Hex([provider, method.toUpperCase(), path, canonical, keyExtra ?? ''].join('\n'));
}

export function fixturePath(dir: string, provider: string, key: string): string {
  return join(dir, provider, `${key}.json`);
}

export function writeFixture(dir: string, key: string, fixture: Fixture): void {
  mkdirSync(join(dir, fixture.provider), { recursive: true });
  writeFileSync(fixturePath(dir, fixture.provider, key), `${JSON.stringify(fixture, null, 2)}\n`);
}

export function readFixture(dir: string, provider: string, op: string, key: string): Fixture {
  let text: string;
  try {
    text = readFileSync(fixturePath(dir, provider, key), 'utf8');
  } catch {
    throw new ReplayMiss(provider, op, key);
  }
  return JSON.parse(text) as Fixture;
}

/** A short silent clip (0.1 s, 8 kHz, 16-bit mono) that replay returns in place of speech. */
export function silentWav(): Uint8Array {
  const samples = 800;
  const dataBytes = samples * 2;
  const buf = new Uint8Array(44 + dataBytes);
  const view = new DataView(buf.buffer);
  const ascii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) buf[offset + i] = s.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  return buf;
}
