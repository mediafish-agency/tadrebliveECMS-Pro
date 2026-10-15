/**
 * OTP_CENTER_ROUTE (Phase 5, wa-0's seam; M2 provides it — docs/PHASE5-PLAN.md §A «OTP routing»): a center's OWN WhatsApp
 * Business number as the delivery route of its `portal_login` codes. Signup and find-center always stay central.
 *
 *   ready(tenantId)        the route is usable now: WhatsApp ACTIVE for the center (available + notice + enabled + not
 *                          paused) + `wa_settings.otp_enabled` + the `otp` template APPROVED. Cached ≤
 *                          WA_LIMITS.otpReadinessCacheSec per center and dropped on any change of its settings / templates.
 *   resolve(tenantId, lang, resend?) the sender, or null (not ready → the central Odoo route; `resend` = a resend of that
 *                          challenge: after a refused / later-failed center send of it → null, central).
 *
 * With NO provider registered (wa-0, and any build without M2) OtpService behaves exactly as before Phase 5:
 * deliveryAvailableFor(t) === deliveryAvailable(), every code goes through Odoo, `otp_challenges.route` = 'central'.
 *
 * M2's OtpService.send() (commerce/otp/**): resolve the route BEFORE the budget step; a center-route send is exempt from
 * the platform's `portalPerCenterDaily` (the center's daily_otp_cap and every per-phone / per-IP limit still apply); the
 * idempotency row `wa_otp_sends (idem_key 'otp:<challenge>:<n>')` is written before the Meta call (no code, no phone);
 * a send REFUSED before Meta accepted it falls back, in the same run(), to the central route with the SAME code;
 * `otp_challenges.route` records which route delivered it.
 */
import type { Lang } from '@ecms/shared';
import type { OtpDeliveryResult } from './otp-delivery.js';

/** One code through the center's number (the `otp` AUTHENTICATION template in `lang`). */
export interface OtpCenterSendRequest {
  tenantId: number;
  challengeId: string;
  sendCount: number;
  phoneE164: string;
  code: string;
  lang: Lang;
}

/**
 * The outcome: `sent` = Meta accepted it (channel 'whatsapp'); `refused` = Meta refused it BEFORE accepting (a 4xx: the
 * number is not on WhatsApp, the template is paused…) — the caller falls back to the central route with the same code;
 * neither = ambiguous (a timeout after the request left): NO fallback (the code may arrive twice otherwise), recorded failed.
 */
export interface OtpCenterSendResult extends OtpDeliveryResult {
  refused: boolean;
}

export interface OtpCenterSender {
  send(r: OtpCenterSendRequest): Promise<OtpCenterSendResult>;
}

export interface OtpCenterRoute {
  ready(tenantId: number): Promise<boolean>;
  /** `resend`: a resend of this challenge — an earlier center send of it Meta refused or failed later → null (central) */
  resolve(tenantId: number, lang: Lang, resend?: { challengeId: string }): Promise<OtpCenterSender | null>;
  /** Drop the cached readiness of a center (its settings or templates changed). */
  invalidate(tenantId: number): void;
}

/** The DI token (M2 provides it in its module; OtpService finds it lazily with `{ strict: false }`, null without it). */
export const OTP_CENTER_ROUTE = Symbol('OTP_CENTER_ROUTE');
