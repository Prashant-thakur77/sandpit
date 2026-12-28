import { describe, expect, it } from 'vitest';
import {
  DestroyRefusedError,
  DriverNameError,
  assertCheckpointId,
  assertMayDestroy,
  assertSpriteName,
  isValidCheckpointId,
  isValidSpriteName,
  mayDestroy,
} from '../src/index.js';

describe('Sprite names', () => {
  it('accepts the names in the contract', () => {
    for (const name of ['line', 'pit-sample', 'pit-sample-b', 'pit-sample-ahead', 'guest-1', 'guest-git', 'wreck-12']) {
      expect(isValidSpriteName(name)).toBe(true);
    }
  });

  it('refuses anything else', () => {
    const bad = ['', 'Pit', 'pit_sample', 'pit sample', '../x', 'a/b', 'a.b', '-pit', 'pit-', 'pit--x', 'x'.repeat(64), 'pit\n', 7, null, undefined];
    for (const name of bad) {
      expect(isValidSpriteName(name)).toBe(false);
      expect(() => assertSpriteName(name)).toThrow(DriverNameError);
    }
  });
});

describe('checkpoint ids', () => {
  it('accepts the ids in the contract', () => {
    for (const id of ['d12', 'pre12', 'golden', 'ready', 'ahead7', 'A-b-9', 'x'.repeat(64)]) {
      expect(isValidCheckpointId(id)).toBe(true);
    }
  });

  it('refuses anything else', () => {
    for (const id of ['', 'a_b', 'a.b', 'a/b', '..', '-a', 'a b', 'x'.repeat(65), 3, null]) {
      expect(isValidCheckpointId(id)).toBe(false);
      expect(() => assertCheckpointId(id)).toThrow(DriverNameError);
    }
  });
});

describe('destroy guard', () => {
  it('allows only throwaway Sprites', () => {
    for (const name of ['guest-1', 'guest-git', 'wreck-3', 'pit-sample-b', 'pit-sample-ahead']) {
      expect(mayDestroy(name)).toBe(true);
    }
    for (const name of ['line', 'pit-sample', 'pit-guest-1', 'bob']) {
      expect(mayDestroy(name)).toBe(false);
      expect(() => assertMayDestroy(name)).toThrow(DestroyRefusedError);
    }
  });

  it('allows any name only with SANDPIT_ALLOW_DESTROY_ANY=1', () => {
    expect(mayDestroy('line', { SANDPIT_ALLOW_DESTROY_ANY: '1' })).toBe(true);
    expect(mayDestroy('line', { SANDPIT_ALLOW_DESTROY_ANY: '0' })).toBe(false);
    expect(mayDestroy('line', { SANDPIT_ALLOW_DESTROY_ANY: 'true' })).toBe(false);
    expect(() => assertMayDestroy('../line', { SANDPIT_ALLOW_DESTROY_ANY: '1' })).toThrow(DriverNameError);
  });
});
