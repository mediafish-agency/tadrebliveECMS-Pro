/**
 * Request-level checks and contexts shared by the public commerce endpoints (docs/SAAS-DESIGN.md §1.6, §5.4, §5.5;
 * docs/PRIVACY.md P8, P12):
 *  - sameSiteOrigin() / assertSameSite(): the API parses urlencoded bodies too (Nest's default), so a page elsewhere
 *    could make its visitors' browsers post to a public endpoint (start find-center OTP sends to owner phones from
 *    thousands of addresses, submit forms). A browser always sends Origin with a cross-site POST: a foreign or opaque
 *    (`null`) Origin is refused; no Origin at all (an old browser's no-JS form post, a server) passes;
 *  - storedConsent(): the visitor's `ecms_consent` cookie (written by site.js, read by the signup wizard), the server's
 *    own record of what a beacon or a signup claims: analytics data is used only when the cookie holds that consent;
 *  - visitorAudit() / detachedContext(): platform_audit rows written while serving a visitor (signup, handoff) are
 *    written outside the request's context, so they never carry the visitor's raw ip (platform/audit.ts records the
 *    request's ip; only the daily-salted ip_hash of a public visitor is ever stored).
 */
import { CONSENT_COOKIE, parseConsentCookie, type ConsentState } from '@ecms/shared';
import type { Request } from 'express';
import { normalizeHost } from '../../core/tenancy/host.js';
import { runWithContext, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { platformAuditLog } from '../../platform/audit.js';
import { saasError } from './messages.js';

/** false when the browser says the request was posted from another site (or from an opaque origin). */
export function sameSiteOrigin(req: Request): boolean {
  const origin = req.header('origin');
  if (!origin) return true;
  if (origin === 'null') return false;
  try {
    return normalizeHost(new URL(origin).host) === normalizeHost(req.hostname);
  } catch {
    return false;
  }
}

/** 422 form_rejected (reason `origin`) for a cross-site post. */
export function assertSameSite(req: Request): void {
  if (!sameSiteOrigin(req)) throw saasError('form_rejected', { reason: 'origin' });
}

/** The consent stored in the visitor's `ecms_consent` cookie, or null (none, or not in the cookie's format). */
export function storedConsent(req: Request): ConsentState | null {
  const raw = (req.cookies as Record<string, unknown> | undefined)?.[CONSENT_COOKIE];
  return parseConsentCookie(typeof raw === 'string' ? raw : null);
}

/** A context of its own (no request, no user, no ip): background work that outlives a visitor's request. */
export const detachedContext = (): ReqCtx => ({ kind: 'public', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: '' });

/** platform_audit for something a visitor did (never their raw ip). */
export function visitorAudit(action: string, tenantId: number | null, details?: Record<string, unknown>): Promise<void> {
  return runWithContext(detachedContext(), () => platformAuditLog(action, tenantId, details));
}
