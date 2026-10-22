/**
 * Sign-in to the portal «الدخول إلى البوابة» (A6; docs/SAAS-DESIGN.md §7, docs/CONTRACTS.md «Phase 4 (portal)»):
 *
 *  request  a code for a phone. The SAME answer, in the same time, for every phone: the challenge is created and
 *           counted in the platform's otp_challenges (purpose `portal_login`, this center's tenant_id, the center's
 *           daily cap as `budgetCap`) for ANY phone, and DELIVERED — in the background, WhatsApp first; SMS only when the
 *           center allows it — only when PORTAL_ACCESS_RESOLVER links the phone to a student now. Nothing is looked up
 *           that would differ (no identity is read or created), and the answer leaves after a fixed floor (timing.ts).
 *           OTP_DELIVERY off (or Odoo down) → 503 portal_otp_unavailable for every phone: «اطلب رابط الدخول من المركز».
 *  verify   the code → the phone's identity (created at its first sign-in) and a new device session.
 *  link     a staff-issued one-time login link (24 h, sha256 at rest, one use) → the same session.
 *  refresh  rotation with family reuse detection and stale families, exactly as the staff's (auth.service.ts).
 *  logout   ends this device's family.
 * Limits: limits.ts (portal_auth_attempts) + the OTP service's own (otp_challenges); all in the DB.
 * Nothing here logs a phone, a code or a token.
 */
import { type HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  PORTAL_LIMITS, PORTAL_LINK_TOKEN_RE, type Lang, type OtpPrefer, type PlatformSettings, type PortalAuthResponse, type PortalLinkKind, type PortalOtpRequestResponse,
} from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { RefreshTokens, hashToken, isStaleFamily, newFamilyId, type IssuedToken, type SessionMeta } from '../../auth/refresh-tokens.js';
import { limitAddress, phoneHash, sameHex } from '../../commerce/common/keys.js';
import { saasError } from '../../commerce/common/messages.js';
import { OtpService } from '../../commerce/otp/otp.service.js';
import { getSetting } from '../../commerce/settings/platform-settings.js';
import { ctx, currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { PORTAL_ACCESS_RESOLVER, PORTAL_REFRESH_TTL_MS, type PortalAccessResolver, type PortalSettingsRow } from '../contracts.js';
import { portalError } from '../portal-http.js';
import { loadPortalSettings } from '../portal-state.js';
import { PortalTokens } from '../portal-token.js';
import { identityReach, type IdentityReach } from '../data/access.service.js';
import { identityAtSignIn, loadIdentity, portalMe } from './identities.js';
import { ipLinkLocked, ipVerifyLocked, phoneLockedUntil, recordAttempt } from './limits.js';
import { PortalSessionStore, enforceSessionCap, lockIdentitySessions } from './sessions.js';

export interface PortalAuthResult {
  response: PortalAuthResponse;
  refresh: IssuedToken;
}

export interface PortalOtpRequestInput {
  phone: string;
  lang?: Lang | undefined;
  resendOf?: string | null | undefined;
}

const SESSION_ENDED = { ar: 'انتهت الجلسة. سجّل الدخول مرة أخرى.', en: 'Your session ended, please sign in again' };
const sessionEnded = (code: 'refresh_missing' | 'refresh_invalid' | 'refresh_reused') => new UnauthorizedException({ code, message: SESSION_ENDED });

/**
 * Odoo's channel order for a portal code: WhatsApp only, unless the center allows SMS (`portal_settings.sms_fallback`)
 * and the platform's portal channels (`platform_settings.otp.portalChannels`) include it — then in the platform's order.
 */
export function portalOtpPrefer(settings: Pick<PortalSettingsRow, 'smsFallback'>, otp: Pick<PlatformSettings['otp'], 'portalChannels'>): OtpPrefer {
  if (!settings.smsFallback || !otp.portalChannels.includes('sms')) return 'whatsapp_only';
  return otp.portalChannels[0] === 'sms' ? 'sms_first' : 'whatsapp_first';
}

@Injectable()
export class PortalAuthService {
  private resolverRef: PortalAccessResolver | null | undefined;

  constructor(private readonly otp: OtpService, private readonly tokens: PortalTokens, private readonly moduleRef: ModuleRef) {}

  /* ------------------------------------------------------------------ request a code */

  async requestCode(b: PortalOtpRequestInput, ip: string | null): Promise<PortalOtpRequestResponse> {
    const tenant = currentTenant();
    if (!(await this.otp.deliveryAvailableFor(tenant.id))) throw portalError('portal_otp_unavailable');
    const conn = tdb();
    const now = new Date();
    const ph = phoneHash(b.phone);
    if (await phoneLockedUntil(conn, ph, ip, now)) throw portalError('portal_locked');
    if (b.resendOf) {
      // a challenge of this center only (the OTP service checks its phone, purpose and state)
      const c = await this.otp.get(b.resendOf);
      if (!c || c.purpose !== 'portal_login' || c.tenantId !== tenant.id) throw saasError('otp_invalid');
    }
    const settings = await this.settings(conn);
    // Phase 9 (L-A2): a phone that only STUDIES (a student's own number while allow_students is off) gets its code too
    const [reach, otpSettings] = await Promise.all([this.reach(conn, { phoneE164: b.phone }, settings), getSetting('otp')]);
    const input = {
      // O2: the OTP service counts this address per hour / day / phone: an IPv6 client by its /64, like limits.ts
      purpose: 'portal_login' as const, phoneE164: b.phone, lang: b.lang ?? ctx().lang, ip: limitAddress(ip), tenantId: tenant.id, budgetCap: settings.dailyOtpCap,
      prefer: portalOtpPrefer(settings, otpSettings), deliver: reach.follow.length + reach.study.length > 0, background: true,
    };
    let sent: Awaited<ReturnType<OtpService['issue']>>;
    try {
      sent = b.resendOf ? await this.otp.resend(b.resendOf, input) : await this.otp.issue(input);
    } catch (e) {
      await recordAttempt(conn, { kind: 'otp_request', phoneHash: ph, ip, success: false }, now);
      throw e;
    }
    await recordAttempt(conn, { kind: 'otp_request', phoneHash: ph, ip, success: true }, now);
    return { challengeId: sent.challengeId, resendAfterSec: sent.info.resendAfterSec, expiresInSec: sent.info.expiresInSec };
  }

  /* ------------------------------------------------------------------ verify a code */

  async verifyCode(b: { challengeId: string; phone: string; code: string }, meta: SessionMeta, priorRefresh: string | null): Promise<PortalAuthResult> {
    const tenant = currentTenant();
    const conn = tdb();
    const now = new Date();
    const ph = phoneHash(b.phone);
    if ((await phoneLockedUntil(conn, ph, meta.ip, now)) || (await ipVerifyLocked(conn, meta.ip, now))) throw portalError('portal_locked');
    // A failure counts toward the PHONE's lock only when a code was really compared on a live challenge of this phone
    // (the brute-force signal); a made-up, foreign, used, expired or exhausted challenge counts for the ip only — so
    // locking someone else's phone needs real codes sent to it, never a stream of made-up ids.
    const failed = async (e: unknown, compared: boolean): Promise<unknown> => {
      await recordAttempt(conn, { kind: 'otp_verify', phoneHash: compared ? ph : null, ip: meta.ip, success: false }, now);
      return e;
    };
    // the challenge must be THIS center's and THIS phone's before its code is even compared (a code typed on the wrong
    // center is not consumed there)
    const c = await this.otp.get(b.challengeId);
    if (!c || c.purpose !== 'portal_login' || c.tenantId !== tenant.id || !sameHex(c.phoneHash, ph)) throw await failed(saasError('otp_invalid'), false);
    const live = !c.consumedAt && c.attempts < c.maxAttempts && c.expiresAt.getTime() > now.getTime();
    let verified: Awaited<ReturnType<OtpService['verify']>>;
    try {
      verified = await this.otp.verify(b.challengeId, b.code, 'portal_login', now);
    } catch (e) {
      throw await failed(e, live);
    }
    if (verified.tenantId !== tenant.id || !sameHex(verified.phoneHash, ph)) throw await failed(saasError('otp_invalid'), false);
    await recordAttempt(conn, { kind: 'otp_verify', phoneHash: ph, ip: meta.ip, success: true }, now);
    const settings = await this.settings(conn);
    const { response, refresh } = await runInTx((tx) => this.signIn(tx, b.phone, settings, null, meta, priorRefresh, now));
    return { response, refresh };
  }

  /* ------------------------------------------------------------------ redeem a login link */

  async redeemLink(rawToken: unknown, meta: SessionMeta, priorRefresh: string | null): Promise<PortalAuthResult> {
    const conn = tdb();
    const now = new Date();
    if (await ipLinkLocked(conn, meta.ip, now)) throw portalError('portal_locked');
    const token = typeof rawToken === 'string' && PORTAL_LINK_TOKEN_RE.test(rawToken) ? rawToken : null;
    try {
      if (!token) throw portalError('portal_link_invalid');
      const tokenHash = hashToken(token);
      const settings = await this.settings(conn);
      const result = await runInTx(async (tx) => {
        // one use: consumed in the sign-in's own transaction (a refused sign-in leaves the link usable)
        const r = await tx.execute(sql`
          update portal_login_links set used_at = ${now}::timestamptz
          where token_hash = ${tokenHash} and used_at is null and expires_at > ${now}::timestamptz
          returning phone_e164 as phone, student_id as "studentId"`);
        const link = r.rows[0] as { phone: string; studentId: number | null } | undefined;
        if (!link) throw portalError('portal_link_invalid');
        return this.signIn(tx, link.phone, settings, link.studentId, meta, priorRefresh, now);
      });
      // a success resets the phone's failure count; a failure counts for the ip only (a replayed old link must not lock
      // its guardian out: a link token is 256 bits, there is nothing to guess per phone)
      await recordAttempt(conn, { kind: 'link', phoneHash: phoneHash(result.phone), ip: meta.ip, success: true }, now);
      return { response: result.response, refresh: result.refresh };
    } catch (e) {
      await recordAttempt(conn, { kind: 'link', phoneHash: null, ip: meta.ip, success: false }, now);
      throw e;
    }
  }

  /* ------------------------------------------------------------------ refresh / logout */

  /**
   * One transaction: the rotation (revoke + successor) and every check commit together — a refused refresh commits its
   * revocations and answers after the commit; a process stopping half-way leaves the old token valid, never a family
   * without a live row.
   */
  async refresh(token: string | null, meta: SessionMeta): Promise<PortalAuthResult> {
    if (!token) throw sessionEnded('refresh_missing');
    const tenant = currentTenant();
    const now = new Date();
    const settings = await this.settings(tdb());
    const out = await runInTx(async (tx): Promise<PortalAuthResult | { refused: HttpException }> => {
      const rt = this.refreshTokens(tx, now);
      const r = await rt.rotate(token, meta);
      if (!r.ok) return { refused: sessionEnded(r.reason === 'reused' ? 'refresh_reused' : 'refresh_invalid') };
      const identity = await loadIdentity(tx, r.subjectId);
      if (!identity) {
        await rt.revokeAll(r.subjectId);
        return { refused: sessionEnded('refresh_invalid') };
      }
      if (identity.status !== 'active') {
        await rt.revokeFamily(r.familyId);
        return { refused: portalError('portal_revoked') };
      }
      if (isStaleFamily(r.familyId, identity.tokenVersion)) {
        // signed in before a revocation of every session of the phone (token_version + 1): that sign-in is over
        await rt.revokeFamily(r.familyId);
        return { refused: sessionEnded('refresh_invalid') };
      }
      // Phase 9 (L-A2): both scopes (a code identity, or a phone that only studies, keeps its session while it studies)
      const reach = await this.reach(tx, identity, settings);
      if (!reach.follow.length && !reach.study.length) {
        // the phone no longer sees any student (corrected on the record, blocked…): the device's session ends
        await rt.revokeFamily(r.familyId);
        return { refused: portalError('portal_no_access') };
      }
      const accessToken = await this.tokens.sign(tenant.id, { identityId: identity.id, tokenVersion: identity.tokenVersion, familyId: r.familyId });
      return {
        response: { accessToken, expiresIn: PORTAL_LIMITS.accessTtlSec, me: portalMe(identity, reach.follow.length) },
        refresh: { token: r.token, expiresAt: r.expiresAt, familyId: r.familyId },
      };
    });
    if ('refused' in out) throw out.refused;
    return out;
  }

  /** Ends this device's family — after any refresh of the identity in flight (its successor included: Q7). */
  async logout(token: string | null): Promise<void> {
    if (!token) return;
    await runInTx((tx) => this.refreshTokens(tx, new Date()).revoke(token));
  }

  /* ------------------------------------------------------------------ shared */

  /** The students the phone sees now (A7's resolver; none without one — fail-closed). */
  async studentIds(conn: TenantConn, phoneE164: string, settings: PortalSettingsRow): Promise<number[]> {
    const resolver = this.resolver();
    return resolver ? resolver.studentIdsFor(conn, phoneE164, settings) : [];
  }

  /**
   * Phase 9 (L-A2): both scopes of a phone or an identity (data/access.service.ts identityReach) — the follow scope alone,
   * exactly as before, while «التعلّم» is not open for the center.
   */
  async reach(conn: TenantConn, who: { phoneE164: string | null; kind?: string | null; studentId?: number | null }, settings: PortalSettingsRow): Promise<IdentityReach> {
    return identityReach(conn, this.resolver(), who, settings, currentTenant().id);
  }

  async links(conn: TenantConn, phoneE164: string, settings: PortalSettingsRow): Promise<{ studentId: number; via: PortalLinkKind }[]> {
    const resolver = this.resolver();
    return resolver ? resolver.linksFor(conn, phoneE164, settings) : [];
  }

  /** The center's portal settings (the gate read them already; a missing row is a closed portal). */
  async settings(conn: TenantConn): Promise<PortalSettingsRow> {
    const s = await loadPortalSettings(conn);
    if (!s) throw portalError('portal_disabled');
    return s;
  }

  /** RefreshTokens over portal_sessions; `lock` (default): the identity's session lock (sessions.ts) — `conn` a transaction. */
  private refreshTokens(conn: TenantConn, now: Date, lock = true): RefreshTokens {
    return new RefreshTokens(new PortalSessionStore(conn, ctx().lang, () => now, lock, 'web'), () => now, PORTAL_REFRESH_TTL_MS);
  }

  /**
   * A verified phone signs in on this device (inside `tx`): it must see a student now (and, for a login link, the
   * student the link was issued for); its identity (created at the first sign-in); the browser's previous portal
   * session ended; a new family stamped with the identity's token_version; ≤ 5 live families.
   */
  private async signIn(
    tx: TenantConn, phone: string, settings: PortalSettingsRow, linkStudentId: number | null, meta: SessionMeta, priorRefresh: string | null, now: Date,
  ): Promise<PortalAuthResult & { phone: string }> {
    // Phase 9 (L-A2): a phone signs in while it follows OR studies a student (the follow scope alone without learning)
    const reach = await this.reach(tx, { phoneE164: phone }, settings);
    const ids = [...new Set([...reach.follow, ...reach.study])];
    if (!ids.length) throw portalError('portal_no_access');
    if (linkStudentId !== null && !ids.includes(linkStudentId)) throw portalError('portal_link_invalid');
    const lang = ctx().lang;
    const identity = await identityAtSignIn(tx, phone, lang, now);
    // one at a time with this identity's refreshes and sign-outs: the cap below sees every live family (Q7)
    await lockIdentitySessions(tx, identity.id);
    const rt = this.refreshTokens(tx, now, false);
    if (priorRefresh) await rt.revoke(priorRefresh);
    const refresh = await rt.issue(identity.id, meta, newFamilyId(identity.tokenVersion));
    await enforceSessionCap(tx, identity.id, refresh.familyId, now);
    const accessToken = await this.tokens.sign(currentTenant().id, { identityId: identity.id, tokenVersion: identity.tokenVersion, familyId: refresh.familyId });
    return { phone, response: { accessToken, expiresIn: PORTAL_LIMITS.accessTtlSec, me: portalMe(identity, reach.follow.length) }, refresh };
  }

  private resolver(): PortalAccessResolver | null {
    if (this.resolverRef === undefined) {
      try {
        this.resolverRef = this.moduleRef.get<PortalAccessResolver>(PORTAL_ACCESS_RESOLVER, { strict: false });
      } catch {
        this.resolverRef = null;
      }
    }
    return this.resolverRef;
  }
}
