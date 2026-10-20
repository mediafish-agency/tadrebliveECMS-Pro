/**
 * The ODOO_ENV switch (docs/ODOO-ECMS-API.md v1.1 §6; docs/SAAS-DESIGN.md §3.6, §9 rollout 2c), run once at boot:
 *  - `billing_cursor.environment` NULL (billing never ran) → it becomes ODOO_ENV, nothing else;
 *  - equal to ODOO_ENV → nothing;
 *  - different → in ONE transaction: every `pending` / `open` invoice of the old environment is cancelled LOCALLY
 *    (`cancel_reason = 'env_switch'`, an event each, onInvoiceVoided so B3 forgets the offer — never an Odoo call: the
 *    old environment is not talked to any more), every unfinished op of the old environment is `failed`
 *    (`env_switch`), the list_events cursor and the last ping are reset, the cursor takes the new environment, and a
 *    `billing_env_switch` alert says how many invoices were voided; cart payments: every live order (draft / awaiting
 *    payment / pending) of the old environment is cancelled locally the same way (`env_switch`, onInvoiceVoided).
 * Issuing is never blocked: the one-open-invoice index is per environment and every new invoice is of ODOO_ENV.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OdooEnvironment } from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { saasSubscriptions } from '../../db/platform.schema.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { writeEvent } from '../subscriptions/subscriptions.service.js';
import { applyVoided, lockInvoice, recordEvent } from './apply.js';
import { applyOrderVoided } from './orders/order-apply.js';
import { lockOrder } from './orders/order-rows.js';
import { currentBillingEnv } from './deployment.js';
import { SinkResolver } from './sink.js';

export interface EnvSwitchResult {
  from: OdooEnvironment | null;
  to: OdooEnvironment;
  switched: boolean;
  cancelledInvoices: number;
  cancelledOrders: number;
  failedOps: number;
}

@Injectable()
export class EnvSwitch {
  private readonly log = new Logger('BillingEnvSwitch');

  constructor(private readonly sinks: SinkResolver) {}

  async run(): Promise<EnvSwitchResult> {
    const to = currentBillingEnv();
    const r = await runInPlatformTx(async (tx) => {
      await tx.execute(sql`insert into billing_cursor (id) values (1) on conflict (id) do nothing`);
      const c = await tx.execute(sql`select environment from billing_cursor where id = 1 for update`);
      const from = ((c.rows[0] as { environment: OdooEnvironment | null } | undefined)?.environment) ?? null;
      if (from === to) return { from, to, switched: false, cancelledInvoices: 0, cancelledOrders: 0, failedOps: 0 };
      if (from === null) {
        await tx.execute(sql`update billing_cursor set environment = ${to}, updated_at = now() where id = 1`);
        return { from, to, switched: false, cancelledInvoices: 0, cancelledOrders: 0, failedOps: 0 };
      }
      const open = await tx.execute(sql`select id from billing_invoices where environment = ${from} and state in ('pending', 'open') order by subscription_id, id`);
      let cancelled = 0;
      for (const row of open.rows as { id: number }[]) {
        const inv = await lockInvoice(tx, Number(row.id));
        if (!inv) continue;
        const v = await applyVoided(tx, inv, 'cancelled', 'env_switch', { sink: this.sinks }, { source: 'admin', eventType: 'env_switch', local: true });
        if (v.outcome !== 'voided') continue;
        cancelled++;
        const [sub] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, inv.subscriptionId)).limit(1);
        if (sub) {
          await writeEvent(tx, sub, {
            kind: 'env_switch_cancel', from: sub.state, to: sub.state, actor: 'system', reason: 'env_switch',
            details: { invoiceId: inv.id, number: inv.number, from, to },
          });
        }
      }
      // cart payments: the old environment's live orders, locally (Odoo is not called)
      const liveOrders = await tx.execute(sql`select id from billing_orders where environment = ${from} and state in ('draft', 'awaiting_payment', 'pending') order by subscription_id, id`);
      let cancelledOrders = 0;
      for (const row of liveOrders.rows as { id: number }[]) {
        const o = await lockOrder(tx, Number(row.id));
        if (!o) continue;
        const v = await applyOrderVoided(tx, o, 'cancelled', 'env_switch', { sink: this.sinks }, { source: 'admin', eventType: 'env_switch', local: true });
        if (v.outcome !== 'voided') continue;
        cancelledOrders++;
        const [sub] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, o.subscriptionId)).limit(1);
        if (sub) {
          await writeEvent(tx, sub, {
            kind: 'env_switch_cancel', from: sub.state, to: sub.state, actor: 'system', reason: 'env_switch', details: { orderId: o.id, number: o.number, from, to },
          });
        }
      }
      const ops = await tx.execute(sql`
        update billing_ops set state = 'failed', last_error = 'env_switch', lease_until = null, lock_token = null, updated_at = now()
         where environment = ${from} and state in ('pending', 'in_flight', 'in_doubt')`);
      await tx.execute(sql`
        update billing_cursor set environment = ${to}, list_events_cursor = null, last_polled_at = null, last_ping_at = null, last_ping_ok = null,
          last_ping_cart_ok = null, updated_at = now() where id = 1`);
      await recordEvent(tx, { source: 'admin', type: 'env_switch', environment: to, invoiceRef: null, outcome: `${from}->${to}:${cancelled}${cancelledOrders ? `:o${cancelledOrders}` : ''}` });
      await raiseOpsAlert({
        kind: 'billing_env_switch', severity: 'warning', subject: `${from}->${to}`,
        details: { cancelledInvoices: cancelled, ...(cancelledOrders ? { cancelledOrders } : {}), failedOps: ops.rowCount ?? 0 },
      }, tx);
      return { from, to, switched: true, cancelledInvoices: cancelled, cancelledOrders, failedOps: ops.rowCount ?? 0 };
    }, platformDb());
    if (r.switched) this.log.warn({ msg: 'ODOO_ENV switched', ...r });
    return r;
  }
}
