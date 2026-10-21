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
 * and API), a CMS draft preview (`/__preview/<token>`, the editor's frame and the 24-hour share link), a center's
 * WhatsApp Business webhook key (`/api/public/wa/hook/<key>`, Phase 5), and the local learning store's file tokens
 * (`/api/public/learn-files/<token>`, Phase 9: a PDF link for 5 minutes, an upload PUT for an hour — p9-int).
 */
const SECRET_PATHS = /^(\/+[rs]|\/+__preview|\/+api\/+public\/+(?:receipts|results|wa\/+hook|learn-files))\/+[^/?#]*/i;
/** A signup's public id (`/api/public/signup/<id>/…`): it reads the signup's status, which carries the handoff link. */
const SIGNUP_ID = /^(\/+api\/+public\/+signup)\/+(?!(?:start|slug)(?:[/?#]|$))[^/?#]+/i;
/**
 * Token-bearing query / fragment parameters (`?token=`, `#handoff=` of the signup → center handoff, `access_token`…,
 * Meta's webhook handshake `hub.verify_token` (Phase 5),
 * and `t` — the portal's login link `/portal/login#t=<token>`, Phase 4: a fragment never reaches a server, but a URL
 * copied into a log line, an error report or a Referer-like field would carry it). Also percent-encoded (Q4-B2: some
 * messaging apps and link wrappers encode a link's `#` on the way, and `/portal/login%23t=<token>` reaches the server as a
 * PATH): the separator `%23` `%3F` `%26` `%3B`, `t` as `%74` / `%54`, `=` as `%3D` — each also encoded once more
 * (`%25…`); the value stops at the next separator, encoded or not.
 */
const PCT = '%(?:25)?';
const SEP = `(?:[?&#;]|${PCT}(?:23|26|3B|3F))`;
const NAME = `(?:token|access_token|handoff|key|sig|signature|t|hub\\.verify_token|${PCT}(?:74|54))`;
const EQ = `(?:=|${PCT}3D)`;
const SECRET_PARAMS = new RegExp(`(${SEP}${NAME}${EQ})(?:(?!${PCT}(?:23|26|3B))[^&#;])*`, 'gi');

/**
 * A request path (or originalUrl) safe to log: the token of a receipt link (`/r/<token>`,
 * `/api/public/receipts/<token>`), of a results link (`/s/<token>`, `/api/public/results/<token>`), of a draft preview
 * (`/__preview/<token>`) or a webhook key (`/api/public/wa/hook/<key>`) becomes `:token`, a signup's public id `:id`, and the value of a token-bearing parameter
 * (`token`, `access_token`, `handoff`, `key`, `sig`, `signature`, the portal login link's `t`) `:token`; the rest (and the rest of the query) is
 * kept. Anyone holding such a link sees what it opens, so it never reaches the logs.
 */
export function redactPath(url: string): string {
  return url.replace(SECRET_PATHS, '$1/:token').replace(SIGNUP_ID, '$1/:id').replace(SECRET_PARAMS, '$1:token');
}

/** Reuse X-Request-Id only when it comes from the local reverse proxy; otherwise mint one. */
export function requestIdFor(req: Request): string {
  const incoming = req.header('x-request-id');
  return incoming && RID_RE.test(incoming) && isLoopback(req.socket.remoteAddress) ? incoming : randomUUID();
}

/** `res.locals` key the exception filter sets for an expected 5xx (error-mapping.ts EXPECTED_UNAVAILABLE): its line is a warning. */
export const EXPECTED_ERROR_LOCAL = 'ecmsExpectedError';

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
    if (res.statusCode >= 500 && res.locals?.[EXPECTED_ERROR_LOCAL] === true) logger.warn(entry);
    else if (res.statusCode >= 500) logger.error(entry);
    else logger.log(entry);
  });
}
