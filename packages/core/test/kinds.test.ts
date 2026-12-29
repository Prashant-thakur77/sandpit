import { describe, expect, it } from 'vitest';
import { GAME_WORDS, KIND_LINE_MAX, MAX_GAMES, gameMachine, isKind, kindChoices, mayStartGame } from '../src/index.js';

const templates = {
  cat: { name: 'Cat Game', hero: { name: 'Cat' }, rules: { win: 'reach-flag' } },
  maze: { name: 'Maze Game', hero: { name: 'Mouse' }, rules: { win: 'collect-all' } },
  space: { name: 'Space Game', hero: { name: 'Rocket' }, rules: { win: 'survive', seconds: 30 } },
};

describe('the kinds of game to start', () => {
  it('makes one row a kind, in the order of the list, with a line made from the settings', () => {
    expect(kindChoices(['cat', 'maze', 'space'], templates)).toEqual([
      { kind: 'cat', title: 'Cat Game', line: 'You are a cat. Get to the flag.' },
      { kind: 'maze', title: 'Maze Game', line: 'You are a mouse. Get all the coins.' },
      { kind: 'space', title: 'Space Game', line: 'You are a rocket. Stay alive for 30 seconds.' },
    ]);
  });
  it("uses the kit's own line when it has one", () => {
    expect(kindChoices(['cat'], templates, { cat: 'Jump on boxes to the flag.' })[0]?.line).toBe('Jump on boxes to the flag.');
    expect(kindChoices(['cat'], templates, { cat: { line: 'From an object.' } })[0]?.line).toBe('From an object.');
    expect(kindChoices(['pong'], { pong: { about: 'Hit the ball back.' } })[0]).toEqual({ kind: 'pong', title: 'Pong game', line: 'Hit the ball back.' });
  });
  it('takes a kind it has never seen, and leaves out a bad name or a repeat', () => {
    expect(kindChoices(['race', 'race', 'Bad Name', '../x'], {})).toEqual([{ kind: 'race', title: 'Race game', line: 'You are a race. Play it, then change it.' }]);
  });
  it('keeps the line short and free of personal details', () => {
    const long = kindChoices(['cat'], templates, { cat: 'word '.repeat(60) })[0]?.line ?? '';
    expect(long.length).toBeLessThanOrEqual(KIND_LINE_MAX);
    expect(kindChoices(['cat'], templates, { cat: 'write to kid@example.com' })[0]?.line).toBe('You are a cat. Get to the flag.');
  });
  it('knows a kind by the list alone', () => {
    expect(isKind(['cat', 'maze'], 'maze')).toBe(true);
    expect(isKind(['cat', 'maze'], 'space')).toBe(false);
    expect(isKind(['cat'], 7)).toBe(false);
  });
});

describe('whether a new game may start', () => {
  const ok = { guest: false, busy: false, games: 1, kindKnown: true, canMake: true };
  it('says yes for the child with room', () => {
    expect(mayStartGame(ok)).toEqual({ ok: true });
  });
  it('says no to a guest, an unknown kind, a busy line, a full list and a machine that can not make one', () => {
    expect(mayStartGame({ ...ok, guest: true })).toMatchObject({ ok: false, code: 'guest' });
    expect(mayStartGame({ ...ok, kindKnown: false })).toMatchObject({ ok: false, code: 'no-kind' });
    expect(mayStartGame({ ...ok, busy: true })).toMatchObject({ ok: false, code: 'busy' });
    expect(mayStartGame({ ...ok, games: MAX_GAMES })).toMatchObject({ ok: false, code: 'too-many', childText: GAME_WORDS['too-many'] });
    expect(mayStartGame({ ...ok, canMake: false })).toMatchObject({ ok: false, code: 'not-here' });
  });
  it('names each game machine', () => {
    expect(gameMachine('pit-sample', 1)).toBe('pit-sample');
    expect(gameMachine('pit-sample', 2)).toBe('pit-sample-g2');
  });
  it('uses short child words with no banned ones', () => {
    for (const text of Object.values(GAME_WORDS)) expect(text).not.toMatch(/\u2014|\bfirst\b|\bonly\b/iu);
  });
});
