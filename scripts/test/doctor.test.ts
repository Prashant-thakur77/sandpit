import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { BUILD_FILES, checkBuild, checkConnections, checkControl, checkModes, checkNode, checkPort, checkStart, exitCode, line, runDoctor, wantedPort } from '../doctor.js';

describe('pnpm checkup', () => {
  it('wants Node 22 or newer', () => {
    expect(checkNode('v22.0.0').ok).toBe(true);
    expect(checkNode('v24.10.0').ok).toBe(true);
    const old = checkNode('v20.11.1');
    expect(old.ok).toBe(false);
    expect(old.needed).toBe(true);
    expect(old.text).toContain('too old');
  });

  it('names each missing build file', () => {
    expect(checkBuild('/repo', () => true).ok).toBe(true);
    const gone = checkBuild('/repo', (path) => !path.endsWith('pit.mjs'));
    expect(gone.ok).toBe(false);
    expect(gone.text).toContain('apps/pit/dist/pit.mjs');
    expect(gone.text).toContain('pnpm build');
    expect(checkBuild('/repo', () => false).text).toContain(BUILD_FILES[0]);
  });

  it('reads the port from SANDPIT_PORT and treats a busy port as a note', () => {
    expect(wantedPort({})).toBe(8787);
    expect(wantedPort({ SANDPIT_PORT: '9001' })).toBe(9001);
    expect(wantedPort({ SANDPIT_PORT: 'abc' })).toBe(8787);
    expect(wantedPort({ SANDPIT_PORT: '99999' })).toBe(8787);
    const busy = checkPort(8787, false);
    expect(busy.ok).toBe(false);
    expect(busy.needed).toBe(false);
    expect(exitCode([busy])).toBe(0);
  });

  it('fails on an unknown mode and says where the driver runs', () => {
    expect(checkModes({}).text).toContain('laptop stand-in');
    expect(checkModes({ SANDPIT_DRIVER: 'sprites', SANDPIT_CONNECTORS: 'gateway' }).text).toContain('Sprites');
    const bad = checkModes({ SANDPIT_DRIVER: 'cloud', SANDPIT_CONNECTORS: 'live' });
    expect(bad.ok).toBe(false);
    expect(bad.text).toContain('SANDPIT_DRIVER');
    expect(bad.text).toContain('SANDPIT_CONNECTORS');
    expect(exitCode([bad])).toBe(1);
  });

  it('names the connector ids that are set and never prints a value', () => {
    const env = { SANDPIT_CONNECTORS: 'gateway', SANDPIT_CONN_BOX: 'conn_SECRET_VALUE_1', SANDPIT_CONN_DEEPGRAM: 'conn_SECRET_VALUE_2' };
    const check = checkConnections(env);
    expect(check.text).toContain('SANDPIT_CONN_BOX');
    expect(check.text).toContain('SANDPIT_CONN_DEEPGRAM');
    expect(check.text).toContain('not set: SANDPIT_CONN_ANTHROPIC');
    expect(check.text).not.toContain('SECRET');
    expect(check.needed).toBe(false);
    expect(checkConnections({}).text).toContain('none');
  });

  it('runs the control probe on a Sprite alone', () => {
    expect(checkControl('local', { ran: false }).text).toContain('skipped');
    expect(checkControl('sprites', { ran: false }).ok).toBe(true);
    expect(checkControl('sprites', { ran: true, toolFound: true, failed: [] }).text).toBe('control probe passed');
    const failed = checkControl('sprites', { ran: true, toolFound: true, failed: ['listCheckpoints'] });
    expect(failed.ok).toBe(false);
    expect(failed.needed).toBe(true);
    expect(failed.text).toContain('listCheckpoints');
    expect(checkControl('sprites', { ran: true, toolFound: false }).ok).toBe(false);
    expect(checkControl('sprites', { ran: false, why: 'no token' }).ok).toBe(false);
  });

  it('prints one line a check and exits non-zero when a needed one fails', () => {
    expect(line(checkStart({ ok: true, where: 'laptop stand-in', ms: 40 }))).toMatch(/^ok {3}a Line started and stopped/u);
    const down = checkStart({ ok: false, why: 'port in use' });
    expect(line(down)).toMatch(/^FAIL /u);
    expect(line(checkPort(1, false))).toMatch(/^note /u);
    expect(exitCode([checkNode('v24.0.0'), down])).toBe(1);
    expect(exitCode([checkNode('v24.0.0'), checkPort(1, false)])).toBe(0);
  });

  it('starts and stops a Line on the stand-in and prints no connector value', async () => {
    const repoDir = resolve(import.meta.dirname, '..', '..');
    const printed: string[] = [];
    const env = { SANDPIT_PORT: '0', SANDPIT_CONN_BOX: 'conn_SECRET_VALUE_1' };
    const { checks } = await runDoctor({ env, repoDir, print: (text) => { printed.push(text); } });
    expect(checks.map((c) => c.name)).toEqual(['node', 'build', 'port', 'modes', 'connectors', 'start', 'control']);
    expect(printed.length).toBe(checks.length + 1);
    expect(printed.join('\n')).not.toContain('SECRET');
    const build = checks.find((c) => c.name === 'build');
    const start = checks.find((c) => c.name === 'start');
    // With a build in place the Line must come up; without one the doctor says so and does not try.
    if (build?.ok) expect(start?.ok).toBe(true);
    else expect(start?.text).toContain('no build');
    expect(join(repoDir, 'scripts')).toContain('scripts');
  }, 60_000);
});
