/**
 * Cart payments in the platform console (B4 / W2; docs/CART-PAYMENTS-PLAN.md §B.5, §B.7): an order's detail and its
 * audited actions (API.platform.billing.order / orderAction), what «إصدار فاتورة» answers in cart mode, the order
 * findings of the nightly reconciliation, and the `billing.mode` switch's refusals. The lists are the read-only engine
 * model `saas-order` (registry/platform.ts). Nothing here ever carries card data, a wallet phone, a QR / deep link / 3DS
 * URL, a pay or PDF link (the console never sees a token).
 *
 * Plain TypeScript; type-only imports (no value import cycle with saas-billing.ts / saas-orders.ts).
 */
import type { OdooEnvironment, SaasPeriod } from './commerce.js';
import type { SaasLineDto } from './saas-plans.js';
import type {
  SaasAdminInvoiceActionResponse, SaasBillingEventDto, SaasBillingOpDto, SaasInvoiceAdminDto, SaasPaymentDto, SaasReconcileStatus,
} from './saas-billing.js';
import type { OdooOrderState, SaasCartMethod, SaasOrderAttemptDto, SaasOrderCancelReason, SaasOrderKind, SaasOrderState } from './saas-orders.js';

/** An order in the console (the engine model `saas-order` lists them; this is the detail). */
export interface SaasOrderAdminDto {
  /** the engine id (`billing_orders.id`): the console routes use it */
  id: number;
  /** the uuid ecms_order_ref and the pre-chosen invoice ref (identifiers in Odoo; no token) */
  ref: string;
  invoiceRef: string;
  /** ORD-2026-000012 */
  number: string;
  tenantId: number;
  tenantSlug: string;
  tenantName: string;
  subscriptionId: number;
  environment: OdooEnvironment;
  kind: SaasOrderKind;
  state: SaasOrderState;
  period: SaasPeriod;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  /** the list price VAT included (`expected_gross`) */
  amountGross: number;
  currency: 'EGP';
  cancelReason: SaasOrderCancelReason | null;
  /** the method of the current / last attempt */
  method: SaasCartMethod | null;
  attemptNo: number;
  /** the current attempt (no card data, no phone, no display) */
  attempt: SaasOrderAttemptDto | null;
  /** a payment is under way (a live reference, a recent attempt, the money in and its booking pending) */
  paymentInProgress: boolean;
  /** the Odoo mirror (null before create_order was answered) */
  odooOrderId: number | null;
  odooState: OdooOrderState | null;
  amountTotal: number | null;
  amountUntaxed: number | null;
  amountTax: number | null;
  /** the mirror invoice written at payment (paid, or paid after a void) */
  invoiceId: number | null;
  invoiceNumber: string | null;
  /** ISO timestamps */
  expiresAt: string | null;
  offeredAt: string | null;
  payStartedAt: string | null;
  paidAt: string | null;
  lastPulledAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** money arrived after ECMS voided the order (mirrored, never applied — a human decides: apply-late-payment) */
  paidAfterVoid: boolean;
  reconcileStatus: SaasReconcileStatus | null;
  /** `system` | `owner:<userId>` | `admin:<id>` */
  createdBy: string;
  /** «فتح في mediafish»: the order in Odoo's back office (an Odoo login is needed; no token), null before create_order */
  odooUrl: string | null;
  /** Phase 10 (B1): the order's lines (an order of an earlier release: its one plan line, saasLegacyPlanLine) */
  lines?: SaasLineDto[];
  /** Phase 10 (B1): the plan the order bills (its plan line's plan; a `change` order: the plan after the change) */
  planCode?: string;
}

/**
 * One step of the order's payment attempts (from its billing_events — never an input value): `start` = ECMS stored the
 * intent (attempt n, method), `result` = init_payment's answer (its status), `checking` = no answer in time (the
 * result page settles it), `reset` = «البدء من جديد» was asked.
 */
export interface SaasOrderAttemptEventDto {
  id: number;
  /** ISO timestamp */
  at: string;
  step: 'start' | 'result' | 'checking' | 'reset';
  n: number | null;
  method: SaasCartMethod | null;
  /** init_payment's status (redirect_3ds, paid, awaiting_offline_payment, …) or an error code (declined, …) */
  status: string | null;
  /** what applying it did (applied, updated, duplicate, …) */
  outcome: string | null;
}

/** Why «تطبيق دفعة متأخرة» is not offered (null = it is). */
export const SAAS_LATE_APPLY_BLOCKS = ['not_paid_after_void', 'no_mirror', 'amount_mismatch', 'sibling_paid', 'sibling_live', 'invoice_paid', 'subscription_free'] as const;
export type SaasLateApplyBlock = (typeof SAAS_LATE_APPLY_BLOCKS)[number];

/** GET API.platform.billing.order(id) (saas-order:read), and the answer of every order action. */
export interface SaasOrderAdminDetail {
  order: SaasOrderAdminDto;
  /** newest first, at most 100 */
  attempts: SaasOrderAttemptEventDto[];
  /** the mirror invoice once paid (its admin DTO: no pay or PDF link) */
  invoice: SaasInvoiceAdminDto | null;
  /** the payments Odoo reported for the order (mirrored with `order_id`) */
  payments: SaasPaymentDto[];
  /** newest first, at most 100 (doorbells, pulls, the attempt steps, admin actions, the reconciliation) */
  events: SaasBillingEventDto[];
  ops: SaasBillingOpDto[];
  /** «تطبيق دفعة متأخرة»: null = it may be applied now; else why not (a sibling order of the period paid or live, …) */
  lateApplyBlockedBy: SaasLateApplyBlock | null;
}

/**
 * Console order actions (`saas-invoice:manage`; every one needs a reason, audited in platform_audit `billing.order.<action>`
 * and the subscription's timeline):
 *  - resync               ops that gave up run again under their keys, then a pull (get_order)
 *  - cancel               the order cancelled (a draft locally, else cancel_order — Fawry first; paid → refused)
 *  - reset-payment        reset_payment of the live attempt (Fawry cancels it first), the order payable again
 *  - apply-late-payment   money that arrived after ECMS voided the order is applied to the subscription — refused while a
 *                         sibling order (or invoice) of the same period is paid or live
 */
export const SAAS_ADMIN_ORDER_ACTIONS = ['resync', 'cancel', 'reset-payment', 'apply-late-payment'] as const;
export type SaasAdminOrderAction = (typeof SAAS_ADMIN_ORDER_ACTIONS)[number];

/** POST API.platform.billing.orderAction(id, action). */
export interface SaasAdminOrderActionRequest {
  reason: string;
}

/** The answer of an order action: the detail after it ran (an Odoo call queued or done). */
export interface SaasAdminOrderActionResponse extends SaasOrderAdminDetail {
  /** true = an Odoo call was queued (the detail refreshes when it lands) */
  queued: boolean;
}

/**
 * POST API.platform.billing.issue(tenantId): invoice mode answers the invoice (SaasAdminInvoiceActionResponse, as before);
 * cart mode offers an ORDER (initial / reactivation / manual) and sends its create_order now → the order's detail.
 */
export type SaasAdminIssueResponse = SaasAdminInvoiceActionResponse | SaasAdminOrderActionResponse;
export const isOrderIssueResponse = (r: SaasAdminIssueResponse): r is SaasAdminOrderActionResponse => 'order' in r;

/** What the nightly ORDER reconciliation finds (commerce/billing/orders/order-reconcile.ts; the first two are fixed). */
export const SAAS_ORDER_RECONCILE_FINDINGS = [
  'order_paid_ecms_open', 'order_void_in_odoo', 'ecms_paid_odoo_unpaid', 'amount_mismatch', 'missing_in_odoo', 'paid_after_void', 'unbooked',
] as const;
export type SaasOrderReconcileFinding = (typeof SAAS_ORDER_RECONCILE_FINDINGS)[number];

/* ------------------------------------------------------------------ the billing.mode switch (B4, billing/mode-switch.ts) */

/**
 * 422 `mode_switch_refused` of PUT API.platform.setting('billing') when `mode` changes, `details.why`:
 *  - cart_not_ready   invoice → cart needs readiness `cart_api` and `cart_methods` (`details.failed` lists them)
 *  - reference_live   invoice → cart while an open invoice has a live Pay-at-Fawry reference (`details.count`)
 *  - attempt_live     cart → invoice while an order's payment attempt is live (`details.count`) — unless `force`
 */
export const SAAS_MODE_SWITCH_ERROR = 'mode_switch_refused';
/** Phase 10 (B1): + `addons` — cart → invoice while a subscription has packs in force, pending or chosen for its renewal (`count`). */
export const SAAS_MODE_SWITCH_REFUSALS = ['cart_not_ready', 'reference_live', 'attempt_live', 'addons'] as const;
export type SaasModeSwitchRefusal = (typeof SAAS_MODE_SWITCH_REFUSALS)[number];

/**
 * The `billing` PUT body may carry `force: true` (cart → invoice while attempts are live: their orders are cancelled at
 * Fawry first; a payment that races it is still applied). Every other key ignores it.
 */
export interface SaasBillingSettingWriteExtras {
  force?: boolean;
}

/** What a mode switch did (platform_audit `billing.mode_switch`; the settings answer stays PlatformSettingDto). */
export interface SaasModeSwitchSummary {
  from: 'invoice' | 'cart';
  to: 'invoice' | 'cart';
  /** invoice → cart: open invoices voided (`mode_switch`) */
  invoicesVoided: number;
  /** cart → invoice: drafts cancelled locally, created orders sent cancel_order */
  ordersCancelled: number;
  ordersQueued: number;
  forced: boolean;
}
