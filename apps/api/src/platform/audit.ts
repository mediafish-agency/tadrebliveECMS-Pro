/** Append-only platform audit trail (who did what to which center). Never fails the caller. */
import { maybeCtx } from '../core/tenancy/tenant-context.js';
import { platformDb } from '../db/platform-db.js';
import { platformAudit } from '../db/platform.schema.js';

export async function platformAuditLog(action: string, tenantId: number | null, details?: Record<string, unknown>): Promise<void> {
  const c = maybeCtx();
  await platformDb().insert(platformAudit)
    .values({ action, tenantId, adminId: c?.kind === 'platform' ? (c.user?.id ?? null) : null, details: details ?? null, ip: c?.ip ?? null })
    .catch((e: unknown) => console.warn(JSON.stringify({ level: 'warn', msg: 'platform audit failed', action, err: String(e) })));
}
