import { describe, expect, it } from 'vitest';
import { checkBundle, checkMarkdown, visibleStrings } from '../polish/copy.js';
import { fleschKincaid, syllables } from '../polish/reading.js';
import { prose } from '../polish/text.js';

describe('the copy check', () => {
  it('finds banned words, an em dash and an emoji, with the line', () => {
    const found = checkMarkdown('x.md', 'Fine line.\nThe first of its kind.\nSafe for kids \u2014 really.\nNice \u{1F600}\n');
    expect(found.map((p) => `${p.line} ${p.what}`)).toEqual([
      '2 the word "first"',
      '3 the word "Safe for kids"',
      '3 an em dash',
      '4 an emoji',
    ]);
  });

  it('matches whole words and leaves code, paths and link targets alone', () => {
    const text = 'Thirsty and lonely are fine.\nRun `pnpm bench --only x`.\n![shot](docs/assets/first-screen.png)\n[the docs](https://example.com/first/only)\n```\nonly in code\n```\n';
    expect(checkMarkdown('x.md', text)).toEqual([]);
  });

  it('still finds a banned word in the words of a link', () => {
    expect(checkMarkdown('x.md', '[the only one](a.md)\n')).toHaveLength(1);
  });

  it('reads the strings of a bundle and skips library text', () => {
    const js = 'var a="Pull the line back",b="x",c=`The only game here`,d="React.Children.only expected to receive a single React element child.",e="dash \\u2014 here";';
    expect(visibleStrings(js)).toHaveLength(4);
    expect(checkBundle('app.js', js).map((p) => p.what)).toEqual(['the word "only"', 'an em dash']);
  });
});

describe('the reading check', () => {
  it('counts syllables well enough', () => {
    const words: [string, number][] = [['cat', 1], ['whole', 1], ['saved', 1], ['files', 1], ['machine', 2], ['restore', 2], ['table', 2], ['packages', 3], ['computer', 3]];
    for (const [word, count] of words) expect(`${word} ${syllables(word)}`).toBe(`${word} ${count}`);
  });

  it('grades short plain sentences low and long ones high', () => {
    const plain = fleschKincaid('The cat sat on the mat. The dog ran to the gate. We all went home.');
    const dense = fleschKincaid('Organisational accountability necessitates comprehensive documentation of every operational consideration, notwithstanding considerable administrative complexity.');
    expect(plain.sentences).toBe(3);
    expect(plain.grade).toBeLessThan(3);
    expect(dense.grade).toBeGreaterThan(12);
  });

  it('keeps prose and drops code, tables, headings and comments', () => {
    const text = prose('# Title\n\nA line of prose.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\ncode here\n```\n- an item <!-- claim:x -->3 of 4<!-- /claim --> with `code`\n');
    expect(text).toContain('A line of prose.');
    expect(text).toContain('an item 3 of 4 with');
    expect(text).not.toMatch(/Title|code|\|/);
  });
});
