// Two dots side by side: pick two, play both, read what changed between them. No machine is moved for this:
// each game is the packed copy the Line kept of that dot, in a frame that can reach nothing else.
import { useEffect, useState } from 'react';
import { get } from '../api';
import type { Brief } from '../components/Inside';
import { C } from '../copy/child';
import { Button, Calm, Link, Shell, useLoad } from '../ui';

interface Side extends Brief { check: string }
interface Cmp { a: Side; b: Side; changed: string[]; files: { path: string; change: string }[] | null }

function Game({ side }: { side: Side }) {
  return (
    <div className="cmp-side">
      <h2>{C.dotVersion(side.seq)}</h2>
      <p className="cmp-said">{side.sentence || C.start}</p>
      <div className="game">
        {side.playable
          ? <iframe key={side.id} title={C.cmpGame(side.seq)} src={`/api/dot/${side.id}/play`} sandbox="allow-scripts" />
          : <div className="game-cover" role="status"><p>{side.works ? C.cmpNoCopy : C.cmpBroken}</p></div>}
      </div>
      <p className={side.works ? 'is-works' : 'is-broken'}><b>{side.check}</b></p>
    </div>
  );
}

export function ComparePage() {
  const query = new URLSearchParams(location.search);
  const dots = useLoad(() => get<{ game?: string; dots: Brief[] }>('/api/dots'), []);
  const [a, setA] = useState(Number(query.get('a')) || 0);
  const [b, setB] = useState(Number(query.get('b')) || 0);
  const list = dots.data?.dots ?? [];
  // With nothing picked, the two newest versions are shown.
  useEffect(() => {
    if (list.length < 2) return;
    if (!list.some((d) => d.id === b)) setB(list[list.length - 1]?.id ?? 0);
    if (!list.some((d) => d.id === a)) setA(list[list.length - 2]?.id ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.length]);
  const ready = a > 0 && b > 0;
  const cmp = useLoad(() => (ready ? get<Cmp>(`/api/compare?a=${a}&b=${b}`) : Promise.resolve(null)), [a, b, ready]);
  useEffect(() => { if (ready) history.replaceState(null, '', `/compare?a=${a}&b=${b}`); }, [a, b, ready]);
  const picker = (id: string, label: string, value: number, set: (n: number) => void) => (
    <div className="cmp-pick">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value || ''} onChange={(e) => set(Number(e.target.value))}>
        {list.map((d) => <option key={d.id} value={d.id}>{C.cmpOption(d.seq, d.sentence || C.start, d.works)}</option>)}
      </select>
    </div>
  );
  const c = cmp.data;
  return (
    <Shell child title={C.cmpTitle} gameName={dots.data?.game}>
      <div className="doc doc-wide cmp">
        <h1>{C.cmpTitle}</h1>
        <p>{C.cmpLead}</p>
        {dots.loading && !dots.data ? <Calm loading /> : dots.err ? <Calm err={dots.err} retry={dots.reload} /> : list.length < 2 ? <p className="panel">{C.cmpNeedTwo} <Link href="/">{C.navHome}</Link></p> : (
          <>
            <div className="cmp-picks panel">
              {picker('cmp-a', C.cmpLeft, a, setA)}
              <Button onClick={() => { setA(b); setB(a); }}>{C.cmpSwap}</Button>
              {picker('cmp-b', C.cmpRight, b, setB)}
            </div>
            {cmp.loading && !c ? <Calm loading /> : !c ? <Calm err={cmp.err} retry={cmp.reload} /> : (
              <div className="cmp-grid">
                <Game side={c.a} />
                <section className="cmp-mid panel" aria-labelledby="cmp-h">
                  <h2 id="cmp-h">{C.cmpChanged(c.a.seq, c.b.seq)}</h2>
                  <ul className="inside-changed">{c.changed.map((line) => <li key={line}>{line}</li>)}</ul>
                  {c.files && c.files.length > 0 ? (
                    <details><summary>{C.insideFiles}</summary><ul className="inside-files">{c.files.map((f) => <li key={f.path}><span className="mono wrap">{f.path}</span> <span className="soft">{C.fileChange[f.change] ?? f.change}</span></li>)}</ul></details>
                  ) : null}
                </section>
                <Game side={c.b} />
              </div>
            )}
            <p className="soft">{C.cmpKeys}</p>
            <p><Link href="/">{C.navHome}</Link></p>
          </>
        )}
      </div>
    </Shell>
  );
}
