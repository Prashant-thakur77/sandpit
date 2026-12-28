// The offline demo (contracts section 9): a scripted session on the laptop stand-in, with no account and no network.
// Says the 8 sample sentences, wrecks everything, pulls the line back, goes back by memory, and prints each receipt.
// `--once` exits after the script; without it the Line stays up at http://localhost:8787 with that line loaded.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SAMPLE_SENTENCES, lineView, playtest, prepareBuilds, receiptLines, repoRoot, resolveScope, runWreck, scriptedWrecks, startLine } from '../apps/line/src/index.js';
import type { MoveReceipt, RunningLine, SayEvent } from '../apps/line/src/index.js';

export interface DemoDot { sentence: string; works: boolean; path: string | null; gameSha: string | null }
export interface DemoResult { ok: boolean; failures: string[]; dots: DemoDot[]; seconds: number; line: RunningLine }

const DEMO_SENTENCES = SAMPLE_SENTENCES.slice(0, 8);

async function sayOver(url: string, text: string): Promise<SayEvent[]> {
  const res = await fetch(`${url}/api/say`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'me', text }) });
  const body = await res.text();
  return body.split('\n\n').map((part) => part.trim()).filter((part) => part.startsWith('data: ')).map((part) => JSON.parse(part.slice(6)) as SayEvent);
}

/** Runs the scripted session. The data lives in `<dataRoot>/demo` and is made new on every run. */
export async function runDemo(options: { dataRoot?: string; port?: number; print?: (line: string) => void; env?: Record<string, string | undefined> } = {}): Promise<DemoResult> {
  const t0 = Date.now();
  const print = options.print ?? ((text: string) => { process.stdout.write(`${text}\n`); });
  const repoDir = repoRoot();
  const dataDir = join(resolve(options.dataRoot ?? process.env.SANDPIT_DATA ?? join(repoDir, '.sandpit')), 'demo');
  mkdirSync(dataDir, { recursive: true });
  // A new line every time: just this demo folder is cleared, and the packed kit is kept.
  for (const name of ['sprites', 'line.db', 'line.db-wal', 'line.db-shm', 'family-folder', 'carry', 'evidence']) rmSync(join(dataDir, name), { recursive: true, force: true });
  prepareBuilds(repoDir, dataDir, print);

  const failures: string[] = [];
  const expect = (ok: boolean, what: string): void => { if (!ok) { failures.push(what); print(`FAILED: ${what}`); } };
  const env = { ...(options.env ?? {}), SANDPIT_DRIVER: 'local', SANDPIT_CONNECTORS: 'local', SANDPIT_DATA: dataDir, SANDPIT_ALIAS: 'sample', SANDPIT_PORT: String(options.port ?? 8787) };
  const line = await startLine(env, { port: options.port ?? 8787 });
  const { world } = line;
  print(`the Line is up at ${line.url} with pit-sample (${world.where})`);
  if (!existsSync(join(dataDir, 'sprites', 'pit-sample'))) expect(false, 'pit-sample was not made');

  for (const sentence of DEMO_SENTENCES) {
    const events = await sayOver(line.url, sentence);
    const made = events.find((e) => e.type === 'dot');
    if (made?.type !== 'dot') {
      const said = events.find((e) => e.type === 'error' || e.type === 'refused');
      expect(false, `"${sentence}" made no dot${said ? `: ${JSON.stringify(said)}` : ''}`);
      continue;
    }
    const full = world.db.dot(made.dot.id);
    print(`dot ${made.dot.id} ${made.dot.works ? 'works' : 'broken'} ${made.dot.path ?? 'none'} ${((full?.msTotal ?? 0) / 1000).toFixed(1)}s "${sentence}"`);
    expect(made.dot.works, `"${sentence}" does not work`);
    expect(made.dot.path === 'rule', `"${sentence}" was not handled by the rule path`);
  }
  await world.idle();

  const me = resolveScope(world, 'me');
  if (!me) throw new Error('the demo line is missing');
  const before = await lineView(world, me);
  const tip = before.dots.find((d) => d.isCurrent);
  const previous = tip ? before.dots.filter((d) => d.seq < tip.seq).pop() : undefined;

  // Wreck everything: the scripted wreck from bench/wrecks/scripted.json, run through the driver.
  const everything = (await scriptedWrecks(world)).find((w) => w.id === 'everything');
  if (everything) {
    await runWreck(world, me.sprite, everything);
    const verdict = await playtest(world, me.sprite);
    const served = await fetch(`${line.url}/pit/me/game/`);
    print(`wrecked: play-test says ${verdict.reason}; the game page answers ${served.status}`);
    expect(!verdict.works, 'the wreck did not break the game');
  } else expect(false, 'the "everything" wreck is not in bench/wrecks/scripted.json');

  // Pull the line back one dot.
  if (previous) {
    const res = await fetch(`${line.url}/api/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'me', toDot: previous.id, how: 'pull' }) });
    const receipt = (await res.json()) as MoveReceipt;
    expect(res.status === 200, `the pull back answered ${res.status}`);
    if (res.status === 200) {
      print(`back to dot ${receipt.toDot} in ${receipt.seconds.toFixed(1)}s (${receipt.where})`);
      for (const text of receiptLines(receipt, previous.sentence)) print(`  ${text}`);
      print(`  Boot id before: ${receipt.bootBefore}`);
      print(`  Boot id after: ${receipt.bootAfter}`);
      print(`  Notebook hash before: ${receipt.notebookHashBefore}`);
      print(`  Notebook hash after: ${receipt.notebookHashAfter}`);
      expect(receipt.verdict.works, 'the game does not play after the pull back');
      expect(receipt.bootChanged, 'the boot id did not change');
      expect(receipt.notebookUnchanged, 'the Notebook hash changed');
      const state = await world.pit.state(receipt.sprite);
      expect(state.files.find((f) => f.path === 'game.json')?.sha256 === previous.gameSha, 'game.json is not the one the dot recorded');
    }
  } else expect(false, 'there is no dot to pull back to');

  // Go back by memory. Code jumps when the search is clear; when it is close it shows a few and one is picked.
  const phrase = 'go back to when the cat was purple';
  const events = await sayOver(line.url, phrase);
  const purple = before.dots.find((d) => d.sentence === 'make the cat purple');
  const moved = events.find((e) => e.type === 'moved');
  const review = events.find((e) => e.type === 'review');
  let receipt: MoveReceipt | null = moved?.type === 'moved' ? (moved.move as MoveReceipt) : null;
  let how = 'jumped to';
  if (!receipt && review?.type === 'review') {
    const pick = (review.options as { dotId?: number }[])[0];
    how = `showed ${review.options.length} to pick from; picked`;
    if (pick?.dotId !== undefined) {
      const res = await fetch(`${line.url}/api/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'me', toDot: pick.dotId, how: 'memory', phrase }) });
      if (res.status === 200) receipt = (await res.json()) as MoveReceipt;
    }
  }
  if (receipt) {
    const stored = world.db.move(receipt.moveId)?.memory as { hits?: { dotId: number; fusedRank: number; ranks: { keyword?: number; dense?: number } }[] } | null;
    const hit = stored?.hits?.find((h) => h.dotId === receipt.toDot);
    print(`memory: ${how} dot ${receipt.toDot} (keyword ${hit?.ranks.keyword ?? '-'}, dense ${hit?.ranks.dense ?? '-'}, fused ${hit?.fusedRank ?? '-'})`);
    print(`  back to dot ${receipt.toDot} in ${receipt.seconds.toFixed(1)}s (${receipt.where}); the game ${receipt.verdict.works ? 'plays' : 'does not play'}`);
    expect(receipt.toDot === purple?.id, 'memory went to the wrong dot');
    expect(receipt.verdict.works, 'the game does not play after the memory go-back');
  } else expect(false, `memory found nothing to go back to: ${JSON.stringify(events.filter((e) => e.type !== 'heard'))}`);

  const after = await lineView(world, resolveScope(world, 'me') ?? me);
  const dots: DemoDot[] = after.dots.map((d) => ({ sentence: d.sentence, works: d.works, path: d.path, gameSha: d.gameSha }));
  print('the line:');
  for (const d of after.dots) print(`  ${d.isCurrent ? '>' : ' '} dot ${d.id} ${d.works ? 'works' : 'broken'} ${d.gameSha?.slice(0, 12) ?? '-'} "${d.sentence}"`);
  const seconds = (Date.now() - t0) / 1000;
  print(`${failures.length === 0 ? 'demo passed' : `demo FAILED (${failures.length})`} in ${seconds.toFixed(1)}s`);
  expect(seconds < 60, 'the demo took 60 seconds or more');
  return { ok: failures.length === 0, failures, dots, seconds, line };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const once = process.argv.includes('--once');
  const result = await runDemo(once ? { port: 0 } : {}).catch((err: unknown) => {
    process.stderr.write(`demo: ${err instanceof Error ? err.message : 'failed'}\n`);
    process.exit(1);
  });
  if (once || !result.ok) {
    await result.line.close();
    process.exit(result.ok ? 0 : 1);
  }
  process.stdout.write(`the Line is still running at ${result.line.url}. Press Ctrl+C to stop.\n`);
  const stop = (): void => { void result.line.close().then(() => process.exit(0)); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
