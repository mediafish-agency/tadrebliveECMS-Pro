/**
 * «إعادة تهيئة بيانات المركز» of the center's OWNER (@ecms/shared center-wipe.ts; the controller next door; the engine is
 * platform/wipe/wipe.service.ts). Only the signed-in owner — users.is_owner AND ownerByMobile of their own number naming
 * them (both owner marks, active, one account) — and only while the platform setting `centerReset.owner` is on; anyone
 * else 403 owner_only / center_reset_off (the info route answers `enabled: false` to the owner while it is off).
 *  info     what the reset would remove (the counts of the center's own database), whether the site is published and
 *           WhatsApp connected, the slug to type, the owner's mobile masked, whether a code can be sent now.
 *  code     the typed slug must be the center's (422 reset_confirm_mismatch); then a one-time code to the owner's OWN
 *           mobile — taken from their user row, never from the request — purpose `center_reset` (OtpService: the central
 *           route, CENTER_RESET_LIMITS: 3 an hour per center, 60 s between two, 10 minutes, 5 tries). 503 otp_unavailable
 *           when codes cannot be delivered; 429 reset_too_soon {retryAfterSec} / reset_rate_limited.
 *  confirm  the slug again, the number's newest `center_reset` code on this center (verify: single use, constant time;
 *           422 reset_code_invalid {attemptsLeft?}, 429 reset_code_locked), then the engine's request (actor
 *           `owner:<id>`; its audit row in platform_audit — the center's own audit log goes with its database) → 202.
 * Nothing here logs or returns the code or the full number (maskPhone).
 */
import { HttpException, Injectable, Logger } from '@nestjs/common';
import {
  CENTER_RESET_ERRORS, CENTER_RESET_LIMITS, CENTER_RESET_STARTED_MESSAGE, normalizeEgMobile,
  type CenterResetCodeResponse, type CenterResetConfirmResponse, type CenterResetErrorCode, type CenterResetInfo, type Lang,
} from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { ownerByMobile } from '../../auth/password-reset/password-reset.service.js';
import { tableError } from '../../core/http/errors.js';
import { currentTenant, currentUser, tdb } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { sitePublications, waRoutes } from '../../db/platform.schema.js';
import { users } from '../../db/tenant.schema.js';
import { wipeCounts } from '../../platform/wipe/wipe-facts.js';
import { WipeService } from '../../platform/wipe/wipe.service.js';
import { limitAddress } from '../common/keys.js';
import { maskPhone } from '../otp/otp-policy.js';
import { OtpService } from '../otp/otp.service.js';
import { getSetting } from '../settings/platform-settings.js';

export const centerResetError = (code: CenterResetErrorCode, details?: Record<string, unknown>): HttpException => tableError(CENTER_RESET_ERRORS, code, details);

/** The commerce OTP error code of an HttpException (saasError), or null. */
function otpCode(e: unknown): { code: string; details: Record<string, unknown> | undefined } | null {
  if (!(e instanceof HttpException)) return null;
  const r = e.getResponse() as { code?: unknown; details?: Record<string, unknown> } | string;
  return typeof r === 'object' && typeof r.code === 'string' ? { code: r.code, details: r.details } : null;
}

@Injectable()
export class CenterResetService {
  private readonly log = new Logger('CenterReset');

  constructor(private readonly otp: OtpService, private readonly wipes: WipeService) {}

  /**
   * The signed-in owner (both marks, their own number naming them) while the setting is on; else 403. `info` asks without
   * the setting (`requireOn` false): it answers `enabled: false` while it is off, so the owner's settings page never sees
   * a 403 just for asking whether the section exists.
   */
  private async owner(requireOn = true): Promise<{ id: number; phone: string }> {
    const u = currentUser();
    if (!u.isOwner) throw centerResetError('owner_only');
    const [row] = await tdb().select({ phone: users.phone, login: users.login }).from(users).where(eq(users.id, u.id)).limit(1);
    const phone = row ? (row.phone ?? normalizeEgMobile(row.login)) : null;
    if (!phone || (await ownerByMobile(tdb(), phone))?.id !== u.id) throw centerResetError('owner_only');
    if (requireOn && !(await getSetting('centerReset')).owner) throw centerResetError('center_reset_off');
    return { id: u.id, phone };
  }

  private checkSlug(confirm: string): void {
    if (confirm.trim().toLowerCase() !== currentTenant().slug) throw centerResetError('reset_confirm_mismatch');
  }

  /** GET API.centerReset.info */
  async info(): Promise<CenterResetInfo> {
    const o = await this.owner(false);
    const enabled = (await getSetting('centerReset')).owner === true;
    const t = currentTenant();
    const [counts, [site], [wa]] = await Promise.all([
      wipeCounts(tdb()),
      platformDb().select({ published: sitePublications.published }).from(sitePublications).where(eq(sitePublications.tenantId, t.id)),
      platformDb().select({ status: waRoutes.status }).from(waRoutes).where(eq(waRoutes.tenantId, t.id)),
    ]);
    return {
      enabled, counts, sitePublished: !!site?.published, whatsappConnected: wa?.status === 'active', slug: t.slug, maskedPhone: maskPhone(o.phone),
      otpAvailable: this.otp.deliveryAvailable(),
    };
  }

  /** POST API.centerReset.code */
  async code(confirm: string, lang: Lang, ip: string | null): Promise<CenterResetCodeResponse> {
    const o = await this.owner();
    this.checkSlug(confirm);
    const t = currentTenant();
    if (!this.otp.deliveryAvailable()) throw centerResetError('otp_unavailable');
    try {
      await this.otp.issue({ purpose: 'center_reset', phoneE164: o.phone, lang, ip: limitAddress(ip), tenantId: t.id, deliver: true, background: true });
    } catch (e) {
      const c = otpCode(e);
      if (c?.code === 'otp_resend_too_soon') throw centerResetError('reset_too_soon', { retryAfterSec: Number(c.details?.['retryAfterSec'] ?? CENTER_RESET_LIMITS.resendCooldownSec) });
      if (c?.code === 'otp_rate_limited' || c?.code === 'otp_budget_exhausted') throw centerResetError('reset_rate_limited');
      throw e;
    }
    this.log.log({ msg: 'center reset code requested', tenant: t.slug, userId: o.id, phone: maskPhone(o.phone) });
    return { ok: true, maskedPhone: maskPhone(o.phone), resendAfterSec: CENTER_RESET_LIMITS.resendCooldownSec, expiresInSec: CENTER_RESET_LIMITS.codeTtlSec };
  }

  /** POST API.centerReset.confirm → 202 */
  async confirm(confirm: string, code: string): Promise<CenterResetConfirmResponse> {
    const o = await this.owner();
    this.checkSlug(confirm);
    const t = currentTenant();
    const challenge = await this.otp.latestFor('center_reset', t.id, o.phone);
    if (!challenge) throw centerResetError('reset_code_invalid');
    try {
      await this.otp.verify(challenge.id, code, 'center_reset');
    } catch (e) {
      const c = otpCode(e);
      if (c?.code === 'otp_attempts_exceeded') throw centerResetError('reset_code_locked');
      if (c?.code === 'otp_invalid' || c?.code === 'otp_expired') {
        const left = c.details?.['attemptsLeft'];
        throw centerResetError('reset_code_invalid', typeof left === 'number' ? { attemptsLeft: left } : undefined);
      }
      throw e;
    }
    const job = await this.wipes.request({ tenantId: t.id, kind: 'reset', actor: `owner:${o.id}`, reason: null, confirm: t.slug });
    this.log.log({ msg: 'center reset started by the owner', tenant: t.slug, userId: o.id, wipeId: job.id });
    return { ok: true, wipeId: job.id, message: CENTER_RESET_STARTED_MESSAGE };
  }
}
