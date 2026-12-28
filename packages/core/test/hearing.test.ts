import { describe, expect, it } from 'vitest';
import { HEAR_MAX_BYTES, clipRefusal, maySpeak, rateOk, rememberSpoken, shouldPause } from '../src/hearing.js';

describe('hearing', () => {
  it('pauses when any word is under half sure', () => {
    expect(shouldPause([])).toBe(false);
    expect(shouldPause([{ confidence: 0.99 }, { confidence: 0.5 }])).toBe(false);
    expect(shouldPause([{ confidence: 0.99 }, { confidence: 0.49 }])).toBe(true);
  });

  it('refuses a clip that is not audio or is too big', () => {
    expect(clipRefusal('audio/webm;codecs=opus', 1000)).toBeNull();
    expect(clipRefusal('application/json', 10)).toBe('not-audio');
    expect(clipRefusal(undefined, 10)).toBe('not-audio');
    expect(clipRefusal('audio/webm', HEAR_MAX_BYTES)).toBeNull();
    expect(clipRefusal('audio/webm', HEAR_MAX_BYTES + 1)).toBe('too-big');
  });

  it('counts requests in a rolling minute', () => {
    let times: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const r = rateOk(times, 1000 + i, 20);
      expect(r.ok).toBe(true);
      times = r.times;
    }
    expect(rateOk(times, 1100, 20).ok).toBe(false);
    expect(rateOk(times, 62000, 20).ok).toBe(true);
  });

  it('speaks lines the server sent in the last five minutes and nothing else', () => {
    let ring = rememberSpoken([], 'It broke, so I went back for you.', 1000);
    expect(maySpeak(ring, 'It broke, so I went back for you.', 2000)).toBe(true);
    expect(maySpeak(ring, 'anything else', 2000)).toBe(false);
    expect(maySpeak(ring, 'It broke, so I went back for you.', 1000 + 300001)).toBe(false);
    for (let i = 0; i < 25; i += 1) ring = rememberSpoken(ring, `line ${i}`, 3000 + i);
    expect(ring).toHaveLength(20);
    expect(maySpeak(ring, 'line 0', 4000)).toBe(false);
    expect(maySpeak(ring, 'line 24', 4000)).toBe(true);
    expect(rememberSpoken(ring, '  ', 5000)).toHaveLength(20);
  });
});
