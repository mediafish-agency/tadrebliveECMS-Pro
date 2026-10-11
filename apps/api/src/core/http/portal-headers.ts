/**
 * Every portal answer is private and never indexed (docs/SAAS-DESIGN.md §7 «Privacy», p4-0): `/api/portal/*` (the
 * guardians' data and sign-in) and `/api/portal-admin/*` (the staff's view of phones and sessions) get
 * `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow` BEFORE anything runs — errors (404 portal_disabled,
 * 401, 429…) and Nest's own 404 included. A handler never sets a cache header of its own there.
 */
import type { NextFunction, Request, Response } from 'express';

/** `/api/portal`, `/api/portal/…`, `/api/portal-admin`, `/api/portal-admin/…` (any case, doubled slashes too). */
export const PORTAL_API_PATH = /^\/+api\/+portal(?:-admin)?(?:\/|$)/i;

export function portalResponseHeaders(req: Request, res: Response, next: NextFunction): void {
  if (PORTAL_API_PATH.test(req.path)) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
}
