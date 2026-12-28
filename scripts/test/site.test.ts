// The recording in site/replay, the static copy `pnpm site:build` writes, and the words of the replay bar.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { A } from '../../apps/line/web/copy/adult.js';
import { replayBarText, stepLabel } from '../../apps/line/web/replayText.js';
import { NOT_FOUND, staticPath } from '../../apps/line/web/static.js';
import { unpackPlayable } from '../../packages/kit/src/source.js';
import { REPO_ROOT, checkClaims } from '../claims-check.js';
import { RECORD_SENTENCES, RECORD_WRECK, withPlayables } from '../record-session.js';
import type { Session } from '../record-session.js';
import { REPOSITORY, buildSite, homeWords, staticIndex } from '../site-build.js';
import { serveSite } from '../site-serve.js';

const replayDir = join(REPO_ROOT, 'site', 'replay');
const sessionText = (): string => readFileSync(join(replayDir, 'session.json'), 'utf8');
const session = (): Session => JSON.parse(sessionText()) as Session;

function keysOf(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.add(k); keysOf(v, out); }
  return out;
}

describe('the recording in site/replay', () => {
  it('says where it ran and when, and is closed', () => {
    const s = session();
    expect(Object.keys(s).sort()).toEqual(['ended', 'events', 'recorded_at', 'where']);
    expect(s.where).toBe('laptop stand-in');
    expect(s.ended).toBe(true);
    expect(Date.parse(s.recorded_at)).not.toBeNaN();
    expect(new Date(s.recorded_at).toISOString()).toBe(s.recorded_at);
  });

  it('holds the scripted visit in order, each event with its time', () => {
    const s = session();
    const kinds = s.events.map((e) => e.kind);
    expect(kinds[0]).toBe('start');
    expect(kinds[kinds.length - 1]).toBe('end');
    for (const [i, e] of s.events.entries()) {
      expect(typeof e.t).toBe('number');
      expect(e.t).toBeGreaterThanOrEqual(i === 0 ? 0 : (s.events[i - 1]?.t ?? 0));
    }
    // Three changes, each handled by the rule path and each one working.
    const say = s.events.filter((e) => e.kind === 'say').map((e) => e.event as { type: string; text?: string; dot?: { sentence: string; works: boolean; path: string } });
    const dots = say.filter((e) => e.type === 'dot').map((e) => e.dot);
    expect(dots.map((d) => d?.sentence)).toEqual([...RECORD_SENTENCES]);
    for (const d of dots) expect(d).toMatchObject({ works: true, path: 'rule' });
    // The wreck, the pull back, the go-back by memory, the family folder.
    const order = ['wreck', 'move', 'memory', 'folder', 'end'].map((k) => kinds.indexOf(k));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const wreck = s.events.find((e) => e.kind === 'wreck') as unknown as { wreck: string; verdict: { mine: { works: boolean } } };
    expect(wreck.wreck).toBe(RECORD_WRECK);
    expect(wreck.verdict.mine.works).toBe(false);
    const moves = s.events.filter((e) => e.kind === 'move').map((e) => e.receipt as { how: string; where: string; verdict: { works: boolean } });
    expect(moves.map((m) => m.how)).toEqual(['pull', 'memory']);
    for (const m of moves) expect(m).toMatchObject({ where: 'laptop stand-in', verdict: { works: true } });
    const memory = s.events.find((e) => e.kind === 'memory') as unknown as { result: { hits: { sentence: string; fusedRank: number }[] } };
    expect(memory.result.hits[0]).toMatchObject({ sentence: 'make the cat purple', fusedRank: 1 });
    const folder = s.events.find((e) => e.kind === 'folder') as unknown as { result: { versions: unknown[] } };
    expect(folder.result.versions.length).toBeGreaterThan(0);
  });

  it('names a packed game for each step that changes the game, and each one is a real build', () => {
    const s = session();
    const named = s.events.filter((e) => e.playable !== undefined);
    // The start, three changes, the wreck (no game), the pull back and the go-back by memory.
    expect(named.map((e) => (e.playable === null ? 'broken' : 'game'))).toEqual(['game', 'game', 'game', 'game', 'broken', 'game', 'game']);
    expect(named.find((e) => e.playable === null)?.kind).toBe('wreck');
    const files = [...new Set(named.map((e) => e.playable).filter((p): p is string => typeof p === 'string'))].sort();
    for (const name of files) expect(name).toMatch(/^dot-\d+\.html$/u);
    expect(readdirSync(replayDir).filter((n) => n.endsWith('.html')).sort()).toEqual(files);
    for (const name of files) {
      const source = unpackPlayable(readFileSync(join(replayDir, name)));
      expect(Object.keys(source).length).toBeGreaterThan(0);
    }
    // The pull back lands on the dot before the wrecked one; its game is the one packed when that dot was made.
    const dotEvents = s.events.filter((e) => (e.event as { type?: string } | undefined)?.type === 'dot');
    expect(named[5]?.playable).toBe(dotEvents[1]?.playable);
  });

  it('holds no sound, header, cookie, visitor id or path of the computer it was made on', () => {
    for (const name of readdirSync(replayDir)) {
      const text = readFileSync(join(replayDir, name), 'utf8');
      expect(text).not.toContain('sandpit_visitor');
      expect(text).not.toContain(REPO_ROOT);
      expect(text).not.toContain(homedir());
      expect(text).not.toMatch(/set-cookie|authorization|user-agent|x-forwarded-for/iu);
    }
    const text = sessionText();
    // A visitor id is 32 hex characters. Hashes in the file are longer and carry their kind in front.
    expect(text).not.toMatch(/(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/u);
    expect(text).not.toContain('RIFF');
    expect(text).not.toMatch(/data:audio|audio\/(?:wav|webm|ogg|mpeg)/iu);
    for (const key of keysOf(JSON.parse(text))) expect(key).not.toMatch(/header|cookie|audio|visitor/iu);
  });
});

describe('withPlayables', () => {
  it('names the game of the start, of a new dot and of a move, and marks a wreck as broken', () => {
    const line = (current: number) => ({ dots: [1, 2, 3].map((id) => ({ id, seq: id - 1, isCurrent: id === current })) });
    const out = withPlayables({
      recorded_at: '2026-12-28T10:00:00.000Z', where: 'laptop stand-in', ended: true,
      events: [
        { t: 0, kind: 'start' },
        { t: 1, kind: 'line', line: line(2) },
        { t: 2, kind: 'say', event: { type: 'dot', dot: { id: 4, seq: 3 } } },
        { t: 3, kind: 'wreck', verdict: { mine: { works: false } } },
        { t: 4, kind: 'move', receipt: { toDot: 2 } },
        { t: 5, kind: 'say', event: { type: 'moved', move: { toDot: 3 } } },
        { t: 6, kind: 'line', line: line(3) },
      ],
    }, new Set([1, 3]));
    expect(out.events.map((e) => e.playable)).toEqual([undefined, 'dot-1.html', 'dot-3.html', null, 'dot-1.html', undefined, undefined]);
  });
});

describe('the replay bar', () => {
  it('says laptop stand-in, with the date of the file, for a stand-in recording', () => {
    expect(replayBarText('laptop stand-in', '28 December 2026')).toEqual({ title: 'Recording of a laptop stand-in session on 28 December 2026', sub: 'Nothing here is live.', standIn: true });
  });

  it('says a real session on a guest fork for a recording made on a Sprite', () => {
    expect(replayBarText('guest fork', '3 January 2027')).toEqual({ title: 'Recording of a real session on 3 January 2027', sub: 'Recorded on a guest fork. Nothing here is live.', standIn: false });
  });

  it('never calls a recording real when the file does not say it ran on a Sprite', () => {
    for (const where of [undefined, null, '', 'somewhere']) expect(replayBarText(where, 'a day').title).toBe(A.replayBarStandIn('a day'));
  });

  it('lists the steps a reader follows and leaves the readings of the line out', () => {
    expect(stepLabel({ t: 0, kind: 'say', event: { type: 'heard', text: 'make the cat red' } })).toBe('Typed: make the cat red');
    expect(stepLabel({ t: 0, kind: 'wreck', wreck: 'everything' })).toContain('(everything)');
    expect(stepLabel({ t: 0, kind: 'line' })).toBeNull();
    expect(stepLabel({ t: 0, kind: 'say', event: { type: 'done' } })).toBeNull();
    for (const e of session().events) { const label = stepLabel(e as never); if (label !== null) expect(label.trim()).not.toBe(''); }
  });
});

describe('the static copy', () => {
  let dir = '';
  let files: string[] = [];
  beforeAll(async () => {
    const base = join(REPO_ROOT, '.sandpit', 'tmp');
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, 'site-'));
    files = (await buildSite({ outDir: join(dir, 'dist'), dataDir: join(dir, 'data'), print: () => {} })).files;
  }, 120_000);
  afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
  const read = (name: string): string => readFileSync(join(dir, 'dist', name), 'utf8');

  it('has the page shell, the script, the styles, the recording, the tables and the picture', () => {
    for (const name of ['index.html', 'app.js', 'app.css', 'proof.json', 'assets/hero.gif', 'replay/session.json']) expect(files).toContain(name);
    expect(files.filter((f) => /^replay\/dot-\d+\.html$/u.test(f)).length).toBe(readdirSync(replayDir).filter((n) => n.endsWith('.html')).length);
    expect(read('replay/session.json')).toBe(sessionText());
    expect(existsSync(join(dir, 'data'))).toBe(false);
  });

  it('marks its index.html as the static copy and loads its files from the root of the site', () => {
    const html = read('index.html');
    expect(html).toContain('window.__SANDPIT_STATIC__=');
    expect(html).toContain('src="./app.js"');
    // The base tag makes ./app.js mean /app.js on any address, so a deep unknown address still loads.
    expect(html).toContain('<base href="/">');
    expect(html).toContain('href="./app.css"');
    expect(html.replace('<base href="/">', '')).not.toMatch(/(?:src|href)="\/[^/]/u);
    expect(html).toContain(REPOSITORY);
  });

  it('never asks a Line for anything: no script or page of it names an API path', () => {
    for (const name of ['app.js', 'index.html', 'app.css']) {
      expect(read(name)).not.toContain('/api/');
      expect(read(name)).not.toContain('/pit/');
    }
    // The files a page reads are named from where the script sits.
    expect(read('app.js')).toContain('replay/session.json');
    expect(read('app.js')).toContain('proof.json');
    expect(read('app.js')).toContain('import.meta.url');
  });

  it('serves every file it names, and the page shell for a deep link', async () => {
    const site = await serveSite(join(dir, 'dist'));
    try {
      for (const name of ['app.js', 'app.css', 'proof.json', 'replay/session.json', 'assets/hero.gif']) {
        const res = await fetch(`${site.url}/${name}`);
        expect(res.status).toBe(200);
        expect((await res.arrayBuffer()).byteLength).toBe(readFileSync(join(dir, 'dist', name)).byteLength);
      }
      expect(await (await fetch(`${site.url}/proof`)).text()).toBe(read('index.html'));
      expect(site.asked.some((path) => path.startsWith('/api/'))).toBe(false);
    } finally {
      await site.close();
    }
  });

  it('shows tables built from docs/evidence, each saying where it ran, with the numbers `pnpm claims` computes', async () => {
    const proof = JSON.parse(read('proof.json')) as { standInOnly: boolean; sections: { key: string; where: string | null; live: boolean; notRun: boolean; rows: string[][]; source: { files: string[] } }[] };
    expect(proof.standInOnly).toBe(true);
    const ran = proof.sections.filter((s) => !s.notRun);
    expect(ran.length).toBeGreaterThan(0);
    for (const s of proof.sections) {
      expect(s.live).toBe(false);
      expect(['natural', 'visits']).not.toContain(s.key);
    }
    for (const s of ran) {
      expect(s.where).toBe('laptop stand-in');
      for (const file of s.source.files) expect(file.startsWith('docs/evidence/')).toBe(true);
    }
    const { claims } = await checkClaims();
    const all = proof.sections.find((s) => s.key === 'wrecks-ours')?.rows.find((row) => row[1] === claims.get('laptop-stand-in.wrecks.all.count') && row.slice(2).join('|') === ['slider', 'git', 'reinstall'].map((arm) => claims.get(`laptop-stand-in.wrecks.all.${arm}`)).join('|'));
    expect(all).toBeDefined();
  });

  it('has the not-found words in the app, and the description and link-preview tags in index.html', () => {
    expect(read('app.js')).toContain('This page is not here.');
    const html = read('index.html');
    const tag = (kind: string, name: string): string | undefined => new RegExp(`<meta ${kind}="${name}" content="([^"]*)">`, 'u').exec(html)?.[1];
    expect(tag('name', 'description')?.length).toBeGreaterThan(20);
    expect(tag('property', 'og:title')).toContain('Sandpit');
    expect(tag('property', 'og:description')?.length).toBeGreaterThan(20);
    expect(tag('property', 'og:image')).toBe('https://sandpit.prashantthakur.dev/assets/first-screen.png');
    expect(existsSync(join(dir, 'dist', 'assets', 'first-screen.png'))).toBe(true);
  });

  it('sizes nothing by the width of the window with its scrollbar, which would make a page scroll sideways', () => {
    expect(read('app.css')).not.toMatch(/\d(?:vw|dvw|svw|lvw)\b/u);
  });

  it('reads the home page words from README.md', () => {
    const readme = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8');
    const words = homeWords(readme);
    expect(readme).toContain(`**${words.line}**`);
    expect(readme).toContain(words.tagline);
    expect(readme).toContain(`![${words.heroAlt}](docs/assets/hero.gif)`);
    expect(words.heroNote).toContain('laptop stand-in');
    expect(read('index.html')).toContain(JSON.stringify(words.tagline));
    expect(() => homeWords('# Nothing\n\nNo line here.\n')).toThrow();
    expect(staticIndex('<title>Sandpit</title><noscript>x</noscript><script type="module" src="/app.js"></script>', { ...words, line: 'a </script> b' })).not.toContain('a </script> b');
  });
});

describe('routes of the static copy', () => {
  it('reads the page from the hash, then from a deep link, and stays put for an anchor on the page', () => {
    expect(staticPath('', '/', null)).toBe('/');
    expect(staticPath('#/replay', '/', null)).toBe('/replay');
    expect(staticPath('', '/proof', null)).toBe('/proof');
    expect(staticPath('', '/some/folder/replay/', null)).toBe('/replay');
    expect(staticPath('#/', '/proof', '/proof')).toBe('/');
    expect(staticPath('#timings-laptop-stand-in', '/', '/proof')).toBe('/proof');
  });

  it('names no page for an address it does not know, so the not-found view is drawn', () => {
    expect(staticPath('', '/nothing-here', null)).toBe(NOT_FOUND);
    expect(staticPath('', '/a/b', null)).toBe(NOT_FOUND);
    expect(['/', '/replay', '/proof']).not.toContain(NOT_FOUND);
    expect(staticPath('', '/index.html', null)).toBe('/');
    // A copy served from a folder: that folder is home, and nothing else is.
    expect(staticPath('', '/copy/', null, '/copy/')).toBe('/');
    expect(staticPath('', '/copy', null, '/copy/')).toBe('/');
    expect(staticPath('', '/copy/other', null, '/copy/')).toBe(NOT_FOUND);
    // The link home on the not-found view carries the hash, which wins.
    expect(staticPath('#/', '/nothing-here', NOT_FOUND)).toBe('/');
    expect(staticPath('#/nope', '/', null)).toBe('/nope');
  });
});
