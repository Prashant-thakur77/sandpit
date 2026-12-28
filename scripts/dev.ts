// `pnpm dev`: builds what is needed and starts the Line on port 8787 with one local pit.
import { resolve } from 'node:path';
import { prepareBuilds, repoRoot, startLine } from '../apps/line/src/index.js';

const repoDir = repoRoot();
const env: Record<string, string | undefined> = { SANDPIT_DRIVER: 'local', SANDPIT_CONNECTORS: 'local', ...process.env };
const dataDir = resolve(env.SANDPIT_DATA || `${repoDir}/.sandpit`);
env.SANDPIT_DATA = dataDir;
prepareBuilds(repoDir, dataDir, (text) => { process.stdout.write(`${text}\n`); });
process.stdout.write('getting the pit ready\n');
const line = await startLine(env, { guests: env.SANDPIT_GUEST_PREP !== '0' });
process.stdout.write(`the Line is at ${line.url} (${line.world.where}). The guest page is ${line.url}/try. Press Ctrl+C to stop.\n`);
const stop = (): void => { void line.close().then(() => process.exit(0)); };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
