/**
 * The ecms-site HTTP handler (p1-0 skeleton; work package S1 replaces the page branch with the site-kit renderer).
 * GET / HEAD only (405 otherwise), `X-ECMS-Renderer: site` on every response, /__site/* only from loopback without
 * proxy headers (S1 adds the X-ECMS-Site-Key check, HKDF from ECMS_SECRET_KEY), and 503 for every page until then.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { SITE_INTERNAL_PATHS, SITE_INTERNAL_PREFIX, SITE_RENDERER_HEADER, SITE_RENDERER_VALUE } from '@ecms/shared';
import { isLoopback } from '../core/tenancy/host.js';

/** /__site/* comes from the API on this machine only: never through Caddy (which answers 404 there anyway). */
export function isInternalCaller(req: IncomingMessage): boolean {
  return isLoopback(req.socket.remoteAddress) && !req.headers['x-forwarded-for'] && !req.headers['via'];
}

export function handle(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader(SITE_RENDERER_HEADER, SITE_RENDERER_VALUE);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }).end('Method Not Allowed');
    return;
  }
  const path = (req.url ?? '/').split('?')[0]!;
  if (path.startsWith(SITE_INTERNAL_PREFIX)) {
    if (isInternalCaller(req) && path === SITE_INTERNAL_PATHS.health) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ ok: true, renderer: 'skeleton' }));
      return;
    }
    res.writeHead(404).end();
    return;
  }
  res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '60', 'X-Robots-Tag': 'noindex' })
    .end('ECMS Pro');
}

export const createSiteServer = (): Server => createServer(handle);
