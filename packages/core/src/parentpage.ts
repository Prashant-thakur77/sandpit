// The grown-up page: the setup steps, the consent record, spend by day and the delete checklist.
// Source: hackathon/specs/grown-ups.md sections 2.1, 2.3, 2.6 and 3. Plain code; no model has a part.
import { createHash } from 'node:crypto';
import { CONSENT_DATA } from './data.js';
import type { ApprovalRow } from './types.js';

export const SETUP_STATES = ['code', 'passphrase', 'connections', 'consent', 'making', 'done'] as const;
export type SetupState = (typeof SETUP_STATES)[number];
export const SETUP_CODE_MS = 24 * 60 * 60 * 1000;

export function isSetupState(v: unknown): v is SetupState {
  return typeof v === 'string' && (SETUP_STATES as readonly string[]).includes(v);
}

/** The state after a wizard step is done. A step that does not belong to the state changes nothing. */
export function nextSetup(state: SetupState, step: string): SetupState {
  const at = SETUP_STATES.indexOf(state);
  return state !== 'done' && step === state ? (SETUP_STATES[at + 1] ?? 'done') : state;
}

/** A setup code is good once, and for 24 hours. */
export function setupCodeLive(stored: { expiresAt: string; used: boolean } | null, now: string): boolean {
  return stored !== null && !stored.used && Date.parse(now) < Date.parse(stored.expiresAt);
}

export const CONSENT_VERSION: number = CONSENT_DATA.version;
export const CONSENT_TEXT: readonly string[] = CONSENT_DATA.text;
export const CONSENT_BOXES: readonly string[] = CONSENT_DATA.boxes;
export const CONSENT_SHA256: string = createHash('sha256').update(CONSENT_DATA.text.join('\n'), 'utf8').digest('hex');

/** The newest consent row. Sandpit runs for the child when it says yes. */
export function consentOf(approvals: readonly ApprovalRow[]): { decision: 'yes' | 'no' | null; at: string | null } {
  const row = [...approvals].filter((a) => a.kind === 'consent').sort((a, b) => b.id - a.id)[0];
  return row ? { decision: row.decision, at: row.decidedAt ?? row.raisedAt } : { decision: null, at: null };
}

/**
 * May the child's sentences be processed? Yes until a parent has said no: a Line that was never
 * set up through the wizard (a laptop run, the offline demo) has no consent row at all.
 */
export function consentAllows(approvals: readonly ApprovalRow[]): boolean {
  return consentOf(approvals).decision !== 'no';
}

export interface SpendDay { date: string; childUsd: number; guestUsd: number; changes: number }

/** Model spend by day for the last `days` days, oldest day earliest, from the dots. */
export function spendByDay(dots: readonly { createdAt: string; usd: number; guest: boolean }[], now: string, days = 14): SpendDay[] {
  const end = Date.parse(now);
  const byDate = new Map<string, SpendDay>();
  for (const d of dots) {
    const t = Date.parse(d.createdAt);
    if (!Number.isFinite(t) || t > end || end - t >= days * 86400000) continue;
    const date = d.createdAt.slice(0, 10);
    const row = byDate.get(date) ?? { date, childUsd: 0, guestUsd: 0, changes: 0 };
    if (d.guest) row.guestUsd += d.usd; else row.childUsd += d.usd;
    row.changes += 1;
    byDate.set(date, row);
  }
  const round = (n: number): number => Math.round(n * 1e6) / 1e6;
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).map((r) => ({ ...r, childUsd: round(r.childUsd), guestUsd: round(r.guestUsd) }));
}

export interface ChecklistItem { item: string; text: string; done: boolean }

/** What "Delete everything" can not do, for the parent to finish by hand. */
export function deleteChecklist(alias: string, removed: number, total: number): ChecklistItem[] {
  return [
    { item: 'folder', text: 'Box: open Box, delete the folder called Sandpit, then empty the Box trash. Sandpit is not able to delete files in Box.', done: false },
    { item: 'memory', text: `Pinecone: in the Pinecone console, delete the index called sandpit-dots. Sandpit removed ${removed} of ${total} entries; it is not able to delete the index.`, done: false },
    { item: 'computer', text: `The game computer: ask the person who installed Sandpit to run "SANDPIT_ALLOW_DESTROY_ANY=1 pnpm setup:sprites --teardown --alias ${alias}". This deletes the game computer and all its saves.`, done: false },
    { item: 'connections', text: 'Connections: in the Fly dashboard, under Connectors, remove the Box, Pinecone, Deepgram and Anthropic connections if you no longer use them.', done: false },
    { item: 'services', text: 'The model service and the hearing service: Sandpit sent them sentences, game files and sound to get answers. Sandpit can not delete anything they hold; their own terms say what they keep.', done: false },
  ];
}

/** Ticks one item. An item that is not on the list changes nothing. */
export function tickItem(list: readonly ChecklistItem[], item: string): ChecklistItem[] {
  return list.map((row) => (row.item === item ? { ...row, done: true } : row));
}

export type ConnectionState = 'connected' | 'stand-in';

export function connectionsView(standIns: readonly string[], driver: 'local' | 'sprites'): Record<'hearing' | 'memory' | 'folder' | 'builder' | 'platform', ConnectionState> {
  const of = (name: string): ConnectionState => (standIns.includes(name) ? 'stand-in' : 'connected');
  return { hearing: of('hearing'), memory: of('memory'), folder: of('folder'), builder: of('model'), platform: driver === 'local' ? 'stand-in' : 'connected' };
}

/** The key a sign-in address is counted under: never the address itself. */
export function addressKey(address: string, secret: string): string {
  return createHash('sha256').update(`${address}${secret}`, 'utf8').digest('hex');
}

/** The watch link may be flipped by deciding its publish approval again. */
export function newestPublish(alias: string, approvals: readonly ApprovalRow[]): ApprovalRow | null {
  const rows = approvals.filter((a) => {
    if (a.kind !== 'publish') return false;
    let p: unknown = a.payload;
    if (typeof p === 'string') { try { p = JSON.parse(p); } catch { return false; } }
    return typeof p === 'object' && p !== null && (p as { alias?: unknown }).alias === alias;
  });
  return rows.sort((a, b) => b.id - a.id)[0] ?? null;
}

/** The whole watch page. It holds the title line, one fixed line and one frame: nothing else can be shown. */
export function watchHtml(view: { title: string; alias: string } | null, hasGame: boolean): string {
  const esc = (s: string): string => s.replace(/[&<>"']/gu, (c) => `&#${c.charCodeAt(0)};`);
  if (!view) return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sandpit</title></head><body><p>This game is not being shown right now.</p></body></html>';
  const body = hasGame
    ? `<iframe sandbox="allow-scripts" src="/watch/${esc(view.alias)}/game" title="${esc(view.title)}" width="800" height="450"></iframe>`
    : '<p>Nothing to show yet.</p>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(view.title)}</title></head><body><h1>${esc(view.title)}</h1><p>You can play it. You can not change it.</p>${body}</body></html>`;
}
