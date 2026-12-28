import { describe, expect, it } from 'vitest';
import { OPENER_MAX_CHARS, buildOpener, checkRewrite, openerPrompt, pickOpener } from '../src/opener.js';
import type { OpenerFacts } from '../src/opener.js';

const facts = (over: Partial<OpenerFacts> = {}): OpenerFacts => ({ sentence: 'make the cat purple', broken: 0, wentBack: 0, nightWaiting: 0, ...over });

describe('opener: the template', () => {
  it.each([
    [facts(), 'Last time you said: "make the cat purple".'],
    [facts({ broken: 1 }), 'Last time you said: "make the cat purple". It broke once.'],
    [facts({ broken: 2, wentBack: 2 }), 'Last time you said: "make the cat purple". It broke twice and I went back for you.'],
    [facts({ broken: 3, wentBack: 1, nightWaiting: 1 }), 'Last time you said: "make the cat purple". It broke 3 times and I went back for you. I tried your idea. Here are both.'],
    [facts({ nightWaiting: 2 }), 'Last time you said: "make the cat purple". I tried your idea. Here are both.'],
    [{ gameName: 'Cat Dash', broken: 0, wentBack: 0, nightWaiting: 0 }, 'This is your new game, Cat Dash.'],
    [{ broken: 0, wentBack: 0, nightWaiting: 0 }, ''],
    [facts({ sentence: '  ', gameName: 'Space Hop' }), 'This is your new game, Space Hop.'],
    [facts({ wentBack: 4 }), 'Last time you said: "make the cat purple".'],
  ])('%j', (f, text) => {
    expect(buildOpener(f)).toBe(text);
  });
});

describe('opener: checking a rewording', () => {
  it('notebook test 14: a rewording with a number that is not in the facts is thrown away', () => {
    const f = facts({ broken: 2, wentBack: 2 });
    expect(checkRewrite('You said make the cat purple. It broke 5 times.', f)).toBe(false);
    expect(checkRewrite('You said make the cat purple. It broke three times.', f)).toBe(false);
    expect(pickOpener(f, 'You said make the cat purple. It broke 5 times.')).toEqual({ text: buildOpener(f), used: 'template' });
  });

  it('notebook test 15: a rewording made of the facts and plain words is used', () => {
    const f = facts({ broken: 2, wentBack: 2 });
    const ok = 'You said make the cat purple. It broke twice and I went back for you.';
    expect(checkRewrite(ok, f)).toBe(true);
    expect(pickOpener(f, `  ${ok} `)).toEqual({ text: ok, used: 'rewrite' });
  });

  it.each([
    ['a word that is not in the facts', 'Last time you made the dragon purple.'],
    ['a name', 'Welcome back Sam. You said make the cat purple.'],
    ['a question', 'You said make the cat purple. Want to play?'],
    ['four sentences', 'You said it. You made it. It is here. It is new.'],
    ['nothing', '   '],
    ['a number word that is not in the facts', 'You said make the cat purple twice.'],
    ['a feeling', 'You were sad when you said make the cat purple.'],
    ['a personal detail', 'You said make the cat purple. I am 9.'],
  ])('refuses %s', (_name, rewrite) => {
    expect(checkRewrite(rewrite, facts())).toBe(false);
  });

  it('refuses a rewording over 200 characters', () => {
    const long = `You said make the cat purple ${'and the cat and the cat '.repeat(9)}.`;
    expect(long.length).toBeGreaterThan(OPENER_MAX_CHARS);
    expect(checkRewrite(long, facts())).toBe(false);
  });

  it('allows the game name and numbers that are in the facts', () => {
    expect(checkRewrite('Here is Cat Dash, your new game.', { gameName: 'Cat Dash', broken: 0, wentBack: 0, nightWaiting: 0 })).toBe(true);
    expect(checkRewrite('It broke 3 times. I went back for you.', facts({ broken: 3, wentBack: 3 }))).toBe(true);
    expect(checkRewrite('You said give the cat 5 lives.', facts({ sentence: 'give the cat 5 lives' }))).toBe(true);
    expect(checkRewrite('You said give the cat 6 lives.', facts({ sentence: 'give the cat 5 lives' }))).toBe(false);
  });

  it('null or a refused rewording falls back to the template', () => {
    expect(pickOpener(facts(), null)).toEqual({ text: 'Last time you said: "make the cat purple".', used: 'template' });
    expect(pickOpener(facts(), 'Hello friend, how was school?').used).toBe('template');
  });

  it('the prompt holds the facts and the template, and asks for no new facts', () => {
    const p = openerPrompt(facts({ broken: 1 }));
    expect(p.user).toContain('"broken":1');
    expect(p.user).toContain('It broke once.');
    expect(p.system).toContain('Add nothing');
    expect(p.maxTokens).toBe(120);
  });
});
