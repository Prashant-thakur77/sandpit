// Checks the colour pairs the pages use against WCAG 2 AA and prints each ratio.
// Text pairs need 4.5 or more; shapes and borders need 3 or more. Run: node apps/line/web/check/contrast.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(fileURLToPath(new URL('../tokens.css', import.meta.url)), 'utf8');

function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}
function block(start) {
  const i = css.indexOf(start);
  if (i < 0) throw new Error(`no block ${start}`);
  const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
  const vars = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})/g)) vars[m[1]] = m[2];
  return vars;
}
const root = block(':root {');
const themes = {
  'sand (light)': block('html, html[data-look="sand"] {'),
  'sand (dark)': block('  html, html[data-look="sand"] {'),
  sweater: block('html[data-look="sweater"] {'),
  plain: { ...block('html[data-look="plain"] {') },
};
// [foreground, background, least ratio, what it is]
const pairs = [
  ['--ink', '--bg', 4.5, 'text on the page'],
  ['--ink', '--panel', 4.5, 'text on a panel'],
  ['--ink-soft', '--bg', 4.5, 'secondary text on the page'],
  ['--ink-soft', '--panel', 4.5, 'secondary text on a panel'],
  ['--link', '--bg', 4.5, 'link on the page'],
  ['--link', '--panel', 4.5, 'link on a panel'],
  ['--on-primary', '--primary', 4.5, 'label on a primary button'],
  ['--on-primary', '--primary-deep', 4.5, 'label on a pressed primary button'],
  ['--on-danger', '--danger', 4.5, 'label on the wreck button'],
  ['--on-danger', '--danger-deep', 4.5, 'label on the pressed wreck button'],
  ['--works', '--bg', 4.5, '"works" on the page'],
  ['--works', '--panel', 4.5, '"works" on a panel'],
  ['--broken', '--bg', 4.5, '"broken" on the page'],
  ['--broken', '--panel', 4.5, '"broken" on a panel'],
  ['--on-sun', '--sun', 4.5, 'text on the highlight'],
  ['--on-field', '--field', 4.5, 'typed text in a box'],
  ['--bg', '--ink', 4.5, 'the selected look, the offline banner'],
  ['--ink', '--bg', 3, 'dot outline, borders, focus ring on the page'],
  ['--ink', '--panel', 3, 'dot outline on a panel'],
  ['--focus', '--bg', 3, 'focus ring on the page'],
  ['--focus', '--panel', 3, 'focus ring on a panel'],
  ['--ring', '--panel', 3, 'dashed ring on the line'],
  ['--edge', '--bg', 3, 'borders and castle lines on the page'],
  ['--edge', '--panel', 3, 'borders and castle lines on a panel'],
];
// Shapes that must stand out from the page; a button with its own border colour is judged by that border.
const shapes = [['--primary', '--bg', 'primary button against the page'], ['--primary', '--panel', 'primary button against a panel'], ['--danger', '--bg', 'wreck button against the page'], ['--danger', '--panel', 'wreck button against a panel']];

let failed = 0;
const line = (theme, fg, bg, ratio, need, what) => {
  const ok = ratio >= need;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${theme.padEnd(13)} ${String(ratio.toFixed(2)).padStart(6)} (needs ${need})  ${fg} on ${bg}  ${what}`);
};
for (const [theme, vars] of Object.entries(themes)) {
  const v = { ...root, ...themes['sand (light)'], ...vars };
  for (const [fg, bg, need, what] of pairs) line(theme, v[fg], v[bg], contrast(v[fg], v[bg]), need, what);
  for (const [fg, bg, what] of shapes) {
    const edge = vars['--btn-edge'] ?? null;
    const shape = edge && contrast(edge, v[bg]) > contrast(v[fg], v[bg]) ? edge : v[fg];
    line(theme, shape, v[bg], contrast(shape, v[bg]), 3, `${what}${shape === edge ? ' (by its border)' : ''}`);
  }
  line(theme, v['--term-ink'], v['--term-bg'], contrast(v['--term-ink'], v['--term-bg']), 4.5, 'terminal text');
}
// The table in specs/ui.md 2.1, recomputed.
const spec = [['#2B2118', '#FBF4E4', 14.37], ['#2B2118', '#EBD9B4', 11.34], ['#5C4B37', '#FBF4E4', 7.61], ['#FFFFFF', '#0B5C7A', 7.43], ['#FFFFFF', '#B3261E', 6.54], ['#1E6B3A', '#FBF4E4', 5.95], ['#A8321F', '#FBF4E4', 6.10], ['#FBF4E4', '#7B1E1E', 9.36], ['#FBF4E4', '#14532D', 8.31], ['#F2C14E', '#7B1E1E', 6.11]];
for (const [a, b, want] of spec) {
  const got = contrast(a, b);
  const ok = Math.abs(got - want) <= 0.02;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} spec table    ${got.toFixed(2).padStart(6)} (spec says ${want})  ${a} on ${b}`);
}
console.log(failed === 0 ? '\nAll pairs pass.' : `\n${failed} pair(s) fail.`);
process.exit(failed === 0 ? 0 : 1);
