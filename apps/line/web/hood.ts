// The live feed for "Under the hood": the newest events, then a stream of new ones, with polling when the stream fails.
import { useEffect, useRef, useState } from 'react';
import { get } from './api';

export interface HoodEvent {
  id: number; at: string; kind: string; scope: string; sprite: string; dotId: number | null; run: number | null;
  phase: string; ms: number | null; ok: boolean; text: string; data: Record<string, string | number | boolean | null>;
}
export interface SaveRow { saveId: string | null; dotId: number | null; seq: number | null; sentence: string; note: string; flag: string | null }
export interface Machine { name: string; role: string; where: string; awake: string; bootId: string | null; working: boolean; saves: SaveRow[]; flags: number; dots: number }
export interface Bar { kind: string; label: string; ms: number; startMs: number; ok: boolean; slow: boolean; text: string }
export interface Waterfall { run: number; sentence: string; at: string; path: string | null; why: string; works: boolean | null; dotId: number | null; totalMs: number; bars: Bar[] }
export interface Budget { turns: number; seconds: number; usd: number }
export interface HoodView {
  viewer: 'me' | 'guest'; where: string; whereLabel: string;
  line: { version: string; driver: string; connectors: string; uptimeSeconds: number; dots: number; events: number; whereLabel: string; notebook?: { words: number; orders: number; parked: number } };
  machines: Machine[];
  ops: { used: number; limit: number; platformLimit: number; queued: number; waited: number; waitedMs: number; level: 'ok' | 'near' | 'full'; text: string };
  calls: { provider: string; calls: number; failures: number; medianMs: number; standIn: string }[];
  waterfall: Waterfall | null;
  spend: {
    viewer: string; perChange: Budget; last?: { dotId: number; sentence: string; cost: { usd: number | null; turns: number; seconds: number } | null } | null;
    todayUsd?: number; totalUsd?: number; guestUsd?: number; left?: { changes: number; wrecks: number; seconds: number; usd: number } | null;
  };
  groups: Record<string, string[]>; labels: Record<string, string>; cap: number;
}

/** Events held in the page. Older ones scroll away; the Line keeps more. */
export const FEED_KEEP = 400;
const POLL_MS = 3000;

function merge(have: HoodEvent[], more: HoodEvent[]): HoodEvent[] {
  if (more.length === 0) return have;
  const last = have.at(-1)?.id ?? 0;
  const fresh = more.filter((e) => e.id > last);
  return fresh.length === 0 ? have : [...have, ...fresh].slice(-FEED_KEEP);
}

/** The feed as it grows. `mode` says how it is kept fresh: a stream, or asking again every few seconds. */
export function useFeed(): { events: HoodEvent[]; mode: 'stream' | 'polling' | 'loading'; err: unknown } {
  const [events, setEvents] = useState<HoodEvent[]>([]);
  const [mode, setMode] = useState<'stream' | 'polling' | 'loading'>('loading');
  const [err, setErr] = useState<unknown>(null);
  const last = useRef(0);
  useEffect(() => {
    let live = true;
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    const add = (more: HoodEvent[]): void => {
      if (!live || more.length === 0) return;
      last.current = Math.max(last.current, more.at(-1)?.id ?? 0);
      setEvents((have) => merge(have, more));
    };
    const poll = (): void => {
      if (timer !== null || !live) return;
      setMode('polling');
      timer = setInterval(() => {
        get<{ events: HoodEvent[] }>(`/api/events?since=${last.current}`).then((r) => { setErr(null); add(r.events); }, (e: unknown) => { if (live) setErr(e); });
      }, POLL_MS);
    };
    const stream = (): void => {
      if (typeof EventSource !== 'function') { poll(); return; }
      let failures = 0;
      source = new EventSource(`/api/events/stream?since=${last.current}`);
      source.onopen = () => { failures = 0; if (live) setMode('stream'); };
      source.onmessage = (m) => {
        try { add([JSON.parse(String(m.data)) as HoodEvent]); } catch { /* a broken event is skipped */ }
      };
      source.onerror = () => {
        failures += 1;
        // A stream that will not stay open is left, and the page asks again every few seconds.
        if (failures >= 3 || source?.readyState === 2) { source?.close(); source = null; poll(); }
      };
    };
    get<{ events: HoodEvent[] }>('/api/events').then((r) => { add(r.events); if (live) stream(); }, (e: unknown) => { if (live) { setErr(e); poll(); } });
    return () => { live = false; source?.close(); if (timer !== null) clearInterval(timer); };
  }, []);
  return { events, mode, err };
}

export function clock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

export function took(ms: number | null): string {
  if (ms === null) return '';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** The group of the page's filter a kind belongs to. */
export function groupOf(groups: Record<string, string[]>, kind: string): string {
  for (const [group, kinds] of Object.entries(groups)) if (kinds.includes(kind)) return group;
  return 'change';
}
