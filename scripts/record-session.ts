// `pnpm record`: records one guest session on the laptop stand-in and writes it as files a static host can serve.
// A Line is started under `.sandpit/record/` with the local driver, the local connectors and SANDPIT_RECORD=1.
// A fixed script then drives the guest page's public API: start a visit, three changes, "wreck everything",
// pull the line back, one go-back by memory, the family folder list. Nothing is spoken: the script types.
// Written: `site/replay/session.json` (what the Line recorded, with the game file of each step named) and
// one packed playable for each dot the visit stood on, `site/replay/dot-<seq>.html`, packed by the pit with the kit.
// The script waits a moment between steps so each one can be seen when the recording is played.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { prepareBuilds, prepareGuests, recorderOf, repoRoot, startLine } from '../apps/line/src/index.js';
import type { Replay, ReplayEvent } from '../apps/line/src/index.js';

/** The three changes of the script. Each is handled by the rule path and is not on the sample line. */
export const RECORD_SENTENCES: readonly string[] = ['make the sky orange', 'make the cat red', 'make the cat slower'];
export const RECORD_PHRASE = 'go back to when the cat was purple';
export const RECORD_WRECK = 'everything';
/** Saves, restores and forks of the minute's window left free before the visit starts. The visit needs fewer. */
const SAVES_FREE = 20;

/** The file as it is written: the Line's recording, each event that changes the game naming its packed file. */
export interface Session extends Replay { events: (ReplayEvent & { playable?: string | null })[] }
export interface RecordResult { ok: boolean; failures: string[]; outDir: string; session: Session; files: string[]; /** The visit's id. It is in no file; a test looks for it. */ visitorId: string }

interface Dot { id: number; seq: number; sentence: string; isCurrent: boolean; works: boolean }
interface Line { dots: Dot[]; current: number | null; fallen?: boolean }

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Adds `playable` to the events that change which game is on the machine. `null` means the game is broken there. */
export function withPlayables(replay: Replay, packed: ReadonlySet<number>): Session {
  const seqOf = new Map<number, number>();
  let startSeq: number | null = null;
  const name = (dotId: unknown): string | undefined => {
    const seq = typeof dotId === 'number' ? seqOf.get(dotId) : undefined;
    return seq !== undefined && packed.has(seq) ? `dot-${seq}.html` : undefined;
  };
  const events = replay.events.map((e) => ({ ...e })) as Session['events'];
  for (const e of events) {
    const line = e.line as Line | undefined;
    if (line && Array.isArray(line.dots)) {
      for (const d of line.dots) seqOf.set(d.id, d.seq);
      if (startSeq === null) {
        // The game the visit starts on is shown from the first reading of the line.
        const here = line.dots.find((d) => d.isCurrent);
        startSeq = here?.seq ?? -1;
        if (here && packed.has(here.seq)) e.playable = `dot-${here.seq}.html`;
      }
    }
    const ev = e.event as { type?: string; dot?: { id: number; seq: number }; move?: { toDot?: number } } | undefined;
    if (e.kind === 'say' && ev?.type === 'dot' && ev.dot) {
      seqOf.set(ev.dot.id, ev.dot.seq);
      const file = name(ev.dot.id);
      if (file) e.playable = file;
    } else if (e.kind === 'say' && ev?.type === 'moved') {
      const file = name(ev.move?.toDot);
      if (file) e.playable = file;
    } else if (e.kind === 'move') {
      const file = name((e.receipt as { toDot?: number } | undefined)?.toDot);
      if (file) e.playable = file;
    } else if (e.kind === 'wreck') {
      const works = (e.verdict as { mine?: { works?: boolean } } | undefined)?.mine?.works;
      if (works === false) e.playable = null;
    }
  }
  return { ...replay, events };
}

/** Runs the scripted visit and writes the files. The data lives in `<dataRoot>/record` and is made new on every run. */
export async function runRecord(options: { dataRoot?: string; outDir?: string; pauseMs?: number; print?: (line: string) => void } = {}): Promise<RecordResult> {
  const print = options.print ?? ((text: string) => { process.stdout.write(`${text}\n`); });
  const repoDir = repoRoot();
  const dataDir = join(resolve(options.dataRoot ?? join(repoDir, '.sandpit')), 'record');
  const outDir = resolve(options.outDir ?? join(repoDir, 'site', 'replay'));
  const pause = options.pauseMs ?? 2000;
  rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
  prepareBuilds(repoDir, dataDir, () => {});

  const failures: string[] = [];
  const expect = (ok: boolean, what: string): void => { if (!ok) { failures.push(what); print(`FAILED: ${what}`); } };
  const line = await startLine({ SANDPIT_DRIVER: 'local', SANDPIT_CONNECTORS: 'local', SANDPIT_DATA: dataDir, SANDPIT_ALIAS: 'sample', SANDPIT_RECORD: '1', SANDPIT_PORT: '0' }, { port: 0 });
  const { world } = line;
  const playables = new Map<number, Uint8Array>();
  let visitorId = '';
  try {
    // The guest machines are made before the visit. Making them uses most of a minute's saves, so the script
    // waits until the limiter has room again: a save in the visit then starts at once, as it does for a visitor who finds a machine ready.
    print('making the guest machines');
    await prepareGuests(world);
    await world.limiter.room(SAVES_FREE);
    const started = (await (await fetch(`${line.url}/api/try/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json()) as { visitorId?: string; fork?: string };
    visitorId = started.visitorId ?? '';
    const fork = started.fork ?? '';
    if (visitorId === '' || fork === '') throw new Error('the visit did not get a machine');
    print(`a visit started on ${fork} (${world.where})`);
    const cookie = `sandpit_visitor=${visitorId}`;
    const scope = encodeURIComponent(visitorId);
    const get = async <T>(path: string): Promise<T> => (await (await fetch(`${line.url}${path}`, { headers: { cookie } })).json()) as T;
    const post = async <T>(path: string, body: Record<string, unknown>): Promise<{ status: number; body: T }> => {
      const res = await fetch(`${line.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as T };
    };
    const say = async (text: string): Promise<({ type: string } & Record<string, unknown>)[]> => {
      const res = await fetch(`${line.url}/api/say`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ scope: visitorId, text }) });
      return (await res.text()).split('\n\n').map((p) => p.trim()).filter((p) => p.startsWith('data: ')).map((p) => JSON.parse(p.slice(6)) as { type: string });
    };
    const readLine = (fresh = false): Promise<Line> => get<Line>(`/api/line?scope=${scope}${fresh ? '&fresh=1' : ''}`);
    /** Packs the game that is on the machine now, as the dot the line says it is at. */
    const pack = async (): Promise<Line> => {
      const view = await readLine();
      const here = view.dots.find((d) => d.isCurrent);
      if (here && !playables.has(here.seq)) {
        const bytes = await world.pit.pack(fork);
        expect(bytes !== null, `dot ${here.seq} could not be packed`);
        if (bytes) playables.set(here.seq, bytes);
      }
      return view;
    };

    await pack();
    await get(`/api/terminal?scope=${scope}`);
    await sleep(pause);

    for (const sentence of RECORD_SENTENCES) {
      const events = await say(sentence);
      const made = events.find((e) => e.type === 'dot') as { dot?: Dot & { path?: string } } | undefined;
      expect(made?.dot?.works === true, `"${sentence}" made no working dot`);
      expect(made?.dot?.path === 'rule', `"${sentence}" was not handled by the rule path`);
      await world.idle();
      await pack();
      print(`dot ${made?.dot?.seq ?? '?'} ${made?.dot?.works ? 'works' : 'broken'} "${sentence}"`);
      await sleep(pause);
    }

    const before = await readLine();
    const tip = before.dots.find((d) => d.isCurrent);
    const previous = tip ? before.dots.filter((d) => d.seq < tip.seq).pop() : undefined;

    const wrecked = await post<{ verdict?: { mine?: { works?: boolean; reason?: string } } }>('/api/wreck', { scope: visitorId, wreck: RECORD_WRECK });
    expect(wrecked.status === 200, `the wreck answered ${wrecked.status}`);
    expect(wrecked.body.verdict?.mine?.works === false, 'the wreck did not break the game');
    print(`wrecked: play-test says ${wrecked.body.verdict?.mine?.reason ?? 'nothing'}`);
    await readLine(true);
    await get(`/api/terminal?scope=${scope}`);
    await sleep(pause);

    if (previous) {
      const moved = await post<{ toDot?: number; verdict?: { works?: boolean } }>('/api/move', { scope: visitorId, toDot: previous.id, how: 'pull' });
      expect(moved.status === 200 && moved.body.verdict?.works === true, 'the game does not play after the pull back');
      print(`back to dot ${previous.seq}`);
      await pack();
      await get(`/api/terminal?scope=${scope}`);
    } else expect(false, 'there is no dot to pull back to');
    await sleep(pause);

    // The go-back by memory: the search is read as the Memory tab reads it, then the phrase is said.
    await get(`/api/memory?scope=${scope}&q=${encodeURIComponent(RECORD_PHRASE)}`);
    const went = await say(RECORD_PHRASE);
    let jumped = went.some((e) => e.type === 'moved');
    const review = went.find((e) => e.type === 'review') as { options?: { dotId?: number }[] } | undefined;
    if (!jumped && review?.options?.[0]?.dotId !== undefined) {
      const picked = await post('/api/move', { scope: visitorId, toDot: review.options[0].dotId, how: 'memory', phrase: RECORD_PHRASE });
      jumped = picked.status === 200;
    }
    expect(jumped, 'memory found nothing to go back to');
    await world.idle();
    const after = await pack();
    const purple = after.dots.find((d) => d.sentence === 'make the cat purple');
    expect(purple?.isCurrent === true, 'memory went to the wrong dot');
    print(`memory: at dot ${after.dots.find((d) => d.isCurrent)?.seq ?? '?'}`);
    await sleep(pause);

    await get(`/api/folder?scope=${scope}`);
    await sleep(pause);
    const ended = await post('/api/try/end', { visitorId });
    expect(ended.status === 200, `ending the visit answered ${ended.status}`);
    await recorderOf(world)?.flushed();
  } finally {
    await line.close();
  }

  const file = join(dataDir, 'replay.json');
  if (!existsSync(file)) throw new Error('the Line wrote no recording');
  const session = withPlayables(JSON.parse(readFileSync(file, 'utf8')) as Replay, new Set(playables.keys()));
  expect(session.where === 'laptop stand-in', `the recording says it ran on "${session.where}"`);
  expect(session.ended, 'the recording was not closed');
  const text = JSON.stringify(session);
  expect(!text.includes(visitorId) && !text.includes(repoDir), "the recording holds the visit's id or a path of this computer");

  const files: string[] = [];
  if (failures.length === 0) {
    mkdirSync(outDir, { recursive: true });
    for (const name of readdirSync(outDir)) if (name === 'session.json' || /^dot-\d+\.html$/u.test(name)) rmSync(join(outDir, name));
    writeFileSync(join(outDir, 'session.json'), `${text}\n`);
    files.push('session.json');
    for (const [seq, bytes] of [...playables].sort((a, b) => a[0] - b[0])) {
      writeFileSync(join(outDir, `dot-${seq}.html`), bytes);
      files.push(`dot-${seq}.html`);
    }
    print(`wrote ${files.length} files to ${outDir}: recorded ${session.recorded_at} on the ${session.where}`);
  } else print(`nothing was written: ${failures.length} failed`);
  return { ok: failures.length === 0, failures, outDir, session, files, visitorId };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const result = await runRecord().catch((err: unknown) => {
    process.stderr.write(`record: ${err instanceof Error ? err.message : 'failed'}\n`);
    process.exit(1);
  });
  process.exit(result.ok ? 0 : 1);
}
