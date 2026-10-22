/**
 * «ربط جهاز حضور ذاتي» — kiosk pairing (P8-A1; docs/PHASE8-APPS-PLAN.md §2.5, §7 «Kiosk»). An admin with users:manage
 * starts it on a KIOSK-ONLY user's form (POST DEVICE_PATHS.kioskPairing: 409 pairing_not_kiosk otherwise); the answer
 * shows the code ONCE: 16 Crockford base32 characters (80 random bits), only its sha256 stored (`device_pairings`), 10
 * minutes, single use; a new pairing of the same user replaces the open one, DELETE cancels it. The tablet redeems it
 * with POST MOBILE_PATHS.staff.pair (auth/mobile/mobile-auth.service.ts pair: 10 / min per address, 5 failed checks of
 * one pairing end it).
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { MOBILE_ERRORS, MOBILE_LIMITS, PAIRING_CODE_ALPHABET, isKioskOnly, pairingUrl, type KioskPairingCreateResponse } from '@ecms/shared';
import { slugHost } from '../../cms/center/canonical.js';
import { tableError } from '../../core/http/errors.js';
import { currentTenant, currentUser, runInTx } from '../../core/tenancy/tenant-context.js';
import { auditLog, devicePairings } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { TenantAccounts } from '../accounts.js';

/** sha256 hex of a canonical pairing code (normalizePairingCode). */
export const pairingCodeHash = (code: string): string => createHash('sha256').update(`ecms:pairing:${code}`, 'utf8').digest('hex');

/** 16 characters of the Crockford alphabet from 10 random bytes (80 bits, 5 per character). */
export function newPairingCode(): string {
  const bytes = randomBytes(10);
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  let out = '';
  for (let i = 15; i >= 0; i--) out += PAIRING_CODE_ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return out;
}

/** The open (unused) pairings of a user end: a new one replaces them, DELETE cancels them. */
async function dropOpen(tx: TenantConn, userId: number): Promise<number> {
  const r = await tx.delete(devicePairings).where(and(eq(devicePairings.userId, userId), isNull(devicePairings.usedAt))).returning({ id: devicePairings.id });
  return r.length;
}

/** POST DEVICE_PATHS.kioskPairing(userId): the target must be an active kiosk-only account (else 409 pairing_not_kiosk). */
export async function createKioskPairing(userId: number, ip: string | null): Promise<KioskPairingCreateResponse> {
  const tenant = currentTenant();
  const actor = currentUser();
  const code = newPairingCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + MOBILE_LIMITS.pairing.codeTtlMin * 60_000);
  await runInTx(async (tx) => {
    const user = await new TenantAccounts(tx, tenant).loadAuthUser(userId);
    if (!user || !isKioskOnly(user)) throw tableError(MOBILE_ERRORS, 'pairing_not_kiosk');
    await dropOpen(tx, userId);
    await tx.insert(devicePairings).values({ userId, codeHash: pairingCodeHash(code), createdBy: actor.id, expiresAt, createdAt: now });
    await tx.insert(auditLog).values({ userId: actor.id, model: 'user', recordId: userId, action: 'update', ip, changes: { kioskPairing: [null, 'created'] } });
  });
  return { code, url: pairingUrl(slugHost(tenant), code), expiresAt: expiresAt.toISOString() };
}

/** DELETE DEVICE_PATHS.kioskPairing(userId): the open pairing ends (204 even when there was none). */
export async function cancelKioskPairing(userId: number, ip: string | null): Promise<void> {
  const actor = currentUser();
  await runInTx(async (tx) => {
    if (await dropOpen(tx, userId)) {
      await tx.insert(auditLog).values({ userId: actor.id, model: 'user', recordId: userId, action: 'update', ip, changes: { kioskPairing: ['open', null] } });
    }
  });
}
