/**
 * The signup wizard's API (API.saas.signup.*; platform host only, no sign-in; docs/SAAS-DESIGN.md §5.4). `:id` is the
 * signup's PUBLIC id (uuid). The signup JWT travels as `Authorization: Bearer` (complete, and status for the handoff
 * link). Every route is throttled in memory on top of the DB-counted limits of the services; the POSTs refuse a
 * cross-site Origin (common/request.ts). The analytics cid of start is kept only when the visitor's `ecms_consent`
 * cookie holds the analytics consent (it feeds the server-side events). Phase 7: start also keeps the first touch
 * (`utmFirst`, analytics consent only) and the request's ad context (`signups.ad_ctx`: the consent cookie and the ids it
 * allows, never the IP); complete passes its own request, the only source of the IP of the server's `sign_up`.
 *   GET config · POST start · POST :id/otp/resend · POST :id/verify · POST :id/complete · GET :id/status · GET slug?s=[&id=] | ?name=[&nameEn=]
 * Also GET /api/public/form-token (the signed time trap of every public form; any host).
 */
import { Body, Controller, Get, Header, HttpCode, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  SAAS_PERIODS, SAAS_PLAN_CODE_RE, SIGNUP_LIMITS, STUDENTS_RANGES, type FormTokenResponse, type OtpChallengeInfo, type SignupSlugCheck, type SignupStartResponse,
  type SignupConfigResponse, type SignupStatusResponse, type SignupVerifyResponse,
} from '@ecms/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AnyHost, Public, SiteApi, SiteSafe } from '../../auth/decorators.js';
import { bearerToken } from '../../auth/guards/jwt-auth.guard.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx } from '../../core/tenancy/tenant-context.js';
import { FORM_TOKEN_MAX_AGE_SEC, FORM_TOKEN_MIN_SEC, issueFormToken } from '../common/form-guard.js';
import { adContextOf, liveRequest, ServerEvents } from '../analytics/server-events.js';
import { assertSameSite, storedConsent } from '../common/request.js';
import { EgMobileSchema, FirstTouchSchema, GOVERNORATE_VALUES, LangSchema, UtmSchema, idText } from '../common/schemas.js';
import { SignupConfigService } from './signup-config.js';
import { SignupService } from './signup.service.js';

export const SignupStartSchema = z.object({
  ownerName: z.string().trim().min(2, { error: 'required' }).max(120),
  phone: EgMobileSchema,
  consents: z.object({
    terms: z.literal(true, { error: 'consent_required' }),
    privacy: z.literal(true, { error: 'consent_required' }),
    marketing: z.boolean().default(false),
    versions: z.record(z.string().regex(/^[a-z_]{1,20}$/), z.string().max(40)).optional(),
  }),
  planCode: z.string().trim().regex(SAAS_PLAN_CODE_RE).nullish(),
  period: z.enum(SAAS_PERIODS).nullish(),
  utm: UtmSchema,
  utmFirst: FirstTouchSchema,
  cid: idText(100),
  lang: LangSchema,
  website: z.string().max(200).nullish(),
  formToken: z.string().max(200).nullish(),
});

export const SignupCompleteSchema = z.object({
  centerNameAr: z.string().trim().min(2, { error: 'required' }).max(120),
  centerNameEn: z.string().trim().max(120).nullish().transform((v) => v || null),
  slug: z.string().trim().toLowerCase().min(3, { error: 'slug_invalid' }).max(31, { error: 'slug_invalid' }),
  governorate: z.enum(GOVERNORATE_VALUES),
  studentsRange: z.enum(STUDENTS_RANGES),
  password: z.string().min(SIGNUP_LIMITS.passwordMin, { error: 'password_too_short' }).max(SIGNUP_LIMITS.passwordMax),
  /** the wizard's language now (the owner's language; absent = the start request's stays) */
  lang: z.enum(['ar', 'en']).optional(),
});

const VerifySchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, { error: 'otp_invalid' }) });
const ResendSchema = z.object({ lang: z.enum(['ar', 'en']).optional() }).nullish();

const T = (limit: number) => ({ default: { limit, ttl: 60_000 } });

/** 404 for anything but a uuid (like an unknown signup). */
function publicIdOf(id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new NotFoundException({ code: 'signup_not_found' });
  return id.toLowerCase();
}

// Phase 7 (§A.2): the marketing host only (never the console's)
@SiteApi()
@Public()
@Controller('api/public/signup')
export class SignupController {
  constructor(private readonly signup: SignupService, private readonly signupConfig: SignupConfigService, private readonly events: ServerEvents) {}

  /** GET API.saas.signup.config: the mode, the published texts, the legal versions, the sales WhatsApp. */
  @Throttle(T(60))
  @Get('config')
  @Header('Cache-Control', 'no-store')
  config(): Promise<SignupConfigResponse> {
    return this.signupConfig.config();
  }

  @Throttle(T(10))
  @Post('start')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async start(@Body(new ZodPipe(SignupStartSchema)) b: z.infer<typeof SignupStartSchema>, @Req() req: Request): Promise<SignupStartResponse> {
    assertSameSite(req);
    const analytics = !!storedConsent(req)?.analytics;
    const live = liveRequest(req, await this.events.measurementId());
    return this.signup.start({
      ownerName: b.ownerName, phoneE164: b.phone, consents: { terms: true, privacy: true, marketing: b.consents.marketing, versions: b.consents.versions },
      planCode: b.planCode ?? null, period: b.period ?? null, utm: b.utm, utmFirst: analytics ? b.utmFirst : null, adCtx: adContextOf(live, null),
      cid: analytics ? b.cid : null, lang: b.lang, website: b.website, formToken: b.formToken,
    }, req.ip ?? null);
  }

  @Throttle(T(10))
  @Post(':id/otp/resend')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  resend(@Param('id') id: string, @Body(new ZodPipe(ResendSchema)) b: z.infer<typeof ResendSchema>, @Req() req: Request): Promise<OtpChallengeInfo> {
    assertSameSite(req);
    return this.signup.resend(publicIdOf(id), b?.lang ?? ctx().lang, req.ip ?? null);
  }

  @Throttle(T(20))
  @Post(':id/verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  verify(@Param('id') id: string, @Body(new ZodPipe(VerifySchema)) b: z.infer<typeof VerifySchema>, @Req() req: Request): Promise<SignupVerifyResponse> {
    assertSameSite(req);
    return this.signup.verify(publicIdOf(id), b.code);
  }

  @Throttle(T(10))
  @Post(':id/complete')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async complete(@Param('id') id: string, @Body(new ZodPipe(SignupCompleteSchema)) b: z.infer<typeof SignupCompleteSchema>, @Req() req: Request): Promise<SignupStatusResponse> {
    assertSameSite(req);
    return this.signup.complete(publicIdOf(id), b, bearerToken(req), new Date(), liveRequest(req, await this.events.measurementId()));
  }

  @Throttle(T(120))
  @Get(':id/status')
  @Header('Cache-Control', 'no-store')
  status(@Param('id') id: string, @Req() req: Request): Promise<SignupStatusResponse> {
    return this.signup.status(publicIdOf(id), bearerToken(req));
  }

  @Throttle(T(60))
  @Get('slug')
  @Header('Cache-Control', 'no-store')
  slug(@Query('s') s: unknown, @Query('id') id: unknown, @Query('name') name: unknown, @Query('nameEn') nameEn: unknown): Promise<SignupSlugCheck> {
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    const slug = str(s, 64);
    if (slug) return this.signup.checkSlug(slug, str(id, 36) ? publicIdOf(str(id, 36)!) : null);
    const ar = str(name, 120);
    if (!ar) throw new NotFoundException({ code: 'not_found' });
    return this.signup.suggest(ar, str(nameEn, 120));
  }
}

/**
 * GET API.publicSite.formToken: a fresh time-trap token (FormTokenResponse), fetched when a form is shown — the centers'
 * sites and the marketing host (@SiteSafe: Phase 7).
 */
@AnyHost()
@SiteSafe()
@Public()
@Controller('api/public/form-token')
export class FormTokenController {
  @Throttle(T(60))
  @Get()
  @Header('Cache-Control', 'no-store')
  issue(): FormTokenResponse {
    return { token: issueFormToken(), minSec: FORM_TOKEN_MIN_SEC, maxAgeSec: FORM_TOKEN_MAX_AGE_SEC };
  }
}
