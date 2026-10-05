/**
 * Which centers are in use right now (in-process, per API process): the tenancy middleware notes every request to a
 * center. Scheduled work that only matters while people are working (the «attendance not taken» sweep) runs for
 * these centers only, so an idle center costs nothing (no pool is opened, no query runs).
 */
import type { TenantRecord } from '../../db/types.js';

interface Seen {
  at: number;
  tenant: TenantRecord;
}

const seen = new Map<number, Seen>();

/** A request reached this center (cheap: one Map write). */
export function noteTenantActivity(tenant: TenantRecord, now = Date.now()): void {
  seen.set(tenant.id, { at: now, tenant });
}

/** Centers with a request in the last `withinMs` (the record as of their latest request). Older entries are dropped. */
export function recentTenants(withinMs: number, now = Date.now()): TenantRecord[] {
  const out: TenantRecord[] = [];
  for (const [id, s] of seen) {
    if (now - s.at <= withinMs) out.push(s.tenant);
    else seen.delete(id);
  }
  return out;
}

/** Forget a center (suspended / deleted): it is not active any more. */
export function forgetTenantActivity(tenantId: number): void {
  seen.delete(tenantId);
}
