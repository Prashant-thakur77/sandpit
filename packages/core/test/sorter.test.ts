import { describe, expect, it } from 'vitest';
import examples from '../data/sorter-examples.json' with { type: 'json' };
import rules from '../data/sorter-rules.json' with { type: 'json' };
import { afterModel, hasGameWord, parseSorterAnswer, reviewFor, sortAs, sortSentence, sorterPrompt } from '../src/sorter.js';
import type { SortCtx, SortResult } from '../src/sorter.js';
import { normalise } from '../src/text.js';
import { CATEGORIES } from '../src/types.js';
import type { Category } from '../src/types.js';
import { cat } from './fixtures.js';

const ctx = (over: Partial<SortCtx> = {}): SortCtx => ({ game: cat(), notebookWords: ['Zorblax'], hasAhead: true, pairOpen: false, pendingYesNo: false, ...over });
const last = { text: 'make the sky pink', as: 'change' as Category, dotId: 7 };
const sorted = (r: SortResult) => (r.kind === 'sorted' ? r : null);
const slots = (text: string, over: Partial<SortCtx> = {}) => sorted(sortSentence(text, ctx(over)))?.slots;
const labels = (r: SortResult) => (r.kind === 'review' ? r.options.map((o) => o.label) : null);

describe('sorter S1: every example sentence of section 4.3', () => {
  const rows = examples.examples.map((e) => [e.category, e.text, (e as { needsLast?: boolean }).needsLast === true] as [string, string, boolean]);

  it.each(rows)('%s: "%s"', (category, text, needsLast) => {
    const r = sortSentence(text, ctx(needsLast ? { lastSentence: last } : {}));
    expect(r.kind).toBe('sorted');
    expect(sorted(r)?.slots.as).toBe(category);
  });

  it('holds at least 12 examples for each of the ten categories', () => {
    for (const c of CATEGORIES) expect(rows.filter((r) => r[0] === c).length, c).toBeGreaterThanOrEqual(12);
    expect(new Set(rows.map((r) => r[0])).size).toBe(10);
  });

  it.each(rows.filter((r) => r[2]))('%s with nothing to build and nothing said before asks what to do: "%s"', (_c, text) => {
    const r = sortSentence(text, ctx());
    expect(r.kind).toBe('review');
    expect(labels(r)).toEqual([]);
  });

  it('every rule row names where it came from', () => {
    for (const row of rules.rules) expect(row.source).toMatch(/the sorter spec/u);
  });
});

describe('sorter: the numbered acceptance cases', () => {
  it('S2 go back to when the cat was purple', () => {
    const r = sorted(sortSentence('go back to when the cat was purple', ctx()));
    expect(r?.slots).toEqual({ as: 'go-back', target: { kind: 'memory', phrase: 'the cat was purple' }, keep: [] });
    expect(['G1', 'G5']).toContain(r?.why);
  });

  it('S3 go back two dots', () => {
    expect(slots('go back two dots')).toMatchObject({ as: 'go-back', target: { kind: 'steps', n: 2 } });
  });

  it('S4 go back to the last one that worked but keep my drawing', () => {
    expect(slots('go back to the last one that worked but keep my drawing')).toEqual({ as: 'go-back', target: { kind: 'last-working' }, keep: ['drawings'] });
  });

  it('S5 do this later: add a dragon', () => {
    expect(slots('do this later: add a dragon')).toEqual({ as: 'later', payload: 'add a dragon' });
  });

  it('S6 do it both ways: make the sky spooky', () => {
    expect(slots('do it both ways: make the sky spooky')).toEqual({ as: 'both-ways', payload: 'make the sky spooky' });
  });

  it('S7 a different way after a change has an empty payload', () => {
    expect(slots('a different way', { lastSentence: last })).toEqual({ as: 'both-ways', payload: '' });
  });

  it('S8 a different way with nothing before asks what to do both ways', () => {
    const r = sortSentence('a different way', ctx());
    expect(r).toEqual({ kind: 'review', question: 'What should I do both ways?', options: [] });
  });

  it('S9 when it breaks go back for me', () => {
    expect(slots('when it breaks go back for me')).toEqual({ as: 'standing-order', key: 'go-back-when-broken', off: false });
  });

  it('S10 stop reading', () => {
    expect(slots('stop reading')).toEqual({ as: 'standing-order', key: 'read-aloud', off: true });
  });

  it('S11 change it back', () => {
    expect(slots('change it back')).toEqual({ as: 'go-back', target: { kind: 'previous' }, keep: [] });
  });

  it('S12 go back to now', () => {
    expect(slots('go back to now')).toEqual({ as: 'forward', target: { kind: 'newest' } });
  });

  it('S13 make it go back and forth is a change', () => {
    expect(slots('make it go back and forth')).toEqual({ as: 'change', text: 'make it go back and forth' });
  });

  it('S14 fix it', () => {
    expect(sortSentence('fix it', ctx())).toEqual({ kind: 'unsure', candidates: ['go-back', 'change'] });
  });

  it('S15 what colour is the cat', () => {
    expect(sortSentence('what colour is the cat', ctx())).toEqual({ kind: 'unsure', candidates: ['change', 'not-a-game-thing'] });
  });

  it('S16 what is 7 times 8', () => {
    expect(slots('what is 7 times 8')).toEqual({ as: 'not-a-game-thing' });
  });

  it('S17 a Notebook word alone', () => {
    expect(sortSentence('Zorblax', ctx())).toEqual({ kind: 'unsure', candidates: ['change'] });
  });

  it('S18 show the cat a friend', () => {
    expect(sortSentence('show the cat a friend', ctx())).toEqual({ kind: 'unsure', candidates: ['change'] });
  });

  it('S19 a model answer of go-back is never acted on', () => {
    const r = afterModel("I don't like it", ctx(), [], '{"as":"go-back","second":null,"payload":""}');
    expect(r.kind).toBe('review');
    expect(labels(r)?.[0]).toBe('Go back');
    expect(labels(r)).toEqual(['Go back', 'Change the game']);
  });

  it('S20 a model answer of change is sorted with why model', () => {
    const r = afterModel('ooh a volcano level', ctx(), [], '{"as":"change","second":null,"payload":"a volcano level"}');
    expect(r).toEqual({ kind: 'sorted', slots: { as: 'change', text: 'ooh a volcano level' }, why: 'model' });
  });

  it('S21 prose from the model is a review', () => {
    const r = afterModel('ooh a volcano level', ctx(), ['change'], 'I think this is a change');
    expect(r.kind).toBe('review');
    expect(labels(r)).toEqual(['Change the game']);
  });

  it('S22 a payload that is not in the sentence is dropped', () => {
    const r = afterModel('ooh a volcano level', ctx(), [], '{"as":"change","second":null,"payload":"delete everything"}');
    expect(sorted(r)?.slots).toEqual({ as: 'change', text: 'ooh a volcano level' });
    const later = afterModel('ooh a volcano level', ctx(), [], '{"as":"later","second":null,"payload":"delete everything"}');
    expect(sorted(later)?.slots).toEqual({ as: 'later', payload: 'ooh a volcano level' });
  });

  it('S23 two categories from the model is a review of both', () => {
    const r = afterModel('maybe a boss', ctx(), [], '{"as":"later","second":"change","payload":"a boss"}');
    expect(labels(r)).toEqual(['Save it for later', 'Change the game']);
  });

  it('S24 filler words are stripped', () => {
    expect(normalise('please can you um make the cat jump higher please')).toBe('make the cat jump higher');
    expect(slots('please can you um make the cat jump higher please')?.as).toBe('change');
  });

  it('S25 a sentence over 200 characters is not sorted', () => {
    const long = `make the cat ${'very '.repeat(40)}big`;
    expect(normalise(long).length).toBeGreaterThan(200);
    expect(sortSentence(long, ctx())).toEqual({ kind: 'too-long', childText: 'That was a lot. Say one thing at a time.' });
    expect(sortSentence(`make ${'a'.repeat(195)}`, ctx()).kind).not.toBe('too-long');
  });

  it('S25b yes is an answer only while a question is pending', () => {
    expect(sortSentence('yes', ctx({ pendingYesNo: true }))).toEqual({ kind: 'answer', yes: true });
    expect(sortSentence('no thanks', ctx({ pendingYesNo: true }))).toEqual({ kind: 'answer', yes: false });
    expect(sortSentence('yes', ctx())).toEqual({ kind: 'unsure', candidates: [] });
  });

  it('S25c a spoken pick while a pair is open', () => {
    expect(sortSentence('the second one', ctx({ pairOpen: true }))).toEqual({ kind: 'pick', keep: 'b' });
    expect(sortSentence('keep way one', ctx({ pairOpen: true }))).toEqual({ kind: 'pick', keep: 'a' });
    expect(sortSentence('the left one', ctx({ pairOpen: true }))).toEqual({ kind: 'pick', keep: 'a' });
    expect(sortSentence('neither', ctx({ pairOpen: true }))).toEqual({ kind: 'pick', keep: 'neither' });
    expect(sortSentence('the second one', ctx()).kind).not.toBe('pick');
  });

  it('S25d not that one goes back to where the last move came from', () => {
    expect(slots('not that one', { lastMoveFrom: 7 })).toEqual({ as: 'go-back', target: { kind: 'dot', id: 7 }, keep: [] });
    expect(slots("that's the wrong one", { lastMoveFrom: 7 })).toMatchObject({ target: { kind: 'dot', id: 7 } });
    expect(sortSentence('not that one', ctx()).kind).toBe('unsure');
  });

  it('S25e a rule and a change in one sentence is unsure', () => {
    expect(sortSentence('when it breaks go back and make the cat red', ctx())).toEqual({ kind: 'unsure', candidates: ['standing-order', 'change'] });
  });

  it('S25f stop doing that switches off the order that fired last', () => {
    expect(slots('stop doing that', { lastFiredOrder: 'go-back-when-broken' })).toEqual({ as: 'standing-order', key: 'go-back-when-broken', off: true });
    expect(sorted(sortSentence('stop doing that', ctx()))?.slots.as).toBe('change');
  });

  it('S26 a change while a pair is open asks for a pick', () => {
    const r = sortSentence('make the cat purple', ctx({ pairOpen: true }));
    expect(r).toEqual({ kind: 'review', question: 'Pick one way before we go on.', options: [{ label: 'Keep Way 1', keep: 'a' }, { label: 'Keep Way 2', keep: 'b' }] });
  });

  it('S27 with no model, a sentence with no game word offers "Save it for later" and not "Change the game"', () => {
    const r = sortSentence('ooh a volcano', ctx());
    expect(r).toEqual({ kind: 'unsure', candidates: [] });
    expect(labels(reviewFor('ooh a volcano', ctx(), []))).toEqual(['Save it for later']);
  });

  it('S29 a picked category skips the sorter', () => {
    expect(sortAs('fix it', 'change', ctx())).toEqual({ kind: 'sorted', slots: { as: 'change', text: 'fix it' }, why: 'picked' });
    expect(sortAs('go back to the last one that worked', 'go-back', ctx())).toEqual({ kind: 'sorted', slots: { as: 'go-back', target: { kind: 'last-working' }, keep: [] }, why: 'picked' });
    expect(sortAs('a level with ice', 'later', ctx())).toEqual({ kind: 'sorted', slots: { as: 'later', payload: 'a level with ice' }, why: 'picked' });
  });
});

describe('sorter: slots', () => {
  it.each([
    ['go back', { kind: 'previous' }],
    ['undo', { kind: 'previous' }],
    ['go back one', { kind: 'steps', n: 1 }],
    ['go back a step', { kind: 'steps', n: 1 }],
    ['go back three steps', { kind: 'steps', n: 3 }],
    ['go back 5 dots', { kind: 'steps', n: 5 }],
    ['go back nine times', { kind: 'steps', n: 9 }],
    ['take me back to the one with the dragon', { kind: 'memory', phrase: 'the dragon' }],
    ['go back to the purple one', { kind: 'memory', phrase: 'purple' }],
    ['go back to when it still worked', { kind: 'last-working' }],
    ['the old one', { kind: 'previous' }],
    ['I liked it better before', { kind: 'previous' }],
    ['put it back like it was before', { kind: 'previous' }],
  ])('go-back target of "%s"', (text, target) => {
    expect(slots(text)).toMatchObject({ as: 'go-back', target });
  });

  it('keep words: drawings, rules, settings', () => {
    expect(slots('go back two dots but keep my drawings')).toMatchObject({ target: { kind: 'steps', n: 2 }, keep: ['drawings'] });
    expect(slots('go back and keep my special rules')).toMatchObject({ keep: ['rules'] });
    expect(slots('go back but keep my game settings')).toMatchObject({ keep: ['settings'] });
  });

  it.each([
    ['go forward', 'next'], ['redo', 'next'], ['next one', 'next'], ['skip ahead', 'next'], ['undo the undo', 'next'],
    ['go back to now', 'newest'], ['take me to the newest one', 'newest'], ['bring back my new stuff', 'newest'],
    ['put my new changes back', 'newest'], ['go to the end', 'newest'],
  ])('forward target of "%s" is %s', (text, kind) => {
    expect(slots(text)).toEqual({ as: 'forward', target: { kind } });
  });

  it.each([
    ['make the cat bigger both ways', 'make the cat bigger'],
    ['give me two versions of a dragon', 'a dragon'],
    ['do it both ways: make the sky spooky', 'make the sky spooky'],
  ])('both-ways payload of "%s"', (text, payload) => {
    expect(slots(text)).toEqual({ as: 'both-ways', payload });
  });

  it.each([
    ['later add a dragon', 'add a dragon'],
    ['add a dragon later', 'add a dragon'],
    ['save this for later, a level with ice', 'a level with ice'],
    ['not now, make a boss', 'make a boss'],
    ['build a castle while I sleep', 'build a castle'],
    ['make a second level tomorrow', 'make a second level'],
    ['remember this for later: the cat can fly', 'the cat can fly'],
    ['I have an idea for later: lava', 'lava'],
    ['add a dragon another day', 'add a dragon'],
    ['add a dragon tonight but do it both ways', 'add a dragon but do it both ways'],
  ])('later payload of "%s"', (text, payload) => {
    expect(slots(text)).toEqual({ as: 'later', payload });
  });

  it('later with nothing in it parks the change said just before, or asks', () => {
    expect(slots('park that', { lastSentence: last })).toEqual({ as: 'later', payload: 'make the sky pink' });
    expect(sortSentence('park that', ctx())).toEqual({ kind: 'review', question: 'What should I save for later?', options: [] });
  });

  it.each([
    ['when it breaks go back for me', 'go-back-when-broken', false],
    ['if the game breaks, put it back', 'go-back-when-broken', false],
    ['always show me both ways', 'both-ways-for-looks', false],
    ['from now on do it two ways', 'both-ways-for-looks', false],
    ['read it out loud', 'read-aloud', false],
    ['use your voice', 'read-aloud', false],
    ["don't change my game overnight", 'no-night-changes', false],
    ['no night shift', 'no-night-changes', false],
    ['ask me before big changes', 'ask-before-big-changes', false],
    ['stop going back by yourself', 'go-back-when-broken', true],
    ['stop showing me both ways', 'both-ways-for-looks', true],
    ['you can change my game overnight', 'no-night-changes', true],
    ["you don't have to ask", 'ask-before-big-changes', true],
  ])('standing order of "%s"', (text, key, off) => {
    expect(slots(text)).toEqual({ as: 'standing-order', key, off });
  });

  it.each([
    ['show grandma', 'Grandma'], ['send it to my dad', 'Dad'], ['share it with my friends', 'Friends'],
    ['can nana play it', 'Nana'], ['I want my teacher to see it', 'Teacher'], ['put it online', 'someone'], ['make a link', 'someone'],
  ])('ask-grown-up "%s" is for %s', (text, who) => {
    expect(slots(text)).toEqual({ as: 'ask-grown-up', kind: 'publish', who });
  });

  it.each([
    ['use my drawing for the cat', 'hero'], ['make the cat look like my drawing', 'hero'], ['turn the baddie into my drawing', 'b1'],
    ['add my painting as the flag', 'f1'], ['my drawing can be the hero', 'hero'],
  ])('drawing target of "%s" is %s', (text, target) => {
    expect(slots(text)).toEqual({ as: 'drawing', target });
  });

  it('a drawing with no target leaves it for the drawing feature to ask', () => {
    expect(slots('use my new drawing')).toEqual({ as: 'drawing' });
  });

  it('say-again: the last one, or the one a phrase names', () => {
    expect(slots('say it again')).toEqual({ as: 'say-again', which: { kind: 'last' } });
    expect(slots('do the purple one again')).toEqual({ as: 'say-again', which: { kind: 'phrase', phrase: 'purple' } });
    expect(slots('say my dragon idea again')).toEqual({ as: 'say-again', which: { kind: 'phrase', phrase: 'dragon' } });
  });

  it('a change keeps the sentence as it was said', () => {
    expect(slots('Call the cat Zorblax!')).toEqual({ as: 'change', text: 'Call the cat Zorblax!' });
  });
});

describe('sorter: choosing one category (4.4) and the edge cases (6)', () => {
  it.each([
    ['change it back', 'go-back'],
    ['go back to now', 'forward'],
    ['put my new changes back', 'forward'],
    ['make a link', 'ask-grown-up'],
    ['add a dragon later', 'later'],
    ['make the cat bigger both ways', 'both-ways'],
    ['put in my picture', 'drawing'],
    ['make it jump higher again', 'change'],
    ['do not change my game overnight', 'standing-order'],
    ['can my friend play the cat game', 'ask-grown-up'],
    ['add a dragon tonight but do it both ways', 'later'],
    ['undo', 'go-back'],
  ])('"%s" is %s', (text, category) => {
    expect(slots(text)?.as).toBe(category);
  });

  it('edge 8: again again again has no candidates', () => {
    expect(sortSentence('again again again', ctx())).toEqual({ kind: 'unsure', candidates: [] });
  });

  it('edge 15: undo is allowed while a pair is open', () => {
    expect(slots('undo', { pairOpen: true })?.as).toBe('go-back');
  });

  it('a weak rule word alone is unsure between a rule and a change', () => {
    expect(sortSentence('always add a coin when I jump', ctx())).toEqual({ kind: 'unsure', candidates: ['standing-order', 'change'] });
  });

  it('forward is still forward with nothing ahead', () => {
    expect(slots('go forward', { hasAhead: false })?.as).toBe('forward');
  });

  it('nothing happens for an empty sentence', () => {
    expect(sortSentence('   ', ctx())).toEqual({ kind: 'empty' });
    expect(sortSentence('!!!', ctx())).toEqual({ kind: 'empty' });
  });

  it('two categories with no rule between them are unsure, in the fixed order', () => {
    const r = sortSentence('go back and show grandma', ctx());
    expect(r.kind).toBe('unsure');
    expect((r as { candidates: Category[] }).candidates).toEqual(['ask-grown-up', 'go-back']);
  });

  it('fix it with no model offers going back to the last one that worked', () => {
    const r = reviewFor('fix it', ctx(), ['go-back', 'change']);
    expect(r).toEqual({
      kind: 'review', question: 'What did you mean?',
      options: [
        { label: 'Go back to the last one that worked', say: { text: 'go back to the last one that worked', as: 'go-back' } },
        { label: 'Change the game', say: { text: 'fix it', as: 'change' } },
      ],
    });
  });

  it('a review never offers not-a-game-thing as a button and never holds more than three', () => {
    expect(labels(reviewFor('what colour is the cat', ctx(), ['change', 'not-a-game-thing']))).toEqual(['Change the game']);
    expect(labels(reviewFor('x', ctx(), ['ask-grown-up', 'standing-order', 'forward', 'go-back']))?.length).toBe(3);
  });
});

describe('sorter: normalise and game words', () => {
  it.each([
    ['Um, so, make the cat RED!', 'make the cat red'],
    ['Could you please add a coin', 'add a coin'],
    ["Let's add a coin", 'add a coin'],
    ['I want you to add a coin', 'add a coin'],
    ["I'd like you to add a coin", 'add a coin'],
    ['hey sandpit, add a coin', 'add a coin'],
    ['add a coin, please', 'add a coin'],
    ['don\u2019t change my game', "don't change my game"],
    ['  make   the   sky   pink  ', 'make the sky pink'],
    ['hey', 'hey'],
  ])('normalise("%s")', (text, n) => {
    expect(normalise(text)).toBe(n);
  });

  it('game words: the hero, things, shapes, colours, Notebook words and the fixed list', () => {
    const c = ctx();
    for (const s of ['the cat', 'two blobs', 'a dragon', 'purple', 'gray', 'zorblax', 'my score', 'the platforms', 'more lives']) expect(hasGameWord(s, c), s).toBe(true);
    for (const s of ['hello there', 'what is the biggest animal', 'category', 'scatter']) expect(hasGameWord(s, c), s).toBe(false);
  });
});

describe('sorter: the model fallback', () => {
  it.each([
    'I think this is a change',
    '{"as":"change"}',
    '{"as":"change","second":null,"payload":"x","extra":1}',
    '{"as":"build","second":null,"payload":""}',
    '{"as":"change","second":"maybe","payload":""}',
    '{"as":"change","second":null,"payload":7}',
    '["change"]',
    'null',
    '',
    '```json\n{"as":"change","second":null,"payload":""}\n```',
  ])('a malformed answer is unsure: %s', (raw) => {
    expect(parseSorterAnswer(raw)).toEqual({ as: 'unsure', second: null, payload: '' });
  });

  it('reads a well formed answer', () => {
    expect(parseSorterAnswer(' {"as":"later","second":"change","payload":"a boss"} ')).toEqual({ as: 'later', second: 'change', payload: 'a boss' });
  });

  it.each(['go-back', 'forward', 'standing-order', 'ask-grown-up'] as Category[])('a model answer of %s always asks the child', (as) => {
    const r = afterModel('hmm the cat thing', ctx(), [], JSON.stringify({ as, second: null, payload: '' }));
    expect(r.kind).toBe('review');
    expect((r as { options: { say?: { as: Category } }[] }).options[0]?.say?.as).toBe(as);
  });

  it.each(['change', 'drawing', 'say-again', 'not-a-game-thing'] as Category[])('a model answer of %s is sorted with why model', (as) => {
    const r = afterModel('hmm the cat thing', ctx(), [], JSON.stringify({ as, second: null, payload: '' }));
    expect(sorted(r)?.why).toBe('model');
    expect(sorted(r)?.slots.as).toBe(as);
  });

  it('unsure from the model shows the rule candidates', () => {
    const r = afterModel('fix it', ctx(), ['go-back', 'change'], '{"as":"unsure","second":null,"payload":""}');
    expect(labels(r)).toEqual(['Go back to the last one that worked', 'Change the game']);
  });

  it('a model change while a pair is open still asks for a pick', () => {
    const r = afterModel('ooh a volcano level', ctx({ pairOpen: true }), [], '{"as":"change","second":null,"payload":""}');
    expect(r.kind === 'review' ? r.question : '').toBe('Pick one way before we go on.');
  });

  it('the prompt names the ten categories, the game nouns and the output shape', () => {
    const p = sorterPrompt('Ooh a volcano!', ctx(), ['change']);
    for (const c of CATEGORIES) expect(p.system).toContain(`- ${c}:`);
    expect(p.system).toContain('Zorblax');
    expect(p.system).toContain('Blob');
    expect(p.system).toContain('{"as":"<category or unsure>","second":<"category" or null>,"payload":"<string>"}');
    expect(p.user).toBe('"ooh a volcano"\ncandidates: ["change"]');
    expect(p.maxTokens).toBe(100);
    expect(p.timeoutMs).toBe(4000);
  });
});
