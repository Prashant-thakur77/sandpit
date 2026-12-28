// The sweater card: the current game's line as a knitted jumper, one page, ready to print.
import { get } from '../api';
import type { LineView } from '../api';
import { StitchBlock } from '../components/draw';
import { C } from '../copy/child';
import { day } from '../lineState';
import { Button, Calm, Link, Shell, useLoad } from '../ui';

export function SweaterPage() {
  const scope = new URLSearchParams(location.search).get('scope') ?? 'me';
  const l = useLoad(() => get<LineView>(`/api/line?scope=${encodeURIComponent(scope)}`), [scope]);
  const line = l.data;
  const dots = line?.dots ?? [];
  const rows = Math.max(3, Math.ceil(dots.length / 12));
  const bw = 12 * 36;
  const bh = rows * 36;
  const x0 = 150;
  const y0 = 70;
  const W = bw + 300;
  const H = bh + 150;
  const L = x0 - 20;
  const R = x0 + bw + 20;
  const top = y0 - 24;
  const bottom = y0 + bh + 44;
  const mid = x0 + bw / 2;
  const name = line?.game?.name ?? '';
  const alias = line?.game?.alias ?? 'sample';
  return (
    <Shell child title={C.swTitle} gameName={name}>
      <div className="doc doc-child sweater-page">
        <div className="row no-print"><h1>{C.swTitle}</h1><Button kind="primary" onClick={() => window.print()}>{C.swPrint}</Button><Link href="/">{C.navHome}</Link></div>
        {l.loading && !line ? <Calm loading /> : null}
        {l.err ? <Calm err={l.err} retry={l.reload} /> : null}
        {line ? (
          <figure className="card-sheet">
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={C.swCaption(name, dots.filter((d) => d.works).length, alias)}>
              <g fill="#fff" stroke="#000" strokeWidth="4" strokeLinejoin="round">
                <path d={`M${L} ${top}L${L - 110} ${top + 170}l50 30L${L} ${top + 120}z`} />
                <path d={`M${R} ${top}L${R + 110} ${top + 170}l-50 30L${R} ${top + 120}z`} />
                <path d={`M${L} ${top}H${R}V${bottom}H${L}z`} />
                <path d={`M${mid - 110} ${top - 36}h220v36h-220z`} />
                <path d={`M${L} ${bottom - 22}H${R}`} strokeDasharray="6 6" strokeWidth="2" />
              </g>
              <text x={mid} y={top - 11} textAnchor="middle" fontSize="20" fontWeight="700" fontFamily="ui-rounded, system-ui, sans-serif">{name}</text>
              {dots.map((d, i) => (
                <g key={d.id} transform={`translate(${x0 + (i % 12) * 36} ${y0 + Math.floor(i / 12) * 36})`}><StitchBlock d={d} print /></g>
              ))}
            </svg>
            <figcaption>
              <p><b>{C.swCaption(name, dots.filter((d) => d.works).length, alias)}</b></p>
              <p>{day(new Date().toISOString())}</p>
            </figcaption>
          </figure>
        ) : null}
      </div>
    </Shell>
  );
}
