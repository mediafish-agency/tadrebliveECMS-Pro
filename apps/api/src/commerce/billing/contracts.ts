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
 *
 * Cart payments (docs/CART-PAYMENTS-PLAN.md §B.2, step 0 «C0»): in cart mode the lifecycle offers ORDERS through
 * SaasOrderIssuer (`offer()` stores a local draft — a renewal makes no Odoo call —, `void()` cancels one). A paid
 * order still reaches the sink as a paid INVOICE: B1 writes the mirror `billing_invoices` row first (unique per order),
 * so `onInvoicePaid` keeps deduping on `invoiceId`, with `orderId` / `orderRef` added; a voided order reaches
 * `onInvoiceVoided` with `invoiceId: null` and its `orderId`.
 */
import type { Lang, OdooEnvironment, SaasInvoiceCancelReason, SaasInvoiceKind, SaasOrderCancelReason, SaasPeriod } from '@ecms/shared';
import type { PlatformConn } from '../../db/types.js';

/** DI token of B3's SubscriptionPaymentSink (provided by B3's lifecycle, injected by B1's apply.ts). */
export const SUBSCRIPTION_PAYMENT_SINK = Symbol.for('ecms.saas.SubscriptionPaymentSink');
/** DI token of B1's SaasInvoiceIssuer (provided by B1's billing module, injected by B3 and the console actions). */
export const SAAS_INVOICE_ISSUER = Symbol.for('ecms.saas.SaasInvoiceIssuer');
/** DI token of B1's SaasOrderIssuer (cart payments; provided by B1's billing module, injected by B3, B4 and the center endpoints). */
export const SAAS_ORDER_ISSUER = Symbol.for('ecms.saas.SaasOrderIssuer');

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
  /** cart payments: the order this mirror invoice belongs to (absent / null for an invoice-mode invoice) */
  orderId?: number | null;
  /** cart payments: the order's uuid ecms_order_ref */
  orderRef?: string | null;
  /**
   * Phase 10: the document's lines as stored (billing_lines of the order, or of the invoice-mode invoice). Absent → the
   * sink reads them itself (commerce/billing/lines.ts storedLines); none stored (a document of an earlier release) →
   * one plan line of `priceId`, no add-on. `kind: 'change'` (a paid mid-period change) applies the plan / packs at
   * once and never extends the period.
   */
  lines?: readonly import('./lines.js').StoredLine[];
}

/**
 * An invoice that became cancelled / credited (pulled from Odoo, or locally by the environment switch) — or, in cart
 * mode, an ORDER that became cancelled / expired (`invoiceId` null: no invoice exists before payment; `orderId` set,
 * `ref` = the order's ecms_order_ref, `reason` a SaasOrderCancelReason).
 */
export interface VoidedInvoiceFacts {
  invoiceId: number | null;
  ref: string;
  tenantId: number;
  subscriptionId: number;
  kind: SaasInvoiceKind;
  reason: SaasInvoiceCancelReason | SaasOrderCancelReason;
  /** cart payments: the voided order (absent / null for an invoice) */
  orderId?: number | null;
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
   * billing.testTenantIds); `billing_disabled` (billing off or the kill switch); `no_price`; `renewal_paid` (Phase 10
   * review #1: the next period is already paid — pending_from set — and this one starts after it)
   */
  | { ok: false; reason: 'exists' | 'free_plan' | 'not_test_tenant' | 'billing_disabled' | 'no_price' | 'renewal_paid'; invoiceId?: number };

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

/* ------------------------------------------------------------------ cart payments (C0) */

/** What B3 (renewals, reactivations), the center checkout or a console action asks B1 to offer in cart mode. */
export interface OfferOrderRequest {
  subscriptionId: number;
  kind: SaasInvoiceKind;
  priceId: number;
  /** Cairo dates fixed at offer (the same rules as IssueInvoiceRequest) */
  periodStart: string;
  periodEnd: string;
  /** renewal: the period start; initial / reactivation / manual: the offer date. (The invoice date is the payment date.) */
  dueDate: string;
  /** `system` | `owner:<userId>` | `admin:<id>` (billing_orders.created_by) */
  actor: string;
  /**
   * Phase 10: the WHOLE add-on quantities billed for the period (code → packs; a missing code / 0 = none) — each an
   * add-on line at its active price for the price's period type. Not with `lines`.
   */
  addons?: Readonly<Record<string, number>>;
  /**
   * Phase 10, kind `change`: the prorated lines (lines.ts changeLines); `priceId` is the plan's price AFTER the change
   * (the order's plan_id / price_id), expected_gross = Σ lines.
   */
  lines?: readonly import('./lines.js').LineDraft[];
  /** Phase 10: the instant Odoo expires the order at (a change: the end of the Cairo day of its due date + 2 days) */
  expiresAt?: string;
}

export type OfferOrderResult =
  | { ok: true; orderId: number; ref: string }
  /**
   * not offered — the refusals of SaasInvoiceIssuer.issue(): `exists` (another live order of the subscription, a
   * non-void one for that period start, or an open invoice-mode invoice of the subscription: `orderId` / `invoiceId` name
   * it), `free_plan`, `not_test_tenant`, `billing_disabled` (billing off or the kill switch), `no_price`, `renewal_paid`
   */
  | { ok: false; reason: 'exists' | 'free_plan' | 'not_test_tenant' | 'billing_disabled' | 'no_price' | 'renewal_paid'; orderId?: number; invoiceId?: number }
  /** Phase 10: an add-on of `addons` cannot be billed with this plan (lines.ts LinesRefusal: unknown, needs the plan's entitlement, above its max) */
  | { ok: false; reason: 'addon_refused'; why: 'addon_not_found' | 'addon_needs_plan' | 'addon_max'; addon: string; orderId?: undefined; invoiceId?: undefined };

/** `queued`: voided locally (a draft) or a cancel_order op queued (Odoo cancels at Fawry first; the reply decides). */
export type VoidOrderResult = 'queued' | 'already_void' | 'paid' | 'payment_pending';

/** Implemented by B1 (commerce/billing/orders/order-issuer.ts). */
export interface SaasOrderIssuer {
  /**
   * Stores a DRAFT order (`ORD-<year>-<6 digits>`, its ref and the pre-chosen invoice ref) in the caller's transaction —
   * no op, no Odoo call: `create_order` is sent when the owner opens the checkout (or by the worker for a console
   * offer). Refuses what the checkout refuses (OfferOrderResult).
   */
  offer(r: OfferOrderRequest, tx: PlatformConn): Promise<OfferOrderResult>;
  /**
   * Cancels an unpaid order: a draft locally (its unsent create_order withdrawn); a live attempt with an unexpired
   * reference → `payment_pending` (the void sweep tries again); otherwise a cancel_order op (the local state follows
   * Odoo's reply). `paid` → apply it instead.
   */
  void(orderId: number, reason: SaasOrderCancelReason, actor: string, tx: PlatformConn): Promise<VoidOrderResult>;
}
