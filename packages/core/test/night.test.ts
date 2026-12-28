import { describe, expect, it } from 'vitest';
import {
  NIGHT_SKIPS, RUN_CAP_MS, allowList, blockedHost, blockedMessage, hostOf, hostsNamed, notAllowed, siteAsk, buildCard, buildNote, buildSweaterCard, ideaReason, keepPlan, localDate, nightBudget, nightText, offerExpired, pickIdeas,
  shouldRun, sitesView, stopEarly, toArchive,
} from '../src/index.js';
import type { NightState } from '../src/index.js';

const clear: NightState = { alreadyRan: false, orderActive: false, consent: true, sinceLastMadeMs: null, offersWaiting: 0, spareExists: false, noRoom: false, ideas: 2 };

describe('shouldRun', () => {
  it('runs when nothing stands in the way', () => {
    expect(shouldRun(clear)).toEqual({ run: true });
  });
  const cases: [string, Partial<NightState>, boolean][] = [
    ['already-ran', { alreadyRan: true }, false],
    ['order', { orderActive: true }, false],
    ['no-consent', { consent: false }, false],
    ['child-up', { sinceLastMadeMs: 60_000 }, true],
    ['offers-waiting', { offersWaiting: 1 }, false],
    ['spare-busy', { spareExists: true }, true],
    ['no-spare', { noRoom: true }, false],
    ['nothing-parked', { ideas: 0 }, false],
  ];
  it.each(cases)('skips with %s when that alone holds', (reason, change, retry) => {
    expect(shouldRun({ ...clear, ...change })).toEqual({ run: false, skipped: reason, retry });
  });
  it('covers every reason, in the order of the checks', () => {
    expect(cases.map((c) => c[0])).toEqual([...NIGHT_SKIPS]);
    expect(shouldRun({ alreadyRan: true, orderActive: true, consent: false, sinceLastMadeMs: 1, offersWaiting: 1, spareExists: true, noRoom: true, ideas: 0 })).toMatchObject({ skipped: 'already-ran' });
  });
  it('force passes the date guard and the child-up check and nothing else', () => {
    expect(shouldRun({ ...clear, alreadyRan: true, sinceLastMadeMs: 5 }, true)).toEqual({ run: true });
    expect(shouldRun({ ...clear, orderActive: true }, true)).toMatchObject({ skipped: 'order' });
    expect(shouldRun({ ...clear, sinceLastMadeMs: 31 * 60_000 })).toEqual({ run: true });
  });
});

describe('pickIdeas', () => {
  const idea = (id: number, status = 'waiting', sentence = `idea ${id}`) => ({ id, sentence, status, createdAt: `2026-12-0${id}T10:00:00.000Z` });
  it('gives the three oldest waiting ideas', () => {
    expect(pickIdeas([idea(5), idea(1), idea(3), idea(2), idea(4)], {}, [], () => true).map((p) => p.id)).toEqual([1, 2, 3]);
  });
  it('leaves out failed twice, expired, filtered and not waiting', () => {
    const picked = pickIdeas([idea(1), idea(2), idea(3, 'waiting', 'my phone number'), idea(4, 'tried'), idea(5), idea(6, 'crossed'), idea(7)], { 1: 2, 5: 1 }, [2], (s) => !s.includes('phone'));
    expect(picked.map((p) => p.id)).toEqual([5, 7]);
  });
});

describe('budget, keep plan and stops', () => {
  it('the night budget is exact', () => {
    expect(nightBudget()).toEqual({ turns: 12, seconds: 180, usd: 0.30 });
    expect(RUN_CAP_MS).toBe(900000);
  });
  it('carries when the game has not moved, else says it again', () => {
    expect(keepPlan({ parentDot: 7 }, { id: 7 })).toBe('carry');
    expect(keepPlan({ parentDot: 7 }, { id: 9 })).toBe('say-again');
    expect(keepPlan({ parentDot: 7 }, null)).toBe('say-again');
  });
  it('stops at the cap or when the child made something', () => {
    expect(stopEarly(RUN_CAP_MS, false)).toBe('cap');
    expect(stopEarly(10, true)).toBe('child-up');
    expect(stopEarly(10, false)).toBeNull();
  });
  it('names why an idea was not built', () => {
    expect(ideaReason('no-model')).toBe('no-builder');
    expect(ideaReason('budget-seconds')).toBe('budget');
    expect(ideaReason('review')).toBe('needs-a-choice');
    expect(ideaReason(undefined)).toBe('failed');
  });
  it('an offer expires after seven days', () => {
    expect(offerExpired('2026-12-01T00:00:00Z', '2026-12-07T23:00:00Z')).toBe(false);
    expect(offerExpired('2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z')).toBe(true);
  });
  it('the date is the family\'s, not the server\'s', () => {
    expect(localDate('2026-12-30T07:30:00Z', 'America/Los_Angeles')).toBe('2026-12-29');
    expect(localDate('2026-12-30T07:30:00Z', 'UTC')).toBe('2026-12-30');
    expect(localDate('2026-12-30T07:30:00Z', 'Not/AZone')).toBe('2026-12-30');
  });
});

describe('toArchive', () => {
  const cps = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `d${i + 1}`, createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() }));
  const dots = Array.from({ length: 90 }, (_, i) => ({ id: i + 1, checkpointId: `d${i + 1}`, scope: 'machine', works: i !== 2, archived: i === 0 }));
  it('does nothing under 80 checkpoints', () => {
    expect(toArchive(cps(79), dots)).toEqual([]);
  });
  it('gives the working, unarchived dots that hold the oldest 20', () => {
    const ids = toArchive(cps(85), dots);
    expect(ids).toHaveLength(18);
    expect(ids).not.toContain(1);
    expect(ids).not.toContain(3);
    expect(ids[ids.length - 1]).toBe(20);
  });
});

describe('nightText', () => {
  it('says what ran, and failures as failures', () => {
    expect(nightText('night', true, { ideas: [{ works: true }, { works: false }] })).toBe('Tried 2 ideas. 1 worked.');
    expect(nightText('night', true, { ideas: [{ works: false, reason: 'no-builder' }] })).toBe('Tried 1 idea. 0 worked. 1 need the helper model, which is not connected.');
    expect(nightText('night', true, { skipped: 'order' })).toBe('Did not run: the child asked for no night changes.');
    expect(nightText('night', false, { error: 'fork-not-healthy' })).toBe('Failed: fork-not-healthy.');
    expect(nightText('tidy', true, { filed: 2, indexed: 3, archived: 0, checkpoints: 14 })).toBe('Filed 2, indexed 3, archived 0. 14 checkpoints on the game computer.');
    expect(nightText('guest-reset', true, { reset: 2 })).toBe('Reset 2 guest computers.');
    expect(nightText('timing-sample', true, { pairs: 5 })).toBe('Timed 5 saves and 5 restores.');
    expect(nightText('weekly', true, { cards: 1 })).toBe('Made the weekly card.');
  });
  it('has a sentence for every skip reason', () => {
    for (const reason of NIGHT_SKIPS) expect(nightText('night', true, { skipped: reason })).toMatch(/^(Did not run|Nothing)/u);
  });
});

describe('weekly cards', () => {
  it('the note holds the counts it was given and nothing else', () => {
    const note = buildNote('Cat Game', '2026-12-27', { dots: 9, broken: 1, wentBack: 2, parked: 3, nightKept: 1, nightBinned: 0, inFolder: 8 });
    expect(note).toContain('Cat Game: week of 2026-12-27');
    expect(note).toContain('Versions made: 9');
    expect(note).toContain('Night tries kept: 1');
  });
  it('the card puts day one beside today and escapes what it is given', () => {
    const html = buildCard('Cat <Game>', { date: '2026-12-01', sentence: 'a cat game', playable: '<html>"one"</html>' }, { date: '2026-12-29', sentence: 'make the cat <b>green</b>', playable: null });
    expect(html).toContain('Cat &lt;Game&gt;: day one beside today');
    expect(html).toContain('Day one, 2026-12-01');
    expect(html).toContain('Today, 2026-12-29');
    expect(html).toContain('srcdoc="&lt;html&gt;&quot;one&quot;&lt;/html&gt;"');
    expect(html).not.toContain('<b>green</b>');
    expect(html).not.toContain('<script');
  });
  it('the sweater has one stitch a dot and marks the ones that did not work', () => {
    const html = buildSweaterCard('Cat Game', '2026-12-29', [{ seq: 1, sentence: 'a cat game', color: '#ff8800', works: true }, { seq: 2, sentence: 'x"y', color: 'red;}', works: false }]);
    expect(html.match(/<rect x="\d+" y="\d+" width="40"/gu)).toHaveLength(2);
    expect(html).toContain('#ff8800');
    expect(html).toContain('#888888');
    expect(html).toContain('(did not work)');
    expect(html).toContain('x&quot;y');
  });
});

describe('sites', () => {
  it('the stand-in list: which host a step would reach, and whether it is allowed', () => {
    expect(allowList(undefined)).toBeNull();
    expect(allowList('registry.npmjs.org, Fonts.Example.com ,')).toEqual(['registry.npmjs.org', 'fonts.example.com']);
    expect(hostOf('https://Packages.Example.com/npm/')).toBe('packages.example.com');
    expect(hostOf('not a url')).toBeNull();
    expect(hostsNamed("await fetch('https://cdn.example.org/a.wav'); fetch(`http://cdn.example.org/b`); fetch('https://fonts.example.com')")).toEqual(['cdn.example.org', 'fonts.example.com']);
    expect(notAllowed(['registry.npmjs.org'], ['registry.npmjs.org'])).toBeNull();
    expect(notAllowed(['registry.npmjs.org', 'cdn.example.org'], ['registry.npmjs.org'])).toBe('cdn.example.org');
    expect(notAllowed(['localhost', '127.0.0.1'], [])).toBeNull();
    // What the stand-in prints for a stopped step is read back as the same host.
    expect(blockedHost(blockedMessage('cdn.example.org'))).toBe('cdn.example.org');
  });

  it('asks the grown-up once a host, and never for a name that is not a host', () => {
    expect(siteAsk('cdn.example.org', [])).toBe('ask');
    expect(siteAsk('CDN.example.org', [{ kind: 'site', payload: { host: 'cdn.example.org' } }])).toBe('already-asked');
    expect(siteAsk('cdn.example.org', [{ kind: 'publish', payload: { host: 'cdn.example.org' } }])).toBe('ask');
    expect(siteAsk('localhost', [])).toBe('not-a-host');
    expect(siteAsk('10.0.0.1', [])).toBe('not-a-host');
  });

  it('finds the host a blocked step wanted', () => {
    expect(blockedHost('npm ERR! getaddrinfo ENOTFOUND fonts.example.com')).toBe('fonts.example.com');
    expect(blockedHost('curl: (6) Could not resolve host: cdn.example.org')).toBe('cdn.example.org');
    expect(blockedHost('connect ECONNREFUSED 127.0.0.1:80')).toBeNull();
    expect(blockedHost('all fine')).toBeNull();
  });
  it('shows each request with its status and the exact command', () => {
    const view = sitesView([
      { id: 1, kind: 'site', payload: { host: 'fonts.example.com' }, decision: 'yes', decidedAt: '2026-12-28T10:00:00Z' },
      { id: 2, kind: 'site', payload: { host: 'cdn.example.org' }, decision: 'yes', decidedAt: '2026-12-01T10:00:00Z' },
      { id: 3, kind: 'site', payload: { host: 'done.example.org' }, decision: 'yes', decidedAt: '2026-12-01T10:00:00Z' },
      { id: 4, kind: 'site', payload: { host: 'no.example.org' }, decision: 'no', decidedAt: '2026-12-01T10:00:00Z' },
      { id: 5, kind: 'site', payload: { host: 'wait.example.org' }, decision: null, decidedAt: null },
      { id: 6, kind: 'site', payload: { host: 'localhost' }, decision: 'yes', decidedAt: null },
      { id: 7, kind: 'publish', payload: {}, decision: 'yes', decidedAt: null },
    ], { 'done.example.org': '2026-12-02T00:00:00Z' }, 'sample', '2026-12-29T00:00:00Z');
    expect(view.requests.map((r) => [r.id, r.status])).toEqual([[1, 'approved-not-applied'], [2, 'not-applied'], [3, 'applied'], [4, 'no'], [5, 'waiting']]);
    expect(view.requests[0]?.command).toBe('pnpm setup:sprites --allow-site fonts.example.com --alias sample');
    expect(view.requests[2]?.command).toBeNull();
    expect(view.allowed).toEqual(['package registries', 'the Sprites gateway', 'fonts.example.com (approved, not applied yet)', 'cdn.example.org (approved, not applied yet)', 'done.example.org']);
  });
});
