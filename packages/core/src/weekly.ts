// The weekly card, the sweater card and the parent's note. Pure string builders; every value is
// escaped and no number is made up: the caller counts, this file writes.
// Source: hackathon/specs/family-folder.md section 2.4 and night-shift.md section 2.5.

export function escapeHtml(text: string): string {
  return text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;').replace(/'/gu, '&#39;');
}

export interface WeeklyCounts { dots: number; broken: number; wentBack: number; parked: number; nightKept: number; nightBinned: number; inFolder: number }

/** The parent's note, from counts made by code. */
export function buildNote(game: string, weekOf: string, counts: WeeklyCounts): string {
  return [
    `${game}: week of ${weekOf}`,
    '',
    `Versions made: ${counts.dots}`,
    `Versions that did not work: ${counts.broken}`,
    `Times the game went back: ${counts.wentBack}`,
    `Ideas saved for later: ${counts.parked}`,
    `Night tries kept: ${counts.nightKept}`,
    `Night tries binned: ${counts.nightBinned}`,
    `Versions in the family folder: ${counts.inFolder}`,
    '',
  ].join('\n');
}

export interface CardSide { date: string; sentence: string; /** The packed playable of that version, one HTML file. Null when it is not at hand. */ playable: string | null }

function frame(side: CardSide, label: string): string {
  const game = side.playable !== null
    ? `<iframe title="${escapeHtml(label)}" sandbox="allow-scripts" srcdoc="${escapeHtml(side.playable)}"></iframe>`
    : '<p class="none">This version is not in the folder yet.</p>';
  return `<section><h2>${escapeHtml(label)}, ${escapeHtml(side.date)}</h2>${game}<p>${escapeHtml(side.sentence)}</p></section>`;
}

/** The card with day one beside today. Both games play inside the card. */
export function buildCard(game: string, dayOne: CardSide, today: CardSide): string {
  const title = `${game}: day one beside today`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;color:#1d1d1f;background:#fffdf7}h1{font-size:24px}main{display:flex;gap:24px;flex-wrap:wrap}section{flex:1 1 360px}h2{font-size:16px}iframe{width:100%;aspect-ratio:16/9;border:2px solid #1d1d1f;border-radius:8px;background:#fff}.none{padding:48px 12px;border:2px dashed #888;border-radius:8px}</style>
</head><body><h1>${escapeHtml(title)}</h1><main>${frame(dayOne, 'Day one')}${frame(today, 'Today')}</main></body></html>
`;
}

export interface SweaterDot { seq: number; sentence: string; color: string; works: boolean }

/** The line as a knitted sweater: one stitch block a dot, in the dot's colour, printable on one page. */
export function buildSweaterCard(game: string, date: string, dots: readonly SweaterDot[]): string {
  const safeColor = (c: string): string => (/^#[0-9a-f]{6}$/iu.test(c) ? c : '#888888');
  const perRow = 10;
  const size = 44;
  const rows = Math.max(1, Math.ceil(dots.length / perRow));
  const stitches = dots.map((d, i) => {
    const x = (i % perRow) * size + 30;
    const y = Math.floor(i / perRow) * size + 60;
    const fill = safeColor(d.color);
    const mark = d.works ? '' : `<path d="M${x + 8} ${y + 8}l${size - 20} ${size - 20}M${x + size - 12} ${y + 8}l-${size - 20} ${size - 20}" stroke="#1d1d1f" stroke-width="3"/>`;
    return `<g><title>${escapeHtml(`${d.seq}. ${d.sentence}`)}</title><rect x="${x}" y="${y}" width="${size - 4}" height="${size - 4}" rx="6" fill="${fill}" stroke="#1d1d1f" stroke-width="1.5"/><path d="M${x + 6} ${y + 12}l14 14l14 -14" fill="none" stroke="#ffffff" stroke-opacity="0.7" stroke-width="3"/>${mark}</g>`;
  }).join('');
  const width = perRow * size + 60;
  const height = rows * size + 100;
  const title = `${game} sweater ${date}`;
  const list = dots.map((d) => `<li>${escapeHtml(d.sentence)}${d.works ? '' : ' (did not work)'}</li>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;color:#1d1d1f}svg{max-width:100%;height:auto}ol{columns:2;font-size:12px}@page{margin:12mm}</style>
</head><body><h1>${escapeHtml(title)}</h1>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeHtml(title)}"><rect x="10" y="40" width="${width - 20}" height="${height - 60}" rx="24" fill="#f3ead8" stroke="#1d1d1f" stroke-width="2"/>${stitches}</svg>
<ol>${list}</ol></body></html>
`;
}
