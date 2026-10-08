/**
 * Platform staff «فريق المنصة» (docs/SAAS-DESIGN.md §5.6; staff:manage = the owner): creating a member and resetting a
 * password, each answering a generated one-time password shown ONCE (like users.service.ts for center staff). Listing,
 * editing (name, role, phone) and archiving go through the engine model `platform-admin` (create off), guarded by
 * staff.hooks.ts. Every action is audited in platform_audit in the same transaction; no password ever reaches a log.
 */
import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { normalizeEgMobile, type PlatformStaffCreateResponse, type PlatformStaffResetPasswordResponse } from '@ecms/shared';
import { generatePassword, hashPassword } from '../../auth/password.js';
import { PlatformSessionStore } from '../../auth/session-stores.js';
import { invalidatePlatformAdminCache } from '../../auth/user-cache.js';
import { apiError } from '../../core/http/errors.js';
import { findPgError } from '../../core/http/error-mapping.js';
import { afterCommit } from '../../modules/notifications/bus.js';
import { assertCan, runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformAdmins } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { consoleAudit } from '../admin-actions/console-audit.js';
import type { PlatformStaffCreateBody } from './staff.schemas.js';

export const STAFF_MANAGE = 'staff:manage';

/** Generated passwords of platform staff: longer than a center user's (the console reaches every center). */
export const STAFF_PASSWORD_LENGTH = 14;

export const staffErrors = {
  notFound: () => apiError(404, 'staff_not_found', { ar: 'عضو فريق المنصة غير موجود', en: 'Platform staff member not found' }),
  emailTaken: () => apiError(409, 'email_taken', { ar: 'هذا البريد الإلكتروني مسجل لعضو آخر في فريق المنصة', en: 'This email belongs to another platform staff member' }),
  invalidMobile: () =>
    apiError(422, 'invalid_mobile', { ar: 'رقم المحمول غير صحيح — يجب أن يتكون من 11 رقمًا ويبدأ بـ 010/011/012/015', en: 'Invalid mobile number' }),
  lastOwner: () =>
    apiError(409, 'last_owner', {
      ar: 'لا يمكن سحب دور المالك من آخر مالك في فريق المنصة أو أرشفته — يجب أن يبقى مالك واحد على الأقل',
      en: 'You cannot demote or archive the last owner — the platform needs at least one owner',
    }),
};

/** A concurrent insert can still hit the unique email index after the pre-check: 409, not 500. */
function uniqueToHttp(e: unknown): never {
  if (findPgError(e)?.code === '23505') throw staffErrors.emailTaken();
  throw e;
}

/** Revoke every refresh session (all devices) of a platform admin, inside the caller's transaction. */
export async function revokeStaffSessions(tx: PlatformConn, adminId: number): Promise<void> {
  await new PlatformSessionStore(tx).revokeSubject(adminId, new Date());
}

/** Drop the cached principal once the transaction committed (and now, so this process never serves the old one). */
export function invalidateStaffAfterCommit(adminId: number): void {
  invalidatePlatformAdminCache(adminId);
  afterCommit(() => invalidatePlatformAdminCache(adminId));
}

@Injectable()
export class StaffService {
  async create(body: PlatformStaffCreateBody): Promise<PlatformStaffCreateResponse> {
    assertCan(STAFF_MANAGE);
    const phone = body.phone ? normalizeEgMobile(body.phone) : null;
    if (body.phone && !phone) throw staffErrors.invalidMobile();
    const oneTimePassword = generatePassword(STAFF_PASSWORD_LENGTH);
    const passwordHash = await hashPassword(oneTimePassword);
    const id = await runInPlatformTx(async (tx) => {
      const [taken] = await tx.select({ id: platformAdmins.id }).from(platformAdmins).where(sql`lower(${platformAdmins.email}) = ${body.email}`).limit(1);
      if (taken) throw staffErrors.emailTaken();
      const [row] = await tx.insert(platformAdmins).values({ name: body.name, email: body.email, role: body.role, phone, passwordHash }).returning({ id: platformAdmins.id });
      await consoleAudit(tx, 'staff.created', { adminId: row!.id, email: body.email, role: body.role });
      return row!.id;
    }).catch(uniqueToHttp);
    return { id, oneTimePassword };
  }

  /** A new one-time password; the member's token version moves (access tokens die) and every session is revoked. */
  async resetPassword(adminId: number): Promise<PlatformStaffResetPasswordResponse> {
    assertCan(STAFF_MANAGE);
    const oneTimePassword = generatePassword(STAFF_PASSWORD_LENGTH);
    const passwordHash = await hashPassword(oneTimePassword);
    await runInPlatformTx(async (tx) => {
      const [row] = await tx.update(platformAdmins)
        .set({ passwordHash, tokenVersion: sql`${platformAdmins.tokenVersion} + 1`, failedLogins: 0, lockedUntil: null })
        .where(eq(platformAdmins.id, adminId))
        .returning({ id: platformAdmins.id, email: platformAdmins.email });
      if (!row) throw staffErrors.notFound();
      // the reset is the kill switch for a lost laptop / a departing member: no refresh token survives it
      await revokeStaffSessions(tx, adminId);
      await consoleAudit(tx, 'staff.password_reset', { adminId, email: row.email });
      invalidateStaffAfterCommit(adminId);
    });
    return { oneTimePassword };
  }
}
