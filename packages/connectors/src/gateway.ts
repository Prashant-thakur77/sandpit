// The one place a partner call leaves this package. Gateway calls carry no Authorization
// header (the gateway knows the calling Sprite); direct calls add the provider's auth
// header from a key the caller passes in. Nothing here reads the environment.
import {
  fixtureKey,
  readFixture,
  sha256Hex,
  silentWav,
  writeFixture,
  type Fixture,
  type Recorder,
} from './replay.js';
import type { OnCall } from './types.js';

export type Provider = 'anthropic' | 'deepgram' | 'pinecone' | 'box';

export const DEFAULT_GATEWAY = 'http://sprite.internal/v1/gateway';

export interface FetchLikeInit {
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
}
export interface FetchLikeResponse {
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}
export type FetchLike = (url: string, init: FetchLikeInit) => Promise<FetchLikeResponse>;

export interface CallInit {
  /** Short name of the operation, written to the calls table. */
  op: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  /** One retry on 429, 5xx, a timeout or a network error. Default true. */
  retry?: boolean;
  /** Wait before the retry. Default 400 ms. */
  retryMs?: number;
  /** The answer is bytes (speech, a download): recorded as length and sha256 only. */
  binary?: boolean;
  /** Bytes replay returns for a binary answer. Default: a short silent WAV. */
  standInBytes?: Uint8Array;
  /** Added to the fixture key for calls whose body is binary and so is not hashed. */
  keyExtra?: string;
}

export interface FetchEnv {
  /** Gateway base. Default http://sprite.internal/v1/gateway. */
  base?: string;
  fetch?: FetchLike;
  onCall?: OnCall;
  recorder?: Recorder;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface ConnectorResponse {
  status: number;
  contentType: string;
  /** Parsed body when it is JSON, otherwise undefined. */
  json: unknown;
  bytes: Uint8Array;
  replayed: boolean;
}

export type ConnectorErrorKind = 'http' | 'network' | 'timeout';

export class ConnectorError extends Error {
  readonly provider: string;
  readonly op: string;
  /** HTTP status, or 0 when no answer arrived. */
  readonly status: number;
  /** The answer body, cut to 300 characters. */
  readonly body: string;
  readonly kind: ConnectorErrorKind;
  /** Parsed answer body when it was JSON. Not part of the message. */
  readonly json: unknown;
  constructor(provider: string, op: string, status: number, body: string, kind: ConnectorErrorKind, json?: unknown) {
    super(kind === 'http' ? `${provider} ${op} answered ${status}` : `${provider} ${op} ${kind === 'timeout' ? 'timed out' : 'did not connect'}`);
    this.name = 'ConnectorError';
    this.provider = provider;
    this.op = op;
    this.status = status;
    this.body = trimBody(body);
    this.kind = kind;
    this.json = json;
  }
}

export function trimBody(body: string, max = 300): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

const AUTH_HEADERS = new Set(['authorization', 'x-api-key', 'api-key', 'proxy-authorization']);
const BINARY_TYPES = /^(audio|video|image)\/|^application\/(octet-stream|gzip|zip|x-tar)/i;

const defaultFetch: FetchLike = (url, init) => fetch(url, init as RequestInit);
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `${base}/${provider}/${connectionId}/${path}` */
export function gatewayUrl(base: string, provider: string, connectionId: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${provider}/${connectionId}/${path.replace(/^\/+/, '')}`;
}

/**
 * A call through the connector gateway. No Authorization header is sent, and any auth
 * header in init.headers is dropped.
 */
export function gatewayFetch(
  provider: Provider,
  connectionId: string,
  path: string,
  init: CallInit,
  env: FetchEnv = {},
): Promise<ConnectorResponse> {
  const url = gatewayUrl(env.base ?? DEFAULT_GATEWAY, provider, connectionId, path);
  return perform(provider, path, url, {}, init, env);
}

export interface DirectAuth {
  /** The provider key or token, passed in by the caller. */
  key: string;
  /** Pinecone only: the index host, with or without https://. */
  host?: string;
}

/** Where a direct call goes and which header carries the key. */
export function directTarget(provider: Provider, auth: DirectAuth, path: string): { url: string; headers: Record<string, string> } {
  const p = path.replace(/^\/+/, '');
  switch (provider) {
    case 'anthropic':
      return { url: `https://api.anthropic.com/${p}`, headers: { 'x-api-key': auth.key } };
    case 'deepgram':
      return { url: `https://api.deepgram.com/${p}`, headers: { authorization: `Token ${auth.key}` } };
    case 'pinecone': {
      const host = (auth.host ?? '').replace(/\/+$/, '');
      if (!host) throw new ConnectorError('pinecone', 'direct', 0, 'no index host', 'network');
      return { url: `${/^https?:\/\//.test(host) ? host : `https://${host}`}/${p}`, headers: { 'api-key': auth.key } };
    }
    case 'box': {
      const headers = { authorization: `Bearer ${auth.key}` };
      const bare = p.replace(/^2\.0\//, '');
      if (bare.startsWith('upload/')) return { url: `https://upload.box.com/api/2.0/${bare.slice('upload/'.length)}`, headers };
      return { url: `https://api.box.com/2.0/${bare}`, headers };
    }
  }
}

/** A call straight to the provider (laptop development only). */
export function directFetch(
  provider: Provider,
  auth: DirectAuth,
  path: string,
  init: CallInit,
  env: FetchEnv = {},
): Promise<ConnectorResponse> {
  const target = directTarget(provider, auth, path);
  return perform(provider, path, target.url, target.headers, init, env);
}

/** A call answered from the fixtures dir only. A miss throws ReplayMiss. */
export function replayFetch(provider: Provider, path: string, init: CallInit, env: FetchEnv): Promise<ConnectorResponse> {
  return perform(provider, path, '', {}, init, env);
}

/** A provider-bound call: what each connector is given. */
export type Transport = (path: string, init: CallInit) => Promise<ConnectorResponse>;

async function perform(
  provider: Provider,
  path: string,
  url: string,
  authHeaders: Record<string, string>,
  init: CallInit,
  env: FetchEnv,
): Promise<ConnectorResponse> {
  const now = env.now ?? Date.now;
  const method = (init.method ?? 'GET').toUpperCase();
  const recorder = env.recorder;
  const key = recorder ? fixtureKey(provider, method, path, init.body, init.keyExtra) : '';

  if (recorder?.mode === 'replay') {
    const started = now();
    const fixture = readFixture(recorder.dir, provider, init.op, key);
    const res = fromFixture(fixture, init);
    env.onCall?.({ provider, op: init.op, status: res.status, ms: now() - started, standIn: true });
    return finish(provider, init.op, res);
  }

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(init.headers ?? {})) {
    if (!AUTH_HEADERS.has(name.toLowerCase())) headers[name] = value;
  }
  Object.assign(headers, authHeaders);

  const doFetch = env.fetch ?? defaultFetch;
  const sleep = env.sleep ?? defaultSleep;
  const attempts = init.retry === false ? 1 : 2;
  const timeoutMs = init.timeoutMs ?? 30_000;
  let res: ConnectorResponse | undefined;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const started = now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let failure: ConnectorErrorKind | undefined;
    try {
      const raw = await doFetch(url, { method, headers, body: init.body, signal: controller.signal });
      const bytes = new Uint8Array(await raw.arrayBuffer());
      res = parseResponse(raw.status, raw.headers.get('content-type') ?? '', bytes, init);
    } catch {
      failure = controller.signal.aborted ? 'timeout' : 'network';
    } finally {
      clearTimeout(timer);
    }
    const status = failure ? 0 : (res as ConnectorResponse).status;
    env.onCall?.({ provider, op: init.op, status, ms: now() - started, standIn: false });
    const retriable = failure !== undefined || status === 429 || status >= 500;
    if (retriable && attempt < attempts) {
      await sleep(init.retryMs ?? 400);
      continue;
    }
    if (failure) throw new ConnectorError(provider, init.op, 0, '', failure);
    break;
  }
  const out = res as ConnectorResponse;
  if (recorder?.mode === 'record') writeFixture(recorder.dir, key, toFixture(provider, method, init, out));
  return finish(provider, init.op, out);
}

function finish(provider: string, op: string, res: ConnectorResponse): ConnectorResponse {
  if (res.status >= 200 && res.status < 300) return res;
  const body = res.json !== undefined ? JSON.stringify(res.json) : isBinaryType(res.contentType) ? '' : new TextDecoder().decode(res.bytes);
  throw new ConnectorError(provider, op, res.status, body, 'http', res.json);
}

function isBinaryType(contentType: string): boolean {
  return BINARY_TYPES.test(contentType.trim());
}

function parseResponse(status: number, contentType: string, bytes: Uint8Array, init: CallInit): ConnectorResponse {
  let json: unknown;
  const ok = status >= 200 && status < 300;
  const treatAsBinary = isBinaryType(contentType) || (init.binary === true && ok && !/json/i.test(contentType));
  if (!treatAsBinary && bytes.length > 0) {
    const text = new TextDecoder().decode(bytes);
    if (/json/i.test(contentType) || /^\s*[[{]/.test(text)) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
  }
  return { status, contentType, json, bytes, replayed: false };
}

function toFixture(provider: string, method: string, init: CallInit, res: ConnectorResponse): Fixture {
  const fixture: Fixture = { provider, op: init.op, method, status: res.status, contentType: res.contentType };
  const ok = res.status >= 200 && res.status < 300;
  if (res.json !== undefined && !(init.binary === true && ok)) {
    fixture.json = res.json;
  } else if (isBinaryType(res.contentType) || (init.binary === true && ok)) {
    fixture.binary = { length: res.bytes.length, sha256: sha256Hex(res.bytes) };
  } else if (res.bytes.length > 0) {
    fixture.text = trimBody(new TextDecoder().decode(res.bytes));
  }
  return fixture;
}

function fromFixture(fixture: Fixture, init: CallInit): ConnectorResponse {
  if (fixture.binary) {
    const useWav = init.standInBytes === undefined;
    return {
      status: fixture.status,
      contentType: useWav ? 'audio/wav' : fixture.contentType,
      json: undefined,
      bytes: init.standInBytes ?? silentWav(),
      replayed: true,
    };
  }
  const bytes =
    fixture.json !== undefined
      ? new TextEncoder().encode(JSON.stringify(fixture.json))
      : new TextEncoder().encode(fixture.text ?? '');
  return { status: fixture.status, contentType: fixture.contentType, json: fixture.json, bytes, replayed: true };
}
