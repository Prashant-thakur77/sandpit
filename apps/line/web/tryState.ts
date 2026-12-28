// Small pure rules for the guest page: when the line under the red button still holds,
// what the start screen says about where it runs, and how the red button is pressed.
import { A } from './copy/adult.js';

export interface WreckNote {
  text: string;
  /** True when the note says the game is broken. */
  broke: boolean;
}

export const NO_NOTE: WreckNote = { text: '', broke: false };

/**
 * The note after a move. A move whose play-test passed means the game plays again,
 * so a note that says it is broken is cleared. A move that left the game broken keeps it.
 */
export function noteAfterMove(note: WreckNote, moveWorks: boolean): WreckNote {
  return note.broke && moveWorks ? NO_NOTE : note;
}

/**
 * The note after the line was read again. When the line says the game is no longer fallen,
 * a note that says it is broken is out of date and is cleared. While a wreck is still running
 * the note is left alone, since the line read may be older than the wreck.
 */
export function noteAfterLine(note: WreckNote, line: { loaded: boolean; working: boolean; wrecking: boolean }): WreckNote {
  if (!note.broke || !line.loaded || line.wrecking) return note;
  return line.working ? NO_NOTE : note;
}

/** Where the guest machines are: real ones, a recording, or folders on this laptop. Null until the page has asked. */
export type GuestWhere = 'live' | 'recording' | 'stand-in' | null;

/**
 * The words of the start screen and its badge. On the laptop stand-in the page says the game is a copy
 * on this laptop and shows the badge; it says "a real computer" only when the machines are real.
 */
export function tryIntro(where: GuestWhere): { lines: readonly string[]; soft: string; badge: string | null } {
  if (where === 'stand-in') return { lines: A.tryLinesStandIn, soft: A.trySoftStandIn, badge: A.badgeStandIn };
  // Until the Line has said where the machines are, the page claims nothing about them.
  if (where === null) return { lines: A.tryLinesUnknown, soft: '', badge: null };
  return { lines: A.tryLines, soft: A.trySoft, badge: where === 'live' ? A.badgeLive : A.badgeRecording };
}

/** How long the red button is held, in milliseconds. */
export const HOLD_MS = 1000;
/** A "Yes" this soon after "Wreck it?" opened is a key still held down or a double press, not an answer. */
export const CONFIRM_GUARD_MS = 400;

export interface WreckPress {
  /** A pointer is down on the button and the second is running. */
  holding: boolean;
  /** The wreck "Wreck it?" asks about, or null when it is not asked. */
  confirm: string | null;
  /** When "Wreck it?" opened, in milliseconds. */
  askedAt: number;
  /** The hold fired: the click that the release sends is not a second press. */
  swallowClick: boolean;
}

export const NO_PRESS: WreckPress = { holding: false, confirm: null, askedAt: 0, swallowClick: false };

export type WreckEvent =
  | { type: 'pointer-down'; button: number }
  /** The pointer was lifted, left the button or was cancelled. */
  | { type: 'pointer-end' }
  /** The second is up. */
  | { type: 'held' }
  /** Focus left the button. */
  | { type: 'blur' }
  /** A click: a short press, a keyboard press (Enter or Space), or a script. */
  | { type: 'click'; at: number }
  | { type: 'pick'; id: string; at: number }
  | { type: 'yes'; at: number; repeat?: boolean }
  | { type: 'no' };

export interface WreckStep { state: WreckPress; timer?: 'start' | 'stop'; wreck?: string }

/**
 * The red button. Two ways to wreck, both hard to do by accident:
 * hold the button for one second with a pointer, or press it (a click, Enter or Space) and then say yes
 * with a second press. In plain mode there is no hold, only press and confirm. A pointer hold is not
 * cut short by focus moving away; lifting the pointer or sliding off the button stops it.
 */
export function wreckPress(state: WreckPress, ev: WreckEvent, ctx: { off: boolean; plain: boolean }): WreckStep {
  // While a wreck runs or none are left, nothing is held or asked, and the click of a release is dropped.
  if (ctx.off) return { state: { ...NO_PRESS }, timer: 'stop' };
  switch (ev.type) {
    case 'pointer-down':
      if (ev.button !== 0 || ctx.plain || state.holding) return { state };
      return { state: { ...state, holding: true, swallowClick: false }, timer: 'start' };
    case 'pointer-end':
      return state.holding ? { state: { ...state, holding: false }, timer: 'stop' } : { state };
    case 'blur':
      return { state };
    case 'held':
      if (!state.holding) return { state };
      return { state: { holding: false, confirm: null, askedAt: 0, swallowClick: true }, wreck: 'everything' };
    case 'click':
      if (state.swallowClick) return { state: { ...state, swallowClick: false } };
      return { state: { ...state, holding: false, confirm: 'everything', askedAt: ev.at }, timer: 'stop' };
    case 'pick':
      return { state: { ...state, holding: false, confirm: ev.id, askedAt: ev.at }, timer: 'stop' };
    case 'yes': {
      if (state.confirm === null || ev.repeat === true || ev.at - state.askedAt < CONFIRM_GUARD_MS) return { state };
      return { state: { ...NO_PRESS }, wreck: state.confirm };
    }
    case 'no':
      return { state: { ...state, confirm: null } };
    default:
      return { state };
  }
}
