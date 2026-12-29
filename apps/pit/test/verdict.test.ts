// What the pit keeps from the play-test's answer.

import { describe, expect, it } from 'vitest';
import { GOLDEN_TEMPLATES } from '../src/golden.js';
import { readChecks, readPlaytest } from '../src/sandpit.js';

function ran(json: unknown, code: number): Parameters<typeof readPlaytest>[0] {
  return { code, stdout: `${JSON.stringify(json)}\n`, stderr: '', ms: 12, timedOut: false, missing: false } as Parameters<typeof readPlaytest>[0];
}

const check = { id: 'see', name: 'Things fall from the sky', seen: 'Nothing falls from the sky.', ok: false, decides: true };

describe('readChecks', () => {
  it('keeps the plain fields and drops anything else', () => {
    expect(readChecks([{ ...check, extra: 'x' }])).toEqual([check]);
    expect(readChecks([{ name: 'a', seen: 'b', ok: true }])).toEqual([{ id: '', name: 'a', seen: 'b', ok: true, decides: false }]);
  });

  it('drops rows that are not checks and keeps at most 30', () => {
    expect(readChecks('no')).toEqual([]);
    expect(readChecks([null, 4, { name: 'a' }, { name: 'a', seen: 'b', ok: 'yes' }])).toEqual([]);
    expect(readChecks(Array.from({ length: 50 }, () => check))).toHaveLength(30);
  });

  it('cuts long words short', () => {
    const [out] = readChecks([{ id: 'i'.repeat(99), name: 'n'.repeat(999), seen: 's'.repeat(999), ok: true, decides: true }]);
    expect([out?.id.length, out?.name.length, out?.seen.length]).toEqual([40, 120, 200]);
  });
});

describe('readPlaytest', () => {
  const base = { movedPx: 40, hashChanges: 300, ms: 20, checkedBuild: false };

  it('takes each of the newer reasons as not working, with its checks', () => {
    for (const reason of ['nothing-to-see', 'no-score', 'cannot-win', 'falls-forever'] as const) {
      const verdict = readPlaytest(ran({ ...base, works: false, reason, detail: check.seen, checks: [check] }, 1));
      expect(verdict).toMatchObject({ works: false, reason, detail: check.seen, checks: [check] });
    }
  });

  it('keeps the checks of a working game and leaves the field out when there are none', () => {
    const ok = { ...check, ok: true };
    expect(readPlaytest(ran({ ...base, works: true, reason: 'ok', checkedBuild: true, checks: [ok] }, 0)).checks).toEqual([ok]);
    expect('checks' in readPlaytest(ran({ ...base, works: true, reason: 'ok', checkedBuild: true }, 0))).toBe(false);
  });

  it('never says works for a reason it does not know or an exit code that disagrees', () => {
    expect(readPlaytest(ran({ ...base, works: true, reason: 'fine' }, 0)).works).toBe(false);
    expect(readPlaytest(ran({ ...base, works: true, reason: 'ok', checks: [check] }, 1)).works).toBe(false);
  });
});

describe('the golden pit', () => {
  it('can be made from every kind', () => {
    expect(GOLDEN_TEMPLATES).toEqual(['cat', 'space', 'maze', 'runner', 'catcher', 'bounce']);
  });
});
