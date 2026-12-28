// Builds what the Line needs before it starts on a laptop: the pit bundle, the page's client, a fresh kit tarball.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

function newest(dir: string): number {
  let latest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = join(dir, entry.name);
    latest = Math.max(latest, entry.isDirectory() ? newest(full) : statSync(full).mtimeMs);
  }
  return latest;
}

function stale(output: string, sources: string[]): boolean {
  if (!existsSync(output)) return true;
  const built = statSync(output).mtimeMs;
  return sources.some((dir) => existsSync(dir) && newest(dir) > built);
}

/** Returns the names of what was built. Nothing is built when it is already up to date. */
export function prepareBuilds(repoDir: string, dataDir: string, log: (line: string) => void = () => {}): string[] {
  const built: string[] = [];
  const run = (args: string[]): void => { execFileSync('pnpm', args, { cwd: repoDir, stdio: ['ignore', 'ignore', 'inherit'], timeout: 300_000 }); };
  const kitSrc = [join(repoDir, 'packages', 'kit', 'src'), join(repoDir, 'packages', 'kit', 'templates')];
  const coreSrc = [join(repoDir, 'packages', 'core', 'src'), join(repoDir, 'packages', 'core', 'data')];
  const pitMjs = join(repoDir, 'apps', 'pit', 'dist', 'pit.mjs');
  if (stale(pitMjs, [join(repoDir, 'apps', 'pit', 'src'), ...kitSrc, ...coreSrc, join(repoDir, 'packages', 'connectors', 'src')])) {
    log('building the pit service');
    run(['--filter', '@sandpit/pit', 'build']);
    built.push('pit');
  }
  const appJs = join(repoDir, 'apps', 'line', 'web', 'dist', 'app.js');
  if (stale(appJs, [join(repoDir, 'apps', 'line', 'web'), join(repoDir, 'packages', 'core', 'data')])) {
    log('building the page');
    execFileSync(process.execPath, [join(repoDir, 'apps', 'line', 'build.mjs')], { cwd: repoDir, stdio: ['ignore', 'ignore', 'inherit'] });
    built.push('page');
  }
  // A kit tarball older than the kit's sources is thrown away; the Line packs a new one when it makes a pit.
  const kitDir = join(dataDir, 'kit');
  if (existsSync(kitDir)) {
    for (const name of readdirSync(kitDir)) {
      if (name.endsWith('.tgz') && stale(join(kitDir, name), kitSrc)) {
        rmSync(join(kitDir, name), { force: true });
        built.push('kit');
      }
    }
  }
  return built;
}
