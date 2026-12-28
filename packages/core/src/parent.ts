// Whose approval counts: the parent's passphrase, sign-in limits and session.
// Source: hackathon/specs/grown-ups.md section 2.2. The model has no part in any of this.
// node:crypto is used for scrypt, HMAC and constant-time compare; salts, clocks and secrets are arguments.
import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import type { ApprovalRow } from './types.js';

export const PASSPHRASE_MIN_CHARS = 12;
export const PASSPHRASE_MIN_WORDS = 4;
export const PASSPHRASE_MAX_CHARS = 200;
export const SCRYPT = { logN: 15, r: 8, p: 1, saltBytes: 16, keyBytes: 32, maxmem: 64 * 1024 * 1024 } as const;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_PER_KEY = 5;
export const LOGIN_MAX_TOTAL = 20;
export const SESSION_SECONDS = 43200;
export const COOKIE_NAME = 'sandpit_parent';

/** At least 12 characters, or at least 4 words of 2 or more letters or digits. At most 200 characters. */
export function validPassphrase(p: string): boolean {
  if (typeof p !== 'string' || p.length > PASSPHRASE_MAX_CHARS) return false;
  if (p.length >= PASSPHRASE_MIN_CHARS) return true;
  const words = p.split(/\s+/u).filter((w) => /^[\p{L}\p{N}]{2,}$/u.test(w));
  return words.length >= PASSPHRASE_MIN_WORDS;
}

/** `scrypt$15$8$1$<salt base64>$<key base64>`. The salt is handed in, so the same input gives the same hash. */
export function hashPassphrase(p: string, salt: Uint8Array): string {
  if (salt.length !== SCRYPT.saltBytes) throw new Error(`salt must be ${SCRYPT.saltBytes} bytes`);
  const key = scryptSync(p.normalize('NFKC'), salt, SCRYPT.keyBytes, { N: 2 ** SCRYPT.logN, r: SCRYPT.r, p: SCRYPT.p, maxmem: SCRYPT.maxmem });
  return `scrypt$${SCRYPT.logN}$${SCRYPT.r}$${SCRYPT.p}$${Buffer.from(salt).toString('base64')}$${key.toString('base64')}`;
}

/** True when the passphrase gives the stored hash. Compared in constant time. A stored value in any other form is false. */
export function checkPassphrase(p: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const logN = Number(parts[1]);
  const r = Number(parts[2]);
  const pp = Number(parts[3]);
  if (!Number.isInteger(logN) || logN < 10 || logN > 20 || !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(pp) || pp < 1 || pp > 4) return false;
  const salt = Buffer.from(parts[4] ?? '', 'base64');
  const want = Buffer.from(parts[5] ?? '', 'base64');
  if (salt.length === 0 || want.length === 0) return false;
  let got: Buffer;
  try {
    got = scryptSync(p.normalize('NFKC'), salt, want.length, { N: 2 ** logN, r, p: pp, maxmem: SCRYPT.maxmem });
  } catch {
    return false;
  }
  return got.length === want.length && timingSafeEqual(got, want);
}

export interface LoginFail { key: string; at: number }

/** Failures still inside the 15 minute window. `now` and `at` are milliseconds. */
export function recentFails(fails: readonly LoginFail[], now: number): LoginFail[] {
  return fails.filter((f) => now - f.at < LOGIN_WINDOW_MS && f.at <= now);
}

/**
 * May this address try to sign in? 5 failed tries per address and 20 in total per 15 minutes.
 * While locked every try is refused, a correct passphrase included, with the seconds left.
 */
export function loginAllowed(fails: readonly LoginFail[], key: string, now: number): { ok: boolean; retrySeconds: number; triesLeft: number } {
  const recent = recentFails(fails, now).sort((a, b) => a.at - b.at);
  const mine = recent.filter((f) => f.key === key);
  const waits: number[] = [];
  if (mine.length >= LOGIN_MAX_PER_KEY) {
    const frees = mine[mine.length - LOGIN_MAX_PER_KEY];
    if (frees) waits.push(frees.at + LOGIN_WINDOW_MS - now);
  }
  if (recent.length >= LOGIN_MAX_TOTAL) {
    const frees = recent[recent.length - LOGIN_MAX_TOTAL];
    if (frees) waits.push(frees.at + LOGIN_WINDOW_MS - now);
  }
  if (waits.length > 0) return { ok: false, retrySeconds: Math.max(1, Math.ceil(Math.max(...waits) / 1000)), triesLeft: 0 };
  return { ok: true, retrySeconds: 0, triesLeft: Math.min(LOGIN_MAX_PER_KEY - mine.length, LOGIN_MAX_TOTAL - recent.length) };
}

/** The list to store after a failed try: old entries dropped, this one added. */
export function addFail(fails: readonly LoginFail[], key: string, now: number): LoginFail[] {
  return [...recentFails(fails, now), { key, at: now }];
}

export interface SessionPayload { v: 1; sid: string; iat: number; exp: number; epoch: number }

/** A new session payload. `nowSeconds` is unix time; the session lasts 12 hours. */
export function newSession(sid: string, nowSeconds: number, epoch: number): SessionPayload {
  return { v: 1, sid, iat: nowSeconds, exp: nowSeconds + SESSION_SECONDS, epoch };
}

function b64url(data: Buffer | string): string {
  return Buffer.from(data).toString('base64url');
}

function mac(body: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(body).digest();
}

/** `base64url(payload) + "." + base64url(HMAC-SHA256(secret, base64url(payload)))`. */
export function signSession(payload: SessionPayload, secret: string): string {
  if (secret.length < 32) throw new Error('the session secret is too short');
  const body = b64url(JSON.stringify(payload));
  return `${body}.${b64url(mac(body, secret))}`;
}

export type CookieCheck =
  | { ok: true; payload: SessionPayload }
  | { ok: false; why: 'malformed' | 'bad-signature' | 'bad-version' | 'expired' | 'old-epoch' | 'revoked' };

/** Checks a session cookie: signature in constant time, version, expiry, epoch, and the revoked list. */
export function verifyCookie(value: string, secret: string, nowSeconds: number, epoch: number, revoked: readonly string[] = []): CookieCheck {
  const parts = typeof value === 'string' ? value.split('.') : [];
  const [body, sig] = parts;
  if (parts.length !== 2 || !body || !sig || secret.length < 32) return { ok: false, why: 'malformed' };
  const want = mac(body, secret);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want) || b64url(got) !== sig) return { ok: false, why: 'bad-signature' };
  let p: unknown;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return { ok: false, why: 'malformed' }; }
  if (typeof p !== 'object' || p === null) return { ok: false, why: 'malformed' };
  const s = p as Partial<SessionPayload>;
  if (s.v !== 1) return { ok: false, why: 'bad-version' };
  if (typeof s.sid !== 'string' || typeof s.iat !== 'number' || typeof s.exp !== 'number' || typeof s.epoch !== 'number') return { ok: false, why: 'malformed' };
  if (s.exp <= nowSeconds) return { ok: false, why: 'expired' };
  if (s.epoch !== epoch) return { ok: false, why: 'old-epoch' };
  if (revoked.includes(s.sid)) return { ok: false, why: 'revoked' };
  return { ok: true, payload: { v: 1, sid: s.sid, iat: s.iat, exp: s.exp, epoch: s.epoch } };
}

/** The cookie's attributes. `Secure` is left off only for the local driver on localhost. */
export function cookieAttributes(local: boolean): string {
  return `HttpOnly; ${local ? '' : 'Secure; '}SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}`;
}

/**
 * May this session decide this approval? Needs a valid session. A publish approval may be decided
 * again (that flips the watch link); consent and delete-all are decided once.
 */
export function mayDecide(session: CookieCheck | null, approval: Pick<ApprovalRow, 'kind' | 'decision'> | null): { ok: true } | { ok: false; status: 401 | 404 | 409 } {
  if (!session || !session.ok) return { ok: false, status: 401 };
  if (!approval) return { ok: false, status: 404 };
  if (approval.decision !== null && approval.kind !== 'publish') return { ok: false, status: 409 };
  return { ok: true };
}

/** Every POST on a grown-up route needs the header `x-sandpit: 1` and the Line's own Origin. */
export function postAllowed(headers: { xSandpit?: string | null; origin?: string | null }, ownOrigin: string): boolean {
  return headers.xSandpit === '1' && typeof headers.origin === 'string' && headers.origin === ownOrigin;
}
