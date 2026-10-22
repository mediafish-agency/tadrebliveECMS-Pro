/**
 * «نسيت عنوان المركز؟» in the «ECMS Pro» app (P8-A4; docs/PHASE8-APPS-PLAN.md §2.8; CONTRACTS «Phase 8 — step 0»):
 *   POST MOBILE_PATHS.publicApp.findCenterStart  {phone, lang}       → AppFindCenterStartResponse
 *   POST MOBILE_PATHS.publicApp.findCenterVerify {challengeId, code} → AppFindCenterVerifyResponse
 * `@SiteApi() @Public() @MobileApi()`: the marketing host only (Caddy's allowlist lets `/api/public/*` through), and
 * closed — 404 `mobile_disabled`, before anything is read — while the platform setting `apps.mobile` lists NO center (the
 * gate's step 1, auth/guards/mobile-gate.guard.ts: find-center sends codes, so it stays shut while the app is off);
 * P8-A1's steps 2–3 add the client header and the Origin (no version gate here).
 *
 *  1. start: an `app_find_center` challenge is created and counted for ANY phone — per number together with signup and
 *     find-center, per address in a group of its own (40 an hour: carrier NAT), find-center's daily number counted on its
 *     own, and per DEVICE 5 an hour (OTP_LIMITS.perDevicePerHourAppFind: the X-ECMS-Device hash the gate put on
 *     ctx().app, stored on the challenge — commerce/otp/otp-policy.ts, otp.service.ts) — and the code is
 *     delivered only when the phone matches a center, in the BACKGROUND: the answer and its timing are the same for every
 *     phone, and `otp.channel` is always null. Delivery off on this server: 503 otp_not_configured for every phone.
 *  2. verify: the centers the verified phone matches, by the challenge's phone HASH (the raw phone is never stored),
 *     each {slug, primaryHost, nameAr, nameEn, roles}, in the order the centers were created. WITHOUT the directory —
 *     `apps.directory` is false until P8-A5 and the owner's and the lawyer's yes — only the live centers it OWNS
 *     (tenants.owner_phone: today's web find-center rule, commerce/signup/find-center.ts), `roles: ['owner']`. The list
 *     only suggests: each center's own sign-in decides. `primaryHost` is the center's own subdomain (slugHost), never a
 *     custom domain: the app talks only to `*.<base domain>` (D7). A center the app is not listed for yet is listed too —
 *     the app's picker reads its boot (no `app`) and says the app is not available there yet.
 * P8-A5 adds the directory branch where marked (phoneMatches / matchedCenters), behind `apps.directory`.
 * No honeypot and no same-site check (the web's find-center has both): the app is not a page; its Origin is the gate's.
 */
import { Body, Controller, HttpCode, Injectable, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AppFindCenterStartSchema, AppFindCenterVerifySchema, OTP_LIMITS, type AppFindCenterStartResponse, type AppFindCenterVerifyResponse, type AppFoundCenter,
  type Lang,
} from '@ecms/shared';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Request } from 'express';
import type { z } from 'zod';
import { MobileApi, Public, SiteApi } from '../../auth/decorators.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { slugHost } from '../../cms/center/canonical.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { tenants } from '../../db/platform.schema.js';
import { limitAddress, phoneHash } from '../common/keys.js';
import { saasError } from '../common/messages.js';
import { OtpService } from '../otp/otp.service.js';
import { getSetting, platformConn } from '../settings/platform-settings.js';

/** The centers find-center shows (the web's rule): active or suspended — never provisioning, failed or archived. */
const LIVE: ('active' | 'suspended')[] = ['active', 'suspended'];

@Injectable()
export class AppFindCenterService {
  constructor(private readonly otp: OtpService) {}

  async start(phoneE164: string, lang: Lang, ip: string | null, deviceHash: string | null = maybeCtx()?.app?.deviceHash ?? null): Promise<AppFindCenterStartResponse> {
    const ttl = (await getSetting('otp')).ttlSec;
    if (!this.otp.deliveryAvailable()) throw saasError('otp_not_configured');
    // the same work for every phone: one lookup, one counted challenge; only the delivery depends on the match
    const deliver = await this.phoneMatches(phoneE164);
    const r = await this.otp.issue({ purpose: 'app_find_center', phoneE164, lang, ip, deviceHash, deliver, background: true, prefer: 'sms_first' });
    return { challengeId: r.challengeId, otp: { channel: null, resendAfterSec: OTP_LIMITS.resendCooldownSec, expiresInSec: ttl } };
  }

  async verify(challengeId: string, code: string): Promise<AppFindCenterVerifyResponse> {
    const v = await this.otp.verify(challengeId, code, 'app_find_center');
    return { centers: await this.matchedCenters(v.phoneHash) };
  }

  /** Does the phone match a center? (Without the directory: it owns a live one.) P8-A5: `|| directory has it`. */
  private async phoneMatches(phoneE164: string): Promise<boolean> {
    const owner = await platformConn().select({ id: tenants.id }).from(tenants)
      .where(and(eq(tenants.ownerPhone, phoneE164), inArray(tenants.status, LIVE))).limit(1);
    return owner.length > 0;
  }

  /** The centers a verified phone hash matches. Without the directory: the live centers it owns. P8-A5 merges the directory's. */
  private async matchedCenters(ph: string): Promise<AppFoundCenter[]> {
    const rows = await platformConn().select({ slug: tenants.slug, nameAr: tenants.nameAr, nameEn: tenants.nameEn, ownerPhone: tenants.ownerPhone })
      .from(tenants).where(and(inArray(tenants.status, LIVE), isNotNull(tenants.ownerPhone))).orderBy(tenants.id);
    return rows.filter((t) => phoneHash(t.ownerPhone!) === ph)
      .map((t) => ({ slug: t.slug, primaryHost: slugHost(t), nameAr: t.nameAr, nameEn: t.nameEn ?? null, roles: ['owner'] }));
  }
}

// the marketing host only (never the console's, never a center's); closed while no center is listed (@MobileApi)
@SiteApi()
@Public()
@MobileApi()
@Controller('api/public/app/find-center')
export class AppFindCenterController {
  constructor(private readonly find: AppFindCenterService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('start')
  @HttpCode(200)
  start(@Body(new ZodPipe(AppFindCenterStartSchema)) b: z.infer<typeof AppFindCenterStartSchema>, @Req() req: Request): Promise<AppFindCenterStartResponse> {
    // the per-address limits count an IPv6 address by its /64 (limitAddress, as the portal's since p9-fix O2; P8-Q)
    return this.find.start(b.phone, b.lang, limitAddress(req.ip ?? null));
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('verify')
  @HttpCode(200)
  verify(@Body(new ZodPipe(AppFindCenterVerifySchema)) b: z.infer<typeof AppFindCenterVerifySchema>): Promise<AppFindCenterVerifyResponse> {
    return this.find.verify(b.challengeId, b.code);
  }
}
