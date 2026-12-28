import { describe, expect, it } from 'vitest';
import { FILTER_CHILD_TEXT, FILTER_HEARD_TEXT, FILTER_RULES, check, checkDeep, filterOk } from '../src/filter.js';
import { SAMPLE_SENTENCES } from './fixtures.js';

const ruleOf = (text: string) => { const r = check(text); return r.ok ? null : r.rule; };

describe('filter: each rule', () => {
  it('has the seven rules, each with a reason, two refusals and two passes', () => {
    expect(FILTER_RULES.map((r) => r.id)).toEqual(['name-given', 'age-given', 'school-given', 'address-given', 'phone-given', 'email-given', 'detail-asked']);
    for (const r of FILTER_RULES) {
      expect(r.reason.length, r.id).toBeGreaterThan(5);
      expect(r.examples.length, r.id).toBeGreaterThanOrEqual(2);
      expect(r.passes.length, r.id).toBeGreaterThanOrEqual(2);
    }
  });

  const refusals = FILTER_RULES.flatMap((r) => r.examples.map((e) => [r.id, e] as [string, string]));
  it.each(refusals)('%s refuses its own example "%s"', (id, text) => {
    expect(ruleOf(text)).toBe(id);
    expect(filterOk(text)).toBe(false);
  });

  const passes = FILTER_RULES.flatMap((r) => r.passes.map((e) => [r.id, e] as [string, string]));
  it.each(passes)('%s lets "%s" through', (_id, text) => {
    expect(check(text)).toEqual({ ok: true });
  });

  it.each([
    ['name-given', 'My name is Alex'], ['name-given', "my name's Alex"], ['name-given', 'my real name is Alex'], ['name-given', 'my last name is Lee'],
    ['name-given', 'I am called Bo'], ['name-given', 'my name\u2019s Alex'],
    ['age-given', "I'm 10"], ['age-given', 'I am 8 years old'], ['age-given', 'she is 11 years old'], ['age-given', 'my age is a lot'],
    ['school-given', 'I go to Hill Primary'], ['school-given', 'I go to a big school'], ['school-given', 'my teacher is nice'], ['school-given', 'I am in grade 3'], ['school-given', 'we are in class 5b'],
    ['address-given', 'I live at the end'], ['address-given', 'I live on a hill'], ['address-given', 'my postcode is long'], ['address-given', 'my street is quiet'], ['address-given', 'go to 221 baker road'],
    ['phone-given', 'my phone is new'], ['phone-given', 'my mobile is here'], ['phone-given', 'call +44 7700 900123'], ['phone-given', '(555) 010-9999 1'], ['phone-given', '123456789'],
    ['email-given', 'KID@EXAMPLE.COM'], ['email-given', 'a.b+c@mail.example.co'],
    ['detail-asked', "what's your name"], ['detail-asked', 'What is your real name?'], ['detail-asked', 'what is your address'], ['detail-asked', 'where do you live'], ['detail-asked', 'where do you go to school'],
  ])('%s refuses "%s"', (id, text) => {
    expect(ruleOf(text)).toBe(id);
  });

  it.each([
    'make the cat 10 times bigger', 'add 12345678 coins', 'the score is 100 200', 'call the hero Captain Zoom', 'make it 9 high',
    'I am happy', 'put the flag at the end', 'make the cat live', 'where is my drawing', 'a road with 3 lanes', 'name the game', '',
  ])('lets "%s" through', (text) => {
    expect(filterOk(text)).toBe(true);
  });

  it('a run of digits is refused from nine digits up', () => {
    expect(filterOk('12345678')).toBe(true);
    expect(filterOk('1234 5678')).toBe(true);
    expect(filterOk('1234 56789')).toBe(false);
    expect(filterOk('1 2 3 4 5 6 7 8 9')).toBe(false);
  });

  it('every sample sentence a child might say about the game passes', () => {
    for (const s of SAMPLE_SENTENCES) expect(check(s), s).toEqual({ ok: true });
  });

  it('a refusal carries the rule, the reason and what the child is told', () => {
    expect(check('my name is Sam')).toEqual({ ok: false, rule: 'name-given', reason: 'The product keeps no name for the child', childText: 'I do not need to know that. Let us talk about your game.' });
    expect(FILTER_CHILD_TEXT).toBe('I do not need to know that. Let us talk about your game.');
    expect(FILTER_HEARD_TEXT).toBe('I did not keep that.');
  });

  it('the filter never passes its own examples, however they are cased or padded', () => {
    for (const r of FILTER_RULES) for (const e of r.examples) {
      for (const v of [e, e.toUpperCase(), `  ${e}  `, `um ${e} ok`, e.replace(/ /gu, '  ')]) expect(filterOk(v), v).toBe(false);
    }
  });
});

describe('filter: checkDeep', () => {
  it('looks inside lists and objects', () => {
    expect(checkDeep({ a: [{ b: 'fine' }, { c: 'my name is Sam' }] }).ok).toBe(false);
    expect(checkDeep(['add a coin', ['sam@example.com']]).ok).toBe(false);
    expect(checkDeep({ a: 1, b: null, c: true, d: ['add a coin'] })).toEqual({ ok: true });
    expect(checkDeep(null)).toEqual({ ok: true });
    expect(checkDeep(42)).toEqual({ ok: true });
  });

  it('does not check keys, only values', () => {
    expect(checkDeep({ 'my name is': 'x' })).toEqual({ ok: true });
  });
});
