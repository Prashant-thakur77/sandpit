// Allowed sites: which host a blocked builder step wanted, and what the grown-up page shows for
// each site request. Source: hackathon/specs/grown-ups.md section 2.5. The egress policy itself is
// changed by the person who installed Sandpit, with the command this file gives.
import { allowSiteCommand, validHost } from './platform.js';

const BLOCKED = [
  /(?:ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN)\s+([a-z0-9.-]+)/iu,
  /(?:Could not resolve host|Failed to connect to):?\s+([a-z0-9.-]+)/iu,
  /https?:\/\/([a-z0-9.-]+)[^\s]*\s.*\b403\b/iu,
];

/** The host a failed step tried to reach, or null. A name `validHost` refuses is never raised. */
export function blockedHost(stderr: string): string | null {
  for (const re of BLOCKED) {
    const host = re.exec(stderr)?.[1]?.toLowerCase().replace(/\.$/u, '');
    if (host && validHost(host)) return host;
  }
  return null;
}

/** The registry a pit installs packages from when no other one is set. */
export const DEFAULT_REGISTRY_HOST = 'registry.npmjs.org';

/**
 * The laptop stand-in has no egress policy, so the pit's `run` tool checks hosts against a list
 * (SANDPIT_ALLOWED_HOSTS, names with commas between them). Null when no list is set: nothing is checked.
 */
export function allowList(value: string | undefined): string[] | null {
  if (value === undefined) return null;
  return value.split(',').map((h) => h.trim().toLowerCase()).filter((h) => h !== '');
}

/** The host of a URL, in small letters, or null when the text is not a URL with a host. */
export function hostOf(url: string): string | null {
  const m = /^https?:\/\/([a-z0-9.-]+)/iu.exec(url.trim());
  return m?.[1] ? m[1].toLowerCase().replace(/\.$/u, '') : null;
}

/** The hosts a script names in `http://` and `https://` addresses, each once, in order. */
export function hostsNamed(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/https?:\/\/([a-z0-9.-]+)/giu)) {
    const host = (m[1] ?? '').toLowerCase().replace(/\.$/u, '');
    if (host !== '' && !out.includes(host)) out.push(host);
  }
  return out;
}

/** The first of the hosts that is not on the list, or null. A host on the list allows its own name and nothing else. */
export function notAllowed(hosts: readonly string[], allowed: readonly string[]): string | null {
  return hosts.find((h) => h !== 'localhost' && !/^[0-9.]+$/u.test(h) && !allowed.includes(h)) ?? null;
}

/** What a blocked request prints, so the stand-in fails a step the same way a blocked one fails. */
export function blockedMessage(host: string): string {
  return `request to https://${host}/ failed, reason: getaddrinfo ENOTFOUND ${host}`;
}

/**
 * Whether a blocked host is put to the grown-up. One request a host: a host that was asked about
 * before, whatever the answer, is not asked about again. A name `validHost` refuses is never raised.
 */
export function siteAsk(host: string, approvals: readonly Pick<SiteApproval, 'kind' | 'payload'>[]): 'ask' | 'already-asked' | 'not-a-host' {
  const h = host.toLowerCase();
  if (!validHost(h)) return 'not-a-host';
  const asked = approvals.some((a) => a.kind === 'site' && typeof a.payload === 'object' && String(a.payload.host ?? '').toLowerCase() === h);
  return asked ? 'already-asked' : 'ask';
}

export const BASE_SITES: readonly string[] = ['package registries', 'the Sprites gateway'];
export const SITE_STALE_MS = 7 * 24 * 60 * 60 * 1000;
export type SiteStatus = 'waiting' | 'no' | 'approved-not-applied' | 'not-applied' | 'applied';

export interface SiteApproval { id: number; kind: string; payload: string | Record<string, unknown>; decision: 'yes' | 'no' | null; decidedAt: string | null }
export interface SiteRequest { id: number; host: string; status: SiteStatus; appliedAt: string | null; command: string | null }
export interface SitesView { allowed: string[]; requests: SiteRequest[] }

/**
 * The allowed-sites card. A yes puts the host on the list as approved and gives the exact command;
 * the policy changes when that command is run, and the row says "applied" once that is recorded.
 */
export function sitesView(approvals: readonly SiteApproval[], applied: Readonly<Record<string, string>>, alias: string, now: string, standIn = false): SitesView {
  const requests: SiteRequest[] = [];
  for (const a of approvals) {
    if (a.kind !== 'site') continue;
    const raw = typeof a.payload === 'object' ? a.payload.host : null;
    const host = typeof raw === 'string' ? raw.toLowerCase() : '';
    if (!validHost(host)) continue;
    const appliedAt = applied[host] ?? null;
    let status: SiteStatus = 'waiting';
    if (a.decision === 'no') status = 'no';
    else if (a.decision === 'yes') {
      const stale = a.decidedAt !== null && Date.parse(now) - Date.parse(a.decidedAt) >= SITE_STALE_MS;
      status = appliedAt !== null ? 'applied' : stale ? 'not-applied' : 'approved-not-applied';
    }
    requests.push({ id: a.id, host, status, appliedAt, command: a.decision === 'yes' && appliedAt === null ? allowSiteCommand(host, alias) : null });
  }
  const approved = [...new Set(requests.filter((r) => r.status !== 'waiting' && r.status !== 'no').map((r) => `${r.host}${r.status === 'applied' ? '' : standIn ? ' (approved; laptop stand-in: nothing to apply)' : ' (approved, not applied yet)'}`))];
  return { allowed: [...BASE_SITES, ...approved], requests };
}
