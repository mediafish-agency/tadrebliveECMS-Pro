/**
 * «فواتير اشتراك المركز» — Phase 2: the center's own subscription is invoiced and booked by Odoo and paid through Fawry
 * (docs/SAAS-DESIGN.md §2.2, §3, §4; the wire contract docs/ODOO-ECMS-API.md v1.1; platform migration
 * 0005_odoo_billing). Shared contracts only (p2-0): the API (commerce/billing/**, commerce/odoo/**, commerce/lifecycle/**)
 * and the web (features/subscription/**, features/admin/billing/**) implement behind them.
 *
 * Three groups:
 *  1. ECMS-side vocabulary of the platform tables: invoice states / kinds / cancel reasons, payment methods, the outbox
 *     (`billing_ops`) kinds and states, event sources, op keys, `ecms_ref`, invoice numbers, limits;
 *  2. the Odoo wire of v1.1 (snake_case, exactly the JSON of the API document): `Odoo<Call>Request` / `Odoo<Call>Data`,
 *     the invoice object, events and the callback body, error codes and how ECMS treats each;
 *  3. the DTOs of the center billing endpoints (API.saas.subscriptionBilling.*) and of the console's billing endpoints
 *     (API.platform.billing.*).
 *
 * Plain TypeScript (no zod): the SPA imports values from here and its bundles stay free of schemas; the API validates
 * the wire with its own zod schemas typed against these interfaces (commerce/odoo/odoo-client.ts, B1).
 *
 * Naming rule: `Saas*` / `SAAS_*` for ECMS things, `Odoo*` / `ODOO_*` for the wire — never bare `billing*` / `invoice*`
 * / `payment*`, which mean student fees (API.billing, registry/billing.ts).
 */
import type { L, Lang } from './i18n.js';
import type { CenterSubscriptionView, OdooEnvironment, SaasPeriod, SubscriptionState } from './commerce.js';
import type { OdooCartConfig, OdooOrderEventType, SaasBillingMode, SaasCartView, SaasOrderDto, SaasOrderState } from './saas-orders.js';
import type { SaasOrderReconcileFinding } from './saas-orders-admin.js';
import type { SaasCheckoutAddonOption, SaasCheckoutPlanOption, SaasLineDto } from './saas-plans.js';

/* ================================================================== 1. ECMS vocabulary (platform DB, migration 0005) */

/**
 * `billing_invoices.state`:
 *  - pending    the intent is stored, `create_invoice` not confirmed yet (the worker sends it; in doubt = resent with the same key)
 *  - open       posted in Odoo, waiting for payment (offered to the owner through `pay_url`)
 *  - paid       a pulled `paid` / `in_payment` of the current environment was applied (exactly once)
 *  - cancelled  cancelled (in Odoo by `cancel_invoice`, by the accountant, or locally by the environment switch)
 *  - credited   fully reversed by a credit note
 *  - failed     Odoo refused it for good (`invoice_ref_conflict`, `invalid_return_url`…): never offered, never retried
 */
export const SAAS_INVOICE_STATES = ['pending', 'open', 'paid', 'cancelled', 'credited', 'failed'] as const;
export type SaasInvoiceState = (typeof SAAS_INVOICE_STATES)[number];
/** At most ONE invoice per (environment, subscription) is in these states (partial unique index). */
export const SAAS_INVOICE_OPEN_STATES = ['pending', 'open'] as const satisfies readonly SaasInvoiceState[];
/** States that free a (environment, subscription, period_start) for a new invoice (the other partial unique index). */
export const SAAS_INVOICE_VOID_STATES = ['cancelled', 'credited', 'failed'] as const satisfies readonly SaasInvoiceState[];
export const isSaasInvoiceState = (s: unknown): s is SaasInvoiceState => (SAAS_INVOICE_STATES as readonly unknown[]).includes(s);

/**
 * `billing_invoices.kind`: initial (the first paid period: «الاشتراك الآن» during or after the trial), renewal (issued
 * T-7 monthly / T-14 yearly for the next period), reactivation (a locked / ended center pays to come back; the period
 * starts on the issue date), manual (issued by an admin, e.g. founding → paid).
 */
/**
 * Phase 10 (B1's merge; migration 0018 widened the CHECK): + `change` — a mid-period upgrade / packs bought now (cart mode:
 * the order kind; its mirror invoice). Invoice mode never issues one.
 */
export const SAAS_INVOICE_KINDS = ['initial', 'renewal', 'reactivation', 'manual', 'change'] as const;
export type SaasInvoiceKind = (typeof SAAS_INVOICE_KINDS)[number];
/**
 * Phase 10 (migration 0018 widens billing_invoices_kind_chk): + `change` — the MIRROR invoice of a paid `change` order
 * (saas-orders.ts SAAS_ORDER_KINDS_P10). Invoice mode never issues one. B1 widens SAAS_INVOICE_KINDS in its merge.
 */
export const SAAS_INVOICE_KINDS_P10 = ['initial', 'renewal', 'reactivation', 'manual', 'change'] as const;
export type SaasAnyInvoiceKind = (typeof SAAS_INVOICE_KINDS_P10)[number];

/**
 * `billing_invoices.cancel_reason` (set with `cancelled` / `credited`):
 *  - lock         an unpaid renewal at the lock (cancelled, or credited when the journal is hash-locked / sent to ETA)
 *  - plan_change  monthly ↔ yearly before payment: the open invoice is cancelled and re-issued
 *  - env_switch   ODOO_ENV changed: the old environment's open invoices are cancelled locally (never in Odoo)
 *  - admin        a console action «إلغاء الفاتورة» / «إشعار دائن» (with a reason in platform_audit)
 *  - owner        the owner cancelled the subscription while a renewal was open
 *  - odoo         cancelled or credited in Odoo by the accountant (learned from a pull)
 *  - mode_switch  (cart payments, C0) billing.mode moved invoice → cart: the open invoices are voided
 *  - missing_in_odoo  an admin closed it in ECMS only («إغلاق محليًا», API.platform.billing.invoiceAction 'close-missing'):
 *                 Odoo no longer has it — a fresh get_invoice answered 404 invoice_not_found (e.g. the move was deleted
 *                 by hand) — so nothing was sent to Odoo (with a reason in platform_audit `billing.invoice_close_missing`)
 */
export const SAAS_INVOICE_CANCEL_REASONS = ['lock', 'plan_change', 'env_switch', 'admin', 'owner', 'odoo', 'mode_switch', 'missing_in_odoo'] as const;
export type SaasInvoiceCancelReason = (typeof SAAS_INVOICE_CANCEL_REASONS)[number];

/**
 * `billing_payments.method` = Odoo's ECMS method codes, in Odoo's order (get_config): card (incl. 3DS and payment_demo),
 * pay_at_fawry (a kiosk reference), wallet (mobile wallets), myfawry, bank (a bank statement line / wire transfer),
 * manual (reconciled by hand in Odoo), other.
 */
export const SAAS_PAYMENT_METHODS = ['card', 'pay_at_fawry', 'wallet', 'myfawry', 'bank', 'manual', 'other'] as const;
export type SaasPaymentMethod = (typeof SAAS_PAYMENT_METHODS)[number];
export const isSaasPaymentMethod = (s: unknown): s is SaasPaymentMethod => (SAAS_PAYMENT_METHODS as readonly unknown[]).includes(s);

/** The ECMS invoice number `SUB-<year>-<6 digits>` (sequence `billing_invoice_no_seq`; the year of issue, Cairo). */
export const SAAS_INVOICE_NUMBER_RE = /^SUB-\d{4}-\d{6,}$/;
export const saasInvoiceNumber = (year: number, seq: number): string => `SUB-${year}-${String(seq).padStart(6, '0')}`;

/**
 * `ecms_invoice_ref` = `billing_invoices.ref`: a LOWERCASE uuid (Odoo refuses anything else). The table's `id` is an
 * integer (the engine model `saas-invoice` and the console routes use it, like `signups.id` / `public_id`); the center
 * endpoints and the return URL (`?inv=<ref>`) use the ref.
 */
export const SAAS_INVOICE_REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isSaasInvoiceRef = (s: unknown): s is string => typeof s === 'string' && SAAS_INVOICE_REF_RE.test(s);

/**
 * The Odoo partner key of a center in one environment: `ecms:<ECMS_INSTANCE_ID>:<env>:<tenantId>` (globally unique in
 * Odoo; `billing_customers.ecms_ref`; the `<env>` must be the call's environment).
 */
export const SAAS_ECMS_REF_RE = /^ecms:([a-z0-9-]{1,40}):(test|production):([0-9]{1,12})$/;
export const saasEcmsRef = (instance: string, env: OdooEnvironment, tenantId: number): string => `ecms:${instance}:${env}:${tenantId}`;
export function parseSaasEcmsRef(ref: string): { instance: string; environment: OdooEnvironment; tenantId: number } | null {
  const m = SAAS_ECMS_REF_RE.exec(ref);
  return m ? { instance: m[1]!, environment: m[2] as OdooEnvironment, tenantId: Number(m[3]) } : null;
}

/** Odoo product codes (`plan_prices.odoo_product_code`; upsert_product / create_invoice `code` / `product_code`). */
export const SAAS_ODOO_PRODUCT_CODE_RE = /^[A-Z0-9-]{1,32}$/;
/** The default product of the standard plan's price when `plan_prices.odoo_product_code` is empty. */
export const saasDefaultOdooProductCode = (period: SaasPeriod): string => (period === 'year' ? 'ECMS-STD-Y' : 'ECMS-STD-M');

/* ------------------------------------------------------------------ the outbox `billing_ops` */

/**
 * `billing_ops.kind`: one Odoo call each (pull_invoice = get_invoice, pull_order = get_order: reads, no idempotency key
 * is sent). Cart payments (C0, v1.2) add create_order, cancel_order, reset_payment and pull_order; `init_payment` is
 * synchronous and never an op (docs/CART-PAYMENTS-PLAN.md §B.4).
 */
export const SAAS_BILLING_OP_KINDS = [
  'upsert_customer', 'upsert_product', 'create_invoice', 'cancel_invoice', 'credit_invoice', 'cancel_pending_reference', 'pull_invoice',
  'send_notification', 'create_order', 'cancel_order', 'reset_payment', 'pull_order',
] as const;
export type SaasBillingOpKind = (typeof SAAS_BILLING_OP_KINDS)[number];
/** The kinds that are Odoo writes (they carry `idempotency_key` = `billing_ops.op_key`). */
export const SAAS_BILLING_WRITE_OPS = [
  'upsert_customer', 'upsert_product', 'create_invoice', 'cancel_invoice', 'credit_invoice', 'cancel_pending_reference', 'send_notification',
  'create_order', 'cancel_order', 'reset_payment',
] as const satisfies readonly SaasBillingOpKind[];

/**
 * `billing_ops.state` (the lms-worker pattern: the intent and its key are persisted BEFORE the call):
 *  - pending    waiting for `next_attempt_at`
 *  - in_flight  leased by a worker (`lease_until`, `lock_token`; 3 minutes); never a DB transaction across the HTTP call
 *  - in_doubt   a write timed out / failed at the transport level: resent with the SAME key (Odoo never acts twice)
 *  - done       answered (`result` holds the reply without pay / PDF links)
 *  - failed     a definitive error answer (`last_error`); an alert was raised
 *  - dead       gave up after the retry schedule (an alert; an admin may requeue it)
 */
export const SAAS_BILLING_OP_STATES = ['pending', 'in_flight', 'in_doubt', 'done', 'failed', 'dead'] as const;
export type SaasBillingOpState = (typeof SAAS_BILLING_OP_STATES)[number];

/**
 * The op key = the Odoo `idempotency_key` of a write: `ecms-<env>-<kind>-<subject>-<part>` (≤ 128 characters).
 * docs/ODOO-ECMS-API.md §15 fixes `subject` / `part` per kind (create_invoice: the invoice ref and `1`;
 * upsert_customer: the tenant id and the first 12 hex of the sync hash; …). The environment is part of the key because
 * Odoo keys are unique per API client ACROSS environments (§14 D5).
 */
export const SAAS_BILLING_OP_KEY_RE = /^ecms-(test|production)-[a-z_]+-[A-Za-z0-9._:-]+-[A-Za-z0-9]+$/;
export const SAAS_BILLING_OP_KEY_MAX = 128;
/** Key kinds that are not ops: the synchronous v1.2 payment writes (they use the same key shape, never `billing_ops`). */
export type SaasBillingKeyKind = SaasBillingOpKind | 'init_payment' | 'delete_saved_card';
export function saasBillingOpKey(env: OdooEnvironment, kind: SaasBillingKeyKind, subject: string | number, part: string | number): string {
  const key = `ecms-${env}-${kind}-${subject}-${part}`;
  if (key.length > SAAS_BILLING_OP_KEY_MAX || !SAAS_BILLING_OP_KEY_RE.test(key)) throw new Error(`invalid billing op key: ${key.slice(0, 40)}…`);
  return key;
}

/** `billing_events.source`: where a doorbell or a pulled state came from. */
export const SAAS_BILLING_EVENT_SOURCES = ['callback', 'poll', 'return', 'reconcile', 'admin'] as const;
export type SaasBillingEventSource = (typeof SAAS_BILLING_EVENT_SOURCES)[number];

/** `billing_invoices.reconcile_status` (nightly reconciliation): null = never compared. */
export const SAAS_RECONCILE_STATUSES = ['ok', 'fixed', 'mismatch'] as const;
export type SaasReconcileStatus = (typeof SAAS_RECONCILE_STATUSES)[number];

/**
 * What the nightly reconciliation (03:00 Cairo, `get_invoices` over every invoice open or changed in the last 35 days)
 * can find. Only `odoo_paid_ecms_open` is fixed automatically (the pull is applied); every other one is a critical
 * `ops_alert` (kind `billing_reconcile`, subject `<mismatch>:<invoice number>`; platform/ops-alerts.ts OPS_ALERT_KINDS).
 */
export const SAAS_RECONCILE_MISMATCHES = [
  'odoo_paid_ecms_open', 'ecms_paid_odoo_unpaid', 'amount_mismatch', 'missing_in_odoo', 'cancelled_in_odoo', 'credited_in_odoo', 'overpaid',
  'environment_mismatch',
] as const;
export type SaasReconcileMismatch = (typeof SAAS_RECONCILE_MISMATCHES)[number];

/** Timers and caps of the billing worker and jobs (§3.5, §3.6). */
export const SAAS_BILLING_LIMITS = {
  /** a leased op is retaken after this long (`lease_until`) */
  leaseSec: 180,
  /** Odoo calls in flight at once */
  maxInFlight: 2,
  /** the worker's tick (it is also woken after commit) */
  tickSec: 10,
  /** list_events polling */
  pollEventsSec: 300,
  /** an invoice whose pay button was clicked is pulled this often… */
  payClickPullSec: 60,
  /** …for this long after the click */
  payClickWindowHours: 2,
  /** nightly reconciliation (Africa/Cairo) and its look-back */
  reconcileAtCairo: '03:00',
  reconcileLookbackDays: 35,
  /** get_invoices / list_events page sizes (Odoo caps: 100 / 200) */
  getInvoicesMax: 100,
  listEventsLimit: 100,
  listEventsMax: 200,
  /** retries of an op before `dead` (then an alert) */
  maxAttempts: 8,
  /** «تحديث حالة الدفع»: at most one live pull per invoice this often (the answer is the stored state meanwhile) */
  refreshMinSec: 10,
} as const;

/* ================================================================== 2. the Odoo wire (docs/ODOO-ECMS-API.md v1.1) */

/** Phase 2 callnames (v1.1). `get_config` answering 404 / 501 means the Odoo has no Phase 2 addon (§14 D1, D2). */
export const ODOO_PHASE2_CALLS = [
  'get_config', 'upsert_customer', 'upsert_product', 'create_invoice', 'get_invoice', 'get_invoices', 'list_events', 'refresh_pay_link',
  'cancel_pending_reference', 'cancel_invoice', 'credit_invoice', 'send_notification',
] as const;
export type OdooPhase2Call = (typeof ODOO_PHASE2_CALLS)[number];
/** The Phase 2 writes (they need `idempotency_key`). */
export const ODOO_BILLING_WRITE_CALLS = [
  'upsert_customer', 'upsert_product', 'create_invoice', 'cancel_pending_reference', 'cancel_invoice', 'credit_invoice', 'send_notification',
] as const satisfies readonly OdooPhase2Call[];

/** `account.move.state`. */
export const ODOO_MOVE_STATES = ['draft', 'posted', 'cancel'] as const;
export type OdooMoveState = (typeof ODOO_MOVE_STATES)[number];
/** `account.move.payment_state` (Odoo 19). `blocked` = an accountant blocked it (treated as unpaid). */
export const ODOO_PAYMENT_STATES = ['not_paid', 'in_payment', 'paid', 'partial', 'reversed', 'blocked'] as const;
export type OdooPaymentState = (typeof ODOO_PAYMENT_STATES)[number];
/** The payment states that count as paid (Enterprise `accountant` keeps reconciled-but-unmatched payments `in_payment`). */
export const ODOO_PAID_PAYMENT_STATES = ['paid', 'in_payment'] as const satisfies readonly OdooPaymentState[];

/** Callback / list_events event types (§11). A doorbell, never a state: the same type may repeat for one invoice. */
export const ODOO_EVENT_TYPES = ['invoice.paid', 'invoice.in_payment', 'payment.pending', 'invoice.cancelled', 'invoice.credited'] as const;
export type OdooEventType = (typeof ODOO_EVENT_TYPES)[number];
/** Any event type of the feed: v1.1's invoice events and v1.2's order events (saas-orders.ts ODOO_ORDER_EVENT_TYPES). */
export type OdooAnyEventType = OdooEventType | OdooOrderEventType;

/** The callback's headers (lowercase, as Node delivers them). */
export const ODOO_CALLBACK_HEADERS = { eventId: 'x-ecms-event-id', timestamp: 'x-ecms-timestamp', signature: 'x-ecms-signature' } as const;
/** `X-ECMS-Signature: v1=<hex HMAC-SHA256(callback secret as UTF-8 text, timestamp + "." + rawBody)>` */
export const ODOO_SIGNATURE_PREFIX = 'v1=';
/** A callback whose timestamp is further than this from ECMS's clock is refused (401). */
export const ODOO_CALLBACK_SKEW_SEC = 300;
/** Odoo's retries after the first attempt (then the event is dead; `list_events` still serves it). */
export const ODOO_CALLBACK_RETRY_SEC = [60, 300, 900, 3600, 21_600, 86_400] as const;
/** The pay page routes on Odoo (§12): `<odoo>/ecms/pay/<move_id>?access_token=…`, the return route, the portal fallback. */
export const ODOO_PAY_PATHS = { pay: '/ecms/pay/', return: '/ecms/pay/return/', portal: '/my/invoices/' } as const;

/**
 * The 15 Phase 2 error codes (§4 v1.1). The v1 codes (`missing_credentials` … `not_implemented`) stay in the frozen §4.
 */
export const ODOO_BILLING_ERRORS = [
  'environment_not_configured', 'customer_not_found', 'customer_ref_conflict', 'product_not_found', 'invoice_not_found', 'invalid_return_url',
  'invoice_ref_conflict', 'invoice_paid', 'payment_pending', 'invoice_cancelled', 'invoice_not_posted', 'no_pending_reference', 'invalid_amount',
  'provider_error', 'template_not_found',
] as const;
export type OdooBillingError = (typeof ODOO_BILLING_ERRORS)[number];

/**
 * How ECMS treats an Odoo error answer of a billing call (§15):
 *  - pause        stop every billing call, critical ops_alert (credentials / configuration); the op waits
 *  - retry        transient: the SAME key later (after the prerequisite, e.g. upsert the customer first)
 *  - pull         a state answer: pull get_invoice and act on the pulled state
 *  - fail         definitive: the op is `failed` (an invoice → `failed`), alert
 *  - unavailable  the feature is off on that Odoo (no Phase 2 addon, no OTP bridge, no template)
 */
export type OdooErrorAction = 'pause' | 'retry' | 'pull' | 'fail' | 'unavailable';
export const ODOO_ERROR_ACTIONS: Readonly<Record<string, OdooErrorAction>> = {
  // v1 (frozen §4)
  missing_credentials: 'pause', invalid_call_name: 'fail', invalid_credentials: 'pause', client_suspended: 'pause', invalid_environment: 'fail',
  production_disabled: 'pause', ip_not_allowed: 'pause', invalid_data: 'fail', unknown_call_name: 'unavailable', invalid_field: 'fail',
  missing_idempotency_key: 'fail', idempotency_key_conflict: 'fail', request_in_progress: 'retry', invalid_request: 'fail', internal_error: 'retry',
  otp_not_installed: 'unavailable', not_implemented: 'unavailable',
  // v1.1 (Phase 2)
  environment_not_configured: 'pause', customer_not_found: 'retry', customer_ref_conflict: 'pause', product_not_found: 'retry',
  invoice_not_found: 'pull', invalid_return_url: 'fail', invoice_ref_conflict: 'fail', invoice_paid: 'pull', payment_pending: 'pull',
  invoice_cancelled: 'pull', invoice_not_posted: 'pull', no_pending_reference: 'pull', invalid_amount: 'fail', provider_error: 'retry',
  template_not_found: 'unavailable',
};
/** The action of an error code; an unknown code (a newer Odoo) is a definitive failure with an alert. */
export const odooErrorAction = (error: string): OdooErrorAction => ODOO_ERROR_ACTIONS[error] ?? 'fail';

/* ------------------------------------------------------------------ wire shapes (snake_case = the JSON) */

export interface OdooCompanyRef {
  id: number;
  name: string;
  vat: string | null;
}
export interface OdooJournalRef {
  id: number;
  name: string;
  code: string;
}
export interface OdooTaxRef {
  id: number;
  name: string;
  amount: number;
  price_include: boolean;
}
export type OdooProviderState = 'disabled' | 'enabled' | 'test';

/** `get_config` (§10.1). */
export interface OdooGetConfigData {
  environment: OdooEnvironment;
  company: OdooCompanyRef | null;
  currency: string;
  journal: OdooJournalRef | null;
  tax: OdooTaxRef | null;
  /** `<odoo>/ecms/pay/` or `<odoo>/my/invoices/` (portal fallback); null in a dry run */
  pay_page_base_url: string | null;
  portal_payment_enabled: boolean;
  payment_methods: { code: SaasPaymentMethod; provider: string; provider_state: Exclude<OdooProviderState, 'disabled'> }[];
  /** v1.2 (§19.6, additive): the cart's availability; absent / null on an Odoo without mf_ecms_billing_cart */
  cart?: OdooCartConfig | null;
}

export interface OdooAddress {
  governorate: string | null;
  city: string | null;
  street: string | null;
}

/** `upsert_customer` (§10.2). Optional fields absent or null leave the stored value unchanged. */
export interface OdooUpsertCustomerRequest {
  idempotency_key: string;
  ecms_ref: string;
  /** ≤ 128 */
  name: string;
  name_en?: string | null;
  phone_e164: string;
  email?: string | null;
  vat?: string | null;
  national_id?: string | null;
  address?: OdooAddress | null;
  lang: Lang;
}
export interface OdooUpsertCustomerData {
  partner_id: number;
  created: boolean;
}

/** `upsert_product` (§10.3). */
export interface OdooUpsertProductRequest {
  idempotency_key: string;
  code: string;
  name: L;
  period: SaasPeriod;
}
export interface OdooUpsertProductData {
  /** product.product id */
  product_id: number;
  created: boolean;
}

/** `create_invoice` (§10.4). */
export interface OdooCreateInvoiceRequest {
  idempotency_key: string;
  ecms_invoice_ref: string;
  customer_ref: string;
  product_code: string;
  /** each text ≤ 512; the line shows `description[lang]` */
  description: L;
  /** VAT included, ≤ 2 decimals; must equal Odoo's computed total */
  price_gross: number;
  period_start: string;
  period_end: string;
  invoice_date: string;
  due_date: string;
  /** anchored to the client's Return URL Pattern, ≤ 2048 */
  return_url: string;
  lang: Lang;
  send_email?: boolean;
}
export interface OdooCreateInvoiceData {
  move_id: number;
  name: string;
  ecms_invoice_ref: string;
  state: OdooMoveState;
  currency: string;
  amount_total: number;
  amount_untaxed: number;
  amount_tax: number;
  amount_residual: number;
  payment_state: OdooPaymentState;
  /** secret-bearing (access_token); null in a dry run */
  pay_url: string | null;
  /** false = the existing move of the same ref, client, environment, customer and price (natural key) */
  created: boolean;
}

/** `get_invoice`, `refresh_pay_link` request. */
export interface OdooInvoiceRefRequest {
  ecms_invoice_ref: string;
}

export interface OdooInvoicePayment {
  ref: string;
  /** YYYY-MM-DD */
  date: string;
  amount: number;
  method: SaasPaymentMethod;
  provider_reference: string | null;
}
export interface OdooPendingTransaction {
  method: SaasPaymentMethod;
  reference: string | null;
  /** ISO 8601 UTC, null when unknown */
  expires_at: string | null;
}
export interface OdooCreditNoteRef {
  move_id: number;
  /** null while draft */
  name: string | null;
  amount_total: number;
  state: OdooMoveState;
}

/** The invoice object of `get_invoice` / `get_invoices` (§10.5). */
export interface OdooInvoice {
  ecms_invoice_ref: string;
  move_id: number;
  name: string;
  environment: OdooEnvironment;
  state: OdooMoveState;
  payment_state: OdooPaymentState;
  currency: string;
  amount_total: number;
  amount_untaxed: number;
  amount_tax: number;
  amount_residual: number;
  overpaid_amount: number;
  invoice_date: string;
  due_date: string;
  period_start: string;
  period_end: string;
  payments: OdooInvoicePayment[];
  pending_transactions: OdooPendingTransaction[];
  credit_notes: OdooCreditNoteRef[];
  /** secret-bearing (access_token) */
  pdf_url: string | null;
  /**
   * v1.4 (docs/ODOO-ECMS-API.md §24.5): the invoice's product lines (absent from a v1.3 Odoo). ECMS compares an order's
   * mirror with its order's lines (product, quantity, total per product) besides the total (B1)
   */
  lines?: OdooInvoiceLine[];
  /**
   * ECMS's reading of the answer (apps/api odoo-client.ts), never on the wire: `lines` was sent but could not be read —
   * B1 treats it as a per-product mismatch (review #8), never as the lines of a v1.3 invoice (absent)
   */
  lines_malformed?: true;
}

/** v1.4: one product line of an ECMS invoice (the `display_type = 'product'` move lines, in sequence order). */
export interface OdooInvoiceLine {
  product_code: string;
  description: string;
  quantity: number;
  price_unit_gross: number;
  /** the line's total VAT included, and Odoo's split */
  amount_total: number;
  amount_untaxed: number;
  amount_tax: number;
}

export interface OdooGetInvoicesRequest {
  /** 1–100 lowercase uuids */
  refs: string[];
}
export interface OdooGetInvoicesData {
  invoices: OdooInvoice[];
  /** unknown refs, and refs of another client or environment, in request order */
  missing: string[];
}

export interface OdooListEventsRequest {
  cursor?: string | null;
  /** 1–200, default 100 */
  limit?: number;
}
export interface OdooEvent {
  event_id: string;
  /** v1.2: also an order event type */
  type: OdooEventType | OdooOrderEventType;
  /** for an order event, the order's pre-chosen invoice ref (§21) */
  ecms_invoice_ref: string;
  occurred_at: string;
  /** v1.2: the order of an order event (absent / null on invoice events) */
  ecms_order_ref?: string | null;
}
export interface OdooListEventsData {
  events: OdooEvent[];
  /** store it and pass it next time; the input cursor when nothing is new */
  next_cursor: string | null;
  /** true → call again right away */
  has_more: boolean;
}

export interface OdooRefreshPayLinkData {
  pay_url: string;
}

export interface OdooCancelPendingReferenceRequest {
  idempotency_key: string;
  ecms_invoice_ref: string;
}
export interface OdooCancelPendingReferenceData {
  cancelled: boolean;
  method: SaasPaymentMethod | null;
  reference: string | null;
}

export interface OdooCancelInvoiceRequest {
  idempotency_key: string;
  ecms_invoice_ref: string;
  /** ≤ 128: lock, plan_change, env_switch, admin, owner… (the chatter) */
  reason?: string;
}
/** The two shapes of `cancel_invoice` (§10.9). */
export type OdooCancelInvoiceData =
  | { state: 'cancel'; method: 'cancelled'; credit_note: null }
  | { state: 'posted'; payment_state: 'reversed'; method: 'credit_note'; credit_note: { move_id: number; name: string } };

export interface OdooCreditInvoiceRequest {
  idempotency_key: string;
  ecms_invoice_ref: string;
  /** gross, ≤ 2 decimals; default = everything not credited yet */
  amount?: number;
  reason?: string;
}
export interface OdooCreditInvoiceData {
  credit_note: { move_id: number; name: string; amount_total: number | null; state: OdooMoveState };
  invoice: { payment_state: OdooPaymentState; amount_residual: number | null };
}

/** `send_notification` (§10.11, Phase 2b). */
export interface OdooSendNotificationRequest {
  idempotency_key: string;
  phone_e164: string;
  /** `^[a-z][a-z0-9_]{0,63}$`, an «ECMS Notification Template» in Odoo */
  template_code: string;
  lang: Lang;
  /** ≤ 20 entries, names `^[a-z][a-z0-9_]{0,31}$`, values 1–200 characters; every template parameter required */
  params: Record<string, string | number>;
  prefer?: 'sms_first' | 'whatsapp_first' | 'whatsapp_only';
}
/** Same semantics and reason codes as `send_otp` (ODOO_OTP_REASONS). */
export interface OdooSendNotificationData {
  sent: boolean;
  channel: 'sms' | 'whatsapp' | null;
  reason_code: string | null;
}

/** The callback body (§11): a doorbell — no amounts, no states. Signed over its exact bytes. */
export interface OdooCallbackBody {
  event_id: string;
  /** v1.2: also an order event type */
  type: OdooEventType | OdooOrderEventType;
  occurred_at: string;
  environment: OdooEnvironment;
  /** v1.2: order events add `ecms_order_ref`; `ecms_invoice_ref` stays (the order's pre-chosen invoice ref) */
  data: { ecms_invoice_ref: string; ecms_order_ref?: string };
}

/**
 * The ONE mapping of a pulled invoice to an ECMS state (docs/ODOO-ECMS-API.md §10.5): paid / in_payment → paid; a
 * cancelled move → cancelled; a fully reversed one → credited; everything else (not_paid, partial, blocked, draft) →
 * open. B1's apply.ts applies `paid` only for the current environment, exactly once (UPDATE … WHERE state = 'open').
 */
export function saasInvoiceStateFromOdoo(inv: Pick<OdooInvoice, 'state' | 'payment_state'>): Extract<SaasInvoiceState, 'open' | 'paid' | 'cancelled' | 'credited'> {
  if ((ODOO_PAID_PAYMENT_STATES as readonly string[]).includes(inv.payment_state)) return 'paid';
  if (inv.state === 'cancel') return 'cancelled';
  if (inv.payment_state === 'reversed') return 'credited';
  return 'open';
}

/* ================================================================== 3. ECMS endpoints' DTOs */

/** «بيانات الفاتورة»: what the invoice is made out to (`billing_customers`, one row per tenant and environment). */
export interface SaasBillingAddress {
  governorate: string | null;
  city: string | null;
  street: string | null;
}

/** PUT API.saas.subscriptionBilling.details (the owner; @BillingAccess). Sent to Odoo by `upsert_customer`. */
export interface SaasBillingDetailsRequest {
  /** the name on the invoice (default: the center's Arabic name), ≤ 128 */
  legalName: string;
  legalNameEn?: string | null;
  /** Egyptian mobile in any accepted spelling (normalized to E.164) */
  phone: string;
  email?: string | null;
  /** the center's tax registration number (البطاقة الضريبية), ≤ 32 */
  taxId?: string | null;
  /** an individual owner's national ID (14 digits), when there is no tax id */
  nationalId?: string | null;
  address?: SaasBillingAddress | null;
  /** the invoice language (Odoo partner language) */
  lang: Lang;
}

export interface SaasBillingDetails extends Required<Omit<SaasBillingDetailsRequest, 'phone'>> {
  /** E.164 */
  phone: string;
  /** ISO timestamp of the last successful upsert_customer; null = not sent yet */
  syncedAt: string | null;
  /** the last upsert failed (the details are kept and sent again) */
  syncFailed: boolean;
}

/** A Pay-at-Fawry (or wallet / 3DS) transaction that blocks a new payment until it is paid, expires or is cancelled. */
export interface SaasPendingReference {
  method: SaasPaymentMethod;
  reference: string | null;
  /** ISO timestamp, null when unknown */
  expiresAt: string | null;
}

/** One invoice as the center owner sees it (never the pay link: «الدفع الآن» fetches it through `pay`). */
export interface SaasInvoiceDto {
  /** the uuid `billing_invoices.ref` (= ecms_invoice_ref): the center routes and `?inv=` use it */
  ref: string;
  /** SUB-2026-000123 */
  number: string;
  /** Odoo's number (ECMS/2026/00017), once posted */
  odooName: string | null;
  kind: SaasInvoiceKind;
  state: SaasInvoiceState;
  period: SaasPeriod;
  /** YYYY-MM-DD, Cairo; the end inclusive */
  periodStart: string;
  periodEnd: string;
  /** the list price VAT included (`expected_gross`) */
  amountGross: number;
  /** Odoo's figures once posted (null before) */
  amountTotal: number | null;
  amountResidual: number | null;
  currency: 'EGP';
  invoiceDate: string;
  dueDate: string;
  /** ISO timestamp */
  paidAt: string | null;
  pendingReference: SaasPendingReference | null;
  cancelReason: SaasInvoiceCancelReason | null;
  /** «الدفع الآن» is offered: open, no pending reference, billing available */
  payable: boolean;
  /** Odoo's portal PDF (secret-bearing: shown to the owner only); null before posting or in a dry run */
  pdfUrl: string | null;
  /** ISO timestamp */
  createdAt: string;
  /** Phase 10: its lines (a mirror: its order's; an invoice of an earlier release: its one plan line) */
  lines?: SaasLineDto[];
}

/**
 * Why «الاشتراك الآن» / «الدفع الآن» is not offered (the page shows «التواصل معنا» or the matching hint). Phase 10
 * review #1: `renewal_paid` — the next period is already paid (subscriptions.pending_from set, D12): no document of a
 * period after it is offered or issued until that period has started (v1; the owner's checkout, the console's issue
 * and the lifecycle's renewal alike).
 */
export const SAAS_CHECKOUT_BLOCKS = [
  'billing_disabled', 'kill_switch', 'billing_not_ready', 'test_tenant_only', 'founding', 'plan_not_billable', 'price_not_set',
  'details_required', 'invoice_open', 'order_open', 'renewal_paid',
] as const;
export type SaasCheckoutBlock = (typeof SAAS_CHECKOUT_BLOCKS)[number];

/** GET API.saas.subscriptionBilling.view (center host, the owner; @BillingAccess): the billing part of the page. */
export interface SaasCenterBillingView {
  /** ODOO_ENV of this deployment (the page marks a test environment) */
  environment: OdooEnvironment;
  checkout: {
    available: boolean;
    /** the first reason it is not, null when available */
    blockedBy: SaasCheckoutBlock | null;
    /** the active prices of the center's plan (VAT included) */
    periods: { period: SaasPeriod; amountGross: number; currency: 'EGP' }[];
    /**
     * the first day a checkout now would cover (Cairo date): `trialEndsAt` during a trial (the trial covers [start,
     * trialEndsAt): its first uncovered day), the current period end + 1
     * for an active subscription, the issue date after a lock (§4.1); null when no checkout applies
     */
    periodStart: string | null;
    /** Phase 10: the plans the owner may choose (public, billable, priced) — the plan in force marked `current` */
    plans?: SaasCheckoutPlanOption[];
    /** Phase 10: the add-ons for sale with a plan that has their entitlement (the storage pack: the Learning plan) */
    addons?: SaasCheckoutAddonOption[];
    /**
     * Phase 10: mediafish takes order lines (get_config.cart.lines; cart mode): packs and mid-period changes are offered
     * only then — a plan alone is one line and works with a v1.3 mediafish too
     */
    linesSupported?: boolean;
  };
  /** null = never entered (the form starts from the center's names and the owner's phone) */
  details: SaasBillingDetails | null;
  /** the one pending / open invoice, if any */
  openInvoice: SaasInvoiceDto | null;
  /** newest first, at most 24 */
  invoices: SaasInvoiceDto[];
  /** the methods Odoo offers for this environment (get_config; empty while unknown) */
  payMethods: SaasPaymentMethod[];
  /** cart payments (C0): `platform_settings.billing.mode`; invoice mode keeps every field above as before */
  mode: SaasBillingMode;
  /** cart mode: the live order (draft / awaiting_payment / pending), if any; null in invoice mode */
  openOrder: SaasOrderDto | null;
  /** cart mode: whether «الاستمرار إلى الدفع» is offered and the methods; null in invoice mode */
  cart: SaasCartView | null;
}

/**
 * POST API.saas.subscriptionBilling.checkout — «الاشتراك الآن» / a period change before payment (invoice mode). Phase 10:
 * `planCode` (absent = the plan in force); packs are cart mode only (SaasCreateOrderRequest.addons).
 */
export interface SaasCheckoutRequest {
  period: SaasPeriod;
  planCode?: string;
}
export interface SaasCheckoutResponse {
  invoice: SaasInvoiceDto;
  /** the Odoo pay page (top-level navigation, never an iframe); null in a dry run or while create_invoice is in doubt */
  payUrl: string | null;
}

/** POST API.saas.subscriptionBilling.pay(id) — «الدفع الآن»: the (refreshed) pay link; records the click (60 s pulls for 2 h). */
export interface SaasPayResponse {
  payUrl: string;
}

/**
 * POST API.saas.subscriptionBilling.refresh(id) — «تحديث حالة الدفع» and the return page «جارٍ تأكيد الدفع…» (`?inv=`):
 * pulls get_invoice now (at most once per 10 s per invoice) and answers the applied result.
 */
export interface SaasInvoiceRefreshResponse {
  invoice: SaasInvoiceDto;
  subscription: CenterSubscriptionView;
}

/** POST API.saas.subscriptionBilling.cancelReference(id) — «إلغاء الرقم المرجعي» (cancel_pending_reference). */
export interface SaasCancelReferenceResponse {
  invoice: SaasInvoiceDto;
}

/** POST API.saas.subscriptionBilling.cancel — cancel at the period end (true) or keep the subscription (false). */
export interface SaasCancelSubscriptionRequest {
  cancel: boolean;
  /** optional feedback «سبب الإلغاء» (≤ 500), kept on the subscription event */
  reason?: string | null;
}

/* ------------------------------------------------------------------ console (API.platform.billing.*) */

/** An invoice in the console (engine model `saas-invoice` lists them; this is the detail). Never the pay / PDF links. */
export interface SaasInvoiceAdminDto extends Omit<SaasInvoiceDto, 'pdfUrl' | 'payable'> {
  /** the engine id (`billing_invoices.id`): the console routes use it */
  id: number;
  tenantId: number;
  tenantSlug: string;
  tenantName: string;
  subscriptionId: number;
  environment: OdooEnvironment;
  odooMoveId: number | null;
  odooState: OdooMoveState | null;
  odooPaymentState: OdooPaymentState | null;
  amountUntaxed: number | null;
  amountTax: number | null;
  overpaidAmount: number | null;
  /** ISO timestamps */
  offeredAt: string | null;
  lastPulledAt: string | null;
  reconcileStatus: SaasReconcileStatus | null;
  /** «فتح في mediafish»: the move in the Odoo back office (no token), null before posting */
  odooUrl: string | null;
  /** `system` | `owner:<userId>` | `admin:<id>` */
  createdBy: string;
  /**
   * cart payments (B4): the order this MIRROR invoice was written for at payment (null = an invoice-mode invoice). A
   * mirror is paid from the start: the console offers it no refresh-link / cancel-reference.
   */
  orderId: number | null;
  orderNumber: string | null;
}

export interface SaasPaymentDto {
  id: number;
  /** billing_invoices.id */
  invoiceId: number;
  odooPaymentRef: string;
  amount: number;
  currency: 'EGP';
  method: SaasPaymentMethod;
  providerReference: string | null;
  /** YYYY-MM-DD */
  paymentDate: string;
  /** ISO timestamp (first seen by ECMS) */
  createdAt: string;
}

export interface SaasBillingEventDto {
  id: number;
  source: SaasBillingEventSource;
  /** an OdooEventType, or `pull` / `reconcile` / an admin action */
  type: string;
  eventId: string | null;
  /** ISO timestamps */
  receivedAt: string;
  processedAt: string | null;
  signatureOk: boolean | null;
  /** e.g. applied, duplicate, env_mismatch, stale, amount_mismatch (no personal data) */
  outcome: string | null;
}

export interface SaasBillingOpDto {
  id: number;
  kind: SaasBillingOpKind;
  state: SaasBillingOpState;
  opKey: string;
  attempts: number;
  /** ISO timestamps */
  nextAttemptAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

/** GET API.platform.billing.invoice(id) (saas-invoice:read), and the answer of every invoice action. */
export interface SaasInvoiceAdminDetail {
  invoice: SaasInvoiceAdminDto;
  payments: SaasPaymentDto[];
  /** newest first, at most 100 */
  events: SaasBillingEventDto[];
  ops: SaasBillingOpDto[];
}

/**
 * Console invoice actions (§4.6; `saas-invoice:manage`): resync = pull now; refresh-link; cancel-reference; cancel; credit;
 * close-missing «إغلاق محليًا» = close in ECMS only a live invoice Odoo no longer has (SAAS_CLOSE_MISSING_REFUSALS).
 */
export const SAAS_ADMIN_INVOICE_ACTIONS = ['resync', 'cancel', 'credit', 'refresh-link', 'cancel-reference', 'close-missing'] as const;
export type SaasAdminInvoiceAction = (typeof SAAS_ADMIN_INVOICE_ACTIONS)[number];

/**
 * Why «إغلاق محليًا» (close-missing) was refused — 409 `invoice_close_refused` with `details.why`; nothing changed. The
 * action closes a pending / open invoice of the CURRENT environment only once a get_invoice made at that moment answered
 * exactly `404 invoice_not_found` — from that environment, not a dry run:
 *  - not_live     the invoice is not pending / open (paid, cancelled, credited, failed)
 *  - environment  the invoice belongs to another environment than ODOO_ENV, or Odoo answered for another one
 *  - in_odoo      Odoo has the invoice (use «مزامنة» or «إلغاء الفاتورة» instead)
 *  - unreachable  Odoo is not configured or did not answer (timeout, network, HTTP or JSON-RPC failure)
 *  - odoo_error   Odoo answered another error (credentials, a suspended client, another 404…)
 *  - dry_run      Odoo answered from its dry-run fixtures (no sandbox company): proves nothing
 *  - busy         a write of this invoice (create / cancel / credit…) is being sent to Odoo right now
 *  - changed      the invoice or its writes changed while Odoo was asked: look again
 */
export const SAAS_CLOSE_MISSING_REFUSALS = ['not_live', 'environment', 'in_odoo', 'unreachable', 'odoo_error', 'dry_run', 'busy', 'changed'] as const;
export type SaasCloseMissingRefusal = (typeof SAAS_CLOSE_MISSING_REFUSALS)[number];

/** POST API.platform.billing.invoiceAction(id, action): every action needs a reason (platform_audit + subscription_events). */
export interface SaasAdminInvoiceActionRequest {
  reason: string;
  /** credit: the gross amount (default: everything not credited yet) */
  amount?: number | null;
}

/** The answer of an action: the detail after it was queued (the op runs in the worker) or applied. */
export interface SaasAdminInvoiceActionResponse extends SaasInvoiceAdminDetail {
  /** true = an Odoo call was queued (the detail refreshes when it lands) */
  queued: boolean;
}

/**
 * POST API.platform.billing.issue(tenantId) (`saas-invoice:manage`): an admin issues an invoice — founding → paid (§4.4),
 * a reactivation, or a manual one. Refused for a free plan and outside the test allowlist like a checkout.
 */
export interface SaasAdminIssueInvoiceRequest {
  kind: Extract<SaasInvoiceKind, 'initial' | 'reactivation' | 'manual'>;
  period: SaasPeriod;
  /** YYYY-MM-DD (Cairo); default: the rule of the kind */
  periodStart?: string | null;
  reason: string;
}

/** GET API.platform.billing.revenue?from=YYYY-MM&to=YYYY-MM (saas-invoice:read): by Cairo month, current environment. */
export interface SaasRevenueRow {
  /** YYYY-MM */
  month: string;
  invoicedGross: number;
  invoiceCount: number;
  /** money received in the month (payments' dates) */
  collectedGross: number;
  /** ÷ 1.14 */
  collectedNet: number;
  collectedVat: number;
  creditedGross: number;
  paidCount: number;
}
export interface SaasRevenueReport {
  environment: OdooEnvironment;
  from: string;
  to: string;
  currency: 'EGP';
  rows: SaasRevenueRow[];
  totals: Omit<SaasRevenueRow, 'month'>;
}

/** AR aging buckets by days past the due date. */
export const SAAS_AGING_BUCKETS = ['current', '1_30', '31_60', '61_90', '90_plus'] as const;
export type SaasAgingBucket = (typeof SAAS_AGING_BUCKETS)[number];
export interface SaasAgingRow {
  /** cart payments (B4): an open invoice, or (cart mode) a live order past its due date */
  source: 'invoice' | 'order';
  /** the invoice (source `invoice`), null for an order */
  invoiceId: number | null;
  /** the order (source `order`), null for an invoice */
  orderId: number | null;
  /** SUB-… or ORD-… */
  number: string;
  tenantId: number;
  tenantName: string;
  dueDate: string;
  /** an invoice's residual; an order's expected_gross (nothing is posted before the payment) */
  amountResidual: number;
  daysOverdue: number;
  bucket: SaasAgingBucket;
  subscriptionState: SubscriptionState;
}
/**
 * GET API.platform.billing.aging?asOf=YYYY-MM-DD (saas-invoice:read): open invoices of the current environment — and, in
 * cart mode, the live orders past their due date (rows tagged `source`).
 */
export interface SaasAgingReport {
  environment: OdooEnvironment;
  asOf: string;
  currency: 'EGP';
  buckets: { bucket: SaasAgingBucket; count: number; amount: number }[];
  rows: SaasAgingRow[];
}

export interface SaasReconcileItem {
  /** cart payments (B4): an invoice finding, or an order finding of the nightly order reconciliation */
  source: 'invoice' | 'order';
  /** the invoice (source `invoice`, or an order's mirror when it has one) */
  invoiceId: number | null;
  /** the order (source `order`) */
  orderId: number | null;
  /** SUB-… or ORD-… */
  number: string;
  tenantId: number;
  kind: SaasReconcileMismatch | SaasOrderReconcileFinding;
  ecmsState: SaasInvoiceState | SaasOrderState;
  /** an invoice's move state, or an order's Odoo state */
  odooState: OdooMoveState | string | null;
  odooPaymentState: OdooPaymentState | null;
  /** fixed automatically (only odoo_paid_ecms_open) */
  fixed: boolean;
  /** ISO timestamp */
  detectedAt: string;
}
/** GET API.platform.billing.reconciliation?days=1..35 (saas-invoice:read): the last runs and their findings. */
export interface SaasReconciliationReport {
  environment: OdooEnvironment;
  /** ISO timestamps; null = never ran */
  lastRunAt: string | null;
  lastRunOk: boolean | null;
  /** consecutive clean nights (the enforcement `shadow` → `on` gate wants ≥ 7) */
  cleanDays: number;
  compared: number;
  items: SaasReconcileItem[];
}

/**
 * The integrations readiness checklist «جاهزية الفوترة» (GET API.platform.billing.readiness, integrations:test): every
 * item must be ok before `billing.enabled` may be switched on in production (the settings PUT refuses it otherwise).
 */
export const SAAS_READINESS_KEYS = [
  // Phase 10 review 2 (mediafish review): `currency_egp` — get_config's currency is EGP (required; ECMS never applies or
  // offers another), beside the add-on whose get_config it reads
  'odoo_configured', 'credentials', 'callback_secret', 'ping_recent', 'billing_addon', 'currency_egp', 'journal', 'tax', 'outstanding_account', 'portal_payment',
  'providers_enabled', 'prices_set', 'products_synced', 'totp_enrolled', 'clock_skew', 'callback_seen',
  // cart payments (C0): get_config.cart answers available; at least one cart method (production: enabled + server_side)
  'cart_api', 'cart_methods',
  // Phase 10 (B1's merge): SAAS_READINESS_KEYS_P10
  'product_codes', 'addon_prices_set', 'cart_lines',
] as const;
export type SaasReadinessKey = (typeof SAAS_READINESS_KEYS)[number];
/**
 * Phase 10's readiness items (B1 appends them to SAAS_READINESS_KEYS in its merge, with the console's labels — W2):
 *  - product_codes      every active plan / add-on price has its OWN mediafish product code, unique across all of them
 *                       (required: an empty code falls back to ECMS-STD-*, the Basic plan's product);
 *  - addon_prices_set   every active public add-on has an active price for each period its plans sell (required);
 *  - cart_lines         get_config.cart.lines (v1.4) — informative: without it packs and changes are not offered.
 */
export const SAAS_READINESS_KEYS_P10 = ['product_codes', 'addon_prices_set', 'cart_lines'] as const;
export type SaasReadinessKeyP10 = (typeof SAAS_READINESS_KEYS_P10)[number];
export interface SaasBillingReadiness {
  environment: OdooEnvironment;
  /** every required item is ok */
  ready: boolean;
  items: {
    key: SaasReadinessKey;
    ok: boolean;
    /** false = informative (e.g. callback_seen before the first payment) */
    required: boolean;
    /** a short, non-secret detail (a count, a host, a timestamp) */
    detail: string | null;
  }[];
  /** ISO timestamp */
  checkedAt: string;
}

/**
 * `ApiError.code` values of the Phase 2 billing endpoints (web i18n: errors.<code>). The guard's 402
 * `subscription_read_only` / `subscription_billing_only` and `owner_only` / `billing_unavailable` are in SAAS_ERROR_CODES.
 * `billing_unavailable` (503) is also the answer while Odoo is unreachable: «خدمة الدفع غير متاحة الآن. حاول مرة أخرى بعد دقائق.»
 */
export const SAAS_BILLING_ERROR_CODES = [
  'checkout_blocked', 'invoice_not_found', 'invoice_not_payable', 'invoice_state_conflict', 'payment_pending', 'no_pending_reference',
  'details_required', 'details_invalid', 'credit_amount_invalid', 'billing_reason_required', 'readiness_failed', 'invalid_signature', 'invalid_body',
  // cart payments (C0; saas-orders.ts SAAS_PAY_ERRORS)
  'order_not_found', 'order_not_payable', 'order_state_conflict', 'payment_in_progress', 'method_unavailable', 'card_invalid',
  'card_data_not_accepted', 'wallet_phone', 'token_not_found', 'payment_declined', 'too_many_attempts', 'cart_mode_off',
  // «إغلاق محليًا» refused (SAAS_CLOSE_MISSING_REFUSALS in details.why)
  'invoice_close_refused',
] as const;
export type SaasBillingErrorCode = (typeof SAAS_BILLING_ERROR_CODES)[number];
