// Guest page parts: the terminal pane, the wreck button and the memory tab.
import { useEffect, useRef, useState } from 'react';
import { ApiError, get } from '../api';
import type { DotView } from '../api';
import { A } from '../copy/adult';
import { C } from '../copy/child';
import { HOLD_MS, NO_PRESS, wreckPress } from '../tryState';
import type { WreckEvent, WreckPress } from '../tryState';
import { Button, Link, useApp } from '../ui';

export interface Listings { before?: string | undefined; after?: string | undefined; back?: string | undefined; now?: string | undefined }

function Listing({ head, text }: { head: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="term-part">
      <div className="term-head"><span>{head}</span><button type="button" className="linkish" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {}); }}>{copied ? A.copied : A.copy}</button></div>
      <pre tabIndex={0}>{text}</pre>
    </div>
  );
}

export function TerminalPane({ mine, twin }: { mine: Listings; twin: Listings | null }) {
  const col = (name: string, l: Listings) => {
    const parts: [string, string | undefined][] = [[A.termBefore, l.before], [A.termAfter, l.after], [A.termBack, l.back]];
    const have = parts.filter((p): p is [string, string] => typeof p[1] === 'string' && p[1] !== '');
    return (
      <div className="term-col">
        <h3>{name}</h3>
        {have.length === 0 && !l.now ? <p className="soft">{A.termEmpty}</p> : null}
        {have.length === 0 && l.now ? <Listing head={A.termNow} text={l.now} /> : null}
        {have.map(([h, t]) => <Listing key={h} head={h} text={t} />)}
      </div>
    );
  };
  return (
    <section className="term" aria-labelledby="term-h">
      <h2 id="term-h">{A.termHead}</h2>
      <div className="term-grid">{col(A.termYours, mine)}{twin ? col(A.termTwin, twin) : null}</div>
    </section>
  );
}

/**
 * Red. Hold for one second with a pointer, or press (a click, Enter or Space) and answer "Wreck it?" with a second press.
 * Plain mode has no hold. The rules are `wreckPress` in tryState.ts.
 */
export function WreckButton({ onWreck, state, reason }: { onWreck(id: string): void; state: 'idle' | 'running' | 'used'; reason?: string | undefined }) {
  const { look } = useApp();
  const plain = look === 'plain';
  const [press, setPress] = useState<WreckPress>(NO_PRESS);
  const [pick, setPick] = useState(false);
  const now = useRef<WreckPress>(NO_PRESS);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const off = state !== 'idle';
  const { holding, confirm } = press;
  const send = (ev: WreckEvent): void => {
    const step = wreckPress(now.current, ev, { off, plain });
    now.current = step.state;
    setPress(step.state);
    if (step.timer !== undefined && timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (step.timer === 'start') timer.current = setTimeout(() => { timer.current = null; send({ type: 'held' }); }, HOLD_MS);
    if (step.wreck !== undefined) onWreck(step.wreck);
  };
  useEffect(() => { if (confirm !== null) yes.current?.focus(); }, [confirm]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const end = (): void => send({ type: 'pointer-end' });
  return (
    <div className="wreck">
      <div className="row">
        <button
          type="button" className={`btn btn-danger wreck-btn${holding ? ' is-holding' : ''}`} aria-disabled={off} aria-busy={state === 'running' || undefined} aria-describedby="wreck-why"
          onPointerDown={(e) => send({ type: 'pointer-down', button: e.button })} onPointerUp={end} onPointerLeave={end} onPointerCancel={end}
          onBlur={() => send({ type: 'blur' })}
          onKeyDown={(e) => { if (e.repeat && (e.key === ' ' || e.key === 'Enter')) e.preventDefault(); }}
          onClick={() => send({ type: 'click', at: Date.now() })}
        >
          <svg className="wreck-ring" aria-hidden="true" width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="10" fill="none" stroke="currentColor" strokeOpacity=".4" strokeWidth="3" /><circle className="wreck-fill" cx="13" cy="13" r="10" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="63" strokeDashoffset="63" transform="rotate(-90 13 13)" /></svg>
          {state === 'running' ? A.wrecking : A.wreckAll}
        </button>
        <Button aria-expanded={pick} aria-disabled={off} onClick={() => { if (!off) setPick((p) => !p); }}>{A.wreckPick}</Button>
      </div>
      <p id="wreck-why" className="soft" role="status">{state === 'used' ? reason ?? A.wrecksUsed : state === 'running' ? '' : holding ? A.wreckHolding : plain ? A.wreckPress : A.wreckHold}</p>
      {pick && !off ? (
        <ul className="plain-list wreck-list">
          {A.wrecks.map(([id, name]) => <li key={id}><Button onClick={() => { setPick(false); send({ type: 'pick', id, at: Date.now() }); }}>{name}</Button></li>)}
        </ul>
      ) : null}
      {confirm !== null && !off ? (
        <div className="row confirm" role="group" aria-label={A.wreckConfirm}>
          <b>{A.wreckConfirm}</b> <span className="soft">{confirm === 'everything' ? A.wreckAll : A.wrecks.find(([id]) => id === confirm)?.[1]}</span>
          <Button kind="danger" ref={yes} onKeyDown={(e) => { if (e.repeat && (e.key === ' ' || e.key === 'Enter')) e.preventDefault(); }} onClick={() => send({ type: 'yes', at: Date.now() })}>{A.yes}</Button>
          <Button onClick={() => send({ type: 'no' })}>{A.no}</Button>
        </div>
      ) : null}
    </div>
  );
}

interface Hit { dotId: number; fusedRank: number; ranks: { dense?: number; sparse?: number; keyword?: number }; score?: number }
interface Look { phrase: string; cleaned: string; hits: Hit[]; decision?: { kind?: string; dotId?: number }; alreadyThere?: boolean; standIn?: boolean }

export function RankTable({ hits, dots, pick }: { hits: Hit[]; dots: DotView[]; pick?: number | undefined }) {
  const r = (n: number | undefined): string => (n === undefined ? 'none' : String(n));
  return (
    <div className="table-wrap" tabIndex={0}>
      <table>
        <caption>{A.rankHead}</caption>
        <thead><tr>{A.rankCols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>
          {hits.slice(0, 5).map((h) => {
            const d = dots.find((x) => x.id === h.dotId);
            return (
              <tr key={h.dotId} className={pick === h.dotId ? 'row-pick' : ''}>
                <th scope="row"><Link href={`/dot/${h.dotId}`}>{d ? d.seq : h.dotId}</Link>{pick === h.dotId ? ' (picked)' : ''}</th>
                <td>{d?.sentence ?? ''}</td><td>{r(h.ranks?.keyword)}</td><td>{r(h.ranks?.dense)}</td><td>{r(h.ranks?.sparse)}</td><td><b>{h.fusedRank}</b></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function MemoryTab({ scope, dots, busy, onSay, onLit }: { scope: string; dots: DotView[]; busy: boolean; onSay(text: string): void; onLit(ids: number[]): void }) {
  const [q, setQ] = useState(A.memoryFill);
  const [look, setLook] = useState<Look | null>(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const run = async (): Promise<void> => {
    if (q.trim() === '' || busy || loading) return;
    setLoading(true); setNote(C.memLooking); setLook(null);
    try {
      const phrase = q.trim();
      const l = await get<Look>(`/api/memory?scope=${encodeURIComponent(scope)}&q=${encodeURIComponent(phrase)}`);
      setLook(l);
      setNote(l.hits.length === 0 ? `${C.memNone} ${C.memHint}` : '');
      onLit(l.decision?.dotId !== undefined ? [l.decision.dotId] : l.hits.slice(0, 3).map((h) => h.dotId));
      // The same words then go through the usual way in, so the machine goes back.
      if (l.hits.length > 0) onSay(/^go back/iu.test(phrase) ? phrase : `go back to ${phrase}`);
    } catch (err) { setNote(err instanceof ApiError && err.notReady ? C.notReady : C.memError); } finally { setLoading(false); }
  };
  return (
    <div>
      <form className="say" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <label htmlFor="mem-q">{A.memoryLabel}</label>
        <div className="say-row">
          <input id="mem-q" value={q} maxLength={200} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
          <Button kind="primary" type="submit" busy={loading} aria-disabled={busy}>{C.go}</Button>
        </div>
      </form>
      {note ? <p role="status">{note}</p> : null}
      {look && look.hits.length > 0 ? <><RankTable hits={look.hits} dots={dots} pick={look.decision?.dotId} />{look.standIn ? <p className="soft">Memory here is a {C.laptop}.</p> : null}</> : null}
    </div>
  );
}
