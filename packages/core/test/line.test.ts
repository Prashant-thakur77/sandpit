import { describe, expect, it } from 'vitest';
import { ACT_KINDS, actText, isActKind } from '../src/acts.js';
import { buildReceipt, canMoveTo, deletePreCheckpoint, dotCheckpoint, isFallen, lastWorking, lastWorkingBefore, mayDestroy, preCheckpoint, receiptLines, stepsBack, validCheckpointId, viewDots } from '../src/line.js';
import type { ReceiptInput } from '../src/line.js';
import { SPEAK_MAX_CHARS, cutForSpeech, shouldSpeak } from '../src/speak.js';
import type { SpokenKind } from '../src/speak.js';
import type { OrderRow } from '../src/types.js';
import { at, dot } from './fixtures.js';

const chain = () => [
  dot({ id: 1, kind: 'start', parentDot: null }), dot({ id: 2, parentDot: 1 }), dot({ id: 3, parentDot: 2, works: false }),
  dot({ id: 4, parentDot: 3, works: false }), dot({ id: 5, parentDot: 2 }),
];

const receipt = (over: Partial<ReceiptInput> = {}): ReceiptInput => ({
  moveId: 1, how: 'pull', fromDot: 5, toDot: 2, sprite: 'me', checkpointId: 'd2', restored: true, switched: false,
  bootBefore: 'boot-a', bootAfter: 'boot-b', ms: 1840, msToPlaying: 2500, notebookHashBefore: 'abc', notebookHashAfter: 'abc',
  aheadSprite: null, kept: [], carryDot: null, filesFrom: null, scope: 'machine',
  verdict: { works: true, reason: 'ok', movedPx: 120, hashChanges: 30, ms: 800, checkedBuild: true }, where: 'laptop stand-in', ...over,
});

describe('line: the last one that worked (L21)', () => {
  it('is the current dot when it works', () => {
    expect(lastWorking(chain(), 5)).toBe(5);
    expect(lastWorking(chain(), 2)).toBe(2);
  });

  it('walks back over broken dots to the nearest working one', () => {
    expect(lastWorking(chain(), 4)).toBe(2);
    expect(lastWorking(chain(), 3)).toBe(2);
  });

  it('skips a working files-only dot that has no file to bring back', () => {
    const dots = [dot({ id: 1, kind: 'start', parentDot: null }), dot({ id: 2, parentDot: 1, scope: 'files' }), dot({ id: 3, parentDot: 2, works: false })];
    expect(lastWorking(dots, 3)).toBe(1);
    const withFile = dots.map((d) => (d.id === 2 ? { ...d, folderFileId: 'f1' } : d));
    expect(lastWorking(withFile, 3)).toBe(2);
    expect(canMoveTo(dot({ scope: 'files', folderFileId: null }))).toBe(false);
    expect(canMoveTo(dot({ scope: 'machine' }))).toBe(true);
  });

  it('falls back to the start dot, and is null on an empty line', () => {
    const dots = [dot({ id: 1, kind: 'start', parentDot: null, works: false }), dot({ id: 2, parentDot: 1, works: false })];
    expect(lastWorking(dots, 2)).toBe(1);
    expect(lastWorking(dots, 99)).toBe(1);
    expect(lastWorking([], 1)).toBeNull();
  });

  it('does not loop on a line that points at itself', () => {
    const dots = [dot({ id: 1, parentDot: 2, works: false }), dot({ id: 2, parentDot: 1, works: false })];
    expect(lastWorking(dots, 1)).toBeNull();
  });

  it('the dot to go back to after a broken one is never the broken dot', () => {
    expect(lastWorkingBefore(chain(), 4)).toBe(2);
    expect(lastWorkingBefore(chain(), 3)).toBe(2);
    expect(lastWorkingBefore(chain(), 1)).toBeNull();
    expect(lastWorkingBefore(chain(), 99)).toBeNull();
    const none = [dot({ id: 1, kind: 'start', parentDot: null, works: false }), dot({ id: 2, parentDot: 1, works: false })];
    expect(lastWorkingBefore(none, 2)).toBeNull();
  });

  it('steps back along the line', () => {
    expect(stepsBack(chain(), 4, 1)).toBe(3);
    expect(stepsBack(chain(), 4, 2)).toBe(2);
    expect(stepsBack(chain(), 4, 3)).toBe(1);
    expect(stepsBack(chain(), 4, 4)).toBeNull();
    expect(stepsBack(chain(), 5, 1)).toBe(2);
    expect(stepsBack(chain(), 5, 0)).toBeNull();
    expect(stepsBack(chain(), 5, 1.5)).toBeNull();
    expect(stepsBack(chain(), 99, 1)).toBeNull();
  });

  it('the game has fallen when a dot marked working fails a fresh play-test', () => {
    expect(isFallen({ works: true }, { works: false })).toBe(true);
    expect(isFallen({ works: true }, { works: true })).toBe(false);
    expect(isFallen({ works: false }, { works: false })).toBe(false);
    expect(isFallen(null, { works: false })).toBe(false);
    expect(isFallen({ works: true }, null)).toBe(false);
  });

  it('dots as the page draws them', () => {
    const v = viewDots([dot({ id: 2, seq: 2, summary: 'The sky is pink now.', color: '#ff7eb6' }), dot({ id: 1, seq: 1, kind: 'start', path: null }), dot({ id: 3, seq: 3 })], 2, [3], []);
    expect(v.map((d) => d.id)).toEqual([1, 2, 3]);
    expect(v[1]).toMatchObject({ id: 2, isCurrent: true, isAhead: false, summary: 'The sky is pink now.', color: '#ff7eb6', scope: 'machine', folderVersion: null });
    expect(v[2]).toMatchObject({ isCurrent: false, isAhead: true, summary: '', color: '#888888', holder: '' });
    expect(viewDots([dot({ id: 1 }), dot({ id: 2 })], null, [], [2]).map((d) => d.id)).toEqual([1]);
  });
});

describe('line: receipts (L11)', () => {
  it('works out the fresh start, the seconds and the Notebook check from its own values', () => {
    const r = buildReceipt(receipt());
    expect(r.bootChanged).toBe(true);
    expect(r.seconds).toBe(1.8);
    expect(r.notebookUnchanged).toBe(true);
    expect(receiptLines(r, 'make the cat purple')).toEqual([
      'You went back', 'To: make the cat purple', 'Save name: d2', 'The computer started fresh: yes', 'It took 1.8 seconds', 'Your Notebook is the same as before: yes',
    ]);
  });

  it('says no when the values say no', () => {
    const same = buildReceipt(receipt({ bootAfter: 'boot-a', notebookHashAfter: 'xyz', how: 'forward', checkpointId: '', ms: 3000 }));
    expect(same.bootChanged).toBe(false);
    expect(same.notebookUnchanged).toBe(false);
    expect(receiptLines(same, 'x')).toEqual(['You went forward', 'To: x', 'Save name: none', 'The computer started fresh: no', 'It took 3.0 seconds', 'Your Notebook is the same as before: no']);
  });

  it('never says yes on missing values', () => {
    const r = buildReceipt(receipt({ bootBefore: '', bootAfter: 'boot-b', notebookHashBefore: '', notebookHashAfter: '' }));
    expect(r.bootChanged).toBe(false);
    expect(r.notebookUnchanged).toBe(false);
  });

  it('checkpoint names', () => {
    expect(dotCheckpoint(12)).toBe('d12');
    expect(preCheckpoint(12)).toBe('pre12');
    expect(validCheckpointId('d12')).toBe(true);
    expect(validCheckpointId('v1-abc')).toBe(true);
    for (const bad of ['', 'd 1', 'd1;rm', '../x', 'x'.repeat(65)]) expect(validCheckpointId(bad)).toBe(false);
    expect(deletePreCheckpoint({ works: true })).toBe(true);
    expect(deletePreCheckpoint({ works: false })).toBe(false);
  });

  it('a machine that holds a game is never destroyed', () => {
    const games = [{ sprite: 'me' }, { sprite: 'me-b' }];
    expect(mayDestroy('me', games)).toBe(false);
    expect(mayDestroy('me-b', games)).toBe(false);
    expect(mayDestroy('guest-abc', games)).toBe(true);
    expect(mayDestroy('wreck-1', games)).toBe(true);
    expect(mayDestroy('me-ahead', games)).toBe(true);
    expect(mayDestroy('other-b', games)).toBe(true);
    expect(mayDestroy('something', games)).toBe(false);
  });
});

describe('acts log (notebook test 16)', () => {
  it('has 13 kinds, each with text and a because', () => {
    expect(ACT_KINDS.length).toBe(13);
    for (const kind of ACT_KINDS) {
      const a = actText(kind, { said: 'when it breaks go back', sentence: 'add a dragon', n: 3 });
      expect(a?.text.length).toBeGreaterThan(10);
      expect(a?.because.length).toBeGreaterThan(5);
      expect(`${a?.text} ${a?.because}`).not.toMatch(/<\w+>|undefined|[\u2012-\u2015]|\b(first|only)\b/u);
    }
  });

  it('fills in the child\'s own words', () => {
    expect(actText('went-back', { said: 'When it breaks, go back for me' })).toEqual({ text: 'Your game broke, so I went back to the last one that worked.', because: 'You told me: "When it breaks, go back for me"' });
    expect(actText('night-tried', { sentence: 'add a dragon' })?.text).toBe('I tried your idea "add a dragon" on a copy while you were away.');
    expect(actText('caught-up', { n: 4 })?.text).toBe('I filed 4 versions that were waiting.');
    expect(actText('said-no')?.because).toBe('It had a personal detail in it.');
    expect(actText('said-no', { why: 'not-about-game' })?.because).toBe('It was not about your game.');
  });

  it('a kind that is not one of the 13 has no text', () => {
    expect(actText('deleted-everything')).toBeNull();
    expect(actText('toString')).toBeNull();
    expect(isActKind('opener')).toBe(true);
  });
});

describe('speak', () => {
  const order = (crossed = false): OrderRow[] => [{ id: 1, key: 'read-aloud', said: 'read it out loud', createdAt: at(0), crossedAt: crossed ? at(1) : null }];

  it.each(['opener', 'error', 'act', 'grown-up-answer', 'morning-offer', 'read-back'] as SpokenKind[])('%s is read with sound on, whatever the orders', (kind) => {
    expect(shouldSpeak(kind, [], true)).toBe(true);
    expect(shouldSpeak(kind, order(), false)).toBe(false);
  });

  it.each(['what-changed', 'review'] as SpokenKind[])('%s is read when the read-aloud order is on', (kind) => {
    expect(shouldSpeak(kind, order(), true)).toBe(true);
    expect(shouldSpeak(kind, [], true)).toBe(false);
    expect(shouldSpeak(kind, order(true), true)).toBe(false);
    expect(shouldSpeak(kind, order(), false)).toBe(false);
  });

  it.each(['step', 'heard', 'page'] as SpokenKind[])('%s is never read', (kind) => {
    expect(shouldSpeak(kind, order(), true)).toBe(false);
  });

  it('long text is cut at the last full stop before 200 characters', () => {
    expect(cutForSpeech('  Short one.  ')).toBe('Short one.');
    const long = `${'The cat is purple now. '.repeat(12)}`;
    const cut = cutForSpeech(long);
    expect(cut.length).toBeLessThanOrEqual(SPEAK_MAX_CHARS);
    expect(cut.endsWith('now.')).toBe(true);
    expect(cutForSpeech('x'.repeat(300))).toBe('x'.repeat(200));
    expect(cutForSpeech('x'.repeat(200))).toBe('x'.repeat(200));
  });
});
