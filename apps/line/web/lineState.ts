// Small pure helpers for the line and the castle.
import type { DotView, LineView } from './api';

export type CastleState = 'standing' | 'falling' | 'fallen' | 'rebuilding';

/** `falling` when the current version goes from working to broken, `rebuilding` the other way, else the steady state. */
export function castleState(prevWorking: boolean, nextWorking: boolean): CastleState {
  if (prevWorking && !nextWorking) return 'falling';
  if (!prevWorking && nextWorking) return 'rebuilding';
  return nextWorking ? 'standing' : 'fallen';
}

export const FALL_MS = 900;
export const REBUILD_MS = 1000;

export function isWorking(line: LineView | null): boolean {
  if (!line) return true;
  if (line.fallen) return false;
  const cur = line.dots.find((d) => d.isCurrent);
  return cur ? cur.works : true;
}

export function dotName(d: DotView): string {
  const parts = [`Version ${d.seq}.`, `${d.sentence || 'start'}.`, d.works ? 'Works.' : 'Broken.'];
  if (d.folderVersion != null) parts.push('In your folder.');
  if (d.isCurrent) parts.push('You are here.');
  return parts.join(' ');
}

export function lastWorkingBefore(dots: DotView[], current: DotView | undefined, fallen: boolean): DotView | undefined {
  if (!current) return [...dots].reverse().find((d) => d.works);
  // After a wreck the current dot itself is the last one that worked.
  if (fallen && current.works) return current;
  return [...dots].reverse().find((d) => d.works && d.seq < current.seq);
}

export function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  if (days === 0) return `today, ${time}`;
  if (days > 0 && days < 7) return `${d.toLocaleDateString([], { weekday: 'long' })}, ${time}`;
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

export function day(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });
}

export interface Count { key: string; n: number; href: string; standIn: boolean }

/** The counts strip, from the contract's eight counts or, when the server sends its older shape, from the dots themselves. */
export function countsOf(line: LineView | null, guest: boolean): Count[] {
  if (!line) return [];
  const c = (line.counts ?? {}) as Record<string, unknown>;
  const laptop = String(line.where ?? '').includes('stand-in');
  const si = new Set(line.standIns ?? []);
  const calls = Array.isArray(c.calls) ? (c.calls as { provider: string; calls: number }[]) : [];
  const callsOf = (...names: string[]): number | undefined => {
    const rows = calls.filter((r) => names.includes(r.provider));
    return rows.length ? rows.reduce((s, r) => s + r.calls, 0) : undefined;
  };
  const num = (k: string): number | undefined => (typeof c[k] === 'number' ? (c[k] as number) : undefined);
  const dots = line.dots ?? [];
  const out: Count[] = [];
  const add = (key: string, n: number | undefined, href: string, standIn: boolean): void => { if (n !== undefined) out.push({ key, n, href, standIn }); };
  if (!guest) add('heard', num('heard') ?? callsOf('deepgram', 'hearing') ?? (calls.length || num('dots') !== undefined ? 0 : undefined), '/proof#hearing', si.has('hearing'));
  add('built', num('built') ?? dots.filter((d) => d.kind !== 'start').length, '#line', laptop);
  add('saved', num('saved') ?? dots.filter((d) => d.scope === 'machine').length, '#line', laptop);
  add('wentBack', num('wentBack') ?? num('moves'), '/acts', laptop);
  add('remembered', num('remembered'), '/proof#memory', si.has('memory'));
  add('filed', num('filed') ?? dots.filter((d) => d.folderVersion != null).length, '#folder', si.has('folder'));
  if (!guest) {
    add('asked', num('asked'), '/acts', false);
    add('saidNo', num('saidNo'), '/acts', false);
  }
  return out;
}
