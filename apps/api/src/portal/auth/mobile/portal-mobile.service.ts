/**
 * The «ECMS Pro» app's portal sign-in (P8-A2; docs/PHASE8-APPS-PLAN.md §2.3, §2.11): the web's rules (PortalAuthService,
 * code-sign-in.ts) with body tokens, a device per family and the per-device limits.
 *
 *  request  the web's answer and timing floor (the controller) for every phone; the code is counted per (number, DEVICE)
 *           instead of (number, address) — 3 / 15 min, 6 / day —, per number 12 a day (unchanged), per address 120 an hour
 *           (the web 60), and the center's daily budget's share 5 a day per device AND 30 per address (the web 10 per
 *           address) — the OTP service (otp.service.ts, `deviceHash`); the (number, device) lock refuses it (429 portal_locked).
 *  verify   the same checks as the web's verify; the locks per (number, device) 10 failures an hour, per device 30, per
 *           address 120 → 60 minutes; then the identity and the device (portal-app-session.ts). App Review (APP_REVIEW_*):
 *           on that ONE center, that ONE number with that fixed code — only through the app, logged, an ops alert, the
 *           same locks.
 *  link     a staff login link opened as an App Link: the web's one-use redemption (30 an hour per address, any outcome).
 *  code     a student's code + PIN: code-sign-in.ts with the device (its checks, locks and timing floor).
 *  refresh  the identity's session lock, the device binding (another id → 401 device_mismatch, the family and the device
 *           end), the absolute cap (refresh_expired), the 120 s grace with one live row, then the web refresh's checks
 *           (identity gone, disabled → portal_revoked, stale family, no student left → portal_no_access — each ends the
 *           family and its device).
 *  logout   the family and its device end (`logout`; another device id `mismatch`); 204 whatever the token.
 * Nothing here logs a phone, a code, a token or a device id.
 */
import { type HttpException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  MOBILE_ERRORS, PORTAL_LINK_TOKEN_RE, maskPortalPhone, type DeviceInfo, type DeviceRevokeReason, type MobilePortalAuthResponse, type PortalOtpRequestResponse,
} from '@ecms/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { hashToken, isStaleFamily, type SessionMeta } from '../../../auth/refresh-tokens.js';
import { limitAddress, phoneHash, sameHex } from '../../../commerce/common/keys.js';
import { saasError } from '../../../commerce/common/messages.js';
import { OtpService } from '../../../commerce/otp/otp.service.js';
import { getSetting } from '../../../commerce/settings/platform-settings.js';
import { env } from '../../../config/env.js';
import { tableError } from '../../../core/http/errors.js';
import { ctx, currentTenant, runInPlatformTx, runInTx, tdb } from '../../../core/tenancy/tenant-context.js';
import { portalDevices } from '../../../db/tenant.schema.js';
import type { TenantConn } from '../../../db/types.js';
import { raiseOpsAlert } from '../../../platform/ops-alerts.js';
import { portalError } from '../../portal-http.js';
import { PortalTokens } from '../../portal-token.js';
import { PortalCodeSignIn } from '../code-sign-in.js';
import { identityAtSignIn, loadIdentity } from '../identities.js';
import { deviceVerifyLocked, ipLinkLocked, ipVerifyLocked, phoneLockedUntil, recordAttempt } from '../limits.js';
import { PortalAuthService, portalOtpPrefer } from '../portal-auth.service.js';
import { lockIdentitySessions } from '../sessions.js';
import {
  mobilePortalResponse, portalAppMeta, portalAppRefreshTokens, portalAppStore, portalDeviceFacts, portalDeviceHash, startPortalDevice,
} from './portal-app-session.js';

const SESSION_ENDED = { ar: 'انتهت الجلسة. سجّل الدخول مرة أخرى.', en: 'Your session ended, please sign in again' };
const sessionEnded = (code: 'refresh_invalid' | 'refresh_reused') => new UnauthorizedException({ code, message: SESSION_ENDED });

/** The App Review account (§6.6; env APP_REVIEW_*): this center and this number only, with the fixed code. */
function appReview(slug: string, phone: string): string | null {
  const e = env();
  return e.APP_REVIEW_TENANT && e.APP_REVIEW_PHONE && e.APP_REVIEW_CODE && e.APP_REVIEW_TENANT === slug && e.APP_REVIEW_PHONE === phone ? e.APP_REVIEW_CODE : null;
}

@Injectable()
export class PortalMobileService {
  private readonly log = new Logger('PortalApp');
  private readonly codeSignIn: PortalCodeSignIn;

  constructor(private readonly auth: PortalAuthService, private readonly otp: OtpService, private readonly tokens: PortalTokens, moduleRef: ModuleRef) {
    this.codeSignIn = new PortalCodeSignIn(tokens, moduleRef);
  }

  /** The request's device hash (X-ECMS-Device; the gate set ctx().app). Required by the per-device limits. */
  private deviceHash(): string | null {
    return ctx().app?.deviceHash ?? null;
  }

  /* ------------------------------------------------------------------ request a code */

  async requestCode(b: { phone: string; lang?: 'ar' | 'en' | undefined; resendOf?: string | null | undefined }, ip: string | null): Promise<PortalOtpRequestResponse> {
    const tenant = currentTenant();
    if (!(await this.otp.deliveryAvailableFor(tenant.id))) throw portalError('portal_otp_unavailable');
    const conn = tdb();
    const now = new Date();
    const ph = phoneHash(b.phone);
    const dh = this.deviceHash();
    if (await phoneLockedUntil(conn, ph, ip, now, dh)) throw portalError('portal_locked');
    if (b.resendOf) {
      const c = await this.otp.get(b.resendOf);
      if (!c || c.purpose !== 'portal_login' || c.tenantId !== tenant.id) throw saasError('otp_invalid');
    }
    const settings = await this.auth.settings(conn);
    const [reach, otpSettings] = await Promise.all([this.auth.reach(conn, { phoneE164: b.phone }, settings), getSetting('otp')]);
    const review = appReview(tenant.slug, b.phone) !== null;
    const input = {
      purpose: 'portal_login' as const, phoneE164: b.phone, lang: b.lang ?? ctx().lang, ip: limitAddress(ip), tenantId: tenant.id, budgetCap: settings.dailyOtpCap,
      prefer: portalOtpPrefer(settings, otpSettings), deliver: !review && reach.follow.length + reach.study.length > 0, background: true, deviceHash: dh,
    };
    let sent: Awaited<ReturnType<OtpService['issue']>>;
    try {
      sent = b.resendOf ? await this.otp.resend(b.resendOf, input) : await this.otp.issue(input);
    } catch (e) {
      await recordAttempt(conn, { kind: 'otp_request', phoneHash: ph, ip, success: false, deviceHash: dh }, now);
      throw e;
    }
    await recordAttempt(conn, { kind: 'otp_request', phoneHash: ph, ip, success: true, deviceHash: dh }, now);
    return { challengeId: sent.challengeId, resendAfterSec: sent.info.resendAfterSec, expiresInSec: sent.info.expiresInSec };
  }

  /* ------------------------------------------------------------------ verify a code */

  async verifyCode(b: { challengeId: string; phone: string; code: string; device: DeviceInfo }, ip: string | null): Promise<MobilePortalAuthResponse> {
    const tenant = currentTenant();
    const conn = tdb();
    const now = new Date();
    const ph = phoneHash(b.phone);
    const dh = this.deviceHash() ?? portalDeviceHash(b.device.id);
    if ((await phoneLockedUntil(conn, ph, ip, now, dh)) || (await deviceVerifyLocked(conn, dh, now)) || (await ipVerifyLocked(conn, ip, now, true))) {
      throw portalError('portal_locked');
    }
    const failed = async (e: unknown, compared: boolean): Promise<unknown> => {
      await recordAttempt(conn, { kind: 'otp_verify', phoneHash: compared ? ph : null, ip, success: false, deviceHash: dh }, now);
      return e;
    };
    const c = await this.otp.get(b.challengeId);
    if (!c || c.purpose !== 'portal_login' || c.tenantId !== tenant.id || !sameHex(c.phoneHash, ph)) throw await failed(saasError('otp_invalid'), false);
    const live = !c.consumedAt && c.attempts < c.maxAttempts && c.expiresAt.getTime() > now.getTime();
    const reviewCode = appReview(tenant.slug, b.phone);
    if (reviewCode !== null && b.code === reviewCode) {
      // App Review (§6.6): the fixed code on its own center and number, a live challenge of it, consumed like a code
      const consumed = await this.consumeChallenge(c.id, now);
      if (!consumed) throw await failed(saasError('otp_invalid'), false);
      this.log.warn({ msg: 'app review sign-in', tenant: tenant.slug, phone: maskPortalPhone(b.phone) });
      await raiseOpsAlert({ kind: 'app_review_sign_in', severity: 'warning', subject: tenant.slug, details: { at: now.toISOString() } }).catch(() => undefined);
    } else {
      let verified: Awaited<ReturnType<OtpService['verify']>>;
      try {
        verified = await this.otp.verify(b.challengeId, b.code, 'portal_login', now);
      } catch (e) {
        throw await failed(e, live);
      }
      if (verified.tenantId !== tenant.id || !sameHex(verified.phoneHash, ph)) throw await failed(saasError('otp_invalid'), false);
    }
    await recordAttempt(conn, { kind: 'otp_verify', phoneHash: ph, ip, success: true, deviceHash: dh }, now);
    return this.signInPhone(b.phone, null, b.device, ip, now);
  }

  /** The challenge consumed (App Review) — live, not consumed, under its attempts; false otherwise. */
  private async consumeChallenge(id: string, now: Date): Promise<boolean> {
    return runInPlatformTx(async (tx) => {
      const r = await tx.execute(sql`
        update otp_challenges set verified_at = ${now}::timestamptz, consumed_at = ${now}::timestamptz
        where id = ${id} and consumed_at is null and attempts < max_attempts and expires_at > ${now}::timestamptz`);
      return (r.rowCount ?? 0) > 0;
    });
  }

  /* ------------------------------------------------------------------ redeem a login link (an App Link) */

  async redeemLink(rawToken: unknown, device: DeviceInfo, ip: string | null): Promise<MobilePortalAuthResponse> {
    const conn = tdb();
    const now = new Date();
    const dh = this.deviceHash() ?? portalDeviceHash(device.id);
    if (await ipLinkLocked(conn, ip, now)) throw portalError('portal_locked');
    const token = typeof rawToken === 'string' && PORTAL_LINK_TOKEN_RE.test(rawToken) ? rawToken : null;
    try {
      if (!token) throw portalError('portal_link_invalid');
      const tokenHash = hashToken(token);
      const out = await runInTx(async (tx) => {
        const r = await tx.execute(sql`
          update portal_login_links set used_at = ${now}::timestamptz
          where token_hash = ${tokenHash} and used_at is null and expires_at > ${now}::timestamptz
          returning phone_e164 as phone, student_id as "studentId"`);
        const link = r.rows[0] as { phone: string; studentId: number | null } | undefined;
        if (!link) throw portalError('portal_link_invalid');
        return { phone: link.phone, response: await this.signInPhoneTx(tx, link.phone, link.studentId, device, ip, now) };
      });
      await recordAttempt(conn, { kind: 'link', phoneHash: phoneHash(out.phone), ip, success: true, deviceHash: dh }, now);
      return out.response;
    } catch (e) {
      await recordAttempt(conn, { kind: 'link', phoneHash: null, ip, success: false, deviceHash: dh }, now);
      throw e;
    }
  }

  /* ------------------------------------------------------------------ a student's code + PIN */

  codeSignInOnDevice(b: { code: string; pin: string; lang?: 'ar' | 'en' | undefined; device: DeviceInfo }, ip: string | null): Promise<MobilePortalAuthResponse> {
    return this.codeSignIn.signInOnDevice(b, ip);
  }

  /* ------------------------------------------------------------------ refresh / logout */

  async refresh(refreshToken: string, deviceId: string, ip: string | null): Promise<MobilePortalAuthResponse> {
    const tenant = currentTenant();
    const now = new Date();
    const settings = await this.auth.settings(tdb());
    const out = await runInTx(async (tx): Promise<MobilePortalAuthResponse | { refused: HttpException }> => {
      const store = portalAppStore(tx, now, true);
      const rt = portalAppRefreshTokens(store, now, true);
      // the session row (with the identity's lock: refreshes and sign-outs of the identity run one at a time)
      const s = await store.find(hashToken(refreshToken));
      if (!s) return { refused: sessionEnded('refresh_invalid') };
      const [device] = await tx.select().from(portalDevices).where(eq(portalDevices.familyId, s.familyId)).limit(1);
      if (!device || device.identityId !== s.subjectId || device.revokedAt) return { refused: sessionEnded('refresh_invalid') };
      const end = (reason: DeviceRevokeReason) => rt.revokeFamily(s.familyId, reason);
      if (device.deviceHash !== portalDeviceHash(deviceId)) {
        await end('mismatch');
        return { refused: tableError(MOBILE_ERRORS, 'device_mismatch') };
      }
      if (device.hardExpiresAt.getTime() <= now.getTime()) {
        await end('expired');
        return { refused: tableError(MOBILE_ERRORS, 'refresh_expired') };
      }
      const r = await rt.rotate(refreshToken, { ip, userAgent: null, deviceLabel: null });
      if (!r.ok) {
        if (r.reason === 'expired') {
          await end('expired');
          return { refused: tableError(MOBILE_ERRORS, 'refresh_expired') };
        }
        return { refused: sessionEnded(r.reason === 'reused' ? 'refresh_reused' : 'refresh_invalid') };
      }
      const identity = await loadIdentity(tx, r.subjectId);
      if (!identity) {
        await rt.revokeAll(r.subjectId, 'identity');
        return { refused: sessionEnded('refresh_invalid') };
      }
      if (identity.status !== 'active') {
        await end('identity');
        return { refused: portalError('portal_revoked') };
      }
      if (isStaleFamily(r.familyId, identity.tokenVersion)) {
        await end('identity');
        return { refused: sessionEnded('refresh_invalid') };
      }
      const reach = await this.auth.reach(tx, identity, settings);
      if (!reach.follow.length && !reach.study.length) {
        await end('identity');
        return { refused: portalError('portal_no_access') };
      }
      const client = ctx().app?.client;
      await tx.update(portalDevices).set({
        lastSeenAt: now, ...(client ? { appVersion: client.version, build: client.build, osVersion: client.osVersion } : {}),
      }).where(and(eq(portalDevices.id, device.id), isNull(portalDevices.revokedAt)));
      return mobilePortalResponse(this.tokens, tenant.id, identity, reach.follow.length, {
        refresh: { token: r.token, expiresAt: r.expiresAt, familyId: r.familyId }, device: { id: device.id, publicId: device.publicId, hardExpiresAt: device.hardExpiresAt },
      });
    });
    if ('refused' in out) throw out.refused;
    return out;
  }

  async logout(refreshToken: string, deviceId: string): Promise<void> {
    const now = new Date();
    await runInTx(async (tx) => {
      const store = portalAppStore(tx, now, true);
      const rt = portalAppRefreshTokens(store, now);
      const s = await store.find(hashToken(refreshToken));
      if (!s) return;
      const [device] = await tx.select().from(portalDevices).where(eq(portalDevices.familyId, s.familyId)).limit(1);
      if (!device || device.identityId !== s.subjectId) return;
      await rt.revokeFamily(s.familyId, device.deviceHash === portalDeviceHash(deviceId) ? 'logout' : 'mismatch');
    });
  }

  /* ------------------------------------------------------------------ shared */

  private signInPhone(phone: string, linkStudentId: number | null, device: DeviceInfo, ip: string | null, now: Date): Promise<MobilePortalAuthResponse> {
    return runInTx((tx) => this.signInPhoneTx(tx, phone, linkStudentId, device, ip, now));
  }

  /** A verified phone signs in on this device (the web's signIn rules: it must see a student now; ≤ 5 families). */
  private async signInPhoneTx(tx: TenantConn, phone: string, linkStudentId: number | null, device: DeviceInfo, ip: string | null, now: Date): Promise<MobilePortalAuthResponse> {
    const settings = await this.auth.settings(tx);
    const reach = await this.auth.reach(tx, { phoneE164: phone }, settings);
    const ids = [...new Set([...reach.follow, ...reach.study])];
    if (!ids.length) throw portalError('portal_no_access');
    if (linkStudentId !== null && !ids.includes(linkStudentId)) throw portalError('portal_link_invalid');
    const lang = ctx().lang;
    const identity = await identityAtSignIn(tx, phone, lang, now);
    await lockIdentitySessions(tx, identity.id);
    const started = await startPortalDevice(tx, identity, portalDeviceFacts(device), portalAppMeta(ip, device.platform, lang), now);
    return mobilePortalResponse(this.tokens, currentTenant().id, identity, reach.follow.length, started);
  }
}
