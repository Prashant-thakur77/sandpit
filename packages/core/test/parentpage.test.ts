import { describe, expect, it } from 'vitest';
import {
  CONSENT_BOXES, CONSENT_SHA256, CONSENT_TEXT, CONSENT_VERSION, addressKey, connectionsView, consentAllows, consentOf, deleteChecklist,
  isSetupState, newestPublish, nextSetup, setupCodeLive, spendByDay, tickItem, watchHtml,
} from '../src/parentpage.js';
import type { ApprovalRow } from '../src/types.js';

const row = (id: number, kind: ApprovalRow['kind'], decision: 'yes' | 'no' | null, payload: Record<string, unknown> = {}): ApprovalRow =>
  ({ id, kind, payload, raisedAt: '2026-12-29T10:00:00Z', decidedAt: decision ? '2026-12-29T10:01:00Z' : null, decision });

describe('the grown-up page', () => {
  it('walks the wizard one step at a time', () => {
    expect(nextSetup('code', 'code')).toBe('passphrase');
    expect(nextSetup('code', 'passphrase')).toBe('code');
    expect(nextSetup('making', 'making')).toBe('done');
    expect(nextSetup('done', 'done')).toBe('done');
    expect(isSetupState('consent')).toBe(true);
    expect(isSetupState('other')).toBe(false);
  });

  it('takes a setup code once and for a day', () => {
    const stored = { expiresAt: '2026-12-30T10:00:00Z', used: false };
    expect(setupCodeLive(stored, '2026-12-29T12:00:00Z')).toBe(true);
    expect(setupCodeLive(stored, '2026-12-30T10:00:01Z')).toBe(false);
    expect(setupCodeLive({ ...stored, used: true }, '2026-12-29T12:00:00Z')).toBe(false);
    expect(setupCodeLive(null, '2026-12-29T12:00:00Z')).toBe(false);
  });

  it('holds the consent record with a fingerprint and no claim of compliance', () => {
    expect(CONSENT_VERSION).toBe(1);
    expect(CONSENT_BOXES).toHaveLength(2);
    expect(CONSENT_SHA256).toMatch(/^[0-9a-f]{64}$/u);
    const text = CONSENT_TEXT.join(' ').toLowerCase();
    for (const word of ['coppa', 'gdpr', 'compliant', 'safe for kids', 'unbreakable']) expect(text.includes(word)).toBe(false);
    expect(text.includes('\u2014')).toBe(false);
  });

  it('reads the newest consent row', () => {
    expect(consentOf([]).decision).toBeNull();
    expect(consentAllows([])).toBe(true);
    expect(consentAllows([row(1, 'consent', 'yes')])).toBe(true);
    expect(consentAllows([row(1, 'consent', 'yes'), row(2, 'consent', 'no')])).toBe(false);
    expect(consentAllows([row(2, 'consent', 'no'), row(3, 'consent', 'yes')])).toBe(true);
  });

  it('adds spend by day for the child and for guests', () => {
    const days = spendByDay([
      { createdAt: '2026-12-29T10:00:00Z', usd: 0.02, guest: false },
      { createdAt: '2026-12-29T11:00:00Z', usd: 0.03, guest: true },
      { createdAt: '2026-12-28T11:00:00Z', usd: 0.01, guest: false },
      { createdAt: '2026-12-01T11:00:00Z', usd: 9, guest: false },
    ], '2026-12-29T18:00:00Z');
    expect(days).toEqual([
      { date: '2026-12-28', childUsd: 0.01, guestUsd: 0, changes: 1 },
      { date: '2026-12-29', childUsd: 0.02, guestUsd: 0.03, changes: 2 },
    ]);
  });

  it('lists five things delete-all can not do and ticks them one by one', () => {
    const list = deleteChecklist('sample', 12, 13);
    expect(list).toHaveLength(5);
    expect(list.every((i) => !i.done)).toBe(true);
    expect(list[1]?.text).toContain('removed 12 of 13 entries');
    expect(list[2]?.text).toContain('--alias sample');
    const ticked = tickItem(list, 'memory');
    expect(ticked.filter((i) => i.done).map((i) => i.item)).toEqual(['memory']);
    expect(tickItem(list, 'nothing')).toEqual(list);
  });

  it('says what is connected and keys an address without keeping it', () => {
    expect(connectionsView(['hearing', 'model'], 'local')).toEqual({ hearing: 'stand-in', memory: 'connected', folder: 'connected', builder: 'stand-in', platform: 'stand-in' });
    expect(connectionsView([], 'sprites').platform).toBe('connected');
    const key = addressKey('203.0.113.9', 's'.repeat(64));
    expect(key).toMatch(/^[0-9a-f]{64}$/u);
    expect(key.includes('203.0.113.9')).toBe(false);
    expect(addressKey('203.0.113.9', 't'.repeat(64))).not.toBe(key);
  });

  it('finds the newest publish approval of an alias', () => {
    const rows = [row(1, 'publish', 'no', { alias: 'sample' }), row(2, 'publish', 'yes', { alias: 'other' }), row(3, 'publish', null, { alias: 'sample' })];
    expect(newestPublish('sample', rows)?.id).toBe(3);
    expect(newestPublish('nobody', rows)).toBeNull();
  });

  it('builds a watch page with one sandboxed frame and nothing else', () => {
    const html = watchHtml({ title: 'Cat <Dash> by sample', alias: 'sample' }, true);
    expect(html.match(/<iframe/gu)).toHaveLength(1);
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain('<Dash>');
    expect(watchHtml({ title: 'Cat Dash by sample', alias: 'sample' }, false)).toContain('Nothing to show yet.');
    expect(watchHtml(null, false)).toContain('This game is not being shown right now.');
    expect(watchHtml(null, false)).not.toContain('<iframe');
  });
});
