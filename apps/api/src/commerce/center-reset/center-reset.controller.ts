/**
 * «إعادة تهيئة بيانات المركز» of the center's OWNER (API.centerReset.*; @ecms/shared center-wipe.ts; the service next
 * door). Center hosts only (no @AnyHost: the platform and marketing hosts answer 404), signed in — the owner only (403
 * owner_only for anyone else), behind the platform setting `centerReset.owner` (403 center_reset_off). Both POSTs check
 * assertSameOriginApiCall() (`X-ECMS: 1` + a same-host Origin) and are rate-limited in memory per host + ip on top of
 * the DB-counted CENTER_RESET_LIMITS; every answer is `Cache-Control: no-store`.
 *   GET  info     → CenterResetInfo
 *   POST code     CenterResetCodeRequest {confirm, lang?} → CenterResetCodeResponse. 422 reset_confirm_mismatch, 503
 *                 otp_unavailable, 429 reset_too_soon {retryAfterSec} / reset_rate_limited
 *   POST confirm  CenterResetConfirmRequest {confirm, code} → 202 CenterResetConfirmResponse (the center answers 503
 *                 tenant_resetting from now on). 422 reset_confirm_mismatch / reset_code_invalid {attemptsLeft?}, 429
 *                 reset_code_locked, 409 wipe_in_progress / tenant_bad_state
 */
import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { toLatinDigits, type CenterResetCodeResponse, type CenterResetConfirmResponse, type CenterResetInfo } from '@ecms/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { assertSameOriginApiCall } from '../../auth/cookies.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx } from '../../core/tenancy/tenant-context.js';
import { CenterResetService } from './center-reset.service.js';

export const CenterResetCodeSchema = z.object({
  confirm: z.string().max(64),
  lang: z.enum(['ar', 'en']).optional(),
});

export const CenterResetConfirmSchema = z.object({
  confirm: z.string().max(64),
  code: z.string().max(40).transform((v) => toLatinDigits(v).replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/, { error: 'reset_code_format' })),
});

/** In-memory first line (per host + ip); the DB-counted limits of CENTER_RESET_LIMITS are the real ones. */
const CODE_LIMIT = { default: { limit: 5, ttl: 60_000 } };
const CONFIRM_LIMIT = { default: { limit: 10, ttl: 60_000 } };

@Controller('api/center-reset')
export class CenterResetController {
  constructor(private readonly reset: CenterResetService) {}

  @Get()
  info(@Res({ passthrough: true }) res: Response): Promise<CenterResetInfo> {
    res.setHeader('Cache-Control', 'no-store');
    return this.reset.info();
  }

  @Throttle(CODE_LIMIT)
  @Post('code')
  @HttpCode(200)
  code(@Body(new ZodPipe(CenterResetCodeSchema)) b: z.infer<typeof CenterResetCodeSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<CenterResetCodeResponse> {
    assertSameOriginApiCall(req);
    res.setHeader('Cache-Control', 'no-store');
    return this.reset.code(b.confirm, b.lang ?? ctx().lang, req.ip ?? null);
  }

  @Throttle(CONFIRM_LIMIT)
  @Post('confirm')
  @HttpCode(202)
  confirm(@Body(new ZodPipe(CenterResetConfirmSchema)) b: z.infer<typeof CenterResetConfirmSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<CenterResetConfirmResponse> {
    assertSameOriginApiCall(req);
    res.setHeader('Cache-Control', 'no-store');
    return this.reset.confirm(b.confirm, b.code);
  }
}
