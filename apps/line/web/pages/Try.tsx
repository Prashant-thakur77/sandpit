// The guest sandpit: a sample cat game on a guest computer, the red button, the git twin and the terminal pane.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, childText, get, post } from '../api';
import type { DotView, Left, Verdict } from '../api';
import { DotLine } from '../components/DotLine';
import { InsidePanel } from '../components/Inside';
import { Sandcastle, useCastle } from '../components/draw';
import { FolderPanel, GameFrame, MusicSwitch, TouchPad } from '../components/game';
import type { FrameHandle } from '../components/game';
import { MemoryTab, TerminalPane, WreckButton } from '../components/guest';
import type { Listings } from '../components/guest';
import { HeardWords, HoldToTalk, ReceiptCard, ReviewCard, SentenceBox, Steps, micPossible } from '../components/talk';
import { A } from '../copy/adult';
import { C } from '../copy/child';
import { isWorking, lastWorkingBefore } from '../lineState';
import { useSession } from '../session';
import { NO_NOTE, noteAfterLine, noteAfterMove, tryIntro } from '../tryState';
import type { GuestWhere, WreckNote } from '../tryState';
import { Badge, Button, Calm, Link, Shell, Tabs, useApp } from '../ui';
import { ReplayPlayer } from './Replay';

interface TryStart { visitorId: string; fork: string; live?: boolean; state?: string; queue?: { place: number; aboutSeconds: number }; left?: Left; why?: string; counts?: { live: number; recording: number } }
interface WreckResult { wreck: string; terminal: { mine: { before: string; after: string }; twin: { before: string; after: string } | null }; verdict: { mine: Verdict; twin: Verdict | null }; twinBusy?: boolean; left?: Left }
type Phase = 'start' | 'loading' | 'queue' | 'session' | 'ended' | 'recording' | 'error';

function ssGet(): string | null { try { return sessionStorage.getItem('sandpit.visit'); } catch { return null; } }
function ssSet(v: string | null): void { try { if (v) sessionStorage.setItem('sandpit.visit', v); else sessionStorage.removeItem('sandpit.visit'); } catch { /* private mode */ } }

export function TryPage() {
  const { look, calm, narrow } = useApp();
  const [phase, setPhase] = useState<Phase>('start');
  const [start, setStart] = useState<TryStart | null>(null);
  const [startErr, setStartErr] = useState<unknown>(null);
  const [scope, setScope] = useState<string | null>(null);
  const s = useSession(phase === 'session' ? scope : null);
  const [tab, setTab] = useState('heard');
  const [inside, setInside] = useState<DotView | null>(null);
  const [left, setLeft] = useState<Left | null>(null);
  const [mine, setMine] = useState<Listings>({});
  const [twin, setTwin] = useState<Listings | null>(null);
  const [wreckState, setWreckState] = useState<'idle' | 'running' | 'used'>('idle');
  const [wreckNote, setWreckNote] = useState<WreckNote>(NO_NOTE);
  const [twinNote, setTwinNote] = useState('');
  const [twinBroken, setTwinBroken] = useState(false);
  const [twinOut, setTwinOut] = useState('');
  const [twinKey, setTwinKey] = useState(0);
  const [gitBusy, setGitBusy] = useState(false);
  const [mic, setMic] = useState<'off' | 'ask' | 'on' | 'no'>('off');
  const [micNote, setMicNote] = useState('');
  const [done, setDone] = useState({ change: false, wreck: false, back: false, memory: false, folder: false });
  const [tally, setTally] = useState({ changes: 0, wrecks: 0, backs: 0, longest: 0 });
  const frame = useRef<FrameHandle>(null);
  const firstCount = useRef<number | null>(null);
  const wrecked = useRef(false);
  const line = s.line;
  const dots = line?.dots ?? [];
  const cur = dots.find((d) => d.isCurrent);
  const fallen = line?.fallen === true;
  const working = isWorking(line);
  const castle = useCastle(working, calm);
  const backTo = lastWorkingBefore(dots, cur, fallen);
  // Where the guest machines are is asked before the visit starts, so the start screen says the right thing.
  const [where, setWhere] = useState<GuestWhere>(null);
  useEffect(() => { get<{ state?: string }>('/api/try/state').then((r) => { if (r.state === 'live' || r.state === 'recording' || r.state === 'stand-in') setWhere(r.state); }, () => {}); }, []);
  const state: GuestWhere = start?.state === 'live' || start?.state === 'recording' || start?.state === 'stand-in' ? start.state : start ? (start.live ? 'live' : 'recording') : where;
  const intro = tryIntro(state);
  const badge = intro.badge;

  const begin = useCallback(async (visitorId?: string): Promise<void> => {
    setStartErr(null);
    try {
      const t = await post<TryStart>('/api/try/start', visitorId ? { visitorId } : {});
      setStart(t);
      if (t.fork !== '') { ssSet(t.visitorId); setScope(t.visitorId); setLeft(t.left ?? null); setPhase('session'); }
      else if (t.queue) { ssSet(t.visitorId); setScope(t.visitorId); setPhase('queue'); }
      else { ssSet(null); setPhase('recording'); }
    } catch (err) { ssSet(null); setStartErr(err); setPhase('error'); }
  }, []);

  // A visit that is still open carries on after a reload.
  useEffect(() => { const id = ssGet(); if (id) { setPhase('loading'); void begin(id); } }, [begin]);
  useEffect(() => {
    if (phase !== 'queue' || !scope) return;
    const t = setInterval(() => { void begin(scope); }, 5000);
    return () => clearInterval(t);
  }, [phase, scope, begin]);

  const readTerminal = useCallback(async (slot: 'now' | 'back'): Promise<void> => {
    if (!scope) return;
    try {
      const t = await get<{ mine: string; twin: string | null }>(`/api/terminal?scope=${scope}`);
      setMine((m) => ({ ...m, [slot]: t.mine }));
      if (t.twin !== null) setTwin((m) => ({ ...(m ?? {}), [slot]: t.twin ?? '' }));
    } catch { /* the pane keeps what it has */ }
  }, [scope]);
  useEffect(() => { if (phase === 'session') void readTerminal('now'); }, [phase, readTerminal]);

  // The budget and the checklist follow the line.
  useEffect(() => { if (line?.left) setLeft(line.left); }, [line?.left]);
  useEffect(() => {
    if (!line) return;
    if (firstCount.current === null) firstCount.current = dots.length;
    else if (dots.length > firstCount.current) { setDone((d) => (d.change ? d : { ...d, change: true })); setTally((t) => ({ ...t, changes: dots.length - (firstCount.current ?? 0) })); }
  }, [line, dots.length]);
  useEffect(() => {
    const r = s.receipt;
    if (!r) return;
    const secs = r.seconds ?? (r.ms ?? 0) / 1000;
    setTally((t) => ({ ...t, backs: t.backs + 1, longest: Math.max(t.longest, secs) }));
    const was = wrecked.current;
    setDone((d) => ({ ...d, back: d.back || was, memory: d.memory || r.how === 'memory' }));
    // A go-back that plays again clears the line that said the game is broken, however the move was made.
    setWreckNote((n) => noteAfterMove(n, r.verdict?.works !== false));
    if (was) {
      const term = s.lastTerminal as { mine?: { afterBack?: string }; twin?: { afterBack?: string } } | null;
      if (term?.mine?.afterBack) { setMine((m) => ({ ...m, back: term.mine?.afterBack })); if (term.twin?.afterBack) setTwin((m) => ({ ...(m ?? {}), back: term.twin?.afterBack })); }
      else void readTerminal('back');
      if (r.verdict?.works) s.setStatus(A.recovered); else s.setError(A.restoreFailed);
      if (r.twin) { setTwinNote(r.twin.verdict?.works ? A.gitYes : A.gitNo); setTwinOut(`$ ${r.twin.commands ?? ''}\n${r.twin.output ?? ''}`); setTwinBroken(!r.twin.verdict?.works); setTwinKey((k) => k + 1); }
      wrecked.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.receipt]);
  // The same when the line, read again, says the game is no longer fallen.
  useEffect(() => { setWreckNote((n) => noteAfterLine(n, { loaded: line !== null, working, wrecking: wreckState === 'running' })); }, [line, working, wreckState]);
  useEffect(() => { if (tab === 'folder') setDone((d) => (d.folder ? d : { ...d, folder: true })); }, [tab]);

  // The clock runs down on the page; the server decides when the visit is over.
  useEffect(() => {
    if (phase !== 'session') return;
    const t = setInterval(() => setLeft((l) => (l ? { ...l, seconds: Math.max(0, l.seconds - 1) } : l)), 1000);
    return () => clearInterval(t);
  }, [phase]);
  useEffect(() => { if (phase === 'session' && left && left.seconds <= 0) { ssSet(null); setPhase('ended'); } }, [left, phase]);
  useEffect(() => { if (phase === 'session' && s.lineErr instanceof ApiError && s.lineErr.status === 403) { ssSet(null); setPhase('ended'); } }, [s.lineErr, phase]);

  const wreck = async (id: string): Promise<void> => {
    if (!scope || s.busy) return;
    setWreckState('running'); setWreckNote(NO_NOTE); setTwinNote(''); setTwinOut('');
    // The button stays busy until the line has been read again, so the note is judged against the line after the wreck.
    let next: 'idle' | 'used' = 'idle';
    try {
      const r = await post<WreckResult>('/api/wreck', { scope, wreck: id });
      setMine({ before: r.terminal.mine.before, after: r.terminal.mine.after });
      setTwin(r.terminal.twin ? { before: r.terminal.twin.before, after: r.terminal.twin.after } : null);
      if (r.left) setLeft(r.left);
      const broke = !r.verdict.mine.works;
      wrecked.current = broke;
      setWreckNote(broke ? { text: `${A.wrecked} ${A.wreckHint}`, broke: true } : { text: A.notBroken, broke: false });
      setTwinBroken(r.verdict.twin ? !r.verdict.twin.works : false);
      setTwinNote(r.twinBusy || !r.verdict.twin ? A.twinBusy : r.verdict.twin.works ? '' : A.wrecked);
      setDone((d) => ({ ...d, wreck: true }));
      setTally((t) => ({ ...t, wrecks: t.wrecks + 1 }));
      next = r.left && r.left.wrecks <= 0 ? 'used' : 'idle';
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      setWreckNote({ text: childText(err), broke: false });
      next = e?.status === 429 || e?.code === 'budget' ? 'used' : 'idle';
    } finally {
      await s.refresh(true);
      setWreckState(next);
      setTwinKey((k) => k + 1);
      frame.current?.send({ type: 'sandpit:reset' });
    }
  };
  const tryGit = async (): Promise<void> => {
    if (!scope || gitBusy) return;
    setGitBusy(true);
    try {
      const r = await post<{ commands: string; output: string; verdict?: Verdict; terminal?: string; childText?: string }>('/api/twin/recover', { scope });
      setTwinOut(`$ ${r.commands}\n${r.output}`);
      setTwinNote(r.childText ?? (r.verdict?.works ? A.gitYes : A.gitNo));
      setTwinBroken(!r.verdict?.works);
      if (r.terminal) setTwin((m) => ({ ...(m ?? {}), back: r.terminal }));
    } catch (err) { setTwinNote(childText(err)); } finally { setGitBusy(false); setTwinKey((k) => k + 1); }
  };
  const finish = async (): Promise<void> => {
    try { await post('/api/try/end', { visitorId: scope }); } catch { /* the visit ends by itself too */ }
    ssSet(null); setPhase('ended');
  };
  const again = (): void => { location.assign('/try'); };

  const steps = [phase !== 'start', done.change, done.wreck, done.back, done.memory, done.folder];
  const checklist = (
    <aside className="checklist panel" aria-labelledby="check-h">
      <h2 id="check-h">{A.stepsHead}</h2>
      <ol>
        {A.steps.map((t, i) => (
          <li key={t} className={steps[i] ? 'is-done' : ''}>
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22"><rect x="2" y="2" width="18" height="18" rx="4" fill="none" stroke="currentColor" strokeWidth="2" />{steps[i] ? <path d="M6 11l4 4 6-8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /> : null}</svg>
            <span>{t} <span className="sr">({steps[i] ? A.stepDone : A.stepTodo})</span></span>
          </li>
        ))}
      </ol>
    </aside>
  );
  const headBadge = <>{badge ? <Badge>{badge}</Badge> : null}{phase === 'session' ? <Badge>{A.sampleGame}</Badge> : null}</>;

  if (phase !== 'session') {
    return (
      <Shell title={A.tryHead} badge={headBadge}>
        <div className="doc try-start">
          <h1>{A.tryHead}</h1>
          {phase === 'start' || phase === 'loading' ? (
            <>
              {intro.lines.map((l) => <p key={l}>{l}</p>)}
              {intro.soft ? <p className="soft">{intro.soft}</p> : null}
              <Button kind="primary" className="btn-big" busy={phase === 'loading'} disabled={phase === 'loading'} onClick={() => { setPhase('loading'); void begin(); }}>{A.tryButton}</Button>
              {phase === 'loading' ? <p role="status">{A.tryLoading}</p> : null}
              {start?.counts ? <p className="soft">{A.visits(start.counts.live, start.counts.recording)}</p> : null}
            </>
          ) : null}
          {phase === 'queue' ? (
            <div role="status">
              <p>{A.queue(start?.queue?.place ?? 1, Math.max(1, Math.ceil((start?.queue?.aboutSeconds ?? 60) / 60)))}</p>
              <p><a href="/replay" target="_blank" rel="noreferrer">{A.watchWhileWait}</a></p>
            </div>
          ) : null}
          {phase === 'ended' ? (
            <>
              <p role="status"><b>{A.ended}</b></p>
              <p>{A.endedSum(tally.changes, tally.wrecks, tally.backs, tally.longest.toFixed(1))}</p>
              <p className="row"><Link href="/proof">{A.seeMeasured}</Link> <Link href="/replay">{A.watchRecording}</Link> <Button kind="primary" onClick={again}>{A.startAgain}</Button></p>
            </>
          ) : null}
          {phase === 'error' ? (
            startErr instanceof ApiError && (startErr.notReady || startErr.offline)
              ? <Calm err={startErr} adult retry={() => { setPhase('loading'); void begin(); }} />
              : <div role="alert"><p>{startErr instanceof ApiError && startErr.data.childText ? startErr.childText : A.tryError}</p><Button kind="primary" onClick={again}>{A.startAgain}</Button></div>
          ) : null}
          {phase === 'recording' ? (
            <>
              <p><Badge>{A.badgeRecording}</Badge> {A.recordingNote}</p>
              <p className="soft">{A.whyRecording[start?.why ?? 'none'] ?? A.whyRecording.none}</p>
              <ReplayPlayer />
            </>
          ) : null}
          {phase === 'start' || phase === 'loading' || phase === 'queue' ? checklist : null}
        </div>
      </Shell>
    );
  }

  const goDot = (d: DotView, keep: string[]): void => { void s.go(d, fallen && d.id === line?.current ? 'button' : d.isAhead ? 'forward' : 'pull', keep); };
  const noChanges = left !== null && left.changes <= 0;
  const cover = s.moving ?? (fallen || (cur && !cur.works) ? A.wrecked : undefined);
  return (
    <Shell title={A.tryHead} line={line} guest gameName={line?.game?.name ?? A.sampleGame} nameIsHeading badge={headBadge}>
      <div className="try-top">
        <p className="left" role="timer" aria-label={A.leftLabel}>{left ? A.left(left.changes, left.wrecks, left.seconds) : ''}</p>
        <Button onClick={() => { void finish(); }}>{A.done}</Button>
      </div>
      {s.lineErr && !line ? <Calm err={s.lineErr} adult retry={() => { void s.refresh(); }} /> : null}
      <div className="try-grid">
        <div className="try-mine">
          <h2 className="small-h">{A.termYours}</h2>
          <GameFrame ref={frame} scope={scope ?? ''} reloadKey={s.gameKey} title={C.gameTitle} cover={cover} coverBusy={s.moving !== null}>
            {!s.moving && !working ? <><p>{A.wreckHint}</p>{backTo ? <Button kind="primary" disabled={s.busy} onClick={() => { void s.go(backTo, 'button'); }}>{C.goBackWorked}</Button> : null}</> : null}
          </GameFrame>
          <TouchPad onInput={(key, down) => frame.current?.send({ type: 'sandpit:input', key, down })} />
          <MusicSwitch onToggle={() => frame.current?.send({ type: 'sandpit:music' })} />
          <SentenceBox id="talk" label={A.sayLabel} placeholder={A.sayPlaceholder} busy={s.busy || noChanges} note={noChanges ? `${A.goesUsed} ${A.stillBack}` : s.note || undefined} onSay={(t) => { void s.say(t); }} />
          {s.error ? <p className="error panel" role="alert">{s.error}</p> : null}
          {s.status ? <p className="status" role="status">{s.status}</p> : null}
          {s.review ? <ReviewCard review={s.review} busy={s.busy} onPick={s.pick} onNone={s.closeReview} /> : null}
          {s.steps.length > 0 || s.streaming ? <Steps steps={s.steps} streaming={s.streaming} failed={s.error !== ''} narrow={narrow} /> : null}
        </div>
        <div className="try-twin">
          <h2 className="small-h">{A.twinLabel}</h2>
          <GameFrame scope={`${scope ?? ''}-git`} reloadKey={s.gameKey * 1000 + twinKey} title={A.twinLabel} cover={twinBroken ? A.wrecked : undefined} />
          <div className="row">
            <Button busy={gitBusy} disabled={gitBusy || s.busy} onClick={() => { void tryGit(); }}>{A.tryGit}</Button>
            {twinNote ? <p role="status"><b>{twinNote}</b></p> : null}
          </div>
          {twinOut ? <pre className="twin-out" tabIndex={0}>{twinOut}</pre> : null}
          {checklist}
        </div>
      </div>

      <section className="line-row panel" id="line" aria-labelledby="line-h">
        <Sandcastle state={castle} look={look} />
        <div className="line-main">
          <h2 id="line-h">{C.lineHead}</h2>
          {!line ? <Calm loading /> : (
            <DotLine dots={dots} current={line.current} busy={s.busy} lit={s.lit} fallen={fallen} castle={castle} workSprite={line.game?.sprite} verdictReason={line.verdict?.reason}
              onGo={goDot} onBusyPull={() => s.setStatus(C.waitPull)} onEdge={s.setStatus} onInside={setInside} />
          )}
          <p className="line-count" role="status">{s.moving ?? (line && cur ? C.lineCount(dots.length, cur.seq) : '')}</p>
        </div>
        <div className="line-side">
          {!working && backTo ? <Button kind="primary" disabled={s.busy} onClick={() => { void s.go(backTo, 'button'); }}>{C.goBackWorked}</Button> : null}
          <WreckButton state={wreckState} onWreck={(id) => { void wreck(id); }} reason={A.wrecksUsed} />
          {wreckNote.text ? <p role="status"><b>{wreckNote.text}</b></p> : null}
        </div>
      </section>
      {s.receipt ? <ReceiptCard receipt={s.receipt} seq={dots.find((d) => d.id === s.receipt?.toDot)?.seq} sentence={dots.find((d) => d.id === s.receipt?.toDot)?.sentence} byMemory={s.byMemory !== null} /> : null}

      {inside ? <InsidePanel dot={inside} others={dots} onClose={() => setInside(null)} /> : null}
      <p><Link href="/hood">{A.hoodTitle}</Link>: {A.hoodLeadGuest}</p>

      <TerminalPane mine={mine} twin={twin} />

      <section className="panel try-tabs">
        <Tabs label="One click for each partner" tabs={[{ id: 'heard', label: A.tabHeard }, { id: 'memory', label: A.tabMemory }, { id: 'folder', label: A.tabFolder }]} active={tab} onPick={setTab} />
        <div id="panel-heard" role="tabpanel" hidden={tab !== 'heard'}>
          {!s.hearing ? <p>{C.hearStandIn} <Badge>{C.laptop}</Badge></p>
            : !micPossible() || mic === 'no' ? <p>{mic === 'no' ? A.sayLabel : C.noMic}</p>
            : mic === 'off' ? <Button onClick={() => setMic('ask')}>{A.micButton}</Button>
            : mic === 'ask' ? <div className="row" role="group" aria-label={A.micNotice}><b>{A.micNotice}</b><Button kind="primary" onClick={() => setMic('on')}>{A.micOkay}</Button><Button onClick={() => setMic('no')}>{A.micNo}</Button></div>
            : <><HoldToTalk mode="hold" onClip={(clip) => { void s.hearClip(clip); }} onNote={setMicNote} busyLabel={s.hearState === 'sending' ? C.gotIt : s.hearState === 'held' ? C.oneMoment : undefined} /><p className="soft">{A.micLine}</p>{micNote ? <p role="status">{micNote}</p> : null}</>}
          <HeardWords heard={s.heard} canFix={false} />
          {s.heard && !s.heard.typed && s.heard.keyterms.length > 0 ? <p>{A.keyterms} {s.heard.keyterms.map((k) => <span key={k} className="chip">{k}</span>)}</p> : null}
          {s.heard?.typed ? <p className="soft">{A.typedNote}</p> : null}
        </div>
        <div id="panel-memory" role="tabpanel" hidden={tab !== 'memory'}>
          {tab === 'memory' && scope ? <MemoryTab scope={scope} dots={dots} busy={s.busy} onSay={(t) => { void s.say(t); }} onLit={() => {}} /> : null}
        </div>
        <div id="panel-folder" role="tabpanel" hidden={tab !== 'folder'}>
          {tab === 'folder' && scope ? <FolderPanel scope={scope} line={line} guest reloadKey={s.gameKey} onSample={noChanges ? undefined : () => { void s.say('use the sample drawing', { as: 'drawing' }); }} /> : null}
        </div>
      </section>
    </Shell>
  );
}
