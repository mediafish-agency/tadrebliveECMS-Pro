/**
 * Reading `platform_settings` (docs/SAAS-DESIGN.md §2.1; the schemas in @ecms/shared platform-settings.ts). A missing
 * row, or one that no longer matches its schema, reads as the default (migration 0002 inserts the same defaults).
 * Admins edit them through A3's GET|PUT /api/platform/settings/:key; commerce only reads, on the open platform
 * transaction when there is one (pconn) so a service sees its own writes.
 */
import { DEFAULT_PLATFORM_SETTINGS, parsePlatformSetting, type PlatformSettingKey, type PlatformSettings, type PlatformSettingsInput } from '@ecms/shared';
import { eq, inArray, sql } from 'drizzle-orm';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { platformSettings } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';

type EditableKey = Exclude<PlatformSettingKey, 'founding_cutoff'>;

/** The connection commerce reads with: the open runInPlatformTx() transaction, else the platform pool. */
export function platformConn(): PlatformConn {
  const c = maybeCtx();
  return c?.ptx ?? platformDb();
}

/** One setting (its default when the row is missing or invalid). */
export async function getSetting<K extends EditableKey>(key: K, conn: PlatformConn = platformConn()): Promise<PlatformSettings[K]> {
  const [row] = await conn.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, key)).limit(1);
  return (row ? parsePlatformSetting(key, row.value) : null) ?? (structuredClone(DEFAULT_PLATFORM_SETTINGS[key]) as PlatformSettings[K]);
}

/** Several settings in one query. */
export async function getSettings<K extends EditableKey>(keys: readonly K[], conn: PlatformConn = platformConn()): Promise<Pick<PlatformSettings, K>> {
  const rows = await conn.select({ key: platformSettings.key, value: platformSettings.value }).from(platformSettings).where(inArray(platformSettings.key, [...keys]));
  const out = {} as Pick<PlatformSettings, K>;
  for (const k of keys) {
    const row = rows.find((r) => r.key === k);
    out[k] = ((row ? parsePlatformSetting(k, row.value) : null) ?? structuredClone(DEFAULT_PLATFORM_SETTINGS[k])) as PlatformSettings[K];
  }
  return out;
}

/** `founding_cutoff` (written once by 0002); null when the row is missing. */
export async function foundingCutoff(conn: PlatformConn = platformConn()): Promise<Date | null> {
  const [row] = await conn.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, 'founding_cutoff')).limit(1);
  const v = row ? parsePlatformSetting('founding_cutoff', row.value) : null;
  return v ? new Date(v) : null;
}

/**
 * Write one setting (tests, and the commerce code that owns a key's lifecycle). Validated with the key's schema;
 * `version` + 1. The admin endpoints are A3's. A key with a zod default (e.g. `billing.mode`, cart payments) may be left
 * out: it is stored as its default.
 */
export async function putSetting<K extends EditableKey>(key: K, value: PlatformSettingsInput[K], conn: PlatformConn = platformConn(), adminId: number | null = null): Promise<void> {
  const parsed = parsePlatformSetting(key, value);
  if (parsed === null) throw new Error(`platform setting '${key}': invalid value`);
  await conn.insert(platformSettings).values({ key, value: parsed, updatedBy: adminId })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: parsed, updatedAt: new Date(), updatedBy: adminId, version: sql`${platformSettings.version} + 1` } });
}
