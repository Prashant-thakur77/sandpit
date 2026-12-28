import { describe, expect, it } from 'vitest';
import { controlView } from '../src/control.js';
import type { ControlFormSeen, ControlReportSeen } from '../src/control.js';

const form = (name: string, over: Partial<ControlFormSeen> = {}): ControlFormSeen => ({ name, form: `sprite-env sprite ${name} {name}`, verified: false, readOnly: false, probed: false, ok: null, detail: '', ...over });
const report = (over: Partial<ControlReportSeen> = {}): ControlReportSeen => ({
  at: '2026-12-29T10:00:00.000Z', sprite: 'pit-sample', toolFound: true, help: '', pit: { health: true, checkpoints: true }, ways: {},
  forms: [form('get', { readOnly: true, probed: true, ok: true }), form('list', { readOnly: true, probed: true, ok: false, detail: 'unknown command "list"' }), form('restore')],
  ...over,
});

describe('control: what the grown-up page says', () => {
  it('says plainly when nothing real is controlled, or when a token is used', () => {
    expect(controlView('local', null)).toMatchObject({ mode: 'local', rows: [], attention: false });
    expect(controlView('local', null).lines[0]).toContain('laptop stand-in');
    expect(controlView('direct', report()).rows).toEqual([]);
    expect(controlView('direct', null).lines[0]).toContain('token');
  });

  it('asks for attention before the first self-test under grants', () => {
    const view = controlView('grants', null);
    expect(view.attention).toBe(true);
    expect(view.lines.join(' ')).toContain('has not run yet');
  });

  it('gives each form a state, counts them, and points at the one file to correct', () => {
    const view = controlView('grants', report());
    expect(view.rows.map((r) => [r.name, r.state])).toEqual([['get', 'works'], ['list', 'failed'], ['restore', 'not tried yet']]);
    expect(view.rows[1]?.note).toBe('It said: unknown command "list"');
    expect(view.rows[2]?.note).toContain('does not run it');
    expect(view.lines).toContain('1 command forms worked, 1 failed, 1 are not tried yet.');
    expect(view.lines.at(-1)).toContain('commands.json');
    expect(view).toMatchObject({ checkedAt: '2026-12-29T10:00:00.000Z', attention: true });
  });

  it('says which other way an operation went, and when the tool or the pit is missing', () => {
    const view = controlView('grants', report({ toolFound: false, pit: { health: false, checkpoints: false }, ways: { checkpoint: 'pit', stop: 'idle' }, forms: [form('checkpoint', { ok: false, detail: 'no' }), form('stop', { ok: false }), form('get', { readOnly: true, ok: true })] }));
    expect(view.rows[0]?.note).toBe("It said: no Done through the game computer's own helper instead.");
    expect(view.rows[1]?.note).toBe('Left to go to sleep by itself instead.');
    expect(view.lines.join(' ')).toMatch(/was not found.*did not answer/u);
    expect(controlView('grants', report({ forms: [form('get', { readOnly: true, ok: true })] })).attention).toBe(false);
  });
});
