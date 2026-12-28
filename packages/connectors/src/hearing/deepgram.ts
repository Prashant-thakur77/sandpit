// Deepgram through the gateway or direct. The clip is a local variable of one call: this
// file imports no file-system module and passes the bytes to nothing but the transport.
import { ConnectorError, type Transport } from '../gateway.js';
import type { Heard, HeardWord, Hearing } from '../types.js';

export const LISTEN_QUERY = 'model=nova-3&smart_format=true&mip_opt_out=true&redact_usage=true';

export interface DeepgramOptions {
  transport: Transport;
  /** The Deepgram voice (SANDPIT_SPEAK_MODEL). With none, speak returns null. */
  speakModel?: string;
  listenTimeoutMs?: number;
  speakTimeoutMs?: number;
  now?: () => number;
}

/** v1/listen path with one keyterm parameter per word, in the order given. */
export function listenPath(keyterms: readonly string[]): string {
  return `v1/listen?${LISTEN_QUERY}${keyterms.map((k) => `&keyterm=${encodeURIComponent(k)}`).join('')}`;
}

/** Transcript and word confidences from a listen answer. A missing path gives empty text. */
export function parseListen(json: unknown): { text: string; words: HeardWord[] } {
  const alt = (json as { results?: { channels?: { alternatives?: unknown[] }[] } } | undefined)?.results?.channels?.[0]
    ?.alternatives?.[0] as { transcript?: unknown; words?: unknown } | undefined;
  const text = typeof alt?.transcript === 'string' ? alt.transcript.trim() : '';
  const words: HeardWord[] = [];
  if (Array.isArray(alt?.words)) {
    for (const w of alt.words as { word?: unknown; punctuated_word?: unknown; confidence?: unknown }[]) {
      const word = typeof w?.punctuated_word === 'string' ? w.punctuated_word : typeof w?.word === 'string' ? w.word : '';
      if (!word) continue;
      words.push({ word, confidence: typeof w.confidence === 'number' ? w.confidence : 0 });
    }
  }
  return { text, words };
}

export function createDeepgramHearing(opts: DeepgramOptions): Hearing {
  const now = opts.now ?? Date.now;
  const send = (audio: Uint8Array, mime: string, keyterms: readonly string[]) =>
    opts.transport(listenPath(keyterms), {
      op: 'listen',
      method: 'POST',
      headers: { 'content-type': mime },
      body: audio,
      timeoutMs: opts.listenTimeoutMs ?? 15_000,
      retryMs: 300,
    });
  return {
    async listen(audio, mime, keyterms): Promise<Heard> {
      const started = now();
      let sent = [...keyterms];
      let res;
      try {
        res = await send(audio, mime, sent);
      } catch (err) {
        // Repeated keyterm parameters may not pass the gateway: try once more with none.
        if (!(err instanceof ConnectorError) || err.status !== 400 || sent.length === 0) throw err;
        sent = [];
        res = await send(audio, mime, sent);
      }
      const { text, words } = parseListen(res.json);
      return { text, words, ms: now() - started, keytermsSent: sent, standIn: false };
    },
    async speak(text) {
      if (!opts.speakModel) return null;
      const res = await opts.transport(`v1/speak?model=${encodeURIComponent(opts.speakModel)}`, {
        op: 'speak',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        timeoutMs: opts.speakTimeoutMs ?? 20_000,
        retryMs: 300,
        binary: true,
      });
      return { audio: res.bytes, mime: res.contentType || 'audio/mpeg' };
    },
  };
}
