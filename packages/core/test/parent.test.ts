import { describe, expect, it } from 'vitest';
import { COOKIE_NAME, SESSION_SECONDS, addFail, checkPassphrase, cookieAttributes, hashPassphrase, loginAllowed, mayDecide, newSession, postAllowed, recentFails, signSession, validPassphrase, verifyCookie } from '../src/parent.js';
import type { LoginFail, SessionPayload } from '../src/parent.js';
import { mayShow, openPublishRequest, publishAsk, validAlias, watchDot, watchView } from '../src/publish.js';
import type { ApprovalRow } from '../src/types.js';
import { at, dot } from './fixtures.js';

const SALT = new Uint8Array(16).fill(7);
const SECRET = 'test-value-for-unit-tests-0123456789abcdef';
const NOW = 1_800_000_000;
const stored = hashPassphrase('four small green frogs', SALT);

describe('parent: passphrase', () => {
  it.each(['correct horse battery staple', 'abcdefghijkl', 'aa bb cc dd', '12 34 56 78', 'x'.repeat(200)])('"%s" is long enough', (p) => expect(validPassphrase(p)).toBe(true));
  it.each(['', 'abcdefghijk', 'a b c d', 'aa bb cc', 'hunter2', 'x'.repeat(201)])('"%s" is not allowed', (p) => expect(validPassphrase(p)).toBe(false));

  it('grown-ups test 1: the hash has the stated form and the right passphrase checks out', () => {
    expect(stored).toMatch(/^scrypt\$15\$8\$1\$BwcHBwcHBwcHBwcHBwcHBw==\$[A-Za-z0-9+/]{43}=$/u);
    expect(stored).not.toContain('frogs');
    expect(checkPassphrase('four small green frogs', stored)).toBe(true);
  });

  it('grown-ups test 2: a wrong passphrase does not', () => {
    expect(checkPassphrase('four small green frog', stored)).toBe(false);
    expect(checkPassphrase('Four small green frogs', stored)).toBe(false);
    expect(checkPassphrase('', stored)).toBe(false);
  });

  it('the same passphrase and salt give the same hash; another salt gives another', () => {
    expect(hashPassphrase('four small green frogs', SALT)).toBe(stored);
    expect(hashPassphrase('four small green frogs', new Uint8Array(16).fill(8))).not.toBe(stored);
    expect(() => hashPassphrase('x', new Uint8Array(4))).toThrow();
  });

  it.each(['', 'plain', 'scrypt$15$8$1$$', 'bcrypt$15$8$1$AAAA$AAAA', 'scrypt$99$8$1$AAAA$AAAA', 'scrypt$15$8$1$AAAA', 'scrypt$x$8$1$AAAA$AAAA', 'scrypt$15$0$1$AAAA$AAAA'])('a stored value of "%s" never checks out', (s) => {
    expect(checkPassphrase('four small green frogs', s)).toBe(false);
  });
});

describe('parent: sign-in limits', () => {
  const fails = (n: number, key = 'a', start = 0): LoginFail[] => Array.from({ length: n }, (_, i) => ({ key, at: start + i * 1000 }));

  it('four failed tries leave one; the fifth locks the address', () => {
    expect(loginAllowed([], 'a', 5000)).toEqual({ ok: true, retrySeconds: 0, triesLeft: 5 });
    expect(loginAllowed(fails(4), 'a', 5000)).toEqual({ ok: true, retrySeconds: 0, triesLeft: 1 });
    expect(loginAllowed(fails(5), 'a', 5000)).toEqual({ ok: false, retrySeconds: 895, triesLeft: 0 });
  });

  it('another address is not locked by it', () => {
    expect(loginAllowed(fails(5), 'b', 5000)).toEqual({ ok: true, retrySeconds: 0, triesLeft: 5 });
  });

  it('the lock ends when the oldest failure is 15 minutes old', () => {
    expect(loginAllowed(fails(5), 'a', 899_999).ok).toBe(false);
    expect(loginAllowed(fails(5), 'a', 899_999).retrySeconds).toBe(1);
    expect(loginAllowed(fails(5), 'a', 900_000)).toEqual({ ok: true, retrySeconds: 0, triesLeft: 1 });
  });

  it('20 failures in all lock every address', () => {
    const many = ['a', 'b', 'c', 'd'].flatMap((k, i) => fails(5, k, i * 10_000));
    expect(loginAllowed(many, 'z', 60_000).ok).toBe(false);
    expect(loginAllowed(many.slice(0, 19), 'z', 60_000)).toEqual({ ok: true, retrySeconds: 0, triesLeft: 1 });
  });

  it('addFail drops old entries and adds the new one', () => {
    expect(addFail([{ key: 'a', at: 0 }, { key: 'a', at: 500_000 }], 'b', 1_000_000)).toEqual([{ key: 'a', at: 500_000 }, { key: 'b', at: 1_000_000 }]);
    expect(recentFails([{ key: 'a', at: 2000 }], 1000)).toEqual([]);
  });
});

describe('parent: session cookie', () => {
  const payload = newSession('s1', NOW, 3);
  const cookie = signSession(payload, SECRET);

  it('a new session lasts 12 hours', () => {
    expect(payload).toEqual({ v: 1, sid: 's1', iat: NOW, exp: NOW + 43200, epoch: 3 });
    expect(SESSION_SECONDS).toBe(43200);
    expect(COOKIE_NAME).toBe('sandpit_parent');
  });

  it('a signed cookie verifies', () => {
    expect(cookie).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u);
    expect(verifyCookie(cookie, SECRET, NOW + 10, 3)).toEqual({ ok: true, payload });
  });

  it('a forged body with the old signature is refused', () => {
    const [, sig] = cookie.split('.');
    const forged = Buffer.from(JSON.stringify({ ...payload, exp: NOW + 10 ** 9 })).toString('base64url');
    expect(verifyCookie(`${forged}.${sig}`, SECRET, NOW, 3)).toEqual({ ok: false, why: 'bad-signature' });
  });

  it('a changed signature, another secret, or a padded signature is refused', () => {
    const [body, sig = ''] = cookie.split('.');
    const flipped = sig.slice(0, -1) + (sig.endsWith('A') ? 'B' : 'A');
    expect(verifyCookie(`${body}.${flipped}`, SECRET, NOW, 3)).toEqual({ ok: false, why: 'bad-signature' });
    expect(verifyCookie(cookie, `${SECRET}x`, NOW, 3)).toEqual({ ok: false, why: 'bad-signature' });
    expect(verifyCookie(`${cookie}=`, SECRET, NOW, 3)).toEqual({ ok: false, why: 'bad-signature' });
    expect(verifyCookie(`${body}.AAAA`, SECRET, NOW, 3)).toEqual({ ok: false, why: 'bad-signature' });
  });

  it.each(['', 'abc', 'a.b.c', '.', 'a.', '.b'])('"%s" is malformed', (v) => {
    expect(verifyCookie(v, SECRET, NOW, 3)).toEqual({ ok: false, why: 'malformed' });
  });

  it('expires at its end time', () => {
    expect(verifyCookie(cookie, SECRET, NOW + 43199, 3).ok).toBe(true);
    expect(verifyCookie(cookie, SECRET, NOW + 43200, 3)).toEqual({ ok: false, why: 'expired' });
  });

  it('a cookie from before the passphrase was changed is refused', () => {
    expect(verifyCookie(cookie, SECRET, NOW, 4)).toEqual({ ok: false, why: 'old-epoch' });
  });

  it('a signed-out session is refused', () => {
    expect(verifyCookie(cookie, SECRET, NOW, 3, ['s1'])).toEqual({ ok: false, why: 'revoked' });
    expect(verifyCookie(cookie, SECRET, NOW, 3, ['s2']).ok).toBe(true);
  });

  it('a well signed cookie of another version or shape is refused', () => {
    expect(verifyCookie(signSession({ ...payload, v: 2 } as unknown as SessionPayload, SECRET), SECRET, NOW, 3)).toEqual({ ok: false, why: 'bad-version' });
    expect(verifyCookie(signSession({ v: 1, sid: 5 } as unknown as SessionPayload, SECRET), SECRET, NOW, 3)).toEqual({ ok: false, why: 'malformed' });
  });

  it('a short secret signs nothing and verifies nothing', () => {
    expect(() => signSession(payload, 'short')).toThrow();
    expect(verifyCookie(cookie, 'short', NOW, 3)).toEqual({ ok: false, why: 'malformed' });
  });

  it('cookie attributes', () => {
    expect(cookieAttributes(false)).toBe('HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=43200');
    expect(cookieAttributes(true)).toBe('HttpOnly; SameSite=Lax; Path=/; Max-Age=43200');
  });

  it('who may decide an approval', () => {
    const good = verifyCookie(cookie, SECRET, NOW, 3);
    const bad = verifyCookie(cookie, SECRET, NOW + 99999, 3);
    expect(mayDecide(null, { kind: 'publish', decision: null })).toEqual({ ok: false, status: 401 });
    expect(mayDecide(bad, { kind: 'publish', decision: null })).toEqual({ ok: false, status: 401 });
    expect(mayDecide(good, null)).toEqual({ ok: false, status: 404 });
    expect(mayDecide(good, { kind: 'publish', decision: null })).toEqual({ ok: true });
    expect(mayDecide(good, { kind: 'publish', decision: 'yes' })).toEqual({ ok: true });
    expect(mayDecide(good, { kind: 'consent', decision: 'yes' })).toEqual({ ok: false, status: 409 });
    expect(mayDecide(good, { kind: 'delete-all', decision: 'no' })).toEqual({ ok: false, status: 409 });
  });

  it('a POST needs the header and the page\'s own origin', () => {
    const own = 'https://sandpit.example';
    expect(postAllowed({ xSandpit: '1', origin: own }, own)).toBe(true);
    expect(postAllowed({ xSandpit: '1', origin: 'https://other.example' }, own)).toBe(false);
    expect(postAllowed({ origin: own }, own)).toBe(false);
    expect(postAllowed({ xSandpit: '1', origin: null }, own)).toBe(false);
    expect(postAllowed({ xSandpit: 'true', origin: own }, own)).toBe(false);
  });
});

describe('publish', () => {
  const row = (id: number, kind: ApprovalRow['kind'], decision: ApprovalRow['decision'], alias = 'cat-dash', asText = false): ApprovalRow => ({
    id, kind, payload: kind === 'publish' ? (asText ? JSON.stringify({ alias }) : { alias }) : {}, raisedAt: at(id), decidedAt: decision === null ? null : at(id + 1), decision,
  });
  const consent = row(1, 'consent', 'yes');

  it('shows nothing with no approval, a waiting one, or a no', () => {
    expect(mayShow('cat-dash', [])).toBe(false);
    expect(mayShow('cat-dash', [consent])).toBe(false);
    expect(mayShow('cat-dash', [consent, row(2, 'publish', null)])).toBe(false);
    expect(mayShow('cat-dash', [consent, row(2, 'publish', 'no')])).toBe(false);
  });

  it('shows after a yes, with the payload as an object or as text', () => {
    expect(mayShow('cat-dash', [consent, row(2, 'publish', 'yes')])).toBe(true);
    expect(mayShow('cat-dash', [consent, row(2, 'publish', 'yes', 'cat-dash', true)])).toBe(true);
  });

  it('the newest decision wins: a later no switches the link off, a later yes switches it on', () => {
    expect(mayShow('cat-dash', [consent, row(2, 'publish', 'yes'), row(3, 'publish', 'no')])).toBe(false);
    expect(mayShow('cat-dash', [consent, row(3, 'publish', 'yes'), row(2, 'publish', 'no')])).toBe(true);
    expect(mayShow('cat-dash', [consent, row(2, 'publish', 'yes'), row(3, 'publish', null)])).toBe(false);
  });

  it('a yes for one alias shows no other alias', () => {
    expect(mayShow('space-hop', [consent, row(2, 'publish', 'yes')])).toBe(false);
  });

  it('shows nothing without consent, or once consent is taken back', () => {
    expect(mayShow('cat-dash', [row(2, 'publish', 'yes')])).toBe(false);
    expect(mayShow('cat-dash', [consent, row(2, 'publish', 'yes'), row(3, 'consent', 'no')])).toBe(false);
    expect(mayShow('cat-dash', [row(1, 'consent', null), row(2, 'publish', 'yes')])).toBe(false);
  });

  it('a yes with no decision time, a bad alias or a broken payload shows nothing', () => {
    expect(mayShow('cat-dash', [consent, { ...row(2, 'publish', 'yes'), decidedAt: null }])).toBe(false);
    expect(mayShow('Cat Dash', [consent, row(2, 'publish', 'yes', 'Cat Dash')])).toBe(false);
    expect(mayShow('cat-dash', [consent, { ...row(2, 'publish', 'yes'), payload: '{not json' }])).toBe(false);
    expect(mayShow('cat-dash', [consent, { ...row(2, 'publish', 'yes'), payload: 'null' }])).toBe(false);
  });

  it.each(['cat-dash', 'a', '0-9', 'x'.repeat(40)])('"%s" is an alias', (a) => expect(validAlias(a)).toBe(true));
  it.each(['', 'Cat', 'cat dash', 'cat_dash', 'cat/dash', 'x'.repeat(41), '../x'])('"%s" is not an alias', (a) => expect(validAlias(a)).toBe(false));

  it('the watch page gets the game name and the alias, nothing more', () => {
    expect(watchView({ name: 'Cat Dash' }, 'cat-dash')).toEqual({ title: 'Cat Dash by cat-dash', alias: 'cat-dash' });
  });

  it('the watch page plays the newest working dot, never a broken one', () => {
    const dots = [dot({ id: 1 }), dot({ id: 2 }), dot({ id: 3, works: false }), dot({ id: 4, kind: 'both-b' })];
    expect(watchDot(dots)?.id).toBe(2);
    expect(watchDot([dot({ id: 9, works: false })])).toBeNull();
    expect(watchDot([])).toBeNull();
  });

  it('asking again while a request waits adds nothing', () => {
    expect(publishAsk('cat-dash', [consent])).toBe('ask');
    expect(publishAsk('cat-dash', [consent, row(2, 'publish', null)])).toBe('already-asked');
    expect(openPublishRequest('cat-dash', [consent, row(2, 'publish', null)])?.id).toBe(2);
    expect(openPublishRequest('space-hop', [consent, row(2, 'publish', null)])).toBeNull();
    expect(publishAsk('cat-dash', [consent, row(2, 'publish', 'yes')])).toBe('already-yes');
    expect(publishAsk('cat-dash', [consent, row(2, 'publish', 'no')])).toBe('ask');
  });
});
