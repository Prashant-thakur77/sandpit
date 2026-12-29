// The game frame, the touch pad, two games side by side, and the family folder panel.
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { get } from '../api';
import type { LineView } from '../api';
import { C } from '../copy/child';
import { day } from '../lineState';
import { Badge, Button, Calm, Link, useLoad } from '../ui';

export interface FrameHandle { send(message: Record<string, unknown>): void; keys(): unknown[] }
type Key = 'left' | 'right' | 'jump';
interface GameState { score: number; lives: number; won: boolean; lost: boolean }

export function GameFrame({ scope, reloadKey, title, cover, coverBusy, children, ref, onKeys, onGameState, src: fixedSrc }: {
  scope: string; reloadKey: number; title: string; cover?: string | null | undefined; coverBusy?: boolean; children?: ReactNode; ref?: Ref<FrameHandle>;
  onKeys?: (keys: { key: Key; down: boolean }[]) => void; onGameState?: (s: GameState) => void; src?: string | undefined;
}) {
  const [state, setState] = useState<'loading' | 'playing' | 'broken' | 'offline'>('loading');
  const [src, setSrc] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const keyLog = useRef<unknown[]>([]);
  const cbs = useRef({ onKeys, onGameState });
  cbs.current = { onKeys, onGameState };

  useImperativeHandle(ref, () => ({
    send: (m) => { try { frame.current?.contentWindow?.postMessage(m, location.origin); } catch { /* frame gone */ } },
    keys: () => keyLog.current.slice(-2000),
  }), []);

  useEffect(() => {
    let live = true;
    const url = fixedSrc ?? `/pit/${scope}/game/?t=${reloadKey}`;
    if (!src) setState('loading');
    fetch(url, { credentials: 'same-origin' }).then(async (r) => {
      if (!live) return;
      if (r.ok) { keyLog.current = []; setSrc(url); return; }
      let code = '';
      try { code = String(((await r.json()) as { error?: string }).error ?? ''); } catch { /* not JSON */ }
      setSrc(null);
      setState(code === 'not-built' || r.status === 503 && code !== 'pit-unreachable' ? 'broken' : 'offline');
    }, () => { if (live) { setSrc(null); setState('offline'); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, reloadKey, fixedSrc]);

  useEffect(() => {
    const on = (e: MessageEvent): void => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data as { type?: string; keys?: { key: Key; down: boolean }[] } & Partial<GameState> | null;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'sandpit:keys' && Array.isArray(d.keys)) { keyLog.current.push(...d.keys); cbs.current.onKeys?.(d.keys); }
      if (d.type === 'sandpit:state') cbs.current.onGameState?.({ score: Number(d.score ?? 0), lives: Number(d.lives ?? 0), won: d.won === true, lost: d.lost === true });
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);

  const onLoad = (): void => {
    setState('playing');
    // Escape inside the game gives focus back to the page.
    try { frame.current?.contentWindow?.addEventListener('keydown', (e) => { if (e.key === 'Escape') box.current?.focus(); }); } catch { /* other origin */ }
  };
  const text = cover ?? (state === 'loading' ? C.gameLoading : state === 'broken' ? C.gameBroken : state === 'offline' ? C.gameOffline : null);
  return (
    <div className="game" ref={box} tabIndex={-1}>
      {src ? <iframe ref={frame} title={title} src={src} onLoad={onLoad} sandbox="allow-scripts allow-same-origin" /> : null}
      {text !== null ? (
        <div className={`game-cover${coverBusy ? ' is-busy' : ''}`} role="status">
          <p>{text}</p>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** Turns the game's music on or off. The game keeps the setting; the M key in the game does the same. */
export function MusicSwitch({ onToggle }: { onToggle(): void }) {
  return (
    <p className="music-switch">
      <Button onClick={onToggle}>{C.musicSwitch}</Button> <span className="soft small">{C.musicHint}</span>
    </p>
  );
}

export function TouchPad({ onInput, always }: { onInput(key: Key, down: boolean): void; always?: boolean }) {
  const b = (key: Key, label: string, glyph: ReactNode) => (
    <button
      type="button" className="btn btn-quiet pad-btn" aria-label={label}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onInput(key, true); }}
      onPointerUp={() => onInput(key, false)} onPointerCancel={() => onInput(key, false)}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); onInput(key, true); } }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onInput(key, false); } }}
      onBlur={() => onInput(key, false)} onContextMenu={(e) => e.preventDefault()}
    >{glyph}</button>
  );
  const arrow = (d: string) => <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18"><path d={d} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  return (
    <div className={`pad${always ? ' pad-always' : ''}`} role="group" aria-label="Game buttons">
      {b('left', C.left, arrow('M12 3L5 9l7 6'))}
      {b('jump', C.jump, <span>{C.jump.toLowerCase()}</span>)}
      {b('right', C.right, arrow('M6 3l7 6-7 6'))}
    </div>
  );
}

export interface Side { title: string; scope: string; broken?: boolean; src?: string }

/** Two games with labels, one set of buttons for both, and a choice under them. */
export function SideBySide({ a, b, reloadKey, heading, loadingB, children, ref }: { a: Side; b: Side; reloadKey: number; heading: string; loadingB?: string | undefined; children?: ReactNode; ref?: Ref<{ keys(which: 'a' | 'b'): unknown[] }> }) {
  const fa = useRef<FrameHandle>(null);
  const fb = useRef<FrameHandle>(null);
  const [together, setTogether] = useState(true);
  const [sa, setSa] = useState<GameState | null>(null);
  const [sb, setSb] = useState<GameState | null>(null);
  useImperativeHandle(ref, () => ({ keys: (which) => (which === 'a' ? fa.current?.keys() : fb.current?.keys()) ?? [] }), []);
  const input = (key: Key, down: boolean): void => { for (const f of [fa, fb]) f.current?.send({ type: 'sandpit:input', key, down }); };
  const mirror = (to: typeof fa) => (keys: { key: Key; down: boolean }[]) => { if (together) for (const k of keys) to.current?.send({ type: 'sandpit:input', key: k.key, down: k.down }); };
  const under = (s: GameState | null) => (s ? <p className="soft">{s.won ? C.won : s.lost ? C.lost : C.score(s.lives, s.score)}</p> : null);
  return (
    <section className="sides panel" aria-labelledby="sides-h">
      <h2 id="sides-h">{heading}</h2>
      <div className="sides-grid">
        <div>
          <h3>{a.title}</h3>
          <GameFrame ref={fa} scope={a.scope} reloadKey={reloadKey} title={a.title} cover={a.broken ? C.wayBroken : undefined} onKeys={mirror(fb)} onGameState={setSa} src={a.src} />
          {under(sa)}
        </div>
        <div>
          <h3>{b.title}</h3>
          <GameFrame ref={fb} scope={b.scope} reloadKey={reloadKey} title={b.title} cover={b.broken ? C.wayBroken : loadingB} coverBusy={!!loadingB && !b.broken} onKeys={mirror(fa)} onGameState={setSb} src={b.src} />
          {under(sb)}
        </div>
      </div>
      <div className="row">
        <label className="tick"><input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} /> {C.playBoth}</label>
        <Button onClick={() => { for (const f of [fa, fb]) f.current?.send({ type: 'sandpit:reset' }); }}>{C.playAgain}</Button>
      </div>
      <TouchPad onInput={input} always />
      {children}
    </section>
  );
}

interface FolderView { mode: string; versions: { fileId: string; name: string; version: number; at: string; bytes: number }[]; dots: number; notFiled: number[]; standIn: boolean }

export function FolderPanel({ scope, line, guest, onSample, reloadKey }: { scope: string; line: LineView | null; guest: boolean; onSample?: () => void; reloadKey: number }) {
  const f = useLoad(() => get<FolderView>(`/api/folder?scope=${encodeURIComponent(scope)}`), [scope, reloadKey]);
  if (f.loading && !f.data) return <p role="status">{C.folderLoading}</p>;
  if (f.err || !f.data) return <div><Calm err={f.err instanceof Error && (f.err as { notReady?: boolean }).notReady ? f.err : undefined} retry={f.reload} />{f.err && !(f.err as { notReady?: boolean }).notReady ? <p>{C.folderError}</p> : null}</div>;
  const v = f.data;
  const working = (line?.dots ?? []).filter((d) => d.works).length;
  const pending = v.notFiled?.length ?? 0;
  return (
    <div className="folder" id="folder">
      <p><b>{C.folderHead(working, v.versions.length)}{pending ? ` ${C.folderPending(pending)}` : ''}</b> {v.standIn ? <Badge>{C.folderStandIn}</Badge> : null}{guest ? <> <Badge>Sample folder</Badge></> : null}</p>
      {v.versions.length === 0 ? <p>{C.folderEmpty}</p> : (
        <ul className="plain-list folder-list">
          {v.versions.map((x) => <li key={`${x.fileId}-${x.version}`}><span>{x.name}</span> <span className="soft">{C.folderRow(x.version)}, {day(x.at)}, {Math.max(1, Math.round(x.bytes / 1024))} KB</span></li>)}
          {(v.notFiled ?? []).map((id) => <li key={`n${id}`}><Link href={`/dot/${id}`}>{C.dotVersion(line?.dots.find((d) => d.id === id)?.seq ?? id)}</Link> <span className="soft">{C.folderNotFiled}</span></li>)}
        </ul>
      )}
      <div className="row">
        <Link className="btn btn-quiet" href={guest ? `/sweater?scope=${scope}` : '/sweater'}>{C.sweaterCard}</Link>
        {onSample ? <Button onClick={onSample}>{C.sampleDrawing}</Button> : null}
      </div>
    </div>
  );
}
