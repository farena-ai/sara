// G11 test double for SearXNG on 127.0.0.1:<port>: /search?format=json answers like SearXNG when its
// settings allow JSON (argv[3] === 'json'), else 403 as the real one does. Exits after 2 minutes.
import { createServer } from 'node:http';

const port = Number(process.argv[2]);
const json = process.argv[3] === 'json';
const server = createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x');
  if (u.pathname === '/healthz') return res.end('OK');
  if (u.pathname === '/search' && u.searchParams.get('format') === 'json') {
    if (!json) {
      res.statusCode = 403;
      return res.end('Forbidden');
    }
    res.setHeader('content-type', 'application/json');
    const q = u.searchParams.get('q') ?? '';
    return res.end(JSON.stringify({ query: q, results: [{ title: `Result for ${q}`, url: 'https://example.org/one', content: 'A local SearXNG answer.' }, { title: 'Second', url: 'https://example.org/two', content: 'Another.' }] }));
  }
  res.statusCode = 404;
  res.end();
});
server.listen(port, '127.0.0.1');
setTimeout(() => process.exit(0), 120_000);
