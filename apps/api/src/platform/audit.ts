/** Append-only platform audit trail (who did what to which center). Never fails the caller. */
import { maybeCtx } from '../core/tenancy/tenant-context.js';
import { platformDb } from '../db/platform-db.js';
import { platformAudit } from '../db/platform.schema.js';
import type { PlatformConn } from '../db/types.js';

export async function platformAuditLog(action: string, tenantId: number | null, details?: Record<string, unknown>): Promise<void> {
  const c = maybeCtx();
  await platformDb().insert(platformAudit)
    .values({ action, tenantId, adminId: c?.kind === 'platform' ? (c.user?.id ?? null) : null, details: details ?? null, ip: c?.ip ?? null })
    .catch((e: unknown) => console.warn(JSON.stringify({ level: 'warn', msg: 'platform audit failed', action, err: String(e) })));
}

/**
 * The same entry written INSIDE the caller's platform transaction (P7-Q): for a change whose only durable trace is its
 * audit row — a library item's alt text, poster or delete (cms_media has no updated_by), which cli/cms-sync reads to
 * leave an admin's edit alone. Committed with the change or not at all: an entry that failed (or had not landed yet when
 * a sync read the audit) would let the next sync overwrite the admin's text.
 */
export async function platformAuditLogIn(tx: PlatformConn, action: string, tenantId: number | null, details?: Record<string, unknown>): Promise<void> {
  const c = maybeCtx();
  await tx.insert(platformAudit)
    .values({ action, tenantId, adminId: c?.kind === 'platform' ? (c.user?.id ?? null) : null, details: details ?? null, ip: c?.ip ?? null });
}
