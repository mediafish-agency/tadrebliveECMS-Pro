/**
 * Retention of the billing tables (daily, billing-jobs.ts). Invoices and payments are accounting records: never purged
 * here. What goes:
 *  - billing_calls (the call log) after 90 days;
 *  - finished ops (done / failed / dead) after 400 days, and their `params` after 30 days for the ops that carry
 *    personal data (upsert_customer: the center's contact; send_notification: the owner's phone) — every finished one
 *    (R1-F8: a failed / dead one too): a re-queued upsert_customer is rebuilt from the CURRENT billing_customers row
 *    (customers.ts queueCustomerSync, the worker's requeueLatest), a scrubbed op is never sent (the worker fails it);
 *  - billing_events after 400 days (the event-id dedupe only needs Odoo's 30-day retention).
 */
import { sql } from 'drizzle-orm';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn } from '../../db/types.js';

export async function purgeBillingTables(conn: PlatformConn = platformDb()): Promise<{ calls: number; ops: number; scrubbed: number; events: number }> {
  const calls = await conn.execute(sql`delete from billing_calls where at < now() - interval '90 days'`);
  const scrubbed = await conn.execute(sql`
    update billing_ops set params = jsonb_build_object('idempotency_key', op_key, 'scrubbed', true)
     where kind in ('upsert_customer', 'send_notification') and state in ('done', 'failed', 'dead') and updated_at < now() - interval '30 days'
       and not (params ? 'scrubbed')`);
  const ops = await conn.execute(sql`delete from billing_ops where state in ('done', 'failed', 'dead') and updated_at < now() - interval '400 days'`);
  const events = await conn.execute(sql`delete from billing_events where received_at < now() - interval '400 days'`);
  return { calls: calls.rowCount ?? 0, ops: ops.rowCount ?? 0, scrubbed: scrubbed.rowCount ?? 0, events: events.rowCount ?? 0 };
}
