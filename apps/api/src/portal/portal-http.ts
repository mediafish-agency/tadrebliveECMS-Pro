/**
 * The portal's HTTP helpers (p4-0, the lead's): its errors (PORTAL_ERRORS) and its refresh cookie — `__Host-ecms_prt`
 * in production (HttpOnly, Secure, SameSite=Strict, Path=/, host-only: every center isolated), `ecms_prt` on plain-http
 * development. 60 days, sliding: every rotation sets it again with the new token's expiry. It never collides with the
 * staff's `__Host-ecms_rt` (a staff member who is also a guardian holds both, independently). The cookie endpoints
 * (verify, link, refresh, logout) call assertSameOriginApiCall() (auth/cookies.ts: `X-ECMS: 1` + a same-host Origin).
 */
import { PORTAL_ERRORS, PORTAL_REFRESH_COOKIE, PORTAL_REFRESH_COOKIE_DEV, type PortalErrorCode } from '@ecms/shared';
import type { HttpException } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { isProd } from '../config/env.js';
import { tableError } from '../core/http/errors.js';

/** `throw portalError('portal_disabled')` — status and message from PORTAL_ERRORS. */
export const portalError = (code: PortalErrorCode, details?: Record<string, unknown>): HttpException => tableError(PORTAL_ERRORS, code, details);

export const portalRefreshCookieName = (): string => (isProd() ? PORTAL_REFRESH_COOKIE : PORTAL_REFRESH_COOKIE_DEV);

function cookieOptions(): CookieOptions {
  return { httpOnly: true, secure: isProd(), sameSite: 'strict', path: '/' };
}

export function setPortalRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(portalRefreshCookieName(), token, { ...cookieOptions(), expires: expiresAt });
}

export function clearPortalRefreshCookie(res: Response): void {
  res.clearCookie(portalRefreshCookieName(), cookieOptions());
}

/** The request carries the portal cookie at all (refresh answers 204 without it, like the staff's). */
export function hasPortalRefreshCookie(req: Request): boolean {
  const jar = req.cookies as Record<string, unknown> | undefined;
  return !!jar && Object.hasOwn(jar, portalRefreshCookieName());
}

export function readPortalRefreshCookie(req: Request): string | null {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[portalRefreshCookieName()];
  return typeof v === 'string' && v.length > 0 && v.length <= 200 ? v : null;
}
