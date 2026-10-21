/**
 * The portal's sign-in «الدخول إلى البوابة» (A6; p4-0 fixed the paths, methods and gates). All @PortalPublic(): 404
 * portal_disabled while the portal is closed. Every POST checks assertSameOriginApiCall() (auth/cookies.ts: `X-ECMS: 1`
 * + a same-host Origin — 403 csrf_header_missing / bad_origin) and is rate-limited (@Throttle per host + ip in memory,
 * and the DB-counted limits of limits.ts and the OTP service). Contract (docs/CONTRACTS.md «Phase 4»):
 *   POST request  PortalOtpRequest → 200 PortalOtpRequestResponse — the SAME answer and timing for every phone (a code
 *                 is created and counted for any phone, delivered only to a phone linked to a student now; the answer
 *                 leaves after a fixed floor, timing.ts). Errors, alike for every phone: 503 portal_otp_unavailable
 *                 (OTP_DELIVERY off / Odoo down: «اطلب رابط الدخول من المركز»), 429 portal_locked (10 failures in an
 *                 hour from this address, 1 hour), the OTP service's 429 otp_rate_limited (3 / 15 min and 6 / day per
 *                 phone and address, 12 / day per phone, 60 / hour per address — all per center), 503
 *                 otp_budget_exhausted (the center's daily cap, or this address's share of it: 10 a day), 429
 *                 otp_resend_too_soon, 422 otp_invalid / 410 otp_expired (resendOf), 422 validation (a phone that is
 *                 not an Egyptian mobile).
 *   POST verify   PortalOtpVerifyRequest → 200 PortalAuthResponse + the refresh cookie. The challenge must be this
 *                 center's and this phone's (else 422 otp_invalid), then OtpService.verify (422 otp_invalid with
 *                 attemptsLeft, 410 otp_expired, 429 otp_attempts_exceeded); 429 portal_locked (the phone on this
 *                 address, or 60 failures an hour from the address); 401 portal_no_access (no student now); 401
 *                 portal_revoked (a disabled identity).
 *   POST refresh  → 200 PortalAuthResponse + a rotated cookie; 204 (no body) without any portal cookie; 401
 *                 refresh_missing / refresh_invalid / refresh_reused (a reused token ends its whole family), 401
 *                 portal_no_access (the family ends), 401 portal_revoked — the cookie cleared on every 401.
 *   POST logout   → 204: this cookie's family revoked, the cookie cleared.
 *   POST link     PortalLinkRequest → 200 PortalAuthResponse + cookie: one answer for an unknown, used, expired or
 *                 malformed link (400 portal_link_invalid, also when the phone no longer sees the student the link was
 *                 issued for); 401 portal_no_access (the phone sees no student); 429 portal_locked (30 redemptions an
 *                 hour from one ip, any outcome).
 * Verify and link end the browser's previous portal session (its cookie) before starting the new one.
 * Phase 9 (L-A2, the code route's hunk):
 *   POST code     PortalCodeSignInRequest → 200 PortalAuthResponse + cookie («الدخول بكود الطالب», code-sign-in.ts):
 *                 the same timing floor for every outcome; 404 learn_code_off (learning not open, or the center's
 *                 student_sign_in without `code`), 401 learn_code_invalid (one answer for an unknown code, a wrong PIN, a
 *                 stopped credential), 429 learn_code_locked (10 failures of the code in an hour → 60 min; 30 failed
 *                 checks of the address in an hour), 401 portal_no_access (the student is outside learning's statuses).
 */
import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Throttle } from '@nestjs/throttler';
import { PortalOtpRequestSchema, PortalOtpVerifySchema, type PortalAuthResponse, type PortalOtpRequestResponse } from '@ecms/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { assertSameOriginApiCall } from '../../auth/cookies.js';
import { PortalPublic } from '../../auth/decorators.js';
import type { SessionMeta } from '../../auth/refresh-tokens.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { clearPortalRefreshCookie, hasPortalRefreshCookie, readPortalRefreshCookie, setPortalRefreshCookie } from '../portal-http.js';
import { PortalTokens } from '../portal-token.js';
import { PortalCodeSignIn, PortalCodeSignInSchema } from './code-sign-in.js';
import { PortalAuthService, type PortalAuthResult } from './portal-auth.service.js';
import { withTimingFloor } from './timing.js';

/** In-memory first line (per host + ip); the DB-counted limits are the real ones. */
const REQUEST_LIMIT = { default: { limit: 10, ttl: 60_000 } };
const VERIFY_LIMIT = { default: { limit: 20, ttl: 60_000 } };
const LINK_LIMIT = { default: { limit: 10, ttl: 60_000 } };
/** Phase 9: the code + PIN sign-in (the DB-counted locks are the real ones) */
const CODE_LIMIT = { default: { limit: 20, ttl: 60_000 } };
/** Every portal page load restores the session through refresh (as the staff's: floods only; tokens are 256-bit). */
const REFRESH_LIMIT = { default: { limit: 120, ttl: 60_000 } };

const metaOf = (req: Request): SessionMeta => ({ ip: req.ip ?? null, userAgent: req.header('user-agent') ?? null });

@Controller('api/portal/auth')
export class PortalAuthController {
  /** Phase 9 (L-A2): the code + PIN sign-in (no module change: built from what this controller can inject) */
  private readonly codeSignIn: PortalCodeSignIn;

  constructor(private readonly auth: PortalAuthService, tokens: PortalTokens, moduleRef: ModuleRef) {
    this.codeSignIn = new PortalCodeSignIn(tokens, moduleRef);
  }

  @PortalPublic()
  @Throttle(REQUEST_LIMIT)
  @Post('request')
  @HttpCode(200)
  request(@Body(new ZodPipe(PortalOtpRequestSchema)) body: z.infer<typeof PortalOtpRequestSchema>, @Req() req: Request): Promise<PortalOtpRequestResponse> {
    assertSameOriginApiCall(req);
    return withTimingFloor(() => this.auth.requestCode(body, req.ip ?? null));
  }

  @PortalPublic()
  @Throttle(VERIFY_LIMIT)
  @Post('verify')
  @HttpCode(200)
  async verify(
    @Body(new ZodPipe(PortalOtpVerifySchema)) body: z.infer<typeof PortalOtpVerifySchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response,
  ): Promise<PortalAuthResponse> {
    assertSameOriginApiCall(req);
    return this.withCookie(res, await this.auth.verifyCode(body, metaOf(req), readPortalRefreshCookie(req)));
  }

  @PortalPublic()
  @Throttle(REFRESH_LIMIT)
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<PortalAuthResponse | undefined> {
    assertSameOriginApiCall(req);
    if (!hasPortalRefreshCookie(req)) {
      res.status(204);
      return undefined;
    }
    try {
      return this.withCookie(res, await this.auth.refresh(readPortalRefreshCookie(req), metaOf(req)));
    } catch (e) {
      clearPortalRefreshCookie(res);
      throw e;
    }
  }

  @PortalPublic()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    assertSameOriginApiCall(req);
    await this.auth.logout(readPortalRefreshCookie(req));
    clearPortalRefreshCookie(res);
  }

  @PortalPublic()
  @Throttle(LINK_LIMIT)
  @Post('link')
  @HttpCode(200)
  async link(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<PortalAuthResponse> {
    assertSameOriginApiCall(req);
    const token = body && typeof body === 'object' ? (body as { token?: unknown }).token : undefined;
    return this.withCookie(res, await this.auth.redeemLink(token, metaOf(req), readPortalRefreshCookie(req)));
  }

  /** Phase 9 (L-A2): «الدخول بكود الطالب». */
  @PortalPublic()
  @Throttle(CODE_LIMIT)
  @Post('code')
  @HttpCode(200)
  async code(
    @Body(new ZodPipe(PortalCodeSignInSchema)) body: z.infer<typeof PortalCodeSignInSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response,
  ): Promise<PortalAuthResponse> {
    assertSameOriginApiCall(req);
    return this.withCookie(res, await withTimingFloor(() => this.codeSignIn.signIn(body, metaOf(req), readPortalRefreshCookie(req))));
  }

  private withCookie(res: Response, r: PortalAuthResult): PortalAuthResponse {
    setPortalRefreshCookie(res, r.refresh.token, r.refresh.expiresAt);
    return r.response;
  }
}
