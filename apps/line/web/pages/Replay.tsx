// The recorded replay: plays the recorded session file, always under the bar that says it is a recording.
// It reads files that sit beside the app script (`replay/session.json`, `replay/dot-<seq>.html`), so the
// same page works from the Line and from a static host. It asks the Line for nothing.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DotView, LineView, Receipt } from '../api';
import { DotMark } from '../components/draw';
import { A } from '../copy/adult';
import { C } from '../copy/child';
import { day } from '../lineState';
import { replayBarText, stepLabel } from '../replayText';
import { asset } from '../static';
import { Badge, Button, Calm, Shell } from '../ui';

interface Hit { dotId: number; sentence?: string; fusedRank?: number; ranks?: { keyword?: number; dense?: number } }
interface Frame {
  t: number; kind?: string; wreck?: string; event?: { type: string } & Record<string, unknown>;
  line?: LineView; terminal?: { mine?: string; twin?: string | null }; receipt?: Receipt; playable?: string | null;
  verdict?: { mine?: { works?: boolean; reason?: string } };
  result?: { phrase?: string; hits?: Hit[]; versions?: { name: string; sentence?: string }[]; standIn?: boolean };
  hood?: { kind: string; label?: string; text: string; ms: number | null; ok: boolean };
}
interface Recording { recorded_at?: string; where?: string; events?: Frame[] }

const secs = (ms: number): string => (ms / 1000).toFixed(1);
/** A packed game is named by the recorder as `dot-<seq>.html`. Nothing else is ever loaded into the frame. */
const gameFile = (name: string | null | undefined): string | null => (typeof name === 'string' && /^dot-\d+\.html$/u.test(name) ? asset(`replay/${name}`) : null);

export function ReplayPlayer() {
  const [rec, setRec] = useState<Recording | null | 'none'>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = useRef(0);
  const bar = useRef<HTMLDivElement | null>(null);
  const nowStep = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    let live = true;
    fetch(asset('replay/session.json')).then(async (r) => {
      if (!r.ok) throw new Error('none');
      const j = (await r.json()) as Recording;
      if (!Array.isArray(j.events) || j.events.length === 0) throw new Error('none');
      if (live) setRec(j);
    }).catch(() => { if (live) setRec('none'); });
    return () => { live = false; };
  }, []);
  const frames = rec && rec !== 'none' ? (rec.events ?? []) : [];
  const end = frames.length ? (frames[frames.length - 1]?.t ?? 0) : 0;
  useEffect(() => {
    if (!playing) return;
    last.current = performance.now();
    const t = setInterval(() => {
      const now = performance.now();
      setAt((a) => { const next = a + (now - last.current); last.current = now; if (next >= end) { setPlaying(false); return end; } return next; });
    }, 100);
    return () => clearInterval(t);
  }, [playing, end]);
  // The bar is fixed to the top of the window for as long as the replay is shown; the page is pushed down by its height.
  const loaded = rec !== null && rec !== 'none';
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const fit = (): void => { document.body.style.paddingTop = `${el.offsetHeight}px`; document.documentElement.style.setProperty('--replay-top', `${el.offsetHeight}px`); };
    fit();
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    watch?.observe(el);
    return () => { watch?.disconnect(); document.body.style.paddingTop = ''; document.documentElement.style.removeProperty('--replay-top'); };
  }, [loaded]);
  const seenCount = frames.filter((f) => f.t <= at).length;
  useEffect(() => {
    // The step being played is kept in view inside the list. The page itself is never scrolled.
    const li = nowStep.current;
    const list = li?.parentElement;
    if (!playing || !li || !list) return;
    if (li.offsetTop < list.scrollTop) list.scrollTop = li.offsetTop;
    else if (li.offsetTop + li.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = li.offsetTop + li.offsetHeight - list.clientHeight;
  }, [seenCount, playing]);

  if (rec === null) return <Calm loading />;
  if (rec === 'none') return <p className="panel" role="status">{A.replayNone}</p>;
  const text = replayBarText(rec.where, day(rec.recorded_at));
  const seen = frames.slice(0, Math.max(seenCount, 1));
  const pickLast = <K extends keyof Frame>(k: K): Frame[K] | undefined => { for (let i = seen.length - 1; i >= 0; i -= 1) { const v = seen[i]?.[k]; if (v !== undefined) return v; } return undefined; };
  // Before the first event that names them, the game and the line are the ones the visit started on.
  const first = <K extends keyof Frame>(k: K): Frame[K] | undefined => frames.find((f) => f[k] !== undefined)?.[k];
  const line = pickLast('line') ?? first('line');
  const terminal = pickLast('terminal');
  const playable = pickLast('playable') === undefined ? first('playable') : pickLast('playable');
  const src = gameFile(playable);
  const lastOf = (test: (f: Frame) => boolean): Frame | undefined => [...seen].reverse().find(test);
  const wreck = playable === null ? lastOf((f) => f.kind === 'wreck') : undefined;
  // A receipt, a search and the folder list are shown from the step that made them until the next thing is typed or wrecked.
  const since = Math.max(0, ...seen.map((f, i) => (f.event?.type === 'heard' || f.kind === 'wreck' ? i : 0)));
  const recent = seen.slice(since);
  const heard = recent[0]?.event?.type === 'heard' ? recent[0] : undefined;
  const receipt = [...recent].reverse().find((f) => f.receipt)?.receipt ?? ([...recent].reverse().find((f) => f.event?.type === 'moved')?.event?.move as Receipt | undefined);
  const memory = [...seen.slice(Math.max(0, since - 1))].reverse().find((f) => f.kind === 'memory')?.result;
  const folder = [...recent].reverse().find((f) => f.kind === 'folder')?.result;
  const steps = frames.map((f, i) => ({ f, i, label: stepLabel(f) })).filter((s): s is { f: Frame; i: number; label: string } => s.label !== null && s.label !== '');
  const nowIndex = seen.length - 1;
  // Under the hood: what the Line wrote down, up to the step being played. The newest are shown, newest last.
  const hood = seen.filter((f) => f.kind === 'hood' && f.hood).slice(-12);
  const nowShown = [...steps].reverse().find((s) => s.i <= nowIndex)?.i ?? -1;
  return (
    <div className="replay">
      <div className="replay-bar" role="status" ref={bar}><b>{text.title}</b><span>{text.sub}</span></div>
      <div className="row replay-controls">
        <Button kind="primary" disabled={playing} onClick={() => { if (at >= end) setAt(0); setPlaying(true); }}>{A.replayPlay}</Button>
        <Button disabled={!playing} onClick={() => setPlaying(false)}>{A.replayPause}</Button>
        <Button disabled={at <= 0} onClick={() => setAt((a) => Math.max(0, a - 10000))}>{A.replayBack}</Button>
        <span className="mono" aria-label={A.replayTimeLabel}>{A.replayTime(secs(at), secs(end))}</span>
        <progress className="replay-progress" aria-label={A.replayTimeLabel} max={Math.max(end, 1)} value={Math.min(at, end)} />
      </div>
      <div className="replay-grid">
        <div className="replay-main">
          <div className="game">
            {src
              ? <iframe key={src} title={A.replayGame} src={src} sandbox="allow-scripts" />
              : <div className="game-cover" role="status"><p><b>{A.replayBroken}</b></p>{wreck?.verdict?.mine?.reason ? <p>{A.replayBrokenWhy(wreck.verdict.mine.reason)}</p> : null}</div>}
          </div>
          {src ? <p className="soft small">{A.replayGameNote}</p> : null}
          {heard ? <section className="heard"><h2>{A.replayTyped}</h2><p className="heard-words">{String(heard.event?.text ?? '')}</p></section> : null}
          {line ? (
            <section>
              <h2 className="small-h">{A.replayLine}</h2>
              <div className="replay-line" aria-label={C.lineLabel} role="img">
                {line.dots.map((d: DotView) => <span key={d.id} className={`dot dot-static${d.isCurrent ? ' dot-current' : ''}`}><DotMark d={d} other={false} /></span>)}
              </div>
            </section>
          ) : null}
          {receipt?.lines?.length ? (
            <section className="panel">
              <h2 className="small-h">{A.replayReceipt} {receipt.where ? <Badge>{receipt.where}</Badge> : null}</h2>
              <ul className="replay-list">{receipt.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </section>
          ) : null}
          {memory?.hits?.length ? (
            <section className="panel">
              <h2 className="small-h">{A.replayMemory}: {memory.phrase}</h2>
              <div className="table-wrap" tabIndex={0}>
                <table>
                  <thead><tr>{A.replayMemoryCols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                  <tbody>{memory.hits.slice(0, 3).map((h) => <tr key={h.dotId}><th scope="row">{h.sentence}</th><td>{h.ranks?.keyword ?? '-'}</td><td>{h.ranks?.dense ?? '-'}</td><td>{h.fusedRank ?? '-'}</td></tr>)}</tbody>
                </table>
              </div>
            </section>
          ) : null}
          {folder?.versions ? (
            <section className="panel">
              <h2 className="small-h">{A.replayFolder}</h2>
              <p>{A.replayFolderLine(folder.versions.length)} {folder.standIn ? A.replayFolderStandIn : ''}</p>
              <ul className="replay-list replay-files">{folder.versions.map((v) => <li key={v.name}><span className="mono">{v.name}</span> {v.sentence}</li>)}</ul>
            </section>
          ) : null}
          {terminal?.mine ? <section><h2 className="small-h">{A.replayTerminal}</h2><pre tabIndex={0}>{terminal.mine}</pre></section> : null}
        </div>
        <div className="replay-side">
          <h2>{A.replaySteps}</h2>
          <ol className="replay-steps" aria-label={A.replayStepsLabel}>
            {steps.map(({ f, i, label }) => (
              <li key={i} ref={i === nowShown ? nowStep : undefined} className={i === nowShown ? 'is-now' : i < nowShown ? 'is-done' : ''}>
                <button type="button" className="linkish" aria-current={i === nowShown ? 'step' : undefined} onClick={() => { setAt(f.t); setPlaying(false); }}><span className="mono">{secs(f.t)} s</span> {label}</button>
              </li>
            ))}
          </ol>
          <h2 className="replay-hood-h">{A.replayHood}</h2>
          <p className="soft small">{A.replayHoodLead}</p>
          {hood.length === 0 ? <p className="soft">{A.replayHoodNone}</p> : (
            <ol className="replay-hood" aria-label={A.replayHood}>
              {hood.map((f, i) => (
                <li key={`${f.t}-${i}`} className={f.hood?.ok === false ? 'is-failed' : undefined}>
                  <span className="mono">{secs(f.t)} s</span> <b>{f.hood?.label ?? f.hood?.kind}</b>{f.hood?.ok === false ? ` (${A.hoodFail})` : ''}{typeof f.hood?.ms === 'number' ? <span className="mono"> {f.hood.ms} ms</span> : null}
                  <span className="replay-hood-text">{f.hood?.text}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

export function ReplayPage() {
  return (
    <Shell title={A.replayTitle} badge={<Badge>{A.badgeRecording}</Badge>}>
      <div className="doc doc-wide">
        <h1>{A.replayTitle}</h1>
        <ReplayPlayer />
      </div>
    </Shell>
  );
}
