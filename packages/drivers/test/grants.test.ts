// The grants driver against a fake `sprite-env` and a fake pit service. Nothing here touches a real Sprite.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OpsLimiter } from '@sandpit/core';
import {
  COMMANDS, COMMAND_NAMES, DestroyRefusedError, ExecUnsupportedError, GrantsError,
  buildArgv, createGrantsDriver, looksNotFound, parseCheckpointId, parseCheckpointList, parseSpriteInfo, parseSpriteNames, unverifiedCommands,
} from '../src/index.js';
import type { CommandSet, GrantsDriver, RunResult } from '../src/index.js';

const ok = (stdout = ''): RunResult => ({ code: 0, stdout, stderr: '' });
const no = (stderr = 'unknown command', code = 2): RunResult => ({ code, stdout: '', stderr });

interface Fake {
  driver: GrantsDriver;
  /** Every command line that was run, words joined by a space. */
  ran: string[];
  /** Every pit call, as "METHOD url". */
  fetched: string[];
  bodies: unknown[];
  limited: string[];
  dataDir: string;
  /** What a subcommand answers, by its third word (`restore`, `fork`), or by `self:<word>` for `sprite-env checkpoints <word>`. */
  answers: Map<string, RunResult | (() => RunResult)>;
  /** What the pit answers, by path. A missing path means the pit is down. */
  pit: Map<string, { status: number; json: unknown }>;
}

let dataDir: string;
beforeEach(async () => { dataDir = await mkdtemp(join(tmpdir(), 'sandpit-grants-')); });
afterEach(async () => { await rm(dataDir, { recursive: true, force: true }); });

function make(commands?: CommandSet): Fake {
  const ran: string[] = [];
  const fetched: string[] = [];
  const bodies: unknown[] = [];
  const limited: string[] = [];
  const answers: Fake['answers'] = new Map();
  const pit: Fake['pit'] = new Map();
  const limiter = { run: async (kind: string, work: () => Promise<unknown>) => { limited.push(kind); return work(); } } as unknown as OpsLimiter;
  const driver = createGrantsDriver({
    limiter, dataDir, startWaitMs: 0, ...(commands ? { commands } : {}),
    run: async (argv) => {
      ran.push(argv.join(' '));
      const key = argv[1] === 'sprite' ? (argv[2] ?? '') : `self:${argv[2] ?? ''}`;
      const answer = answers.get(key) ?? no();
      return typeof answer === 'function' ? answer() : answer;
    },
    fetch: async (url, init) => {
      fetched.push(`${init.method ?? 'GET'} ${url}`);
      if (typeof init.body === 'string') bodies.push(JSON.parse(init.body));
      const answer = pit.get(new URL(url).pathname);
      if (!answer) throw new Error('connection refused');
      return new Response(JSON.stringify(answer.json), { status: answer.status });
    },
  });
  return { driver, ran, fetched, bodies, limited, dataDir, answers, pit };
}

describe('the command forms', () => {
  it('holds every form in the data file, none marked verified, each with a note', () => {
    expect(Object.keys(COMMANDS).sort()).toEqual([...COMMAND_NAMES].sort());
    for (const name of COMMAND_NAMES) {
      expect(COMMANDS[name].verified, name).toBe(false);
      expect(COMMANDS[name].note.length, name).toBeGreaterThan(20);
      expect(COMMANDS[name].argv[0], name).toBe('sprite-env');
    }
    expect(unverifiedCommands()).toEqual([...COMMAND_NAMES]);
    expect(COMMAND_NAMES.filter((n) => COMMANDS[n].source === 'reported')).toEqual(['restore', 'destroy', 'selfCheckpoint']);
  });

  it('builds every command line from the data', () => {
    const vars = { name: 'guest-1', checkpoint: 'ready', newName: 'guest-git', id: 'd7' };
    expect(Object.fromEntries(COMMAND_NAMES.map((n) => [n, buildArgv(n, vars).join(' ')]))).toEqual({
      help: 'sprite-env sprite --help',
      restore: 'sprite-env sprite restore guest-1 ready',
      destroy: 'sprite-env sprite destroy guest-1',
      fork: 'sprite-env sprite fork guest-1 ready guest-git',
      checkpoint: 'sprite-env sprite checkpoint guest-1 d7',
      start: 'sprite-env sprite start guest-1',
      stop: 'sprite-env sprite stop guest-1',
      listCheckpoints: 'sprite-env sprite checkpoints guest-1',
      deleteCheckpoint: 'sprite-env sprite delete-checkpoint guest-1 d7',
      get: 'sprite-env sprite get guest-1',
      list: 'sprite-env sprite list',
      selfCheckpoint: 'sprite-env checkpoints create --id d7',
      selfListCheckpoints: 'sprite-env checkpoints list',
    });
  });

  it('adds an optional part only when its value is given, as one word that is never a flag', () => {
    expect(buildArgv('checkpoint', { name: 'p', id: 'd1', comment: 'make the sky pink' })).toEqual(['sprite-env', 'sprite', 'checkpoint', 'p', 'd1', '--comment', 'make the sky pink']);
    expect(buildArgv('selfCheckpoint', { id: 'd1', comment: '--force; rm -rf /' }).at(-1)).toBe('force; rm -rf /');
    expect(buildArgv('checkpoint', { name: 'p', id: 'd1', comment: '' })).toHaveLength(5);
    expect(() => buildArgv('restore', { name: 'p' })).toThrow(/\{checkpoint\}/u);
  });

  it('follows a corrected data file and nothing else', () => {
    const fixed: CommandSet = { ...COMMANDS, restore: { ...COMMANDS.restore, argv: ['sprite-env', 'sprite', 'checkpoint', 'restore', '--sprite', '{name}', '{checkpoint}'] } };
    expect(buildArgv('restore', { name: 'p', checkpoint: 'c' }, fixed).join(' ')).toBe('sprite-env sprite checkpoint restore --sprite p c');
  });
});

describe('the readers: JSON when it parses, else text', () => {
  it('reads a checkpoint list', () => {
    expect(parseCheckpointList('[{"id":"golden","comment":"the golden pit","create_time":"t1"},{"id":"d2"}]')).toEqual([{ id: 'golden', comment: 'the golden pit', createdAt: 't1' }, { id: 'd2', createdAt: '' }]);
    expect(parseCheckpointList('{"checkpoints":[{"id":"d3","created_at":"t3"}]}')).toEqual([{ id: 'd3', createdAt: 't3' }]);
    expect(parseCheckpointList('ID      CREATED\n------\ngolden  2026-12-29\nd2      2026-12-29\n').map((c) => c.id)).toEqual(['golden', 'd2']);
    expect(parseCheckpointList('')).toEqual([]);
  });

  it('reads a Sprite, a list of names and a saved id', () => {
    expect(parseSpriteInfo('{"name":"guest-1","labels":["guest"],"status":"warm"}', 'guest-1')).toEqual({ name: 'guest-1', labels: ['guest'], status: 'stopped', createdAt: '' });
    expect(parseSpriteInfo('guest-1 is running', 'guest-1')).toEqual({ name: 'guest-1', labels: [], status: 'running', createdAt: '' });
    expect(parseSpriteInfo('ok', 'guest-1').status).toBe('unknown');
    expect(parseSpriteNames('{"sprites":[{"name":"line"},{"name":"pit-sample"}]}')).toEqual(['line', 'pit-sample']);
    expect(parseSpriteNames('NAME STATUS\nline running\npit-sample cold\n')).toEqual(['line', 'pit-sample']);
    expect(parseCheckpointId('{"type":"info"}\n{"id":"d9"}')).toBe('d9');
    expect(parseCheckpointId('saved')).toBeNull();
    expect(looksNotFound('Error: sprite not found')).toBe(true);
    expect(looksNotFound('permission denied')).toBe(false);
  });
});

describe('the grants driver', () => {
  it('is a sprites driver that cannot exec or touch files, and says so', async () => {
    const f = make();
    expect(f.driver).toMatchObject({ kind: 'sprites', where: 'sprites', supportsExec: false, control: 'grants' });
    await expect(f.driver.exec('guest-1', 'ls')).rejects.toBeInstanceOf(ExecUnsupportedError);
    await expect(f.driver.writeFile('guest-1', 'x', new Uint8Array())).rejects.toBeInstanceOf(ExecUnsupportedError);
    await expect(f.driver.readFile('guest-1', 'x')).rejects.toBeInstanceOf(ExecUnsupportedError);
    await expect(f.driver.create('pit-new', { labels: [] })).rejects.toThrow(/setup:sprites/u);
    expect(f.ran).toEqual([]);
    expect(f.driver.serviceUrl('guest-1', 'pit')).toBe('http://pit--guest-1.sprite.internal');
  });

  it('restores through the grant and the limiter, with the pit service down', async () => {
    const f = make();
    f.answers.set('restore', ok());
    const receipt = await f.driver.restore('guest-1', 'ready');
    expect(receipt.where).toBe('sprites');
    expect(f.ran).toEqual(['sprite-env sprite restore guest-1 ready']);
    expect(f.limited).toEqual(['restore']);
    expect(f.fetched).toEqual([]);
  });

  it('says why a restore failed, in words the Line can read for a missing checkpoint', async () => {
    const f = make();
    f.answers.set('restore', no('Error: checkpoint not found', 1));
    const err = await f.driver.restore('guest-1', 'gone').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GrantsError);
    expect((err as GrantsError).message).toMatch(/not found/u);
    expect((err as GrantsError).exit).toBe(1);
  });

  it('destroys throwaway Sprites and refuses the child\'s before any command is built', async () => {
    const f = make();
    f.answers.set('destroy', ok());
    await f.driver.destroy('guest-1');
    await f.driver.destroy('pit-sample-b');
    await expect(f.driver.destroy('pit-sample')).rejects.toBeInstanceOf(DestroyRefusedError);
    await expect(f.driver.destroy('line')).rejects.toBeInstanceOf(DestroyRefusedError);
    expect(f.ran).toEqual(['sprite-env sprite destroy guest-1', 'sprite-env sprite destroy pit-sample-b']);
  });

  it('forks through the grant and the limiter, and names the new Sprite', async () => {
    const f = make();
    f.answers.set('fork', ok());
    const made = await f.driver.fork('guest-1', 'ready', 'guest-git');
    expect(f.ran).toEqual(['sprite-env sprite fork guest-1 ready guest-git']);
    expect(f.limited).toEqual(['fork']);
    expect(made.sprite).toEqual({ name: 'guest-git', labels: [], status: 'stopped', createdAt: '', forkOf: { sprite: 'guest-1', checkpoint: 'ready' } });
    f.answers.set('fork', no('forbidden', 1));
    await expect(f.driver.fork('pit-sample', 'golden', 'guest-1')).rejects.toThrow(/forbidden/u);
  });

  it('checkpoints with the grant form when it works', async () => {
    const f = make();
    f.answers.set('checkpoint', ok('{"id":"d4"}'));
    expect(await f.driver.checkpoint('pit-sample', 'd4', 'make the sky pink')).toMatchObject({ id: 'd4', where: 'sprites' });
    expect(f.ran).toEqual(['sprite-env sprite checkpoint pit-sample d4 --comment make the sky pink']);
    expect(f.fetched).toEqual([]);
    expect(f.limited).toEqual(['checkpoint']);
    expect(f.driver.controlReport()).toBeNull();
  });

  it('falls back to the pit checkpointing itself, records which way worked, and goes that way first next time', async () => {
    const f = make();
    f.pit.set('/checkpoint', { status: 200, json: { ok: true, id: 'd4' } });
    await f.driver.checkpoint('pit-sample', 'd4', 'make the sky pink');
    expect(f.ran).toEqual(['sprite-env sprite checkpoint pit-sample d4 --comment make the sky pink']);
    expect(f.fetched).toEqual(['POST http://pit--pit-sample.sprite.internal/checkpoint']);
    expect(f.bodies).toEqual([{ id: 'd4', comment: 'make the sky pink' }]);
    f.pit.set('/checkpoint', { status: 200, json: { ok: true } });
    await f.driver.checkpoint('pit-sample', 'd5');
    expect(f.ran).toHaveLength(1);
    expect(f.fetched).toHaveLength(2);
    const report = await f.driver.probeControl('pit-sample');
    expect(report.ways.checkpoint).toBe('pit');
    expect(report.forms.find((x) => x.name === 'checkpoint')).toMatchObject({ probed: false, ok: false, detail: 'unknown command' });
    // One line a command in the log, and never the comment (it is a child's sentence).
    const log = await readFile(join(f.dataDir, 'ops.jsonl'), 'utf8');
    expect(log).toContain('"op":"checkpoint","way":"grant","sprite":"pit-sample","code":2');
    expect(log).toContain('"op":"checkpoint","way":"pit","sprite":"pit-sample","code":200');
    expect(log).not.toContain('sky');
  });

  it('fails a checkpoint when neither way works, or when it was saved under another id', async () => {
    const f = make();
    await expect(f.driver.checkpoint('pit-sample', 'd4')).rejects.toThrow(/unknown command; the pit service did not answer/u);
    f.pit.set('/checkpoint', { status: 200, json: { ok: true, id: 'v7' } });
    await expect(f.driver.checkpoint('pit-sample', 'd4')).rejects.toThrow(/saved the checkpoint as v7, not as d4/u);
    f.pit.set('/checkpoint', { status: 409, json: { ok: false, error: 'checkpoint-failed' } });
    await expect(f.driver.checkpoint('pit-sample', 'd4')).rejects.toThrow(/409 checkpoint-failed/u);
  });

  it('lists checkpoints by the grant form, else from the pit itself', async () => {
    const f = make();
    f.answers.set('checkpoints', ok('[{"id":"golden"},{"id":"d2"}]'));
    expect((await f.driver.listCheckpoints('pit-sample')).map((c) => c.id)).toEqual(['golden', 'd2']);
    f.answers.delete('checkpoints');
    f.pit.set('/checkpoints', { status: 200, json: { ok: true, checkpoints: [{ id: 'golden', createdAt: 't' }] } });
    expect(await f.driver.listCheckpoints('pit-sample')).toEqual([{ id: 'golden', createdAt: 't' }]);
    f.pit.delete('/checkpoints');
    await expect(f.driver.listCheckpoints('pit-sample')).rejects.toBeInstanceOf(GrantsError);
  });

  it('starts by the grant form, else by waking the pit service', async () => {
    const f = make();
    f.answers.set('start', ok());
    await f.driver.start('guest-1');
    expect(f.fetched).toEqual([]);
    f.answers.delete('start');
    f.pit.set('/health', { status: 200, json: { ok: true, bootId: 'boot-a' } });
    await f.driver.start('guest-1');
    expect(f.fetched).toEqual(['GET http://pit--guest-1.sprite.internal/health']);
    f.pit.delete('/health');
    await expect(f.driver.start('guest-1')).rejects.toThrow(/did not answer/u);
  });

  it('leaves a Sprite to sleep by itself when the stop form fails, and records that', async () => {
    const f = make();
    await f.driver.stop('guest-1');
    expect(f.ran).toEqual(['sprite-env sprite stop guest-1']);
    expect((await f.driver.probeControl('guest-1')).ways.stop).toBe('idle');
    f.answers.set('stop', ok());
    await f.driver.stop('guest-1');
    expect(f.driver.controlReport()?.ways.stop).toBe('grant');
  });

  it('gets a Sprite by the grant form, else takes an answering pit as running, and guesses nothing', async () => {
    const f = make();
    f.answers.set('get', ok('{"name":"guest-1","status":"cold","labels":["guest","model"]}'));
    expect(await f.driver.get('guest-1')).toEqual({ name: 'guest-1', labels: ['guest', 'model'], status: 'stopped', createdAt: '' });
    f.answers.set('get', no('unknown command'));
    f.pit.set('/health', { status: 200, json: { ok: true, bootId: 'boot-a' } });
    expect(await f.driver.get('guest-1')).toMatchObject({ name: 'guest-1', status: 'running' });
    f.pit.delete('/health');
    await expect(f.driver.get('guest-1')).rejects.toBeInstanceOf(GrantsError);
    f.answers.set('get', no('Error: sprite not found', 1));
    expect(await f.driver.get('guest-9')).toBeNull();
  });

  it('lists names by the grant form and fails loudly when it cannot', async () => {
    const f = make();
    f.answers.set('list', ok('line\npit-sample\nguest-1\n'));
    expect((await f.driver.list('guest-')).map((s) => s.name)).toEqual(['guest-1']);
    f.answers.delete('list');
    await expect(f.driver.list()).rejects.toBeInstanceOf(GrantsError);
  });

  it('checks the names it was told of, one at a time, when the list form fails, and keeps one it cannot check', async () => {
    const limiter = { run: async (_k: string, work: () => Promise<unknown>) => work() } as unknown as OpsLimiter;
    const answers: Record<string, RunResult> = { 'pit-sample': ok('{"name":"pit-sample","status":"running"}'), 'guest-1': no('Error: sprite not found', 1), 'guest-2': no('permission denied', 1) };
    const driver = createGrantsDriver({
      limiter, known: () => ['pit-sample', 'guest-1', 'guest-2', 'pit-sample', 'Not A Name'],
      run: async (argv) => (argv[2] === 'get' ? answers[argv[3] ?? ''] ?? no() : no()),
      fetch: async () => { throw new Error('down'); },
    });
    expect((await driver.list()).map((s) => s.name)).toEqual(['pit-sample', 'guest-2']);
    expect((await driver.list('guest-')).map((s) => s.name)).toEqual(['guest-2']);
  });

  it('reads the boot id from the pit\'s /health, and gives a fixed word when the pit is down', async () => {
    const f = make();
    f.pit.set('/health', { status: 200, json: { ok: true, bootId: 'boot-a' } });
    expect(await f.driver.bootId('guest-1')).toBe('boot-a');
    f.pit.delete('/health');
    expect(await f.driver.bootId('guest-1')).toBe('pit-not-answering');
    expect(f.ran).toEqual([]);
  });

  it('survives a tool that is not installed', async () => {
    const limiter = { run: async (_k: string, work: () => Promise<unknown>) => work() } as unknown as OpsLimiter;
    const driver = createGrantsDriver({ limiter, run: async () => { throw new Error('spawn sprite-env ENOENT'); }, fetch: async () => { throw new Error('down'); } });
    await expect(driver.restore('guest-1', 'ready')).rejects.toThrow(/ENOENT/u);
    const report = await driver.probeControl('pit-sample');
    expect(report.toolFound).toBe(false);
    expect(report.forms.filter((x) => x.probed).map((x) => x.name)).toEqual(['help']);
  });
});

describe('probeControl', () => {
  it('runs each read-only form once, changes nothing, and reports which work', async () => {
    const f = make();
    f.answers.set('--help', ok('Usage: sprite-env sprite <restore|destroy|fork>'));
    f.answers.set('get', ok('{"name":"pit-sample","status":"running"}'));
    f.answers.set('list', no('unknown command "list"'));
    f.pit.set('/health', { status: 200, json: { ok: true, bootId: 'boot-a' } });
    f.pit.set('/checkpoints', { status: 200, json: { ok: true, checkpoints: [] } });
    const report = await f.driver.probeControl('pit-sample');
    expect(f.ran).toEqual(['sprite-env sprite --help', 'sprite-env sprite checkpoints pit-sample', 'sprite-env sprite get pit-sample', 'sprite-env sprite list']);
    expect(f.fetched.every((line) => line.startsWith('GET '))).toBe(true);
    expect(f.limited).toEqual([]);
    expect(report).toMatchObject({ control: 'grants', sprite: 'pit-sample', toolFound: true, pit: { health: true, checkpoints: true } });
    expect(report.help).toContain('Usage: sprite-env');
    const by = Object.fromEntries(report.forms.map((x) => [x.name, x]));
    expect(by.get).toMatchObject({ probed: true, ok: true, verified: false, readOnly: true, form: 'sprite-env sprite get {name}' });
    expect(by.list).toMatchObject({ probed: true, ok: false, detail: 'unknown command "list"' });
    expect(by.listCheckpoints).toMatchObject({ probed: true, ok: false });
    // Forms that change something are listed and never run by a probe.
    for (const name of ['restore', 'destroy', 'fork', 'checkpoint', 'start', 'stop', 'deleteCheckpoint', 'selfCheckpoint'] as const) expect(by[name]).toMatchObject({ probed: false, ok: null });
    expect(by.checkpoint?.form).toBe('sprite-env sprite checkpoint {name} {id} [--comment {comment}]');
    expect(f.driver.controlReport()?.at).toBe(report.at);
    const log = (await readFile(join(f.dataDir, 'ops.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { op: string; forms?: unknown[] });
    expect(log.at(-1)).toMatchObject({ op: 'probe', sprite: 'pit-sample', toolFound: true });
    expect(log.at(-1)?.forms).toHaveLength(COMMAND_NAMES.length);
  });
});
