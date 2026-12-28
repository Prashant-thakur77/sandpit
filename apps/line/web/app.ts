// The one plain page: the game, a text box, the line of dots, the wreck button, the git twin and the terminal pane.
// Child-facing sentences come from the core childwords table.
import words from '../../../packages/core/data/childwords.json';

interface Dot { id: number; seq: number; sentence: string; summary: string; works: boolean; scope: string; color: string; isCurrent: boolean; isAhead: boolean; kind: string }
interface Line { dots: Dot[]; current: number | null; fallen: boolean; where: string; left?: { changes: number; wrecks: number; seconds: number } }
interface Receipt { lines?: string[]; bootBefore: string; bootAfter: string; notebookHashBefore: string; notebookHashAfter: string; where: string; ms: number; verdict: { works: boolean; reason: string }; toDot: number; error?: string; childText?: string }

const L = words.lines;
const guest = location.pathname.startsWith('/try');
let scope = 'me';
let busy = false;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const game = $<HTMLIFrameElement>('game');
const twin = $<HTMLIFrameElement>('twin');
const status = $('status');

function show(el: HTMLElement, on: boolean): void { el.classList.toggle('hidden', !on); }
function setBusy(on: boolean): void {
  busy = on;
  for (const id of ['go', 'wreck', 'git', 'back']) $<HTMLButtonElement>(id).disabled = on;
}
function reloadGames(): void {
  game.src = `/pit/${scope}/game/?t=${Date.now()}`;
  if (guest) twin.src = `/pit/${scope}-git/game/?t=${Date.now()}`;
}
async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return (await res.json()) as T;
}

async function terminal(): Promise<void> {
  const t = await api<{ mine: string; twin: string | null }>(`/api/terminal?scope=${scope}`);
  $('term-mine').textContent = t.mine;
  show($('term-twin-box'), t.twin !== null);
  if (t.twin !== null) $('term-twin').textContent = t.twin;
}

function receipt(r: Receipt): void {
  if (r.error) { status.textContent = r.childText ?? L['restore-failed']; return; }
  $('receipt').textContent = [
    ...(r.lines ?? []),
    `Boot id before: ${r.bootBefore}`, `Boot id after: ${r.bootAfter}`,
    `Notebook hash before: ${r.notebookHashBefore}`, `Notebook hash after: ${r.notebookHashAfter}`,
    `Ran on: ${r.where}`,
  ].join('\n');
  status.textContent = r.verdict.works ? L['moved-back'] : L['not-playing'];
}

async function goTo(dot: Dot, how: string, phrase?: string): Promise<void> {
  if (busy) { status.textContent = words.errors.find((e) => e.code === 'busy')?.shown ?? ''; return; }
  setBusy(true);
  status.textContent = `${dot.isAhead ? 'Going forward to' : 'Going back to'}: ${dot.sentence}`;
  try {
    receipt(await api<Receipt>('/api/move', { scope, toDot: dot.id, how, ...(phrase ? { phrase } : {}) }));
  } finally {
    setBusy(false);
    await refresh();
    reloadGames();
  }
}

async function refresh(): Promise<void> {
  const line = await api<Line>(`/api/line?scope=${scope}`);
  if (!line.dots) return;
  $('where').textContent = line.where;
  const track = $('line');
  track.replaceChildren();
  for (const d of line.dots) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `dot${d.works ? '' : ' broken'}${d.scope === 'files' ? ' files' : ''}${d.isAhead ? ' ahead' : ''}${d.isCurrent ? ' current' : ''}`;
    b.style.background = d.color;
    b.style.borderColor = d.color;
    b.title = `${d.sentence}\n${d.summary}\n${d.works ? 'Works' : 'Broken'}${d.isCurrent ? '\nYou are here' : ''}`;
    b.setAttribute('aria-label', d.sentence);
    b.addEventListener('click', () => { void goTo(d, d.isAhead ? 'forward' : 'pull'); });
    track.append(b);
  }
  const back = $<HTMLButtonElement>('back');
  const current = line.dots.find((d) => d.isCurrent);
  show(back, line.fallen && current !== undefined);
  if (line.fallen && current) {
    status.textContent = L.fallen;
    back.textContent = 'Put it back';
    back.onclick = () => { void goTo(current, 'button'); };
  }
  if (line.left) {
    const left = $('left');
    show(left, true);
    left.textContent = `${line.left.changes} changes, ${line.left.wrecks} wrecks, ${Math.floor(line.left.seconds / 60)}:${String(line.left.seconds % 60).padStart(2, '0')}`;
  }
  await terminal();
}

async function say(text: string, as?: string): Promise<void> {
  setBusy(true);
  $('steps').replaceChildren();
  $('choices').replaceChildren();
  status.textContent = L['sort-loading'];
  try {
    const res = await fetch('/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope, text, ...(as ? { as } : {}) }) });
    if (!res.ok || !res.body) {
      const err = (await res.json().catch(() => ({}))) as { childText?: string };
      status.textContent = err.childText ?? L['too-long'];
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut = buffer.indexOf('\n\n');
      while (cut >= 0) {
        const part = buffer.slice(0, cut).trim();
        buffer = buffer.slice(cut + 2);
        if (part.startsWith('data: ')) onEvent(JSON.parse(part.slice(6)) as Record<string, unknown>, text);
        cut = buffer.indexOf('\n\n');
      }
    }
  } finally {
    setBusy(false);
    await refresh();
    reloadGames();
  }
}

function onEvent(ev: Record<string, unknown>, text: string): void {
  switch (ev.type) {
    case 'heard': $('heard').textContent = `${String(ev.text)}`; break;
    case 'sorted': status.textContent = (words.sortedLabels as Record<string, string>)[String(ev.as)] ?? ''; break;
    case 'step': {
      const li = document.createElement('li');
      li.textContent = String(ev.text);
      $('steps').append(li);
      break;
    }
    case 'dot': status.textContent = (ev.dot as Dot).summary; break;
    case 'moved': receipt(ev.move as Receipt); break;
    case 'refused': status.textContent = String(ev.why); break;
    case 'error': status.textContent = String(ev.childText); break;
    case 'order': status.textContent = String(ev.readBack); break;
    case 'parked': status.textContent = (words.sortedLabels as Record<string, string>).later ?? ''; break;
    case 'review': {
      status.textContent = String(ev.question);
      const box = $('choices');
      for (const o of ev.options as { label: string; say?: { text: string; as: string }; move?: { toDot: number; how: string }; sentence?: string }[]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = o.label;
        b.addEventListener('click', () => {
          box.replaceChildren();
          if (o.say) void say(o.say.text, o.say.as);
          else if (o.move) void goTo({ id: o.move.toDot, sentence: o.sentence ?? text, isAhead: false } as Dot, o.move.how, text);
        });
        box.append(b, ' ');
      }
      break;
    }
    default: break;
  }
}

$<HTMLFormElement>('say').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('text');
  const text = input.value.trim();
  if (text === '' || busy) return;
  input.value = '';
  void say(text);
});

$('wreck').addEventListener('click', () => {
  void (async () => {
    setBusy(true);
    status.textContent = 'Wrecking...';
    try {
      const r = await api<{ error?: string; childText?: string; terminal: { mine: { before: string; after: string }; twin: { before: string; after: string } | null }; verdict: { mine: { works: boolean }; twin: { works: boolean } | null } }>('/api/wreck', { scope, wreck: 'everything' });
      if (r.error) { status.textContent = r.childText ?? ''; return; }
      status.textContent = r.verdict.mine.works ? 'That did not break the game.' : 'This game is broken. Pull the line back one dot.';
      $('twinout').textContent = r.verdict.twin && !r.verdict.twin.works ? 'This game is broken.' : '';
    } finally {
      setBusy(false);
      await refresh();
      reloadGames();
    }
  })();
});

$('git').addEventListener('click', () => {
  void (async () => {
    setBusy(true);
    try {
      const r = await api<{ error?: string; childText?: string; commands: string; output: string }>('/api/twin/recover', { scope });
      $('twinout').textContent = r.error ? r.childText ?? '' : `$ ${r.commands}\n${r.output}\n${r.childText ?? ''}`;
      $('twinout').style.whiteSpace = 'pre-wrap';
    } finally {
      setBusy(false);
      await terminal();
      reloadGames();
    }
  })();
});

$('done').addEventListener('click', () => {
  void api('/api/try/end', { visitorId: scope }).then(() => { location.reload(); });
});

async function start(): Promise<void> {
  if (guest) {
    status.textContent = 'Getting a computer ready for you...';
    const t = await api<{ visitorId: string; fork: string; queue?: { place: number } }>('/api/try/start', {});
    if (t.fork === '') {
      status.textContent = `Both guest computers are in use. You are number ${t.queue?.place ?? 1} in line.`;
      setTimeout(() => { void start(); }, 5000);
      return;
    }
    scope = t.visitorId;
    for (const id of ['wreck', 'done', 'twincol']) show($(id), true);
    status.textContent = '';
  }
  reloadGames();
  await refresh();
}

void start();
