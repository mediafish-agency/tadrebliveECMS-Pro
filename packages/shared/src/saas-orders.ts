/**
 * «الدفع عبر سلة Odoo» — cart payments (docs/CART-PAYMENTS-PLAN.md; the wire contract docs/ODOO-ECMS-API.md v1.2
 * §16–§22; platform migration 0012_billing_orders). Step-0 shared contract (C0): the API (commerce/billing/orders/**,
 * commerce/odoo/**) and the web (features/subscription/cart/**, features/admin/billing/**) implement behind it.
 *
 * In cart mode (`platform_settings.billing.mode = 'cart'`) a center pays through an Odoo ORDER: no invoice exists in
 * Odoo before the money arrives; when Fawry confirms it, Odoo creates the tax invoice (under the order's pre-chosen
 * `ecms_invoice_ref`) and registers the payment against it in one step. ECMS keeps `billing_orders` (the order and its
 * current payment attempt) and writes the `billing_invoices` row as a MIRROR, directly `paid`, once Odoo reports the
 * order paid with its invoice paid.
 *
 * Every Fawry method is hosted in ECMS (card · Pay at Fawry reference · mobile wallet R2P / QR · myFawry). The card form
 * is ECMS's own: card data goes browser → ECMS API → Odoo `init_payment` → Fawry, synchronously, and is NEVER stored,
 * logged, queued, hashed, echoed or traced (docs/PCI.md). Nothing here carries a card value except the two request
 * shapes that transport it (`OdooCardInput`, `SaasCardPayRequest`).
 *
 * Four groups: 1. ECMS vocabulary of `billing_orders`; 2. the Odoo wire of v1.2 (snake_case = the JSON);
 * 3. limits, hosts and helpers; 4. the DTOs of the center's cart endpoints (API.saas.subscriptionOrders.*).
 *
 * Plain TypeScript, no zod (the SPA imports values from here); type-only imports from saas-billing.ts / commerce.ts, so
 * this module never takes part in a value import cycle.
 */
import type { L, Lang } from './i18n.js';
import type { OdooEnvironment, SaasPeriod } from './commerce.js';
import type { OdooInvoice, SaasBillingErrorCode, SaasCheckoutBlock, SaasInvoiceDto, SaasInvoiceKind } from './saas-billing.js';

/* ================================================================== 1. ECMS vocabulary (platform DB, migration 0012) */

/**
 * `platform_settings.billing.mode`: `invoice` (Phase 2: Odoo posts the invoice first, the owner pays it on Odoo's pay
 * page — the default, unchanged) or `cart` (an Odoo order, every method hosted in ECMS, the invoice created at payment).
 */
export const SAAS_BILLING_MODES = ['invoice', 'cart'] as const;
export type SaasBillingMode = (typeof SAAS_BILLING_MODES)[number];

/**
 * `billing_orders.state`:
 *  - draft             stored locally, `create_order` not confirmed yet (renewals are offered as drafts: no Odoo call)
 *  - awaiting_payment  created in Odoo (state `open`), no live attempt: the owner may start a payment
 *  - pending           a payment attempt is live in Odoo (a reference to pay, a wallet request, a 3DS challenge)
 *  - paid              Odoo reported the order paid AND its invoice paid; the mirror invoice exists (applied exactly once)
 *  - failed            Odoo refused the order for good (`order_ref_conflict`, `invoice_ref_conflict`, `invalid_return_url`)
 *  - cancelled         cancelled (by ECMS through `cancel_order`, locally before it was sent, by the env / mode switch,
 *                      or in Odoo)
 *  - expired           Odoo expired it past `expires_at` with no live attempt
 */
export const SAAS_ORDER_STATES = ['draft', 'awaiting_payment', 'pending', 'paid', 'failed', 'cancelled', 'expired'] as const;
export type SaasOrderState = (typeof SAAS_ORDER_STATES)[number];
/** At most ONE order per (environment, subscription) is in these states (billing_orders_one_live_uq). */
export const SAAS_ORDER_LIVE_STATES = ['draft', 'awaiting_payment', 'pending'] as const satisfies readonly SaasOrderState[];
/** States that free a (environment, subscription, period_start) for a new order (billing_orders_live_period_uq). */
export const SAAS_ORDER_VOID_STATES = ['cancelled', 'expired', 'failed'] as const satisfies readonly SaasOrderState[];
export const isSaasOrderState = (s: unknown): s is SaasOrderState => (SAAS_ORDER_STATES as readonly unknown[]).includes(s);
export const isSaasOrderLive = (s: SaasOrderState): boolean => (SAAS_ORDER_LIVE_STATES as readonly string[]).includes(s);

/** `billing_orders.kind`: the invoice kinds (initial, renewal, reactivation, manual). */
export type SaasOrderKind = SaasInvoiceKind;

/**
 * `billing_orders.cancel_reason` = the invoice reasons (lock, plan_change, env_switch, admin, owner, odoo), `mode_switch`
 * (billing.mode changed: cart → invoice cancels the live orders, Fawry first) and `expired` (Odoo expired it).
 */
export const SAAS_ORDER_CANCEL_REASONS = ['lock', 'plan_change', 'env_switch', 'admin', 'owner', 'odoo', 'mode_switch', 'expired'] as const;
export type SaasOrderCancelReason = (typeof SAAS_ORDER_CANCEL_REASONS)[number];

/** The four Fawry methods hosted in ECMS, in the order the checkout lists them (`billing_orders.method`). */
export const SAAS_CART_METHODS = ['card', 'pay_at_fawry', 'wallet', 'myfawry'] as const;
export type SaasCartMethod = (typeof SAAS_CART_METHODS)[number];
export const isSaasCartMethod = (s: unknown): s is SaasCartMethod => (SAAS_CART_METHODS as readonly unknown[]).includes(s);

/** Wallet flows: R2P (approve on the phone; the wallet number is sent once and never stored) or a QR to scan. */
export const SAAS_WALLET_SUBTYPES = ['r2p', 'qr'] as const;
export type SaasWalletSubtype = (typeof SAAS_WALLET_SUBTYPES)[number];

/** The ECMS order number `ORD-<year>-<6 digits>` (sequence `billing_order_no_seq`; the year of creation, Cairo). */
export const SAAS_ORDER_NUMBER_RE = /^ORD-\d{4}-\d{6,}$/;
export const saasOrderNumber = (year: number, seq: number): string => `ORD-${year}-${String(seq).padStart(6, '0')}`;

/**
 * `billing_orders.attempt.state`: `starting` is ECMS's own (the intent is stored before `init_payment` is sent; Odoo has
 * nothing yet), the others are Odoo's transaction states (`OdooOrderAttempt.state`).
 */
export const SAAS_ORDER_ATTEMPT_STATES = ['starting', 'draft', 'pending', 'done', 'cancel', 'error'] as const;
export type SaasOrderAttemptState = (typeof SAAS_ORDER_ATTEMPT_STATES)[number];

/**
 * `billing_orders.attempt` (jsonb): the CURRENT payment attempt as ECMS knows it — NEVER card data (number, expiry,
 * CVV, holder), never a wallet phone, never a QR / deep link / 3DS URL (those are answered once and not stored).
 */
export interface SaasOrderAttempt {
  /** the init_payment idempotency key `ecms-<env>-init_payment-<ref>-<n>` */
  key: string;
  /** the attempt number (`billing_orders.attempt_no`) */
  n: number;
  method: SaasCartMethod;
  state: SaasOrderAttemptState;
  /** the Fawry reference (Pay at Fawry, wallet, myFawry), null for a card */
  reference: string | null;
  /** ISO timestamp: when the reference expires */
  expires_at: string | null;
  error: OdooPaymentAttemptError | null;
  /** F1: the card was saved by 3DS but its CVV is gone: pay again with the saved card + CVV */
  needs_cvv: boolean;
  /** the saved card the attempt used or saved (Odoo `payment.token` id) */
  token_id: number | null;
  /** ISO timestamp */
  started_at: string;
}

/* ================================================================== 2. the Odoo wire of v1.2 (docs/ODOO-ECMS-API.md §16–§22) */

/** v1.2 callnames (additive; v1 / v1.1 unchanged; `schema_version` stays "1.0"). */
export const ODOO_V12_CALLS = [
  'create_order', 'get_order', 'get_orders', 'list_payment_methods', 'init_payment', 'poll_payment', 'reset_payment', 'cancel_order',
  'list_saved_cards', 'delete_saved_card',
] as const;
export type OdooV12Call = (typeof ODOO_V12_CALLS)[number];
/** The v1.2 writes (they need `idempotency_key`). `init_payment` is synchronous and never goes through the outbox. */
export const ODOO_V12_WRITE_CALLS = ['create_order', 'init_payment', 'reset_payment', 'cancel_order', 'delete_saved_card'] as const satisfies readonly OdooV12Call[];

/** `mf.ecms.billing.order.state`. */
export const ODOO_ORDER_STATES = ['open', 'pending', 'paid', 'cancelled', 'expired'] as const;
export type OdooOrderState = (typeof ODOO_ORDER_STATES)[number];

/**
 * The state of the order's current transaction (`payment.transaction.state`, `authorized` folded into `pending`). A card
 * waiting on its 3DS page is `pending` (after `redirect_3ds` the attempt and the order are pending): never rely on `draft`.
 */
export const ODOO_ATTEMPT_STATES = ['draft', 'pending', 'done', 'cancel', 'error'] as const;
export type OdooAttemptState = (typeof ODOO_ATTEMPT_STATES)[number];

/** `attempt.error`: Fawry's own text never leaves Odoo, only these fixed codes. */
export const ODOO_PAYMENT_ATTEMPT_ERRORS = [
  'declined', 'card_rejected', 'three_ds_failed', 'card_saved_needs_cvv', 'expired', 'cancelled', 'provider_error', 'unknown',
] as const;
export type OdooPaymentAttemptError = (typeof ODOO_PAYMENT_ATTEMPT_ERRORS)[number];

/**
 * `order.booking_error` (only this value, or null): Odoo booked the payment but its invoice total differs from
 * `price_gross` (ECMS never applies it). A booking that FAILED shows as `attempt.booked: false` instead (the reconcile
 * cron retries it; ECMS treats it as `unbooked`).
 */
export const ODOO_ORDER_BOOKING_ERRORS = ['amount_mismatch'] as const;
export type OdooOrderBookingError = (typeof ODOO_ORDER_BOOKING_ERRORS)[number];

/** The order's current payment attempt (§17). Never a card value, a phone, a QR or the 3DS URL. */
export interface OdooOrderAttempt {
  /** the init_payment idempotency key that started it */
  attempt_key: string;
  method: SaasCartMethod;
  state: OdooAttemptState;
  /** the Fawry reference number (Pay at Fawry, wallet, myFawry), null for a card */
  reference: string | null;
  /** ISO 8601 UTC, null when unknown or not applicable */
  expires_at: string | null;
  error: OdooPaymentAttemptError | null;
  /** F1: the card was saved through 3DS, the charge needs the saved card + its CVV */
  card_saved_needs_cvv: boolean;
  /** the saved card used or saved (`payment.token` id) */
  token_id: number | null;
  /** the done transaction was booked (invoice + payment); false while Odoo's post-processing has not run yet */
  booked: boolean;
  /** ISO 8601 UTC */
  started_at: string;
}

/** The order object of every v1.2 answer (§17). */
export interface OdooOrder {
  ecms_order_ref: string;
  /** the invoice ref ECMS chose at create_order: the invoice Odoo creates at payment carries it */
  ecms_invoice_ref: string;
  /** the Odoo record id (0 in a dry run) */
  order_id: number;
  /** ECMS's order number (`ORD-2026-000012`), sent at create_order */
  name: string;
  environment: OdooEnvironment;
  state: OdooOrderState;
  currency: string;
  /** VAT included: what the owner pays */
  price_gross: number;
  amount_untaxed: number;
  amount_tax: number;
  period: SaasPeriod;
  period_start: string;
  period_end: string;
  due_date: string;
  /** ISO 8601 UTC: the backstop after which Odoo expires an order with no live attempt */
  expires_at: string;
  /** the method of the current (or last) attempt */
  method: SaasCartMethod | null;
  /** attempts started so far */
  attempts: number;
  attempt: OdooOrderAttempt | null;
  /** ISO 8601 UTC */
  paid_at: string | null;
  /** money arrived after the order was cancelled or expired (a human decides) */
  paid_after_cancel: boolean;
  booking_error: OdooOrderBookingError | null;
  /** the v1.1 invoice object once Odoo created it (at payment), else null */
  invoice: OdooInvoice | null;
}

/** `create_order` (§18.1, write, through the ECMS outbox). */
export interface OdooCreateOrderRequest {
  idempotency_key: string;
  ecms_order_ref: string;
  ecms_invoice_ref: string;
  /** `^ORD-\d{4}-\d{6,}$` */
  order_name: string;
  customer_ref: string;
  product_code: string;
  /** each text ≤ 512 */
  description: L;
  /** VAT included, ≤ 2 decimals; Odoo's computed total must equal it (else 503 environment_not_configured) */
  price_gross: number;
  period: SaasPeriod;
  period_start: string;
  period_end: string;
  due_date: string;
  /** ISO 8601 UTC */
  expires_at: string;
  /** the ECMS result page `…/subscription/result/<order ref>`, anchored to the client's Return URL Pattern */
  return_url: string;
  lang: Lang;
}
export interface OdooCreateOrderData {
  order: OdooOrder;
  /** false = the existing order of the same ref, client, environment, customer, price and period (natural key) */
  created: boolean;
}

/** `get_order` (§18.2, read). */
export interface OdooOrderRefRequest {
  ecms_order_ref: string;
}
export interface OdooGetOrderData {
  order: OdooOrder;
}
/** `get_orders` (§18.2, read): 1–100 refs. */
export interface OdooGetOrdersRequest {
  refs: string[];
}
export interface OdooGetOrdersData {
  orders: OdooOrder[];
  /** unknown refs, and refs of another client or environment, in request order */
  missing: string[];
}

/** One entry of `list_payment_methods` (§19.1). */
export type OdooPaymentMethodInfo =
  /** `mode` is always server_side: an express_checkout provider is never a cart method (v1.2 clarification) */
  | { code: 'card'; rail: 'creditcard'; provider: string; provider_state: 'enabled' | 'test'; mode: 'server_side'; saved_cards: boolean }
  | { code: 'pay_at_fawry'; reference_hours: number }
  | { code: 'wallet'; subtypes: SaasWalletSubtype[] }
  | { code: 'myfawry' };
export interface OdooListPaymentMethodsData {
  methods: OdooPaymentMethodInfo[];
}

/** The card as init_payment carries it (§19.2). Lives only in the request body of one synchronous call. */
export interface OdooCardInput {
  /** 13–19 digits, no spaces */
  number: string;
  /** `MM` */
  expiry_month: string;
  /** `YY` */
  expiry_year: string;
  /** 3–4 digits */
  cvv: string;
  holder?: string | null;
}

interface InitBase {
  idempotency_key: string;
  ecms_order_ref: string;
}
/** `init_payment` (§19.2, write; synchronous, two-phase in Odoo, never stored by ECMS): one shape per method. */
export type OdooInitPaymentRequest =
  | (InitBase & { method: 'card'; card: OdooCardInput })
  | (InitBase & { method: 'card'; token_id: number; cvv: string })
  | (InitBase & { method: 'wallet'; wallet: { subtype: 'r2p'; phone: string } | { subtype: 'qr' } })
  | (InitBase & { method: 'pay_at_fawry' })
  | (InitBase & { method: 'myfawry' });

/** `init_payment` statuses (§19.2). */
export const ODOO_INIT_STATUSES = [
  'redirect_3ds', 'paid', 'awaiting_offline_payment', 'awaiting_wallet_approval', 'awaiting_wallet_scan', 'awaiting_myfawry',
] as const;
export type OdooInitStatus = (typeof ODOO_INIT_STATUSES)[number];
/** The reply of init_payment, by status. QR images are `data:` URIs (Odoo fetched them); `redirect_url` is Fawry's 3DS page. */
export type OdooInitPaymentData =
  | { status: 'redirect_3ds'; order: OdooOrder; redirect_url: string }
  | { status: 'paid'; order: OdooOrder }
  | { status: 'awaiting_offline_payment'; order: OdooOrder; reference: string; expires_at: string | null; amount: number }
  | { status: 'awaiting_wallet_approval'; order: OdooOrder }
  | { status: 'awaiting_wallet_scan'; order: OdooOrder; wallet_qr: string; reference: string | null }
  | { status: 'awaiting_myfawry'; order: OdooOrder; deep_link: string; qr: string | null; reference: string | null };

/** `poll_payment` (§19.3, a read with a side effect; no key). */
export interface OdooPollPaymentRequest {
  ecms_order_ref: string;
  /** answer the attempt's display again (wallet QR, myFawry deep link + QR) */
  display?: boolean;
}
export interface OdooPaymentDisplay {
  wallet_qr: string | null;
  deep_link: string | null;
  qr: string | null;
}
export interface OdooPollPaymentData {
  order: OdooOrder;
  display?: OdooPaymentDisplay | null;
}

/** `reset_payment` (§18.4, write; outbox, run now). */
export interface OdooResetPaymentRequest {
  idempotency_key: string;
  ecms_order_ref: string;
}
export interface OdooResetPaymentData {
  outcome: 'reset' | 'paid_not_reset' | 'nothing_to_reset';
  order: OdooOrder;
}

/** `cancel_order` (§18.3, write; outbox). */
export interface OdooCancelOrderRequest {
  idempotency_key: string;
  ecms_order_ref: string;
  /** ≤ 128 (the chatter): a SaasOrderCancelReason */
  reason: string;
}
export interface OdooCancelOrderData {
  outcome: 'cancelled' | 'paid_not_cancelled' | 'already_cancelled';
  order: OdooOrder;
}

/** `list_saved_cards` (§19.4, read). */
export interface OdooListSavedCardsRequest {
  customer_ref: string;
}
export interface OdooSavedCard {
  token_id: number;
  /** normalized: visa | mastercard | meeza | amex, else Fawry's brand lowercased, or null */
  brand: string | null;
  last_four: string;
  /** `•••• <last four>` */
  label: string;
}
export interface OdooListSavedCardsData {
  saved_cards: OdooSavedCard[];
}

/** `delete_saved_card` (§19.5, write, P2): archives the token locally in Odoo. */
export interface OdooDeleteSavedCardRequest {
  idempotency_key: string;
  customer_ref: string;
  token_id: number;
}
export interface OdooDeleteSavedCardData {
  deleted: true;
}

/** `get_config.cart` (§19.6, additive: absent on a v1.1 Odoo). */
export interface OdooCartConfig {
  /** the cart addon is installed and at least one cart method is set up for this environment */
  available: boolean;
  /** card data is entered in ECMS (`native`) */
  card_entry: 'native';
  saved_cards: boolean;
  methods: SaasCartMethod[];
  /** how long a Pay-at-Fawry reference stays valid */
  reference_hours: number;
  /**
   * informative: `server_side` when a card method exists, else null (an express_checkout provider is never a cart
   * method, so `methods` already is what list_payment_methods offers; readiness `cart_methods` counts `methods`)
   */
  card_mode?: 'server_side' | null;
}

/** Order event types (§21): doorbells like the invoice events; the invoice created at payment also fires `invoice.paid`. */
export const ODOO_ORDER_EVENT_TYPES = ['order.paid', 'order.pending', 'order.failed', 'order.cancelled', 'order.expired'] as const;
export type OdooOrderEventType = (typeof ODOO_ORDER_EVENT_TYPES)[number];

/**
 * The v1.2 callback / list_events data (§21): `ecms_invoice_ref` stays (for an order event it is the order's
 * pre-chosen invoice ref, F6) and `ecms_order_ref` is added on order events.
 */
export interface OdooOrderEventData {
  ecms_invoice_ref: string;
  ecms_order_ref?: string | null;
}

/**
 * The v1.2 error codes (§20; v1 / v1.1 codes unchanged). `request_in_progress`, reserved in v1.1, is now emitted by
 * init_payment / reset_payment / cancel_order while the same key is still being processed (two-phase, under 5 min).
 */
export const ODOO_CART_ERRORS = [
  'order_not_found', 'order_ref_conflict', 'order_open', 'order_paid', 'order_closed', 'payment_in_progress', 'method_unavailable',
  'invalid_card', 'payment_declined', 'token_not_found',
] as const;
export type OdooCartError = (typeof ODOO_CART_ERRORS)[number];

/** The fixed English messages of the v1.2 codes (§20). */
export const ODOO_CART_ERROR_MESSAGES: Readonly<Record<OdooCartError, string>> = {
  order_not_found: 'Order not found.',
  order_ref_conflict: 'This ecms_order_ref already exists with different data.',
  order_open: 'Another order of this customer is open.',
  order_paid: 'The order is already paid.',
  order_closed: 'The order is cancelled or expired.',
  payment_in_progress: 'A payment is in progress on this order.',
  method_unavailable: 'This payment method is not available.',
  invalid_card: 'The card details are not valid.',
  payment_declined: 'The payment was declined.',
  token_not_found: 'Saved card not found.',
};

/**
 * How ECMS treats an error answer of a v1.2 call (§20). `user` = the payer's input or the bank's decision: answered to
 * the page, never retried with the same data. Codes not listed fall back to ODOO_ERROR_ACTIONS (v1.1).
 */
export type OdooCartErrorAction = 'pause' | 'retry' | 'pull' | 'fail' | 'unavailable' | 'user';
export const ODOO_CART_ERROR_ACTIONS: Readonly<Record<string, OdooCartErrorAction>> = {
  order_not_found: 'pull', order_open: 'pull', order_paid: 'pull', order_closed: 'pull', payment_in_progress: 'pull', request_in_progress: 'pull',
  order_ref_conflict: 'fail',
  method_unavailable: 'user', invalid_card: 'user', payment_declined: 'user', token_not_found: 'user',
};

/* ================================================================== 3. limits, hosts, helpers */

export const SAAS_ORDER_LIMITS = {
  /** Odoo payment calls in flight at once per process (paymentSlot; F8: a new card's init may take 30 s + 35 s) */
  paymentSlots: 4,
  /** per-call timeouts of the Odoo client */
  initTimeoutMs: 90_000,
  resetTimeoutMs: 75_000,
  cancelTimeoutMs: 75_000,
  pollTimeoutMs: 30_000,
  /** a request waits this long for create_order (run now) before answering billing_unavailable */
  createRunNowMs: 25_000,
  /** POST …/poll: at most one live Odoo pull per order this often (the stored state is answered meanwhile) */
  pollLiveMinSec: 10,
  /** Odoo re-queries Fawry for a draft / pending tx at most this often (poll_payment) */
  odooFawryPollSec: 15,
  /** pullWatched(): orders whose payment started in the last `watchStartedHours` are pulled every `watchStartedSec`… */
  watchStartedHours: 2,
  watchStartedSec: 60,
  /** …and orders with a live reference every `watchReferenceSec` */
  watchReferenceSec: 300,
  /** a paid order whose invoice is missing or unpaid in Odoo (unbooked): pulled again after… */
  unbookedRetrySec: 60,
  /** …and alerted after */
  unbookedAlertMin: 30,
  /** a `starting` attempt older than this without an answer is settled by get_order (the result page, the sweep) */
  startingStaleSec: 120,
  /** an order Odoo expires past its due date + this many days (end of the Cairo day) with no live attempt */
  orderExpiryDays: 90,
  /** per tenant and hour: card attempts, and declined ones; beyond → 429 too_many_attempts + ops_alert billing_card_abuse */
  cardAttemptsPerHour: 10,
  declinesPerHour: 5,
  /** the nightly order reconciliation's look-back */
  reconcileLookbackDays: 35,
  getOrdersMax: 100,
} as const;

/**
 * Hosts Fawry's 3DS `redirect_url` may point to (https only). A redirect elsewhere is never followed (the API answers
 * `checking`; the web checks again before `document.location.assign`).
 */
export const FAWRY_REDIRECT_HOSTS = ['atfawry.com', '*.atfawry.com', 'atfawry.fawrystaging.com'] as const;

/**
 * Whether `url` is a Fawry 3DS page: https on a FAWRY_REDIRECT_HOSTS host. `allowLocal` (development and tests only:
 * the fake Odoo's `/__fawry/3ds/…` page) also accepts http(s) on 127.0.0.1 / localhost.
 */
export function isFawryRedirectUrl(url: string, o: { allowLocal?: boolean } = {}): boolean {
  // no URL class here (the shared package has no DOM / Node lib): scheme://host[:port] then a path, query or the end;
  // no userinfo, no whitespace or control characters, ≤ 2048
  if (typeof url !== 'string' || url.length > 2048 || /[\s\x00-\x1f\\]/.test(url)) return false;
  const m = /^(https?):\/\/([A-Za-z0-9.-]+)(?::(\d{1,5}))?(?:[/?#].*)?$/.exec(url);
  if (!m) return false;
  const scheme = m[1]!.toLowerCase();
  const host = m[2]!.toLowerCase().replace(/\.$/, '');
  const port = m[3] ?? null;
  if (o.allowLocal && (host === '127.0.0.1' || host === 'localhost')) return true;
  if (scheme !== 'https' || (port !== null && port !== '443')) return false;
  return FAWRY_REDIRECT_HOSTS.some((h) => (h.startsWith('*.') ? host.endsWith(h.slice(1)) && host.length > h.length - 1 : host === h));
}

/** myFawry deep links the web may open (scheme allowlist). */
export const MYFAWRY_DEEP_LINK_RE = /^(myfawry|fawry):\/\/[A-Za-z0-9._~:/?#@!$&'()*+,;=%-]{1,1024}$/;

/* ================================================================== 4. ECMS DTOs (API.saas.subscriptionOrders.*) */

/** The current attempt as the owner sees it (no card data, no phone, no display). */
export interface SaasOrderAttemptDto {
  n: number;
  method: SaasCartMethod;
  state: SaasOrderAttemptState;
  reference: string | null;
  /** ISO timestamp */
  expiresAt: string | null;
  error: OdooPaymentAttemptError | null;
  /** pay again with the saved card `tokenId` + its CVV (F1) */
  needsCvv: boolean;
  tokenId: number | null;
  /** ISO timestamp */
  startedAt: string;
}

/** One order as the center owner sees it. */
export interface SaasOrderDto {
  /** the uuid `billing_orders.ref` (= ecms_order_ref): the center routes and the result page use it */
  ref: string;
  /** ORD-2026-000012 */
  number: string;
  kind: SaasOrderKind;
  state: SaasOrderState;
  period: SaasPeriod;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  /** the list price VAT included (`expected_gross`) */
  amountGross: number;
  /** Odoo's split once created (null before) */
  amountUntaxed: number | null;
  amountTax: number | null;
  currency: 'EGP';
  /** the method of the current / last attempt */
  method: SaasCartMethod | null;
  attemptNo: number;
  attempt: SaasOrderAttemptDto | null;
  /** a payment may be started now: awaiting_payment, nothing live, the amount checked, billing usable */
  payable: boolean;
  /** an attempt is live (a reference not expired, a recent card / wallet attempt): «لديك عملية دفع قيد الانتظار» */
  paymentInProgress: boolean;
  /** ISO timestamps */
  expiresAt: string | null;
  paidAt: string | null;
  cancelReason: SaasOrderCancelReason | null;
  /** the mirror invoice once paid (its PDF for the owner) */
  invoice: SaasInvoiceDto | null;
  createdAt: string;
}

/** A payment method offered on the checkout (from list_payment_methods; the order of SAAS_CART_METHODS). */
export interface SaasCartMethodOption {
  code: SaasCartMethod;
  /** card: saved cards can be used / are saved (F2: every successful card is saved) */
  savedCards?: boolean;
  /** pay_at_fawry: how long a reference stays valid */
  referenceHours?: number;
  /** wallet: the flows offered */
  walletSubtypes?: SaasWalletSubtype[];
}

/** The attempt's display, answered again by `poll` for the wallet / myFawry pages (never stored by ECMS). */
export interface SaasPayDisplay {
  walletQr: string | null;
  deepLink: string | null;
  qr: string | null;
}

/**
 * POST API.saas.subscriptionOrders.create / GET order(ref) / POST poll(ref) / POST reset(ref): the order, the methods
 * Odoo offers for it, and (poll with a live wallet / myFawry attempt) the display again.
 */
export interface SaasOrderView {
  environment: OdooEnvironment;
  order: SaasOrderDto;
  methods: SaasCartMethodOption[];
  display: SaasPayDisplay | null;
}

/** POST API.saas.subscriptionOrders.create */
export interface SaasCreateOrderRequest {
  period: SaasPeriod;
}

/**
 * The answer of every `pay/*` route: what the page does next.
 *  - redirect_3ds     top-level navigation to Fawry's 3DS page (an allowlisted https host)
 *  - paid             done (the result page reloads the boot)
 *  - reference        show the Pay-at-Fawry reference with its expiry
 *  - wallet_approval  «افتح تطبيق المحفظة ووافق على طلب الدفع»
 *  - wallet_scan      show the wallet QR (a `data:` URI)
 *  - myfawry          open the deep link / show the QR
 *  - checking         the answer did not come in time (or the same request is still running): the result page settles it
 */
export type SaasPayStep =
  | { step: 'redirect_3ds'; order: SaasOrderDto; redirectUrl: string }
  | { step: 'paid'; order: SaasOrderDto }
  | { step: 'reference'; order: SaasOrderDto; reference: string; expiresAt: string | null; amount: number }
  | { step: 'wallet_approval'; order: SaasOrderDto }
  | { step: 'wallet_scan'; order: SaasOrderDto; walletQr: string; reference: string | null }
  | { step: 'myfawry'; order: SaasOrderDto; deepLink: string; qr: string | null; reference: string | null }
  | { step: 'checking'; order: SaasOrderDto };
export type SaasPayStepKind = SaasPayStep['step'];

/**
 * POST API.saas.subscriptionOrders.payCard(ref): a new card, or a saved card with its CVV. The ONLY ECMS request that
 * carries card data: its own 4 KB JSON parser keeps no raw body, the route is no-store, and nothing of it is stored,
 * logged, queued or echoed (docs/PCI.md).
 */
export type SaasCardPayRequest =
  | { card: { number: string; expMonth: string; expYear: string; cvv: string; holder?: string | null } }
  | { tokenId: number; cvv: string };

/** POST API.saas.subscriptionOrders.payWallet(ref): R2P needs the wallet's mobile number (sent once, never stored). */
export interface SaasWalletPayRequest {
  subtype: SaasWalletSubtype;
  phone?: string | null;
}

/** GET API.saas.subscriptionOrders.savedCards(ref) */
export interface SaasSavedCardDto {
  tokenId: number;
  brand: string | null;
  lastFour: string;
  label: string;
}
export interface SaasSavedCardsResponse {
  savedCards: SaasSavedCardDto[];
}

/** `SaasCenterBillingView.cart` in cart mode (null in invoice mode). */
export interface SaasCartView {
  /** «الاستمرار إلى الدفع» is offered */
  available: boolean;
  /** the first reason it is not, null when available */
  blockedBy: SaasCheckoutBlock | null;
  /** get_config.cart.methods (empty while unknown) */
  methods: SaasCartMethod[];
}

/**
 * `ApiError.code` values the cart endpoints add (web i18n: errors.<code>); they are also in SAAS_BILLING_ERROR_CODES.
 * The fixed texts never carry input (docs/PCI.md): the card errors name the field, never its value.
 */
export const SAAS_PAY_ERRORS = [
  'order_not_found', 'order_not_payable', 'order_state_conflict', 'payment_in_progress', 'method_unavailable', 'card_invalid', 'card_number',
  'card_expiry', 'card_cvv', 'wallet_phone', 'token_not_found', 'payment_declined', 'too_many_attempts', 'cart_mode_off',
] as const satisfies readonly SaasBillingErrorCode[];
export type SaasPayError = (typeof SAAS_PAY_ERRORS)[number];
