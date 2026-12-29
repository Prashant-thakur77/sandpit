// "Start a new game" and "My games": the kinds come from the kit's own list, a new game gets a machine
// and a line of its own, and the old game's line stays reachable.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_GAMES } from '@sandpit/core';
import { TEMPLATE_NAMES } from '@sandpit/kit';
import { cleanTemp, dotOf, get, makeLine, post, sayEvents } from './helpers.js';
import type { TestLine } from './helpers.js';

let t: TestLine;
interface Games { games: { id: number; name: string; kind: string | null; dots: number; active: boolean; lastSaid: string }[]; kinds: { kind: string; title: string; line: string }[]; canStart: boolean; max: number }
const games = async (): Promise<Games> => (await (await get(t.app, '/api/games')).json()) as Games;
const lineOf = async (): Promise<{ game: { id: number; name: string; sprite: string }; dots: { sentence: string; works: boolean; isCurrent: boolean }[] }> => (await (await get(t.app, '/api/line?scope=me')).json()) as never;

beforeAll(async () => {
  t = await makeLine('games', { needMb: 600 });
  dotOf(await sayEvents(t.app, { scope: 'me', text: 'make the cat purple' }));
  await t.world.idle();
}, 300_000);

afterAll(async () => {
  await t?.close();
  cleanTemp();
});

describe('the kind picker', () => {
  it("offers the kit's own kinds, each with one line", async () => {
    const view = await games();
    expect(view.kinds.map((k) => k.kind)).toEqual([...TEMPLATE_NAMES]);
    for (const kind of ['cat', 'maze', 'space']) expect(view.kinds.map((k) => k.kind)).toContain(kind);
    for (const k of view.kinds) {
      expect(k.title.length).toBeGreaterThan(2);
      expect(k.line).toMatch(/^[A-Z].*\.$/u);
      expect(k.line).not.toMatch(/\u2014|\bfirst\b|\bonly\b/iu);
    }
    expect(view).toMatchObject({ canStart: true, max: MAX_GAMES });
    expect(view.games).toHaveLength(1);
    expect(view.games[0]).toMatchObject({ name: 'Cat Game', active: true, dots: 2, lastSaid: 'make the cat purple' });
  });

  it('refuses a kind the kit does not have', async () => {
    const res = await post(t.app, '/api/games/new', { kind: 'chess' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { childText: string }).childText).toBe('I do not know that kind of game.');
    expect((await games()).games).toHaveLength(1);
  });

  it('starts a maze game on a machine of its own, with a line of its own', async () => {
    const res = await post(t.app, '/api/games/new', { kind: 'maze' });
    expect(res.status).toBe(200);
    const made = (await res.json()) as { ok: boolean; game: { id: number; name: string; kind: string }; childText: string };
    expect(made).toMatchObject({ ok: true, game: { name: 'Maze Game', kind: 'maze' }, childText: 'Your new game is ready.' });
    const view = await lineOf();
    expect(view.game).toMatchObject({ name: 'Maze Game', sprite: 'pit-sample-g2' });
    expect(view.dots.map((d) => [d.sentence, d.works, d.isCurrent])).toEqual([['a maze game', true, true]]);
    const page = await get(t.app, '/pit/me/game/');
    expect(page.status).toBe(200);
    // The new machine has its own starting save, and the feed says what happened.
    expect((await t.world.driver.listCheckpoints('pit-sample-g2')).map((c) => c.id)).toContain('golden');
    const feed = (await (await get(t.app, '/api/events')).json()) as { events: { kind: string; text: string; sprite: string }[] };
    expect(feed.events.some((e) => e.kind === 'game' && e.sprite === 'pit-sample-g2' && e.text.includes('maze'))).toBe(true);
    expect(feed.events.some((e) => e.kind === 'fork' && e.text.includes('pit-sample-g2'))).toBe(true);
  }, 120_000);

  it('changes the new game without touching the old one', async () => {
    const dot = dotOf(await sayEvents(t.app, { scope: 'me', text: 'make the sky orange' }));
    expect(dot.works).toBe(true);
    await t.world.idle();
    const view = await games();
    expect(view.games.map((g) => [g.name, g.kind, g.dots, g.active])).toEqual([['Cat Game', null, 2, false], ['Maze Game', 'maze', 2, true]]);
    const inside = (await (await get(t.app, `/api/dot/${dot.id}/inside`)).json()) as { changed: string[] };
    expect(inside.changed[0]).toMatch(/^The sky went from \w+ to orange\.$/u);
  });

  it('keeps the old line reachable: switch back and it is all there', async () => {
    const cat = (await games()).games.find((g) => g.name === 'Cat Game');
    const res = await post(t.app, '/api/games/switch', { gameId: cat?.id });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { childText: string }).childText).toBe('Here is your game.');
    const view = await lineOf();
    expect(view.game).toMatchObject({ name: 'Cat Game', sprite: 'pit-sample' });
    expect(view.dots.map((d) => d.sentence)).toEqual(['a cat game', 'make the cat purple']);
    const state = await t.world.pit.state('pit-sample');
    expect((state.game as { hero: { color: string } }).hero.color).toBe('purple');
    expect((await post(t.app, '/api/games/switch', { gameId: 9999 })).status).toBe(404);
  });

  it('never lets a guest start or switch a game', async () => {
    const cookie = `sandpit_visitor=${'a'.repeat(32)}`;
    expect((await get(t.app, '/api/games', cookie)).status).toBe(403);
    expect((await post(t.app, '/api/games/new', { kind: 'space' }, cookie)).status).toBe(403);
    expect((await post(t.app, '/api/games/switch', { gameId: 1 }, cookie)).status).toBe(403);
    expect((await games()).games).toHaveLength(2);
  });
});
