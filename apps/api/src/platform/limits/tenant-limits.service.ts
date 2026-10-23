/**
 * L-C1 — a center's limits in the console (docs/PHASE9-LMS-PLAN.md §2.4, §4.7, §9.4 «الحدود»): GET / PUT
 * LEARNING_PLATFORM_PATHS.tenantLimits(id).
 *
 *   values     the center's own overrides (`tenants.limits`, whitelisted keys only; null = inherit)
 *   effective  every key's value and where it comes from: the center's override, else its active plan's
 *              (`subscriptions.plan_id` → `plans.limits`), else LIMIT_DEFAULTS (@ecms/shared resolveAllLimits)
 *
 * Reads are fresh (never the resolver's 60 s cache: the console shows what is stored). A write takes only whitelisted
 * keys with positive integer values or null (422 learn_limit_invalid otherwise) and a reason (1–200 characters); keys
 * of the stored jsonb outside the whitelist are kept as they are (never read, never dropped by a write). One
 * transaction: the row locked, merged, written, and one platform_audit row `tenant.limits.updated` {changes: {key:
 * [old, new]}, reason}; nothing written, nothing audited when nothing changes. After the commit LIMITS_RESOLVER.bump()
 * drops the center's cached values and its TenantResolver record, so the center's next request — the site-media quota,
 * an upload's reservation — uses the new values at once.
 * Phase 10 (B2, the lead's hunk): `effective` is the resolver's answer (core/limits resolveStoredLimits, read fresh): the
 * plan in force (a pending paid plan from its first day) and the storage packs in force — source `addon` with `base` and
 * `addon` beside the value (D7: the center's override is the base, the packs add to it).
 */
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { LIMIT_KEYS, LimitsWriteSchema, readLimits, type LimitKey, type TenantLimitsDto } from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { readStoredLimits, resolveStoredLimits, type StoredLimits } from '../../core/limits/limits.js';
import { pconn, runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { tenants } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { LIMITS_RESOLVER, type LimitsResolver } from '../../learning/contracts.js';
import { learnError } from '../../learning/learning-http.js';
import { consoleAudit } from '../admin-actions/console-audit.js';

/** PUT body (TenantLimitsWrite). */
export const TenantLimitsWriteSchema = z.object({
  values: LimitsWriteSchema,
  reason: z.string().trim().min(1, 'required').max(200, 'max_length'),
}).strict();

const notFound = () => new NotFoundException({ code: 'tenant_not_found' });

/** The 422 of a body that does not parse: learn_limit_invalid with the issues (`values.<key>`, `reason`). */
const invalid = (e: z.ZodError) => learnError('learn_limit_invalid', { issues: e.issues.map((i) => ({ path: i.path.join('.'), code: i.message })) });

@Injectable()
export class TenantLimitsService {
  constructor(@Inject(LIMITS_RESOLVER) private readonly limits: LimitsResolver) {}

  /** The stored values of a center and its active plan (fresh), or null when there is no such center. */
  private async stored(conn: PlatformConn, tenantId: number, lock = false): Promise<{ tenant: Record<string, unknown>; plan: unknown; limits: StoredLimits } | null> {
    const r = await conn.execute(sql`
      select t.limits as tenant, p.limits as plan
      from tenants t left join subscriptions s on s.tenant_id = t.id left join plans p on p.id = s.plan_id
      where t.id = ${tenantId}
      limit 1 ${lock ? sql`for update of t` : sql``}`);
    const row = r.rows[0] as { tenant: unknown; plan: unknown } | undefined;
    if (!row) return null;
    const tenant = row.tenant && typeof row.tenant === 'object' && !Array.isArray(row.tenant) ? (row.tenant as Record<string, unknown>) : {};
    return { tenant, plan: row.plan ?? null, limits: await readStoredLimits(tenantId, conn) };
  }

  private dto(s: { tenant: Record<string, unknown>; limits: StoredLimits }): TenantLimitsDto {
    const own = readLimits(s.tenant);
    const values = Object.fromEntries(LIMIT_KEYS.map((k) => [k, own[k] ?? null])) as Record<LimitKey, number | null>;
    return { values, effective: resolveStoredLimits(s.limits, s.tenant) };
  }

  async get(tenantId: number): Promise<TenantLimitsDto> {
    const s = await this.stored(pconn(), tenantId);
    if (!s) throw notFound();
    return this.dto(s);
  }

  async put(tenantId: number, body: unknown): Promise<TenantLimitsDto> {
    const parsed = TenantLimitsWriteSchema.safeParse(body);
    if (!parsed.success) throw invalid(parsed.error);
    const { values, reason } = parsed.data;
    const out = await runInPlatformTx(async (tx) => {
      const s = await this.stored(tx, tenantId, true);
      if (!s) throw notFound();
      const before = readLimits(s.tenant);
      const next: Record<string, unknown> = { ...s.tenant };
      const changes: Record<string, [number | null, number | null]> = {};
      for (const k of LIMIT_KEYS) {
        if (!(k in values)) continue;
        const v = values[k] ?? null;
        const old = before[k] ?? null;
        if (v === null) delete next[k];
        else next[k] = v;
        if (old !== v) changes[k] = [old, v];
      }
      if (!Object.keys(changes).length) return { dto: this.dto(s), changed: false };
      await tx.update(tenants).set({ limits: next as Record<string, number>, updatedAt: sql`now()` }).where(eq(tenants.id, tenantId));
      await consoleAudit(tx, 'tenant.limits.updated', { changes, reason }, tenantId);
      return { dto: this.dto({ tenant: next, limits: s.limits }), changed: true };
    });
    if (out.changed) this.limits.bump(tenantId);
    return out.dto;
  }
}
