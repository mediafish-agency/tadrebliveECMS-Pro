/**
 * `platform_secrets` (docs/SAAS-DESIGN.md §2.1): write-only sealed values (core/crypto/secret-box.ts `v1.*`, AAD
 * `ecms:platform-secret:<key>`), never granted to ecms_site_ro, never returned by any endpoint. Commerce opens them
 * in memory only, for the call that needs them:
 *  - `odoo.secret`     the Odoo API client keys as JSON `{publicKey, secret}` (cli/odoo-credentials.ts, over stdin);
 *  - `odoo.callback_secret`  Phase 2 callbacks (same CLI, optional);
 *  - `ga4.api_secret`, `meta.capi_token`  the analytics relay (A3's PUT /api/platform/secrets/:key, owner only).
 * Errors never carry the value.
 */
import { Logger } from '@nestjs/common';
import type { PlatformSecretKey } from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { secretBox } from '../../core/crypto/secret-box.js';
import { platformSecrets } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { platformConn } from './platform-settings.js';

export const platformSecretAad = (key: PlatformSecretKey): string => `ecms:platform-secret:${key}`;

const log = new Logger('PlatformSecrets');

/** The opened value, or null when it is not set, no key is configured, or it does not open (logged, never thrown). */
export async function readPlatformSecret(key: PlatformSecretKey, conn: PlatformConn = platformConn()): Promise<string | null> {
  const [row] = await conn.select({ sealed: platformSecrets.sealed }).from(platformSecrets).where(eq(platformSecrets.key, key)).limit(1);
  if (!row) return null;
  const box = secretBox();
  if (!box.ready) return null;
  try {
    return box.open(row.sealed, platformSecretAad(key)).plain;
  } catch (e) {
    log.warn(`platform secret '${key}' does not open: ${(e as { code?: string }).code ?? 'error'}`);
    return null;
  }
}

/** Seal and store a value (upsert). Throws when ECMS_SECRET_KEY is not configured. */
export async function writePlatformSecret(key: PlatformSecretKey, value: string, conn: PlatformConn = platformConn(), adminId: number | null = null): Promise<void> {
  const box = secretBox();
  if (!box.ready) throw new Error('ECMS_SECRET_KEY is not set: the secret cannot be stored');
  const sealed = box.seal(value, platformSecretAad(key));
  await conn.insert(platformSecrets).values({ key, sealed, kid: box.currentKid, updatedBy: adminId })
    .onConflictDoUpdate({ target: platformSecrets.key, set: { sealed, kid: box.currentKid, updatedAt: new Date(), updatedBy: adminId } });
}
