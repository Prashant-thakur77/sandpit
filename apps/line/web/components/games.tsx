// "My games" and "Start a new game": the child's games, each with its own line, and the kinds the kit offers.
import { useState } from 'react';
import { ApiError, get, post } from '../api';
import { C } from '../copy/child';
import { Button, useLoad } from '../ui';

interface GameRow { id: number; name: string; kind: string | null; dots: number; lastSaid: string; active: boolean }
interface Games { games: GameRow[]; kinds: { kind: string; title: string; line: string }[]; canStart: boolean; max: number }

export function GamesPanel({ busy, onChanged }: { busy: boolean; onChanged(): void }) {
  const list = useLoad(() => get<Games>('/api/games'), []);
  const [working, setWorking] = useState('');
  const [note, setNote] = useState('');
  const view = list.data;
  // A Line that offers no kinds and holds one game has nothing to pick here.
  if (!view || (view.kinds.length === 0 && view.games.length < 2)) return null;
  const run = async (path: string, body: Record<string, unknown>, say: string): Promise<void> => {
    setWorking(say);
    setNote('');
    try {
      await post<Games>(path, body);
      onChanged();
    } catch (err) {
      setNote(err instanceof ApiError ? err.childText : C.loadError);
      setWorking('');
    }
  };
  const stopped = busy || working !== '';
  return (
    <section className="games panel" aria-labelledby="games-h">
      <details>
        <summary id="games-h">{C.gamesHead} ({view.games.length})</summary>
        {working ? <p role="status"><b>{working}</b></p> : null}
        {note ? <p className="error panel" role="alert">{note}</p> : null}
        <ul className="plain-list games-list">
          {view.games.map((g) => (
            <li key={g.id} className={g.active ? 'is-now' : undefined}>
              <span><b>{g.name}</b> <span className="soft">{C.gamesVersions(g.dots)}{g.lastSaid ? `. ${C.openerLast(g.lastSaid)}` : ''}</span></span>
              {g.active ? <span className="badge">{C.gamesNow}</span> : <Button disabled={stopped} onClick={() => { void run('/api/games/switch', { gameId: g.id }, C.gamesOpening); }}>{C.gamesPlay}</Button>}
            </li>
          ))}
        </ul>
        {view.kinds.length > 0 ? (
          <>
            <h3>{C.gamesNewHead}</h3>
            {view.canStart ? <p className="soft">{C.gamesNewLead}</p> : <p>{C.gamesFull(view.max)}</p>}
            {view.canStart ? (
              <ul className="plain-list kinds">
                {view.kinds.map((k) => (
                  <li key={k.kind}>
                    <b>{k.title}</b>
                    <span>{k.line}</span>
                    <Button kind="primary" disabled={stopped} onClick={() => { void run('/api/games/new', { kind: k.kind }, C.gamesMaking); }}>{C.gamesStart(k.title)}</Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </details>
    </section>
  );
}
