// The wrecks a guest may press are tied to the evidence: each one broke the game in every measured run.
// A wreck that the evidence leaves out of the rates (it never broke the game, or only sometimes) is not offered.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { A } from '../../apps/line/web/copy/adult.js';
import { readReportInput } from '../../bench/src/report.js';
import { summarizeWrecks } from '../../bench/src/tables.js';

const repo = resolve(import.meta.dirname, '..', '..');
const scripted = JSON.parse(readFileSync(join(repo, 'bench', 'wrecks', 'scripted.json'), 'utf8')) as { id: string; guest: boolean }[];
const guestIds = scripted.filter((w) => w.guest).map((w) => w.id);

describe('the wrecks a guest is offered', () => {
  it('each broke the game in every measured run of the evidence', async () => {
    const input = await readReportInput(join(repo, 'docs', 'evidence'));
    const ours = summarizeWrecks(input.wrecks.filter((line) => line.origin === 'scripted'));
    expect(guestIds.length).toBeGreaterThan(0);
    for (const id of guestIds) {
      const found = ours.filter((w) => w.wreck_id === id);
      expect(found.length, `${id} has no run in docs/evidence`).toBeGreaterThan(0);
      for (const w of found) {
        expect(w.measured, id).toBeGreaterThan(0);
        expect(w.counted, `${id} did not break the game every time`).toBe(true);
      }
    }
  });

  it('the buttons are the guest wrecks of the scripted list, and no other', () => {
    const buttons = A.wrecks.map(([id]) => id);
    expect(new Set(buttons).size).toBe(buttons.length);
    // "Wreck everything" is the big button; the list under it is every other guest wreck.
    expect([...buttons].sort()).toEqual(guestIds.filter((id) => id !== 'everything').sort());
    expect(guestIds).toContain('everything');
  });

  it('leaves out the wrecks that never broke the game', () => {
    for (const id of ['kit-broken', 'disk-junk', 'history-gone', 'no-op']) expect(guestIds).not.toContain(id);
  });
});
