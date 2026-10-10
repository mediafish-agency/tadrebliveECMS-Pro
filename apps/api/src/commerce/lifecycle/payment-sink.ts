/**
 * B3's SubscriptionPaymentSink (commerce/billing/contracts.ts), provided under SUBSCRIPTION_PAYMENT_SINK by
 * CommerceModule; B1 resolves it lazily and calls it INSIDE its apply transaction, right after its exactly-once
 * `UPDATE billing_invoices … WHERE state = 'open'` (and the subscription row is already locked by B1's lockInvoice):
 *  - onInvoicePaid   → SubscriptionsService.applyPaid() (state, monotonic period, events, tenants.access + the
 *                      resolver after the commit). Idempotent per invoice; a throw rolls the payment back (B1 retries
 *                      the pull and alerts). A paid invoice of a founding center, or one that adds no day, is recorded
 *                      and raised as `billing_refund_manual` (money to give back by hand) instead of being applied.
 *                      After the commit the `subscription.paid` / `subscription.reactivated` reminders go out at once
 *                      (the tick catches them up after a crash: they are derived from the `paid` event).
 *  - onInvoiceVoided → SubscriptionsService.invoiceVoided() (the trial's pay offer forgotten; never a state move); a
 *                      renewal voided for a plan change (the next price) or by the owner's cancellation (withdrawn
 *                      meanwhile) is re-issued right after the commit when renew() finds it due.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { PlatformConn } from '../../db/types.js';
import { afterCommit } from '../../modules/notifications/bus.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { invoiceById } from '../billing/apply.js';
import type { PaidInvoiceFacts, SubscriptionPaymentSink, VoidedInvoiceFacts } from '../billing/contracts.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { LifecycleKicks } from './kicks.js';

@Injectable()
export class LifecyclePaymentSink implements SubscriptionPaymentSink {
  private readonly log = new Logger('Lifecycle');

  constructor(private readonly subscriptions: SubscriptionsService, private readonly kicks: LifecycleKicks) {}

  async onInvoicePaid(f: PaidInvoiceFacts, tx: PlatformConn): Promise<void> {
    const inv = await invoiceById(tx, f.invoiceId);
    const r = await this.subscriptions.applyPaid(tx, f, inv?.number ?? null);
    if (r.kind === 'duplicate') return;
    if (r.kind === 'free_plan' || r.kind === 'no_extension') {
      this.log.warn({ msg: 'paid invoice not applied to the subscription', invoiceId: f.invoiceId, why: r.kind });
      await raiseOpsAlert({
        kind: 'billing_refund_manual', severity: 'critical', subject: inv?.number ?? `invoice:${f.invoiceId}`,
        details: { why: r.kind, kind: f.kind, periodStart: f.periodStart, periodEnd: f.periodEnd, amount: f.amountTotal },
      }, tx);
      return;
    }
    afterCommit(() => this.kicks.remind(f.subscriptionId));
  }

  async onInvoiceVoided(f: VoidedInvoiceFacts, tx: PlatformConn): Promise<void> {
    const s = await this.subscriptions.invoiceVoided(tx, f);
    // a renewal voided for a plan change (the next price), or by a cancellation the owner may already have withdrawn
    // («الإبقاء على الاشتراك» while the cancel was in flight): issue it again now (renew() decides; the tick would too)
    if (s && f.kind === 'renewal' && (f.reason === 'plan_change' || f.reason === 'owner')) afterCommit(() => this.kicks.renew(f.subscriptionId));
  }
}
