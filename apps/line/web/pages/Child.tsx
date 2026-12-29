// The child's page: the opener, the game, talking and typing, the heard words, the steps and the line.
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api';
import type { DotView } from '../api';
import { DotLine } from '../components/DotLine';
import { Sandcastle, useCastle } from '../components/draw';
import { FolderPanel, GameFrame, SideBySide, MusicSwitch, TouchPad } from '../components/game';
import { GamesPanel } from '../components/games';
import { InsidePanel } from '../components/Inside';
import type { FrameHandle } from '../components/game';
import { HeardWords, HoldToTalk, ReceiptCard, ReviewCard, SentenceBox, Steps, micPossible } from '../components/talk';
import { C } from '../copy/child';
import { isWorking, lastWorkingBefore } from '../lineState';
import { useSession } from '../session';
import { Badge, Button, Calm, Chip, Shell, Tabs, WhereBadge, readStore, store, useApp } from '../ui';

export function ChildPage() {
  const s = useSession('me');
  const { look, calm, narrow, say: announce } = useApp();
  const [tab, setTab] = useState('game');
  const [mode, setMode] = useState<'hold' | 'tap'>(() => (readStore('sandpit.talk') === 'tap' ? 'tap' : 'hold'));
  const [micNote, setMicNote] = useState('');
  const [micGone, setMicGone] = useState(() => !micPossible());
  const [skipOffers, setSkipOffers] = useState<number[]>([]);
  const [known, setKnown] = useState<string[]>([]);
  const [inside, setInside] = useState<DotView | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const frame = useRef<FrameHandle>(null);
  const sides = useRef<{ keys(which: 'a' | 'b'): unknown[] }>(null);
  const line = s.line;
  const dots = line?.dots ?? [];
  const cur = dots.find((d) => d.isCurrent);
  const fallen = line?.fallen === true;
  const working = isWorking(line);
  const castle = useCastle(working, calm);
  const backTo = lastWorkingBefore(dots, cur, fallen);
  const offers = (line?.offers ?? []).filter((o) => !skipOffers.includes(o.parkedId));
  const offer = offers[0];
  const pair = line?.pair ?? null;
  const lastSaid = [...dots].reverse().find((d) => d.kind !== 'start' && d.sentence !== '')?.sentence;
  const opener = typeof line?.opener === 'string' ? line.opener : line?.opener?.text ?? (pair ? C.openerPair : lastSaid ? C.openerLast(lastSaid) : C.openerNone);
  const noGame = s.lineErr instanceof ApiError && s.lineErr.code === 'no-game';
  const showTalk = s.hearing && !micGone;

  // The sweater look says what happened in its own words.
  const prevCastle = useRef(castle);
  useEffect(() => {
    if (look === 'sweater' && prevCastle.current !== castle) { if (castle === 'falling') announce(C.undone); if (castle === 'rebuilding') announce(C.knitUp); }
    prevCastle.current = castle;
  }, [castle, look, announce]);

  const goDot = (d: DotView, keep: string[]): void => { void s.go(d, fallen && d.id === line?.current ? 'button' : d.isAhead ? 'forward' : 'pull', keep); };
  const goBack = (): void => { if (backTo) void s.go(backTo, 'button'); };
  const cover = s.moving ?? (fallen ? C.gameFell : cur && !cur.works ? C.gameBroken : undefined);

  return (
    <Shell child line={line} gameName={line?.game?.name ?? C.gameTitle} nameIsHeading badge={<WhereBadge where={line?.where} />} title={line?.game?.name} foot={C.footer}>
      <section className="opener" aria-label="Where we left off">
        <p>{opener}{s.speaking ? <span className="speaking"> {C.speaking}</span> : null}</p>
        <div className="row">
          {s.speaking ? <Button onClick={s.stopSpeaking}>{C.stop}</Button> : null}
          {s.blockedAudio ? <Button onClick={s.blockedAudio}>{C.play}</Button> : null}
          <Button aria-pressed={s.sound} onClick={() => s.setSound(!s.sound)}>{s.sound ? C.soundOn : C.soundOff}</Button>
        </div>
      </section>
      {s.lineErr && !line ? <Calm err={noGame ? undefined : s.lineErr} retry={() => { void s.refresh(); }} /> : null}
      {line?.consent === 'no' ? <p className="panel" role="status">Ask your grown-up to switch Sandpit on.</p> : null}

      <div className="main-grid">
        <div className="game-col">
          {offer ? (
            <SideBySide heading={C.offerHead} reloadKey={s.gameKey} a={{ title: C.offerNow, scope: 'me' }} b={{ title: C.offerIdea(offer.sentence), scope: 'me-b' }}>
              <p className="soft">{C.offerCount((line?.offers ?? []).indexOf(offer) + 1, (line?.offers ?? []).length)}</p>
              <div className="row">
                <Button kind="primary" disabled={s.busy} onClick={() => { void s.decideOffer(offer, 'keep'); }}>{C.offerKeep}</Button>
                <Button disabled={s.busy} onClick={() => { void s.decideOffer(offer, 'bin'); }}>{C.offerBin}</Button>
                <Button onClick={() => setSkipOffers((x) => [...x, offer.parkedId])}>{C.offerLater}</Button>
              </div>
            </SideBySide>
          ) : pair ? (
            <SideBySide ref={sides} heading={C.whichWay} reloadKey={s.gameKey} a={{ title: C.way1, scope: pair.mode === 'turns' ? 'me-a' : 'me', broken: dots.find((d) => d.id === pair.a)?.works === false }} b={{ title: C.way2, scope: 'me-b', broken: pair.b !== null && dots.find((d) => d.id === pair.b)?.works === false }} loadingB={pair.b === null ? 'Making another way' : undefined}>
              <div className="row">
                <Button kind="primary" disabled={s.busy} onClick={() => { void s.keepWay('a', sides.current?.keys('a')); }}>{C.keepWay1}</Button>
                <Button kind="primary" disabled={s.busy || pair.b === null} onClick={() => { void s.keepWay('b', sides.current?.keys('b')); }}>{C.keepWay2}</Button>
                <button type="button" className="linkish" onClick={() => { void s.keepWay('neither'); }}>{C.keepNeither}</button>
              </div>
            </SideBySide>
          ) : (
            <>
              <Tabs label="Game and folder" tabs={[{ id: 'game', label: C.tabGame }, { id: 'folder', label: C.tabFolder }]} active={tab} onPick={setTab} />
              <div id="panel-game" role="tabpanel" hidden={tab !== 'game'}>
                {line || !s.lineErr ? (
                  <GameFrame ref={frame} scope="me" reloadKey={s.gameKey} title={C.gameTitle} cover={cover} coverBusy={s.moving !== null}>
                    {!s.moving && !working && backTo ? <Button kind="primary" disabled={s.busy} onClick={goBack}>{fallen ? C.putBack : C.goBackWorked}</Button> : null}
                  </GameFrame>
                ) : null}
                <TouchPad onInput={(key, down) => frame.current?.send({ type: 'sandpit:input', key, down })} />
          <MusicSwitch onToggle={() => frame.current?.send({ type: 'sandpit:music' })} />
              </div>
              <div id="panel-folder" role="tabpanel" hidden={tab !== 'folder'}>
                {tab === 'folder' ? <FolderPanel scope="me" line={line} guest={false} reloadKey={s.gameKey} /> : null}
              </div>
            </>
          )}
        </div>

        <div className="talk-col">
          <div className="talk-dock">
            {showTalk ? (
              <HoldToTalk id="talk" mode={mode} onClip={(clip) => { void s.hearClip(clip); }} onNote={setMicNote} onRefused={() => { setMicGone(false); box.current?.focus(); }} busyLabel={s.hearState === 'sending' ? C.gotIt : s.hearState === 'held' ? C.oneMoment : undefined} />
            ) : null}
            <SentenceBox id={showTalk ? undefined : 'talk'} inputRef={box} label={C.boxLabel} placeholder={C.boxHint} busy={s.busy} note={s.note || micNote || undefined} onSay={(t) => { void s.say(t); }} />
          </div>
          {showTalk ? (
            <label className="tick talk-setting"><input type="checkbox" checked={mode === 'tap'} onChange={(e) => { const m = e.target.checked ? 'tap' : 'hold'; setMode(m); store('sandpit.talk', m); }} /> {C.tapSetting}</label>
          ) : (
            <p className="soft">{!s.hearing ? C.hearStandIn : C.noMic} {!s.hearing ? <Badge>{C.laptop}</Badge> : null}</p>
          )}
          {micNote === C.micRefused ? <details className="soft"><summary>{C.micHow}</summary><p>{C.micHowText}</p></details> : null}
          <HeardWords heard={s.heard} canFix onFixed={(w) => setKnown((k) => (k.includes(w) ? k : [...k, w]))} />
          {(s.heard?.keyterms.length ?? 0) + known.length > 0 ? (
            <details className="soft"><summary>{C.wordsKnown(new Set([...(s.heard?.keyterms ?? []), ...known]).size)}</summary><p>{C.wordsListen([...new Set([...(s.heard?.keyterms ?? []), ...known])].join(', '))}</p></details>
          ) : null}
          {s.error ? <p className="error panel" role="alert">{s.error}{!working && backTo ? <> <Button kind="primary" disabled={s.busy} onClick={goBack}>{C.goBackWorked}</Button></> : null}</p> : null}
          {s.status ? <p className="status" role="status">{s.status}</p> : null}
          {s.asked ? <Chip waiting>{C.waitingGrownUp}</Chip> : null}
          {offers.length === 0 && (line?.offers?.length ?? 0) > 0 ? <button type="button" className="chip" onClick={() => setSkipOffers([])}>{C.ideasLook(line?.offers?.length ?? 0)}</button> : null}
          {s.review ? <ReviewCard review={s.review} busy={s.busy} onPick={s.pick} onNone={s.closeReview} /> : null}
          {s.steps.length > 0 || s.streaming ? <Steps steps={s.steps} streaming={s.streaming} failed={s.error !== ''} narrow={narrow} /> : null}
        </div>

        <section className="line-row panel" id="line" aria-labelledby="line-h">
          <Sandcastle state={castle} look={look} />
          <div className="line-main">
            <h2 id="line-h">{C.lineHead}</h2>
            {!line ? (s.lineErr ? <p className="soft">{C.lineEmpty}</p> : <Calm loading />) : (
              <DotLine dots={dots} current={line.current} busy={s.busy} lit={s.lit} fallen={fallen} castle={castle} workSprite={line.game?.sprite} allowKeep verdictReason={line.verdict?.reason}
                onGo={goDot} onBusyPull={() => s.setStatus(C.waitPull)} onEdge={s.setStatus} onInside={setInside} />
            )}
            <p className="line-count" role="status">
              {s.moving ?? (line && cur ? C.lineCount(dots.length, cur.seq) : '')}
              {line && (line.ahead?.length ?? 0) > 0 && !s.moving ? ` ${C.lineLater(line.ahead?.length ?? 0)}` : ''}
              {look === 'sweater' && line && !s.moving ? ` ${castle === 'falling' ? C.undone : castle === 'rebuilding' ? C.knitUp : C.knitted(dots.length)}` : ''}
            </p>
          </div>
          {!working && backTo ? <Button kind="primary" className="line-back" disabled={s.busy} onClick={goBack}>{C.goBackWorked}</Button> : null}
          {cur && !inside ? <Button className="line-inside" onClick={() => setInside(cur)}>{C.lookInside}</Button> : null}
        </section>
        {s.receipt ? (
          <div className="receipt-row">
            <ReceiptCard receipt={s.receipt} seq={dots.find((d) => d.id === s.receipt?.toDot)?.seq} sentence={dots.find((d) => d.id === s.receipt?.toDot)?.sentence} byMemory={s.byMemory !== null} />
          </div>
        ) : null}
      </div>
      {line ? <GamesPanel busy={s.busy} onChanged={() => { location.assign('/'); }} /> : null}
      {inside ? <InsidePanel dot={inside} others={dots} onClose={() => setInside(null)} full /> : null}
    </Shell>
  );
}
