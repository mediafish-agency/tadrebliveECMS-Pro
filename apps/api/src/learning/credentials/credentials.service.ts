/**
 * «بيانات الدخول إلى التعلّم» — a student's center-issued code + PIN (L-A2; docs/PHASE9-LMS-PLAN.md D4, §2.2, §4.2,
 * §10.2). Allowed to learning:manage OR portal:access (canManageLearning / canManagePortalAccess: never a teacher-limited
 * user) — else 403 `forbidden`.
 *   issue / reset  a new random 6-digit PIN (lrn_student_pins: scrypt only, `active`, the issuer and time, failures and
 *                  lock cleared) and the student's CODE identity (portal_identities kind `code`, created or re-activated);
 *                  a reset ends every session of that identity (token_version + 1, live refresh rows revoked). The answer
 *                  is the ONLY time the PIN exists in clear: {code, pin, loginUrl} — the slip's QR goes to
 *                  /portal/login?code=… (never the PIN);
 *   disable        «إيقاف بيانات الدخول»: the PIN `disabled`, the identity `disabled` (401 portal_revoked at its next
 *                  call) and every session ended. Idempotent.
 * One transaction each, the student row share-locked, one audit row `lrn-credential` (never the PIN or its hash).
 * Nothing logs a PIN.
 */
import { canManageLearning, canManagePortalAccess, type LrnCredentialIssued } from '@ecms/shared';
import { ForbiddenException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { hashPassword } from '../../auth/password.js';
import { env, isProd } from '../../config/env.js';
import { publicUrl } from '../../core/tenancy/host.js';
import { ctx, currentUser, runInTx } from '../../core/tenancy/tenant-context.js';
import { portalDevices } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { one } from '../../modules/billing/sql.js';
import { newPin } from '../../portal/auth/code-sign-in.js';
import { revokePortalDevices } from '../../portal/auth/sessions.js';
import { learnError } from '../learning-http.js';
import { lrnAudit } from '../settings/common.js';

/** 403 unless learning:manage or portal:access (never a teacher-limited user). */
export function assertCredentialStaff(): void {
  const u = currentUser();
  if (!canManageLearning(u) && !canManagePortalAccess(u)) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'learning:manage|portal:access' } });
}

async function lockedStudent(tx: TenantConn, studentId: number): Promise<{ id: number; code: string }> {
  const s = await one<{ id: number; code: string }>(tx, sql`select id, code from students where id = ${studentId} for key share`);
  if (!s) throw learnError('learn_item_not_found');
  return s;
}

/**
 * End every session of the identity now (refresh rows revoked; access tokens refused: token_version + 1 by the caller)
 * and its «ECMS Pro» app devices (`identity`, their push token cleared — Phase 8's revocation matrix; P8-Q).
 */
async function endSessions(tx: TenantConn, identityId: number): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('portal_sessions'), ${identityId}::int)`);
  const r = await tx.execute(sql`update portal_sessions set revoked_at = now() where identity_id = ${identityId} and revoked_at is null`);
  await revokePortalDevices(tx, eq(portalDevices.identityId, identityId), new Date(), 'identity');
  return r.rowCount ?? 0;
}

/** The slip's sign-in address (the request's own center host). */
export const credentialLoginUrl = (code: string): string =>
  `${publicUrl(ctx().host, isProd(), env().DEV_WEB_PORT)}/portal/login?code=${encodeURIComponent(code)}`;

export async function issueCredential(studentId: number): Promise<LrnCredentialIssued> {
  assertCredentialStaff();
  const userId = currentUser().id;
  return runInTx(async (tx) => {
    const student = await lockedStudent(tx, studentId);
    const pin = newPin(student.code);
    const pinHash = await hashPassword(pin);
    const before = await one<{ status: string }>(tx, sql`select status from lrn_student_pins where student_id = ${studentId} for update`);
    await tx.execute(sql`
      insert into lrn_student_pins (student_id, pin_hash, status, issued_by, issued_at, failed_count, locked_until)
      values (${studentId}, ${pinHash}, 'active', ${userId}, now(), 0, null)
      on conflict (student_id) do update set pin_hash = excluded.pin_hash, status = 'active', issued_by = excluded.issued_by, issued_at = excluded.issued_at,
        failed_count = 0, locked_until = null`);
    const identity = (await one<{ id: number; created: boolean }>(tx, sql`
      insert into portal_identities (kind, student_id) values ('code', ${studentId})
      on conflict (student_id) where kind = 'code' do update set status = 'active', token_version = portal_identities.token_version + 1, updated_at = now()
      returning id, (xmax = 0) as created`))!;
    const ended = identity.created ? 0 : await endSessions(tx, identity.id);
    await lrnAudit(tx, 'lrn-credential', studentId, before ? 'update' : 'create', {
      pin: [before ? before.status : null, before ? 'reset' : 'issued'], identity: [null, identity.id], sessions: [ended, 0],
    });
    return { code: student.code, pin, loginUrl: credentialLoginUrl(student.code) };
  });
}

export async function disableCredential(studentId: number): Promise<void> {
  assertCredentialStaff();
  await runInTx(async (tx) => {
    await lockedStudent(tx, studentId);
    const pin = await tx.execute(sql`update lrn_student_pins set status = 'disabled' where student_id = ${studentId} and status <> 'disabled'`);
    const identity = await one<{ id: number }>(tx, sql`
      update portal_identities set status = 'disabled', token_version = token_version + 1, updated_at = now()
      where kind = 'code' and student_id = ${studentId} and status <> 'disabled' returning id`);
    const ended = identity ? await endSessions(tx, identity.id) : 0;
    if ((pin.rowCount ?? 0) || identity) {
      await lrnAudit(tx, 'lrn-credential', studentId, 'update', { pin: ['active', 'disabled'], sessions: [ended, 0] });
    }
  });
}
