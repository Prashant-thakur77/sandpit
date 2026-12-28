import { describe, expect, it } from 'vitest';
import { ERROR_CODES, ERROR_ROWS, KNOWN_RULES, LINE_KEYS, STEPS, allChildCopy, causeOfSchemaErrors, causeOfVerdict, errorText, line, nextStep, reviewLabel, sortedLabel, spokenLine, stepKey, stepText, toolStep } from '../src/childwords.js';
import type { ErrorCode } from '../src/childwords.js';
import { FILTER_RULES } from '../src/filter.js';
import { ORDERS } from '../src/orders.js';
import { CATEGORIES } from '../src/types.js';
import { cat } from './fixtures.js';

describe('childwords B19: every row of the step table', () => {
  it.each([
    [{ kind: 'phase', name: 'pre-checkpoint' }, 'I am saving your game before I start.'],
    [{ kind: 'phase', name: 'rule-matched' }, 'I know that one.'],
    [{ kind: 'phase', name: 'quick-chosen' }, 'That is a small change. One moment.'],
    [{ kind: 'phase', name: 'builder-start' }, 'I am thinking about how to do it.'],
    [{ kind: 'tool', name: 'read_file', arg: 'game.json' }, 'I am looking at your game.'],
    [{ kind: 'tool', name: 'read_file', arg: './game.json' }, 'I am looking at your game.'],
    [{ kind: 'tool', name: 'read_file', arg: 'rules.js' }, "I am reading the game's rules."],
    [{ kind: 'tool', name: 'read_file', arg: 'package.json' }, 'I am looking around.'],
    [{ kind: 'tool', name: 'run', arg: 'ls' }, 'I am looking around.'],
    [{ kind: 'tool', name: 'run', arg: 'cat rules.js' }, 'I am looking around.'],
    [{ kind: 'tool', name: 'run', arg: 'git status' }, 'I am looking around.'],
    [{ kind: 'tool', name: 'run', arg: 'git diff' }, 'I am looking around.'],
    [{ kind: 'tool', name: 'write_file', arg: 'game.json' }, "I am changing the game's settings."],
    [{ kind: 'tool', name: 'write_file', arg: 'rules.js' }, 'I am writing new rules for your game.'],
    [{ kind: 'tool', name: 'write_file', arg: 'tools/make.mjs' }, 'I am writing a new file for the game.'],
    [{ kind: 'tool', name: 'run', arg: 'sandpit build' }, 'I am putting the game together.'],
    [{ kind: 'tool', name: 'run', arg: 'sandpit playtest --json' }, 'I am playing it to check it works.'],
    [{ kind: 'phase', name: 'playtest' }, 'I am playing it to check it works.'],
    [{ kind: 'tool', name: 'run', arg: 'npm install left-pad' }, 'I am getting a new part for the game.'],
    [{ kind: 'tool', name: 'run', arg: 'npm uninstall left-pad' }, 'I am taking a part out of the game.'],
    [{ kind: 'tool', name: 'run', arg: 'node tools/make.mjs' }, 'I am making something for the game.'],
    [{ kind: 'tool', name: 'write_file', arg: 'game.json', failed: true }, 'That did not fit. I am trying again.'],
    [{ kind: 'tool', name: 'run', arg: 'sandpit build', failed: true }, 'That did not fit. I am trying again.'],
    [{ kind: 'tool', name: 'run', arg: 'sandpit playtest --json', failed: true }, 'It did not work yet. I am fixing it.'],
    [{ kind: 'tool', name: 'run', arg: 'rm -rf .' }, "I can't do that here. I am trying another way."],
    [{ kind: 'tool', name: 'write_file', arg: 'game.json', refused: true }, "I can't do that here. I am trying another way."],
    [{ kind: 'tool', name: 'delete_file', arg: 'game.json' }, "I can't do that here. I am trying another way."],
    [{ kind: 'phase', name: 'rate-wait' }, 'Hold on. I am saving a lot right now.'],
    [{ kind: 'phase', name: 'd-checkpoint' }, 'Saved. That is a new dot.'],
    [{ kind: 'phase', name: 'takeover' }, 'That did not work. I am trying a bigger fix.'],
    [{ kind: 'phase', name: 'something-else' }, 'I am looking around.'],
  ] as const)('%j says "%s"', (ev, text) => {
    expect(stepText(ev)).toBe(text);
  });

  it('every step sentence is reachable', () => {
    const evs = [
      ...['pre-checkpoint', 'rule-matched', 'quick-chosen', 'builder-start', 'playtest', 'rate-wait', 'd-checkpoint', 'takeover'].map((name) => ({ kind: 'phase' as const, name })),
      ...['game.json', 'rules.js', 'x'].flatMap((arg) => [{ kind: 'tool' as const, name: 'read_file', arg }, { kind: 'tool' as const, name: 'write_file', arg }]),
      ...['sandpit build', 'npm install a', 'npm uninstall a', 'node tools/a.mjs', 'nope'].map((arg) => ({ kind: 'tool' as const, name: 'run', arg })),
      { kind: 'tool' as const, name: 'run', arg: 'sandpit build', failed: true },
      { kind: 'tool' as const, name: 'run', arg: 'sandpit playtest --json', failed: true },
    ];
    expect(new Set(evs.map(stepKey))).toEqual(new Set(Object.keys(STEPS)));
  });

  it('toolStep reads the path or the command of a tool call', () => {
    expect(toolStep('read_file', { path: 'game.json' })).toBe('I am looking at your game.');
    expect(toolStep('run', { command: 'sandpit build' }, { error: true })).toBe('That did not fit. I am trying again.');
    expect(toolStep('write_file', { path: 'rules.js' }, { refused: true })).toBe("I can't do that here. I am trying another way.");
    expect(toolStep('run', {})).toBe("I can't do that here. I am trying another way.");
    expect(toolStep('read_file', { path: 7 })).toBe('I am looking around.');
  });

  it('the same sentence is never sent twice in a row', () => {
    expect(nextStep(null, 'I am looking around.')).toBe('I am looking around.');
    expect(nextStep('I am looking around.', 'I am looking around.')).toBeNull();
    expect(nextStep('I am looking around.', 'I know that one.')).toBe('I know that one.');
  });
});

describe('childwords B20: every error row', () => {
  it('has rows E1 to E28, each with shown and spoken text', () => {
    expect(ERROR_ROWS.map((r) => r.id)).toEqual(Array.from({ length: 28 }, (_, i) => `E${i + 1}`));
    expect(new Set(ERROR_CODES).size).toBe(28);
  });

  it.each(ERROR_ROWS.map((r) => [r.id, r.code] as [string, string]))('%s (%s) gives non-empty shown and spoken text with nothing left to fill in', (id, code) => {
    const w = errorText({ code: code as ErrorCode, word: 'fast', brokenDot: true }, cat());
    expect(w.code).toBe(id);
    for (const text of [w.shown, w.spoken]) {
      expect(text.length).toBeGreaterThan(8);
      expect(text).not.toMatch(/[{}]/u);
      expect(text).not.toMatch(/Error|undefined|null|exception|stack/u);
      expect(text).toMatch(/[.!]$/u);
    }
    expect(w.spoken.length).toBeLessThanOrEqual(w.shown.length);
  });

  it('puts the hero and the word into the sentence', () => {
    expect(errorText({ code: 'hero-stuck', brokenDot: true }, cat()).shown).toBe("Cat can't move. Something is in the way.");
    expect(errorText({ code: 'at-limit', word: 'fast' }, cat()).shown).toBe('Cat is already as fast as it can go.');
    expect(errorText({ code: 'at-limit', word: 'big', who: 'Blob' }, cat()).shown).toBe('Blob is already as big as it can go.');
    expect(errorText({ code: 'not-found', word: 'the dragon' }, cat()).shown).toBe("I can't find the dragon in your game.");
    expect(errorText({ code: 'needed', word: 'flag' }, cat()).spoken).toBe('You need the flag to win.');
    expect(errorText({ code: 'no-model' }, cat()).shown).toBe("I don't know how to do that one here. Try something like: make Cat jump higher.");
    expect(errorText({ code: 'hero-stuck' }, null).shown).toBe("It can't move. Something is in the way.");
    expect(errorText({ code: 'not-found' }, cat()).shown).toBe("I can't find that in your game.");
  });

  it('offers going back for a budget stop only when a broken dot was made', () => {
    expect(errorText({ code: 'budget-turns' }, cat()).buttons).toEqual(['try-again']);
    expect(errorText({ code: 'budget-turns', brokenDot: true }, cat()).buttons).toEqual(['go-back', 'try-again']);
    expect(errorText({ code: 'npm-failed', brokenDot: false }, cat()).buttons).toEqual(['try-again']);
  });

  it.each([
    ['bad-settings', ['go-back', 'try-again']], ['rules-error', ['go-back', 'try-again']], ['threw', ['go-back', 'try-again']],
    ['kit-missing', ['go-back']], ['no-game', ['go-back']], ['tool-broken', ['go-back']], ['disk-full', ['go-back']],
    ['guest-budget', []], ['needs-flag', []], ['no-model', []], ['model-failed', ['try-again']], ['pit-unreachable', ['try-again']],
    ['checkpoint-failed', ['try-again']], ['dot-not-saved', ['try-again']], ['at-limit', []], ['busy', []],
  ] as [ErrorCode, string[]][])('%s has buttons %j', (code, buttons) => {
    expect(errorText({ code }, cat()).buttons).toEqual(buttons);
  });

  it('says the game is the same as before for a missing flag or coin', () => {
    expect(errorText({ code: 'needs-flag' }, cat()).nothingChanged).toBe(true);
    expect(errorText({ code: 'needs-coin' }, cat()).nothingChanged).toBe(true);
    expect(errorText({ code: 'threw' }, cat()).nothingChanged).toBe(false);
  });

  it('throws for a code with no row, so no raw error reaches a child by accident', () => {
    expect(() => errorText({ code: 'whoops' as ErrorCode }, cat())).toThrow();
  });

  it.each([
    [{ works: false, reason: 'bad-settings' }, 'bad-settings'], [{ works: false, reason: 'rules-error' }, 'rules-error'],
    [{ works: false, reason: 'threw' }, 'threw'], [{ works: false, reason: 'threw', detail: 'sandpit tool missing' }, 'tool-broken'],
    [{ works: false, reason: 'hero-stuck' }, 'hero-stuck'], [{ works: false, reason: 'nothing-changed' }, 'nothing-changed'],
    [{ works: false, reason: 'not-built' }, 'not-built'], [{ works: false, reason: 'not-built', detail: 'kit not installed' }, 'kit-missing'],
    [{ works: false, reason: 'no-game' }, 'no-game'], [{ works: false, reason: 'threw', detail: 'ENOSPC: no space left' }, 'disk-full'],
    [{ works: false, reason: 'ok' }, 'bad-settings'],
  ] as const)('verdict %j is %s', (verdict, code) => {
    expect(causeOfVerdict(verdict)).toEqual({ code, brokenDot: true });
  });

  it('a verdict that works has no cause', () => {
    expect(causeOfVerdict({ works: true, reason: 'ok' })).toBeNull();
  });

  it('settings errors name the flag or the coin when that is what is missing', () => {
    expect(causeOfSchemaErrors(['win reach-flag needs a flag'])).toEqual({ code: 'needs-flag' });
    expect(causeOfSchemaErrors(['x', 'win collect-all needs a coin'])).toEqual({ code: 'needs-coin' });
    expect(causeOfSchemaErrors(['hero.jump must be 0 to 1200'])).toEqual({ code: 'bad-settings' });
    expect(causeOfSchemaErrors([])).toEqual({ code: 'bad-settings' });
  });
});

describe('childwords: lines and labels', () => {
  it('fixed lines, shown and spoken', () => {
    expect(line('same-as-before')).toBe('Your game is the same as before.');
    expect(line('button-go-back')).toBe('Go back to the last one that worked');
    expect(line('at-newest')).toBe('You are at the newest one.');
    expect(line('moved-back')).toBe('You are back. Have a go!');
    expect(spokenLine('moved-back')).toBe('You are back. Have a go.');
    expect(spokenLine('memory-looking')).toBe('Looking for it.');
    expect(spokenLine('at-newest')).toBe('You are at the newest one.');
  });

  it('every line key has text', () => {
    expect(LINE_KEYS.length).toBeGreaterThan(60);
    for (const k of LINE_KEYS) expect(line(k).length, k).toBeGreaterThan(3);
  });

  it('every category has a strip label, and all but one a button label', () => {
    for (const c of CATEGORIES) expect(sortedLabel(c).length, c).toBeGreaterThan(3);
    expect(sortedLabel('go-back')).toBe('Going back');
    expect(reviewLabel('later')).toBe('Save it for later');
    expect(reviewLabel('not-a-game-thing')).toBeNull();
    expect(CATEGORIES.filter((c) => reviewLabel(c) === null)).toEqual(['not-a-game-thing']);
  });

  it('the rules the agent knows are the five orders', () => {
    expect(KNOWN_RULES).toEqual(ORDERS.map((o) => o.short));
    expect(KNOWN_RULES.length).toBe(5);
  });
});

describe('child-facing copy', () => {
  const copy = [
    ...allChildCopy(),
    ...ORDERS.flatMap((o) => [o.short, o.readBack, o.offReadBack, o.meaning]),
    ...FILTER_RULES.map((r) => r.childText),
  ];

  it('holds a lot of sentences', () => {
    expect(copy.length).toBeGreaterThan(150);
  });

  it('has no em dash, en dash or emoji', () => {
    for (const s of copy) expect(s, s).not.toMatch(/[\u2012-\u2015]|\p{Extended_Pictographic}/u);
  });

  it('never says first, only, unbreakable, cannot break or safe for kids', () => {
    for (const s of copy) expect(s, s).not.toMatch(/\b(first|only|unbreakable|cannot break|can't break|safe for kids)\b/iu);
  });

  it('is short: no line over 120 characters and no word over 12 letters', () => {
    for (const s of copy) {
      expect(s.length, s).toBeLessThanOrEqual(120);
      for (const w of s.match(/[A-Za-z']+/gu) ?? []) expect(w.length, `${w} in ${s}`).toBeLessThanOrEqual(12);
    }
  });

  it('asks for no personal detail', () => {
    for (const s of copy) expect(s, s).not.toMatch(/\b(your name|how old|your age|your school|where do you live|your address)\b/iu);
  });
});
