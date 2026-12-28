// The static copy of the pages: the home page, the recording and what we measured.
// Nothing here asks a Line for anything; every page reads files that sit beside this script.
// The style sheets are a file of their own, linked by the built index.html.
import { createRoot } from 'react-dom/client';
import { HomePage } from './pages/Home';
import { ProofPage } from './pages/Proof';
import { ReplayPage } from './pages/Replay';
import { STATIC, asset } from './static';
import { AppProvider, Link, Shell, usePath } from './ui';

function Routes() {
  const path = usePath().replace(/\/+$/u, '') || '/';
  if (path === '/' && STATIC) return <HomePage info={STATIC} />;
  if (path === '/replay') return <ReplayPage />;
  if (path === '/proof') return <ProofPage src={asset('proof.json')} />;
  return <Shell title="Not here"><div className="doc"><h1>There is no page here.</h1><p><Link href="/">Go to the home page</Link></p></div></Shell>;
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<AppProvider><Routes /></AppProvider>);
