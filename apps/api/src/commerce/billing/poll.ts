/**
 * The fallbacks of the doorbell (docs/SAAS-DESIGN.md §3.5; docs/ODOO-ECMS-API.md v1.1 §10.6):
 *  - pollEvents()   every 5 minutes: `list_events` from the stored cursor (current environment), page after page while
 *                   `has_more` (≤ 20 pages a run); each event is a doorbell exactly like a callback (ringDoorbell:
 *                   deduped on event_id, one coalesced pull), and the cursor moves only in the transaction that
 *                   recorded the page's events — a crash re-reads the page, the dedupe drops the repeats;
 *  - pullWatched()  every 60 s: a pull of each open invoice whose «الدفع الآن» was pressed in the last 2 hours, and
 *                   (every 5 minutes) of each open invoice with a pending reference (it may be paid at a Fawry outlet
 *                   or expire); cart payments: the same for orders — every 60 s the live orders whose payment started
 *                   in the last 2 hours, every 5 minutes the pending ones with a reference (pull_order).
 * Neither applies anything: the worker pulls and apply.ts decides.
 */
import { Injectable, Logger } from '@nestjs/common';
import { SAAS_BILLING_LIMITS, odooErrorAction } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { OdooTransportError } from '../odoo/odoo-client.js';
import { OdooService } from '../odoo/odoo.service.js';
import { BillingWorker } from './billing-worker.js';
import { currentBillingEnv } from './deployment.js';
import { ringDoorbell } from './doorbell.js';
import { enqueueOrderPull, enqueuePull } from './ops.js';

const MAX_PAGES = 20;

export interface PollResult {
  pages: number;
  events: number;
  queued: number;
  skipped: null | 'not_configured' | 'paused' | 'env_pending' | 'error';
  error?: string;
}

@Injectable()
export class BillingPoller {
  private readonly log = new Logger('BillingPoll');
  private lastPendingSweep = 0;

  constructor(
    private readonly odoo: OdooService,
    private readonly worker: BillingWorker,
  ) {}

  async pollEvents(): Promise<PollResult> {
    const out: PollResult = { pages: 0, events: 0, queued: 0, skipped: null };
    if (this.worker.readsPaused) return { ...out, skipped: 'paused' }; // a write pause lets the reads go on (R1-F4)
    const client = await this.odoo.client(platformDb());
    if (!client) return { ...out, skipped: 'not_configured' };
    const env = currentBillingEnv();
    for (let page = 0; page < MAX_PAGES; page++) {
      const c = await platformDb().execute(sql`select environment, list_events_cursor as cursor from billing_cursor where id = 1`);
      const cur = c.rows[0] as { environment: string | null; cursor: string | null } | undefined;
      // the environment switch has not run yet (boot): the stored cursor belongs to the other environment
      if (cur && cur.environment !== null && cur.environment !== env) return { ...out, skipped: 'env_pending' };
      let res;
      try {
        res = await this.odoo.billingSlot(() => client.listEvents(cur?.cursor ?? null, SAAS_BILLING_LIMITS.listEventsLimit));
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        return { ...out, skipped: 'error', error: `transport:${e.kind}` };
      }
      if (res.outcome.kind === 'error') {
        const error = res.outcome.error;
        const action = odooErrorAction(error);
        if (action === 'pause' || error === 'unknown_call_name' || error === 'not_implemented') {
          await this.worker.pause(error === 'unknown_call_name' || error === 'not_implemented' ? 'billing_addon' : error, { call: 'list_events' });
        } else if (error === 'invalid_field') {
          // a cursor Odoo no longer accepts: start again from the oldest retained event (the dedupe drops repeats)
          await platformDb().execute(sql`update billing_cursor set list_events_cursor = null, updated_at = now() where id = 1`);
        }
        return { ...out, skipped: 'error', error };
      }
      const data = res.data!;
      out.pages++;
      out.events += data.events.length;
      const queued = await runInPlatformTx(async (tx) => {
        let n = 0;
        for (const e of data.events) {
          const occurred = Date.parse(e.occurred_at);
          const o = await ringDoorbell(tx, {
            source: 'poll', eventId: e.event_id, type: e.type, environment: env, invoiceRef: e.ecms_invoice_ref, orderRef: e.ecms_order_ref ?? null,
            occurredAt: Number.isFinite(occurred) ? new Date(occurred) : null,
          });
          if (o === 'queued') n++;
        }
        await tx.execute(sql`update billing_cursor set list_events_cursor = ${data.next_cursor}, last_polled_at = now(), updated_at = now()
          where id = 1 and (environment is null or environment = ${env})`);
        return n;
      }, platformDb());
      out.queued += queued;
      if (!data.has_more) break;
    }
    if (out.queued) this.worker.wake();
    if (out.events) this.log.log({ msg: 'list_events', ...out });
    return out;
  }

  /** Pull the invoices someone is paying right now (see the file comment). Returns how many pulls were queued. */
  async pullWatched(now: Date = new Date()): Promise<number> {
    const env = currentBillingEnv();
    const sweepPending = now.getTime() - this.lastPendingSweep >= SAAS_BILLING_LIMITS.pollEventsSec * 1000;
    if (sweepPending) this.lastPendingSweep = now.getTime();
    const since = new Date(now.getTime() - SAAS_BILLING_LIMITS.payClickWindowHours * 3600_000);
    const n = await runInPlatformTx(async (tx) => {
      const r = await tx.execute(sql`
        select id, ref::text as ref, tenant_id from billing_invoices
         where environment = ${env} and state = 'open'
           and (pay_clicked_at > ${since} ${sweepPending ? sql`or pending_reference is not null` : sql``})
         order by id limit 500`);
      for (const row of r.rows as { id: number; ref: string; tenant_id: number }[]) {
        await enqueuePull(tx, { environment: env, ref: row.ref, invoiceId: Number(row.id), tenantId: Number(row.tenant_id), source: 'poll' });
      }
      // cart payments: the orders being paid (a payment started in the last 2 h; a live reference every 5 minutes)
      const o = await tx.execute(sql`
        select id, ref::text as ref, tenant_id from billing_orders
         where environment = ${env} and state in ('awaiting_payment', 'pending')
           and (pay_started_at > ${since} ${sweepPending ? sql`or (state = 'pending' and attempt->>'reference' is not null)` : sql``})
         order by id limit 500`);
      for (const row of o.rows as { id: number; ref: string; tenant_id: number }[]) {
        await enqueueOrderPull(tx, { environment: env, ref: row.ref, orderId: Number(row.id), tenantId: Number(row.tenant_id), source: 'poll' });
      }
      return r.rows.length + o.rows.length;
    }, platformDb());
    if (n) this.worker.wake();
    return n;
  }
}
