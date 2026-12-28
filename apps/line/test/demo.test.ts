// The offline demo gives the same line every time.
import { afterAll, describe, expect, it } from 'vitest';
import { demoPort, runDemo } from '../../../scripts/demo.js';
import type { DemoDot } from '../../../scripts/demo.js';
import { SAMPLE_SENTENCES } from '../src/index.js';
import { cleanTemp, sharedBuilds, tempData } from './helpers.js';

afterAll(() => {
  cleanTemp();
});

describe('pnpm demo', () => {
  it('listens on the port SANDPIT_PORT names, unless a port is given', () => {
    expect(demoPort(undefined, { SANDPIT_PORT: '9911' })).toBe(9911);
    expect(demoPort(0, { SANDPIT_PORT: '9911' })).toBe(0);
    expect(demoPort(undefined, {})).toBe(8787);
    expect(demoPort(undefined, { SANDPIT_PORT: 'abc' })).toBe(8787);
    expect(demoPort(undefined, { SANDPIT_PORT: '70000' })).toBe(8787);
  });

  it('gives identical dot lists on three runs: sentences, works flags and game.json hashes', async () => {
    const { kitTgz } = sharedBuilds();
    const dataRoot = tempData('demo', 300);
    const runs: DemoDot[][] = [];
    const offers: DemoDot[][] = [];
    for (let i = 0; i < 3; i += 1) {
      const lines: string[] = [];
      const result = await runDemo({ dataRoot, port: 0, print: (text) => { lines.push(text); }, env: { SANDPIT_KIT_TGZ: kitTgz } });
      await result.line.close();
      expect(result.failures, lines.join('\n')).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.seconds).toBeLessThan(60);
      expect(lines.some((l) => l.startsWith('wrecked: play-test says '))).toBe(true);
      expect(lines.some((l) => /^back to dot \d+ in \d+\.\d+s \(laptop stand-in\)$/u.test(l))).toBe(true);
      expect(lines.some((l) => l.startsWith('memory: '))).toBe(true);
      // The parked idea was tried at night on a copy, by the rule path, and waits as the morning offer.
      expect(lines.some((l) => /^night: tried "make the sky dark blue" on pit-sample-b \(laptop stand-in\): works, rule$/u.test(l))).toBe(true);
      expect(lines.some((l) => l.startsWith('morning offer: "make the sky dark blue" as dot '))).toBe(true);
      runs.push(result.dots);
      offers.push(result.offers);
    }
    expect(offers[0]).toHaveLength(1);
    expect(offers[0]?.[0]).toMatchObject({ sentence: 'make the sky dark blue', works: true, path: 'rule' });
    expect(offers[1]).toEqual(offers[0]);
    expect(offers[2]).toEqual(offers[0]);
    expect(runs[0]?.map((d) => d.sentence)).toEqual(['a cat game', ...SAMPLE_SENTENCES.slice(0, 8)]);
    expect(runs[0]?.every((d) => d.works && typeof d.gameSha === 'string' && /^[0-9a-f]{64}$/u.test(d.gameSha))).toBe(true);
    expect(runs[1]).toEqual(runs[0]);
    expect(runs[2]).toEqual(runs[0]);
  }, 240_000);
});
