/**
 * platform_audit rows of the console's own actions (staff, settings, secrets, alerts), written INSIDE the action's
 * runInPlatformTx(): the row commits with the change and disappears with a rollback. platform/audit.ts
 * (platformAuditLog) stays the fire-and-forget variant for work outside a transaction (provisioning).
 * `details` never holds a password, a secret value or a token.
 */
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { platformAudit } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';

export async function consoleAudit(conn: PlatformConn, action: string, details: Record<string, unknown>, tenantId: number | null = null): Promise<void> {
  const c = maybeCtx();
  await conn.insert(platformAudit).values({
    action, tenantId, details, adminId: c?.kind === 'platform' ? (c.user?.id ?? null) : null, ip: c?.ip ?? null,
  });
}

