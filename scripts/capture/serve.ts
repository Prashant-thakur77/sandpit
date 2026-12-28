// Starts the sample line on its own port and data folder, so captures and page checks never touch a demo that is already running.
// Usage: tsx scripts/capture/serve.ts [port]
import { join } from 'node:path';
import { runDemo } from '../demo.js';
import { repoRoot } from './lib.js';

const port = Number(process.argv[2] ?? process.env.SANDPIT_CAPTURE_PORT ?? 8793);
const result = await runDemo({ port, dataRoot: join(repoRoot, '.sandpit', 'capture'), print: () => {} });
process.stdout.write(`READY ${result.ok ? 'ok' : 'failed'} ${result.line.url}\n`);
const stop = (): void => { void result.line.close().then(() => process.exit(0)); };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
