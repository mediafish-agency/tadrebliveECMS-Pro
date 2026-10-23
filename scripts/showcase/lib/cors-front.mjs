/**
 * The showcase stack's learning CDN front (scripts/showcase/stack.sh): the fake CDN of apps/api/test/fakes/fake-s3.ts
 * answers no CORS, while the real CDN's bucket rule answers the centers' origins — so the protected player, which fetches
 * the encrypted segments cross-origin, needs this front (the same as e2e/portal-learn-video-fake.ts `corsFront`).
 * GET / HEAD / OPTIONS only, ranges passed on, every answer with `Access-Control-Allow-Origin: *`; `/__health` answers.
 *
 *   node scripts/showcase/lib/cors-front.mjs --port 3694 --upstream http://127.0.0.1:3693
 */
import { createServer, request } from 'node:http';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
};
const port = Number(arg('port', '3694'));
const up = new URL(arg('upstream', 'http://127.0.0.1:3693'));
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Max-Age': '3000' };

createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    return res.end();
  }
  if (req.url === '/__health') {
    res.writeHead(200, { 'content-type': 'application/json', ...CORS });
    return res.end('{"ok":true}');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, CORS);
    return res.end();
  }
  const fwd = request({ host: up.hostname, port: up.port, method: req.method, path: req.url, headers: req.headers.range ? { range: req.headers.range } : {} }, (r) => {
    res.writeHead(r.statusCode ?? 502, { ...r.headers, ...CORS });
    r.pipe(res);
  });
  fwd.on('error', () => {
    res.writeHead(502, CORS);
    res.end();
  });
  fwd.end();
}).listen(port, '127.0.0.1');
