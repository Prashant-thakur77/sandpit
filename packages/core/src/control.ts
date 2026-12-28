// What the grown-up page says about how the Line controls other Sprites.
// Under control by grants every command form starts unconfirmed; the Line's self-test tries the
// read-only ones, and this file turns its report into rows a person can read. It decides the words
// and the state of each row, and nothing else.

export type ControlMode = 'local' | 'direct' | 'grants';

/** One command form as a self-test saw it. */
export interface ControlFormSeen {
  name: string;
  form: string;
  verified: boolean;
  readOnly: boolean;
  probed: boolean;
  ok: boolean | null;
  detail: string;
}

export interface ControlReportSeen {
  at: string;
  sprite: string;
  toolFound: boolean;
  help: string;
  forms: ControlFormSeen[];
  pit: { health: boolean; checkpoints: boolean };
  ways: Record<string, string>;
}

export type ControlRowState = 'works' | 'failed' | 'not tried yet';

export interface ControlRow { name: string; form: string; state: ControlRowState; note: string }

export interface ControlView {
  mode: ControlMode;
  /** Plain sentences for the top of the card. */
  lines: string[];
  rows: ControlRow[];
  checkedAt: string | null;
  /** True when a form the self-test ran did not work, or the tool was not found. */
  attention: boolean;
}

const WAY_NOTE: Record<string, string> = {
  pit: 'Done through the game computer\'s own helper instead.',
  idle: 'Left to go to sleep by itself instead.',
};

export function controlView(mode: ControlMode, report: ControlReportSeen | null): ControlView {
  if (mode === 'local') {
    return { mode, lines: ['This is the laptop stand-in. Each computer is a folder on this laptop, and no Sprite is controlled.'], rows: [], checkedAt: null, attention: false };
  }
  if (mode === 'direct') {
    return { mode, lines: ['Sandpit controls its Sprites through the Sprites HTTP API, with a token held in this computer\'s environment.'], rows: [], checkedAt: null, attention: false };
  }
  const lines = ['Sandpit controls its game computers with capability grants and the sprite-env tool. It holds no token.'];
  if (!report) {
    return { mode, lines: [...lines, 'The self-test of the commands has not run yet.'], rows: [], checkedAt: null, attention: true };
  }
  if (!report.toolFound) lines.push('The sprite-env tool was not found on this computer, so no command could be tried.');
  lines.push(report.pit.health ? 'The game computer\'s helper answered.' : 'The game computer\'s helper did not answer.');
  const rows = report.forms.map((f): ControlRow => {
    const state: ControlRowState = f.ok === true ? 'works' : f.ok === false ? 'failed' : 'not tried yet';
    const way = WAY_NOTE[report.ways[f.name] ?? ''];
    const parts = [
      f.ok === false && f.detail !== '' ? `It said: ${f.detail.slice(0, 160)}` : '',
      way ?? '',
      f.ok === null && !f.readOnly ? 'It changes something, so the self-test does not run it. It is tried when it is needed.' : '',
    ].filter((p) => p !== '');
    return { name: f.name, form: f.form, state, note: parts.join(' ') };
  });
  const failed = rows.filter((r) => r.state === 'failed').length;
  const works = rows.filter((r) => r.state === 'works').length;
  lines.push(`${works} command forms worked, ${failed} failed, ${rows.length - works - failed} are not tried yet.`);
  if (failed > 0) lines.push('A failed form is corrected in one file: packages/drivers/src/grants/commands.json.');
  return { mode, lines, rows, checkedAt: report.at, attention: failed > 0 || !report.toolFound };
}
