// Shared parts: routing, the look, live regions, the header, the counts strip and small controls.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { ApiError } from './api';
import type { LineView } from './api';
import { A } from './copy/adult';
import { C } from './copy/child';
import { countsOf } from './lineState';
import { STATIC, staticBase, staticPath } from './static';

// ---- routing by pathname, or by the hash in the static copy ----
let staticWas: string | null = null;
function pathNow(): string {
  if (!STATIC) return location.pathname;
  staticWas = staticPath(location.hash, location.pathname, staticWas, staticBase());
  return staticWas;
}
export function usePath(): string {
  const [path, setPath] = useState(pathNow);
  useEffect(() => {
    const on = (): void => setPath(pathNow());
    window.addEventListener('popstate', on);
    window.addEventListener('hashchange', on);
    window.addEventListener('sandpit-nav', on);
    return () => { window.removeEventListener('popstate', on); window.removeEventListener('hashchange', on); window.removeEventListener('sandpit-nav', on); };
  }, []);
  return path;
}
/** The address a link to a page carries: the path on the Line, the hash in the static copy. */
export function hrefOf(href: string): string {
  return STATIC && href.startsWith('/') ? `#${href}` : href;
}
export function go(href: string): void {
  history.pushState(null, '', hrefOf(href));
  window.dispatchEvent(new Event('sandpit-nav'));
  if (STATIC || !href.includes('#')) window.scrollTo(0, 0);
}
export function Link({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a href={hrefOf(href)} {...rest} onClick={(e) => {
      rest.onClick?.(e);
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || rest.target) return;
      if (href.startsWith('#')) return;
      e.preventDefault();
      go(href);
    }}>{children}</a>
  );
}

// ---- the look ----
export type Look = 'sand' | 'sweater' | 'plain';
const LOOKS: readonly Look[] = ['sand', 'sweater', 'plain'];
function stored(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
export function store(key: string, value: string): void { try { localStorage.setItem(key, value); } catch { /* private mode */ } }
export function readStore(key: string): string | null { return stored(key); }
function firstLook(): Look {
  const v = stored('sandpit.look');
  if (v !== null) return (LOOKS as readonly string[]).includes(v) ? (v as Look) : 'sand';
  try { if (matchMedia('(prefers-contrast: more)').matches) return 'plain'; } catch { /* old browser */ }
  return 'sand';
}
function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => { try { return matchMedia(query).matches; } catch { return false; } });
  useEffect(() => {
    let m: MediaQueryList;
    try { m = matchMedia(query); } catch { return; }
    const f = (): void => setOn(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [query]);
  return on;
}

interface Ctx { look: Look; setLook(l: Look): void; calm: boolean; narrow: boolean; say(text: string): void; alarm(text: string): void }
const AppCtx = createContext<Ctx>({ look: 'sand', setLook: () => {}, calm: false, narrow: false, say: () => {}, alarm: () => {} });
export function useApp(): Ctx { return useContext(AppCtx); }

export function AppProvider({ children }: { children: ReactNode }) {
  const [look, setLookState] = useState<Look>(firstLook);
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const narrow = useMedia('(max-width: 767px)');
  const [polite, setPolite] = useState('');
  const [assertive, setAssertive] = useState('');
  useEffect(() => { document.documentElement.dataset.look = look; }, [look]);
  const setLook = useCallback((l: Look) => { setLookState(l); store('sandpit.look', l); }, []);
  const say = useCallback((t: string) => { setPolite(''); setTimeout(() => setPolite(t), 30); }, []);
  const alarm = useCallback((t: string) => { setAssertive(''); setTimeout(() => setAssertive(t), 30); }, []);
  const value = useMemo(() => ({ look, setLook, calm: reduced || look === 'plain', narrow, say, alarm }), [look, setLook, reduced, narrow, say, alarm]);
  return (
    <AppCtx.Provider value={value}>
      {children}
      <div className="sr" aria-live="polite" role="status">{polite}</div>
      <div className="sr" aria-live="assertive" role="alert">{assertive}</div>
    </AppCtx.Provider>
  );
}

// ---- small controls ----
export function Button({ kind = 'quiet', busy, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'quiet' | 'danger'; busy?: boolean; ref?: Ref<HTMLButtonElement> }) {
  return <button type="button" {...rest} className={`btn btn-${kind} ${rest.className ?? ''}`} aria-busy={busy || undefined}>{children}</button>;
}
export function Badge({ children }: { children: ReactNode }) { return <span className="badge">{children}</span>; }
export function Chip({ children, waiting, href }: { children: ReactNode; waiting?: boolean; href?: string }) {
  const cls = `chip${waiting ? ' chip-waiting' : ''}`;
  return href ? <Link className={cls} href={href}>{children}</Link> : <span className={cls}>{children}</span>;
}
export function WhereBadge({ where }: { where?: string | undefined }) {
  if (!where) return null;
  return <Badge>{where.includes('stand-in') ? C.laptop : where === 'sprites' ? 'Sprites' : where}</Badge>;
}

export function Tabs({ tabs, active, onPick, label }: { tabs: { id: string; label: string }[]; active: string; onPick(id: string): void; label: string }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const base = useId();
  return (
    <div className="tabs" role="tablist" aria-label={label} onKeyDown={(e) => {
      const i = tabs.findIndex((t) => t.id === active);
      const next = e.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length] : e.key === 'ArrowLeft' ? tabs[(i - 1 + tabs.length) % tabs.length] : e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs[tabs.length - 1] : undefined;
      if (!next) return;
      e.preventDefault();
      onPick(next.id);
      refs.current[next.id]?.focus();
    }}>
      {tabs.map((t) => (
        <button key={t.id} ref={(el) => { refs.current[t.id] = el; }} type="button" role="tab" id={`${base}-${t.id}`} aria-selected={t.id === active} aria-controls={`panel-${t.id}`} tabIndex={t.id === active ? 0 : -1} className="tab" onClick={() => onPick(t.id)}>{t.label}</button>
      ))}
    </div>
  );
}

/** A calm state for a part that is loading, not ready yet, or could not load. */
export function Calm({ err, loading, retry, adult }: { err?: unknown; loading?: boolean; retry?: () => void; adult?: boolean }) {
  if (loading) return <div className="skeleton" role="status"><span className="sr">{C.loading}</span><i /><i /><i /></div>;
  const e = err instanceof ApiError ? err : null;
  const text = e?.notReady ? (adult ? A.notReadyLong : C.notReady) : e?.offline ? C.offline : e && e.data.childText ? e.childText : adult ? A.pageError : C.loadError;
  return (
    <div className="calm" role="status">
      <p>{text}</p>
      {retry && !e?.notReady ? <Button onClick={retry}>{C.tryAgain}</Button> : null}
    </div>
  );
}

/** Loads one thing and keeps its state. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; err: unknown; loading: boolean; reload(): void; set(v: T): void } {
  const [state, setState] = useState<{ data: T | null; err: unknown; loading: boolean }>({ data: null, err: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    load().then((data) => { if (live) setState({ data, err: null, loading: false }); }, (err: unknown) => { if (live) setState({ data: null, err, loading: false }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { ...state, reload: () => setN((x) => x + 1), set: (v) => setState({ data: v, err: null, loading: false }) };
}

function useOnline(): boolean {
  const [up, setUp] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const on = (): void => setUp(true);
    const off = (): void => setUp(false);
    const net = (e: Event): void => setUp((e as CustomEvent<boolean>).detail);
    window.addEventListener('online', on); window.addEventListener('offline', off); window.addEventListener('sandpit-net', net);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); window.removeEventListener('sandpit-net', net); };
  }, []);
  return up;
}

export function LookSwitch() {
  const { look, setLook } = useApp();
  const names: [Look, string][] = [['sand', C.lookSand], ['sweater', C.lookSweater], ['plain', C.lookPlain]];
  return (
    <div className="look" role="radiogroup" aria-label={C.lookLabel}>
      {names.map(([id, label]) => (
        <button key={id} type="button" role="radio" aria-checked={look === id} className="look-opt" onClick={() => setLook(id)}>{label}</button>
      ))}
    </div>
  );
}

function Yoke() {
  // The patterned band of the sweater look: small castles and cats, drawn here.
  const items = Array.from({ length: 40 }, (_, i) => i);
  return (
    <svg className="yoke" aria-hidden="true" viewBox="0 0 1600 28" preserveAspectRatio="xMidYMid slice">
      {items.map((i) => i % 2 === 0
        ? <path key={i} transform={`translate(${i * 40 + 8} 4)`} d="M0 20V8h4V4h4v4h4V0h4v8h4V4h4v4h0v12z" fill="var(--knit-cream)" />
        : <path key={i} transform={`translate(${i * 40 + 8} 4)`} d="M2 20V8L0 2l6 4h8l6-4-2 6v12h-4v-6H6v6z" fill="var(--knit-gold)" />)}
    </svg>
  );
}

/** `nameIsHeading`: the game's name in the header is the page's one h1 (pages whose own content starts with no title). */
export function Shell({ children, gameName, nameIsHeading, line, guest, badge, child, title, foot }: { children: ReactNode; gameName?: string | undefined; nameIsHeading?: boolean; line?: LineView | null; guest?: boolean; badge?: ReactNode; child?: boolean; title?: string | undefined; foot?: string }) {
  const { look } = useApp();
  const online = useOnline();
  const [menu, setMenu] = useState(false);
  const path = usePath();
  useEffect(() => { setMenu(false); }, [path]);
  useEffect(() => { document.title = title ? `${title} - Sandpit` : 'Sandpit'; }, [title]);
  const links: [string, string][] = STATIC ? [['/', A.siteNavHome], ['/replay', A.replayTitle], ['/proof', C.navProof]] : [['/', C.navHome], ['/notebook', C.navNotebook], ['/acts', C.navActs], ['/try', C.navTry], ['/hood', C.navHood], ['/proof', C.navProof], ['/grown-ups', C.navGrownUps]];
  return (
    <div className={`page${child ? ' page-child' : ' page-adult'}`}>
      <a className="skip" href={child ? '#talk' : '#main'}>{child ? C.skip : 'Skip to the page'}</a>
      {look === 'sweater' ? <Yoke /> : null}
      <header className="header">
        <Link className="wordmark" href="/">{C.wordmark}</Link>
        {gameName ? (nameIsHeading ? <h1 className="game-name">{gameName}</h1> : <span className="game-name">{gameName}</span>) : null}
        {badge}
        <span className="grow" />
        <LookSwitch />
        <button type="button" className="btn btn-quiet menu-btn" aria-expanded={menu} aria-controls="nav" onClick={() => setMenu((m) => !m)}>
          <svg aria-hidden="true" width="20" height="16" viewBox="0 0 20 16"><path d="M1 2h18M1 8h18M1 14h18" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /></svg>
          <span className="sr">{C.menu}</span>
        </button>
        <nav id="nav" className={`nav${menu ? ' nav-open' : ''}`} aria-label="Pages">
          {links.map(([href, label]) => <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>{label}</Link>)}
        </nav>
      </header>
      {online ? null : <div className="offline" role="alert">{C.offline}</div>}
      <main id="main" tabIndex={-1}>{children}</main>
      {line ? <CountsStrip line={line} guest={guest ?? false} /> : null}
      {foot ? <footer className="foot"><p>{foot}</p></footer> : null}
    </div>
  );
}

export function CountsStrip({ line, guest }: { line: LineView; guest: boolean }) {
  const counts = countsOf(line, guest);
  if (counts.length === 0) return null;
  const labels = C.counts as Record<string, string>;
  const standIns = line.standIns ?? [];
  return (
    <nav className="counts" aria-label={C.countsLabel}>
      <ul>
        {counts.map((c) => (
          <li key={c.key}><Link href={c.href}>{labels[c.key]} <b>{c.n}</b>{c.standIn ? <span className="standin"> {C.standIn}</span> : null}</Link></li>
        ))}
        {standIns.includes('hearing') && !guest ? <li className="standin">voice: stand-in</li> : null}
      </ul>
    </nav>
  );
}
