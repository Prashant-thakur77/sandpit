// Everything drawn: the sandcastle, the yarn ball, a dot, a stitch block, the spade and the needles. All SVG made here.
import { useEffect, useRef, useState } from 'react';
import { C } from '../copy/child';
import { FALL_MS, REBUILD_MS, castleState } from '../lineState';
import type { CastleState } from '../lineState';
import type { DotView } from '../api';

/** Follows "working" and plays the fall or the rebuild once, unless the page is calm or in the background. */
export function useCastle(working: boolean, calm: boolean): CastleState {
  const prev = useRef(working);
  const [state, setState] = useState<CastleState>(working ? 'standing' : 'fallen');
  useEffect(() => {
    const next = castleState(prev.current, working);
    prev.current = working;
    const steady: CastleState = working ? 'standing' : 'fallen';
    if (calm || document.hidden || next === steady) { setState(steady); return; }
    setState(next);
    const t = setTimeout(() => setState(steady), next === 'falling' ? FALL_MS : REBUILD_MS);
    return () => clearTimeout(t);
  }, [working, calm]);
  return state;
}

export function Sandcastle({ state, look }: { state: CastleState; look: string }) {
  const broken = state === 'falling' || state === 'fallen';
  const label = state === 'falling' || state === 'fallen' ? C.castleBroken : C.castleWorking;
  if (look === 'plain') return <div className="castle-box"><p className={`castle-word ${broken ? 'is-broken' : 'is-works'}`} role="img" aria-label={broken ? C.castleAriaBroken : C.castleAriaWorking}>{label}</p></div>;
  return (
    <div className="castle-box">
      {look === 'sweater' ? (
        <svg className="yarn" data-state={state} role="img" aria-label={broken ? C.castleAriaBroken : C.castleAriaWorking} width="120" height="80" viewBox="0 0 120 80">
          <g className="yarn-neat" fill="none" stroke="var(--yarn)" strokeWidth="3" strokeLinecap="round">
            <circle cx="52" cy="42" r="30" fill="var(--yarn-fill)" />
            <path d="M26 30c14 12 38 14 52 2M24 46c16 10 40 10 56-2M32 62c12 4 28 4 40-2M40 16c-8 18-6 38 6 54M58 13c-6 20-2 42 12 54" />
            <path d="M80 54c10 14 22 18 38 14" />
          </g>
          <g className="yarn-tangle" fill="none" stroke="var(--yarn)" strokeWidth="3" strokeLinecap="round">
            <path d="M14 52c8-30 30-40 44-24s-22 34-30 18 22-34 44-22 6 40-12 38-10-28 12-30 34 14 46 30" />
            <path d="M22 66c14 8 26-12 40-2s22 4 30-6" />
          </g>
        </svg>
      ) : (
        <svg className="castle" data-state={state} role="img" aria-label={broken ? C.castleAriaBroken : C.castleAriaWorking} width="120" height="80" viewBox="0 0 120 80">
          <g stroke="var(--edge)" strokeWidth="2" strokeLinejoin="round" fill="var(--panel)">
            <path className="c-mound" d="M4 78Q60 34 116 78Z" />
            <path className="c-part c-tower c-tower-l" d="M12 78V34h5v-6h5v6h5v-6h5v6h5v44z" />
            <path className="c-part c-tower c-tower-r" d="M83 78V34h5v-6h5v6h5v-6h5v6h5v44z" />
            <path className="c-part c-wall" d="M30 78V54h8v-5h8v5h8v-5h12v5h8v-5h8v5h0v24z" />
            <g className="c-part c-keep">
              <path d="M44 78V24h6v-6h6v6h8v-6h6v6h6v54z" />
              <path d="M54 78V62a6 6 0 0 1 12 0v16" fill="var(--bg)" />
              <path className="c-crack" d="M61 24l-4 12 6 8-5 12 4 8" fill="none" />
            </g>
            <g className="c-flag">
              <path d="M60 18V3" fill="none" />
              <path d="M60 3l14 5-14 5z" fill="var(--sun)" />
            </g>
          </g>
          <g className="c-grains" fill="var(--edge)">
            {[[-26, -18], [-18, -26], [-8, -30], [-2, -22], [6, -30], [14, -24], [22, -28], [30, -16]].map(([dx, dy], i) => (
              <circle key={i} cx="60" cy="50" r="2" style={{ ['--gx' as string]: `${dx}px`, ['--gy' as string]: `${dy}px` }} />
            ))}
          </g>
        </svg>
      )}
      <p className={`castle-word ${broken ? 'is-broken' : 'is-works'}`}>{label}</p>
    </div>
  );
}

export function Spade({ flat }: { flat?: boolean }) {
  return (
    <svg className={`spade${flat ? ' spade-flat' : ''}`} aria-hidden="true" width="18" height="30" viewBox="0 0 18 30">
      <path d="M9 2v14" stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" />
      <path d="M5 2h8" stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" />
      <path d="M3 15h12v7a6 6 0 0 1-12 0z" fill="var(--sun)" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function Needles() {
  return (
    <svg className="needles" aria-hidden="true" width="34" height="26" viewBox="0 0 34 26">
      <path d="M4 24L26 4M30 24L8 4" stroke="var(--stitch-ink)" strokeWidth="5" strokeLinecap="round" />
      <path d="M4 24L26 4M30 24L8 4" stroke="var(--knit-gold)" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="27" cy="3.5" r="3" fill="var(--knit-gold)" stroke="var(--stitch-ink)" strokeWidth="1.5" /><circle cx="7" cy="3.5" r="3" fill="var(--knit-gold)" stroke="var(--stitch-ink)" strokeWidth="1.5" />
    </svg>
  );
}

/** One dot of the sand line. State is carried by shape and words; the fill is the dot's own colour. */
export function DotMark({ d, other }: { d: DotView; other: boolean }) {
  const r = d.kind === 'start' ? 10 : 8;
  const fill = d.works ? d.color : 'var(--bg)';
  const op = d.isAhead ? 0.6 : 1;
  return (
    <svg className="dot-mark" aria-hidden="true" width="28" height="28" viewBox="0 0 28 28">
      {other ? <circle cx="14" cy="14" r="12.5" fill="none" stroke="var(--ring)" strokeWidth="2" strokeDasharray="4 3" /> : null}
      {d.scope === 'files'
        ? <><rect x="8" y="8" width="12" height="12" fill={fill} fillOpacity={op} /><rect x="8" y="8" width="12" height="12" fill="none" stroke="var(--ink)" strokeWidth="2" /></>
        : <><circle cx="14" cy="14" r={r} fill={fill} fillOpacity={op} /><circle cx="14" cy="14" r={r} fill="none" stroke="var(--ink)" strokeWidth="2" /></>}
      {d.works ? null : <><circle cx="14" cy="14" r={r - 3} fill="none" stroke={d.color} strokeWidth="2" /><path d="M9 19l4-6 2 3 4-7" fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></>}
      {d.kind === 'night' ? <path d="M22 2a5 5 0 1 0 4 7 4 4 0 0 1-4-7z" fill="var(--ink)" /> : null}
      {d.kind === 'drawing' ? <path d="M19 7l6-5" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" /> : null}
      {d.kind === 'carry' ? <path d="M9 6a5 5 0 0 1 10 0" fill="none" stroke="var(--ink)" strokeWidth="2" /> : null}
    </svg>
  );
}

/** One stitch block of the knitted line: a 4 by 4 grid of V stitches in the dot's colour. */
export function StitchBlock({ d, size = 36, print }: { d: Pick<DotView, 'works' | 'color' | 'scope' | 'isAhead' | 'kind'>; size?: number; print?: boolean }) {
  const cells: [number, number][] = [];
  for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) cells.push([x, y]);
  const hole = (x: number, y: number): boolean => !d.works && (x === 1 || x === 2) && (y === 1 || y === 2);
  return (
    <svg className="stitch" aria-hidden="true" width={size} height={size} viewBox="0 0 36 36">
      <rect x="1" y="1" width="34" height="34" rx="3" fill={print ? '#fff' : 'var(--knit-cream)'} stroke={print ? '#000' : 'var(--stitch-ink)'} strokeWidth="2" />
      {d.scope === 'files' ? <rect x="3.5" y="3.5" width="29" height="29" rx="2" fill="none" stroke={print ? '#000' : 'var(--knit-gold)'} strokeWidth="1.5" strokeDasharray="3 2" /> : null}
      <g className="stitch-vs">
        {cells.filter(([x, y]) => !hole(x, y)).map(([x, y]) => (
          <g key={`${x}-${y}`} style={{ ['--row' as string]: y }} className="stitch-v">
            <path d={`M${4 + x * 7.2} ${5 + y * 7.2}l3.2 5.4 3.2-5.4`} fill="none" stroke={print ? '#000' : 'var(--stitch-ink)'} strokeWidth={d.isAhead ? 3.6 : 4.2} strokeLinecap="round" strokeLinejoin="round" />
            <path d={`M${4 + x * 7.2} ${5 + y * 7.2}l3.2 5.4 3.2-5.4`} fill="none" stroke={d.isAhead ? (print ? '#fff' : 'var(--knit-cream)') : d.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ))}
      </g>
      {d.works ? null : <><ellipse cx="18" cy="18" rx="7" ry="6.5" fill={print ? '#fff' : 'var(--bg)'} stroke={print ? '#000' : 'var(--stitch-ink)'} strokeWidth="1.5" /><path d="M15 22c-3 6 3 10 5 5s-2-7-2-2" fill="none" stroke={print ? '#000' : 'var(--stitch-ink)'} strokeWidth="1.5" strokeLinecap="round" /></>}
      {d.kind === 'night' ? <circle cx="18" cy="33" r="3" fill={d.color} stroke={print ? '#000' : 'var(--stitch-ink)'} strokeWidth="1.5" /> : null}
      <path className="stitch-thread" d="M2 18q4-8 8 0t8 0 8 0 8 0" fill="none" stroke={d.color} strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}
