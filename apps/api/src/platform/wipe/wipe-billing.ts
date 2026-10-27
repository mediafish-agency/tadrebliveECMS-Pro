/**
 * The billing side of «حذف المركز» (center-wipe.ts; WipeService's `billing` seam — a reset touches no billing at all).
 * The tax-law records stay: billing_* (invoices, payments, orders, lines, customers, ops, events), the subscription and
 * its events. A paid but unused period is not refunded automatically (refunds are manual, docs/OPS.md §18).
 *  preflight  (the request's transaction, the subscription row FOR UPDATE, nothing written) the live invoice / order the
 *             delete would void: a payment that may still come in — a live Pay-at-Fawry reference, an order attempt
 *             starting or booked-but-unapplied (the issuers' own rules: invoicePaymentPending / orderPaymentPending) —
 *             refuses the delete with 409 center_payment_pending. The console cancels the reference first, or waits for
 *             it to expire.
 *  run        (the `billing` step: one transaction, the subscription locked — every billing path's lock order)
 *             SubscriptionBilling.voidLive of every live kind (reason `admin`, the deleting admin as the actor; the
 *             voidOrRefuse rule: a payment that started meanwhile fails the step, before anything is destroyed), then
 *             SubscriptionsService.endForDeletion. The issuers only store ops: the worker sends the cancellations to
 *             mediafish after the commit and retries them — the delete never waits for mediafish.
 *  watch      (hourly, WipeJobs; and at the end of a delete) the deleted centers' unfinished cancellations: the ops alert
 *             `center_delete_billing_pending` (subject `t:<id>`) is raised while any is left and closed once none is.
 */
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { opsAlerts, saasSubscriptions } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { invoicePaymentPending } from '../../commerce/billing/issuer.js';
import { orderPaymentPending } from '../../commerce/billing/orders/order-issuer.js';
import { SubscriptionBilling } from '../../commerce/lifecycle/subscription-billing.js';
import { SubscriptionsService } from '../../commerce/subscriptions/subscriptions.service.js';
import { raiseOpsAlert } from '../ops-alerts.js';
import { WipeJobs } from './wipe.jobs.js';
import { WipeService, WipeStepError, wipeError, type WipeActor, type WipeBillingSide } from './wipe.service.js';

/** Every kind of invoice / order a subscription can have open. */
const ALL_KINDS = ['initial', 'renewal', 'reactivation', 'manual', 'change'];
/** The ops that carry a delete's calls to mediafish. */
const CANCEL_OPS = ['cancel_invoice', 'cancel_order'];
const UNFINISHED = ['pending', 'in_flight', 'in_doubt', 'failed'];

@Injectable()
export class WipeBilling implements WipeBillingSide, OnModuleInit {
  private readonly log = new Logger('WipeBilling');

  constructor(
    private readonly billing: SubscriptionBilling,
    private readonly subs: SubscriptionsService,
    private readonly wipes: WipeService,
    private readonly jobs: WipeJobs,
  ) {}

  onModuleInit(): void {
    this.wipes.billing = this;
    this.jobs.billingWatch = () => this.watch();
  }

  async preflight(tx: PlatformConn, tenantId: number): Promise<void> {
    const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).for('update');
    if (!s) return;
    const [inv, order] = await Promise.all([this.billing.liveInvoice(tx, s.id), this.billing.liveOrder(tx, s.id)]);
    if ((inv && invoicePaymentPending(inv)) || (order && orderPaymentPending(order))) throw wipeError('center_payment_pending');
  }

  async run(tenantId: number, actor: WipeActor): Promise<Record<string, unknown>> {
    return runInPlatformTx(async (tx) => {
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).for('update');
      if (!s) return { subscription: null };
      const voids = await this.billing.voidLive(tx, s, 'admin', actor, ALL_KINDS);
      if (voids.some((v) => v.result === 'payment_pending')) throw new WipeStepError('center_payment_pending');
      const ended = await this.subs.endForDeletion(tx, tenantId, actor);
      return { subscription: s.id, from: ended?.from ?? null, voids: voids.map((v) => `${v.number}:${v.result}`) };
    });
  }

  /** The unfinished cancellations of a center. */
  async unfinished(tenantId: number, conn: PlatformConn = platformDb()): Promise<number> {
    const r = await conn.execute(sql`select count(*)::int as n from billing_ops where tenant_id = ${tenantId}
      and kind = any(${sql.param(CANCEL_OPS)}::text[]) and state = any(${sql.param(UNFINISHED)}::text[])`);
    return Number((r.rows[0] as { n: number }).n);
  }

  /** Raise (or close) `center_delete_billing_pending` for a deleted center. */
  async check(tenantId: number, slug: string): Promise<number> {
    const n = await this.unfinished(tenantId);
    if (n > 0) await raiseOpsAlert({ kind: 'center_delete_billing_pending', severity: 'warning', subject: `t:${tenantId}`, details: { slug, total: n } });
    else {
      await platformDb().update(opsAlerts).set({ ackedAt: new Date() })
        .where(and(eq(opsAlerts.kind, 'center_delete_billing_pending'), eq(opsAlerts.subject, `t:${tenantId}`), isNull(opsAlerts.ackedAt)));
    }
    return n;
  }

  /** Every archived center with an open alert, or deleted in the last 30 days: its alert raised or closed. */
  async watch(): Promise<void> {
    const r = await platformDb().execute(sql`
      select t.id, t.slug from tenants t where t.status = 'archived' and (
        exists (select 1 from ops_alerts a where a.kind = 'center_delete_billing_pending' and a.subject = 't:' || t.id and a.acked_at is null)
        or exists (select 1 from tenant_wipes w where w.tenant_id = t.id and w.kind = 'delete' and w.state = 'done' and w.finished_at > now() - interval '30 days'))`);
    for (const t of r.rows as { id: number; slug: string }[]) {
      try {
        await this.check(Number(t.id), t.slug);
      } catch (e) {
        this.log.warn({ msg: 'deleted center billing check failed', tenantId: t.id, err: e instanceof Error ? e.message : String(e) });
      }
    }
  }
}
