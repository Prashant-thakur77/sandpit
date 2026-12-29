// The Notebook, the acts page and the dot record.
import { useState } from 'react';
import type { ReactNode } from 'react';
import words from '../../../../packages/core/data/childwords.json';
import { ApiError, get, post } from '../api';
import type { DotView, LineView, Verdict } from '../api';
import { RankTable } from '../components/guest';
import { InsideBody } from '../components/Inside';
import { C } from '../copy/child';
import { day, when } from '../lineState';
import { Badge, Button, Calm, Link, Shell, WhereBadge, useLoad } from '../ui';

type Row = Record<string, unknown>;
const str = (r: Row, ...keys: string[]): string => { for (const k of keys) if (typeof r[k] === 'string') return r[k] as string; return ''; };
const num = (r: Row, ...keys: string[]): number | null => { for (const k of keys) if (typeof r[k] === 'number') return r[k] as number; return null; };
const list = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);

interface Notebook { sample?: boolean; games?: Row[]; words?: Row[]; habits?: Row[]; orders?: Row[]; parked?: Row[]; stays?: Row; hash?: string; notebookHash?: string }

export function NotebookPage() {
  const nb = useLoad(() => get<Notebook>('/api/notebook'), []);
  const [crossed, setCrossed] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState('');
  const cross = async (table: string, id: string | number, undo: boolean): Promise<void> => {
    try {
      await post('/api/notebook/cross', { table, id, ...(undo ? { undo: true } : {}) });
      setCrossed((c) => ({ ...c, [`${table}:${id}`]: !undo }));
      setNote('');
    } catch (err) { setNote(err instanceof ApiError ? err.childText : C.nbError); }
  };
  const line = (table: string, id: string | number, body: ReactNode, gone: boolean) => {
    const key = `${table}:${id}`;
    const isGone = crossed[key] ?? gone;
    return (
      <li key={key} className={`nb-line${isGone ? ' is-crossed' : ''}`}>
        <span className="nb-body">{body}</span>
        {nb.data?.sample ? null : <Button onClick={() => { void cross(table, id, isGone); }}>{isGone ? C.undo : C.cross}</Button>}
      </li>
    );
  };
  const d = nb.data;
  const tag = (source: string): string => (source === 'named' ? C.tagFixed : source === 'fixed' ? C.tagKit : C.tagSample);
  const section = (h: string, rows: ReactNode[], empty: string) => (
    <section className="panel"><h2>{h}</h2>{rows.length ? <ul className="plain-list">{rows}</ul> : <p className="soft">{empty}</p>}</section>
  );
  const stays = d?.stays;
  return (
    <Shell child title={C.nbTitle} foot={C.nbFoot}>
      <div className="doc doc-child">
        <h1>{C.nbTitle}</h1>
        <p>{C.nbSub}</p>
        {nb.loading && !d ? <Calm loading /> : null}
        {nb.err ? <Calm err={nb.err} retry={nb.reload} /> : null}
        {d ? (
          <>
            {d.sample ? <p className="panel"><Badge>{C.sample}</Badge> {C.nbSample}</p> : null}
            {note ? <p role="status" className="panel">{note}</p> : null}
            {section(C.nbGames, list(d.games).map((g) => line('games', num(g, 'id') ?? 0, <>{str(g, 'name')} <span className="soft">{num(g, 'dots') ?? 0} versions, {day(str(g, 'startedAt', 'created_at'))}</span></>, false)), C.nbNoGames)}
            {section(C.nbWords, list(d.words).map((w) => line('words', str(w, 'word'), <>{str(w, 'word')} <Badge>{tag(str(w, 'source'))}</Badge></>, str(w, 'crossedAt', 'crossed_at') !== '')), C.nbNoWords)}
            {section(C.nbHabits, list(d.habits).map((h) => line('habits', str(h, 'key'), <>{str(h, 'text')} {Array.isArray((h.refs as Row | undefined)?.dots) ? <span className="soft">{C.seeDots}: {((h.refs as Row).dots as number[]).slice(0, 8).map((id) => <Link key={id} href={`/dot/${id}`}> {id}</Link>)}</span> : null}</>, false)), C.nbNoHabits)}
            {section(C.nbOrders, list(d.orders).map((o) => line('orders', num(o, 'id') ?? 0, <>{C.orderLine(str(o, 'said'), num(o, 'used') ?? 0)}{str(o, 'meaning') ? <><br /><span className="soft">{str(o, 'meaning')}</span></> : null}</>, str(o, 'crossedAt', 'crossed_at') !== '')), C.nbNoOrders)}
            {section(C.nbIdeas, list(d.parked).map((p) => line('parked', num(p, 'id') ?? 0, <>{str(p, 'sentence')} <Badge>{C.ideaStatus[str(p, 'status')] ?? str(p, 'status')}</Badge></>, str(p, 'status') === 'crossed')), C.nbNoIdeas)}
            <section className="panel">
              <p>{C.staysA}</p>
              {stays ? <><p>{C.staysB(str(stays, 'before'), str(stays, 'after'), stays.same === true)}</p><p>{C.staysC(num(stays, 'pitNotebookFiles') ?? 0)}</p></> : (d.notebookHash ?? d.hash) ? <p className="soft mono">{d.notebookHash ?? d.hash}</p> : null}
            </section>
          </>
        ) : null}
      </div>
    </Shell>
  );
}

export function ActsPage() {
  const acts = useLoad(() => get<{ sample?: boolean; acts: Row[] }>('/api/acts'), []);
  const rows = list(acts.data?.acts);
  return (
    <Shell child title={C.actsTitle} foot={C.nbFoot}>
      <div className="doc doc-child">
        <h1>{C.actsTitle}</h1>
        <p>{C.actsSub}</p>
        {acts.loading && !acts.data ? <Calm loading /> : null}
        {acts.err ? <Calm err={acts.err} retry={acts.reload} /> : null}
        {acts.data?.sample ? <p className="panel"><Badge>{C.sample}</Badge> {C.nbSample}</p> : null}
        {acts.data && rows.length === 0 ? <p className="panel">{C.actsEmpty}</p> : null}
        <ul className="plain-list">
          {[...rows].reverse().map((a) => (
            <li key={num(a, 'id') ?? str(a, 'at')} className="panel act">
              <p><b>{str(a, 'text')}</b></p>
              <p>{str(a, 'because')}</p>
              <p className="soft">{when(str(a, 'at'))}{str(a, 'outcome') ? ` ${C.actOutcome[str(a, 'outcome')] ?? ''}` : ''} {num(a, 'dotId') !== null ? <Link href={`/dot/${num(a, 'dotId')}`}>{C.seeDots}</Link> : null}</p>
            </li>
          ))}
        </ul>
      </div>
    </Shell>
  );
}

const ERRORS = words.errors as { code: string; shown: string }[];
interface MemoryRecord { phrase?: string; cleaned?: string; used?: string; hits?: { dotId: number; fusedRank: number; ranks: { dense?: number; sparse?: number; keyword?: number } }[]; ranks?: { dense?: number; sparse?: number; keyword?: number }; fusedRank?: number; decision?: string | { kind?: string; why?: string }; others?: { dotId: number; fusedRank: number }[] }

export function DotPage({ id }: { id: string }) {
  const rec = useLoad(() => get<Row>(`/api/dot/${encodeURIComponent(id)}`), [id]);
  // The line gives the rank table its sentences; a guest or a missing line just leaves them out.
  const lineOf = useLoad(() => get<LineView>('/api/line?scope=me').catch(() => null), []);
  const lineDots = lineOf.data?.dots ?? [];
  const raw = rec.data;
  const d = (raw?.dot && typeof raw.dot === 'object' ? { ...(raw.dot as Row), ...raw } : raw) as (Row & Partial<DotView>) | null;
  const notFound = rec.err instanceof ApiError && rec.err.status === 404 && rec.err.code !== 'not-found';
  const body = (): ReactNode => {
    if (!d) return null;
    const verdict = (d.verdict ?? null) as Verdict | null;
    const save = (d.save ?? { checkpoint: d.checkpointId, holder: d.holderSprite ?? d.holder, scope: d.scope, where: d.whereRan }) as Row;
    const steps = Array.isArray(d.steps) ? (d.steps as string[]) : [];
    const moves = list(d.moves);
    const mem = (Array.isArray(d.memory) ? d.memory : d.memory ? [d.memory] : []).filter(Boolean) as MemoryRecord[];
    const filing = (d.folder ?? d.filing ?? null) as Row | null;
    const fv = (filing ? num(filing, 'version') : null) ?? num(d, 'folderVersion') ?? (raw?.dot ? num(raw.dot as Row, 'folderVersion') : null);
    const works = d.works === true || (d.works as unknown) === 1;
    const path = str(d, 'path');
    const ms = num(d, 'msTotal');
    const usd = num(d, 'usd');
    const reasonText = verdict && !verdict.works ? ERRORS.find((e) => e.code === verdict.reason)?.shown : undefined;
    return (
      <>
        <h1>{C.dotVersion(num(d, 'seq') ?? Number(id))}</h1>
        <p className="big">{C.dotSaid(str(d, 'sentence') || C.start)}</p>
        <p className="soft">{when(str(d, 'createdAt'))}</p>
        <p className={works ? 'is-works' : 'is-broken'}><b>{works ? C.dotWorks : C.dotBroken}</b>{reasonText ? ` ${reasonText}` : ''}</p>
        {d.kind === 'night' ? <p className="soft">{C.dotNight}</p> : null}
        <p>{path ? `${C.pathName[path] ?? path}. ` : ''}{ms !== null ? `${C.rowTook} ${(ms / 1000).toFixed(1)} seconds. ` : ''}{usd !== null && usd > 0 ? `Cost: ${usd.toFixed(3)} US dollars (estimate).` : ''}</p>
        <section className="panel"><h2>{C.lookInside}</h2><InsideBody id={Number(d.id ?? id)} others={lineDots} /></section>
        <section className="panel"><h2>{C.dotDid}</h2>{str(d, 'summary') ? <p>{str(d, 'summary')}</p> : null}{steps.length ? <ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol> : <p className="soft">No steps were kept for this one.</p>}</section>
        <section className="panel"><h2>{C.dotCheck}</h2>
          {verdict ? (
            <dl className="kv">
              <dt>Play-test said</dt><dd>{verdict.works ? 'works' : 'broken'} ({verdict.reason})</dd>
              <dt>Pixels moved</dt><dd>{verdict.movedPx ?? 0}</dd>
              <dt>State changes</dt><dd>{verdict.hashChanges ?? 0}</dd>
              <dt>Milliseconds</dt><dd>{verdict.ms ?? 0}</dd>
              <dt>Build checked</dt><dd>{verdict.checkedBuild ? 'yes' : 'no'}</dd>
            </dl>
          ) : <p className="soft">No check was kept.</p>}
        </section>
        <section className="panel"><h2>{C.dotSave}</h2>
          <p>{C.dotSaved(str(save, 'checkpoint') || 'none', str(save, 'holder'))} {str(save, 'scope') === 'files' ? C.dotFiles : C.dotWhole} <WhereBadge where={str(save, 'where')} /></p>
        </section>
        <section className="panel"><h2>{C.dotTimes}</h2>
          {moves.length === 0 ? <p className="soft">{C.dotNoMoves}</p> : (
            <div className="table-wrap" tabIndex={0}><table>
              <thead><tr><th scope="col">How</th><th scope="col">Seconds</th><th scope="col">{C.bootBefore}</th><th scope="col">{C.bootAfter}</th><th scope="col">Notebook</th></tr></thead>
              <tbody>{moves.map((m) => {
                const nbB = str(m, 'notebookBefore', 'notebookHashBefore'); const nbA = str(m, 'notebookAfter', 'notebookHashAfter', 'notebookHash');
                return <tr key={num(m, 'id') ?? str(m, 'at')}><th scope="row">{str(m, 'how')}</th><td>{((num(m, 'ms') ?? 0) / 1000).toFixed(1)}</td><td className="mono">{str(m, 'bootBefore').slice(0, 12)}</td><td className="mono">{str(m, 'bootAfter').slice(0, 12)}</td><td>{nbB && nbA ? (nbB === nbA ? 'same' : 'changed') : nbA ? nbA.slice(0, 15) : ''}</td></tr>;
              })}</tbody>
            </table></div>
          )}
        </section>
        <section className="panel"><h2>{C.dotMemory}</h2>
          {mem.length === 0 ? <p className="soft">{C.dotNoMemory}</p> : mem.map((m, i) => {
            const kind = typeof m.decision === 'string' ? m.decision : m.decision?.kind;
            const why = typeof m.decision === 'object' ? m.decision?.why : undefined;
            const hits = m.hits ?? (m.ranks ? [{ dotId: Number(d.id ?? id), fusedRank: m.fusedRank ?? 1, ranks: m.ranks }, ...(m.others ?? []).map((o) => ({ ...o, ranks: {} }))] : []);
            return (
              <div key={i}>
                <p>You said: "{m.phrase}". I looked for: "{m.cleaned}".{m.used ? ` Search used: ${m.used}.` : ''}</p>
                <p>{kind === 'jump' ? C.memReason.jump : why === 'one-way-only' ? C.memReason.one : C.memReason.review}</p>
                {hits.length ? <RankTable hits={hits} dots={lineDots} pick={Number(d.id ?? id)} /> : null}
              </div>
            );
          })}
        </section>
        <section className="panel"><h2>{C.dotFolder}</h2>
          {fv != null ? <p>{C.inFolder(fv)}{filing && num(filing, 'bytes') ? `, ${Math.round((num(filing, 'bytes') ?? 0) / 1024)} KB` : ''}{filing && num(filing, 'filedMs', 'ms') ? `, filed in ${((num(filing, 'filedMs', 'ms') ?? 0) / 1000).toFixed(1)} seconds` : ''}.</p> : <p className="soft">{C.notInFolder}</p>}
        </section>
        <nav className="row" aria-label="Nearby versions">
          {num(d, 'parentDot') !== null ? <span>{C.dotFrom}: <Link href={`/dot/${num(d, 'parentDot')}`}>{num(d, 'parentDot')}</Link></span> : null}
          {Array.isArray(d.next) && d.next.length ? <span>{C.dotTo}: {(d.next as number[]).map((n) => <Link key={n} href={`/dot/${n}`}> {n}</Link>)}</span> : null}
          <Link href="/">{C.navHome}</Link>
        </nav>
      </>
    );
  };
  return (
    <Shell child title={C.dotVersion(Number(id))}>
      <div className="doc doc-child">
        {!d ? <h1>{C.dotVersion(Number(id))}</h1> : null}
        {rec.loading && !d ? <Calm loading /> : null}
        {notFound ? <p className="panel">{C.dotNone} <Link href="/">{C.navHome}</Link></p> : rec.err ? <Calm err={rec.err} retry={rec.reload} /> : null}
        {body()}
      </div>
    </Shell>
  );
}
