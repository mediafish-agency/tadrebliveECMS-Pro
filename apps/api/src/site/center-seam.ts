/**
 * The ecms-site CENTER-HOST seam (Phase 3 step 0 `p3-0`; the LEAD's file — read-only for S2 and I2). server.ts asks the
 * center handler (S2: site/center-handler.ts and site/center-*.ts) for the answer of every GET / HEAD on a host that is
 * not the platform's, and writes it. Anything else is the FAIL-OPEN fallback, exactly what ecms-site answered before
 * Phase 3 (docs/SAAS-DESIGN.md §1.2 / §6):
 *  - the handler answers null (an unknown host, an unpublished or switched-off center, a path that is not one of its
 *    pages) → robots.txt `Disallow: /`, every other path the SPA's index.html bytes (no-cache, no CSP header; the index's
 *    weak ETag, so a revalidation is a 304);
 *  - the handler THROWS, or takes longer than CENTER_ANSWER_TIMEOUT_MS → the same fallback, logged
 *    (`site_center_failed`), so a renderer bug never breaks a center's `/` or its staff links.
 * The handler never writes to the response itself: it returns the whole answer, so a failure half-way is impossible.
 * The only deliberate non-200 answers are its 404 page (a published site's unknown page) and the 503 page of a locked /
 * suspended center (`Retry-After`, noindex).
 */
import type { IncomingMessage } from 'node:http';

/** What the handler sees of a request (no body: GET / HEAD only). */
export interface CenterSiteRequest {
  method: 'GET' | 'HEAD';
  /** normalized (lowercase, no port, no trailing dot) */
  host: string;
  /** the Host header as sent (development origins embed it, with the port) */
  hostHeader: string;
  /** the raw path, no query */
  path: string;
  /** the raw query, without '?' */
  search: string;
  /** If-None-Match, for a 304 */
  ifNoneMatch: string | undefined;
  /** the client's address as Caddy appended it (server.ts clientIp) */
  clientIp: string;
  /** the request itself, for anything else the handler reads (headers) — never its body */
  raw: IncomingMessage;
}

/** A complete answer: written as is (status, headers, body; HEAD drops the body). */
export interface CenterAnswer {
  status: number;
  headers: Record<string, string>;
  body: Buffer | string;
}

export interface CenterSiteHandler {
  /** The answer for a center-host request, or null = the fail-open fallback (today's behaviour). */
  answer(req: CenterSiteRequest): Promise<CenterAnswer | null>;
  /**
   * `/__site/purge {scope: 't:<id>'}` (server.ts): forget everything cached of this center — its snapshot AND its hosts
   * (the status / access the 503 page depends on: the refresher's availability watch purges on a change). Optional.
   */
  purge?(tenantId: number): void;
}

/** A handler that never answers: everything falls back (ecms-site as before Phase 3). */
export const NO_CENTER_SITES: CenterSiteHandler = { answer: async () => null };

/** A slower answer than this is abandoned for the fallback (the render keeps running; its result is dropped). */
export const CENTER_ANSWER_TIMEOUT_MS = 3_000;

/** Ask `handler`, falling back (null) on a throw or a timeout; `onError` logs why. */
export async function centerAnswerOrFallback(
  handler: CenterSiteHandler, req: CenterSiteRequest, onError: (reason: string) => void, timeoutMs = CENTER_ANSWER_TIMEOUT_MS,
): Promise<CenterAnswer | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<'timeout'>((done) => { timer = setTimeout(() => done('timeout'), timeoutMs); timer.unref?.(); });
    const out = await Promise.race([handler.answer(req), timeout]);
    if (out === 'timeout') {
      onError('timeout');
      return null;
    }
    if (out && (!Number.isInteger(out.status) || out.status < 200 || out.status > 599)) {
      onError(`bad status ${String(out.status)}`);
      return null;
    }
    return out;
  } catch (e) {
    onError(String((e as Error)?.message ?? e));
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
