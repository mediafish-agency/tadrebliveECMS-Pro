/**
 * STORAGE_QUOTA (L-A3 → L-V1; learning/contracts.ts StorageQuota; docs/PHASE9-LMS-PLAN.md D10, §11.4): a center's
 * «التعلّم» files count against `learningStorageBytes` (LIMITS_RESOLVER, L-A1: the center's override, else its plan's,
 * else LIMIT_DEFAULTS — 5 GiB). Usage = Σ stored_bytes + Σ reserved_bytes of the live rows (`deleted_at is null`):
 *   reserve   at an upload's START, before any URL is issued: under the center's advisory lock
 *             (`lrn_media:quota`, transaction-scoped), `used + reserved + bytes ≤ limit` or nothing is reserved — two
 *             uploads racing for one slot: exactly one wins (the spec «reservation race»);
 *   settle    at completion: the reservation becomes stored bytes (what the bucket holds);
 *   release   an abandoned / aborted / failed upload gives its reservation back.
 * Images are stored at once (reserve + settle in one transaction). `reserve` MUST run inside the caller's transaction
 * (runInTx): the lock lives until its commit, so the row it reserves on and the check commit together.
 * LIMITS_RESOLVER is L-A1's LimitsModule's (LearningAuthoringModule imports it): since the integration it is always
 * injected in the app (test/learning/integration-seams.int.spec.ts: a plan's value decides). The @Optional fallback — the
 * center's own `tenants.limits` value, else the default, without the plan's — is kept for a module graph without
 * LimitsModule (none in AppModule; the plan does not remove it).
 */
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { resolveLimitValue, type LimitSource } from '@ecms/shared';
import { currentTenant } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { LIMITS_RESOLVER, type LimitsResolver, type StorageQuota } from '../contracts.js';

export interface StorageUsage {
  used: number;
  reserved: number;
  limit: number;
  source: LimitSource;
}

/**
 * Σ stored / Σ reserved of the live files. An upload still `uploading` past its expiry (24 h) no longer holds its
 * reservation (the daily pass deletes it; until then it must not block anyone).
 */
export async function storageUsed(conn: TenantConn): Promise<{ used: number; reserved: number }> {
  const r = await conn.execute(sql`
    select coalesce(sum(stored_bytes), 0)::bigint as used,
      coalesce(sum(reserved_bytes) filter (where status <> 'uploading' or upload_expires_at is null or upload_expires_at > now()), 0)::bigint as reserved
    from lrn_media where deleted_at is null`);
  const row = r.rows[0] as { used: string | number; reserved: string | number };
  return { used: Number(row.used), reserved: Number(row.reserved) };
}

/** The center's quota lock (held until the transaction ends). */
export async function lockQuota(tx: TenantConn): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('lrn_media:quota'))`);
}

@Injectable()
export class LearningStorageQuota implements StorageQuota {
  constructor(@Optional() @Inject(LIMITS_RESOLVER) private readonly limits?: LimitsResolver) {}

  /** learningStorageBytes of the current center (and where it comes from). */
  async limit(): Promise<{ value: number; source: LimitSource }> {
    const t = currentTenant();
    if (this.limits) return this.limits.resolve(t.id, 'learningStorageBytes');
    return resolveLimitValue('learningStorageBytes', t.limits, null);
  }

  /** What the center uses now against its limit (the uploads' 409 details, «ملفات التعلّم»). */
  async usage(conn: TenantConn): Promise<StorageUsage> {
    const [{ value, source }, u] = await Promise.all([this.limit(), storageUsed(conn)]);
    return { ...u, limit: value, source };
  }

  async reserve(conn: TenantConn, mediaId: number, bytes: number): Promise<{ ok: boolean; used: number; reserved: number; limit: number }> {
    const { value: limit } = await this.limit();
    await lockQuota(conn);
    const { used, reserved } = await storageUsed(conn);
    if (used + reserved + bytes > limit) return { ok: false, used, reserved, limit };
    await conn.execute(sql`update lrn_media set reserved_bytes = reserved_bytes + ${bytes}, updated_at = now() where id = ${mediaId}`);
    return { ok: true, used, reserved: reserved + bytes, limit };
  }

  async settle(conn: TenantConn, mediaId: number, storedBytes: number): Promise<void> {
    await conn.execute(sql`update lrn_media set stored_bytes = ${Math.max(0, Math.floor(storedBytes))}, reserved_bytes = 0, updated_at = now() where id = ${mediaId}`);
  }

  async release(conn: TenantConn, mediaId: number): Promise<void> {
    await conn.execute(sql`update lrn_media set reserved_bytes = 0, updated_at = now() where id = ${mediaId}`);
  }
}
