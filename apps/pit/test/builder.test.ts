// The builder loop with a scripted model, on a real golden pit: real files, the real sandpit
// command, real commits. The model here only says which tool to call; the pit decides the rest.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STEPS } from '@sandpit/core';
import type { Budget, PriceTable } from '@sandpit/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeModel, runBuilder, systemPrompt } from '../src/index.js';
import type { BuildEvent, DoneEvent, FakeModel, FakeScript, FakeTurn } from '../src/index.js';
import { appFor, cleanTemp, copyPit, gameJson, gitOut, makeGolden, post, sseEvents } from './helpers.js';
import type { Golden, TestPit } from './helpers.js';

let goldenPit: Golden;

beforeAll(async () => {
  goldenPit = await makeGolden();
  if (!goldenPit.offline) console.warn('pit tests: npm install --offline failed, so the kit was installed with plain npm install');
}, 400_000);

afterAll(() => {
  cleanTemp();
});

const ROOMY: Budget = { turns: 8, seconds: 90, usd: 1 };
const SENTENCE = 'make the dragon breathe fire';

const read = (path: string): FakeTurn => ({ tools: [{ name: 'read_file', input: { path } }] });
const write = (path: string, content: string): FakeTurn => ({ tools: [{ name: 'write_file', input: { path, content } }] });
const cmd = (command: string): FakeTurn => ({ tools: [{ name: 'run', input: { command } }] });

const RULES = [
  'export function setup(state, api) { state.vars.puffs = 0; }',
  'export function tick(state, input, dt, api) {',
  '  if (input.jump) state.vars.puffs += 1;',
  '}',
  '',
].join('\n');

interface Built {
  events: BuildEvent[];
  steps: string[];
  done: DoneEvent;
  model: FakeModel;
}

async function build(pit: TestPit, script: FakeScript, opts: { budget?: Budget; dotId?: number; prices?: PriceTable; available?: boolean; words?: string[] } = {}): Promise<Built> {
  const model = createFakeModel(script, { available: opts.available !== false });
  const events: BuildEvent[] = [];
  const done = await runBuilder(
    { sentence: SENTENCE, dotId: opts.dotId ?? 12, budget: opts.budget ?? ROOMY, notebookWords: opts.words ?? ['Zorblax'] },
    { model, modelId: 'test-model', gameDir: pit.game, env: pit.env, emit: (ev) => events.push(ev), ...(opts.prices ? { prices: opts.prices } : {}) },
  );
  const steps = events.filter((ev) => ev.type === 'step').map((ev) => (ev as { text: string }).text);
  return { events, steps, done, model };
}

// What the pit told the model about the tool calls of turn `n` (from 0).
function toolResults(model: FakeModel, n: number): { content: string; is_error?: boolean }[] {
  const next = model.calls[n + 1];
  if (!next) throw new Error(`the model was not called after turn ${n}`);
  return (next.messages[next.messages.length - 1] as { content: { content: string; is_error?: boolean }[] }).content;
}

function jumpGame(pit: TestPit, jump: number): string {
  const game = gameJson(pit);
  game.hero.jump = jump;
  return `${JSON.stringify(game, null, 2)}\n`;
}

describe('a change that works', () => {
  it('reads, writes settings, builds, play-tests, streams child-word steps and commits', async () => {
    const pit = copyPit(goldenPit);
    const out = await build(pit, [read('game.json'), write('game.json', jumpGame(pit, 700)), cmd('sandpit build'), cmd('sandpit playtest --json')]);
    expect(out.steps).toEqual([
      'I am thinking about how to do it.',
      'I am looking at your game.',
      "I am changing the game's settings.",
      'I am putting the game together.',
      'I am playing it to check it works.',
    ]);
    expect(out.done).toMatchObject({ type: 'done', ok: true, turns: 4, summary: 'I changed your game.' });
    expect(out.done.reason).toBeUndefined();
    expect(out.events[out.events.length - 1]).toBe(out.done);
    expect(out.events.filter((ev) => ev.type === 'tool').map((ev) => (ev as { name: string }).name)).toEqual(['read_file', 'write_file', 'run', 'run']);
    // Each tool event comes before the step sentence it explains.
    expect(out.events.map((ev) => ev.type)).toEqual(['step', 'tool', 'step', 'tool', 'step', 'tool', 'step', 'tool', 'step', 'done']);
    expect(gameJson(pit).hero.jump).toBe(700);
    expect(gitOut(pit, ['log', '-1', '--format=%an <%ae> %s'])).toBe(`Sandpit <sandpit@localhost> dot 12: ${SENTENCE}`);
    expect(out.done.commit).toBe(gitOut(pit, ['rev-parse', 'HEAD']));
    expect(gitOut(pit, ['status', '--porcelain'])).toBe('');
    // The model saw the file and the play-test verdict.
    expect(toolResults(out.model, 0)[0]?.content).toContain('"Cat Game"');
    expect(out.model.calls).toHaveLength(4);
    expect(out.model.calls[0]?.model).toBe('test-model');
    expect(out.model.calls[0]?.tools).toHaveLength(3);
  });

  it('writes rules.js, builds, play-tests, and uses the model\'s last sentence as the summary', async () => {
    const pit = copyPit(goldenPit);
    const out = await build(pit, [
      read('rules.js'),
      write('rules.js', RULES),
      cmd('sandpit build'),
      { text: 'The cat puffs when it jumps now.', tools: [{ name: 'run', input: { command: 'sandpit playtest --json' } }] },
    ]);
    expect(out.steps).toEqual([
      STEPS['builder-start'], STEPS['read-rules'], STEPS['write-rules'], STEPS.build, STEPS.playtest,
    ]);
    expect(out.done).toMatchObject({ ok: true, turns: 4, summary: 'The cat puffs when it jumps now.' });
    expect(toolResults(out.model, 0)[0]).toMatchObject({ content: 'no such file', is_error: true });
    expect(readFileSync(join(pit.game, 'rules.js'), 'utf8')).toBe(RULES);
    expect(gitOut(pit, ['show', '--name-only', '--format=%s', 'HEAD'])).toBe(`dot 12: ${SENTENCE}\n\nrules.js`);
    expect(readFileSync(join(pit.game, 'dist', 'index.html'), 'utf8')).toContain('puffs');
  });

  it('stops asking the model once the build passed and the play-test works', async () => {
    const pit = copyPit(goldenPit);
    const script: FakeScript = (n) => [write('game.json', jumpGame(pit, 600)), cmd('sandpit build'), cmd('sandpit playtest --json')][n] ?? read('game.json');
    const out = await build(pit, script);
    expect(out.done).toMatchObject({ ok: true, turns: 3 });
    expect(out.model.calls).toHaveLength(3);
  });

  it('does not count a build and a play-test that ran before the newest write', async () => {
    const pit = copyPit(goldenPit);
    const out = await build(pit, [
      cmd('sandpit build'),
      cmd('sandpit playtest --json'),
    ]);
    // Nothing was written, so the two checks stand and the loop is done after them.
    expect(out.done).toMatchObject({ ok: true, turns: 2 });

    const pit2 = copyPit(goldenPit);
    const script: FakeScript = (n) => [
      write('tools/noop.mjs', 'console.log(1);\n'),
      cmd('sandpit build'),
      cmd('node tools/noop.mjs'),
      cmd('sandpit playtest --json'),
    ][n] ?? read('game.json');
    const out2 = await build(pit2, script, { budget: { turns: 6, seconds: 90, usd: 1 } });
    // The script ran after the build, so that build no longer counts, even though the play-test works.
    expect(out2.done).toMatchObject({ ok: false, turns: 6, reason: 'budget-turns' });
    expect(toolResults(out2.model, 3)[0]?.content).toContain('"works":true');
  });

  it('runs a script the builder wrote under tools/', async () => {
    const pit = copyPit(goldenPit);
    const script = "import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('sounds', { recursive: true });\nwriteFileSync('sounds/made.txt', 'beep');\nconsole.log('made a sound');\n";
    const out = await build(pit, [write('tools/make.mjs', script), cmd('node tools/make.mjs'), cmd('ls sounds'), cmd('sandpit build'), cmd('sandpit playtest --json')]);
    expect(out.done.ok).toBe(true);
    expect(out.steps).toEqual([STEPS['builder-start'], STEPS['write-other'], STEPS['node-tool'], STEPS['look-around'], STEPS.build, STEPS.playtest]);
    expect(readFileSync(join(pit.game, 'sounds', 'made.txt'), 'utf8')).toBe('beep');
    expect(toolResults(out.model, 1)[0]?.content).toBe('exit 0\nmade a sound');
    expect(toolResults(out.model, 2)[0]?.content).toBe('exit 0\nmade.txt');
  });

  it('streams the same events through POST /build', async () => {
    const pit = copyPit(goldenPit);
    const model = createFakeModel([read('game.json'), write('game.json', jumpGame(pit, 700)), cmd('sandpit build'), cmd('sandpit playtest --json')]);
    const app = appFor(pit, model);
    const res = await post(app, '/build', { sentence: SENTENCE, dotId: 12, budget: { turns: 7, seconds: 78, usd: 0.14 }, notebookWords: ['Zorblax'] });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const events = sseEvents(await res.text());
    expect(events[0]).toEqual({ type: 'step', text: 'I am thinking about how to do it.' });
    expect(events.filter((ev) => ev.type === 'step')).toHaveLength(5);
    expect(events[events.length - 1]).toMatchObject({ type: 'done', ok: true, turns: 4 });
    expect(gitOut(pit, ['log', '-1', '--format=%s'])).toBe(`dot 12: ${SENTENCE}`);
    expect(model.calls[0]?.system).toContain('Zorblax');
    // The pit is free again for the next change.
    const next = await post(app, '/apply', { patch: [{ op: 'replace', path: '/hero/speed', value: 275 }], sentence: 'make the cat faster', dotId: 13 });
    expect(await next.json()).toMatchObject({ ok: true });
    expect(await (await post(app, '/playtest')).json()).toMatchObject({ works: true });
  });
});

describe('what the tools refuse', () => {
  it('refuses a command that is not on the list and runs nothing', async () => {
    const pit = copyPit(goldenPit);
    const marker = join(pit.home, 'marker');
    const out = await build(pit, [
      cmd('curl http://example.com'),
      cmd(`touch ${marker}`),
      cmd('rm -rf node_modules'),
      cmd('sandpit build; touch marker'),
      cmd('cat ../.config/sandpit/pit.json'),
      cmd('ls /etc'),
      cmd('npm install ../evil'),
      cmd('git log'),
      cmd('sandpit build'),
      cmd('sandpit playtest --json'),
    ], { budget: { turns: 12, seconds: 90, usd: 1 } });
    for (let n = 0; n < 8; n += 1) expect(toolResults(out.model, n)[0], `turn ${n}`).toMatchObject({ content: 'not allowed', is_error: true });
    // The refusal is said once, not eight times in a row.
    expect(out.steps).toEqual([STEPS['builder-start'], "I can't do that here. I am trying another way.", STEPS.build, STEPS.playtest]);
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(join(pit.game, 'marker'))).toBe(false);
    expect(existsSync(join(pit.game, 'node_modules', '@sandpit', 'kit', 'package.json'))).toBe(true);
    // A refused call still counts as a turn.
    expect(out.done).toMatchObject({ ok: true, turns: 10 });
  });

  it('refuses a path outside the game and a file it may not write', async () => {
    const pit = copyPit(goldenPit);
    const pkg = readFileSync(join(pit.game, 'package.json'), 'utf8');
    const out = await build(pit, [
      write('../../etc/passwd', 'x'),
      write('package.json', '{}'),
      write('../escape.js', 'x'),
      write('/tmp/escape.js', 'x'),
      write('node_modules/zod/index.js', 'x'),
      write('.git/hooks/pre-commit', 'x'),
      read('../.config/sandpit/pit.json'),
      read('/etc/passwd'),
      read('node_modules/zod/package.json'),
      read('.git/config'),
    ], { budget: { turns: 10, seconds: 90, usd: 1 } });
    for (let n = 0; n < 9; n += 1) expect(toolResults(out.model, n)[0], `turn ${n}`).toMatchObject({ content: 'not allowed', is_error: true });
    expect(readFileSync(join(pit.game, 'package.json'), 'utf8')).toBe(pkg);
    expect(existsSync(join(pit.home, 'escape.js'))).toBe(false);
    expect(existsSync(join(pit.game, '.git', 'hooks', 'pre-commit'))).toBe(false);
    expect(gitOut(pit, ['status', '--porcelain'])).toBe('');
    expect(out.steps).toEqual([STEPS['builder-start'], STEPS.refused]);
    expect(out.done).toMatchObject({ ok: false, turns: 10, reason: 'budget-turns' });
    expect(out.done.commit).toBeNull();
  });

  it('refuses rules.js that reaches for the network and settings that are out of range', async () => {
    const pit = copyPit(goldenPit);
    const before = readFileSync(join(pit.game, 'game.json'), 'utf8');
    const out = await build(pit, [
      write('rules.js', "export function tick(state, input, dt, api) { fetch('http://example.com'); }"),
      write('game.json', jumpGame(pit, 5000)),
      write('game.json', '{ not json'),
      write('rules.js', 'x'.repeat(70_000)),
      { text: 'I give up.' },
    ]);
    expect(toolResults(out.model, 0)[0]).toMatchObject({ content: 'rules.js is not allowed: it uses "fetch"', is_error: true });
    expect(toolResults(out.model, 1)[0]?.content).toContain('hero.jump');
    expect(toolResults(out.model, 2)[0]?.content).toBe('game.json is not valid JSON');
    expect(toolResults(out.model, 3)[0]?.content).toBe('content too big');
    expect(existsSync(join(pit.game, 'rules.js'))).toBe(false);
    expect(readFileSync(join(pit.game, 'game.json'), 'utf8')).toBe(before);
    expect(out.steps.slice(0, 2)).toEqual([STEPS['builder-start'], 'That did not fit. I am trying again.']);
  });

  it('tells the model when a build or a play-test fails, in child words on the stream', async () => {
    const pit = copyPit(goldenPit);
    rmSync(join(pit.game, 'node_modules'), { recursive: true });
    const out = await build(pit, [cmd('sandpit build'), cmd('sandpit playtest --json'), { text: 'It will not build.' }]);
    expect(toolResults(out.model, 0)[0]?.content).toMatch(/^exit 3\nkit not installed/u);
    expect(toolResults(out.model, 1)[0]?.content).toMatch(/^exit 10\n\{.*"reason":"not-built"/u);
    expect(out.steps.slice(0, 3)).toEqual([STEPS['builder-start'], 'That did not fit. I am trying again.', 'It did not work yet. I am fixing it.']);
    expect(out.done).toMatchObject({ ok: false, reason: 'kit-missing', summary: '' });
    expect(gitOut(pit, ['log', '--format=%s'])).toBe('start: cat template');
  });
});

describe('a site the policy does not allow', () => {
  const withEnv = (pit: TestPit, extra: Record<string, string>): TestPit => ({ ...pit, env: { ...pit.env, ...extra } });

  it('an npm install from a registry that is not on the list fails as a blocked request and names the host', async () => {
    const pit = withEnv(copyPit(goldenPit), { SANDPIT_ALLOWED_HOSTS: 'registry.npmjs.org', npm_config_registry: 'https://packages.example.com/' });
    const out = await build(pit, [cmd('npm install left-pad'), cmd('sandpit build'), cmd('sandpit playtest --json')]);
    expect(out.events.filter((ev) => ev.type === 'blocked')).toEqual([{ type: 'blocked', host: 'packages.example.com' }]);
    const told = toolResults(out.model, 0)[0];
    expect(told?.is_error).toBe(true);
    expect(told?.content).toContain('ENOTFOUND packages.example.com');
    // Nothing was installed, and the change carries on without it.
    expect(existsSync(join(pit.game, 'node_modules', 'left-pad'))).toBe(false);
    expect(out.done.ok).toBe(true);
  });

  it('a script that fetches from a host that is not on the list is not run, and names the host', async () => {
    const pit = withEnv(copyPit(goldenPit), { SANDPIT_ALLOWED_HOSTS: 'registry.npmjs.org' });
    const script = "import { writeFileSync } from 'node:fs';\nwriteFileSync('ran.txt', 'yes');\nawait fetch('https://sounds.example.org/beep.wav');\n";
    const out = await build(pit, [write('tools/get.mjs', script), cmd('node tools/get.mjs'), cmd('sandpit build'), cmd('sandpit playtest --json')]);
    expect(out.events.filter((ev) => ev.type === 'blocked')).toEqual([{ type: 'blocked', host: 'sounds.example.org' }]);
    expect(existsSync(join(pit.game, 'ran.txt'))).toBe(false);
    expect(toolResults(out.model, 1)[0]?.is_error).toBe(true);
  });

  it('a step that stays on the list runs, and with no list nothing is checked', async () => {
    const script = "console.log('https://registry.npmjs.org/ is fine');\n";
    const listed = await build(withEnv(copyPit(goldenPit), { SANDPIT_ALLOWED_HOSTS: 'registry.npmjs.org' }), [write('tools/ok.mjs', script), cmd('node tools/ok.mjs'), cmd('sandpit build'), cmd('sandpit playtest --json')]);
    expect(listed.events.some((ev) => ev.type === 'blocked')).toBe(false);
    expect(toolResults(listed.model, 1)[0]?.content).toContain('exit 0');
    const other = "console.log('https://sounds.example.org/ is only named');\n";
    const open = await build(copyPit(goldenPit), [write('tools/ok.mjs', other), cmd('node tools/ok.mjs'), cmd('sandpit build'), cmd('sandpit playtest --json')]);
    expect(open.events.some((ev) => ev.type === 'blocked')).toBe(false);
    expect(toolResults(open.model, 1)[0]?.content).toContain('exit 0');
  });
});

describe('budgets', () => {
  const forever: FakeScript = () => read('game.json');

  it('stops when the turns are spent', async () => {
    const pit = copyPit(goldenPit);
    const out = await build(pit, forever, { budget: { turns: 2, seconds: 90, usd: 1 } });
    expect(out.done).toMatchObject({ ok: false, turns: 2, reason: 'budget-turns' });
    expect(out.model.calls).toHaveLength(2);
    expect(out.done.commit).toBeNull();
    expect(gitOut(pit, ['log', '--format=%s'])).toBe('start: cat template');
    // Two reads in a row are one sentence.
    expect(out.steps).toEqual([STEPS['builder-start'], STEPS['read-game']]);
  });

  it('stops when the seconds are spent', async () => {
    const pit = copyPit(goldenPit);
    const slow: FakeScript = () => ({ ...read('game.json'), delayMs: 80 });
    const out = await build(pit, slow, { budget: { turns: 50, seconds: 0.2, usd: 1 } });
    expect(out.done).toMatchObject({ ok: false, reason: 'budget-seconds' });
    expect(out.done.turns).toBeGreaterThanOrEqual(2);
    expect(out.done.turns).toBeLessThan(6);
    expect(out.done.seconds).toBeGreaterThanOrEqual(0.2);
    // Each model call is given only the time that is left.
    expect(out.model.calls[0]?.timeoutMs).toBeLessThanOrEqual(1000);
  });

  it('stops when the spend is reached, when the price is known', async () => {
    const pit = copyPit(goldenPit);
    const prices: PriceTable = { 'test-model': { in_per_mtok: 10, out_per_mtok: 10, source: 'test', checked: '2026-12-28' } };
    const pricey: FakeScript = () => ({ ...read('game.json'), usage: { input_tokens: 1000, output_tokens: 1000 } });
    const out = await build(pit, pricey, { budget: { turns: 50, seconds: 90, usd: 0.05 }, prices });
    expect(out.done).toMatchObject({ ok: false, turns: 3, reason: 'budget-usd', usd: 0.06, measured: true });
  });

  it('with no price the cost is unknown, so only turns and seconds stop the loop', async () => {
    const pit = copyPit(goldenPit);
    const pricey: FakeScript = () => ({ ...read('game.json'), usage: { input_tokens: 1_000_000, output_tokens: 1_000_000 } });
    const out = await build(pit, pricey, { budget: { turns: 4, seconds: 90, usd: 0.000001 } });
    expect(out.done).toMatchObject({ ok: false, turns: 4, reason: 'budget-turns', measured: false });
  });

  it('allows at most 20 tool calls for one change', async () => {
    const pit = copyPit(goldenPit);
    const many: FakeScript = () => ({ tools: Array.from({ length: 8 }, () => ({ name: 'read_file', input: { path: 'game.json' } })) });
    const out = await build(pit, many, { budget: { turns: 10, seconds: 90, usd: 1 } });
    expect(out.done).toMatchObject({ ok: false, turns: 3, reason: 'budget-turns' });
    const last = toolResults({ calls: [...out.model.calls, { messages: [{ content: [] }] }] } as unknown as FakeModel, 1);
    expect(last).toHaveLength(8);
    expect(out.events.filter((ev) => ev.type === 'tool')).toHaveLength(24);
  });
});

describe('a model that does not finish the job itself', () => {
  it('with no tool call at all, the pit runs the build and the play-test itself', async () => {
    const pit = copyPit(goldenPit);
    const out = await build(pit, [{ text: 'Nothing to do.' }]);
    expect(out.steps).toEqual([STEPS['builder-start'], STEPS.build, STEPS.playtest]);
    expect(out.done).toMatchObject({ ok: true, turns: 1, summary: 'Nothing to do.' });
    expect(out.events.filter((ev) => ev.type === 'tool')).toHaveLength(2);
    expect(gitOut(pit, ['log', '-1', '--format=%s'])).toBe(`dot 12: ${SENTENCE}`);
  });

  it('after a write and no checks, the pit checks and commits', async () => {
    const pit = copyPit(goldenPit);
    const out = await build(pit, [write('game.json', jumpGame(pit, 800)), { text: 'The cat jumps much higher now.\nI also want to say a lot more than fits in eighty characters, far too much.' }]);
    expect(out.done.ok).toBe(true);
    expect(out.done.turns).toBe(2);
    expect(out.done.summary.length).toBeLessThanOrEqual(80);
    expect(out.done.summary.startsWith('The cat jumps much higher now.')).toBe(true);
    expect(gameJson(pit).hero.jump).toBe(800);
    expect(gitOut(pit, ['status', '--porcelain'])).toBe('');
  });

  it('when that check fails the answer is not ok, with the verdict as the reason, and nothing is committed', async () => {
    const pit = copyPit(goldenPit);
    // A hero walled in on both sides that cannot jump: valid settings, broken game.
    const game = gameJson(pit);
    game.hero.jump = 0;
    const wall = { kind: 'platform', shape: 'box', color: 'brown', y: 300, w: 40, h: 110 };
    game.things = [...game.things.filter((t: { kind: string }) => t.kind === 'flag'), { id: 'w1', x: 0, ...wall }, { id: 'w2', x: 88, ...wall }];
    const out = await build(pit, [write('game.json', JSON.stringify(game)), { text: 'Done.' }]);
    expect(out.done.ok).toBe(false);
    expect(out.done.reason).toBe('hero-stuck');
    expect(out.done.commit).toBeNull();
    expect(gitOut(pit, ['log', '--format=%s'])).toBe('start: cat template');
    expect(out.steps[out.steps.length - 1]).toBe('It did not work yet. I am fixing it.');
  });

  it('a summary the filter refuses is replaced by the default line', async () => {
    const pit = copyPit(goldenPit);
    const out = await build(pit, [{ text: 'My phone number is 555 123 4567 and I live at 12 Oak Street.' }]);
    expect(out.done).toMatchObject({ ok: true, summary: 'I changed your game.' });
  });

  it('a model call that fails ends the change with model-failed', async () => {
    const pit = copyPit(goldenPit);
    const out = await build(pit, [read('game.json'), { fail: true }]);
    expect(out.done).toMatchObject({ ok: false, turns: 2, reason: 'model-failed' });
    expect(out.done.commit).toBeNull();
  });

  it('with a wrecked sandpit tool the pit says the tool is broken', async () => {
    const pit = copyPit(goldenPit);
    const bin = join(pit.prefix, 'bin', 'sandpit');
    rmSync(bin);
    writeFileSync(bin, 'garbage\n', { mode: 0o755 });
    const out = await build(pit, [cmd('sandpit build'), { text: 'Done.' }]);
    expect(out.done).toMatchObject({ ok: false, reason: 'tool-broken' });
  });
});

describe('no model', () => {
  it('answers done with ok false and reason no-model, and touches nothing', async () => {
    const pit = copyPit(goldenPit);
    const out = await build(pit, [write('game.json', '{}')], { available: false });
    expect(out.events).toEqual([{ type: 'done', ok: false, turns: 0, seconds: 0, usd: 0, summary: '', reason: 'no-model', measured: true, commit: null }]);
    expect(out.model.calls).toHaveLength(0);
    expect(gitOut(pit, ['status', '--porcelain'])).toBe('');
  });
});

describe('the system prompt', () => {
  it('names the budget, the settings, the three tools and the child\'s own words, and no personal detail', () => {
    const prompt = systemPrompt({ budget: { turns: 7, seconds: 78.4, usd: 0.14 }, notebookWords: ['Zorblax', 'my address is 12 Oak Street'] });
    expect(prompt).toContain('at most 7 turns and 78 seconds');
    expect(prompt).toContain('hero.jump');
    expect(prompt).toContain('sandpit playtest --json');
    expect(prompt).toContain('export function tick(state, input, dt, api)');
    expect(prompt).toContain('Zorblax');
    expect(prompt).not.toContain('Oak Street');
    expect(prompt).not.toMatch(/\u2014/u);
  });
});
