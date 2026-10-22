/**
 * «الدخول بكود الطالب» — a student signs in with the center-issued code + PIN (L-A2; docs/PHASE9-LMS-PLAN.md D4, §2.2,
 * §4.4 sign-in additions). POST LEARN_SIGN_IN_PATHS.code (PortalAuthController, @PortalPublic: the portal OPEN; X-ECMS +
 * Origin) → PortalAuthResponse + the refresh cookie, exactly like `verify`: a new device family of the student's CODE
 * identity (portal_identities kind `code`, made by the credential's issue), the browser's previous portal session ended,
 * ≤ 5 live families.
 *   - «التعلّم» must be OPEN for the center and `lrn_settings.student_sign_in` include `code` (`code` | `phone_code`),
 *     else 404 learn_code_off (a center-wide answer: the same for every code);
 *   - ONE answer for an unknown code, a wrong PIN, a stopped credential: 401 learn_code_invalid — the same work (a scrypt
 *     check against a stand-in hash when there is no PIN) and the controller's timing floor (timing.ts) for every
 *     outcome;
 *   - locks in portal_auth_attempts (`code_verify`, the code's HMAC in phone_hash — limits.ts codeHash): 10 failures of
 *     a code in an hour (any address) lock it for 60 minutes (counted since its last success or the PIN's issue: a staff
 *     reset unlocks it), 30 failed checks of an address in an hour lock the address — 429 learn_code_locked; the PIN's
 *     row mirrors the code's lock (`locked_until`, «مقفل» on the student tab) and its failures;
 *   - the right PIN of a student outside the study scope (archived, a status learning does not allow) → 401
 *     portal_no_access, like a phone that sees nobody.
 * Phase 8 (P8-A2; Phase 9 D24): signInOnDevice() — POST MOBILE_PATHS.portal.code from the «ECMS Pro» app: the SAME checks
 * and locks (check()), then the code identity's app device and family (portal/auth/mobile/portal-app-session.ts) and an
 * `m:p:` token; the attempts carry the app's device.
 * Nothing here logs a code, a PIN or a token.
 */
import { randomInt } from 'node:crypto';
import { LRN_PIN_RULES, PORTAL_LIMITS, type DeviceInfo, type Lang, type MobilePortalAuthResponse } from '@ecms/shared';
import type { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { hashPassword, verifyPassword } from '../../auth/password.js';
import { RefreshTokens, newFamilyId, type SessionMeta } from '../../auth/refresh-tokens.js';
import { ctx, currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { learnError } from '../../learning/learning-http.js';
import { one } from '../../modules/billing/sql.js';
import { PORTAL_ACCESS_RESOLVER, PORTAL_REFRESH_TTL_MS, type PortalAccessResolver } from '../contracts.js';
import { CODE_SIGN_IN, identityReach, studySettingsFor } from '../data/access.service.js';
import { portalError } from '../portal-http.js';
import { loadPortalSettings } from '../portal-state.js';
import type { PortalTokens } from '../portal-token.js';
import { codeIdentityAtSignIn, portalMe } from './identities.js';
import { codeHash, codeLockedUntil, ipCodeLocked, normalizeStudentCode, recordAttempt } from './limits.js';
import type { PortalAuthResult } from './portal-auth.service.js';
import { PortalSessionStore, enforceSessionCap, lockIdentitySessions } from './sessions.js';
import { mobilePortalResponse, portalAppMeta, portalDeviceFacts, startPortalDevice } from './mobile/portal-app-session.js';

/** POST LEARN_SIGN_IN_PATHS.code — PortalCodeSignInRequest (the PIN's format is not checked here: a wrong one is a wrong PIN). */
export const PortalCodeSignInSchema = z.object({
  code: z.string().trim().min(1).max(40),
  pin: z.string().max(16),
  lang: z.enum(['ar', 'en']).optional(),
});


/** A stand-in hash for codes without a PIN: the same scrypt work as a real check. */
let standIn: Promise<string> | null = null;
const standInHash = (): Promise<string> => (standIn ??= hashPassword(`stand-in-${Math.random()}`));

interface PinRow {
  studentId: number;
  pinHash: string | null;
  status: 'active' | 'disabled' | null;
  issuedAt: Date | string | null;
}

/** The student and its PIN row by code (the code as typed, or upper-cased: students_code_unique). */
export async function pinByCode(conn: TenantConn, code: string): Promise<PinRow | null> {
  const typed = code.trim();
  return (await one<PinRow>(conn, sql`
    select s.id as "studentId", p.pin_hash as "pinHash", p.status, p.issued_at as "issuedAt"
    from students s left join lrn_student_pins p on p.student_id = s.id
    where s.code in (${typed}, ${normalizeStudentCode(typed)})
    order by (s.code = ${typed}) desc limit 1`)) ?? null;
}

/** Mirror the code's lock on its PIN row (the staff tab's «مقفل») after a failure. */
async function markPinFailure(conn: TenantConn, studentId: number, hash: string, since: Date | null, now: Date): Promise<void> {
  const until = await codeLockedUntil(conn, hash, since, now);
  await conn.execute(sql`
    update lrn_student_pins set failed_count = least(failed_count + 1, 32000), locked_until = coalesce(${until?.toISOString() ?? null}::timestamptz, locked_until)
    where student_id = ${studentId}`);
}

export class PortalCodeSignIn {
  private resolverRef: PortalAccessResolver | null | undefined;

  constructor(private readonly tokens: PortalTokens, private readonly moduleRef: ModuleRef) {}

  /**
   * The code + PIN check (the web's and the app's): learning open with code sign-in, the address's lock, then — under the
   * code's transaction lock — the code's lock, the PIN (the same scrypt work whatever), a failure recorded (with the app's
   * device). The PIN row of a right PIN, else the error.
   */
  private async check(b: { code: string; pin: string }, ip: string | null | undefined, now: Date): Promise<PinRow> {
    const tenant = currentTenant();
    const conn = tdb();
    const deviceHash = ctx().app?.deviceHash ?? null;
    const learning = await studySettingsFor(conn, tenant.id);
    if (!learning || !CODE_SIGN_IN.includes(learning.studentSignIn)) throw learnError('learn_code_off');
    if (await ipCodeLocked(conn, ip, now)) throw learnError('learn_code_locked');
    const hash = codeHash(b.code);
    // ONE check at a time per code (p9-int, the security review): the lock check, the PIN check and the failure's record
    // under the code's transaction lock — parallel guesses of one code otherwise all passed the check before any failure
    // was counted (N guesses a window instead of 10). Other codes never wait.
    const checked = await runInTx(async (tx): Promise<{ locked: true } | { invalid: true } | { pin: PinRow }> => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lrn_code:${hash}`}))`);
      const pin = await pinByCode(tx, b.code);
      const since = pin?.issuedAt ? new Date(pin.issuedAt) : null;
      if (await codeLockedUntil(tx, hash, since, now)) return { locked: true };
      const usable = !!pin && pin.status === 'active' && !!pin.pinHash;
      // the same scrypt work whether the code has a PIN or not
      const matches = await verifyPassword(b.pin, usable ? pin.pinHash! : await standInHash());
      if (!usable || !matches) {
        await recordAttempt(tx, { kind: 'code_verify', phoneHash: hash, ip, success: false, deviceHash }, now);
        if (pin?.pinHash) await markPinFailure(tx, pin.studentId, hash, since, now);
        return { invalid: true };
      }
      return { pin };
    });
    if ('locked' in checked) throw learnError('learn_code_locked');
    if ('invalid' in checked) throw learnError('learn_code_invalid');
    return checked.pin;
  }

  async signIn(b: { code: string; pin: string; lang?: Lang | undefined }, meta: SessionMeta, priorRefresh: string | null): Promise<PortalAuthResult> {
    const tenant = currentTenant();
    const conn = tdb();
    const now = new Date();
    const hash = codeHash(b.code);
    const pin = await this.check(b, meta.ip, now);
    const lang = b.lang ?? ctx().lang;
    const result = await runInTx(async (tx) => {
      const settings = await loadPortalSettings(tx);
      if (!settings) throw portalError('portal_disabled');
      const identity = await codeIdentityAtSignIn(tx, pin.studentId, lang, now);
      if (!identity) throw portalError('portal_revoked');
      const reach = await identityReach(tx, this.resolver(), identity, settings, tenant.id);
      if (!reach.study.length) throw portalError('portal_no_access');
      // one at a time with this identity's refreshes and sign-outs (Q7)
      await lockIdentitySessions(tx, identity.id);
      const rt = new RefreshTokens(new PortalSessionStore(tx, ctx().lang, () => now, false, 'web'), () => now, PORTAL_REFRESH_TTL_MS);
      if (priorRefresh) await rt.revoke(priorRefresh);
      const refresh = await rt.issue(identity.id, meta, newFamilyId(identity.tokenVersion));
      await enforceSessionCap(tx, identity.id, refresh.familyId, now);
      await tx.execute(sql`update lrn_student_pins set last_used_at = ${now.toISOString()}::timestamptz, failed_count = 0, locked_until = null where student_id = ${pin.studentId}`);
      const accessToken = await this.tokens.sign(tenant.id, { identityId: identity.id, tokenVersion: identity.tokenVersion, familyId: refresh.familyId });
      return { response: { accessToken, expiresIn: PORTAL_LIMITS.accessTtlSec, me: portalMe(identity, reach.follow.length) }, refresh };
    });
    // a success resets the code's failure count (the lock window starts after it)
    await recordAttempt(conn, { kind: 'code_verify', phoneHash: hash, ip: meta.ip, success: true }, now);
    return result;
  }

  /** Phase 8 (P8-A2): the same sign-in on a device of the «ECMS Pro» app (MOBILE_PATHS.portal.code). */
  async signInOnDevice(b: { code: string; pin: string; lang?: Lang | undefined; device: DeviceInfo }, ip: string | null): Promise<MobilePortalAuthResponse> {
    const tenant = currentTenant();
    const conn = tdb();
    const now = new Date();
    const hash = codeHash(b.code);
    const pin = await this.check(b, ip, now);
    const lang = b.lang ?? ctx().lang;
    const response = await runInTx(async (tx) => {
      const settings = await loadPortalSettings(tx);
      if (!settings) throw portalError('portal_disabled');
      const identity = await codeIdentityAtSignIn(tx, pin.studentId, lang, now);
      if (!identity) throw portalError('portal_revoked');
      const reach = await identityReach(tx, this.resolver(), identity, settings, tenant.id);
      if (!reach.study.length) throw portalError('portal_no_access');
      await lockIdentitySessions(tx, identity.id);
      const started = await startPortalDevice(tx, identity, portalDeviceFacts(b.device), portalAppMeta(ip, b.device.platform, lang), now);
      await tx.execute(sql`update lrn_student_pins set last_used_at = ${now.toISOString()}::timestamptz, failed_count = 0, locked_until = null where student_id = ${pin.studentId}`);
      return mobilePortalResponse(this.tokens, tenant.id, identity, reach.follow.length, started);
    });
    await recordAttempt(conn, { kind: 'code_verify', phoneHash: hash, ip, success: true, deviceHash: ctx().app?.deviceHash ?? null }, now);
    return response;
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

/* ------------------------------------------------------------------ PIN rules (the credential's issue and me/pin) */

/** 6–8 digits; not the code's own digits; not a run (123456, 987654) nor a repeat (111111). */
export function pinWeak(pin: string, code?: string | null): boolean {
  if (!new RegExp(`^\\d{${LRN_PIN_RULES.minDigits},${LRN_PIN_RULES.maxDigits}}$`).test(pin)) return true;
  if (/^(\d)\1+$/.test(pin)) return true;
  const d = [...pin].map(Number);
  const step = d[1]! - d[0]!;
  if ((step === 1 || step === -1) && d.every((x, i) => i === 0 || x - d[i - 1]! === step)) return true;
  const digits = (code ?? '').replace(/\D/g, '');
  if (digits && (pin === digits || digits.endsWith(pin))) return true;
  return false;
}

/** A random PIN that passes pinWeak() (6 digits). */
export function newPin(code?: string | null): string {
  for (;;) {
    const pin = String(randomInt(0, 10 ** LRN_PIN_RULES.minDigits)).padStart(LRN_PIN_RULES.minDigits, '0');
    if (!pinWeak(pin, code)) return pin;
  }
}
