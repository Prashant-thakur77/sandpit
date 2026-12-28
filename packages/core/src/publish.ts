// What may be public: the alias and the newest working dot, and only after a parent said yes.
// Source: hackathon/specs/grown-ups.md sections 2.4 and 4.
import type { ApprovalRow, DotRow } from './types.js';

const ALIAS = /^[a-z0-9-]{1,40}$/u;

export function validAlias(alias: string): boolean {
  return typeof alias === 'string' && ALIAS.test(alias);
}

function payloadAlias(row: ApprovalRow): string | null {
  let p: unknown = row.payload;
  if (typeof p === 'string') {
    try { p = JSON.parse(p); } catch { return null; }
  }
  if (typeof p !== 'object' || p === null) return null;
  const alias = (p as { alias?: unknown }).alias;
  return typeof alias === 'string' ? alias : null;
}

function newest(rows: readonly ApprovalRow[]): ApprovalRow | null {
  return [...rows].sort((a, b) => b.id - a.id)[0] ?? null;
}

/**
 * True only when the newest publish approval for this alias is decided yes and the newest
 * consent row is decided yes. Waiting, no, missing, or consent taken back: false.
 */
export function mayShow(alias: string, approvals: readonly ApprovalRow[]): boolean {
  if (!validAlias(alias)) return false;
  const consent = newest(approvals.filter((a) => a.kind === 'consent'));
  if (!consent || consent.decision !== 'yes') return false;
  const publish = newest(approvals.filter((a) => a.kind === 'publish' && payloadAlias(a) === alias));
  return publish !== null && publish.decidedAt !== null && publish.decision === 'yes';
}

/** The whole of what the watch page may show: the game's name and the alias. */
export function watchView(game: { name: string }, alias: string): { title: string; alias: string } {
  return { title: `${game.name} by ${alias}`, alias };
}

/** The dot the watch page plays: the newest working dot of the game. A broken dot is never shown. */
export function watchDot(dots: readonly DotRow[]): DotRow | null {
  return [...dots].filter((d) => d.works && d.kind !== 'both-b').sort((a, b) => b.seq - a.seq || b.id - a.id)[0] ?? null;
}

/** An open publish request for this alias, if one waits. A second ask adds nothing while it does. */
export function openPublishRequest(alias: string, approvals: readonly ApprovalRow[]): ApprovalRow | null {
  return approvals.find((a) => a.kind === 'publish' && a.decision === null && payloadAlias(a) === alias) ?? null;
}

/** What "show Grandma" does: ask, say it was already asked, or say the link is already on. */
export function publishAsk(alias: string, approvals: readonly ApprovalRow[]): 'ask' | 'already-asked' | 'already-yes' {
  if (openPublishRequest(alias, approvals)) return 'already-asked';
  return mayShow(alias, approvals) ? 'already-yes' : 'ask';
}
