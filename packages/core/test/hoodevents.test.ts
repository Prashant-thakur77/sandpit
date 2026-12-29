import { describe, expect, it } from 'vitest';
import {
  FILTER_HEARD_TEXT, HOOD_GROUPS, HOOD_KINDS, HOOD_LABELS, HOOD_TEXT_MAX, awakeLabel, callStats, cleanHoodData, cleanHoodText, healthOf, hoodGroup, hoodScope,
  isSlow, makeHoodEvent, mayShowEvent, median, opsGauge, pathWhy, saveAudit, waterfall, whereLabel,
} from '../src/index.js';
import type { HoodEvent } from '../src/index.js';

const VISITOR = '0123456789abcdef0123456789abcdef';

describe('what an event may hold', () => {
  it('keeps a short plain line', () => {
    expect(cleanHoodText('  make the cat\n purple ')).toBe('make the cat purple');
    expect(cleanHoodText('x'.repeat(30) + ' ' + 'word '.repeat(60)).length).toBeLessThanOrEqual(HOOD_TEXT_MAX);
  });
  it('never keeps a visitor id or anything that looks like a key', () => {
    expect(cleanHoodText(`visit ${VISITOR} started`)).toBe('visit visitor started');
    expect(cleanHoodText('token sk-abcdef1234567890 used')).toBe('token [hidden] used');
    expect(cleanHoodText('Bearer abc.def.ghi')).toBe('[hidden]');
  });
  it('replaces a text the personal-detail filter refuses', () => {
    expect(cleanHoodText('my email is kid@example.com')).toBe(FILTER_HEARD_TEXT);
  });
  it('drops sound, keys, cookies and visitor fields from the facts', () => {
    const data = cleanHoodData({ provider: 'pinecone', status: 200, standIn: true, audio: 'AAAA', token: 'x', key: 'y', cookie: 'z', visitorId: VISITOR, visitor: VISITOR, nested: { a: 1 }, note: VISITOR });
    expect(data).toEqual({ provider: 'pinecone', status: 200, standIn: true, note: 'visitor' });
  });
  it('labels the scope and never stores the visit id', () => {
    expect(hoodScope('me')).toBe('me');
    expect(hoodScope(VISITOR)).toBe('guest');
    expect(hoodScope('setup:guest-1')).toBe('line');
    expect(hoodScope(undefined)).toBe('line');
    const ev = makeHoodEvent({ kind: 'sentence', scope: VISITOR, sprite: 'guest-1', text: 'make the cat red', ms: 12.6, run: 3 }, '2026-01-01T00:00:00.000Z');
    expect(ev).toMatchObject({ kind: 'sentence', scope: 'guest', sprite: 'guest-1', ms: 13, ok: true, run: 3, dotId: null });
    expect(JSON.stringify(ev)).not.toContain(VISITOR);
  });
  it('refuses a kind it does not know and a bad machine name', () => {
    expect(makeHoodEvent({ kind: 'surprise' }, 'now')).toBeNull();
    expect(makeHoodEvent({ kind: 'save', sprite: '../etc' }, 'now')?.sprite).toBe('');
  });
  it('has a label and one group for every kind', () => {
    for (const kind of HOOD_KINDS) {
      expect(HOOD_LABELS[kind]).toBeTruthy();
      expect(Object.values(HOOD_GROUPS).filter((g) => g.includes(kind))).toHaveLength(1);
    }
    expect(hoodGroup('call')).toBe('partners');
  });
});

describe('who may see an event', () => {
  const at = '2026-01-01T10:00:05.000Z';
  const guest = { kind: 'guest' as const, fork: 'guest-1', since: '2026-01-01T10:00:00.000Z' };
  it('shows the child every event', () => {
    expect(mayShowEvent({ scope: 'me', sprite: 'pit-sample', at }, { kind: 'me' })).toBe(true);
  });
  it('shows a guest the steps of their own visit on their own machine', () => {
    expect(mayShowEvent({ scope: 'guest', sprite: 'guest-1', at }, guest)).toBe(true);
  });
  it('never shows a guest the child machine, the Line, another machine or an earlier visit', () => {
    expect(mayShowEvent({ scope: 'me', sprite: 'pit-sample', at }, guest)).toBe(false);
    expect(mayShowEvent({ scope: 'me', sprite: 'guest-1', at }, guest)).toBe(false);
    expect(mayShowEvent({ scope: 'line', sprite: 'guest-1', at }, guest)).toBe(false);
    expect(mayShowEvent({ scope: 'guest', sprite: 'guest-2', at }, guest)).toBe(false);
    expect(mayShowEvent({ scope: 'guest', sprite: 'guest-git', at }, guest)).toBe(false);
    expect(mayShowEvent({ scope: 'guest', sprite: '', at }, guest)).toBe(false);
    expect(mayShowEvent({ scope: 'guest', sprite: 'guest-1', at: '2026-01-01T09:59:59.000Z' }, guest)).toBe(false);
    expect(mayShowEvent({ scope: 'guest', sprite: '', at }, { kind: 'guest', fork: '', since: '' })).toBe(false);
  });
});

describe('slow steps and the bars of a change', () => {
  it('marks a step slow past its own limit', () => {
    expect(isSlow('filter', 10)).toBe(false);
    expect(isSlow('filter', 51)).toBe(true);
    expect(isSlow('playtest', 5000)).toBe(false);
    expect(isSlow('playtest', 5001)).toBe(true);
    expect(isSlow('unknown', 5001)).toBe(true);
    expect(isSlow('save', null)).toBe(false);
  });
  const ev = (id: number, kind: HoodEvent['kind'], atMs: number, more: Partial<HoodEvent> = {}): HoodEvent => ({
    id, at: new Date(Date.UTC(2026, 0, 1) + atMs).toISOString(), kind, scope: 'me', sprite: 'pit-sample', dotId: null, run: 2, phase: '', ms: null, ok: true, text: '', data: {}, ...more,
  });
  const events: HoodEvent[] = [
    ev(1, 'sentence', 0, { run: 1, text: 'an older one' }),
    ev(2, 'sentence', 1000, { text: 'make the cat purple' }),
    ev(3, 'filter', 1002, { ms: 2 }),
    ev(4, 'save-before', 1300, { ms: 250 }),
    ev(5, 'path', 1500, { ms: 150, data: { path: 'rule', why: 'A rule knew this sentence, so no model was asked.' } }),
    ev(6, 'save', 1290, { ms: 240 }),
    ev(7, 'playtest', 8000, { ms: 6000, ok: false }),
    ev(8, 'dot', 8100, { dotId: 9 }),
  ];
  it('draws the newest sentence, one bar a timed step', () => {
    const w = waterfall(events);
    expect(w).toMatchObject({ run: 2, sentence: 'make the cat purple', path: 'rule', works: false, dotId: 9 });
    expect(w?.bars.map((b) => b.kind)).toEqual(['filter', 'save-before', 'path', 'playtest']);
    expect(w?.bars.find((b) => b.kind === 'save-before')).toMatchObject({ startMs: 50, ms: 250, slow: false });
    expect(w?.bars.find((b) => b.kind === 'playtest')).toMatchObject({ slow: true, ok: false });
    expect(w?.totalMs).toBe(7000);
  });
  it('picks a run by number, and gives null with no sentence', () => {
    expect(waterfall(events, 1)?.sentence).toBe('an older one');
    expect(waterfall(events, 1)?.works).toBeNull();
    expect(waterfall([])).toBeNull();
    expect(waterfall(events, 77)).toBeNull();
  });
  it('says why a path was taken', () => {
    expect(pathWhy('rule', { ruleMatched: true, hasModel: false })).toContain('no model was asked');
    expect(pathWhy('quick', { ruleMatched: false, hasModel: true })).toContain('one small change');
    expect(pathWhy('builder', { ruleMatched: false, hasModel: true })).toContain('the builder did it');
    expect(pathWhy('rule', { ruleMatched: true, hasModel: true, tookOver: true })).toContain('one more go');
  });
});

describe('the gauge and the connector table', () => {
  it('says how full the minute is', () => {
    expect(opsGauge({ inWindow: 3, max: 25, queued: 0, waited: 0, waitedMs: 0 })).toMatchObject({ used: 3, limit: 25, platformLimit: 30, level: 'ok' });
    expect(opsGauge({ inWindow: 20, max: 25, queued: 0, waited: 0, waitedMs: 0 }).level).toBe('near');
    expect(opsGauge({ inWindow: 25, max: 25, queued: 2, waited: 1, waitedMs: 900.4 })).toMatchObject({ level: 'full', queued: 2, waitedMs: 900 });
  });
  it('sums calls by provider', () => {
    expect(median([])).toBe(0);
    expect(median([5, 1, 9])).toBe(5);
    expect(median([4, 2])).toBe(3);
    const stats = callStats([
      { provider: 'pinecone', status: 200, ms: 10, standIn: true }, { provider: 'pinecone', status: 500, ms: 30, standIn: true }, { provider: 'pinecone', status: 0, ms: 20, standIn: true },
      { provider: 'box', status: 201, ms: 7, standIn: false }, { provider: 'box', status: 200, ms: 9, standIn: true },
    ]);
    expect(stats).toEqual([
      { provider: 'box', calls: 2, failures: 0, medianMs: 8, standIn: 'some' },
      { provider: 'pinecone', calls: 3, failures: 2, medianMs: 20, standIn: 'all' },
    ]);
  });
});

describe('saves beside their dots', () => {
  const dots = [
    { id: 1, seq: 1, sentence: 'a cat game', checkpointId: 'golden', holderSprite: 'pit-sample', scope: 'machine' },
    { id: 2, seq: 2, sentence: 'make the cat purple', checkpointId: 'd2', holderSprite: 'pit-sample', scope: 'machine' },
    { id: 3, seq: 3, sentence: 'a broken one', checkpointId: 'd3', holderSprite: 'pit-sample', scope: 'machine' },
    { id: 4, seq: 4, sentence: 'lost its save', checkpointId: 'd4', holderSprite: 'pit-sample', scope: 'machine' },
    { id: 5, seq: 5, sentence: 'kept as files', checkpointId: 'd5', holderSprite: 'pit-sample', scope: 'files' },
    { id: 6, seq: 6, sentence: 'on the other one', checkpointId: 'd6', holderSprite: 'pit-sample-ahead', scope: 'machine' },
  ];
  const rows = saveAudit('pit-sample', [{ id: 'golden' }, { id: 'd2' }, { id: 'pre3' }, { id: 'd3' }, { id: 'pre99' }, { id: 'ready' }, { id: 'stray' }, { id: 'd6' }], dots);
  it('pairs a save with its dot', () => {
    expect(rows.find((r) => r.saveId === 'd2')).toMatchObject({ dotId: 2, seq: 2, flag: null });
    expect(rows.find((r) => r.saveId === 'golden')).toMatchObject({ dotId: 1, flag: null });
  });
  it('explains a save before a change, a system save and a dot that moved', () => {
    expect(rows.find((r) => r.saveId === 'pre3')).toMatchObject({ dotId: 3, flag: null });
    expect(rows.find((r) => r.saveId === 'ready')).toMatchObject({ dotId: null, flag: null });
    expect(rows.find((r) => r.saveId === 'd6')).toMatchObject({ dotId: 6, flag: null });
  });
  it('flags a save with no dot and a dot with no save', () => {
    expect(rows.find((r) => r.saveId === 'stray')?.flag).toBe('save-without-dot');
    expect(rows.find((r) => r.saveId === 'pre99')?.flag).toBe('save-without-dot');
    expect(rows.find((r) => r.dotId === 4)).toMatchObject({ saveId: null, flag: 'dot-without-save' });
    expect(rows.filter((r) => r.flag !== null)).toHaveLength(3);
  });
  it('does not flag a dot held on a copy made to hold it', () => {
    const copy = saveAudit('pit-sample-ahead', [], dots, true);
    expect(copy).toHaveLength(1);
    expect(copy[0]).toMatchObject({ dotId: 6, saveId: null, flag: null });
    expect(copy[0]?.note).toContain('copy');
    expect(saveAudit('pit-sample-ahead', [], dots)[0]?.flag).toBe('dot-without-save');
  });
});

describe('health and labels', () => {
  it('holds named fields and nothing else', () => {
    const h = healthOf({ version: '0.1.0', driver: 'local', connectors: 'local', where: 'laptop stand-in', startedAtMs: 1000, nowMs: 61_000, dots: 9, events: 40, ...({ token: 'x' } as object) });
    expect(h).toEqual({ ok: true, version: '0.1.0', driver: 'local', connectors: 'local', where: 'laptop stand-in', uptimeSeconds: 60, dots: 9, events: 40 });
    expect(healthOf({ version: 'a b', driver: 'x', connectors: 'y', where: 'z', startedAtMs: 5, nowMs: 1, dots: 0, events: 0 })).toMatchObject({ version: '0.0.0', driver: 'local', connectors: 'local', where: 'laptop stand-in', uptimeSeconds: 0 });
  });
  it('never calls a stand-in a Sprite', () => {
    expect(whereLabel('laptop stand-in')).not.toMatch(/^Sprite/u);
    expect(whereLabel('sprites')).toBe('Sprite');
    expect(awakeLabel('running')).toBe('awake');
    expect(awakeLabel('stopped')).toBe('asleep');
    expect(awakeLabel('unknown')).toBe('not known');
    expect(awakeLabel(null)).toBe('not known');
  });
});
