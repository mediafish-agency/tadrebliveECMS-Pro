/**
 * The seams between the Phase 2 work packages (p2-0; READ-ONLY for B1 and B3 — a change goes through the lead, like
 * @ecms/shared). Each side provides its implementation under the token in its own module and the other injects the
 * token, so B1 and B3 build in parallel against these signatures:
 *
 *  - B1 «الفوترة» (commerce/billing/**, commerce/odoo/**) owns invoices, the outbox and every Odoo call. It applies a
 *    pulled state exactly once (apply.ts) and hands a PAID invoice to the lifecycle through SubscriptionPaymentSink.
 *  - B3 «دورة حياة الاشتراك» (commerce/lifecycle/**, commerce/subscriptions/**) owns subscription states, periods,
 *    tenants.access, reminders and the restriction rules (RESTRICT_OK, shadow). It issues renewals / reactivations,
 *    cancels or credits at the lock, and sends WhatsApp / SMS reminders through SaasInvoiceIssuer.
 *
 * Both run inside the caller's `runInPlatformTx()` (`tx`): nothing here holds a transaction across an HTTP call — the
 * Odoo calls are ops in `billing_ops`, sent by B1's worker after commit (docs/SAAS-DESIGN.md §3.6, §4.2).
 */
import type { Lang, OdooEnvironment, SaasInvoiceCancelReason, SaasInvoiceKind, SaasPeriod } from '@ecms/shared';
import type { PlatformConn } from '../../db/types.js';

/** DI token of B3's SubscriptionPaymentSink (provided by B3's lifecycle, injected by B1's apply.ts). */
export const SUBSCRIPTION_PAYMENT_SINK = Symbol.for('ecms.saas.SubscriptionPaymentSink');
/** DI token of B1's SaasInvoiceIssuer (provided by B1's billing module, injected by B3 and the console actions). */
export const SAAS_INVOICE_ISSUER = Symbol.for('ecms.saas.SaasInvoiceIssuer');

/** A paid invoice, as B1's apply.ts hands it over right after its exactly-once `UPDATE … WHERE state = 'open'`. */
export interface PaidInvoiceFacts {
  invoiceId: number;
  /** the uuid ecms_invoice_ref */
  ref: string;
  tenantId: number;
  subscriptionId: number;
  kind: SaasInvoiceKind;
  environment: OdooEnvironment;
  priceId: number;
  period: SaasPeriod;
  /** the invoice's period, fixed at issue (Cairo dates, the end inclusive) */
  periodStart: string;
  periodEnd: string;
  /** Odoo's amount_total — B1 already asserted it equals expected_gross */
  amountTotal: number;
  paidAt: Date;
}

/** An invoice that became cancelled / credited (pulled from Odoo, or locally by the environment switch). */
export interface VoidedInvoiceFacts {
  invoiceId: number;
  ref: string;
  tenantId: number;
  subscriptionId: number;
  kind: SaasInvoiceKind;
  reason: SaasInvoiceCancelReason;
}

/** Implemented by B3 (commerce/lifecycle/**). */
export interface SubscriptionPaymentSink {
  /**
   * Called exactly once per paid invoice (B1 guarantees it), inside B1's platform transaction. B3 locks the
   * subscription (`SELECT … FOR UPDATE`), applies nextSubscriptionState(state, 'paid') (initial: the period starts at
   * trial_ends_at when paid during the trial — the trial covers [start, trial_ends_at); renewal: extends; reactivation: from the issue date), sets
   * `current_period_end = greatest(current_period_end, periodEnd)` — never backwards —, `price_id` / `period`, writes
   * subscription_events (`paid`, `period_extended`, `state_changed`) and queues after commit: `tenants.access`
   * (accessFor) + TenantResolver.invalidateTenant(), the purge and the `subscription.paid` / `subscription.reactivated`
   * notification. A founding (free) subscription is never invoiced, so it never arrives here (B3 asserts it).
   */
  onInvoicePaid(f: PaidInvoiceFacts, tx: PlatformConn): Promise<void>;
  /**
   * An open invoice was voided. B3 forgets the pay offer it carried (a restriction then needs a NEW offer at least
   * `offeredMinDays` old) and, for `plan_change`, lets the replacement be issued. Never moves a state by itself.
   */
  onInvoiceVoided(f: VoidedInvoiceFacts, tx: PlatformConn): Promise<void>;
}

/** What B3 (or a console action) asks B1 to issue. */
export interface IssueInvoiceRequest {
  subscriptionId: number;
  kind: SaasInvoiceKind;
  priceId: number;
  /** Cairo dates fixed at issue (renewal: [current_period_end + 1, next end]; reactivation: [issue date, …]) */
  periodStart: string;
  periodEnd: string;
  invoiceDate: string;
  /** renewal: the period start (the first unpaid day); initial / reactivation / manual: the invoice date */
  dueDate: string;
  /** `system` | `owner:<userId>` | `admin:<id>` (billing_invoices.created_by) */
  actor: string;
}

export type IssueInvoiceResult =
  | { ok: true; invoiceId: number; ref: string }
  /**
   * not issued: `exists` — an invoice for that period start, or another pending / open one, is already there (the unique
   * indexes; `invoiceId` names it); `free_plan`; `not_test_tenant` (ODOO_ENV=test in a production deployment outside
   * billing.testTenantIds); `billing_disabled` (billing off or the kill switch); `no_price`
   */
  | { ok: false; reason: 'exists' | 'free_plan' | 'not_test_tenant' | 'billing_disabled' | 'no_price'; invoiceId?: number };

export type VoidInvoiceResult = 'queued' | 'already_void' | 'paid' | 'payment_pending';

/** A WhatsApp / SMS reminder through Odoo's send_notification (Phase 2b). */
export interface QueueNotificationRequest {
  tenantId: number;
  /** E.164 (the owner's phone) */
  phone: string;
  /** an «ECMS Notification Template» code in Odoo, e.g. `invoice_due` */
  templateCode: string;
  lang: Lang;
  params: Record<string, string | number>;
  /** the op key's subject: `<tenantId>.<notification kind>.<Cairo date>` (one reminder per kind and day) */
  dedupeKey: string;
}

/** Implemented by B1 (commerce/billing/**). */
export interface SaasInvoiceIssuer {
  /**
   * Stores the invoice (`pending`, a number from billing_invoice_no_seq) and its ops — upsert_customer /
   * upsert_product when the customer or the product is not synced, then create_invoice — in the caller's transaction;
   * the worker sends them after commit. Refuses what the checkout refuses (IssueInvoiceResult).
   */
  issue(r: IssueInvoiceRequest, tx: PlatformConn): Promise<IssueInvoiceResult>;
  /**
   * Cancels (Odoo decides: cancel, or a credit note when the journal is hash-locked / sent to ETA) an unpaid invoice:
   * at the lock (`lock`), a plan change (`plan_change`), the owner's cancellation (`owner`), a console action
   * (`admin`). A pending payment refuses it (`payment_pending`: B3 tries again after the reference expires or is
   * cancelled); a paid one answers `paid` (apply it instead).
   */
  void(invoiceId: number, reason: SaasInvoiceCancelReason, actor: string, tx: PlatformConn): Promise<VoidInvoiceResult>;
  /** Queues a send_notification op; false when Phase 2b is off (no template / no OTP bridge): the reminder stays in-app. */
  queueNotification(r: QueueNotificationRequest, tx: PlatformConn): Promise<boolean>;
}
