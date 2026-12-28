// The terminal pane shows names and sizes, never who owns the files on the machine under it.
// Also the guest page's rule for when "This game is broken" still holds.
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOOK, look } from '../src/index.js';
import { NO_NOTE, noteAfterLine, noteAfterMove } from '../web/tryState.js';
import { cleanTemp, get, makeLine } from './helpers.js';
import type { TestLine } from './helpers.js';

let t: TestLine;

beforeAll(async () => {
  t = await makeLine('terminal');
}, 300_000);

afterAll(async () => {
  await t?.close();
  cleanTemp();
});

const whole = (text: string, word: string): boolean => new RegExp(`(^|[^A-Za-z0-9_-])${word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}([^A-Za-z0-9_-]|$)`, 'mu').test(text);

describe('/api/terminal on a real local pit', () => {
  it('lists the game folder without the owner or the group of this machine', async () => {
    const res = await get(t.app, '/api/terminal?scope=me');
    expect(res.status).toBe(200);
    const pane = (await res.json()) as { mine: string; twin: string | null; where: string };
    const user = userInfo().username;
    const group = execFileSync('id', ['-gn'], { encoding: 'utf8' }).trim();
    expect(user).not.toBe('');
    expect(group).not.toBe('');
    expect(pane.mine).toContain('game.json');
    expect(pane.mine).toContain('$ ls -la ~/game');
    expect(whole(pane.mine, user), pane.mine).toBe(false);
    expect(whole(pane.mine, group), pane.mine).toBe(false);
    expect(pane.mine).not.toContain(t.dataDir);
    // Still a readable listing: folders are marked, and a file has its size beside its name.
    expect(pane.mine).toMatch(/^d[rwx-]{9}\s+\d+\s+\d+ .* node_modules$/mu);
    expect(pane.mine).toMatch(/^-[rwx-]{9}\s+\d+\s+\d+ .* game\.json$/mu);
    expect(pane.twin).toBeNull();
  });

  it('keeps the names out of the look taken before and after a wreck too', async () => {
    const text = await look(t.world, 'pit-sample', LOOK);
    expect(text).toContain('game.json');
    expect(whole(text, userInfo().username), text).toBe(false);
    expect(whole(text, execFileSync('id', ['-gn'], { encoding: 'utf8' }).trim()), text).toBe(false);
  });
});

describe('the line that says the game is broken', () => {
  const broken = { text: 'This game is broken. Pull the line back one dot.', broke: true };
  const other = { text: 'That did not break the game.', broke: false };

  it('clears after a go-back that plays', () => {
    expect(noteAfterMove(broken, true)).toEqual(NO_NOTE);
  });
  it('stays after a go-back that left the game broken', () => {
    expect(noteAfterMove(broken, false)).toBe(broken);
  });
  it('leaves any other note alone', () => {
    expect(noteAfterMove(other, true)).toBe(other);
    expect(noteAfterLine(other, { loaded: true, working: true, wrecking: false })).toBe(other);
  });
  it('clears when the line, read again, says the game is no longer fallen', () => {
    expect(noteAfterLine(broken, { loaded: true, working: true, wrecking: false })).toEqual(NO_NOTE);
  });
  it('stays while the game is still fallen, before the line is read, and while a wreck runs', () => {
    expect(noteAfterLine(broken, { loaded: true, working: false, wrecking: false })).toBe(broken);
    expect(noteAfterLine(broken, { loaded: false, working: true, wrecking: false })).toBe(broken);
    expect(noteAfterLine(broken, { loaded: true, working: true, wrecking: true })).toBe(broken);
  });
});
