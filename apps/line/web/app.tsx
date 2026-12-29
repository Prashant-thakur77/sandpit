// The Sandpit pages: one app, routed by pathname.
import { createRoot } from 'react-dom/client';
import tokens from './tokens.css';
import css from './app.css';
import { A } from './copy/adult';
import { ActsPage, DotPage, NotebookPage } from './pages/Notebook';
import { ChildPage } from './pages/Child';
import { ComparePage } from './pages/Compare';
import { GrownUpsPage, WatchPage } from './pages/GrownUps';
import { HoodPage } from './pages/Hood';
import { ProofPage } from './pages/Proof';
import { ReplayPage } from './pages/Replay';
import { SweaterPage } from './pages/Sweater';
import { TryPage } from './pages/Try';
import { AppProvider, Link, Shell, usePath } from './ui';

const style = document.createElement('style');
style.textContent = `${tokens}\n${css}`;
document.head.append(style);

function Routes() {
  const path = usePath().replace(/\/+$/u, '') || '/';
  const dot = /^\/dot\/([^/]+)$/u.exec(path);
  const watch = /^\/watch\/([^/]+)$/u.exec(path);
  if (path === '/') return <ChildPage />;
  if (path === '/try') return <TryPage />;
  if (path === '/notebook') return <NotebookPage />;
  if (path === '/acts') return <ActsPage />;
  if (dot?.[1]) return <DotPage id={decodeURIComponent(dot[1])} />;
  if (path === '/grown-ups') return <GrownUpsPage />;
  if (watch?.[1]) return <WatchPage alias={decodeURIComponent(watch[1])} />;
  if (path === '/proof') return <ProofPage src="/api/proof" />;
  if (path === '/replay') return <ReplayPage />;
  if (path === '/hood') return <HoodPage />;
  if (path === '/compare') return <ComparePage />;
  if (path === '/sweater') return <SweaterPage />;
  return <Shell title={A.notHereTitle}><div className="doc not-here"><h1>{A.notHere}</h1><p><Link className="btn btn-primary" href="/">{A.notHereGame}</Link></p></div></Shell>;
}

// A page opened as `/?go=/notebook` lands on that page, for copies of the server that serve the app at `/` alone.
const want = new URLSearchParams(location.search).get('go');
if (want && want.startsWith('/') && !want.startsWith('//')) history.replaceState(null, '', want);

const root = document.getElementById('root');
if (root) createRoot(root).render(<AppProvider><Routes /></AppProvider>);
