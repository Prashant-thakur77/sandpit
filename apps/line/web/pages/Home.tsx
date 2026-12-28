// The home page of the static copy: what Sandpit is, the recording, what we measured, the code.
// Its sentences are the ones in README.md, handed over by the built index.html.
import { A } from '../copy/adult';
import { C } from '../copy/child';
import { asset } from '../static';
import type { StaticInfo } from '../static';
import { Link, Shell } from '../ui';

export function HomePage({ info }: { info: StaticInfo }) {
  return (
    <Shell>
      <div className="doc site-home">
        <h1>{C.wordmark}</h1>
        <p className="big">{info.tagline}</p>
        <p>{info.line}</p>
        <p className="row site-actions">
          <Link className="btn btn-primary" href="/replay">{A.siteWatch}</Link>
          <Link className="btn btn-quiet" href="/proof">{A.siteMeasured}</Link>
        </p>
        <figure className="site-hero">
          <img src={asset('assets/hero.gif')} alt={info.heroAlt} width="800" height="719" />
          <figcaption className="soft small">{info.heroNote}</figcaption>
        </figure>
        <p className="panel">{A.siteNotUp}</p>
        <p><a href={info.repo}>{A.siteCode}</a> <span className="soft small">{info.repo.replace(/^https:\/\//u, '')}</span></p>
      </div>
    </Shell>
  );
}
