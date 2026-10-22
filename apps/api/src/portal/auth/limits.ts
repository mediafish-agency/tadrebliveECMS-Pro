/**
 * The portal's sign-in limits counted in the DB (A6; docs/SAAS-DESIGN.md §7 «Login», docs/CONTRACTS.md «Phase 4» deviation
 * 4): every attempt is a `portal_auth_attempts` row keyed by HMACs only (`phone_hash` = the platform's phoneHash, the same
 * as otp_challenges.phone_hash; `ip_hash` = the daily-salted ipHash), so every limit survives a restart and no phone or
 * address is ever stored in clear. P1 purges the rows after PORTAL_LIMITS.authAttemptRetentionDays.
 *
 *  - a PHONE is locked ON AN ADDRESS for PORTAL_LIMITS.lockMinutes once that (phone, address) collected
 *    PORTAL_LIMITS.failuresPerHourLock wrong codes within an hour (counted since its last successful sign-in from that
 *    address): known and unknown phones alike — every phone gets a real challenge, nothing about the phone is looked
 *    up, so the lock never tells them apart. Per (phone, address) since the Phase 4 final follow-up (Q2): a stranger's
 *    wrong codes from their own network no longer lock the guardian out; brute force is bounded by the codes a number
 *    can get (OTP_LIMITS.perPhonePerDayPortal a day per center) × 5 checks each, whatever the addresses. Only a code
 *    really compared on a live challenge of that phone counts (failure rows carry the phone hash only then): made-up,
 *    foreign, used or exhausted challenges and failed links count for the ip alone. A locked (phone, address) gets no
 *    code (request) and no code check (verify); a valid staff login link still works (it is the center's way back in
 *    for a locked-out guardian);
 *  - an IP is locked for code checks after PORTAL_IP_FAILURES_PER_HOUR failed checks / links in an hour (many phones
 *    from one network: carrier NAT keeps the number generous);
 *  - login-link redemptions: PORTAL_LIMITS.linkAttemptsPerIpPerHour per IP and hour, any outcome.
 * The code sends themselves (3 / 15 min and 6 / day per phone and address, 12 / day per phone, 60 / hour and 10 / day per
 * address — all per center —, the center's daily cap) are counted by the commerce OTP service in the platform's
 * otp_challenges.
 * The ip salt turns at Cairo midnight: a window looks for every hash that can name the address over it.
 * O2 (p9-fix): «an address» is limitAddress()'s (commerce/common/keys.ts) — an IPv4 address as it is, an IPv6 one BY
 * ITS /64 — in every row written and every window read here (recordAttempt, ipHashesSince), so one client rotating
 * through its /64 is one address for every limit above (the OTP checks, the phone lock on an address, the links, the
 * code sign-in and the PIN change); the portal's code sends are counted the same way (portal-auth.service.ts passes the
 * OTP service the /64). An IPv4 address hashes exactly as before; IPv6 rows written before p9-fix (by full address)
 * stop counting at the deploy — every window here is at most a day.
 * Phase 9 (L-A2): code + PIN sign-in counts `code_verify` rows keyed by codeHash() (below): a CODE locks after
 * LRN_PIN_RULES.failuresPerCodeHour failures in an hour (any address) for lockMinutes, an ADDRESS after
 * failuresPerIpHour failed code checks in an hour; both answer 429 learn_code_locked.
 * Phase 8 (P8-A2, docs/PHASE8-APPS-PLAN.md §2.11): an «ECMS Pro» app request carries its device (`device_hash`, the
 * sha256 of X-ECMS-Device) on every row, and its locks count per DEVICE instead of per address — the (number, device)
 * lock (MOBILE_LIMITS.portalLock: 10 failures an hour), a device's own lock (30 an hour) and an address's ceiling of 120
 * an hour (the web's 60): a device id is the client's choice, so the address keeps a ceiling above every device (rotating
 * ids buys at most the address's 120). The web's rows and windows are exactly as before.
 */
import { LRN_PIN_RULES, MOBILE_LIMITS, PORTAL_LIMITS } from '@ecms/shared';
import { sql, type SQL } from 'drizzle-orm';
import { limitIpHash, phoneHash } from '../../commerce/common/keys.js';
import { portalAuthAttempts } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { pgArray } from '../../modules/billing/sql.js';

/** Phase 9 (L-A2): `code_verify` = a code + PIN sign-in (or a PIN change's current PIN), keyed by codeHash(). */
export type PortalAttemptKind = 'otp_request' | 'otp_verify' | 'link' | 'code_verify';

/** Failed code checks of one IP (hash) in an hour that lock that IP's code checks for the rest of the hour. */
export const PORTAL_IP_FAILURES_PER_HOUR = 60;

const HOUR_MS = 3_600_000;

/**
 * The ip hashes that may name `ip` (its limit address: an IPv6 address's /64) over the last `ms` (≤ a day: one, or two
 * across Cairo midnight); [] without an ip.
 */
export function ipHashesSince(ip: string | null | undefined, now: Date, ms: number): string[] {
  const a = limitIpHash(ip, now);
  const b = limitIpHash(ip, new Date(now.getTime() - ms));
  return [...new Set([a, b].filter((h): h is string => !!h))];
}

/** The ip hashes that may name `ip` over the last hour (one, or two around Cairo midnight); [] without an ip. */
export const ipHashesOfLastHour = (ip: string | null | undefined, now: Date): string[] => ipHashesSince(ip, now, HOUR_MS);

export async function recordAttempt(
  conn: TenantConn,
  a: { kind: PortalAttemptKind; phoneHash: string | null; ip: string | null | undefined; success: boolean; /** Phase 8: an app request's device */ deviceHash?: string | null },
  now: Date,
): Promise<void> {
  await conn.insert(portalAuthAttempts).values({
    kind: a.kind, phoneHash: a.phoneHash, ipHash: limitIpHash(a.ip, now), success: a.success, at: now, ...(a.deviceHash ? { deviceHash: a.deviceHash } : {}),
  });
}

/**
 * Until when a phone (hash) is locked on the address `ip`, or null. Locked = some failure F of the last lock period, from
 * that address, closed a window of `failuresPerHourLock` failures within an hour (failures after the phone's last success
 * from that address only): until F + lockMinutes. Without an address: the rows without one.
 */
export async function phoneLockedUntil(conn: TenantConn, phoneHash: string, ip: string | null | undefined, now: Date, deviceHash?: string | null): Promise<Date | null> {
  const lockMs = PORTAL_LIMITS.lockMinutes * 60_000;
  const since = new Date(now.getTime() - lockMs - HOUR_MS);
  const hashes = ipHashesSince(ip, now, lockMs + HOUR_MS);
  // Phase 8: an app request's lock is per (number, DEVICE) — MOBILE_LIMITS.portalLock (the same 10 an hour, 60 minutes)
  const fromIp = deviceHash ? sql`device_hash = ${deviceHash}` : hashes.length ? sql`ip_hash = any(${pgArray(hashes)}::text[])` : sql`ip_hash is null`;
  const r = await conn.execute(sql`
    with last_ok as (
      select max(at) as at from portal_auth_attempts
      where phone_hash = ${phoneHash} and ${fromIp} and success and kind in ('otp_verify', 'link') and at > ${since}::timestamptz
    ), failures as (
      select a.at, count(*) over (order by a.at range between interval '1 hour' preceding and current row) as n
      from portal_auth_attempts a, last_ok
      where a.phone_hash = ${phoneHash} and ${fromIp} and not a.success and a.kind = 'otp_verify'
        and a.at > ${since}::timestamptz and a.at > coalesce(last_ok.at, '-infinity'::timestamptz)
    )
    select max(at) as "lockedAt" from failures where n >= ${PORTAL_LIMITS.failuresPerHourLock}`);
  const at = (r.rows[0] as { lockedAt: Date | string | null } | undefined)?.lockedAt;
  if (!at) return null;
  const until = new Date(new Date(at).getTime() + lockMs);
  return until.getTime() > now.getTime() ? until : null;
}

/** Failed code checks / link redemptions of an IP in the last hour. */
async function ipCount(conn: TenantConn, hashes: string[], now: Date, filter: SQL): Promise<number> {
  if (!hashes.length) return 0;
  const r = await conn.execute(sql`
    select count(*)::int as n from portal_auth_attempts
    where ip_hash = any(${pgArray(hashes)}::text[]) and at > ${new Date(now.getTime() - HOUR_MS)}::timestamptz and ${filter}`);
  return Number((r.rows[0] as { n: number }).n);
}

/** The IP failed too many code checks this hour (Phase 8: an app request's ceiling is MOBILE_LIMITS.portalLock.ipFailuresPerHour). */
export async function ipVerifyLocked(conn: TenantConn, ip: string | null | undefined, now: Date, app = false): Promise<boolean> {
  const n = await ipCount(conn, ipHashesOfLastHour(ip, now), now, sql`not success and kind in ('otp_verify', 'link')`);
  return n >= (app ? MOBILE_LIMITS.portalLock.ipFailuresPerHour : PORTAL_IP_FAILURES_PER_HOUR);
}

/** Phase 8: the app's device failed MOBILE_LIMITS.portalLock.deviceFailuresPerHour code checks / links this hour (any number). */
export async function deviceVerifyLocked(conn: TenantConn, deviceHash: string, now: Date): Promise<boolean> {
  const r = await conn.execute(sql`
    select count(*)::int as n from portal_auth_attempts
    where device_hash = ${deviceHash} and at > ${new Date(now.getTime() - HOUR_MS)}::timestamptz and not success and kind in ('otp_verify', 'link')`);
  return Number((r.rows[0] as { n: number }).n) >= MOBILE_LIMITS.portalLock.deviceFailuresPerHour;
}

/** The IP redeemed (or tried) PORTAL_LIMITS.linkAttemptsPerIpPerHour links this hour. */
export async function ipLinkLocked(conn: TenantConn, ip: string | null | undefined, now: Date): Promise<boolean> {
  const n = await ipCount(conn, ipHashesOfLastHour(ip, now), now, sql`kind = 'link'`);
  return n >= PORTAL_LIMITS.linkAttemptsPerIpPerHour;
}

/* ------------------------------------------------------------------ Phase 9 (L-A2): code + PIN sign-in */

/**
 * The `phone_hash` of a student code's attempts: the same HMAC key as phones, over the domain-separated `code:<CODE>`
 * (a phone is E.164 `+20…`, so the two never collide). The code is upper-cased and trimmed first.
 */
export const normalizeStudentCode = (code: string): string => code.trim().toUpperCase();
export const codeHash = (code: string): string => phoneHash(`code:${normalizeStudentCode(code)}`);

/**
 * Until when a CODE is locked, or null: LRN_PIN_RULES.failuresPerCodeHour failed checks of it within an hour — from ANY
 * address (a PIN is 6–8 digits: per address would let many addresses share the guessing) — counted after `since` (its
 * last success, or the PIN's issue: a staff reset unlocks it) lock it for LRN_PIN_RULES.lockMinutes after the failure
 * that reached the count. Known and unknown codes alike (nothing about the code is looked up).
 */
export async function codeLockedUntil(conn: TenantConn, hash: string, since: Date | null, now: Date): Promise<Date | null> {
  const lockMs = LRN_PIN_RULES.lockMinutes * 60_000;
  const from = new Date(Math.max(now.getTime() - lockMs - HOUR_MS, since?.getTime() ?? 0));
  const r = await conn.execute(sql`
    with last_ok as (
      select max(at) as at from portal_auth_attempts where phone_hash = ${hash} and kind = 'code_verify' and success and at > ${from}::timestamptz
    ), failures as (
      select a.at, count(*) over (order by a.at range between interval '1 hour' preceding and current row) as n
      from portal_auth_attempts a, last_ok
      where a.phone_hash = ${hash} and a.kind = 'code_verify' and not a.success
        and a.at > ${from}::timestamptz and a.at > coalesce(last_ok.at, '-infinity'::timestamptz)
    )
    select max(at) as "lockedAt" from failures where n >= ${LRN_PIN_RULES.failuresPerCodeHour}`);
  const at = (r.rows[0] as { lockedAt: Date | string | null } | undefined)?.lockedAt;
  if (!at) return null;
  const until = new Date(new Date(at).getTime() + lockMs);
  return until.getTime() > now.getTime() ? until : null;
}

/** The address failed LRN_PIN_RULES.failuresPerIpHour code checks this hour (any code). */
export async function ipCodeLocked(conn: TenantConn, ip: string | null | undefined, now: Date): Promise<boolean> {
  const n = await ipCount(conn, ipHashesOfLastHour(ip, now), now, sql`not success and kind = 'code_verify'`);
  return n >= LRN_PIN_RULES.failuresPerIpHour;
}
