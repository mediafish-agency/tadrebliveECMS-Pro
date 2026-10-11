/**
 * Durable dirty marks of the website data refresher (platform `site_refresh_queue`; docs/SAAS-DESIGN.md §6 «Publish
 * and refresh»). A write that changes what a center's PUBLISHED site shows from its live data — groups, teachers,
 * enrollments (seat buckets), payment plans (fees), teacher profiles, group publication, media alt text — marks the
 * center AFTER its commit (never after a rollback); SiteDataRefresher (refresher.ts) rebuilds the catalog part of the
 * snapshot within about a minute.
 *
 * A mark is one statement that inserts only for a center whose site is published (no queue churn for the centers
 * without a site), keeps the oldest `dirty_since` while the row waits, and moves `dirty_since` forward when the row is
 * being processed right now (leased): the worker deletes the row only when `dirty_since` is still the one it claimed,
 * so a change made during a rebuild is never lost. A new mark gives a row that ran out of attempts a fresh start.
 * One transaction marks a center once (bulk edits and imports queue a single upsert).
 */
import { sql } from 'drizzle-orm';
import { maybeCtx, queueAfterCommit } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn } from '../../db/types.js';

const warn = (msg: string, extra: Record<string, unknown>) => console.warn(JSON.stringify({ level: 'warn', msg, ...extra }));

/** Upsert the dirty mark of `tenantId` now (a no-op unless the center has a published site). Never throws. */
export async function markSiteDirty(tenantId: number, reason: string, conn?: PlatformConn): Promise<void> {
  try {
    await (conn ?? maybeCtx()?.platformDb ?? platformDb()).execute(sql`
      insert into site_refresh_queue (tenant_id, dirty_since, reason)
      select ${tenantId}::int, now(), ${reason.slice(0, 40)}
      where exists (select 1 from site_publications where tenant_id = ${tenantId}::int and published)
      on conflict (tenant_id) do update set
        dirty_since = case when site_refresh_queue.lease_until > now() then now() else site_refresh_queue.dirty_since end,
        attempts = case when site_refresh_queue.lease_until > now() then site_refresh_queue.attempts else 0 end,
        reason = excluded.reason`);
  } catch (e) {
    warn('site dirty mark failed', { tenantId, reason, err: e instanceof Error ? e.message : String(e) });
  }
}

/** Transactions (of the current context) that already queued a mark, per center. */
const queued = new WeakMap<object, Set<number>>();

/**
 * Mark `tenantId` once the current transaction (tenant or platform, and every one around it) has committed; now when
 * none is open. One mark per center and transaction.
 */
export function markSiteDirtyAfterCommit(tenantId: number, reason: string): void {
  const c = maybeCtx();
  const frame = c?.txFrames?.at(-1);
  if (frame) {
    let set = queued.get(frame);
    if (!set) queued.set(frame, (set = new Set()));
    if (set.has(tenantId)) return;
    set.add(tenantId);
  }
  const run = () => void markSiteDirty(tenantId, reason);
  if (!queueAfterCommit(run)) run();
}
