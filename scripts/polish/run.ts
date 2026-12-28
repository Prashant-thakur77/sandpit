// `pnpm polish`: the copy, reading, contrast and page checks, one after the other. Exits 1 if any of them fails.
import { checkPages } from './a11y.js';
import { checkContrast } from './contrast.js';
import { checkCopy } from './copy.js';
import { checkReading } from './reading.js';

const results: [string, boolean][] = [];
const head = (title: string): void => { process.stdout.write(`\n== ${title} ==\n`); };

head('copy: banned words, emojis, em dashes');
const copy = checkCopy();
process.stdout.write(`${copy.lines.join('\n')}\n`);
results.push(['copy', copy.ok]);

head('reading: Flesch-Kincaid grade of the prose');
const reading = checkReading();
process.stdout.write(`${reading.lines.join('\n')}\n`);
results.push(['reading', reading.ok]);

head('contrast: the colour pairs the pages use');
const contrast = checkContrast();
const contrastLines = contrast.output.trimEnd().split('\n');
process.stdout.write(`${(contrast.ok ? contrastLines.slice(-1) : contrastLines.filter((l) => l.startsWith('FAIL') || l.includes('fail'))).join('\n')}\n`);
results.push(['contrast', contrast.ok]);

head('pages: names, labels, drawings, one h1, focus');
let pagesOk = false;
try {
  const pages = await checkPages();
  process.stdout.write(`${pages.lines.join('\n')}\n`);
  pagesOk = pages.ok;
} catch (err) {
  process.stdout.write(`The page check could not run: ${err instanceof Error ? err.message : String(err)}\n`);
}
results.push(['pages', pagesOk]);

head('polish');
for (const [name, ok] of results) process.stdout.write(`${ok ? 'pass' : 'FAIL'} ${name}\n`);
process.exit(results.every(([, ok]) => ok) ? 0 : 1);
