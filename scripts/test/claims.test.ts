import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, checkClaims, claimsFrom, findMarkers, looseNumbers } from '../claims-check.js';

const STAMP = { ran_at: '2026-12-28T10:00:00.000Z', where: 'laptop stand-in', driver: 'local', git_sha: 'abcdef0123456789' };

type Arm = 'slider' | 'git' | 'git+reinstall';
const wreck = (wreck_id: string, kind: string, arm: Arm, run: number, broke: boolean, recovered: boolean | null) =>
  ({ wreck_id, origin: 'scripted', kind, arm, run, broke, recovered, seconds: recovered === null ? null : 1, verdict_reason: 'ok', ...STAMP });

/** Two wrecks that broke the game (one git brings back, one it does not) and one that never broke it. */
function wreckLines(): object[] {
  const out: object[] = [];
  for (const run of [1, 2, 3]) {
    out.push(wreck('file-broken', 'tracked files', 'slider', run, true, true));
    out.push(wreck('file-broken', 'tracked files', 'git', run, true, true));
    out.push(wreck('file-broken', 'tracked files', 'git+reinstall', run, true, true));
    out.push(wreck('packages-gone', 'packages', 'slider', run, true, true));
    out.push(wreck('packages-gone', 'packages', 'git', run, true, false));
    out.push(wreck('packages-gone', 'packages', 'git+reinstall', run, true, true));
    for (const arm of ['slider', 'git', 'git+reinstall'] as const) out.push(wreck('no-op', 'control', arm, run, false, null));
  }
  return out;
}

const timingLines = [100, 200, 300].map((ms) => ({ op: 'restore', ms, ...STAMP }));
const controlLines = [{ control: 'noop-wreck', expected: '0 flagged', got: '0 flagged', pass: true, ...STAMP }];

const jsonl = (lines: object[]): string => `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
const mark = (id: string, text: string): string => `<!-- claim:${id} -->${text}<!-- /claim -->`;
const P = 'laptop-stand-in';

/** A small repository: evidence, a README and a CLAIMS file. */
function fixture(readme: string, claims?: string): string {
  const root = mkdtempSync(join(tmpdir(), 'claims-'));
  mkdirSync(join(root, 'docs', 'evidence'), { recursive: true });
  writeFileSync(join(root, 'docs', 'evidence', 'wrecks-laptop-stand-in.jsonl'), jsonl(wreckLines()));
  writeFileSync(join(root, 'docs', 'evidence', 'timings-laptop-stand-in.jsonl'), jsonl(timingLines));
  writeFileSync(join(root, 'docs', 'evidence', 'controls.jsonl'), jsonl(controlLines));
  writeFileSync(join(root, 'README.md'), readme);
  writeFileSync(join(root, 'docs', 'EVAL.md'), '# Eval\n\nNothing marked here.\n');
  writeFileSync(join(root, 'docs', 'CLAIMS.md'), claims ?? `| Slider | ${mark(`${P}.wrecks.all.slider`, '2 of 2')} |\n| Git | ${mark(`${P}.wrecks.all.git`, '1 of 2')} |\n`);
  return root;
}

const RIGHT = `Slider: ${mark(`${P}.wrecks.all.slider`, '2 of 2')}. Git alone: ${mark(`${P}.wrecks.all.git`, '**1 of 2**')}.\n`;
const WRONG = `Slider: ${mark(`${P}.wrecks.all.slider`, '2 of 2')}. Git alone: ${mark(`${P}.wrecks.all.git`, '2 of 2')}.\n`;

function runCli(root: string): { status: number | null; stdout: string } {
  const tsx = resolve(REPO_ROOT, 'node_modules', '.bin', 'tsx');
  const run = spawnSync(tsx, [resolve(REPO_ROOT, 'scripts', 'claims-check.ts'), '--root', root], { cwd: REPO_ROOT, encoding: 'utf8' });
  return { status: run.status, stdout: run.stdout };
}

describe('claimsFrom', () => {
  it('computes the wreck, timing and control numbers with the bench table code', () => {
    const claims = claimsFrom({ wrecks: wreckLines() as never, timings: timingLines as never, controls: controlLines as never });
    expect(claims.get(`${P}.wrecks.listed`)).toBe('3');
    expect(claims.get(`${P}.wrecks.counted`)).toBe('2');
    expect(claims.get(`${P}.wrecks.left-out`)).toBe('1');
    expect(claims.get(`${P}.wrecks.left-out.ids`)).toBe('no-op');
    expect(claims.get(`${P}.wrecks.all.slider`)).toBe('2 of 2');
    expect(claims.get(`${P}.wrecks.all.git`)).toBe('1 of 2');
    expect(claims.get(`${P}.wrecks.all.reinstall`)).toBe('2 of 2');
    expect(claims.get(`${P}.wrecks.kind.packages.git`)).toBe('0 of 1');
    expect(claims.get(`${P}.wrecks.runs.git`)).toBe('3 of 6');
    expect(claims.get(`${P}.wrecks.missed.git.ids`)).toBe('packages-gone');
    expect(claims.get(`${P}.wrecks.reinstall-adds`)).toBe('1');
    expect(claims.get(`${P}.wrecks.commit`)).toBe('abcdef0');
    expect(claims.get(`${P}.timing.restore.median`)).toBe('0.20');
    expect(claims.get(`${P}.timing.restore.worst`)).toBe('0.30');
    expect(claims.get(`${P}.controls.pass`)).toBe('1 of 1');
  });

  it('has no count of tests unless a vitest JSON report is given', () => {
    const input = { wrecks: [], timings: [], controls: [] };
    expect(claimsFrom(input).has('tests.total')).toBe(false);
    const claims = claimsFrom(input, { numTotalTests: 12, numPassedTests: 11, numFailedTests: 1 });
    expect(claims.get('tests.total')).toBe('12');
    expect(claims.get('tests.passed')).toBe('11');
    expect(claims.get('tests.failed')).toBe('1');
  });
});

describe('markers and loose numbers', () => {
  it('reads the id, the text without emphasis and the line', () => {
    const { markers, unbalanced } = findMarkers(`one\ntwo ${mark('a.b', '**3 of 4**')}\n`);
    expect(unbalanced).toBe(false);
    expect(markers).toEqual([{ id: 'a.b', text: '3 of 4', line: 2 }]);
  });

  it('notices a marker that is never closed', () => {
    expect(findMarkers('x <!-- claim:a.b -->3 of 4').unbalanced).toBe(true);
  });

  it('finds result-shaped numbers outside markers and leaves code blocks and marked ones alone', () => {
    const text = `Marked ${mark('a', '3 of 4')} and ${mark('b', '0.25')}.\n\`\`\`\n9 of 9\n\`\`\`\nLoose 5 of 6 here, and 1.25 there. Version 0.1.0 and 60 seconds are fine.\n`;
    expect(looseNumbers(text)).toEqual([{ text: '5 of 6', line: 5 }, { text: '1.25', line: 5 }]);
  });
});

describe('checkClaims', () => {
  it('passes when every marked number matches the evidence', async () => {
    const result = await checkClaims({ root: fixture(RIGHT) });
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.checked).toBe(4);
  });

  it('fails on a wrong number and says what the evidence gives', async () => {
    const result = await checkClaims({ root: fixture(WRONG) });
    expect(result.ok).toBe(false);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toContain('README.md:1');
    expect(result.failures[0]).toContain('the document says "2 of 2", the evidence gives "1 of 2"');
  });

  it('fails on a marker that nothing computes', async () => {
    const result = await checkClaims({ root: fixture(`${RIGHT}Speed: ${mark(`${P}.sprite.restore.median`, '0.90')}.\n`) });
    expect(result.ok).toBe(false);
    expect(result.failures.some((f) => f.includes('nothing in the evidence computes it'))).toBe(true);
  });

  it('fails on a count of tests when no vitest report is saved, and passes when one is', async () => {
    const readme = `${RIGHT}Tests: ${mark('tests.passed', '7')}.\n`;
    const claims = `${mark(`${P}.wrecks.all.slider`, '2 of 2')} ${mark(`${P}.wrecks.all.git`, '1 of 2')} ${mark('tests.passed', '7')}\n`;
    const without = fixture(readme, claims);
    expect((await checkClaims({ root: without })).ok).toBe(false);
    const withReport = fixture(readme, claims);
    writeFileSync(join(withReport, 'docs', 'evidence', 'vitest-report.json'), JSON.stringify({ numTotalTests: 7, numPassedTests: 7, numFailedTests: 0 }));
    expect((await checkClaims({ root: withReport })).failures).toEqual([]);
  });

  it('fails on a result typed outside a marker', async () => {
    const result = await checkClaims({ root: fixture(`${RIGHT}The slider brought back 18 of 18.\n`) });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toContain('"18 of 18" is a result-shaped number outside a claim marker');
  });

  it('fails when a claim used in the README has no row in CLAIMS.md', async () => {
    const result = await checkClaims({ root: fixture(`${RIGHT}Reinstall: ${mark(`${P}.wrecks.all.reinstall`, '2 of 2')}.\n`) });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toContain('has no row in docs/CLAIMS.md');
  });

  it('fails when a document is missing', async () => {
    const result = await checkClaims({ root: fixture(RIGHT), files: ['README.md', 'docs/NOPE.md'] });
    expect(result.failures).toEqual(['docs/NOPE.md is missing']);
  });
});

describe('pnpm claims, as a command', () => {
  it('exits 0 when the numbers match', () => {
    const run = runCli(fixture(RIGHT));
    expect(run.stdout).toContain('0 failed');
    expect(run.status).toBe(0);
  });

  it('exits 1 when a number is wrong', () => {
    const run = runCli(fixture(WRONG));
    expect(run.stdout).toContain('FAIL README.md:1');
    expect(run.status).toBe(1);
  });
});

describe('this repository', () => {
  it('has every published number backed by docs/evidence', async () => {
    const result = await checkClaims();
    expect(result.failures).toEqual([]);
    expect(result.checked).toBeGreaterThan(0);
  });
});
