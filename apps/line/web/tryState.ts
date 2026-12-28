// Small pure rules for the guest page: when the line under the red button still holds.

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
