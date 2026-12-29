// "Look inside" a dot: the sentence, when, how long, which path, the cost, what changed in plain words,
// the files that changed, and how the play-test checked it. A failed play-test is shown as failed.
import { useEffect, useRef, useState } from 'react';
import { get } from '../api';
import { C } from '../copy/child';
import { when } from '../lineState';
import { Button, Calm, Link, go, useLoad } from '../ui';

export interface Check { name: string; seen: string; ok: boolean | null }
export interface Brief { id: number; seq: number; sentence: string; works: boolean; createdAt: string; kind: string; color?: string; playable?: boolean }
export interface InsideData {
  dot: Brief & { path: string | null; msTotal: number; whereRan: string; save: string; holder: string };
  prev: Brief | null; pathLine: string; pathWhy: string; costLine: string; changed: string[];
  files: { path: string; change: string }[] | null;
  check: { works: boolean; headline: string; reason: string; checks: Check[]; extra: { name: string; seen: string }[] };
  steps: string[]; playable: boolean;
}

export function InsideBody({ id, others, full }: { id: number; others?: Brief[] | undefined; full?: boolean }) {
  const rec = useLoad(() => get<InsideData>(`/api/dot/${id}/inside`), [id]);
  const [other, setOther] = useState('');
  if (rec.loading && !rec.data) return <Calm loading />;
  if (!rec.data) return <Calm err={rec.err} retry={rec.reload} />;
  const d = rec.data;
  const pick = (others ?? []).filter((o) => o.id !== d.dot.id);
  return (
    <div className="inside-body">
      <dl className="inside-facts">
        <dt>{C.insideSaid}</dt><dd className="inside-said">{d.dot.sentence || C.start}</dd>
        <dt>{C.rowWhen}</dt><dd>{when(d.dot.createdAt)}. {C.insideTook((d.dot.msTotal / 1000).toFixed(1))}</dd>
        <dt>{C.insideHow}</dt><dd>{d.pathLine} {d.costLine}</dd>
      </dl>

      <h3>{C.insideChanged}</h3>
      {d.prev ? <p className="soft small">{C.insideSince(d.prev.seq)}</p> : null}
      <ul className="inside-changed">{d.changed.map((line) => <li key={line}>{line}</li>)}</ul>

      <h3>{C.insideCheck}</h3>
      <p className={d.check.works ? 'is-works' : 'is-broken'}><b>{d.check.headline}</b></p>
      <div className="table-wrap" tabIndex={0}>
        <table className="inside-checks">
          <thead><tr>{C.checkCols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
          <tbody>
            {d.check.checks.map((c) => (
              <tr key={c.name}><th scope="row">{c.name}</th><td>{c.seen}</td><td className={c.ok === false ? 'is-broken' : c.ok ? 'is-works' : 'soft'}><b>{c.ok === null ? C.checkNote : c.ok ? C.checkYes : C.checkNo}</b></td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.check.extra.length > 0 ? (
        <details><summary>{C.insideMore}</summary><dl className="kv">{d.check.extra.map((x) => <span key={x.name} className="kv-pair"><dt>{x.name}</dt><dd>{x.seen}</dd></span>)}</dl></details>
      ) : null}

      <h3>{C.insideFiles}</h3>
      {d.files === null ? <p className="soft">{C.insideFilesUnknown}</p> : d.files.length === 0 ? <p className="soft">{C.insideNoFiles}</p> : (
        <ul className="inside-files">{d.files.map((f) => <li key={f.path}><span className="mono wrap">{f.path}</span> <span className="soft">{C.fileChange[f.change] ?? f.change}</span></li>)}</ul>
      )}

      {d.steps.length > 0 ? <details><summary>{C.insideSteps}</summary><ol>{d.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></details> : null}

      {pick.length > 0 ? (
        <div className="inside-compare">
          <label htmlFor={`cmp-${id}`}>{C.insideCompare}</label>
          <div className="row">
            <select id={`cmp-${id}`} value={other} onChange={(e) => setOther(e.target.value)}>
              <option value="">{C.insidePick}</option>
              {pick.map((o) => <option key={o.id} value={o.id}>{C.cmpOption(o.seq, o.sentence || C.start, o.works)}</option>)}
            </select>
            <Button kind="primary" disabled={other === ''} onClick={() => { const o = pick.find((x) => String(x.id) === other); if (o) go(o.seq < d.dot.seq ? `/compare?a=${o.id}&b=${d.dot.id}` : `/compare?a=${d.dot.id}&b=${o.id}`); }}>{C.insideGo}</Button>
          </div>
        </div>
      ) : null}
      {full ? <p><Link href={`/dot/${d.dot.id}`}>{C.insideFull}</Link></p> : null}
    </div>
  );
}

/** The panel that opens beside the page. Escape or the button closes it; focus goes back to where it was. */
export function InsidePanel({ dot, others, onClose, full }: { dot: { id: number; seq: number }; others?: Brief[] | undefined; onClose(): void; full?: boolean }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    head.current?.focus();
    return () => { try { was?.focus(); } catch { /* it is gone */ } };
  }, [dot.id]);
  return (
    <aside className="inside" role="dialog" aria-labelledby="inside-h" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="inside-top">
        <h2 id="inside-h" tabIndex={-1} ref={head}>{C.insideHead(dot.seq)}</h2>
        <Button onClick={onClose}>{C.insideClose}</Button>
      </div>
      <InsideBody id={dot.id} others={others} full={full ?? false} />
    </aside>
  );
}
