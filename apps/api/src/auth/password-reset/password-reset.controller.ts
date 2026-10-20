/**
 * «نسيت كلمة المرور؟» of a center OWNER (API.auth.passwordReset.*; @ecms/shared owner-reset.ts; the service next door).
 * Center hosts only (no @AnyHost: the platform and marketing hosts answer 404), public (no session), never gated by the
 * center's subscription (a locked center's owner must be able to sign in to pay). Both POSTs check
 * assertSameOriginApiCall() (`X-ECMS: 1` + a same-host Origin: a page elsewhere cannot make its visitors' browsers send
 * codes to an owner's number) and are rate-limited in memory per host + ip on top of the DB-counted limits.
 *   POST request  OwnerResetRequest → 200 OwnerResetRequestResponse — the SAME answer for every number, released after
 *                 the portal's fixed floor (portal/auth/timing.ts). 503 reset_unavailable (OTP delivery off / mediafish
 *                 unavailable), 429 reset_too_soon {retryAfterSec} / reset_rate_limited, 422 validation — alike for every
 *                 number.
 *   POST confirm  OwnerResetConfirmRequest → 200 OwnerResetConfirmResponse. 422 reset_code_invalid {attemptsLeft?}, 429
 *                 reset_code_locked, 422 validation (a mobile that is not Egyptian, a code that is not 6 digits, a
 *                 password outside OWNER_RESET_LIMITS).
 */
import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OWNER_RESET_LIMITS, toLatinDigits, type OwnerResetConfirmResponse, type OwnerResetRequestResponse } from '@ecms/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { EgMobileSchema } from '../../commerce/common/schemas.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx } from '../../core/tenancy/tenant-context.js';
import { withTimingFloor } from '../../portal/auth/timing.js';
import { assertSameOriginApiCall } from '../cookies.js';
import { Public } from '../decorators.js';
import { OwnerPasswordResetService } from './password-reset.service.js';

export const OwnerResetRequestSchema = z.object({
  mobile: EgMobileSchema,
  lang: z.enum(['ar', 'en']).optional(),
});

export const OwnerResetConfirmSchema = z.object({
  mobile: EgMobileSchema,
  code: z.string().max(40).transform((v) => toLatinDigits(v).replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/, { error: 'reset_code_format' })),
  password: z.string().min(OWNER_RESET_LIMITS.passwordMin, { error: 'password_too_short' }).max(OWNER_RESET_LIMITS.passwordMax, { error: 'password_too_long' }),
});

/** In-memory first line (per host + ip); the DB-counted limits of OWNER_RESET_LIMITS are the real ones. */
const REQUEST_LIMIT = { default: { limit: 5, ttl: 60_000 } };
const CONFIRM_LIMIT = { default: { limit: 10, ttl: 60_000 } };

@Controller('api/auth/password-reset')
export class OwnerPasswordResetController {
  constructor(private readonly reset: OwnerPasswordResetService) {}

  @Public()
  @Throttle(REQUEST_LIMIT)
  @Post('request')
  @HttpCode(200)
  request(@Body(new ZodPipe(OwnerResetRequestSchema)) b: z.infer<typeof OwnerResetRequestSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<OwnerResetRequestResponse> {
    assertSameOriginApiCall(req);
    res.setHeader('Cache-Control', 'no-store');
    return withTimingFloor(() => this.reset.request(b.mobile, b.lang ?? ctx().lang, req.ip ?? null));
  }

  @Public()
  @Throttle(CONFIRM_LIMIT)
  @Post('confirm')
  @HttpCode(200)
  confirm(@Body(new ZodPipe(OwnerResetConfirmSchema)) b: z.infer<typeof OwnerResetConfirmSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<OwnerResetConfirmResponse> {
    assertSameOriginApiCall(req);
    res.setHeader('Cache-Control', 'no-store');
    return this.reset.confirm(b.mobile, b.code, b.password);
  }
}
