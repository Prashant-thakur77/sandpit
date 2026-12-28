// The recorded replay: plays a recorded session file when there is one, always under the "Recording" label.
import { useEffect, useRef, useState } from 'react';
import type { DotView, LineView, Receipt } from '../api';
import { DotMark } from '../components/draw';
import { A } from '../copy/adult';
import { C } from '../copy/child';
import { day } from '../lineState';
import { Badge, Button, Calm, Shell } from '../ui';

interface Frame { t: number; kind?: string; wreck?: string; label?: string; type?: string; text?: string; event?: { type: string } & Record<string, unknown>; line?: LineView; terminal?: { mine?: string; twin?: string | null }; receipt?: Receipt; playable?: string; heard?: string }
interface Recording { recorded_at?: string; recordedAt?: string; where?: string; steps?: Frame[]; events?: Frame[] }

function labelOf(f: Frame): string {
  if (f.label) return f.label;
  const e = f.event;
  if (e?.type === 'heard') return `Said: ${String(e.text ?? '')}`;
  if (e?.type === 'step') return String(e.text ?? '');
  if (e?.type === 'dot') return `A new dot: ${String((e.dot as DotView | undefined)?.sentence ?? '')}`;
  if (f.kind === 'wreck') return `${A.replayStep.wreck ?? ''}${f.wreck ? ` (${f.wreck})` : ''}`;
  if (e?.type === 'moved' || f.receipt) return A.replayStep.move ?? '';
  if (f.kind && f.kind !== 'say' && A.replayStep[f.kind]) return A.replayStep[f.kind] ?? '';
  if (f.terminal) return A.termHead;
  return f.text ?? f.type ?? e?.type ?? f.kind ?? 'Step';
}

export function ReplayPlayer() {
  const [rec, setRec] = useState<Recording | null | 'none'>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = useRef(0);
  useEffect(() => {
    let live = true;
    fetch('/replay.json').then(async (r) => {
      if (!r.ok) throw new Error('none');
      const j = (await r.json()) as Recording;
      const frames = j.steps ?? j.events;
      if (!Array.isArray(frames) || frames.length === 0) throw new Error('none');
      if (live) setRec(j);
    }).catch(() => { if (live) setRec('none'); });
    return () => { live = false; };
  }, []);
  const frames = rec && rec !== 'none' ? (rec.steps ?? rec.events ?? []) : [];
  const end = frames.length ? (frames[frames.length - 1]?.t ?? 0) : 0;
  useEffect(() => {
    if (!playing) return;
    last.current = performance.now();
    const t = setInterval(() => {
      const now = performance.now();
      setAt((a) => { const next = a + (now - last.current); last.current = now; if (next >= end) { setPlaying(false); return end; } return next; });
    }, 200);
    return () => clearInterval(t);
  }, [playing, end]);

  if (rec === null) return <Calm loading />;
  if (rec === 'none') return <p className="panel" role="status">{A.replayNone}</p>;
  const date = day(rec.recorded_at ?? rec.recordedAt);
  const standIn = String(rec.where ?? '').includes('stand-in');
  const seen = frames.filter((f) => f.t <= at);
  const pickLast = <K extends keyof Frame>(k: K): Frame[K] | undefined => { for (let i = seen.length - 1; i >= 0; i -= 1) { const v = seen[i]?.[k]; if (v !== undefined) return v; } return undefined; };
  const line = pickLast('line');
  const terminal = pickLast('terminal');
  const receipt = pickLast('receipt');
  const playable = pickLast('playable');
  const heard = [...seen].reverse().find((f) => f.event?.type === 'heard' || f.heard);
  const nowIndex = seen.length - 1;
  return (
    <div className="replay">
      <div className="replay-bar" role="status"><Badge>{A.badgeRecording}</Badge> <b>{standIn ? A.replayBarStandIn(date) : A.replayBar(date)}</b> <span>{standIn ? A.replaySubStandIn : A.replaySub}</span></div>
      <div className="row">
        <Button kind="primary" onClick={() => { if (at >= end) setAt(0); setPlaying((p) => !p); }}>{playing ? A.replayPause : A.replayPlay}</Button>
        <Button onClick={() => setAt((a) => Math.max(0, a - 10000))}>{A.replayBack}</Button>
        <span className="mono" aria-label="Time">{(at / 1000).toFixed(0)} s of {(end / 1000).toFixed(0)} s</span>
      </div>
      <div className="replay-grid">
        <div>
          {playable ? <div className="game"><iframe title="The recorded game" src={playable} sandbox="allow-scripts" /></div> : null}
          {heard ? <section className="heard"><h2>{C.heardHead}</h2><p className="heard-words">{heard.heard ?? String(heard.event?.text ?? '')}</p></section> : null}
          {line ? (
            <div className="replay-line" aria-label={C.lineLabel} role="img">
              {line.dots.map((d) => <span key={d.id} className={`dot dot-static${d.isCurrent ? ' dot-current' : ''}`}><DotMark d={d} other={false} /></span>)}
            </div>
          ) : null}
          {receipt ? <p className="panel">{C.receiptLineDiff(line?.dots.find((d) => d.id === receipt.toDot)?.seq ?? receipt.toDot, ((receipt.ms ?? 0) / 1000).toFixed(1))}</p> : null}
          {terminal?.mine ? <pre tabIndex={0}>{terminal.mine}</pre> : null}
        </div>
        <div>
          <h2>{A.replaySteps}</h2>
          <ol className="replay-steps">
            {frames.map((f, i) => (
              <li key={i} className={i === nowIndex ? 'is-now' : i < nowIndex ? 'is-done' : ''}>
                <button type="button" className="linkish" aria-current={i === nowIndex ? 'step' : undefined} onClick={() => { setAt(f.t); setPlaying(false); }}>{(f.t / 1000).toFixed(1)} s: {labelOf(f)}</button>
              </li>
            ))}
          </ol>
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
