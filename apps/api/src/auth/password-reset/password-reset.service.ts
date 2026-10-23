/**
 * «نسيت كلمة المرور؟» of a center OWNER (@ecms/shared owner-reset.ts; the controller next door). A center owner has
 * nobody above them to reset their password, so they prove they hold the account's own registered mobile number with a
 * one-time code and choose the new password themselves; nobody else ever sees it. Staff are not covered: the center's
 * admins reset them (users.service.ts setPassword).
 *
 *  request  for ANY number the same work and the same answer: the owner is looked up (one query), a `password_reset`
 *           challenge is created and counted in the platform's otp_challenges (OtpService: 10 minutes, 5 tries, the
 *           hourly limits of OWNER_RESET_LIMITS per number on this center, per address, per center; the number's earlier
 *           codes on this center end) and DELIVERED — in the background, through the central mediafish route (Odoo's
 *           send_otp: SMS first, WhatsApp first for a repeat) — only when the number is the login mobile of an active
 *           owner of THIS center (ownerByMobile). The controller releases every answer after the portal's timing floor.
 *           OTP delivery unavailable → 503 reset_unavailable for every number.
 *  confirm  the number's newest challenge on this center, OtpService.verify (constant-time, single use, the tries count
 *           down; one answer for a wrong, expired, used or unknown code), the owner looked up again, then in ONE center
 *           transaction: the new hash (auth/password.ts), token_version + 1 (every access token dies), the lock and the
 *           failure count cleared, every refresh session revoked, the center's audit_log row (the owner as the actor, the
 *           password as `***`), the owner's «تم تغيير كلمة المرور» notification; then the cached principal is dropped and
 *           platform_audit `auth.owner_password_reset` is written (no number, no code, no ip: visitorAudit).
 * Nothing here logs or returns the code, the password or the full number (maskPhone).
 */
import { HttpException, Injectable, Logger } from '@nestjs/common';
import {
  OWNER_RESET_DONE_MESSAGE, OWNER_RESET_ERRORS, OWNER_RESET_LIMITS, OWNER_RESET_SENT_MESSAGE, e164ToLocal,
  type Lang, type OwnerResetConfirmResponse, type OwnerResetErrorCode, type OwnerResetRequestResponse,
} from '@ecms/shared';
import { and, eq, or, sql } from 'drizzle-orm';
import { limitAddress } from '../../commerce/common/keys.js';
import { visitorAudit } from '../../commerce/common/request.js';
import { maskPhone } from '../../commerce/otp/otp-policy.js';
import { OtpService } from '../../commerce/otp/otp.service.js';
import { tableError } from '../../core/http/errors.js';
import { ctx, currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { auditLog, users } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { notify } from '../../modules/notifications/bus.js';
import { passwordReset } from '../../modules/notifications/events.js';
import { revokeSessions } from '../../modules/users/users.service.js';
import { hashPassword } from '../password.js';
import { invalidateUserCache } from '../user-cache.js';

export const resetError = (code: OwnerResetErrorCode, details?: Record<string, unknown>): HttpException => tableError(OWNER_RESET_ERRORS, code, details);

/** The commerce OTP error code of an HttpException (saasError), or null. */
function otpCode(e: unknown): { code: string; details: Record<string, unknown> | undefined } | null {
  if (!(e instanceof HttpException)) return null;
  const r = e.getResponse() as { code?: unknown; details?: Record<string, unknown> } | string;
  return typeof r === 'object' && typeof r.code === 'string' ? { code: r.code, details: r.details } : null;
}

/**
 * The ACTIVE owner of this center whose login mobile is `phoneE164` — users.phone (E.164) or users.login (its local 01…
 * form): the two spellings the sign-in form matches (accounts.ts findForLogin) — holding both owner marks, users.is_owner
 * AND the seeded `owner` role (tenant-seed.ts gives the owner both; users.service.ts setRoles keeps them together), or
 * null: staff, a disabled owner, an unknown number. Another center's owner lives in another database: never found here.
 * A number that would name two accounts matches nobody (never the wrong one).
 */
export async function ownerByMobile(db: TenantConn, phoneE164: string): Promise<{ id: number } | null> {
  const rows = await db.select({ id: users.id }).from(users)
    .where(and(
      or(eq(users.phone, phoneE164), eq(users.login, e164ToLocal(phoneE164))),
      eq(users.active, true),
      eq(users.isOwner, true),
      sql`exists (select 1 from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = ${users.id} and r.key = 'owner')`,
    ))
    .limit(2);
  return rows.length === 1 ? rows[0]! : null;
}

@Injectable()
export class OwnerPasswordResetService {
  private readonly log = new Logger('OwnerPasswordReset');

  constructor(private readonly otp: OtpService) {}

  /** Step 1: the same answer for every number (OWNER_RESET_SENT_MESSAGE); the code goes to an owner's number only. */
  async request(phoneE164: string, lang: Lang, ip: string | null): Promise<OwnerResetRequestResponse> {
    const tenant = currentTenant();
    if (!this.otp.deliveryAvailable()) throw resetError('reset_unavailable');
    const owner = await ownerByMobile(tdb(), phoneE164);
    try {
      // the per-address limits (OWNER_RESET_LIMITS.perIpPerHour, every center) count an IPv6 client by its /64
      await this.otp.issue({ purpose: 'password_reset', phoneE164, lang, ip: limitAddress(ip), tenantId: tenant.id, deliver: owner !== null, background: true });
    } catch (e) {
      const o = otpCode(e);
      if (o?.code === 'otp_resend_too_soon') throw resetError('reset_too_soon', { retryAfterSec: Number(o.details?.['retryAfterSec'] ?? OWNER_RESET_LIMITS.resendCooldownSec) });
      if (o?.code === 'otp_rate_limited' || o?.code === 'otp_budget_exhausted') throw resetError('reset_rate_limited');
      throw e;
    }
    if (owner) this.log.log({ msg: 'owner password reset code requested', tenant: tenant.slug, userId: owner.id, phone: maskPhone(phoneE164) });
    return { ok: true, message: OWNER_RESET_SENT_MESSAGE, resendAfterSec: OWNER_RESET_LIMITS.resendCooldownSec, expiresInSec: OWNER_RESET_LIMITS.codeTtlSec };
  }

  /** Step 2: the code, then the new password; every session of the owner ends. */
  async confirm(phoneE164: string, code: string, password: string): Promise<OwnerResetConfirmResponse> {
    const tenant = currentTenant();
    const challenge = await this.otp.latestFor('password_reset', tenant.id, phoneE164);
    if (!challenge) throw resetError('reset_code_invalid');
    let channel: string | null = null;
    try {
      await this.otp.verify(challenge.id, code, 'password_reset');
      channel = challenge.channel;
    } catch (e) {
      const o = otpCode(e);
      if (o?.code === 'otp_attempts_exceeded') throw resetError('reset_code_locked');
      if (o?.code === 'otp_invalid' || o?.code === 'otp_expired') {
        const left = o.details?.['attemptsLeft'];
        throw resetError('reset_code_invalid', typeof left === 'number' ? { attemptsLeft: left } : undefined);
      }
      throw e;
    }
    // the code was only ever delivered to an owner's number; looked up again (disabled or demoted since the request)
    const owner = await ownerByMobile(tdb(), phoneE164);
    if (!owner) throw resetError('reset_code_invalid');
    const passwordHash = await hashPassword(password);
    await runInTx(async (tx) => {
      const [row] = await tx.select({ id: users.id }).from(users).where(eq(users.id, owner.id)).for('update');
      if (!row || (await ownerByMobile(tx, phoneE164))?.id !== owner.id) throw resetError('reset_code_invalid');
      await tx.update(users)
        .set({ passwordHash, tokenVersion: sql`${users.tokenVersion} + 1`, failedLogins: 0, lockedUntil: null, updatedBy: owner.id, updatedAt: sql`now()` })
        .where(eq(users.id, owner.id));
      // every signed-in device ends (a lost phone, someone who knew the old password): no refresh token survives
      await revokeSessions(tx, owner.id);
      await tx.insert(auditLog).values({
        userId: owner.id, model: 'user', recordId: owner.id, action: 'update', ip: ctx().ip ?? null,
        changes: { password: ['***', '***'], reset: [null, 'owner_mobile_code'] },
      });
      await notify(passwordReset(owner.id));
    });
    invalidateUserCache(tenant.id, owner.id);
    await visitorAudit('auth.owner_password_reset', tenant.id, { userId: owner.id, channel });
    this.log.log({ msg: 'owner password reset', tenant: tenant.slug, userId: owner.id, phone: maskPhone(phoneE164) });
    return { ok: true, message: OWNER_RESET_DONE_MESSAGE };
  }
}
