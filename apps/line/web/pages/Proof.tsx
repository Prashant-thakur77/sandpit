// What we measured: tables from the Line's proof route, or from `proof.json` in the static copy, each with where it ran.
// Tables with data come first. What has not run is one short list at the bottom, one line for each table.
import { get } from '../api';
import { A } from '../copy/adult';
import { day } from '../lineState';
import { Badge, Calm, Shell, useLoad } from '../ui';

interface Section {
  id: string; key?: string; where?: string | null; whereLabel?: string | null; standInLine?: string; heading: string; sentence?: string;
  columns: string[]; rows: (string | number)[][]; counts?: Record<string, number>; source?: { files?: string[]; lines?: number };
  live?: boolean; liveTag?: string; notRun?: boolean; noData?: boolean; text?: string; waitsFor?: string; error?: string; collapsed?: boolean;
}
interface Owed { key: string; heading: string; text: string }
interface Proof { gitSha?: string | null; builtAt?: string | null; standInOnly?: boolean; banner?: string | null; controlsFailed?: string[]; sections: Section[]; notRun?: Owed[] }

function Rows({ s }: { s: Section }) {
  const table = (
    <div className="table-wrap" tabIndex={0}>
      <table>
        <thead><tr>{s.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>{s.rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => (ci === 0 ? <th key={ci} scope="row">{String(c)}</th> : <td key={ci}>{String(c)}</td>))}</tr>)}</tbody>
      </table>
    </div>
  );
  return s.collapsed ? <details><summary>{A.proofShowRows(s.rows.length)}</summary>{table}</details> : table;
}

/** `src` is where the tables are read from: the Line's route, or a file beside the app script. */
export function ProofPage({ src }: { src: string }) {
  const p = useLoad(() => get<Proof>(src), [src]);
  const all = Array.isArray(p.data?.sections) ? p.data.sections : [];
  // A section with no table to show is not drawn; what it is owed is in the list at the bottom.
  const sections = all.filter((s) => !s.noData && !s.notRun);
  const owed = Array.isArray(p.data?.notRun) ? p.data.notRun : [];
  const anchors = new Set<string>();
  const anchor = (s: Section, i: number): string => { const base = s.id || `t${i}`; const id = anchors.has(base) ? `${base}-${i}` : base; anchors.add(id); return id; };
  const ids = sections.map(anchor);
  const alias = (s: Section, id: string): string | null => { for (const k of ['hearing', 'memory']) if (id !== k && s.id.includes(k) && !ids.includes(k)) { ids.push(k); return k; } return null; };
  const failed = p.data?.controlsFailed ?? [];
  return (
    <Shell title={A.proofTitle}>
      <div className="doc">
        <h1>{A.proofTitle}</h1>
        <p>{A.proofOpen}</p>
        <p className="soft">{A.proofFrame}</p>
        {p.loading && !p.data ? <Calm loading /> : null}
        {p.err ? <p className="panel" role="alert">{A.proofError}</p> : null}
        {failed.length > 0 ? <p className="panel" role="alert">{A.proofControlsFailed(failed.join(', '))}</p> : null}
        {p.data?.standInOnly ? <p className="panel"><Badge>laptop stand-in</Badge> {A.proofStandInOnly}</p> : null}
        {sections.length > 0 || owed.length > 0 ? (
          <nav aria-label={A.proofContents} className="panel"><h2>{A.proofContents}</h2><ol>{sections.map((s, i) => <li key={ids[i]}><a href={`#${ids[i]}`}>{s.heading}</a>{s.where ? <span className="soft"> ({s.whereLabel ?? s.where}{s.live ? `, ${A.proofLive}` : ''})</span> : null}</li>)}{owed.length > 0 ? <li><a href="#not-run">{A.proofNotRunHead}</a> <span className="soft">({owed.length})</span></li> : null}</ol></nav>
        ) : null}
        {sections.map((s, i) => {
          const id = ids[i] ?? `t${i}`;
          const extra = alias(s, id);
          const files = (s.source?.files ?? []).join(', ');
          const c = s.counts;
          return (
            <section key={id} id={id} className="proof-sec">
              {extra ? <span id={extra} /> : null}
              <h2>{s.heading} {s.where ? <Badge>{s.whereLabel ?? s.where}</Badge> : null} {s.live ? <Badge>{A.proofLive}</Badge> : null}</h2>
              {s.sentence ? <p>{s.sentence}</p> : null}
              {s.standInLine || s.where?.includes('stand-in') ? <p className="soft">{s.standInLine ?? A.proofStandIn}</p> : null}
              {s.error ? <p className="panel" role="alert">{A.proofFileError}{files ? ` (${files})` : ''}</p>
                : s.rows.length === 0 ? <p className="panel">{A.proofNone}</p>
                : <Rows s={s} />}
              {!s.error && c && typeof c.notBroken === 'number' && typeof c.errored === 'number' ? <p className="soft small">{A.proofLeftOut(c.notBroken, c.errored)}</p> : null}
              {!s.error && files ? <p className="soft small">{A.proofSource(files, s.source?.lines ?? 0)}</p> : null}
            </section>
          );
        })}
        {owed.length > 0 ? (
          <section id="not-run" className="proof-sec proof-owed">
            <h2>{A.proofNotRunHead}</h2>
            <p>{A.proofNotRunOpen}</p>
            <ul>{owed.map((o) => <li key={o.key}><b>{o.heading}.</b> {o.text}</li>)}</ul>
          </section>
        ) : null}
        {p.data?.gitSha ? <p className="soft small">{A.proofFoot(String(p.data.gitSha).slice(0, 12), day(p.data.builtAt))}</p> : null}
      </div>
    </Shell>
  );
}
