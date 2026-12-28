// One line's live state: the dots, a change as it streams, moves, hearing and choices. Used by `/` and `/try`.
import { useCallback, useEffect, useRef, useState } from 'react';
import words from '../../../packages/core/data/childwords.json';
import { ApiError, childText, get, hear, post, sayStream, speak } from './api';
import type { DotView, LineView, Offer, Receipt, ReviewOption, SayEvent } from './api';
import { C } from './copy/child';
import { readStore, store, useApp } from './ui';

const L = words.lines as Record<string, string>;
const SORTED = words.sortedLabels as Record<string, string>;

export interface Heard { text: string; words: { word: string; confidence: number }[]; typed: boolean; keyterms: string[] }
export interface Review { question: string; options: ReviewOption[]; text: string }
export interface Session {
  scope: string; guest: boolean; line: LineView | null; lineErr: unknown; refresh(fresh?: boolean): Promise<LineView | null>;
  busy: boolean; moving: string | null; streaming: boolean;
  heard: Heard | null; steps: string[]; status: string; error: string; note: string;
  review: Review | null; closeReview(): void; pick(i: number): void;
  receipt: Receipt | null; lit: number[]; gameKey: number; byMemory: number | null; asked: boolean;
  hearing: boolean; hearState: 'idle' | 'sending' | 'held';
  say(text: string, opts?: { as?: string; choice?: number; heardRaw?: string; heard?: Heard }): Promise<void>;
  go(dot: Pick<DotView, 'id' | 'sentence' | 'isAhead'>, how: string, keep?: string[], phrase?: string): Promise<Receipt | null>;
  hearClip(clip: Blob): Promise<void>;
  keepWay(which: 'a' | 'b' | 'neither', keys?: unknown[]): Promise<void>;
  decideOffer(offer: Offer, decision: 'keep' | 'bin'): Promise<void>;
  setStatus(text: string): void; setError(text: string): void;
  sound: boolean; setSound(on: boolean): void; speaking: boolean; stopSpeaking(): void; blockedAudio: (() => void) | null;
  lastTerminal: Record<string, unknown> | null;
}

function flat(raw: Record<string, unknown>): Receipt {
  const move = raw.move && typeof raw.move === 'object' ? (raw.move as Record<string, unknown>) : null;
  return (move ? { ...raw, ...move } : raw) as unknown as Receipt;
}

export function useSession(scope: string | null): Session {
  const { say: announce, alarm } = useApp();
  const guest = scope !== null && scope !== 'me';
  const [line, setLine] = useState<LineView | null>(null);
  const [lineErr, setLineErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [heard, setHeard] = useState<Heard | null>(null);
  const [steps, setSteps] = useState<string[]>([]);
  const [status, setStatusRaw] = useState('');
  const [error, setErrorRaw] = useState('');
  const [note, setNote] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [lit, setLit] = useState<number[]>([]);
  const [gameKey, setGameKey] = useState(0);
  const [byMemory, setByMemory] = useState<number | null>(null);
  const [asked, setAsked] = useState(false);
  const [hearOff, setHearOff] = useState(false);
  const [hearState, setHearState] = useState<'idle' | 'sending' | 'held'>('idle');
  const [sound, setSoundState] = useState(() => readStore('sandpit.sound') === 'on');
  const [speaking, setSpeaking] = useState(false);
  const [blockedAudio, setBlockedAudio] = useState<(() => void) | null>(null);
  const [lastTerminal, setLastTerminal] = useState<Record<string, unknown> | null>(null);
  const busyRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const stopSpeaking = useCallback(() => { audioRef.current?.pause(); audioRef.current = null; setSpeaking(false); }, []);
  const speakLine = useCallback((text: string) => {
    if (!sound || !scopeRef.current || text === '') return;
    void speak(scopeRef.current, text).then((blob) => {
      if (!blob) return;
      const audio = new Audio(URL.createObjectURL(blob));
      audioRef.current = audio;
      audio.onended = () => setSpeaking(false);
      const start = (): void => { setBlockedAudio(null); setSpeaking(true); void audio.play().catch(() => { setSpeaking(false); setBlockedAudio(() => start); }); };
      start();
    });
  }, [sound]);
  const setStatus = useCallback((t: string) => { setStatusRaw(t); if (t) { announce(t); speakLine(t); } }, [announce, speakLine]);
  const setError = useCallback((t: string) => { setErrorRaw(t); if (t) { alarm(t); speakLine(t); } }, [alarm, speakLine]);
  const setSound = useCallback((on: boolean) => { setSoundState(on); store('sandpit.sound', on ? 'on' : 'off'); if (!on) stopSpeaking(); }, [stopSpeaking]);

  const refresh = useCallback(async (fresh = false): Promise<LineView | null> => {
    const sc = scopeRef.current;
    if (!sc) return null;
    try {
      const v = await get<LineView>(`/api/line?scope=${encodeURIComponent(sc)}${fresh ? '&fresh=1' : ''}`);
      if (scopeRef.current !== sc) return null;
      if (!Array.isArray(v.dots)) v.dots = [];
      setLine(v); setLineErr(null);
      return v;
    } catch (err) { setLineErr(err); return null; }
  }, []);

  useEffect(() => {
    setLine(null); setLineErr(null);
    if (!scope) return;
    void refresh();
    // The page asks again now and then: a grown-up's answer, a morning offer, or a change made elsewhere.
    const t = setInterval(() => { if (!document.hidden && !busyRef.current) void refresh(); }, 10000);
    return () => clearInterval(t);
  }, [scope, refresh]);

  const begin = (): boolean => {
    if (busyRef.current) { setStatus(C.busyWhy); return false; }
    busyRef.current = true; setBusy(true); setErrorRaw(''); setNote('');
    return true;
  };
  const end = async (): Promise<void> => {
    busyRef.current = false; setBusy(false); setMoving(null); setStreaming(false);
    await refresh();
    setGameKey((k) => k + 1);
  };

  const onEvent = (ev: SayEvent, text: string, given?: Heard): void => {
    switch (ev.type) {
      case 'heard': {
        const t = String(ev.text ?? text);
        const h = given && given.text === t ? given : { text: t, words: t.split(/\s+/u).filter(Boolean).map((word) => ({ word, confidence: 1 })), typed: !given, keyterms: given?.keyterms ?? [] };
        setHeard(h); announce(`${C.heardHead}: ${t}`);
        break;
      }
      case 'sorted': setStatusRaw(SORTED[String(ev.as)] ?? ''); break;
      case 'step': setSteps((s) => [...s, String(ev.text)]); announce(String(ev.text)); break;
      case 'review': {
        const options = (Array.isArray(ev.options) ? ev.options : []) as ReviewOption[];
        setReview({ question: String(ev.question ?? C.reviewDefault), options, text });
        setLit(options.map((o) => o.move?.toDot).filter((n): n is number => typeof n === 'number'));
        announce(String(ev.question ?? C.reviewDefault));
        break;
      }
      case 'dot': { const d = ev.dot as DotView; setStatus(d.works ? d.summary || L['default-summary'] || '' : C.gameBroken); void refresh(); break; }
      case 'moved': {
        const r = flat(ev.move as Record<string, unknown>);
        setReceipt(r);
        if (r.how === 'memory') { setByMemory(r.toDot); setLit([r.toDot]); }
        setStatus(r.verdict && !r.verdict.works ? L['not-playing'] ?? '' : r.how === 'forward' ? C.movedForward : C.movedBack);
        break;
      }
      case 'asked': setAsked(true); setStatus(C.asking); break;
      case 'parked': setStatus(C.parked); break;
      case 'order': setStatus(String(ev.readBack ?? '')); break;
      case 'refused': { const why = String(ev.why ?? ''); setNote(why); announce(why); break; }
      case 'error': setError(String(ev.childText ?? C.loadError)); break;
      default: break;
    }
  };

  const say: Session['say'] = async (text, opts = {}) => {
    const sc = scopeRef.current;
    if (!sc || text.trim() === '') return;
    if (!begin()) return;
    setSteps([]); setReview(null); setLit([]); setByMemory(null); setStreaming(true); setStatusRaw(C.thinking);
    if (!opts.heard && opts.choice === undefined && opts.as === undefined) setHeard({ text, words: text.split(/\s+/u).filter(Boolean).map((word) => ({ word, confidence: 1 })), typed: true, keyterms: [] });
    try {
      await sayStream({ scope: sc, text, ...(opts.as ? { as: opts.as } : {}), ...(opts.choice !== undefined ? { choice: opts.choice } : {}), ...(opts.heardRaw ? { heardRaw: opts.heardRaw } : {}) }, (ev) => onEvent(ev, text, opts.heard));
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      if (e && e.status >= 400 && e.status < 500 && e.data.childText) setNote(e.childText); else setError(childText(err));
      setStatusRaw('');
    } finally { await end(); }
  };

  const go: Session['go'] = async (dot, how, keep = [], phrase) => {
    const sc = scopeRef.current;
    if (!sc) return null;
    if (busyRef.current) { setStatus(C.waitPull); return null; }
    if (!begin()) return null;
    setReview(null);
    setMoving(dot.isAhead || how === 'forward' ? C.goingForward(dot.sentence) : C.goingBack(dot.sentence));
    announce(C.gameMoving);
    try {
      const raw = await post<Record<string, unknown>>('/api/move', { scope: sc, toDot: dot.id, how, ...(keep.length ? { keep } : {}), ...(phrase ? { phrase } : {}) });
      const r = flat(raw);
      setReceipt(r);
      if (raw.terminal && typeof raw.terminal === 'object') setLastTerminal(raw.terminal as Record<string, unknown>);
      if (how === 'memory') setByMemory(r.toDot); else { setLit([]); setByMemory(null); }
      setStatus(r.verdict && !r.verdict.works ? L['not-playing'] ?? '' : how === 'forward' ? C.movedForward : C.movedBack);
      // The game is checked again after a move, so the page never keeps saying "broken" from an older check.
      await refresh(true);
      return r;
    } catch (err) { setError(childText(err)); return null; } finally { await end(); }
  };

  const hearClip: Session['hearClip'] = async (clip) => {
    const sc = scopeRef.current;
    if (!sc) return;
    if (busyRef.current || hearState !== 'idle') { setHearState('held'); setStatus(C.oneMoment); setTimeout(() => setHearState('idle'), 1500); return; }
    setHearState('sending'); setErrorRaw(''); setNote('');
    try {
      const h = await hear(sc, clip);
      if (h.standIn) { setHearOff(true); setNote(C.hearStandIn); return; }
      if (h.text.trim() === '') { setNote(C.hearMissed); announce(C.hearMissed); return; }
      const got: Heard = { text: h.text, words: h.words?.length ? h.words : h.text.split(/\s+/u).map((word) => ({ word, confidence: 1 })), typed: false, keyterms: h.keytermsSent ?? [] };
      // The heard words go on the screen before anything else moves.
      setHeard(got); announce(`${C.heardHead}: ${h.text}`);
      setHearState('idle');
      await say(h.text, { heardRaw: h.text, heard: got });
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      if (e?.notReady) { setHearOff(true); setNote(C.hearStandIn); }
      else if (e?.status === 429) setNote(C.hearSlow);
      else if (e?.offline) setError(C.offline);
      else setNote(C.hearMissed);
    } finally { setHearState('idle'); }
  };

  const keepWay: Session['keepWay'] = async (which, keys) => {
    const sc = scopeRef.current;
    if (!sc || !begin()) return;
    setReview(null);
    try {
      const r = await post<Record<string, unknown>>('/api/both/keep', { scope: sc, which, ...(keys && keys.length ? { keys } : {}) });
      if (r.receipt && typeof r.receipt === 'object') setReceipt(r.receipt as Receipt);
      setStatus(typeof r.childText === 'string' ? r.childText : which === 'a' ? C.kept1 : which === 'b' ? C.kept2 : C.keptNone);
    } catch (err) { setError(childText(err)); } finally { await end(); }
  };

  const decideOffer: Session['decideOffer'] = async (offer, decision) => {
    if (!begin()) return;
    if (decision === 'keep') setStatus(offer.gameMovedOn ? C.offerMovedOn : C.offerKeeping);
    try {
      const r = await post<Record<string, unknown>>('/api/night/decide', { parkedId: offer.parkedId, decision });
      setStatus(typeof r.childText === 'string' ? r.childText : decision === 'keep' ? C.offerKept : C.offerBinned);
    } catch (err) { setError(childText(err)); } finally { await end(); }
  };

  const pick = (i: number): void => {
    const r = review;
    const o = r?.options[i];
    if (!r || !o) return;
    setReview(null);
    if (o.keep) void keepWay(o.keep);
    else if (o.move) void go({ id: o.move.toDot, sentence: o.sentence ?? line?.dots.find((d) => d.id === o.move?.toDot)?.sentence ?? o.label, isAhead: false }, o.move.how, [], r.text);
    else if (o.say) void say(o.say.text, { as: o.say.as });
    else void say(r.text, { choice: i });
  };

  const hearing = !hearOff && !(line?.standIns ?? []).includes('hearing');
  return {
    scope: scope ?? '', guest, line, lineErr, refresh, busy, moving, streaming, heard, steps, status, error, note, review,
    closeReview: () => { setReview(null); setLit([]); }, pick, receipt, lit, gameKey, byMemory, asked, hearing, hearState,
    say, go, hearClip, keepWay, decideOffer, setStatus, setError, sound, setSound, speaking, stopSpeaking, blockedAudio, lastTerminal,
  };
}
