// Sounds made in the browser from plain tones: no audio files. This file only says which
// notes to play; the runtime plays them once the player has pressed a key or tapped.

import { SOUND_NAMES, TUNES } from './types.js';
import type { Game, SoundName, Tune } from './types.js';

export type Wave = 'sine' | 'square' | 'triangle' | 'sawtooth';

// One tone. It starts `at` seconds in, lasts `len` seconds and slides from `from` Hz to `to` Hz.
export interface Note {
  wave: Wave;
  from: number;
  to: number;
  at: number;
  len: number;
  gain: number;
}

export const PITCH_MIN = 0.5;
export const PITCH_MAX = 2;
export const MUSIC_GAIN = 0.05;

const EFFECTS: Record<SoundName, Note[]> = {
  jump: [{ wave: 'square', from: 320, to: 640, at: 0, len: 0.14, gain: 0.12 }],
  coin: [
    { wave: 'triangle', from: 880, to: 880, at: 0, len: 0.07, gain: 0.16 },
    { wave: 'triangle', from: 1320, to: 1320, at: 0.07, len: 0.12, gain: 0.16 },
  ],
  hurt: [{ wave: 'sawtooth', from: 300, to: 90, at: 0, len: 0.25, gain: 0.14 }],
  win: [
    { wave: 'triangle', from: 523, to: 523, at: 0, len: 0.12, gain: 0.16 },
    { wave: 'triangle', from: 659, to: 659, at: 0.12, len: 0.12, gain: 0.16 },
    { wave: 'triangle', from: 784, to: 784, at: 0.24, len: 0.12, gain: 0.16 },
    { wave: 'triangle', from: 1047, to: 1047, at: 0.36, len: 0.3, gain: 0.16 },
  ],
  lose: [
    { wave: 'triangle', from: 392, to: 392, at: 0, len: 0.16, gain: 0.14 },
    { wave: 'triangle', from: 330, to: 330, at: 0.16, len: 0.16, gain: 0.14 },
    { wave: 'triangle', from: 262, to: 196, at: 0.32, len: 0.36, gain: 0.14 },
  ],
};

function clampPitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return 1;
  return Math.min(PITCH_MAX, Math.max(PITCH_MIN, pitch));
}

// The notes of one sound. A pitch of 2 is twice as high, 0.5 is half as high.
export function soundNotes(name: SoundName, pitch = 1): Note[] {
  const p = clampPitch(pitch);
  return EFFECTS[name].map((note) => ({ ...note, from: note.from * p, to: note.to * p }));
}

// Steps above the first note of the tune, one per beat. null is a rest.
const MELODIES: Record<Tune, { base: number; beat: number; wave: Wave; steps: (number | null)[] }> = {
  happy: { base: 262, beat: 0.2, wave: 'triangle', steps: [0, 4, 7, 12, 7, 4, 5, 9, 12, 9, 5, null, 7, 11, 14, 11] },
  calm: { base: 220, beat: 0.4, wave: 'sine', steps: [0, 7, 12, 7, 3, 7, 10, 7] },
  spooky: { base: 196, beat: 0.3, wave: 'square', steps: [0, 3, 6, 3, 0, null, 1, 4, 7, 4, 1, null] },
};

// One turn of the music loop, and how long it lasts.
export function musicNotes(tune: Tune = 'happy'): { notes: Note[]; seconds: number } {
  const melody = MELODIES[tune];
  const notes: Note[] = [];
  melody.steps.forEach((step, i) => {
    if (step === null) return;
    const hz = melody.base * 2 ** (step / 12);
    notes.push({ wave: melody.wave, from: hz, to: hz, at: i * melody.beat, len: melody.beat * 0.9, gain: MUSIC_GAIN });
  });
  return { notes, seconds: melody.steps.length * melody.beat };
}

export interface AudioPlan {
  // False turns every sound and the music off.
  on: boolean;
  music: boolean;
  tune: Tune;
  pitch: Record<SoundName, number>;
}

// What a game's audio settings mean once the defaults are filled: sounds on, music off.
export function audioPlan(game: Pick<Game, 'audio'>): AudioPlan {
  const audio = game.audio ?? {};
  const on = audio.on !== false;
  const pitch = {} as Record<SoundName, number>;
  for (const name of SOUND_NAMES) pitch[name] = clampPitch(audio.pitch?.[name] ?? 1);
  const tune = audio.tune !== undefined && TUNES.includes(audio.tune) ? audio.tune : 'happy';
  return { on, music: on && audio.music === true, tune, pitch };
}
