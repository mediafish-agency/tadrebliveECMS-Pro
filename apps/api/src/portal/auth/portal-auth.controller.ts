/**
 * The portal's sign-in «الدخول إلى البوابة» (A6 fills the bodies; p4-0 fixed the paths, methods and gates). All
 * @PortalPublic(): 404 portal_disabled while the portal is closed. Every POST checks assertSameOriginApiCall()
 * (auth/cookies.ts) and is rate-limited (@Throttle + the DB-counted limits). Contract (docs/CONTRACTS.md «Phase 4»):
 *   POST request  PortalOtpRequest → PortalOtpRequestResponse — the SAME answer and timing for every phone: OtpService
 *                 .issue/resend({purpose: 'portal_login', tenantId, budgetCap: settings.dailyOtpCap, prefer: smsFallback ?
 *                 'whatsapp_first' : 'whatsapp_only', deliver: <linked now>, background: true}); 503
 *                 portal_otp_unavailable when OtpService.deliveryAvailable() is false; 429 portal_locked after
 *                 PORTAL_LIMITS.failuresPerHourLock failures of the phone in an hour (portal_auth_attempts).
 *   POST verify   PortalOtpVerifyRequest → PortalAuthResponse + cookie: OtpService.verify(…, 'portal_login'), then the
 *                 verified challenge must be THIS center's (tenantId) and phoneHash(phone) its phone_hash; the phone must
 *                 still be linked (PORTAL_ACCESS_RESOLVER); the identity is created at its first login; a new refresh
 *                 family (newFamilyId(token_version), RefreshTokens with PORTAL_REFRESH_TTL_MS); ≤ 5 live families
 *                 (the oldest revoked); failures counted in portal_auth_attempts.
 *   POST refresh  → PortalAuthResponse + a rotated cookie; 204 (no body, no-store) without any portal cookie; reuse
 *                 detection and stale families exactly as auth.service.ts; a phone no longer linked → 401 portal_no_access.
 *   POST logout   → 204: revokes this cookie's family, clears the cookie.
 *   POST link     PortalLinkRequest → PortalAuthResponse + cookie: sha256(token) → an unused, unexpired
 *                 portal_login_links row (used_at set in the same transaction); one answer for unknown / used / expired
 *                 (400 portal_link_invalid); PORTAL_LIMITS.linkAttemptsPerIpPerHour per ip hash.
 */
import { Controller, HttpCode, Post } from '@nestjs/common';
import { PortalPublic } from '../../auth/decorators.js';
import { portalNotImplemented } from '../not-implemented.js';

@Controller('api/portal/auth')
export class PortalAuthController {
  @PortalPublic()
  @Post('request')
  @HttpCode(200)
  request(): never {
    throw portalNotImplemented();
  }

  @PortalPublic()
  @Post('verify')
  @HttpCode(200)
  verify(): never {
    throw portalNotImplemented();
  }

  @PortalPublic()
  @Post('refresh')
  @HttpCode(200)
  refresh(): never {
    throw portalNotImplemented();
  }

  @PortalPublic()
  @Post('logout')
  @HttpCode(204)
  logout(): never {
    throw portalNotImplemented();
  }

  @PortalPublic()
  @Post('link')
  @HttpCode(200)
  link(): never {
    throw portalNotImplemented();
  }
}
