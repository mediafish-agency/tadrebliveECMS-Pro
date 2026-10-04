/** Refresh-token cookie: host-only (per-center isolation), HttpOnly, SameSite=Strict, Path=/. */
import { ForbiddenException } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { isProd } from '../config/env.js';
import { normalizeHost } from '../core/tenancy/host.js';

/** `__Host-` requires Secure, so plain-http development uses a non-prefixed name. */
export const refreshCookieName = (): string => (isProd() ? '__Host-ecms_rt' : 'ecms_rt');

function cookieOptions(): CookieOptions {
  return { httpOnly: true, secure: isProd(), sameSite: 'strict', path: '/' };
}

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(refreshCookieName(), token, { ...cookieOptions(), expires: expiresAt });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(refreshCookieName(), cookieOptions());
}

/** true when the request carries a refresh cookie at all, whatever its value (empty, oversized, expired, revoked…). */
export function hasRefreshCookie(req: Request): boolean {
  const jar = req.cookies as Record<string, unknown> | undefined;
  return !!jar && Object.hasOwn(jar, refreshCookieName());
}

export function readRefreshCookie(req: Request): string | null {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[refreshCookieName()];
  return typeof v === 'string' && v.length > 0 && v.length <= 200 ? v : null;
}

/**
 * CSRF guard for cookie-authenticated endpoints (refresh, logout): the SPA always sends `X-ECMS: 1`
 * (a custom header forces a CORS preflight cross-site), and a present Origin must be this host.
 */
export function assertSameOriginApiCall(req: Request): void {
  if (req.header('x-ecms') !== '1') throw new ForbiddenException({ code: 'csrf_header_missing' });
  const origin = req.header('origin');
  if (!origin) return;
  let originHost: string | null = null;
  try {
    originHost = normalizeHost(new URL(origin).host);
  } catch {
    originHost = null;
  }
  if (!originHost || originHost !== normalizeHost(req.hostname)) throw new ForbiddenException({ code: 'bad_origin' });
}
