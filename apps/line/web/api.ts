// Calls to the Line. Every failure becomes child words; no raw error text reaches a page.
import { C } from './copy/child';

export interface DotView {
  id: number; seq: number; kind: string; sentence: string; summary: string; works: boolean; scope: 'machine' | 'files' | string;
  holder: string; createdAt: string; color: string; path: string | null; folderVersion: number | null; isCurrent: boolean; isAhead: boolean;
  checkpointId?: string; msTotal?: number;
}
export interface Verdict { works: boolean; reason: string; detail?: string; movedPx?: number; hashChanges?: number; ms?: number; checkedBuild?: boolean }
export interface Left { changes: number; wrecks: number; seconds: number; usd?: number }
export interface Offer { parkedId: number; sentence: string; nightDot: number; gameMovedOn?: boolean }
export interface LineView {
  game: { id: number; name: string; sprite?: string; alias?: string } | null;
  dots: DotView[]; current: number | null; ahead?: number[]; counts?: unknown; notebookHash?: string; where?: string; standIns?: string[];
  fallen?: boolean; pair?: { a: number; b: number | null; mode?: string } | null; busy?: string | null; verdict?: Verdict | null; left?: Left;
  offers?: Offer[]; opener?: string | { text: string } | null; waiting?: unknown; consent?: string;
}
export interface Receipt {
  moveId?: number; how?: string; fromDot?: number | null; toDot: number; sprite?: string; checkpointId?: string; restored?: boolean; switched?: boolean;
  bootBefore?: string; bootAfter?: string; bootChanged?: boolean; ms?: number; seconds?: number; notebookHashBefore?: string; notebookHashAfter?: string;
  notebookUnchanged?: boolean; kept?: string[]; scope?: string; verdict?: Verdict; where?: string; lines?: string[];
  twin?: { commands?: string; output?: string; verdict?: Verdict } | null;
}
export interface ReviewOption { label: string; say?: { text: string; as: string }; keep?: 'a' | 'b'; move?: { toDot: number; how: string }; sentence?: string }
export type SayEvent = { type: string } & Record<string, unknown>;

export class ApiError extends Error {
  constructor(public status: number, public code: string, public childText: string, public data: Record<string, unknown> = {}) { super(code); }
  /** The route answers "not built yet", or does not exist on this copy of the server. */
  get notReady(): boolean { return this.status === 501 || this.code === 'not-built-yet' || (this.status === 404 && this.code === 'not-found'); }
  get offline(): boolean { return this.status === 0; }
}

function net(up: boolean): void {
  try { window.dispatchEvent(new CustomEvent('sandpit-net', { detail: up })); } catch { /* no window */ }
}

async function fail(res: Response): Promise<ApiError> {
  let data: Record<string, unknown> = {};
  try { const v: unknown = await res.json(); if (v && typeof v === 'object') data = v as Record<string, unknown>; } catch { /* not JSON */ }
  const code = typeof data.error === 'string' ? data.error : `http-${res.status}`;
  const notReady = res.status === 501 || code === 'not-built-yet';
  const text = typeof data.childText === 'string' && data.childText !== '' ? data.childText : notReady ? C.notReady : C.loadError;
  return new ApiError(res.status, code, text, data);
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try { res = await fetch(path, { credentials: 'same-origin', ...init }); } catch { net(false); throw new ApiError(0, 'offline', C.offline); }
  net(true);
  if (!res.ok) throw await fail(res);
  return res;
}

async function json<T>(res: Response): Promise<T> {
  try { return (await res.json()) as T; } catch { throw new ApiError(res.status, 'not-json', C.loadError); }
}

export async function get<T>(path: string): Promise<T> { return json<T>(await send(path)); }

export async function post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  return json<T>(await send(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
}

/** Grown-up routes need this header on every POST. */
export const GROWN: Record<string, string> = { 'x-sandpit': '1' };

/** Sends a clip to be turned into words. The clip is held in memory just for this call. */
export async function hear(scope: string, clip: Blob): Promise<{ text: string; words: { word: string; confidence: number }[]; keytermsSent: string[]; ms: number; standIn: boolean }> {
  const res = await send(`/api/hear?scope=${encodeURIComponent(scope)}`, { method: 'POST', headers: { 'content-type': clip.type || 'audio/webm' }, body: clip });
  return json(res);
}

/** Asks for a line to be spoken. Null when speaking is a stand-in or not ready. */
export async function speak(scope: string, text: string): Promise<Blob | null> {
  try {
    const res = await send('/api/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope, text }) });
    if (res.status === 204) return null;
    const blob = await res.blob();
    return blob.size > 0 && blob.type.startsWith('audio/') ? blob : null;
  } catch { return null; }
}

/** `POST /api/say` as a stream of events. */
export async function sayStream(body: Record<string, unknown>, onEvent: (ev: SayEvent) => void): Promise<void> {
  const res = await send('/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const take = (part: string): void => {
    const data = part.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
    if (data === '') return;
    try { const ev: unknown = JSON.parse(data); if (ev && typeof ev === 'object' && typeof (ev as SayEvent).type === 'string') onEvent(ev as SayEvent); } catch { /* a broken event is skipped */ }
  };
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try { chunk = await reader.read(); } catch { throw new ApiError(0, 'offline', C.offline); }
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let cut = buffer.indexOf('\n\n');
    while (cut >= 0) { take(buffer.slice(0, cut)); buffer = buffer.slice(cut + 2); cut = buffer.indexOf('\n\n'); }
  }
  if (buffer.trim() !== '') take(buffer);
}

export function childText(err: unknown): string {
  return err instanceof ApiError ? err.childText : C.loadError;
}
