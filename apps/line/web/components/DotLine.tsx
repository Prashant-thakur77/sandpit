// The line of dots: one tab stop, arrow keys inside, a card for each dot, a pull handle, and the knitted row in the sweater look.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as RKeyboardEvent, PointerEvent as RPointerEvent } from 'react';
import words from '../../../../packages/core/data/childwords.json';
import type { DotView } from '../api';
import { C } from '../copy/child';
import type { CastleState } from '../lineState';
import { dotName, when } from '../lineState';
import { Button, Link, useApp } from '../ui';
import { DotMark, Needles, Spade, StitchBlock } from './draw';

const ERRORS = words.errors as { code: string; shown: string }[];
const KEEP: [string, string][] = [['drawings', C.keepDrawings], ['rules', C.keepRules], ['settings', C.keepSettings]];

export interface DotLineProps {
  dots: DotView[]; current: number | null; busy: boolean; lit: number[]; fallen: boolean; castle: CastleState;
  workSprite?: string | undefined; error?: unknown; loading?: boolean; allowKeep?: boolean; verdictReason?: string | undefined;
  onGo(dot: DotView, keep: string[]): void; onBusyPull(): void; onEdge(text: string): void;
  /** Opens the "Look inside" panel for a dot. */
  onInside?: ((dot: DotView) => void) | undefined;
}

export function DotLine({ dots, current, busy, lit, fallen, castle, workSprite, allowKeep, verdictReason, onGo, onBusyPull, onEdge, onInside }: DotLineProps) {
  const { look, calm } = useApp();
  const [open, setOpen] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [focusId, setFocusId] = useState<number | null>(current);
  const [target, setTarget] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ dx: number; over: number | null } | null>(null);
  const [keep, setKeep] = useState<string[]>([]);
  const [left, setLeft] = useState(0);
  const refs = useRef(new Map<number, HTMLButtonElement>());
  const scroller = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  const cur = dots.find((d) => d.id === current);
  const curIndex = cur ? dots.indexOf(cur) : -1;
  const sweater = look === 'sweater';

  useEffect(() => { if (!busy) setTarget(null); }, [busy]);
  useEffect(() => { setFocusId((f) => (f !== null && dots.some((d) => d.id === f) ? f : current)); }, [current, dots]);
  // The newest position stays in view.
  useEffect(() => {
    const el = current !== null ? refs.current.get(current) : undefined;
    const sc = scroller.current;
    if (el && sc) sc.scrollLeft = Math.max(0, el.offsetLeft - sc.clientWidth / 2);
  }, [current, dots.length, look]);

  const shown = open ?? (drag ? null : hover);
  const shownDot = dots.find((d) => d.id === shown);
  useEffect(() => {
    const el = shown !== null ? refs.current.get(shown) : undefined;
    const w = wrap.current;
    if (!el || !w) return;
    const x = el.getBoundingClientRect().left - w.getBoundingClientRect().left;
    setLeft(Math.max(0, Math.min(x - 40, w.clientWidth - Math.min(340, w.clientWidth))));
  }, [shown]);
  useEffect(() => { if (open !== null) goRef.current?.focus(); }, [open]);

  const moveFocus = (id: number | undefined): void => {
    if (id === undefined) return;
    setFocusId(id);
    refs.current.get(id)?.focus();
  };
  const onKey = (e: RKeyboardEvent): void => {
    const i = dots.findIndex((d) => d.id === focusId);
    if (e.key === 'ArrowRight') { e.preventDefault(); moveFocus(dots[Math.min(dots.length - 1, i + 1)]?.id); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveFocus(dots[Math.max(0, i - 1)]?.id); }
    else if (e.key === 'Home') { e.preventDefault(); moveFocus(dots[0]?.id); }
    else if (e.key === 'End') { e.preventDefault(); moveFocus(dots[dots.length - 1]?.id); }
    else if (e.key === 'Escape' && open !== null) { e.preventDefault(); const id = open; setOpen(null); refs.current.get(id)?.focus(); }
  };

  const send = (d: DotView): void => {
    if (busy) { onBusyPull(); return; }
    setOpen(null); setHover(null); setTarget(d.id);
    onGo(d, d.isAhead ? [] : keep);
  };
  const step = (by: number): void => {
    const next = dots[curIndex + by];
    if (!next) { onEdge(by > 0 ? C.atNewest : C.atStart); return; }
    send(next);
  };

  // Pull the line: drag the marker and let go on a dot.
  const gap = (): number => { const a = dots[0] ? refs.current.get(dots[0].id) : undefined; return a ? a.getBoundingClientRect().width : 28; };
  const dragStart = useRef(0);
  const onDown = (e: RPointerEvent<HTMLSpanElement>): void => {
    if (busy) { onBusyPull(); return; }
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStart.current = e.clientX;
    setDrag({ dx: 0, over: null });
  };
  const onMove = (e: RPointerEvent<HTMLSpanElement>): void => {
    if (!drag) return;
    const dx = e.clientX - dragStart.current;
    const i = Math.max(0, Math.min(dots.length - 1, curIndex + Math.round(dx / gap())));
    setDrag({ dx, over: dots[i]?.id ?? null });
  };
  const onUp = (): void => {
    const over = drag?.over;
    setDrag(null);
    const d = dots.find((x) => x.id === over);
    if (d && d.id !== current) send(d);
  };

  const targetIndex = target !== null ? dots.findIndex((d) => d.id === target) : -1;
  const lastWorking = useMemo(() => { for (let i = dots.length - 1; i >= 0; i -= 1) if (dots[i]?.works && (!fallen || i <= curIndex)) return i; return -1; }, [dots, fallen, curIndex]);
  const reason = (d: DotView): string => {
    if (d.works) return C.rowWorks;
    const shownText = d.id === current && verdictReason ? ERRORS.find((x) => x.code === verdictReason)?.shown : undefined;
    return shownText ? `${C.rowBroken}: ${shownText.split('.')[0]}.` : C.rowBroken;
  };

  if (dots.length === 0) return <p className="line-empty">{C.lineEmpty}</p>;
  let lastLabel = -9;
  return (
    <div className="line-wrap" ref={wrap} onMouseLeave={() => setHover(null)}>
      <div className="line-bar">
        <Button className="line-end" onClick={() => step(-1)} aria-label={C.backOne} title={C.backOne}>
          <svg aria-hidden="true" width="14" height="16" viewBox="0 0 14 16"><path d="M11 2L3 8l8 6" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </Button>
        <div className="line-scroll" ref={scroller}>
          <div className={`track${sweater ? ' track-knit' : ''}${target !== null && busy ? ' track-moving' : ''}`} role="listbox" aria-label={C.lineLabel} aria-orientation="horizontal" aria-busy={busy} onKeyDown={onKey}>
            {dots.map((d, i) => {
              const isCur = d.id === current;
              const other = workSprite !== undefined && d.scope !== 'files' && d.holder !== '' && d.holder !== workSprite;
              const word = !d.works ? C.broken : look === 'plain' ? C.works : d.kind === 'start' ? C.start : '';
              const low = word !== '' && i - lastLabel === 1 && look !== 'plain';
              if (word !== '') lastLabel = i;
              const between = targetIndex >= 0 && curIndex >= 0 && i > Math.min(curIndex, targetIndex) && i < Math.max(curIndex, targetIndex);
              const order = between ? Math.abs(i - curIndex) : 0;
              const fromEnd = dots.length - 1 - i;
              const unravel = sweater && !calm && castle === 'falling' && i > lastWorking && fromEnd < 8;
              const knit = sweater && !calm && castle === 'rebuilding' && i <= curIndex && curIndex - i < 8;
              return (
                <button
                  key={d.id} type="button" role="option" aria-selected={isCur} aria-label={dotName(d)}
                  ref={(el) => { if (el) refs.current.set(d.id, el); else refs.current.delete(d.id); }}
                  tabIndex={d.id === focusId || (focusId === null && i === dots.length - 1) ? 0 : -1}
                  className={`dot${isCur ? ' dot-current' : ''}${lit.includes(d.id) ? ' dot-lit' : ''}${drag?.over === d.id ? ' dot-over' : ''}${between ? ' dot-dim' : ''}${d.isAhead ? ' dot-ahead' : ''}${unravel ? ' dot-unravel' : ''}${knit ? ' dot-knit' : ''}`}
                  style={{ ['--i' as string]: unravel ? fromEnd : knit ? Math.max(0, 7 - (curIndex - i)) : Math.min(order, 10) }}
                  onClick={() => { setFocusId(d.id); setOpen(open === d.id ? null : d.id); }}
                  onMouseEnter={() => setHover(d.id)} onFocus={() => { setFocusId(d.id); setHover(d.id); }}
                >
                  {isCur ? (
                    <span className={`marker${drag ? ' marker-drag' : ''}`} style={drag ? { transform: `translateX(${drag.dx}px)` } : undefined} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)} onClick={(e) => e.stopPropagation()}>
                      <span className="marker-word">{fallen && d.works ? C.fell : C.here}</span>
                      {sweater ? <Needles /> : <Spade flat={fallen && d.works} />}
                    </span>
                  ) : null}
                  {sweater ? <StitchBlock d={d} /> : <DotMark d={d} other={other} />}
                  {word !== '' ? <span className={`dot-word${low ? ' dot-word-low' : ''}${d.works ? '' : ' is-broken'}`}>{word}</span> : null}
                </button>
              );
            })}
          </div>
        </div>
        <Button className="line-end" onClick={() => step(1)} aria-label={C.forwardOne} title={C.forwardOne}>
          <svg aria-hidden="true" width="14" height="16" viewBox="0 0 14 16"><path d="M3 2l8 6-8 6" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </Button>
      </div>
      {shownDot ? (
        <div className="dot-card" style={{ left }} role={open !== null ? 'dialog' : undefined} aria-label={open !== null ? C.dotVersion(shownDot.seq) : undefined} onKeyDown={(e) => { if (e.key === 'Escape') { const id = shownDot.id; setOpen(null); setHover(null); refs.current.get(id)?.focus(); } }}>
          <dl>
            <dt>{C.rowSaid}</dt><dd>{shownDot.sentence.length > 120 ? `${shownDot.sentence.slice(0, 120)}...` : shownDot.sentence || C.start}</dd>
            {shownDot.summary ? <><dt>{C.rowChanged}</dt><dd>{shownDot.summary}</dd></> : null}
            <dt>{C.rowWhen}</dt><dd>{when(shownDot.createdAt)}</dd>
          </dl>
          <p className={shownDot.works ? 'is-works' : 'is-broken'}><b>{reason(shownDot)}</b>{shownDot.isAhead ? ` (${C.ahead})` : ''}</p>
          <p className="soft">
            {shownDot.path ? `${C.pathName[shownDot.path] ?? ''}. ` : ''}{shownDot.scope === 'files' ? C.rowFiles : C.rowWhole}. {C.rowKept}: {shownDot.scope === 'files' ? 'the family folder' : shownDot.holder}.
            {shownDot.checkpointId ? ` ${C.rowSave}: ${shownDot.checkpointId}.` : ''} {shownDot.folderVersion != null ? C.inFolder(shownDot.folderVersion) : C.notInFolder}.
          </p>
          {shownDot.scope === 'files' ? <p className="soft">{C.asFiles}</p> : workSprite !== undefined && shownDot.holder !== workSprite && shownDot.holder !== '' ? <p className="soft">{C.otherComputer}</p> : null}
          {allowKeep && !shownDot.isAhead && shownDot.id !== current ? (
            <details className="keep">
              <summary>{keep.length ? C.bucket(keep.map((k) => KEEP.find(([id]) => id === k)?.[1].toLowerCase() ?? k).join(', ')) : C.keepChip}</summary>
              <fieldset>
                <legend>{C.keepTitle}</legend>
                {KEEP.map(([id, label]) => (
                  <label key={id} className="tick"><input type="checkbox" checked={keep.includes(id)} onChange={(e) => setKeep((k) => (e.target.checked ? [...k, id] : k.filter((x) => x !== id)))} /> {label}</label>
                ))}
                {keep.length ? <Button onClick={() => setKeep([])}>{C.emptyBucket}</Button> : null}
              </fieldset>
            </details>
          ) : null}
          <div className="row">
            {shownDot.id !== current || fallen ? <Button kind="primary" ref={goRef} disabled={false} onClick={() => send(shownDot)}>{C.goHere}</Button> : <span className="soft">{C.here}</span>}
            {onInside ? <Button onClick={() => { const d = shownDot; setOpen(null); setHover(null); onInside(d); }}>{C.lookInside}</Button> : <Link className="btn btn-quiet" href={`/dot/${shownDot.id}`}>{C.openDot}</Link>}
          </div>
        </div>
      ) : null}
    </div>
  );
}
