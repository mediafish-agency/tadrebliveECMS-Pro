/**
 * The nightly ORDER reconciliation (cart payments, docs/CART-PAYMENTS-PLAN.md §B.5), run by reconcile.ts right after the
 * invoices' (one night, one `reconcile.run` row): `get_orders` (≤ 100 refs a call) over every order of the CURRENT
 * environment that Odoo knows (not a draft, not failed) and is live or changed in the last 35 days, compared with ECMS:
 *
 *   order_paid_ecms_open    Odoo paid (its invoice paid and booked), ECMS live → FIXED: applied (order-apply.ts, source
 *                           `reconcile`; the amount and the money checks still hold)
 *   order_void_in_odoo      Odoo cancelled / expired, ECMS live → FIXED: voided
 *   ecms_paid_odoo_unpaid   ECMS paid, Odoo not                          ┐
 *   amount_mismatch         Odoo's totals ≠ expected_gross               │ a critical ops_alert `billing_reconcile`
 *   missing_in_odoo         ECMS awaiting / pending / paid, Odoo unknown │ (subject `<finding>:<order number>`)
 *   paid_after_void         Odoo paid, ECMS voided it                    │ each — nothing else changes (paid after
 *   unbooked                Odoo paid, its invoice missing / unpaid      ┘ void: mirrored, never applied)
 *
 * Each order gets `reconcile_status` (ok / fixed / mismatch); each finding a billing_events row (source `reconcile`).
 */
import { Injectable, Logger } from '@nestjs/common';
import { ODOO_PAID_PAYMENT_STATES, SAAS_ORDER_LIMITS, round2, type OdooOrder } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { loggableError } from '../../../core/http/all-exceptions.filter.js';
import { runInPlatformTx } from '../../../core/tenancy/tenant-context.js';
import { platformDb } from '../../../db/platform-db.js';
import { raiseOpsAlert } from '../../../platform/ops-alerts.js';
import { OdooTransportError, type OdooClient } from '../../odoo/odoo-client.js';
import { OdooService } from '../../odoo/odoo.service.js';
import { recordEvent } from '../apply.js';
import { currentBillingEnv } from '../deployment.js';
import { SinkResolver } from '../sink.js';
import { applyOrderPulled } from './order-apply.js';
import { lockOrder, ordersWhere, type OrderRow } from './order-rows.js';

export type OrderFinding = 'order_paid_ecms_open' | 'order_void_in_odoo' | 'ecms_paid_odoo_unpaid' | 'amount_mismatch' | 'missing_in_odoo' | 'paid_after_void' | 'unbooked';

export interface OrderReconcileResult {
  compared: number;
  fixed: number;
  findings: { kind: OrderFinding; number: string }[];
  failed: number;
  /** a transport / envelope error that ended the order part of the night */
  error?: string;
}

/** What one order's comparison finds (pure; `odoo` null = unknown to Odoo). Exported for the unit specs. */
export function compareOrder(o: Pick<OrderRow, 'state' | 'expectedGross'>, odoo: OdooOrder | null): { fix: boolean; findings: OrderFinding[] } {
  const live = o.state === 'awaiting_payment' || o.state === 'pending' || o.state === 'draft';
  const voided = o.state === 'cancelled' || o.state === 'expired';
  if (!odoo) return { fix: false, findings: live || o.state === 'paid' ? ['missing_in_odoo'] : [] };
  const findings: OrderFinding[] = [];
  const inv = odoo.invoice;
  const booked = !!inv && (ODOO_PAID_PAYMENT_STATES as readonly string[]).includes(inv.payment_state) && odoo.attempt?.booked !== false;
  const amountOk = round2(odoo.price_gross) === round2(o.expectedGross) && odoo.booking_error !== 'amount_mismatch' && (!inv || round2(inv.amount_total) === round2(o.expectedGross));
  if (!amountOk) findings.push('amount_mismatch');
  let fix = false;
  if (odoo.state === 'paid') {
    if (!booked) {
      if (o.state !== 'paid') findings.push('unbooked');
    } else if (live) {
      if (amountOk) fix = true;
    } else if (voided) findings.push('paid_after_void');
  } else if (o.state === 'paid') findings.push('ecms_paid_odoo_unpaid');
  else if ((odoo.state === 'cancelled' || odoo.state === 'expired') && live) fix = true;
  return { fix, findings };
}

@Injectable()
export class OrderReconciler {
  private readonly log = new Logger('BillingReconcile');

  constructor(
    private readonly odoo: OdooService,
    private readonly sinks: SinkResolver,
  ) {}

  async run(client: OdooClient, now: Date = new Date()): Promise<OrderReconcileResult> {
    const env = currentBillingEnv();
    const out: OrderReconcileResult = { compared: 0, fixed: 0, findings: [], failed: 0 };
    const since = new Date(now.getTime() - SAAS_ORDER_LIMITS.reconcileLookbackDays * 86_400_000);
    const list = await ordersWhere(platformDb(), sql`environment = ${env} and state not in ('draft', 'failed')
      and (state in ('awaiting_payment', 'pending') or updated_at > ${since})`, 10_000);
    for (let i = 0; i < list.length; i += SAAS_ORDER_LIMITS.getOrdersMax) {
      const batch = list.slice(i, i + SAAS_ORDER_LIMITS.getOrdersMax);
      let res;
      try {
        res = await this.odoo.billingSlot(() => client.cart('get_orders', { refs: batch.map((b) => b.ref) }));
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        out.error = `transport:${e.kind}`;
        return out;
      }
      if (res.outcome.kind === 'error') {
        // an Odoo without the cart addon has no orders to compare (cart mode never ran there)
        if (res.outcome.error === 'unknown_call_name') return out;
        out.error = res.outcome.error;
        return out;
      }
      if (res.dryRun) return out;
      const byRef = new Map(res.data!.orders.map((x) => [x.ecms_order_ref, x]));
      for (const o of batch) {
        out.compared++;
        try {
          await this.one(o, byRef.get(o.ref) ?? null, out);
        } catch (e) {
          out.failed++;
          this.log.warn({ msg: 'billing reconciliation: order not compared', orderId: o.id, err: e instanceof Error ? loggableError(e).msg : String(e) });
        }
      }
    }
    return out;
  }

  private async one(listed: OrderRow, odoo: OdooOrder | null, out: OrderReconcileResult): Promise<void> {
    await runInPlatformTx(async (tx) => {
      const o = await lockOrder(tx, listed.id);
      if (!o) return;
      // ECMS moved since the listing: Odoo's answer may predate it — compared again next night
      if (o.state !== listed.state) return;
      const c = compareOrder(o, odoo);
      let fixed = false;
      if (c.fix && odoo) {
        const r = await applyOrderPulled(tx, o, odoo, { sink: this.sinks }, { source: 'reconcile', eventType: 'reconcile' });
        fixed = r.outcome === 'applied' || r.outcome === 'voided';
        if ((r.outcome === 'amount_mismatch' || r.outcome === 'credit_settled') && !c.findings.includes('amount_mismatch')) c.findings.push('amount_mismatch');
      } else if (odoo && (c.findings.includes('paid_after_void') || c.findings.includes('unbooked'))) {
        // apply records it (paid after void: the mirror and its alert; unbooked: a pull in 60 s)
        await applyOrderPulled(tx, o, odoo, { sink: this.sinks }, { source: 'reconcile', eventType: 'reconcile' });
      }
      for (const kind of c.findings) {
        out.findings.push({ kind, number: o.number });
        await recordEvent(tx, { source: 'reconcile', type: 'reconcile', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: kind });
        await raiseOpsAlert({
          kind: 'billing_reconcile', severity: 'critical', subject: `${kind}:${o.number}`,
          details: { ecmsState: o.state, odooState: odoo?.state ?? null, expectedGross: o.expectedGross, priceGross: odoo?.price_gross ?? null, order: true },
        }, tx);
      }
      if (fixed) {
        out.fixed++;
        const kind: OrderFinding = odoo!.state === 'paid' ? 'order_paid_ecms_open' : 'order_void_in_odoo';
        await recordEvent(tx, { source: 'reconcile', type: 'reconcile', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: `${kind}:fixed` });
      }
      const status = c.findings.length ? 'mismatch' : fixed ? 'fixed' : 'ok';
      await tx.execute(sql`update billing_orders set reconcile_status = ${status} where id = ${o.id}`);
    }, platformDb());
  }
}
