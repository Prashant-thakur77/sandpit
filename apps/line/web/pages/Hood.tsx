// "Under the hood": the machines and their saves, the gauge, the calls to partners, the last change as bars,
// the spend meter and the live feed. It reads; it never changes the game.
import { useEffect, useMemo, useRef, useState } from 'react';
import { get } from '../api';
import { A } from '../copy/adult';
import { C } from '../copy/child';
import { clock, groupOf, took, useFeed } from '../hood';
import type { HoodEvent, HoodView, Machine, Waterfall } from '../hood';
import { Badge, Button, Calm, Link, Shell } from '../ui';

const usd = (n: number | null | undefined): string => (typeof n === 'number' ? `${n.toFixed(3)} US dollars` : 'not measured');

function MachineCard({ m }: { m: Machine }) {
  return (
    <article className="hood-machine">
      <h3 className="mono wrap">{m.name}</h3>
      <p className="soft">{m.role}{m.working ? ` (${A.hoodWorking})` : ''}</p>
      <dl className="kv">
        <dt>{A.hoodRuns}</dt><dd>{m.where}</dd>
        <dt>{A.hoodState}</dt><dd>{m.awake}</dd>
        <dt>{A.hoodBoot}</dt><dd>{m.bootId ? m.bootId.slice(0, 16) : A.hoodBootNone}</dd>
      </dl>
      <p className={m.flags > 0 ? 'hood-flag' : 'soft'}><b>{m.flags > 0 ? A.hoodFlags(m.flags) : m.saves.length > 0 ? A.hoodAllPaired : A.hoodNoSaves}</b></p>
      {m.saves.length > 0 ? (
        <details open={m.flags > 0 || m.working}>
          <summary>{A.hoodSaves(m.saves.filter((s) => s.saveId !== null).length)}</summary>
          <div className="table-wrap hood-saves" tabIndex={0}>
            <table>
              <thead><tr>{A.hoodSaveCols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
              <tbody>
                {m.saves.map((s, i) => (
                  <tr key={`${s.saveId ?? 'none'}-${s.dotId ?? i}`} className={s.flag ? 'row-pick' : undefined}>
                    <th scope="row" className="mono">{s.saveId ?? '-'}</th>
                    <td>{s.seq !== null ? C.dotVersion(s.seq) : '-'}</td>
                    <td>{s.sentence}</td>
                    <td>{s.flag ? <b>{A.hoodFlag[s.flag] ?? s.flag}. </b> : null}{s.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </article>
  );
}

function Bars({ w }: { w: Waterfall }) {
  const total = Math.max(w.totalMs, 1);
  return (
    <div className="hood-bars">
      <p className="big-ish">"{w.sentence}"</p>
      <p>
        {w.path ? <><Badge>{A.hoodPath}: {w.path}</Badge> </> : null}
        <b className={w.works === false ? 'is-broken' : w.works ? 'is-works' : undefined}>{w.works === null ? A.hoodNoTest : w.works ? A.hoodPassed : A.hoodFailed}</b>
        {' '}{A.hoodTotal((w.totalMs / 1000).toFixed(1))}.
      </p>
      {w.why ? <p className="soft">{w.why}</p> : null}
      <ol className="bars" aria-label={A.hoodLast}>
        {w.bars.map((b, i) => (
          <li key={i} className={`bar-row${b.ok ? '' : ' bar-failed'}${b.slow ? ' bar-slow' : ''}`} title={b.text}>
            <span className="bar-name">{b.label}</span>
            <span className="bar-track" role="img" aria-label={A.hoodBarLabel(b.label, b.ms, b.startMs)}>
              <i style={{ left: `${Math.min(98, (b.startMs / total) * 100)}%`, width: `${Math.max(1.5, (b.ms / total) * 100)}%` }} />
            </span>
            <span className="bar-ms mono">{took(b.ms)}{b.ok ? '' : ` ${A.hoodFail}`}{b.slow ? ` ${A.hoodSlow}` : ''}</span>
          </li>
        ))}
      </ol>
      {w.dotId !== null ? <p><Link href={`/dot/${w.dotId}`}>{C.openDot}</Link></p> : null}
    </div>
  );
}

function Feed({ events, view }: { events: HoodEvent[]; view: HoodView | null }) {
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState<HoodEvent[]>([]);
  const [off, setOff] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const groups = view?.groups ?? {};
  const labels = view?.labels ?? {};
  const shownFrom = paused ? frozen : events;
  const waiting = paused ? events.filter((e) => e.id > (frozen.at(-1)?.id ?? 0)).length : 0;
  const rows = useMemo(() => shownFrom.filter((e) => !off.includes(groupOf(groups, e.kind)) && (!failed || !e.ok)).slice(-150).reverse(), [shownFrom, off, failed, groups]);
  return (
    <section className="panel" aria-labelledby="feed-h">
      <h2 id="feed-h">{A.hoodFeed}</h2>
      <p className="soft">{A.hoodFeedLead(view?.cap ?? 2000)}</p>
      <div className="row hood-filters">
        <Button kind={paused ? 'primary' : 'quiet'} aria-pressed={paused} onClick={() => { if (!paused) setFrozen(events); setPaused(!paused); }}>{paused ? A.hoodResume : A.hoodPause}</Button>
        {paused ? <span role="status"><b>{A.hoodWaiting(waiting)}</b></span> : null}
        <fieldset className="hood-show">
          <legend>{A.hoodFilter}</legend>
          {Object.keys(groups).map((g) => (
            <label key={g} className="tick"><input type="checkbox" checked={!off.includes(g)} onChange={(e) => setOff((o) => (e.target.checked ? o.filter((x) => x !== g) : [...o, g]))} /> {A.hoodGroups[g] ?? g}</label>
          ))}
          <label className="tick"><input type="checkbox" checked={failed} onChange={(e) => setFailed(e.target.checked)} /> {A.hoodFailedAlone}</label>
        </fieldset>
      </div>
      {rows.length === 0 ? <p className="soft">{A.hoodNoEvents}</p> : (
        <div className="table-wrap hood-feed" tabIndex={0}>
          <table>
            <thead><tr>{A.hoodFeedCols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className={e.ok ? undefined : 'feed-failed'}>
                  <td className="mono">{clock(e.at)}</td>
                  <th scope="row">{labels[e.kind] ?? e.kind}{e.ok ? '' : <span className="is-broken"> ({A.hoodFail})</span>}</th>
                  <td>{e.text}{e.dotId !== null && e.kind === 'dot' ? <> <Link href={`/dot/${e.dotId}`}>{C.openDot}</Link></> : null}</td>
                  <td className="mono">{took(e.ms)}</td>
                  <td className="mono">{e.sprite || A.hoodScope[e.scope] || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function HoodPage() {
  const feed = useFeed();
  const [view, setView] = useState<HoodView | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const lastSeen = feed.events.at(-1)?.id ?? 0;
  const asked = useRef(0);
  // The summary is read again a moment after something new is in the feed, and every ten seconds either way.
  useEffect(() => {
    let live = true;
    const load = (): void => {
      asked.current = Date.now();
      get<HoodView>('/api/hood').then((v) => { if (live) { setView(v); setErr(null); } }, (e: unknown) => { if (live) setErr(e); });
    };
    const soon = setTimeout(load, Date.now() - asked.current > 1200 ? 150 : 1200);
    const slow = setInterval(load, 10_000);
    return () => { live = false; clearTimeout(soon); clearInterval(slow); };
  }, [lastSeen]);

  const guest = view?.viewer === 'guest';
  const ops = view?.ops;
  const spend = view?.spend;
  return (
    <Shell title={A.hoodTitle} badge={view ? <Badge>{view.where.includes('stand-in') ? A.badgeStandIn : 'Sprites'}</Badge> : undefined}>
      <div className="doc doc-wide hood">
        <h1>{A.hoodTitle}</h1>
        <p>{guest ? A.hoodLeadGuest : A.hoodLead}</p>
        <div className="row">
          <Badge>{feed.mode === 'stream' ? A.hoodLive : A.hoodPolling}</Badge>
          <a className="btn btn-quiet" href="/api/hood/download" download="sandpit-what-happened.json">{A.hoodDownload}</a>
          <span className="soft small">{A.hoodDownloadNote}</span>
        </div>
        {!view ? (err ? <Calm adult err={err} /> : <Calm loading />) : (
          <>
            <div className="hood-grid">
              <section className="panel" aria-labelledby="mach-h">
                <h2 id="mach-h">{A.hoodMachines}</h2>
                <article className="hood-machine is-top">
                  <h3>{A.hoodLineName}</h3>
                  <p className="soft">{guest ? A.hoodLineRoleGuest : A.hoodLineRole}</p>
                  <dl className="kv">
                    <dt>{A.hoodRuns}</dt><dd>{view.line.whereLabel}</dd>
                    <dt>{A.hoodState}</dt><dd>{A.hoodUp(view.line.uptimeSeconds)}, version {view.line.version}</dd>
                  </dl>
                  <p className="soft">{A.hoodCounts(view.line.dots, view.line.events)}.{view.line.notebook ? ` ${A.hoodNotebook(view.line.notebook.words, view.line.notebook.orders, view.line.notebook.parked)}.` : ''}</p>
                </article>
                {view.machines.map((m) => <MachineCard key={m.name} m={m} />)}
              </section>
              <div className="hood-side">
                {ops ? (
                  <section className="panel" aria-labelledby="ops-h">
                    <h2 id="ops-h">{A.hoodOps}</h2>
                    <div className={`gauge gauge-${ops.level}`} role="meter" aria-valuemin={0} aria-valuemax={ops.platformLimit} aria-valuenow={ops.used} aria-label={A.hoodOps}>
                      <i style={{ width: `${Math.min(100, (ops.used / ops.platformLimit) * 100)}%` }} />
                      <b style={{ left: `${(ops.limit / ops.platformLimit) * 100}%` }} />
                    </div>
                    <p><b>{A.hoodOpsLine(ops.used, ops.limit, ops.platformLimit)}</b> {ops.text}</p>
                    <p className="soft">{ops.queued > 0 ? `${A.hoodOpsQueued(ops.queued)} ` : ''}{A.hoodOpsWaited(ops.waited, (ops.waitedMs / 1000).toFixed(1))}</p>
                  </section>
                ) : null}
                <section className="panel" aria-labelledby="calls-h">
                  <h2 id="calls-h">{A.hoodCalls}</h2>
                  {view.calls.length === 0 ? <p className="soft">{A.hoodNoCalls}</p> : (
                    <div className="table-wrap hood-calls" tabIndex={0}>
                      <table>
                        <thead><tr>{A.hoodCallCols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                        <tbody>
                          {view.calls.map((c) => (
                            <tr key={c.provider}><th scope="row">{c.provider}</th><td>{c.calls}</td><td className={c.failures > 0 ? 'is-broken' : undefined}>{c.failures}</td><td className="mono">{took(c.medianMs)}</td><td>{A.hoodStandIn[c.standIn] ?? c.standIn}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
                {spend ? (
                  <section className="panel" aria-labelledby="spend-h">
                    <h2 id="spend-h">{A.hoodSpend}</h2>
                    <p>{A.hoodSpendPer(spend.perChange.turns, spend.perChange.seconds, spend.perChange.usd)}</p>
                    {spend.left ? <p><b>{A.hoodSpendGuest(spend.left.changes, spend.left.wrecks)}</b></p> : null}
                    {spend.last ? <p>{A.hoodSpendLast(spend.last.cost ? (spend.last.cost.turns === 0 ? 'no model was asked, so it cost nothing.' : `${spend.last.cost.turns} model turns, ${usd(spend.last.cost.usd)}.`) : 'no cost was kept.')}</p> : null}
                    {typeof spend.totalUsd === 'number' ? (
                      <dl className="kv">
                        <dt>{A.hoodSpendRows[0]}</dt><dd>{usd(spend.todayUsd)}</dd>
                        <dt>{A.hoodSpendRows[1]}</dt><dd>{usd(spend.totalUsd)}</dd>
                        <dt>{A.hoodSpendRows[2]}</dt><dd>{usd(spend.guestUsd)}</dd>
                      </dl>
                    ) : null}
                    <p className="soft small">{A.hoodEstimate}</p>
                  </section>
                ) : null}
              </div>
            </div>
            <section className="panel" aria-labelledby="last-h">
              <h2 id="last-h">{A.hoodLast}</h2>
              {view.waterfall ? <Bars w={view.waterfall} /> : <p className="soft">{A.hoodNoLast}</p>}
            </section>
          </>
        )}
        <Feed events={feed.events} view={view} />
      </div>
    </Shell>
  );
}
