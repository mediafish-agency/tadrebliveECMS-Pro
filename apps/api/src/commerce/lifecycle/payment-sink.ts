/**
 * B3's SubscriptionPaymentSink (commerce/billing/contracts.ts), provided under SUBSCRIPTION_PAYMENT_SINK by
 * CommerceModule; B1 resolves it lazily and calls it INSIDE its apply transaction, right after its exactly-once
 * `UPDATE billing_invoices … WHERE state = 'open'` (and the subscription row is already locked by B1's lockInvoice):
 *  - onInvoicePaid   → SubscriptionsService.applyPaid() (state, monotonic period, events, tenants.access + the
 *                      resolver after the commit). Idempotent per invoice; a throw rolls the payment back (B1 retries
 *                      the pull and alerts). A paid invoice of a founding center, or one that adds no day, is recorded
 *                      and raised as `billing_refund_manual` (money to give back by hand) instead of being applied —
 *                      Phase 10: so is one applyPaid answers `not_applied` (its `why`: a period after the one already
 *                      paid and pending, review #1).
 *                      After the commit the `subscription.paid` / `subscription.reactivated` reminders go out at once
 *                      (the tick catches them up after a crash: they are derived from the `paid` event).
 *                      Phase 7 (P7-B): an applied payment of the PRODUCTION Odoo environment, for a center that came
 *                      from a signup, queues the server's `purchase` after the commit (analytics/server-events.ts; the
 *                      value net of VAT — Odoo's untaxed amount — and, on the subscription's first paid invoice, Meta's
 *                      Subscribe); exactly once, since B1 moves an invoice open → paid once. A test invoice never does.
 *  - onInvoiceVoided → SubscriptionsService.invoiceVoided() (the trial's pay offer forgotten; never a state move); a
 *                      renewal voided for a plan change (the next price), by the owner's cancellation (withdrawn
 *                      meanwhile) or by the billing.mode switch is re-issued / re-offered right after the commit when
 *                      renew() finds it due (kicks.renew).
 * Cart payments (docs/CART-PAYMENTS-PLAN.md §B.6): a paid ORDER reaches onInvoicePaid as its mirror invoice — the
 * dedupe stays on `invoiceId` (unique per order), `orderId` / `orderRef` in the facts and the `paid` event; a voided
 * order reaches onInvoiceVoided with `invoiceId: null` and its `orderId`.
 */
import { Injectable, Logger } from '@nestjs/common';
import { saasNetOf } from '@ecms/shared';
import { and, count, eq } from 'drizzle-orm';
import { saasInvoices, signups, tenants } from '../../db/platform.schema.js';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn } from '../../db/types.js';
import { ServerEvents } from '../analytics/server-events.js';
import { afterCommit } from '../../modules/notifications/bus.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { invoiceById } from '../billing/apply.js';
import type { PaidInvoiceFacts, SubscriptionPaymentSink, VoidedInvoiceFacts } from '../billing/contracts.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { LifecycleKicks } from './kicks.js';

@Injectable()
export class LifecyclePaymentSink implements SubscriptionPaymentSink {
  private readonly log = new Logger('Lifecycle');

  constructor(private readonly subscriptions: SubscriptionsService, private readonly kicks: LifecycleKicks, private readonly events: ServerEvents) {}

  async onInvoicePaid(f: PaidInvoiceFacts, tx: PlatformConn): Promise<void> {
    const inv = await invoiceById(tx, f.invoiceId);
    const r = await this.subscriptions.applyPaid(tx, f, inv?.number ?? null);
    if (r.kind === 'duplicate') return;
    if (r.kind === 'free_plan' || r.kind === 'no_extension' || r.kind === 'not_applied') {
      const why = r.kind === 'not_applied' ? r.why : r.kind;
      this.log.warn({ msg: 'paid invoice not applied to the subscription', invoiceId: f.invoiceId, why });
      await raiseOpsAlert({
        kind: 'billing_refund_manual', severity: 'critical', subject: inv?.number ?? `invoice:${f.invoiceId}`,
        details: { why, kind: f.kind, periodStart: f.periodStart, periodEnd: f.periodEnd, amount: f.amountTotal },
      }, tx);
      // a change not applied: the renewal it voided (plan_change) is offered again
      if (f.kind === 'change') afterCommit(() => this.kicks.renew(f.subscriptionId));
      return;
    }
    afterCommit(() => this.kicks.remind(f.subscriptionId));
    // Phase 10: the renewal a paid change voided (plan_change) is offered again with the new plan / packs
    if (f.kind === 'change') afterCommit(() => this.kicks.renew(f.subscriptionId));
    this.purchaseEvent(f, inv?.amountUntaxed ?? null);
  }

  /**
   * The server's `purchase` of an applied payment (Phase 7): production environment only, a center that came from a
   * signup only (its consent is the signup's). Read and queued AFTER the commit, on the pool: nothing here can touch the
   * payment's transaction, and a failure only costs the event.
   */
  private purchaseEvent(f: PaidInvoiceFacts, untaxed: number | null): void {
    if (f.environment !== 'production') return;
    afterCommit(() => {
      void (async () => {
        const conn = platformDb();
        const [t] = await conn.select({ source: tenants.source, signupId: tenants.signupId }).from(tenants).where(eq(tenants.id, f.tenantId)).limit(1);
        if (!t || t.source !== 'signup' || !t.signupId) return;
        const [s] = await conn.select().from(signups).where(eq(signups.id, t.signupId)).limit(1);
        if (!s) return;
        const [paid] = await conn.select({ n: count() }).from(saasInvoices)
          .where(and(eq(saasInvoices.subscriptionId, f.subscriptionId), eq(saasInvoices.environment, 'production'), eq(saasInvoices.state, 'paid')));
        const net = untaxed !== null && Number.isFinite(Number(untaxed)) ? Number(untaxed) : saasNetOf(f.amountTotal);
        this.events.purchase(s, { invoiceRef: f.ref, subscriptionId: f.subscriptionId, net, period: f.period, first: Number(paid?.n ?? 0) <= 1, at: f.paidAt });
      })().catch((e: unknown) => this.log.warn({ msg: 'purchase event not queued', invoiceId: f.invoiceId, err: e instanceof Error ? e.message : String(e) }));
    });
  }

  async onInvoiceVoided(f: VoidedInvoiceFacts, tx: PlatformConn): Promise<void> {
    const s = await this.subscriptions.invoiceVoided(tx, f);
    // a renewal voided for a plan change (the next price), or by a cancellation the owner may already have withdrawn
    // («الإبقاء على الاشتراك» while the cancel was in flight): issue it again now (renew() decides; the tick would too)
    // cart payments: a renewal of the other kind voided by the mode switch is re-offered in the new mode the same way
    if (s && f.kind === 'renewal' && (f.reason === 'plan_change' || f.reason === 'owner' || f.reason === 'mode_switch')) afterCommit(() => this.kicks.renew(f.subscriptionId));
    // Phase 10: a change that ended unpaid (repriced, expired, voided) — the renewal it voided is offered again
    if (s && f.kind === 'change') afterCommit(() => this.kicks.renew(f.subscriptionId));
  }
}
