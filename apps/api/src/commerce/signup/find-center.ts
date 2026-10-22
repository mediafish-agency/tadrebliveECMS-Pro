/**
 * «نسيت رابط مركزك؟» (docs/SAAS-DESIGN.md §5.5; API.saas.findCenter.*, platform host, no sign-in; S1's /signin?find=1
 * calls it from site.js):
 *  1. start {phone}: a `find_center` challenge is created and counted for ANY phone — the code is delivered only when
 *     the phone owns a center (tenants.owner_phone), in the background, so the answer (and its timing) is identical
 *     either way, and `otp.channel` is always null;
 *  2. verify {challengeId, code}: the owner's centers, matched by the challenge's phone hash (the raw phone is never
 *     stored). Meta authentication templates carry only codes: links are never sent in a message.
 * With OTP delivery off, start answers 503 otp_not_configured for every phone. Both POSTs refuse a cross-site Origin
 * (common/request.ts): a page elsewhere must not make its visitors' browsers send codes to owner phones.
 */
import { randomUUID } from 'node:crypto';
import { Body, Controller, HttpCode, Injectable, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OTP_LIMITS, type FindCenterStartResponse, type FindCenterVerifyResponse, type FoundCenter, type Lang } from '@ecms/shared';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { Public, SiteApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { tenants } from '../../db/platform.schema.js';
import { honeypotFilled } from '../common/form-guard.js';
import { limitAddress, phoneHash } from '../common/keys.js';
import { saasError } from '../common/messages.js';
import { assertSameSite } from '../common/request.js';
import { EgMobileSchema, LangSchema } from '../common/schemas.js';
import { OtpService } from '../otp/otp.service.js';
import { getSetting, platformConn } from '../settings/platform-settings.js';
import { centerUrls } from './signup.service.js';

export const FindCenterStartSchema = z.object({ phone: EgMobileSchema, lang: LangSchema, website: z.string().max(200).nullish() });
export const FindCenterVerifySchema = z.object({
  challengeId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, { error: 'otp_invalid' }),
  code: z.string().trim().regex(/^\d{6}$/, { error: 'otp_invalid' }),
});

const LIVE: ('active' | 'suspended')[] = ['active', 'suspended'];

@Injectable()
export class FindCenterService {
  constructor(private readonly otp: OtpService) {}

  async start(phoneE164: string, lang: Lang, ip: string | null, website?: string | null): Promise<FindCenterStartResponse> {
    const ttl = (await getSetting('otp')).ttlSec;
    const info = { channel: null, resendAfterSec: OTP_LIMITS.resendCooldownSec, expiresInSec: ttl };
    // a bot: the same answer, nothing stored or sent
    if (honeypotFilled(website)) return { challengeId: randomUUID(), otp: info };
    if (!this.otp.deliveryAvailable()) throw saasError('otp_not_configured');
    const owner = await platformConn().select({ id: tenants.id }).from(tenants)
      .where(and(eq(tenants.ownerPhone, phoneE164), inArray(tenants.status, LIVE))).limit(1);
    const r = await this.otp.issue({ purpose: 'find_center', phoneE164, lang, ip, deliver: owner.length > 0, background: true, prefer: 'sms_first' });
    return { challengeId: r.challengeId, otp: info };
  }

  async verify(challengeId: string, code: string): Promise<FindCenterVerifyResponse> {
    const v = await this.otp.verify(challengeId, code, 'find_center');
    const rows = await platformConn().select({ slug: tenants.slug, nameAr: tenants.nameAr, nameEn: tenants.nameEn, ownerPhone: tenants.ownerPhone }).from(tenants)
      .where(and(inArray(tenants.status, LIVE), isNotNull(tenants.ownerPhone))).orderBy(tenants.id);
    const centers: FoundCenter[] = rows.filter((t) => phoneHash(t.ownerPhone!) === v.phoneHash)
      .map((t) => ({ slug: t.slug, nameAr: t.nameAr, nameEn: t.nameEn, url: centerUrls(t.slug).login }));
    return { centers };
  }
}

// Phase 7 (§A.2): the marketing host only (never the console's)
@SiteApi()
@Public()
@Controller('api/public/find-center')
export class FindCenterController {
  constructor(private readonly find: FindCenterService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('start')
  @HttpCode(200)
  start(@Body(new ZodPipe(FindCenterStartSchema)) b: z.infer<typeof FindCenterStartSchema>, @Req() req: Request): Promise<FindCenterStartResponse> {
    assertSameSite(req);
    // the per-address OTP limits count an IPv6 client by its /64 (limitAddress), as the app's find-center (P8-Q)
    return this.find.start(b.phone, b.lang, limitAddress(req.ip ?? null), b.website);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('verify')
  @HttpCode(200)
  verify(@Body(new ZodPipe(FindCenterVerifySchema)) b: z.infer<typeof FindCenterVerifySchema>, @Req() req: Request): Promise<FindCenterVerifyResponse> {
    assertSameSite(req);
    return this.find.verify(b.challengeId, b.code);
  }
}
