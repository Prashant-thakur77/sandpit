// The Notebook: what may be crossed out, when a crossed line is gone for good, and the sample for guests.
// Source: hackathon/specs/notebook.md sections 3, 4.3 and 4.7.
import { ORDERS } from './orders.js';
import type { ParkedStatus } from './types.js';

export const CROSS_TABLES = ['words', 'orders', 'parked', 'habits', 'games'] as const;
export type CrossTable = (typeof CROSS_TABLES)[number];
export const UNDO_MS = 10 * 60 * 1000;
export const OPENER_GAP_MS = 30 * 60 * 1000;

export function isCrossTable(table: unknown): table is CrossTable {
  return typeof table === 'string' && (CROSS_TABLES as readonly string[]).includes(table);
}

/** A crossed line may be brought back for 10 minutes. */
export function undoOk(crossedAt: string | null, now: string): boolean {
  return crossedAt !== null && Date.parse(now) - Date.parse(crossedAt) < UNDO_MS;
}

export function undoUntil(crossedAt: string): string {
  return new Date(Date.parse(crossedAt) + UNDO_MS).toISOString();
}

export interface PurgeInput {
  words: readonly { word: string; crossedAt: string | null }[];
  orders: readonly { id: number; crossedAt: string | null }[];
  parked: readonly { id: number; status: string; nightDot: number | null; crossedAt: string | null }[];
}

export interface PurgePlan { words: string[]; orders: number[]; parkedDelete: number[]; parkedBlank: number[] }

/** Rows crossed out more than 10 minutes ago. A crossed idea whose night dot exists is blanked and kept. */
export function purgePlan(input: PurgeInput, now: string): PurgePlan {
  const due = (at: string | null): boolean => at !== null && Date.parse(now) - Date.parse(at) >= UNDO_MS;
  const gone = input.parked.filter((p) => p.status === 'crossed' && due(p.crossedAt));
  return {
    words: input.words.filter((w) => due(w.crossedAt)).map((w) => w.word),
    orders: input.orders.filter((o) => due(o.crossedAt)).map((o) => o.id),
    parkedDelete: gone.filter((p) => p.nightDot === null).map((p) => p.id),
    parkedBlank: gone.filter((p) => p.nightDot !== null).map((p) => p.id),
  };
}

const PARKED_WORDS: Readonly<Record<ParkedStatus, string>> = {
  waiting: 'waiting', tried: 'I tried it', kept: 'you kept it', binned: 'you binned it', crossed: 'crossed out',
};

export function parkedLabel(status: ParkedStatus): string {
  return PARKED_WORDS[status];
}

/** What an order means, for its line in the Notebook. */
export function orderMeaning(key: string): string {
  return ORDERS.find((o) => o.key === key)?.meaning ?? '';
}

/** Should the page get a new opener? Yes when no sentence came for 30 minutes and none was made since. */
export function openerDue(lastSentenceAt: string | null, lastOpenerAt: string | null, now: string): boolean {
  const t = Date.parse(now);
  if (lastOpenerAt !== null && t - Date.parse(lastOpenerAt) < OPENER_GAP_MS) return false;
  if (lastSentenceAt !== null && t - Date.parse(lastSentenceAt) < OPENER_GAP_MS) return false;
  return true;
}

export const NOTEBOOK_SAMPLE_BANNER = 'Sample Notebook. Made up for this page. No child wrote it.';

/** The sample Notebook shown to guests. Nothing in it comes from a child. */
export function sampleNotebook(): {
  words: { word: string; source: 'sample'; createdAt: string; crossedAt: null }[];
  orders: { id: number; key: string; said: string; meaning: string; used: number; actIds: number[]; createdAt: string }[];
  parked: { id: number; sentence: string; status: 'waiting'; createdAt: string; nightDot: null }[];
} {
  const at = '2026-12-28T16:00:00.000Z';
  return {
    words: ['Zorp', 'Flibbet', 'Catzilla'].map((word) => ({ word, source: 'sample' as const, createdAt: at, crossedAt: null })),
    orders: [{ id: 0, key: 'go-back-when-broken', said: 'when it breaks, go back for me', meaning: orderMeaning('go-back-when-broken'), used: 0, actIds: [], createdAt: at }],
    parked: [
      { id: 0, sentence: 'add a dragon', status: 'waiting', createdAt: at, nightDot: null },
      { id: 1, sentence: 'make it snow', status: 'waiting', createdAt: at, nightDot: null },
    ],
  };
}

/** The "Notebook stays" panel, from the newest move that restored. */
export function staysView(move: { id: number; notebookBefore: string | null; notebookAfter: string | null } | null): { before: string; after: string; same: boolean; pitNotebookFiles: 0; moveId: number } | null {
  if (!move || move.notebookBefore === null || move.notebookAfter === null) return null;
  const short = (h: string): string => h.replace(/^sha256:/u, '').slice(0, 8);
  return { before: short(move.notebookBefore), after: short(move.notebookAfter), same: move.notebookBefore === move.notebookAfter, pitNotebookFiles: 0, moveId: move.id };
}
