import { describe, expect, it } from 'vitest';
import { DIFF_MAX_LINES, NO_SETTINGS_KEPT, PATH_WORDS, costLine, filesChanged, gameDiff, verdictView } from '../src/index.js';

const base = () => ({
  version: 1, name: 'Cat Game',
  world: { width: 800, height: 450, sky: 'sky', ground: 'sand', gravity: 1400 },
  hero: { name: 'Cat', shape: 'cat', color: 'orange', size: 48, speed: 220, jump: 520, lives: 3, x: 40, y: 362 },
  things: [
    { id: 'p1', kind: 'platform', shape: 'box', color: 'brown', x: 200, y: 330, w: 120, h: 20 },
    { id: 'c1', kind: 'coin', shape: 'coin', color: 'gold', x: 250, y: 294, w: 24, h: 24, points: 1 },
    { id: 'b1', kind: 'enemy', name: 'Blob', shape: 'blob', color: 'green', x: 520, y: 378, w: 32, h: 32, move: { dx: 1, dy: 0, range: 120, speed: 60 } },
    { id: 'd1', kind: 'decor', shape: 'tree', color: 'green', x: 90, y: 330, w: 48, h: 80 },
  ] as Record<string, unknown>[],
  rules: { win: 'reach-flag', touchEnemy: 'lose-life' } as Record<string, unknown>,
  text: { title: 'Cat Game', win: 'You win!', lose: 'Try again!' },
});

describe('what changed, in plain words', () => {
  it('says nothing when nothing changed', () => {
    expect(gameDiff(base(), base())).toEqual([]);
  });
  it('says the colour change and the coins that were added', () => {
    const after = base();
    after.hero.color = 'purple';
    for (const n of [2, 3, 4]) after.things.push({ id: `c${n}`, kind: 'coin', shape: 'coin', color: 'gold', x: 100 * n, y: 200, w: 24, h: 24, points: 1 });
    expect(gameDiff(base(), after)).toEqual(['The cat went from orange to purple.', '3 coins were added.']);
  });
  it('says one of a thing with the right word', () => {
    const after = base();
    after.things.push({ id: 'b2', kind: 'enemy', shape: 'blob', color: 'red', x: 1, y: 1, w: 1, h: 1 });
    after.things = after.things.filter((t) => t.id !== 'd1');
    expect(gameDiff(base(), after)).toEqual(['1 baddie was added.', '1 tree was taken away.']);
  });
  it('says speed, jump, size and lives with both numbers', () => {
    const after = base();
    Object.assign(after.hero, { speed: 150, jump: 700, size: 64, lives: 5 });
    expect(gameDiff(base(), after)).toEqual(['The cat is bigger now (48 to 64).', 'The cat is slower now (220 to 150).', 'The cat jumps higher now (520 to 700).', 'The cat has 5 lives now (it was 3).']);
    const one = base();
    one.hero.lives = 1;
    expect(gameDiff(base(), one)).toEqual(['The cat has 1 life now (it was 3).']);
  });
  it('says the sky, the ground, how things fall and how to win', () => {
    const after = base();
    after.world.sky = 'orange';
    after.world.gravity = 900;
    after.rules = { win: 'survive', seconds: 30, touchEnemy: 'bounce' };
    expect(gameDiff(base(), after)).toEqual(['The sky went from sky to orange.', 'Things fall slower now.', 'You win by staying alive now.', 'Baddies bounce you now.', 'The game lasts 30 seconds now.']);
  });
  it('says a thing moved once, changed colour, or stopped moving', () => {
    const after = base();
    Object.assign(after.things[3] as object, { x: 300, y: 300 });
    (after.things[2] as Record<string, unknown>).color = 'red';
    delete (after.things[2] as Record<string, unknown>).move;
    expect(gameDiff(base(), after)).toEqual(['The blob went from green to red.', 'The blob stays still now.', 'The tree moved.']);
  });
  it('still says something for a field it has never seen', () => {
    const after = { ...base(), weather: { rain: true } } as Record<string, unknown>;
    (after.hero as Record<string, unknown>).hat = 'top';
    expect(gameDiff(base(), after)).toEqual(['The cat has a new hat.', 'The weather changed.']);
  });
  it('says so when a side was not kept, and stops at the most lines', () => {
    expect(gameDiff(null, base())).toEqual([NO_SETTINGS_KEPT]);
    const after = base();
    after.things = Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, kind: 'decor', shape: `shape${i}`, color: 'red', x: i, y: i, w: 1, h: 1 }));
    const lines = gameDiff(base(), after);
    expect(lines).toHaveLength(DIFF_MAX_LINES);
    expect(lines.at(-1)).toMatch(/^And \d+ more changes\.$/u);
  });
  it('uses short child words', () => {
    const after = base();
    after.hero.color = 'purple';
    for (const text of gameDiff(base(), after)) expect(text).not.toMatch(/\u2014|first|only/iu);
  });
});

describe('the files that changed', () => {
  it('lists added, changed and removed files', () => {
    const before = [{ path: 'game.json', sha256: 'a' }, { path: 'rules.js', sha256: 'b' }, { path: 'same.txt', sha256: 'c' }];
    const after = [{ path: 'game.json', sha256: 'z' }, { path: 'same.txt', sha256: 'c' }, { path: 'drawings/cat.png', sha256: 'd' }];
    expect(filesChanged(before, after)).toEqual([{ path: 'drawings/cat.png', change: 'added' }, { path: 'game.json', change: 'changed' }, { path: 'rules.js', change: 'removed' }]);
    expect(filesChanged(null, after)).toBeNull();
  });
});

describe('how it was checked', () => {
  it('shows each check of a passed play-test', () => {
    const v = verdictView({ works: true, reason: 'ok', movedPx: 212.4, hashChanges: 37, ms: 180, checkedBuild: true });
    expect(v.headline).toBe('The play-test passed.');
    expect(v.checks.map((c) => [c.name, c.seen, c.ok])).toEqual([
      ['The game ran', 'Everything it looked at was fine.', true], ['The hero moved', '212 pixels', true], ['The game changed while it ran', '37 changes', true],
      ['The built game was checked', 'yes', true], ['Time the check took', '180 ms', null],
    ]);
  });
  it('shows a failed play-test as failed, never as a pass', () => {
    const v = verdictView({ works: false, reason: 'hero-stuck', detail: 'the hero did not move', movedPx: 0, hashChanges: 12, ms: 90, checkedBuild: false });
    expect(v.works).toBe(false);
    expect(v.headline).toBe('The play-test failed.');
    expect(v.headline).not.toMatch(/works|passed/u);
    expect(v.checks.find((c) => c.name === 'The hero moved')).toMatchObject({ seen: '0 pixels', ok: false });
    expect(v.checks.find((c) => c.name === 'What it said')?.seen).toBe('the hero did not move');
    expect(verdictView({ works: false, reason: 'threw' }).checks[0]).toMatchObject({ ok: false });
    expect(verdictView(null)).toMatchObject({ works: false, headline: 'The play-test failed.' });
    expect(verdictView({ works: 'yes', reason: 'ok' }).works).toBe(false);
  });
  it('shows fields the kit adds later', () => {
    const v = verdictView({ works: true, reason: 'ok', movedPx: 5, hashChanges: 5, ms: 5, checkedBuild: true, coinsTaken: 2, checks: [{ name: 'A coin can be reached', ok: true, seen: 'coin c1' }, { name: 'The flag can be reached', ok: false }], frames: { n: 300 } });
    expect(v.checks.slice(-2)).toEqual([{ name: 'A coin can be reached', seen: 'coin c1', ok: true }, { name: 'The flag can be reached', seen: 'no', ok: false }]);
    expect(v.extra).toEqual([{ name: 'Coins taken', seen: '2' }, { name: 'Frames', seen: '{"n":300}' }]);
  });
  it('says the path and the cost', () => {
    expect(PATH_WORDS.rule).toContain('No model');
    expect(costLine(null)).toContain('No cost');
    expect(costLine({ usd: 0, turns: 0, seconds: 0 })).toContain('cost nothing');
    expect(costLine({ usd: 0.0123, turns: 2, seconds: 4.5 })).toBe('2 model turns, 4.5 seconds. About 0.012 US dollars (estimate).');
    expect(costLine({ usd: null, turns: 1, seconds: 2 })).toContain('not measured');
  });
});
