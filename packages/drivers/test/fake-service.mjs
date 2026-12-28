// A tiny stand-in for the pit service: answers GET /health with its pid and port.
import { createServer } from 'node:http';

const port = Number(process.env.PORT);
createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, pid: process.pid, port, home: process.env.HOME, root: process.env.SANDPIT_ROOT }));
    return;
  }
  res.writeHead(404);
  res.end();
}).listen(port, '127.0.0.1');
