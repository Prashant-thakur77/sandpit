// Talking and typing: the hold-to-talk button, the sentence box, the heard words, the steps, a review and a receipt.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError, post } from '../api';
import type { Receipt } from '../api';
import { C } from '../copy/child';
import type { Heard, Review } from '../session';
import { Button, Chip, Link, WhereBadge, useApp } from '../ui';

const LIMIT_MS = 15000;
const SHORT_MS = 300;

export function micPossible(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
}

export function HoldToTalk({ mode, onClip, onNote, onRefused, before, busyLabel, id }: {
  mode: 'hold' | 'tap'; onClip(clip: Blob): void; onNote(text: string): void; onRefused?: () => void; before?: () => boolean; busyLabel?: string | undefined; id?: string;
}) {
  const { say } = useApp();
  const [state, setState] = useState<'idle' | 'listening'>('idle');
  const [near, setNear] = useState(false);
  const want = useRef(false);
  const rec = useRef<MediaRecorder | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const t0 = useRef(0);
  const long = useRef(false);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; want.current = false; timers.current.forEach(clearTimeout); try { rec.current?.stream.getTracks().forEach((t) => t.stop()); } catch { /* gone */ } }, []);

  const stop = (): void => {
    want.current = false;
    timers.current.forEach(clearTimeout); timers.current = [];
    if (rec.current && rec.current.state === 'recording') rec.current.stop();
  };
  const start = async (): Promise<void> => {
    if (want.current || busyLabel) return;
    if (before && !before()) return;
    want.current = true; long.current = false; setNear(false);
    setState('listening'); say('Listening'); onNote('');
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (err) {
      want.current = false; setState('idle');
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotFoundError' || name === 'OverconstrainedError') onNote(C.noMic); else { onNote(C.micRefused); onRefused?.(); }
      return;
    }
    if (!live.current || !want.current) { stream.getTracks().forEach((t) => t.stop()); setState('idle'); if (live.current) onNote(C.shortClip); return; }
    const chunks: Blob[] = [];
    const r = new MediaRecorder(stream);
    rec.current = r;
    r.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      rec.current = null;
      if (!live.current) return;
      setState('idle'); setNear(false);
      const ms = performance.now() - t0.current;
      if (ms < SHORT_MS) { onNote(C.shortClip); return; }
      if (long.current) onNote(C.longClip);
      // The clip lives in memory for this one call and is then dropped.
      onClip(new Blob(chunks, { type: r.mimeType || 'audio/webm' }));
    };
    t0.current = performance.now();
    r.start();
    timers.current = [setTimeout(() => setNear(true), 12000), setTimeout(() => { long.current = true; stop(); }, LIMIT_MS)];
  };

  const listening = state === 'listening';
  const label = busyLabel ?? (listening ? C.listening : mode === 'tap' ? C.talkTap : C.talk);
  const hold = mode === 'hold';
  return (
    <div className="talk">
      <button
        id={id} type="button" className={`talk-btn${listening ? ' is-listening' : ''}`} aria-label={C.talk} aria-pressed={listening} aria-busy={busyLabel ? true : undefined}
        onPointerDown={hold ? (e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); void start(); } : undefined}
        onPointerUp={hold ? stop : undefined} onPointerCancel={hold ? stop : undefined}
        onKeyDown={hold ? (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); void start(); } } : undefined}
        onKeyUp={hold ? (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stop(); } } : undefined}
        onBlur={hold ? stop : undefined}
        onClick={hold ? undefined : () => { if (listening) stop(); else void start(); }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <span>{label}</span>
      </button>
      {listening ? <div className="talk-bar" aria-hidden="true"><i /></div> : null}
      {listening ? <p className="talk-note">{near ? C.nearlyOut : C.listeningNow}</p> : null}
    </div>
  );
}

export function SentenceBox({ onSay, busy, note, label, placeholder, inputRef, id, initial }: {
  onSay(text: string): void; busy: boolean; note?: string | undefined; label: string; placeholder?: string | undefined; inputRef?: React.RefObject<HTMLInputElement | null>; id?: string | undefined; initial?: string;
}) {
  const [text, setText] = useState(initial ?? '');
  const off = busy || text.trim() === '';
  return (
    <form className="say" onSubmit={(e) => { e.preventDefault(); if (off) return; onSay(text.trim()); setText(''); }}>
      <label htmlFor={id ?? 'say-box'}>{label}</label>
      <div className="say-row">
        <input id={id ?? 'say-box'} ref={inputRef} value={text} maxLength={200} autoComplete="off" autoCapitalize="none" enterKeyHint="go" placeholder={placeholder} onChange={(e) => setText(e.target.value)} aria-describedby="say-why" dir="auto" />
        <Button kind="primary" type="submit" aria-disabled={off} busy={busy} className={off ? 'is-off' : ''}>{C.go}</Button>
      </div>
      <p id="say-why" className="say-why">{note ? note : busy ? C.busyWhy : text.trim() === '' ? C.goWhy : ''}</p>
    </form>
  );
}

export function HeardWords({ heard, onFixed, canFix }: { heard: Heard | null; onFixed?: (text: string) => void; canFix: boolean }) {
  const [pickI, setPickI] = useState<number | null>(null);
  const [right, setRight] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { setPickI(null); setNote(''); }, [heard?.text]);
  useEffect(() => { if (pickI !== null) input.current?.focus(); }, [pickI]);
  const low = !!heard && !heard.typed && heard.words.some((w) => w.confidence < 0.8);
  const fix = async (): Promise<void> => {
    const wrong = pickI !== null ? heard?.words[pickI]?.word : undefined;
    if (!wrong || right.trim() === '' || sending) return;
    setSending(true);
    try {
      const r = await post<{ ok?: boolean; word?: string; childText?: string }>('/api/words/fix', { wrong, right: right.trim() });
      setNote(r.ok === false ? r.childText ?? C.removed : C.fixed);
      if (r.ok !== false) onFixed?.(r.word ?? right.trim());
      setPickI(null);
    } catch (err) { setNote(err instanceof ApiError ? err.childText : C.loadError); } finally { setSending(false); }
  };
  return (
    <section className="heard" aria-labelledby="heard-h">
      <h2 id="heard-h">{C.heardHead}</h2>
      {!heard ? <p className="soft">{C.heardEmpty}</p> : (
        <p className="heard-words">
          {heard.words.map((w, i) => canFix
            ? <button key={`${i}-${w.word}`} type="button" className={`word${w.confidence < 0.8 ? ' word-low' : ''}`} aria-expanded={pickI === i} onClick={() => { setPickI(pickI === i ? null : i); setRight(w.word); setNote(''); }}>{w.word}</button>
            : <span key={`${i}-${w.word}`} className="word word-fixed">{w.word}</span>)}
        </p>
      )}
      {low && canFix ? <p className="soft">{C.heardLow}</p> : null}
      {pickI !== null ? (
        <form className="fix" onSubmit={(e) => { e.preventDefault(); void fix(); }}>
          <label htmlFor="fix-in">{C.fixAsk}</label>
          <div className="say-row">
            <input id="fix-in" ref={input} value={right} maxLength={40} autoComplete="off" onChange={(e) => setRight(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setPickI(null); }} />
            <Button kind="primary" type="submit" busy={sending}>{C.fixIt}</Button>
            <Button onClick={() => setPickI(null)}>{C.cancel}</Button>
          </div>
        </form>
      ) : null}
      {note ? <p role="status">{note}</p> : null}
    </section>
  );
}

export function Steps({ steps, streaming, failed, narrow }: { steps: string[]; streaming: boolean; failed: boolean; narrow: boolean }) {
  const [all, setAll] = useState(false);
  const cut = narrow && !all && steps.length > 1;
  const shown = cut ? steps.slice(-1) : steps;
  const base = cut ? steps.length - 1 : 0;
  return (
    <section className="steps" aria-labelledby="steps-h">
      <h2 id="steps-h">{C.stepsHead}</h2>
      <ol start={base + 1}>
        {shown.map((s, i) => <li key={base + i} className={i === shown.length - 1 && streaming ? 'step-now' : failed && i === shown.length - 1 ? 'step-failed' : ''}>{s}{i === shown.length - 1 && streaming ? <span className="dots" aria-hidden="true"><i /><i /><i /></span> : null}</li>)}
      </ol>
      {narrow && steps.length > 1 ? <button type="button" className="linkish" onClick={() => setAll((a) => !a)}>{all ? C.stepsLess : C.stepsAll}</button> : null}
    </section>
  );
}

export function ReviewCard({ review, onPick, onNone, busy }: { review: Review; onPick(i: number): void; onNone(): void; busy: boolean }) {
  const lead = useRef<HTMLButtonElement>(null);
  useEffect(() => { lead.current?.focus(); }, [review]);
  return (
    <section className="review panel" aria-labelledby="review-h">
      <h2 id="review-h">{review.question}</h2>
      <div className="col">
        {review.options.slice(0, 3).map((o, i) => <Button key={i} kind="primary" ref={i === 0 ? lead : undefined} disabled={busy} onClick={() => onPick(i)}>{o.label}</Button>)}
        <Button onClick={onNone}>{C.reviewNone}</Button>
      </div>
    </section>
  );
}

export function ReceiptCard({ receipt, seq, sentence, byMemory, children }: { receipt: Receipt; seq?: number | undefined; sentence?: string | undefined; byMemory?: boolean; children?: ReactNode }) {
  const secs = (receipt.seconds ?? (receipt.ms ?? 0) / 1000).toFixed(1);
  const same = receipt.notebookUnchanged ?? (receipt.notebookHashBefore !== undefined && receipt.notebookHashBefore === receipt.notebookHashAfter);
  const changed = receipt.bootChanged ?? (receipt.bootBefore !== undefined && receipt.bootBefore !== receipt.bootAfter);
  const lines = receipt.lines ?? [
    receipt.how === 'forward' ? C.receiptForward : C.receiptBack,
    ...(sentence ? [`To: ${sentence}`] : []),
    `Save name: ${receipt.checkpointId || 'none'}`,
    `The computer started fresh: ${changed ? 'yes' : 'no'}`,
    `It took ${secs} seconds`,
    `Your Notebook is the same as before: ${same ? 'yes' : 'no'}`,
  ];
  return (
    <section className="receipt panel" aria-live="polite">
      <p className="receipt-line">
        {seq !== undefined ? (same ? C.receiptLine(seq, secs) : C.receiptLineDiff(seq, secs)) : lines[0]} <b>{receipt.scope === 'files' ? C.rowFiles : C.rowWhole}.</b> <WhereBadge where={receipt.where} />
      </p>
      {byMemory ? <Chip href={`/dot/${receipt.toDot}`}>{C.foundByMemory}</Chip> : null}
      <details>
        <summary>{C.more}</summary>
        <ul className="plain-list">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
        <dl className="kv">
          <dt>{C.bootBefore}</dt><dd>{receipt.bootBefore ?? ''}</dd>
          <dt>{C.bootAfter}</dt><dd>{receipt.bootAfter ?? ''}</dd>
          <dt>{C.hashBefore}</dt><dd>{receipt.notebookHashBefore ?? ''}</dd>
          <dt>{C.hashAfter}</dt><dd>{receipt.notebookHashAfter ?? ''}</dd>
          <dt>{C.ranOn}</dt><dd>{receipt.where ?? ''}</dd>
        </dl>
        <p><Link href={`/dot/${receipt.toDot}`}>{C.openDot}</Link></p>
        {children}
      </details>
    </section>
  );
}
