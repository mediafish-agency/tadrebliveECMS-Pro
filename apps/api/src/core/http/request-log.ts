/** Request id + access log (JSON via the app's ConsoleLogger in production; errors are always logged). */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { isProd } from '../../config/env.js';
import { isLoopback } from '../tenancy/host.js';
import type { ReqCtx } from '../tenancy/tenant-context.js';

const logger = new Logger('http');
const RID_RE = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Paths that carry a secret in their next segment: a receipt's public link and a student's results link (web route
 * and API).
 */
const SECRET_PATHS = /^(\/+[rs]|\/+api\/+public\/+(?:receipts|results))\/+[^/?#]*/i;

/**
 * A request path (or originalUrl) safe to log: the token of a receipt link (`/r/<token>`,
 * `/api/public/receipts/<token>`) or of a results link (`/s/<token>`, `/api/public/results/<token>`) becomes `:token`;
 * the rest (and a query string) is kept. Anyone holding the link sees the receipt or the marks, so it never reaches the
 * logs.
 */
export function redactPath(url: string): string {
  return url.replace(SECRET_PATHS, '$1/:token');
}

/** Reuse X-Request-Id only when it comes from the local reverse proxy; otherwise mint one. */
export function requestIdFor(req: Request): string {
  const incoming = req.header('x-request-id');
  return incoming && RID_RE.test(incoming) && isLoopback(req.socket.remoteAddress) ? incoming : randomUUID();
}

export function attachRequestLog(req: Request, res: Response, c: ReqCtx): void {
  const started = process.hrtime.bigint();
  const verbose = isProd();
  res.on('finish', () => {
    if (res.statusCode < 500 && (!verbose || (c.kind === 'public' && res.statusCode < 400))) return; // health / tls-ask probes are noise
    const entry = {
      rid: c.requestId,
      method: req.method,
      path: redactPath(req.originalUrl.split('?')[0] ?? ''),
      status: res.statusCode,
      ms: Number((process.hrtime.bigint() - started) / 1_000_000n),
      kind: c.kind,
      tenant: c.tenant?.slug,
      user: c.user?.id,
      ip: c.ip,
    };
    if (res.statusCode >= 500) logger.error(entry);
    else logger.log(entry);
  });
}
