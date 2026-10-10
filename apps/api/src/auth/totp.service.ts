/**
 * «التحقق بخطوتين» of the platform staff (Phase 2, A4): enrolment, the sign-in step, disabling, new recovery codes and
 * the owner's reset of a member — over `platform_admins.totp_sealed / totp_enabled / recovery_hashes` (0002). The
 * algorithms and the sealed state are auth/totp.ts. Center users are out of scope: every endpoint answers 403
 * `totp_platform_only` on a center host, and a center sign-in never asks for a code.
 *
 * States of a member: OFF (sealed NULL, enabled false) → PENDING after setup (a sealed secret, enabled false; a new
 * setup replaces it) → ON after confirm (enabled true, 10 recovery hashes). Disable / reset go back to OFF.
 *
 * Rate limit: a wrong code (sign-in, disable, new recovery codes, a self reset) counts as a failed sign-in in the
 * member's row (`failed_logins` → `locked_until`, accounts.ts: 10 failures lock the account for 15 minutes), so the
 * limit survives a restart and holds across hosts and processes; while locked, these endpoints answer 429 like the
 * sign-in. Wrong codes at confirm are not counted (the member is proving they scanned a secret they just received).
 * A missing code at sign-in (401 `totp_required`) neither counts nor resets the counter — only a complete sign-in
 * resets it, so a password-only request cannot wash out failed codes.
 *
 * TOTP is MANDATORY for TOTP_REQUIRED_ROLES (owner, accounting) once billing is live (a production deployment with
 * `platform_settings.billing.enabled`): disable is refused with 403 `totp_mandatory`. Lock-out safety: such a member
 * changes device with their recovery codes through the owner's reset (another owner, or the owner themself with the
 * password and a code), and `dist/cli/platform-admin.js reset-totp --email …` on the server is the last resort.
 *
 * platform_audit rows (never a code, a secret or a hash): auth.totp_enabled, auth.totp_disabled,
 * auth.totp_recovery_regenerated, auth.totp_recovery_used, auth.totp_failed, staff.totp_reset.
 */
import { HttpException, Injectable, Logger } from '@nestjs/common';
import {
  TOTP_REQUIRED_ROLES, isPlatformRole, type L, type PlatformTotpErrorCode, type PlatformTotpRecoveryCodes, type PlatformTotpSetupResponse,
  type PlatformTotpStatus,
} from '@ecms/shared';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { isProductionDeployment } from '../commerce/billing/deployment.js';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { secretBox, type SecretBox } from '../core/crypto/secret-box.js';
import { apiError } from '../core/http/errors.js';
import { assertCan, ctx, currentUser, maybeCtx, pconn, runInPlatformTx } from '../core/tenancy/tenant-context.js';
import { platformAdmins, platformAudit } from '../db/platform.schema.js';
import type { PlatformConn, PlatformDb } from '../db/types.js';
import { invalidateStaffAfterCommit, revokeStaffSessions } from '../platform/staff/staff.service.js';
import { PlatformAccounts } from './accounts.js';
import { PlatformSessionStore } from './session-stores.js';
import { invalidatePlatformAdminCache } from './user-cache.js';
import { verifyPassword } from './password.js';
import {
  RECOVERY_CODE_COUNT, hashRecoveryCodes, matchRecoveryCode, newRecoveryCodes, newTotpSecret, openTotpState, otpauthUrl, parseSecondFactor,
  sealTotpState, verifyTotp, type SecondFactor,
} from './totp.js';

const log = new Logger('Totp');

/* ------------------------------------------------------------------ errors */

const MSG = {
  platformOnly: { ar: 'التحقق بخطوتين متاح لحسابات فريق المنصة فقط', en: 'Two-step verification is for platform staff accounts only' },
  required: { ar: 'أدخل رمز التحقق من تطبيق المصادقة', en: 'Enter the code from your authenticator app' },
  invalid: { ar: 'رمز التحقق غير صحيح أو انتهت صلاحيته', en: 'The verification code is wrong or has expired' },
  replayed: { ar: 'تم استخدام هذا الرمز من قبل. انتظر الرمز التالي ثم حاول مرة أخرى.', en: 'This code was already used. Wait for the next one and try again.' },
  notPending: { ar: 'ابدأ إعداد التحقق بخطوتين أولًا', en: 'Start the two-step verification setup first' },
  notEnabled: { ar: 'التحقق بخطوتين غير مفعّل لهذا الحساب', en: 'Two-step verification is not on for this account' },
  alreadyEnabled: { ar: 'التحقق بخطوتين مفعّل بالفعل لهذا الحساب', en: 'Two-step verification is already on for this account' },
  mandatory: {
    ar: 'لا يمكن إيقاف التحقق بخطوتين لحسابات المالك والحسابات أثناء تشغيل الفوترة. لتغيير الجهاز يمكن لمالك المنصة إعادة ضبطه.',
    en: 'Two-step verification cannot be turned off for the owner and accounting roles while billing is on. To change the device, a platform owner can reset it.',
  },
  wrongPassword: { ar: 'كلمة المرور الحالية غير صحيحة', en: 'Current password is wrong' },
  locked: { ar: 'تم إيقاف الحساب مؤقتًا بسبب تكرار المحاولات الخاطئة. حاول مرة أخرى بعد ربع ساعة.', en: 'Too many failed attempts, try again in 15 minutes' },
  keyMissing: { ar: 'مفتاح التشفير غير مضبوط على الخادم، ولا يمكن تفعيل التحقق بخطوتين', en: 'The server encryption key is not configured' },
  notFound: { ar: 'عضو فريق المنصة غير موجود', en: 'Platform staff member not found' },
  selfNeedsCode: {
    ar: 'لإعادة ضبط التحقق بخطوتين لحسابك أدخل كلمة المرور ورمز التحقق أو رمز استرداد',
    en: 'To reset your own two-step verification, enter your password and a code or a recovery code',
  },
} satisfies Record<string, L>;

const totpError = (status: number, code: PlatformTotpErrorCode, message: L, details?: Record<string, unknown>): HttpException => apiError(status, code, message, details);

export const totpErrors = {
  platformOnly: () => totpError(403, 'totp_platform_only', MSG.platformOnly),
  /** sign-in: the password was right, the account needs its second step */
  required: () => totpError(401, 'totp_required', MSG.required),
  /** sign-in (401) or an endpoint (422: a 401 would end the browser's session) */
  invalid: (status: 401 | 422, replayed = false) =>
    status === 401
      ? totpError(401, 'totp_invalid', replayed ? MSG.replayed : MSG.invalid)
      : new HttpException({ statusCode: 422, code: 'totp_invalid', message: replayed ? MSG.replayed : MSG.invalid, issues: [{ path: 'code', code: 'totp_invalid' }] }, 422),
  notPending: () => totpError(409, 'totp_not_pending', MSG.notPending),
  notEnabled: () => totpError(409, 'totp_not_pending', MSG.notEnabled),
  alreadyEnabled: () => totpError(409, 'totp_already_enabled', MSG.alreadyEnabled),
  mandatory: () => totpError(403, 'totp_mandatory', MSG.mandatory),
  wrongPassword: () =>
    new HttpException({ statusCode: 422, code: 'validation', message: MSG.wrongPassword, issues: [{ path: 'password', code: 'wrong_password' }] }, 422),
  locked: (until: Date) => apiError(429, 'account_locked', MSG.locked, { until: until.toISOString() }),
  keyMissing: () => apiError(503, 'secret_server_key_missing', MSG.keyMissing),
  notFound: () => apiError(404, 'staff_not_found', MSG.notFound),
  selfNeedsCode: () => new HttpException({ statusCode: 422, code: 'validation', message: MSG.selfNeedsCode, issues: [{ path: 'code', code: 'required' }] }, 422),
};

/* ------------------------------------------------------------------ the member's row */

interface TotpRow {
  id: number;
  email: string;
  role: string;
  active: boolean;
  passwordHash: string;
  lockedUntil: Date | null;
  totpSealed: string | null;
  totpEnabled: boolean;
  recoveryHashes: string[] | null;
}

async function loadRow(conn: PlatformConn, id: number, forUpdate = false): Promise<TotpRow | null> {
  const q = conn.select({
    id: platformAdmins.id, email: platformAdmins.email, role: platformAdmins.role, active: platformAdmins.active, passwordHash: platformAdmins.passwordHash,
    lockedUntil: platformAdmins.lockedUntil, totpSealed: platformAdmins.totpSealed, totpEnabled: platformAdmins.totpEnabled, recoveryHashes: platformAdmins.recoveryHashes,
  }).from(platformAdmins).where(eq(platformAdmins.id, id)).limit(1);
  const [r] = forUpdate ? await q.for('update') : await q;
  return r ?? null;
}

export const isTotpRequiredRole = (role: string | null | undefined): boolean => isPlatformRole(role) && TOTP_REQUIRED_ROLES.includes(role);

/**
 * Billing is live: a production deployment (NODE_ENV=production, or the billing test override) with
 * `platform_settings.billing.enabled` — the state in which TOTP is mandatory for TOTP_REQUIRED_ROLES.
 */
export async function billingLive(conn: PlatformConn = pconn()): Promise<boolean> {
  if (!isProductionDeployment()) return false;
  return (await getSetting('billing', conn)).enabled;
}

/** An audit row with an explicit actor (the sign-in has no signed-in user yet). Never a code, secret or hash. */
async function audit(conn: PlatformConn, action: string, adminId: number | null, details: Record<string, unknown>): Promise<void> {
  await conn.insert(platformAudit).values({ action, adminId, details, ip: maybeCtx()?.ip ?? null, tenantId: null });
}

/** Counts a failed attempt in the member's row (the sign-in counter, accounts.ts); answers the lock once reached. */
async function countFailure(conn: PlatformConn, id: number): Promise<Date | null> {
  const { lockedUntil } = await new PlatformAccounts(conn).recordFailure(id);
  return lockedUntil && lockedUntil.getTime() > Date.now() ? lockedUntil : null;
}

const lockedNow = (row: Pick<TotpRow, 'lockedUntil'>): Date | null => (row.lockedUntil && row.lockedUntil.getTime() > Date.now() ? row.lockedUntil : null);

type Verified = { ok: true; method: 'totp' | 'recovery'; recoveryLeft: number } | { ok: false; replayed: boolean };

/**
 * Checks a second factor of a member whose TOTP is ON and consumes it: a TOTP code moves `lastStep` (compare-and-set
 * on the sealed value), a recovery code leaves `recovery_hashes` (removed only if still there). Losing either race
 * fails like a wrong code. Runs on the pool (each statement commits): a consumed code stays consumed even if the
 * caller fails afterwards.
 */
async function verifyAndConsume(conn: PlatformConn, row: TotpRow, factor: Exclude<SecondFactor, null>, allowRecovery: boolean, now = Date.now()): Promise<Verified> {
  const left = row.recoveryHashes?.length ?? 0;
  if (factor.kind === 'recovery') {
    if (!allowRecovery) return { ok: false, replayed: false };
    const hash = await matchRecoveryCode(factor.code, row.recoveryHashes);
    if (!hash) return { ok: false, replayed: false };
    const [r] = await conn.update(platformAdmins)
      .set({ recoveryHashes: sql`array_remove(${platformAdmins.recoveryHashes}, ${hash})` })
      .where(and(eq(platformAdmins.id, row.id), eq(platformAdmins.totpEnabled, true), sql`${hash} = any(${platformAdmins.recoveryHashes})`))
      .returning({ left: sql<number>`coalesce(cardinality(${platformAdmins.recoveryHashes}), 0)::int` });
    return r ? { ok: true, method: 'recovery', recoveryLeft: Number(r.left) } : { ok: false, replayed: true };
  }
  const box = secretBox();
  const opened = openTotpState(box, row.id, row.totpSealed);
  // the state does not open (no ECMS_SECRET_KEY, a key rotated away): only recovery codes can sign in now
  if (!opened) {
    log.warn(`the TOTP state of platform admin ${row.id} does not open (ECMS_SECRET_KEY missing or rotated away): only recovery codes work`);
    return { ok: false, replayed: false };
  }
  const check = verifyTotp(opened.state.secret, factor.code, now, opened.state.lastStep);
  if (!check.ok) return { ok: false, replayed: check.reason === 'replayed' };
  const resealed = sealTotpState(box, row.id, { ...opened.state, lastStep: check.step });
  const won = await conn.update(platformAdmins).set({ totpSealed: resealed })
    .where(and(eq(platformAdmins.id, row.id), eq(platformAdmins.totpEnabled, true), eq(platformAdmins.totpSealed, row.totpSealed!)))
    .returning({ id: platformAdmins.id });
  return won.length ? { ok: true, method: 'totp', recoveryLeft: left } : { ok: false, replayed: true };
}

/* ------------------------------------------------------------------ the sign-in step */

/**
 * The second step of a platform sign-in, after the password was verified and the account is active (auth.service.ts).
 * Throws 401 `totp_required` without a code (nothing counted), 401 `totp_invalid` for a wrong / reused one (counted;
 * 429 when that locks the account), and resolves once a TOTP code or a recovery code (consumed) was accepted.
 */
export async function platformSignInStep(adminId: number, raw: string | null | undefined): Promise<void> {
  const conn = pconn();
  if (!raw || !raw.trim()) throw totpErrors.required();
  const row = await loadRow(conn, adminId);
  if (!row?.totpEnabled) return;
  const factor = parseSecondFactor(raw);
  const v: Verified = factor ? await verifyAndConsume(conn, row, factor, true) : { ok: false, replayed: false };
  if (!v.ok) {
    const until = await countFailure(conn, adminId);
    await audit(conn, 'auth.totp_failed', adminId, { step: 'sign_in', method: factor?.kind ?? 'malformed', ...(v.replayed ? { replayed: true } : {}), ...(until ? { locked: true } : {}) });
    if (until) throw totpErrors.locked(until);
    throw totpErrors.invalid(401, v.replayed);
  }
  if (v.method === 'recovery') await audit(conn, 'auth.totp_recovery_used', adminId, { step: 'sign_in', recoveryCodesLeft: v.recoveryLeft });
}

/**
 * The server's last resort (`dist/cli/platform-admin.js reset-totp --email …`): an owner lost the device AND the
 * recovery codes and no other owner can reset it in the console. TOTP off, the lock lifted, every session revoked,
 * audited (`staff.totp_reset`, `by: 'cli'`). Null when no member has that email.
 */
export async function resetTotpByEmail(db: PlatformDb, email: string): Promise<{ id: number; wasEnabled: boolean } | null> {
  const [a] = await db.select({ id: platformAdmins.id, totpEnabled: platformAdmins.totpEnabled }).from(platformAdmins)
    .where(sql`lower(${platformAdmins.email}) = ${email.trim().toLowerCase()}`).limit(1);
  if (!a) return null;
  await db.transaction(async (tx) => {
    await tx.update(platformAdmins)
      .set({ totpEnabled: false, totpSealed: null, recoveryHashes: null, failedLogins: 0, lockedUntil: null, tokenVersion: sql`${platformAdmins.tokenVersion} + 1` })
      .where(eq(platformAdmins.id, a.id));
    await new PlatformSessionStore(tx as unknown as PlatformConn).revokeSubject(a.id, new Date());
    await audit(tx as unknown as PlatformConn, 'staff.totp_reset', null, { adminId: a.id, email: email.trim().toLowerCase(), self: false, wasEnabled: a.totpEnabled, by: 'cli' });
  });
  invalidatePlatformAdminCache(a.id);
  return { id: a.id, wasEnabled: a.totpEnabled };
}

/**
 * After an ECMS_SECRET_KEY rotation: reseal every TOTP state still on an old key (`lms-reseal --platform` runs it after
 * the platform secrets; every accepted code reseals its member's state anyway). Compare-and-set per row (a sign-in racing it wins);
 * `check` only counts. A state that does not open is counted in `failed` and left as it is (its member signs in with a
 * recovery code). Never logs or returns a secret.
 */
export async function resealTotpStates(db: PlatformDb, box: SecretBox = secretBox(), check = false): Promise<{ total: number; resealed: number; failed: number }> {
  const rows = await db.select({ id: platformAdmins.id, sealed: platformAdmins.totpSealed }).from(platformAdmins).where(isNotNull(platformAdmins.totpSealed));
  let resealed = 0;
  let failed = 0;
  for (const r of rows) {
    if (!box.needsReseal(r.sealed!)) continue;
    const opened = openTotpState(box, r.id, r.sealed);
    if (!opened) {
      failed++;
      continue;
    }
    if (check) {
      resealed++;
      continue;
    }
    const done = await db.update(platformAdmins).set({ totpSealed: sealTotpState(box, r.id, opened.state) })
      .where(and(eq(platformAdmins.id, r.id), eq(platformAdmins.totpSealed, r.sealed!))).returning({ id: platformAdmins.id });
    if (done.length) resealed++;
  }
  return { total: rows.length, resealed, failed };
}

/* ------------------------------------------------------------------ the endpoints */

/** The signed-in platform member (403 totp_platform_only on a center host). */
function member(): { id: number } {
  if (ctx().kind !== 'platform') throw totpErrors.platformOnly();
  const u = currentUser();
  if (u.kind !== 'platform') throw totpErrors.platformOnly();
  return { id: u.id };
}

@Injectable()
export class TotpService {
  async status(): Promise<PlatformTotpStatus> {
    const { id } = member();
    const row = await loadRow(pconn(), id);
    if (!row) throw totpErrors.notFound();
    return { enabled: row.totpEnabled, required: isTotpRequiredRole(row.role), recoveryCodesLeft: row.totpEnabled ? (row.recoveryHashes?.length ?? 0) : 0 };
  }

  /** A new PENDING secret (replaces an unconfirmed one): shown once as text and as the otpauth:// URI. */
  async setup(): Promise<PlatformTotpSetupResponse> {
    const { id } = member();
    const box = secretBox();
    if (!box.ready) throw totpErrors.keyMissing();
    const secret = newTotpSecret();
    const email = await runInPlatformTx(async (tx) => {
      const row = await loadRow(tx, id, true);
      if (!row) throw totpErrors.notFound();
      if (row.totpEnabled) throw totpErrors.alreadyEnabled();
      await tx.update(platformAdmins).set({ totpSealed: sealTotpState(box, id, { v: 1, secret, lastStep: null }), recoveryHashes: null }).where(eq(platformAdmins.id, id));
      return row.email;
    });
    return { secret, otpauthUrl: otpauthUrl(email, secret) };
  }

  /**
   * The first code of the pending secret turns TOTP on; the 10 recovery codes are answered ONCE. Wrong codes are not
   * counted here (the member proves they scanned the secret they just received; nothing to guess).
   */
  async confirm(raw: string): Promise<PlatformTotpRecoveryCodes> {
    const { id } = member();
    const box = secretBox();
    const row = await loadRow(pconn(), id);
    if (!row) throw totpErrors.notFound();
    if (row.totpEnabled) throw totpErrors.alreadyEnabled();
    if (row.totpSealed && !box.ready) throw totpErrors.keyMissing();
    const opened = openTotpState(box, id, row.totpSealed);
    if (!opened) throw totpErrors.notPending();
    const factor = parseSecondFactor(raw);
    const check = factor?.kind === 'totp' ? verifyTotp(opened.state.secret, factor.code, Date.now(), opened.state.lastStep) : null;
    if (!check?.ok) throw totpErrors.invalid(422);
    // hashed only once the code is right (10 × scrypt), and outside the transaction
    const codes = newRecoveryCodes();
    const hashes = await hashRecoveryCodes(codes);
    await runInPlatformTx(async (tx) => {
      // compare-and-set on the pending secret: a setup or confirm that raced this one wins, this one is refused
      const done = await tx.update(platformAdmins)
        .set({ totpEnabled: true, recoveryHashes: hashes, totpSealed: sealTotpState(box, id, { ...opened.state, lastStep: check.step }) })
        .where(and(eq(platformAdmins.id, id), eq(platformAdmins.totpEnabled, false), eq(platformAdmins.totpSealed, row.totpSealed!)))
        .returning({ id: platformAdmins.id });
      if (!done.length) throw totpErrors.notPending();
      await audit(tx, 'auth.totp_enabled', id, { recoveryCodes: RECOVERY_CODE_COUNT });
    });
    return { recoveryCodes: codes };
  }

  /**
   * The password and a current code (or a recovery code) turn TOTP off. Refused (403 totp_mandatory) for the
   * owner / accounting roles while billing is live.
   */
  async disable(password: string, raw: string): Promise<void> {
    const { id } = member();
    const conn = pconn();
    const row = await loadRow(conn, id);
    if (!row) throw totpErrors.notFound();
    if (!row.totpEnabled) throw totpErrors.notEnabled();
    if (isTotpRequiredRole(row.role) && (await billingLive(conn))) throw totpErrors.mandatory();
    await this.proveMember(conn, row, password, raw, 'disable');
    await runInPlatformTx(async (tx) => {
      await tx.update(platformAdmins).set({ totpEnabled: false, totpSealed: null, recoveryHashes: null }).where(eq(platformAdmins.id, id));
      await audit(tx, 'auth.totp_disabled', id, { by: 'self' });
    });
  }

  /** A current TOTP code (not a recovery code) → 10 new recovery codes; the old ones stop working. */
  async regenerateRecoveryCodes(raw: string): Promise<PlatformTotpRecoveryCodes> {
    const { id } = member();
    const conn = pconn();
    const row = await loadRow(conn, id);
    if (!row) throw totpErrors.notFound();
    if (!row.totpEnabled) throw totpErrors.notEnabled();
    const locked = lockedNow(row);
    if (locked) throw totpErrors.locked(locked);
    const factor = parseSecondFactor(raw);
    const v: Verified = factor?.kind === 'totp' ? await verifyAndConsume(conn, row, factor, false) : { ok: false, replayed: false };
    if (!v.ok) await this.failed(conn, id, 'recovery_codes', factor, v.replayed);
    const codes = newRecoveryCodes();
    const hashes = await hashRecoveryCodes(codes);
    await runInPlatformTx(async (tx) => {
      await tx.update(platformAdmins).set({ recoveryHashes: hashes }).where(and(eq(platformAdmins.id, id), eq(platformAdmins.totpEnabled, true)));
      await audit(tx, 'auth.totp_recovery_regenerated', id, { recoveryCodes: RECOVERY_CODE_COUNT });
    });
    return { recoveryCodes: codes };
  }

  /**
   * The owner (staff:manage) resets a member's TOTP back to OFF — the member lost their device: their sessions end
   * (token version + refresh sessions, as a password reset) and they enrol again. Allowed while billing is live (it is
   * how a required role changes device). Their own: only with the password and a code or a recovery code, and their
   * session stays.
   */
  async resetStaff(targetId: number, body: { password?: string | undefined; code?: string | undefined }): Promise<void> {
    assertCan('staff:manage');
    const { id: me } = member();
    const conn = pconn();
    const row = await loadRow(conn, targetId);
    if (!row) throw totpErrors.notFound();
    if (!row.totpEnabled && !row.totpSealed) throw totpErrors.notEnabled();
    if (targetId === me) {
      if (!body.password || !body.code) throw totpErrors.selfNeedsCode();
      if (!row.totpEnabled) throw totpErrors.notEnabled();
      await this.proveMember(conn, row, body.password, body.code, 'self_reset');
    }
    await runInPlatformTx(async (tx) => {
      await tx.update(platformAdmins).set({
        totpEnabled: false, totpSealed: null, recoveryHashes: null,
        ...(targetId === me ? {} : { tokenVersion: sql`${platformAdmins.tokenVersion} + 1` }),
      }).where(eq(platformAdmins.id, targetId));
      if (targetId !== me) {
        await revokeStaffSessions(tx, targetId);
        invalidateStaffAfterCommit(targetId);
      }
      await audit(tx, 'staff.totp_reset', me, { adminId: targetId, email: row.email, self: targetId === me, wasEnabled: row.totpEnabled });
    });
  }

  /** The password, then a second factor (TOTP or recovery code); both count as failed attempts when wrong. */
  private async proveMember(conn: PlatformConn, row: TotpRow, password: string, raw: string, step: string): Promise<void> {
    const locked = lockedNow(row);
    if (locked) throw totpErrors.locked(locked);
    if (!(await verifyPassword(password, row.passwordHash))) {
      const until = await countFailure(conn, row.id);
      if (until) throw totpErrors.locked(until);
      throw totpErrors.wrongPassword();
    }
    const factor = parseSecondFactor(raw);
    const v: Verified = factor ? await verifyAndConsume(conn, row, factor, true) : { ok: false, replayed: false };
    if (!v.ok) await this.failed(conn, row.id, step, factor, v.replayed);
    if (v.ok && v.method === 'recovery') await audit(conn, 'auth.totp_recovery_used', row.id, { step, recoveryCodesLeft: v.recoveryLeft });
  }

  private async failed(conn: PlatformConn, id: number, step: string, factor: SecondFactor, replayed: boolean): Promise<never> {
    const until = await countFailure(conn, id);
    await audit(conn, 'auth.totp_failed', id, { step, method: factor?.kind ?? 'malformed', ...(replayed ? { replayed: true } : {}), ...(until ? { locked: true } : {}) });
    if (until) throw totpErrors.locked(until);
    throw totpErrors.invalid(422, replayed);
  }
}
