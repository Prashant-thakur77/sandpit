// What we measured: tables from `/api/proof`, each with where it ran. Until the route exists the page says so.
import { get } from '../api';
import { A } from '../copy/adult';
import { day } from '../lineState';
import { Badge, Calm, Shell, useLoad } from '../ui';
import { ApiError } from '../api';

interface Section { id: string; where?: string; heading: string; sentence?: string; columns: string[]; rows: (string | number)[][]; source?: { files?: string[]; lines?: number }; live?: boolean; notRun?: boolean }
interface Proof { gitSha?: string; builtAt?: string; standInOnly?: boolean; sections: Section[] }

export function ProofPage() {
  const p = useLoad(() => get<Proof>('/api/proof'), []);
  const sections = Array.isArray(p.data?.sections) ? p.data.sections : [];
  const anchors = new Set<string>();
  const anchor = (s: Section, i: number): string => { const base = s.id || `t${i}`; const id = anchors.has(base) ? `${base}-${i}` : base; anchors.add(id); return id; };
  const ids = sections.map(anchor);
  const alias = (s: Section, id: string): string | null => { for (const k of ['hearing', 'memory']) if (id !== k && s.id.includes(k) && !ids.includes(k)) { ids.push(k); return k; } return null; };
  const notReady = p.err instanceof ApiError && p.err.notReady;
  return (
    <Shell title={A.proofTitle}>
      <div className="doc">
        <h1>{A.proofTitle}</h1>
        <p>{A.proofOpen}</p>
        <p className="soft">{A.proofFrame}</p>
        {p.loading && !p.data ? <Calm loading /> : null}
        {p.err ? (notReady ? <p className="panel" role="status"><b>{A.notReady}</b> {A.notReadyLong}</p> : <p className="panel" role="alert">{A.proofError}</p>) : null}
        {p.data?.standInOnly ? <p className="panel"><Badge>laptop stand-in</Badge> {A.proofStandInOnly}</p> : null}
        {sections.length > 0 ? (
          <nav aria-label={A.proofContents} className="panel"><h2>{A.proofContents}</h2><ol>{sections.map((s, i) => <li key={ids[i]}><a href={`#${ids[i]}`}>{s.heading}</a>{s.where ? <span className="soft"> ({s.where})</span> : null}</li>)}</ol></nav>
        ) : null}
        {sections.map((s, i) => {
          const id = ids[i] ?? `t${i}`;
          const extra = alias(s, id);
          const files = (s.source?.files ?? []).join(', ');
          return (
            <section key={id} id={id} className="proof-sec">
              {extra ? <span id={extra} /> : null}
              <h2>{s.heading} {s.where ? <Badge>{s.where}</Badge> : null} {s.live ? <Badge>{A.proofLive}</Badge> : null}</h2>
              {s.sentence ? <p>{s.sentence}</p> : null}
              {s.where?.includes('stand-in') ? <p className="soft">{A.proofStandIn}</p> : null}
              {s.notRun || !s.rows?.length ? <p className="panel">{A.proofEmpty}{files ? ` ${A.proofWaits(files)}` : ''}</p> : (
                <div className="table-wrap" tabIndex={0}>
                  <table>
                    <thead><tr>{s.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                    <tbody>{s.rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => (ci === 0 ? <th key={ci} scope="row">{String(c)}</th> : <td key={ci}>{String(c)}</td>))}</tr>)}</tbody>
                  </table>
                </div>
              )}
              {!s.notRun && files ? <p className="soft small">{A.proofSource(files, s.source?.lines ?? 0)}</p> : null}
            </section>
          );
        })}
        {p.data?.gitSha ? <p className="soft small">{A.proofFoot(String(p.data.gitSha).slice(0, 12), day(p.data.builtAt))}</p> : null}
      </div>
    </Shell>
  );
}
