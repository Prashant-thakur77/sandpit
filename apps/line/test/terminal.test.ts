// The terminal pane shows names and sizes, never who owns the files on the machine under it.
// Also the guest page's rule for when "This game is broken" still holds.
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOOK, look } from '../src/index.js';
import { CONFIRM_GUARD_MS, NO_NOTE, NO_PRESS, noteAfterLine, noteAfterMove, tryIntro, wreckPress } from '../web/tryState.js';
import type { WreckEvent, WreckPress } from '../web/tryState.js';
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

describe('the start screen of the guest page', () => {
  it('is told where the guest machines are before a visit starts', async () => {
    const res = await get(t.app, '/api/try/state');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: 'stand-in', live: false, where: 'laptop stand-in' });
  });

  it('on the laptop stand-in says it is a copy on this laptop, with the badge, and never "a real computer"', () => {
    const intro = tryIntro('stand-in');
    expect(intro.badge).toBe('Laptop stand-in');
    expect(intro.lines[0]).toBe('You get a small cat game. It is a copy of the game on this laptop.');
    expect(`${intro.lines.join(' ')} ${intro.soft}`).not.toMatch(/real computer/iu);
  });

  it('says "a real computer" only when the machines are real, and claims nothing before it knows', () => {
    expect(tryIntro('live').lines.join(' ')).toContain('a real computer');
    expect(tryIntro('live').badge).toBe('Live');
    const unknown = tryIntro(null);
    expect(unknown.badge).toBeNull();
    expect(`${unknown.lines.join(' ')} ${unknown.soft}`).not.toMatch(/real computer|laptop/iu);
  });
});

describe('the red button', () => {
  const idle = { off: false, plain: false };
  const run = (events: WreckEvent[], ctx = idle, from: WreckPress = NO_PRESS): { state: WreckPress; wrecks: string[]; timers: string[] } => {
    let state = from;
    const wrecks: string[] = [];
    const timers: string[] = [];
    for (const ev of events) {
      const step = wreckPress(state, ev, ctx);
      state = step.state;
      if (step.wreck !== undefined) wrecks.push(step.wreck);
      if (step.timer !== undefined) timers.push(step.timer);
    }
    return { state, wrecks, timers };
  };

  it('a pointer held for the second wrecks, with no "Wreck it?"', () => {
    const r = run([{ type: 'pointer-down', button: 0 }, { type: 'held' }, { type: 'pointer-end' }, { type: 'click', at: 1300 }]);
    expect(r.wrecks).toEqual(['everything']);
    expect(r.timers[0]).toBe('start');
    expect(r.state.confirm).toBeNull();
  });

  it('a hold is not cut short when focus moves away', () => {
    const r = run([{ type: 'pointer-down', button: 0 }, { type: 'blur' }]);
    expect(r.state.holding).toBe(true);
    expect(r.timers).toEqual(['start']);
    expect(run([{ type: 'held' }], idle, r.state).wrecks).toEqual(['everything']);
  });

  it('lifting early or sliding off stops the hold and wrecks nothing', () => {
    const r = run([{ type: 'pointer-down', button: 0 }, { type: 'pointer-end' }, { type: 'held' }]);
    expect(r.wrecks).toEqual([]);
    expect(r.timers).toEqual(['start', 'stop']);
    expect(r.state.holding).toBe(false);
  });

  it('a press (a click, Enter or Space) asks "Wreck it?", and a second press on Yes wrecks', () => {
    const asked = run([{ type: 'click', at: 1000 }]);
    expect(asked.wrecks).toEqual([]);
    expect(asked.state.confirm).toBe('everything');
    expect(run([{ type: 'yes', at: 1000 + CONFIRM_GUARD_MS }], idle, asked.state).wrecks).toEqual(['everything']);
    expect(run([{ type: 'no' }], idle, asked.state)).toMatchObject({ wrecks: [], state: { confirm: null } });
  });

  it('a key held down or a double press does not answer Yes', () => {
    const asked = run([{ type: 'click', at: 1000 }]);
    expect(run([{ type: 'yes', at: 1050 }], idle, asked.state).wrecks).toEqual([]);
    expect(run([{ type: 'yes', at: 5000, repeat: true }], idle, asked.state).wrecks).toEqual([]);
    expect(run([{ type: 'yes', at: 5000 }]).wrecks).toEqual([]);
  });

  it('plain mode has no hold: press, then confirm', () => {
    const plain = { off: false, plain: true };
    const r = run([{ type: 'pointer-down', button: 0 }, { type: 'held' }, { type: 'pointer-end' }, { type: 'click', at: 2000 }], plain);
    expect(r.wrecks).toEqual([]);
    expect(r.timers).toEqual(['stop']);
    expect(r.state.confirm).toBe('everything');
  });

  it('does nothing while a wreck runs or none are left, and the right mouse button does not hold', () => {
    expect(run([{ type: 'pointer-down', button: 0 }, { type: 'held' }, { type: 'click', at: 1 }, { type: 'yes', at: 9000 }], { off: true, plain: false }).wrecks).toEqual([]);
    expect(run([{ type: 'pointer-down', button: 2 }]).state.holding).toBe(false);
    expect(run([{ type: 'pick', id: 'packages-gone', at: 0 }, { type: 'yes', at: 900 }]).wrecks).toEqual(['packages-gone']);
  });
});

