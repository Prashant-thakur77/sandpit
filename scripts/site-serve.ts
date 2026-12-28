// A small file server for `site/dist`, to look at the static copy on this computer the way a file host serves it:
// files as they are, and the page shell for any other path (what `_redirects` asks a host to do).
// Usage: tsx scripts/site-serve.ts [port]
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.gif': 'image/gif', '.png': 'image/png' };

export interface SiteServer { url: string; /** Every path asked for, in order. */ asked: string[]; close(): Promise<void> }

export async function serveSite(dir: string, port = 0): Promise<SiteServer> {
  const root = resolve(dir);
  const asked: string[] = [];
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
    asked.push(path);
    const wanted = join(root, normalize(path));
    const file = wanted.startsWith(root) && existsSync(wanted) && statSync(wanted).isFile() ? wanted : join(root, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  const at = server.address();
  return {
    url: `http://127.0.0.1:${typeof at === 'object' && at ? at.port : port}`, asked,
    close: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }),
  };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const dir = join(fileURLToPath(new URL('..', import.meta.url)), 'site', 'dist');
  if (!existsSync(join(dir, 'index.html'))) { process.stderr.write('there is no site/dist: run `pnpm site:build`\n'); process.exit(1); }
  const site = await serveSite(dir, Number(process.argv[2] ?? 0));
  process.stdout.write(`the static copy is at ${site.url}. Press Ctrl+C to stop.\n`);
  const stop = (): void => { void site.close().then(() => process.exit(0)); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
