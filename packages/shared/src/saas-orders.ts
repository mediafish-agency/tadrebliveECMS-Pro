/**
 * «الدفع عبر سلة Odoo» — cart payments (docs/CART-PAYMENTS-PLAN.md; the wire contract docs/ODOO-ECMS-API.md v1.2
 * §16–§22 and v1.3 §23; platform migration 0012_billing_orders). Step-0 shared contract (C0): the API (commerce/billing/
 * orders/**, commerce/odoo/**) and the web (features/subscription/cart/**, features/admin/billing/**) implement behind it.
 *
 * In cart mode (`platform_settings.billing.mode = 'cart'`) a center pays through an Odoo ORDER: no invoice exists in
 * Odoo before the money arrives; when Fawry confirms it, Odoo creates the tax invoice (under the order's pre-chosen
 * `ecms_invoice_ref`) and registers the payment against it in one step. ECMS keeps `billing_orders` (the order and its
 * current payment attempt) and writes the `billing_invoices` row as a MIRROR, directly `paid`, once Odoo reports the
 * order paid with its invoice paid.
 *
 * Every Fawry method is started from ECMS (card · Pay at Fawry reference · mobile wallet R2P / QR · myFawry). The card
 * (v1.3, owner decision 2026-10-20): **neither ECMS nor Odoo ever receives a card number, expiry or CVV.** The card is
 * typed only on Fawry's Web Client Card Tokenization plugin page (a top-level navigation started by
 * `start_card_tokenization`); Odoo keeps Fawry's token, the last four digits and the brand; ECMS pays with a saved card's
 * Odoo token id only (`init_payment` `{method: 'card', token_id}`, no CVV, 3DS on). Nothing here carries a card value.
 *
 * Four groups: 1. ECMS vocabulary of `billing_orders`; 2. the Odoo wire of v1.2 / v1.3 (snake_case = the JSON);
 * 3. limits, hosts and helpers; 4. the DTOs of the center's cart endpoints (API.saas.subscriptionOrders.*).
 *
 * Plain TypeScript, no zod (the SPA imports values from here); type-only imports from saas-billing.ts / commerce.ts, so
 * this module never takes part in a value import cycle.
 */
import type { L, Lang } from './i18n.js';
import type { OdooEnvironment, SaasPeriod } from './commerce.js';
import type { OdooInvoice, SaasBillingErrorCode, SaasCheckoutBlock, SaasInvoiceDto, SaasInvoiceKind } from './saas-billing.js';
import type { SaasLineDto } from './saas-plans.js';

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
 * Phase 10 (platform migration 0018; saas-plans.ts): the kind `change` — an upgrade and / or packs bought mid-period,
 * its period [today, current period end] (the days charged), its lines prorated; it never extends the period (B1's
 * applyPaid applies the plan / packs at once instead). Excluded from the per-period uniqueness of orders
 * (billing_orders_live_period_uq: `… and kind <> 'change'`). The lists stay narrow at step 0 (every Record and i18n over
 * them compiles untouched); B1 widens SAAS_INVOICE_KINDS / SaasInvoiceKind in its merge with their labels.
 */
export const SAAS_ORDER_KINDS_P10 = ['initial', 'renewal', 'reactivation', 'manual', 'change'] as const;
export type SaasAnyOrderKind = (typeof SAAS_ORDER_KINDS_P10)[number];
/**
 * Phase 10's cancel reason `repriced`: an unpaid `change` order whose day is over (its proration was for that day) is
 * voided by the sweep — a new quote is made the next day. B1 widens SAAS_ORDER_CANCEL_REASONS in its merge.
 */
export const SAAS_ORDER_CANCEL_REASONS_P10 = ['lock', 'plan_change', 'env_switch', 'admin', 'owner', 'odoo', 'mode_switch', 'expired', 'repriced'] as const;
export type SaasAnyOrderCancelReason = (typeof SAAS_ORDER_CANCEL_REASONS_P10)[number];

/**
 * `billing_orders.cancel_reason` = the invoice reasons (lock, plan_change, env_switch, admin, owner, odoo), `mode_switch`
 * (billing.mode changed: cart → invoice cancels the live orders, Fawry first) and `expired` (Odoo expired it). Not the
 * invoice-only `missing_in_odoo` (the console's «إغلاق محليًا» of an invoice Odoo no longer has).
 */
/** Phase 10 (B1's merge): + `repriced` — an unpaid `change` order voided after its Cairo day (SAAS_ORDER_CANCEL_REASONS_P10). */
export const SAAS_ORDER_CANCEL_REASONS = ['lock', 'plan_change', 'env_switch', 'admin', 'owner', 'odoo', 'mode_switch', 'expired', 'repriced'] as const;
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
 * CVV, holder), never a wallet phone, never a QR / deep link / 3DS URL (those are answered once and not stored). Rows
 * written before v1.3 may still carry a `needs_cvv: false` key; nothing reads it.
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
  /** the saved card the attempt charged (Odoo `payment.token` id) */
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

/**
 * v1.3 callnames (§23, additive; `mf_ecms_billing_cart` 19.0.1.1.0): `start_card_tokenization` opens a one-time session
 * of Fawry's card tokenization plugin. Synchronous, no idempotency key (its only side effect is that session).
 */
export const ODOO_V13_CALLS = ['start_card_tokenization'] as const;
export type OdooV13Call = (typeof ODOO_V13_CALLS)[number];

/** `mf.ecms.billing.order.state`. */
export const ODOO_ORDER_STATES = ['open', 'pending', 'paid', 'cancelled', 'expired'] as const;
export type OdooOrderState = (typeof ODOO_ORDER_STATES)[number];

/**
 * The state of the order's current transaction (`payment.transaction.state`, `authorized` folded into `pending`). A card
 * waiting on its 3DS page is `pending` (after `redirect_3ds` the attempt and the order are pending): never rely on `draft`.
 */
export const ODOO_ATTEMPT_STATES = ['draft', 'pending', 'done', 'cancel', 'error'] as const;
export type OdooAttemptState = (typeof ODOO_ATTEMPT_STATES)[number];

/**
 * `attempt.error`: Fawry's own text never leaves Odoo, only these fixed codes. `card_saved_needs_cvv` (v1.2's F1) can no
 * longer happen since v1.3 (a saved token is charged without a CVV); it stays in the list for wire compatibility.
 */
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
  /** v1.2's F1; always false since v1.3 (kept on the wire for compatibility, ECMS ignores it) */
  card_saved_needs_cvv: boolean;
  /** the saved card the attempt charged (`payment.token` id) */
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
  /** v1.4: the order's lines (absent from a v1.3 Odoo: one line of the order's product at `price_gross`) */
  lines?: OdooOrderLine[];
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
/**
 * v1.4 (docs/ODOO-ECMS-API.md §24): one line of a `create_order` with `lines[]` — a product of the environment's company,
 * an integer quantity and the gross price PER UNIT (VAT included, ≤ 2 decimals); the line total is
 * round(price_unit_gross × quantity, 2) and Σ line totals must equal `price_gross` exactly.
 */
export interface OdooOrderLineRequest {
  product_code: string;
  /** each text ≤ 512 */
  description: L;
  /** 1–100 */
  quantity: number;
  price_unit_gross: number;
}
/**
 * `create_order` v1.4: the v1.3 request WITHOUT `product_code` and WITH `lines` (1–10). Sent only when
 * `get_config.cart.lines` is true; a v1.3 Odoo refuses it (`400 invalid_field` `product_code`), never books it as one line.
 */
export type OdooCreateOrderLinesRequest = Omit<OdooCreateOrderRequest, 'product_code'> & { lines: OdooOrderLineRequest[] };
/** Either shape (v1.3 one product, v1.4 lines). */
export type OdooAnyCreateOrderRequest = OdooCreateOrderRequest | OdooCreateOrderLinesRequest;
/** v1.4: a line of the order object (`order.lines`, always present from a v1.4 Odoo; a v1.3 order reads as one line). */
export interface OdooOrderLine {
  product_code: string;
  description: L;
  quantity: number;
  price_unit_gross: number;
  /** round(price_unit_gross × quantity, 2) */
  amount_gross: number;
  /** Odoo's split of the line (price included, rounded per line) */
  amount_untaxed: number;
  amount_tax: number;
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

interface InitBase {
  idempotency_key: string;
  ecms_order_ref: string;
}
/**
 * `init_payment` (§19.2 + §23.3, write; synchronous, two-phase in Odoo, never stored by ECMS): one shape per method. A
 * card is ONLY a saved card's token id (v1.3): Odoo answers `400 card_data_not_accepted` to a `card` or `cvv` key.
 */
export type OdooInitPaymentRequest =
  | (InitBase & { method: 'card'; token_id: number })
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

/** `list_saved_cards` (§19.4, read): the cards added through Fawry's plugin (§23) are listed too. */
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

/** `start_card_tokenization` (§23.1, v1.3; synchronous, no key): a one-time session of Fawry's card plugin. */
export interface OdooStartCardTokenizationRequest {
  ecms_order_ref: string;
  /**
   * ECMS's card page of the order (`https://<center host>/admin/subscription/pay/<order ref>/card`), anchored to the
   * client's Return URL Pattern: Odoo's return controller 303s there with SAAS_CARD_RETURN's query
   */
  return_url: string;
  /** the plugin page's language */
  lang: Lang;
}
export interface OdooStartCardTokenizationData {
  /**
   * Fawry's plugin page (`https://www.atfawry.com/atfawry/plugin/card-token?accNo=…&customerProfileId=…&returnUrl=…&locale=…`;
   * staging `https://atfawry.fawrystaging.com/atfawry/plugin/card-token…`), opened as a top-level navigation
   */
  plugin_url: string;
  /** ISO 8601 UTC: the session's end (now + 15 min) */
  expires_at: string;
}

/** `get_config.cart.card_entry`: `native` (v1.2, no longer supported by ECMS) or `fawry_plugin` (v1.3). */
export const ODOO_CARD_ENTRIES = ['native', 'fawry_plugin'] as const;
export type OdooCardEntry = (typeof ODOO_CARD_ENTRIES)[number];
/**
 * `card_entry` as ECMS reads it: one of ODOO_CARD_ENTRIES, or `unknown` for any other value (never coerced to a
 * supported one). ECMS offers the card ONLY for `fawry_plugin`.
 */
export type OdooCardEntryRead = OdooCardEntry | 'unknown';
/** Whether Odoo's card entry lets ECMS offer the card (v1.3: only Fawry's plugin). */
export const cardEntryOffersCard = (e: OdooCardEntryRead | null | undefined): boolean => e === 'fawry_plugin';

/** `get_config.cart` (§19.6 + §23.4, additive: absent on a v1.1 Odoo). */
export interface OdooCartConfig {
  /** the cart addon is installed and at least one cart method is set up for this environment */
  available: boolean;
  /**
   * where a card is typed: `fawry_plugin` (v1.3: Fawry's tokenization plugin page; ECMS pays saved tokens only). A v1.2
   * Odoo answers `native` (the card typed in ECMS): ECMS no longer offers the card against it; any other value is read
   * as `unknown` (OdooCardEntryRead) and offers no card either
   */
  card_entry: OdooCardEntryRead;
  saved_cards: boolean;
  methods: SaasCartMethod[];
  /** how long a Pay-at-Fawry reference stays valid */
  reference_hours: number;
  /**
   * informative: `server_side` when the client's card methods are Server Side, `express_checkout` when one is not (v1.3,
   * O2: then the card is not offered), null without a card method (an express_checkout provider is never a cart method,
   * so `methods` already is what list_payment_methods offers; readiness `cart_methods` counts `methods`)
   */
  card_mode?: 'server_side' | 'express_checkout' | null;
  /**
   * v1.4 (§24.4): `create_order` takes `lines[]` (ECMS offers packs and mid-period changes only then; absent / false =
   * a v1.3 Odoo: one product per order — a plan alone)
   */
  lines?: boolean;
  /** v1.4: the most lines one order takes (10) */
  max_lines?: number;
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
  // v1.3 (§23.3): init_payment with a card field (card, cvv, cvc, pan, card_number, number, expiry*), any method,
  // refused before anything else (the idempotency key included)
  'card_data_not_accepted',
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
  card_data_not_accepted: 'Card data is not accepted: the card is added on Fawry\'s page.',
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
  // ECMS never sends card data: answered as a fault of the payment path, never retried
  card_data_not_accepted: 'user',
};

/* ================================================================== 3. limits, hosts, helpers */

export const SAAS_ORDER_LIMITS = {
  /** Odoo payment calls in flight at once per process (paymentSlot; F8: an init_payment may wait on Fawry for a minute) */
  paymentSlots: 4,
  /** per-call timeouts of the Odoo client */
  initTimeoutMs: 90_000,
  /** start_card_tokenization (v1.3): Odoo builds the plugin URL and its session, no Fawry call */
  cardTokenizationTimeoutMs: 20_000,
  /** how long a card plugin session stays open (Odoo's `expires_at` = now + this) */
  cardSessionMin: 15,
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
 * Hosts Fawry's 3DS `redirect_url` and its card plugin page (`plugin_url`, v1.3) may point to (https only). A redirect
 * elsewhere is never followed (the API answers `checking` / refuses the plugin URL; the web checks again before
 * `document.location.assign`). Also the only Fawry knowledge ECMS holds: every server call to Fawry is Odoo's.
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

/** The path of Fawry's Web Client Card Tokenization plugin page (staging and production; §23.1). */
export const FAWRY_PLUGIN_PATH = '/atfawry/plugin/card-token';

/**
 * Whether `url` is Fawry's card plugin page: what isFawryRedirectUrl accepts (https on a FAWRY_REDIRECT_HOSTS host;
 * `allowLocal` = the fake's loopback page in development and tests) AND exactly the path FAWRY_PLUGIN_PATH (a query
 * may follow, never a fragment). The API checks Odoo's `plugin_url` with it; the web again before
 * `location.assign`.
 */
export function isFawryPluginUrl(url: string, o: { allowLocal?: boolean } = {}): boolean {
  if (!isFawryRedirectUrl(url, o)) return false;
  const m = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(\/[^?#]*)(\?[^#]*)?$/.exec(url);
  return !!m && m[1] === FAWRY_PLUGIN_PATH;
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
  /** the saved card the attempt charged */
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
  /** Phase 10: the order's lines (an order of an earlier release: its one plan line, saasLegacyPlanLine) */
  lines?: SaasLineDto[];
  /** Phase 10: the plan the order bills (its plan line's plan; a `change` order: the plan after the change) */
  planCode?: string;
}

/** A payment method offered on the checkout (from list_payment_methods; the order of SAAS_CART_METHODS). */
export interface SaasCartMethodOption {
  code: SaasCartMethod;
  /** card: saved cards can be used (v1.3: a card is added on Fawry's plugin page, then paid by its token) */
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

/**
 * POST API.saas.subscriptionOrders.create — a new period (a trial's first, a reactivation, a renewal paid from the page).
 * Phase 10 (optional, so a page of the previous release still works): `planCode` (absent = the plan in force; a trial =
 * the Learning plan) and `addons` (the WHOLE pack quantities for the period; absent = none for a new period, those in
 * force for a renewal). Packs need `get_config.cart.lines` (else 409 lines_unsupported).
 */
export interface SaasCreateOrderRequest {
  period: SaasPeriod;
  planCode?: string;
  addons?: Record<string, number>;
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
 * POST API.saas.subscriptionOrders.payCard(ref): a SAVED card by its Odoo token id — nothing else (v1.3). A body with any
 * card-like key (`card`, `number`, `pan`, `cvv`, `expiry*`, any case, at any depth) is refused `400
 * card_data_not_accepted` and nothing of it is logged; the route keeps its own small parser with no raw body
 * (docs/PCI.md).
 */
export interface SaasCardPayRequest {
  tokenId: number;
}

/**
 * POST API.saas.subscriptionOrders.addCard(ref) `{}` → SaasCardAddResponse: Odoo's `start_card_tokenization` (the
 * order created in Odoo first while it is a draft); the page then opens `pluginUrl` as a TOP-LEVEL navigation (never a
 * frame). `pluginUrl` is https on a FAWRY_REDIRECT_HOSTS host with the path FAWRY_PLUGIN_PATH (isFawryPluginUrl).
 */
export interface SaasCardAddResponse {
  pluginUrl: string;
  /** ISO timestamp: the plugin session's end */
  expiresAt: string;
}

/**
 * The query Odoo's card return controller (§23.2) puts on ECMS's card page after Fawry's plugin:
 * `?card=added&token_id=<payment.token id>` or `?card=failed&reason=<SAAS_CARD_RETURN_REASONS>`. Nothing of Fawry's
 * (its token, the first six digits, its texts) is ever on it. The page reads it once and removes it (replaceState).
 */
export const SAAS_CARD_RETURN_REASONS = ['declined', 'cancelled', 'unverified', 'provider_error', 'session_expired'] as const;
export type SaasCardReturnReason = (typeof SAAS_CARD_RETURN_REASONS)[number];
export type SaasCardReturnQuery = { card: 'added'; token_id: string } | { card: 'failed'; reason: SaasCardReturnReason };
/** The return as the page understands it (an unknown reason reads as `unknown`); null = no return query. */
export type SaasCardReturn = { kind: 'added'; tokenId: number } | { kind: 'failed'; reason: SaasCardReturnReason | 'unknown' };

/** The card return of a query (`get` = URLSearchParams.get / ParamMap.get); null when there is none or it is malformed. */
export function parseCardReturn(get: (key: string) => string | null): SaasCardReturn | null {
  const card = get('card');
  if (card === 'added') {
    const t = get('token_id') ?? '';
    return /^[1-9][0-9]{0,9}$/.test(t) && Number(t) <= 2_147_483_647 ? { kind: 'added', tokenId: Number(t) } : null;
  }
  if (card === 'failed') {
    const r = get('reason') ?? '';
    return { kind: 'failed', reason: (SAAS_CARD_RETURN_REASONS as readonly string[]).includes(r) ? (r as SaasCardReturnReason) : 'unknown' };
  }
  return null;
}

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
  /**
   * Odoo's card entry as last read (get_config.cart; null = not read yet). The card is in `methods` only for
   * `fawry_plugin` (v1.3: typed on Fawry's plugin page); `native` (a v1.2 cart addon) or `unknown` = no card offered
   */
  cardEntry: OdooCardEntryRead | null;
}

/**
 * `ApiError.code` values the cart endpoints add (web i18n: errors.<code>); they are also in SAAS_BILLING_ERROR_CODES.
 * The fixed texts never carry input (docs/PCI.md). `card_invalid` = an unreadable card request (not `{tokenId}`);
 * `card_data_not_accepted` = a request that carried card data (v1.3: ECMS never takes any).
 */
export const SAAS_PAY_ERRORS = [
  'order_not_found', 'order_not_payable', 'order_state_conflict', 'payment_in_progress', 'method_unavailable', 'card_invalid',
  'card_data_not_accepted', 'wallet_phone', 'token_not_found', 'payment_declined', 'too_many_attempts', 'cart_mode_off',
] as const satisfies readonly SaasBillingErrorCode[];
export type SaasPayError = (typeof SAAS_PAY_ERRORS)[number];
