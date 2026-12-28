// The grown-up page: the setup steps, signing in, and every card. Plain adult words.
import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ApiError, GROWN, get, post } from '../api';
import { A } from '../copy/adult';
import { day } from '../lineState';
import { Badge, Button, Calm, Link, Shell, useLoad } from '../ui';

type Row = Record<string, unknown>;
interface State {
  setup?: string; signedIn?: boolean; alias?: string; standIn?: boolean; waiting?: Row[]; watch?: { on: boolean; url: string | null; approvalId?: number };
  consent?: { decision?: string; at?: string }; sites?: { allowed?: string[]; requests?: Row[] }; spend?: { days?: Row[]; lastChangeUsd?: number; limits?: Record<string, number> };
  connections?: Record<string, string>; folder?: { mode?: string; needsReconnect?: boolean }; deleteChecklist?: Row[] | null; nights?: Row[]; making?: { steps?: string[]; failed?: boolean };
  control?: { mode?: string; lines?: string[]; rows?: Row[]; checkedAt?: string | null; attention?: boolean };
}
const s = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const payload = (r: Row): Row => { const p = r.payload; if (p && typeof p === 'object') return p as Row; try { return JSON.parse(String(p)) as Row; } catch { return {}; } };
const strong = (p: string): boolean => p.length <= 200 && (p.length >= 12 || p.trim().split(/\s+/u).filter((w) => /^[\p{L}\p{N}]{2,}$/u.test(w)).length >= 4);

function Consent() {
  const item = ([b, t]: [string, string]) => <li key={b}><b>{b}</b> {t}</li>;
  return (
    <div className="consent">
      <h3>{A.guConsentHead}</h3>
      <p>{A.guConsentIntro}</p>
      <ul>{A.guKeeps.map(item)}</ul>
      <p>{A.guHowLong}</p>
      <h3>{A.guNeverHead}</h3>
      <ul>{A.guNever.map(item)}</ul>
      <h3>{A.guWhoHead}</h3>
      <ul>{A.guWho.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

export function GrownUpsPage() {
  const st = useLoad(async (): Promise<State> => {
    try { return await get<State>('/api/grown-ups/state'); } catch (err) {
      if (err instanceof ApiError && err.status === 401) return { setup: 'done', signedIn: false, ...(err.data as State) };
      throw err;
    }
  }, []);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [current, setCurrent] = useState('');
  const [code, setCode] = useState(() => new URLSearchParams(location.search).get('setup') ?? '');
  const [ticks, setTicks] = useState({ guardian: false, agree: false });
  const [alias, setAlias] = useState('');
  const [locked, setLocked] = useState(0);
  const [copied, setCopied] = useState(false);
  const nb = useLoad(async () => (st.data?.signedIn ? get<{ words?: Row[]; orders?: Row[]; parked?: Row[] }>('/api/notebook') : null), [st.data?.signedIn]);
  useEffect(() => { if (locked <= 0) return; const t = setTimeout(() => setLocked((x) => x - 1), 1000); return () => clearTimeout(t); }, [locked]);

  const call = async (path: string, body: unknown, ok = A.guSaved): Promise<Row | null> => {
    setBusy(true); setNote('');
    try { const r = await post<Row>(path, body, GROWN); setNote(ok); st.reload(); return r; } catch (err) {
      const e = err instanceof ApiError ? err : null;
      if (e?.code === 'wrong') setNote(A.guWrong(Number(e.data.triesLeft ?? 0)));
      else if (e?.code === 'locked') { setLocked(Number(e.data.retrySeconds ?? 60)); setNote(''); }
      else if (e?.notReady) setNote(A.notReadyLong);
      else setNote(e && typeof e.data.childText === 'string' ? e.childText : typeof e?.data.message === 'string' ? e.data.message : A.pageError);
      return null;
    } finally { setBusy(false); }
  };
  const step = (name: string, extra: Row = {}, ok?: string) => call('/api/grown-ups/setup', { step: name, ...extra }, ok);
  const form = (fn: () => void) => (e: FormEvent) => { e.preventDefault(); if (!busy) fn(); };
  const d = st.data;
  const card = (h: string, body: ReactNode, id?: string) => <section className="panel card" id={id} key={h}><h2>{h}</h2>{body}</section>;
  const passFields = (label: string) => (
    <>
      <label htmlFor="gu-pass">{label}</label>
      <input id="gu-pass" type="password" autoComplete="new-password" value={pass} maxLength={200} onChange={(e) => setPass(e.target.value)} aria-describedby="gu-help" />
      <p id="gu-help" className="soft">{A.guChooseHelp} {pass !== '' ? <b>{strong(pass) ? A.guRuleMet : A.guShort}</b> : null}</p>
      <label htmlFor="gu-again">{A.guAgain}</label>
      <input id="gu-again" type="password" autoComplete="new-password" value={again} maxLength={200} onChange={(e) => setAgain(e.target.value)} />
      {again !== '' && again !== pass ? <p role="status">{A.guNoMatch}</p> : null}
    </>
  );

  let body: ReactNode = null;
  if (st.loading && !d) body = <Calm loading />;
  else if (st.err) body = <Calm err={st.err} adult retry={st.reload} />;
  else if (d && d.setup && d.setup !== 'done') {
    const conn = d.connections ?? {};
    body = (
      <section className="panel card wizard">
        {d.setup === 'code' ? (
          <form onSubmit={form(() => { void step('code', { code }, '').then((r) => { if (!r) setNote((n) => n || A.guCodeBad); }); })}>
            <h2>{A.guCode}</h2>
            <label htmlFor="gu-code">{A.guCodeLabel}</label>
            <input id="gu-code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" />
            <Button kind="primary" type="submit" busy={busy}>{A.guCarryOn}</Button>
          </form>
        ) : d.setup === 'passphrase' ? (
          <form onSubmit={form(() => { if (!strong(pass)) setNote(A.guShort); else if (pass !== again) setNote(A.guNoMatch); else void step('passphrase', { passphrase: pass, again }, '').then(() => { setPass(''); setAgain(''); }); })}>
            <h2>{A.guChoose}</h2>
            {passFields(A.guPass)}
            <Button kind="primary" type="submit" busy={busy}>{A.guCarryOn}</Button>
          </form>
        ) : d.setup === 'connections' ? (
          <>
            <h2>{A.guConnected}</h2>
            <ul className="plain-list">
              {Object.entries(A.guConn).map(([k, [name, means]]) => <li key={k}><b>{name}:</b> {conn[k] === 'connected' ? A.guYes : <>{A.guNo}. <span className="soft">{means}</span></>}</li>)}
            </ul>
            {d.alias ? <p>{A.guAlias(d.alias)}</p> : null}
            <Button kind="primary" busy={busy} onClick={() => { void step('connections', {}, ''); }}>{A.guCarryOn}</Button>
          </>
        ) : d.setup === 'consent' ? (
          <form onSubmit={form(() => { void step('consent', { guardian: true, agree: true }, ''); })}>
            <Consent />
            <label className="tick"><input type="checkbox" checked={ticks.guardian} onChange={(e) => setTicks((t) => ({ ...t, guardian: e.target.checked }))} /> {A.guTick1}</label>
            <label className="tick"><input type="checkbox" checked={ticks.agree} onChange={(e) => setTicks((t) => ({ ...t, agree: e.target.checked }))} /> {A.guTick2}</label>
            <Button kind="primary" type="submit" busy={busy} disabled={!ticks.guardian || !ticks.agree} aria-describedby="gu-tickwhy">{A.guAgree}</Button>
            <p id="gu-tickwhy" className="soft">{!ticks.guardian || !ticks.agree ? 'Tick both boxes to carry on.' : ''}</p>
          </form>
        ) : d.setup === 'making' ? (
          <>
            <h2>{A.guMaking}</h2>
            <ol>{(d.making?.steps ?? []).map((x) => <li key={x}>{x}</li>)}</ol>
            {d.making?.failed ? <p role="alert">{A.guMakingFail}</p> : null}
            <Button kind="primary" busy={busy} onClick={() => { void step('making', {}, ''); }}>{d.making?.failed ? A.tryAgain : A.guCarryOn}</Button>
          </>
        ) : null}
      </section>
    );
  } else if (d && !d.signedIn) {
    body = (
      <section className="panel card">
        <form onSubmit={form(() => { void call('/api/grown-ups/login', { passphrase: pass }, '').then((r) => { if (r) setPass(''); }); })}>
          <label htmlFor="gu-login">{A.guPass}</label>
          <input id="gu-login" type="password" autoComplete="current-password" value={pass} maxLength={200} onChange={(e) => setPass(e.target.value)} disabled={locked > 0} />
          <Button kind="primary" type="submit" busy={busy} disabled={locked > 0}>{A.guSignIn}</Button>
          {locked > 0 ? <p role="alert">{A.guLocked(Math.ceil(locked / 60))}</p> : null}
        </form>
        <p className="soft">{A.guUnder}</p>
      </section>
    );
  } else if (d) {
    const waiting = d.waiting ?? [];
    const days = d.spend?.days ?? [];
    const checklist = d.deleteChecklist;
    body = (
      <>
        {d.standIn ? <p className="panel"><Badge>laptop stand-in</Badge> {A.guStandIn}</p> : null}
        {d.setup === 'done' && waiting.length === 0 && !d.consent ? <p className="panel"><b>{A.guReady}.</b> <Link href="/">{A.guOpenChild}</Link>. {A.guTell}</p> : null}
        {card(A.guWaiting, waiting.length === 0 ? <p>{A.guNothing}</p> : (
          <ul className="plain-list">{waiting.map((w) => {
            const p = payload(w); const id = Number(w.id); const site = w.kind === 'site';
            return (
              <li key={id} className="ask">
                <p><b>{site ? A.guAskSite(s(p.host)) : A.guAskWatch}</b> <span className="soft">{day(s(w.raisedAt))}</span></p>
                <p>{site ? A.guAskSiteIf : A.guAskWatchIf(s(p.gameName) || 'the game', s(p.alias) || d.alias || '')}</p>
                <div className="row">
                  <Button kind="primary" busy={busy} onClick={() => { void call('/api/grown-ups/decide', { approvalId: id, decision: 'yes' }); }}>{site ? A.guYesSite : A.guYesWatch}</Button>
                  <Button busy={busy} onClick={() => { void call('/api/grown-ups/decide', { approvalId: id, decision: 'no' }); }}>{A.no}</Button>
                </div>
              </li>
            );
          })}</ul>
        ), 'waiting')}
        {card(A.guWatch, d.watch?.on ? (
          <>
            <p>{A.guWatchOn}</p>
            {d.watch.url ? <p className="mono wrap">{d.watch.url}</p> : null}
            <div className="row">
              {d.watch.url ? <Button onClick={() => { void navigator.clipboard?.writeText(d.watch?.url ?? '').then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {}); }}>{copied ? A.copied : A.guCopy}</Button> : null}
              {d.watch.approvalId !== undefined ? <Button busy={busy} onClick={() => { void call('/api/grown-ups/decide', { approvalId: d.watch?.approvalId, decision: 'no' }); }}>{A.guOff}</Button> : null}
            </div>
          </>
        ) : (
          <><p>{A.guWatchOff}</p>{d.watch?.approvalId !== undefined ? <Button busy={busy} onClick={() => { void call('/api/grown-ups/decide', { approvalId: d.watch?.approvalId, decision: 'yes' }); }}>{A.guOnAgain}</Button> : null}</>
        ))}
        {card(A.guKeepsCard, (
          <>
            {d.consent?.decision === 'yes' ? <p>{A.guAgreed(day(d.consent.at))}</p> : null}
            <details><summary>{A.guConsentHead}</summary><Consent /></details>
            <p className="soft">{A.guVoice}</p>
            <Button busy={busy} onClick={() => { void step('withdraw-consent'); }}>{A.guTakeBack}</Button>
          </>
        ))}
        {card(A.guNotebook, (
          <>
            <p>{A.guNotebookLine}</p>
            {nb.err ? <Calm err={nb.err} adult /> : null}
            <ul className="plain-list">
              {(nb.data?.words ?? []).map((w) => <li key={s(w.word)} className="nb-line"><span className="nb-body">{s(w.word)}</span><Button busy={busy} onClick={() => { void step('remove-word', { word: s(w.word) }).then(() => nb.reload()); }}>{A.guRemove}</Button></li>)}
              {(nb.data?.orders ?? []).map((o) => <li key={`o${s(o.id)}`}>Rule: "{s(o.said)}"</li>)}
              {(nb.data?.parked ?? []).map((o) => <li key={`p${s(o.id)}`}>Idea: "{s(o.sentence)}" ({s(o.status)})</li>)}
            </ul>
            <p><Link href="/notebook">Open the Notebook page</Link> <Link href="/acts">Open the list of what Sandpit did by itself</Link></p>
          </>
        ))}
        {card(A.guSites, (
          <>
            <p>{A.guSitesLine}</p>
            <ul>{(d.sites?.allowed ?? []).map((x) => <li key={x}>{x}</li>)}</ul>
            {(d.sites?.requests ?? []).length ? <ul className="plain-list">{(d.sites?.requests ?? []).map((r) => <li key={s(r.id)}><span className="mono">{s(r.host)}</span>: {A.guSiteStatus[s(r.status)] ?? s(r.status)}{r.command ? <><br />{A.guSiteCommand} <code className="mono">{s(r.command)}</code></> : null}</li>)}</ul> : null}
          </>
        ))}
        {card(A.guSpend, (
          <>
            {days.length ? (
              <div className="table-wrap" tabIndex={0}><table>
                <thead><tr>{A.guSpendCols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                <tbody>{days.map((r) => <tr key={s(r.date)}><th scope="row">{s(r.date)}</th><td>{Number(r.childUsd ?? 0).toFixed(2)}</td><td>{Number(r.guestUsd ?? 0).toFixed(2)}</td><td>{s(r.changes)}</td></tr>)}</tbody>
              </table></div>
            ) : null}
            {d.spend?.lastChangeUsd !== undefined ? <p>{A.guSpendLast(d.spend.lastChangeUsd.toFixed(3))}</p> : null}
            {d.spend?.limits ? <p>Spend limits set at install: {Object.entries(d.spend.limits).map(([k, v]) => `${k} ${v}`).join(', ')}.</p> : null}
            <p className="soft">{A.guSpendLine}</p>
          </>
        ))}
        {card(A.guNight, (
          <>
            {(d.nights ?? []).length === 0 ? <p>{A.guNightNone}</p> : (
              <div className="table-wrap" tabIndex={0}><table>
                <thead><tr><th scope="col">Date</th><th scope="col">Job</th><th scope="col">Ran</th><th scope="col">What happened</th></tr></thead>
                <tbody>{(d.nights ?? []).map((n, i) => <tr key={i}><th scope="row">{s(n.date)}</th><td>{s(n.job)}</td><td>{n.ok ? 'yes' : 'failed'}</td><td>{s(n.what)}</td></tr>)}</tbody>
              </table></div>
            )}
            <Button busy={busy} onClick={() => { void step('run-night'); }}>{A.guNightRun}</Button>
          </>
        ))}
        {card(A.guControl, (
          <>
            {(d.control?.lines ?? []).map((text, i) => <p key={i} role={d.control?.attention && i > 0 ? 'status' : undefined}>{text}</p>)}
            {(d.control?.rows ?? []).length > 0 ? (
              <div className="table-wrap" tabIndex={0}><table>
                <thead><tr><th scope="col">Command</th><th scope="col">Form</th><th scope="col">State</th><th scope="col">Note</th></tr></thead>
                <tbody>{(d.control?.rows ?? []).map((r, i) => <tr key={i}><th scope="row">{s(r.name)}</th><td><code>{s(r.form)}</code></td><td>{s(r.state)}</td><td>{s(r.note)}</td></tr>)}</tbody>
              </table></div>
            ) : null}
            {d.control?.checkedAt ? <p className="soft">{A.guControlChecked(d.control.checkedAt)}</p> : null}
          </>
        ))}
        {card(A.guFolder, (
          <>
            <p>{d.connections?.folder === 'connected' ? A.guYes : A.guNo}. {A.guFolderModes[d.folder?.mode ?? ''] ?? ''}</p>
            <p>{A.guFolderDraw}</p>
            {d.folder?.needsReconnect ? <p role="alert">{A.guFolderReconnect}</p> : null}
          </>
        ))}
        {card(A.guDelete, (
          <>
            <p>{A.guDeleteLine}</p>
            <form onSubmit={form(() => { void call('/api/grown-ups/delete-all', { confirm: alias }, A.guDeleteDone).then((r) => { if (!r) setNote((n) => n || A.guDeleteFail); }); })}>
              <label htmlFor="gu-alias">{A.guDeleteType}</label>
              <input id="gu-alias" value={alias} onChange={(e) => setAlias(e.target.value)} autoComplete="off" />
              <Button kind="danger" type="submit" busy={busy} disabled={alias === '' || alias !== (d.alias ?? alias)}>{A.guDelete}</Button>
            </form>
            {checklist && checklist.length ? (
              <>
                <p>{A.guDeleteList}</p>
                <ul className="plain-list">{checklist.map((c, i) => <li key={i}><label className="tick"><input type="checkbox" checked={c.done === true} onChange={() => { void step('tick', { item: c.item ?? i }); }} /> {s(c.text)}</label></li>)}</ul>
              </>
            ) : null}
          </>
        ))}
        {card(A.guPassCard, (
          <>
            <form onSubmit={form(() => { if (!strong(pass)) setNote(A.guShort); else if (pass !== again) setNote(A.guNoMatch); else void step('change-passphrase', { current, passphrase: pass, again }).then((r) => { if (r) { setPass(''); setAgain(''); setCurrent(''); } }); })}>
              <h3>{A.guChange}</h3>
              <label htmlFor="gu-cur">{A.guCurrent}</label>
              <input id="gu-cur" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
              {passFields(A.guNew)}
              <Button type="submit" busy={busy}>{A.guChange}</Button>
            </form>
            <Button busy={busy} onClick={() => { void call('/api/grown-ups/logout', {}, ''); }}>{A.guSignOut}</Button>
          </>
        ))}
      </>
    );
  }
  return (
    <Shell title={A.guHead}>
      <div className="doc">
        <h1>{A.guHead}</h1>
        {note ? <p className="panel" role="status">{note}</p> : null}
        {body}
      </div>
    </Shell>
  );
}

/** The watch page: the game and the alias, and nothing else. */
export function WatchPage({ alias }: { alias: string }) {
  const [state, setState] = useState<'loading' | 'on' | 'off' | 'soon'>('loading');
  const src = `/watch/${encodeURIComponent(alias)}/game`;
  useEffect(() => {
    let live = true;
    fetch(src).then((r) => { if (live) setState(r.ok ? 'on' : r.status === 501 ? 'soon' : 'off'); }, () => { if (live) setState('off'); });
    return () => { live = false; };
  }, [src]);
  return (
    <div className="page page-adult watch">
      <main className="doc">
        <h1>{A.watchTitle('A game', alias)}</h1>
        {state === 'loading' ? <Calm loading /> : null}
        {state === 'on' ? <><p>{A.watchLine}</p><div className="game"><iframe title={A.watchTitle('A game', alias)} src={src} sandbox="allow-scripts" /></div></> : null}
        {state === 'off' ? <p className="panel">{A.watchOff}</p> : null}
        {state === 'soon' ? <p className="panel">{A.notReadyLong}</p> : null}
      </main>
    </div>
  );
}
