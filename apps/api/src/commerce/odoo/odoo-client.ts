/**
 * Typed client of the ECMS ↔ Odoo billing channel (docs/ODOO-ECMS-API.md v1 + v1.1; JSON-RPC over HTTPS, addon
 * `mf_ecms_billing_api` + `mf_ecms_billing_otp`). COPIED from modules/lms/lms-client.ts, not refactored, so the live
 * LMS integration stays untouched (docs/SAAS-DESIGN.md §3.6).
 *
 *   POST {ODOO_API_URL}  {jsonrpc:'2.0', id, method:'call', params:{publickey, callname, environment, data}}
 *   Authorization: Bearer <secret>
 *
 * The transport answers HTTP 200 with the envelope `{code, status, error, message, data, environment, schema_version,
 * replayed, dry_run}`; the business outcome is `code` + `error` (OdooCallResult.outcome). Only transport failures throw
 * OdooTransportError: timeout / network / redirect / http (≠ 200) / size (body over 2 MB) / json / envelope / rpc /
 * aborted. For a write `inDoubt` is true (Odoo may have acted): the caller resends the SAME idempotency key —
 * **including a JSON-RPC `error`** (unlike the LMS: Odoo answers one when its serialization-retry loop gives up after
 * the call may have acted, §1).
 *
 * Safety: the URL comes only from env ODOO_API_URL (https in production, config/env.ts), `redirect: 'error'`, a 2 MB
 * response cap, timeouts (15 s reads, 45 s writes; the cart's own per call, SAAS_ORDER_LIMITS: init_payment 90 s,
 * reset_payment / cancel_order 75 s, poll_payment 30 s, v1.3's start_card_tokenization 20 s). The secret lives in a
 * WeakMap and only in the header object of one call; it is never logged, serialized or put in an error. `send_otp`
 * carries the code and `init_payment` a wallet phone (never card data since v1.3: a card is a saved token id): the
 * client never logs `data` (onCall gets the callname, code, ms and op key only), never keeps the request body after the
 * call, and never puts it in an error (docs/PCI.md).
 */
import { inspect } from 'node:util';
import { z } from 'zod';
import {
  ODOO_BILLING_WRITE_CALLS, ODOO_CARD_ENTRIES, ODOO_ENVIRONMENTS, ODOO_MOVE_STATES, ODOO_PAYMENT_STATES, ODOO_PHASE2_CALLS, ODOO_V12_CALLS,
  ODOO_V12_WRITE_CALLS, ODOO_V13_CALLS,
  SAAS_INVOICE_REF_RE, SAAS_PAYMENT_METHODS,
  type Lang, type OdooCancelInvoiceData, type OdooCancelPendingReferenceData, type OdooCreateInvoiceData, type OdooCreditInvoiceData,
  type OdooEnvironment, type OdooGetConfigData, type OdooGetInvoicesData, type OdooInvoice, type OdooPhase2Call,
  type OdooRefreshPayLinkData, type OdooSendNotificationData, type OdooUpsertCustomerData, type OdooUpsertProductData, type OtpChannel, type OtpPrefer,
  type SaasPaymentMethod,
  ODOO_ATTEMPT_STATES, ODOO_ORDER_STATES, ODOO_PAYMENT_ATTEMPT_ERRORS, SAAS_CART_METHODS, SAAS_ORDER_LIMITS,
  type OdooCancelOrderData, type OdooCartConfig, type OdooCreateOrderData, type OdooGetOrderData, type OdooGetOrdersData, type OdooListPaymentMethodsData,
  type OdooListSavedCardsData, type OdooOrder, type OdooOrderAttempt, type OdooPollPaymentData, type OdooResetPaymentData, type OdooV12Call,
  type OdooStartCardTokenizationData, type OdooStartCardTokenizationRequest, type OdooCardEntryRead, cardEntryOffersCard,
} from '@ecms/shared';
import { env } from '../../config/env.js';

/** Phase 1 callnames, then the Phase 2 (v1.1) billing ones, then the cart's (v1.2 §16–§22, v1.3 §23 of docs/ODOO-ECMS-API.md). */
export const ODOO_CALLS = ['ping', 'send_otp', ...ODOO_PHASE2_CALLS, ...ODOO_V12_CALLS, ...ODOO_V13_CALLS] as const;
export type OdooCallName = (typeof ODOO_CALLS)[number];
/** The writes: they carry `idempotency_key`, and a transport failure leaves them in doubt. */
export const ODOO_WRITE_CALLS: ReadonlySet<OdooCallName> = new Set<OdooCallName>(['send_otp', ...ODOO_BILLING_WRITE_CALLS, ...ODOO_V12_WRITE_CALLS]);

export const ODOO_KEY_RE = /^pk_ecms_[0-9a-f]{32}$/;
/** `pk_ecms_ab12…` → `pk_ecms_ab12…` (never the whole key in logs or answers) */
export const odooPublicKeyHint = (k: string | null | undefined): string | null => (k ? `${k.slice(0, 12)}…` : null);

export interface OdooCredentials {
  publicKey: string;
  secret: string;
  environment: OdooEnvironment;
}

/** One line per call: never the phone, the code, the SMS text, keys or the secret. */
export interface OdooCallLog {
  callname: OdooCallName;
  /** envelope code, or null on a transport failure */
  code: number | null;
  /** envelope `error`, or the transport kind */
  error: string | null;
  ms: number;
  replayed: boolean;
  dryRun: boolean;
  outcome: 'ok' | 'error' | 'transport';
  /** the idempotency key of a write (not a secret: `otp:<challengeId>:<n>`) */
  opKey: string | null;
}

export interface OdooClientOptions {
  url?: string;
  fetch?: typeof globalThis.fetch;
  readTimeoutMs?: number;
  writeTimeoutMs?: number;
  /** per-call timeouts (the cart's: SAAS_ORDER_LIMITS); a call not listed takes the read / write one */
  callTimeoutsMs?: Partial<Record<OdooCallName, number>>;
  maxBytes?: number;
  signal?: AbortSignal;
  onCall?: (log: OdooCallLog) => void;
}

export type OdooTransportKind = 'timeout' | 'network' | 'redirect' | 'http' | 'size' | 'json' | 'envelope' | 'rpc' | 'aborted';

export class OdooTransportError extends Error {
  constructor(
    readonly kind: OdooTransportKind,
    readonly callname: OdooCallName,
    /** a write that may have been applied: resend with the same key */
    readonly inDoubt: boolean,
    readonly httpStatus: number | null = null,
  ) {
    super(`Odoo ${callname}: ${kind}${httpStatus ? ` (HTTP ${httpStatus})` : ''}`);
    this.name = 'OdooTransportError';
  }

  toJSON(): Record<string, unknown> {
    return { name: this.name, kind: this.kind, callname: this.callname, inDoubt: this.inDoubt, httpStatus: this.httpStatus };
  }
}

/* ------------------------------------------------------------------ wire schemas */

const int = z.number().int();

const EnvelopeSchema = z.object({
  code: int,
  status: z.string(),
  error: z.string().nullish().transform((v) => v ?? null),
  message: z.string().nullish(),
  data: z.record(z.string(), z.unknown()).nullish().transform((v) => v ?? {}),
  environment: z.string().nullish(),
  schema_version: z.string().nullish(),
  replayed: z.boolean().optional(),
  dry_run: z.boolean().optional(),
});
export type OdooEnvelope = z.infer<typeof EnvelopeSchema>;

const RpcSchema = z.object({
  jsonrpc: z.literal('2.0').optional(),
  id: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});

const named = z.object({ id: int, name: z.string() });

/** `ping` data (§8). */
const PingSchema = z.object({
  environment: z.string().nullish(),
  company: named.extend({ vat: z.string().nullish().transform((v) => v ?? null) }).nullish().transform((v) => v ?? null),
  currency: z.string().nullish().transform((v) => v ?? null),
  journal_ok: z.boolean().default(false),
  journal: named.extend({ code: z.string() }).nullish().transform((v) => v ?? null),
  tax: named.extend({ amount: z.number(), price_include: z.boolean() }).nullish().transform((v) => v ?? null),
  tax_ok: z.boolean().default(false),
  outstanding_account_ok: z.boolean().default(false),
  portal_payment_enabled: z.boolean().default(false),
  providers: z.array(z.object({ code: z.string(), name: z.string(), state: z.enum(['disabled', 'enabled', 'test']) })).default([]),
  otp: z.object({ installed: z.boolean(), sms: z.boolean(), whatsapp_ar: z.boolean(), whatsapp_en: z.boolean() })
    .default({ installed: false, sms: false, whatsapp_ar: false, whatsapp_en: false }),
  schema_version: z.string().nullish().transform((v) => v ?? null),
  server_time: z.string().nullish().transform((v) => v ?? null),
});
export type OdooPingData = z.infer<typeof PingSchema>;

/** `send_otp` data (§9). */
const SendOtpSchema = z.object({
  sent: z.boolean(),
  channel: z.enum(['sms', 'whatsapp']).nullish().transform((v): OtpChannel | null => v ?? null),
  reason_code: z.string().nullish().transform((v) => v ?? null),
});
export type OdooSendOtpData = z.infer<typeof SendOtpSchema>;

/* ------------------------------------------------------------------ v1.1 wire schemas (§10), typed against @ecms/shared */

/** a nullable field the server may leave out: absent / null → null */
const nul = <S extends z.ZodType>(s: S) => s.nullish().transform((v): z.infer<S> | null => (v ?? null) as z.infer<S> | null);
const money = z.number().refine(Number.isFinite);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const invoiceRef = z.string().regex(SAAS_INVOICE_REF_RE);
const environmentSchema = z.enum(ODOO_ENVIRONMENTS);
/**
 * An ECMS payment method code (§10.1). The set is closed by the contract ("anything else → other"); a code this
 * client does not know is read as `other` rather than failing a pull that carries a payment.
 */
const methodSchema = z.enum(SAAS_PAYMENT_METHODS).catch('other' as SaasPaymentMethod);
const companySchema = named.extend({ vat: nul(z.string()) });

/**
 * v1.2 (§19.6) / v1.3 (§23.4): the cart's availability; an unknown method code is dropped (never a method ECMS would
 * offer). The card is a method ECMS offers only against a v1.3 Odoo (`card_entry: fawry_plugin`): a v1.2 Odoo's
 * `native` card (typed in ECMS) — or any `card_entry` this client does not know, read as `unknown`, never as a
 * supported value — is left out of `methods` (ECMS no longer takes card data).
 */
const CartConfigSchema = z.object({
  available: z.boolean(),
  card_entry: z.unknown().transform((v): OdooCardEntryRead => ((ODOO_CARD_ENTRIES as readonly unknown[]).includes(v) ? (v as OdooCardEntryRead) : 'unknown')),
  saved_cards: z.boolean().default(false),
  methods: z.array(z.string()).default([]).transform((l) => l.filter((m): m is (typeof SAAS_CART_METHODS)[number] => (SAAS_CART_METHODS as readonly string[]).includes(m))),
  reference_hours: z.number().default(48),
  card_mode: z.enum(['server_side', 'express_checkout']).nullish().catch(null).transform((v) => v ?? null),
  // v1.4 (§24.4): create_order takes lines[] only when this is true (absent / malformed = a v1.3 cart addon: false)
  lines: z.boolean().nullish().catch(null).transform((v) => (v === true ? true : undefined)),
  max_lines: z.number().int().min(1).max(100).nullish().catch(null).transform((v) => v ?? undefined),
}).transform((c): OdooCartConfig => (cardEntryOffersCard(c.card_entry) ? c : { ...c, methods: c.methods.filter((m) => m !== 'card'), saved_cards: false })) satisfies z.ZodType<OdooCartConfig>;

const GetConfigSchema = z.object({
  environment: environmentSchema,
  company: nul(companySchema),
  currency: z.string(),
  journal: nul(named.extend({ code: z.string() })),
  tax: nul(named.extend({ amount: z.number(), price_include: z.boolean() })),
  pay_page_base_url: nul(z.string()),
  portal_payment_enabled: z.boolean(),
  payment_methods: z.array(z.object({ code: methodSchema, provider: z.string(), provider_state: z.enum(['enabled', 'test']) })).default([]),
  // v1.2: absent on a v1.1 Odoo; a malformed one reads as absent (the cart is then unavailable, never a failed config)
  cart: CartConfigSchema.nullish().catch(null).transform((v) => v ?? null),
}) satisfies z.ZodType<OdooGetConfigData>;

const UpsertCustomerSchema = z.object({ partner_id: int, created: z.boolean() }) satisfies z.ZodType<OdooUpsertCustomerData>;
const UpsertProductSchema = z.object({ product_id: int, created: z.boolean() }) satisfies z.ZodType<OdooUpsertProductData>;

const CreateInvoiceSchema = z.object({
  move_id: int,
  name: z.string(),
  ecms_invoice_ref: invoiceRef,
  state: z.enum(ODOO_MOVE_STATES),
  currency: z.string(),
  amount_total: money,
  amount_untaxed: money,
  amount_tax: money,
  amount_residual: money,
  payment_state: z.enum(ODOO_PAYMENT_STATES),
  pay_url: nul(z.string()),
  created: z.boolean(),
}) satisfies z.ZodType<OdooCreateInvoiceData>;

/** v1.4 (§24.5): an invoice's product lines (InvoiceSchema reads them; unreadable → `lines_malformed`). */
const InvoiceLinesSchema = z.array(z.object({
  product_code: z.string().max(64).nullish().transform((v) => v ?? ''), description: z.string().max(4096).nullish().transform((v) => v ?? ''),
  quantity: money, price_unit_gross: money, amount_total: money, amount_untaxed: money, amount_tax: money,
}));

const InvoiceSchema = z.object({
  ecms_invoice_ref: invoiceRef,
  move_id: int,
  name: nul(z.string()).transform((v) => v ?? ''),
  environment: environmentSchema,
  state: z.enum(ODOO_MOVE_STATES),
  payment_state: z.enum(ODOO_PAYMENT_STATES),
  currency: z.string(),
  amount_total: money,
  amount_untaxed: money,
  amount_tax: money,
  amount_residual: money,
  overpaid_amount: money.default(0),
  invoice_date: day,
  due_date: day,
  period_start: day,
  period_end: day,
  payments: z.array(z.object({ ref: z.string(), date: day, amount: money, method: methodSchema, provider_reference: nul(z.string()) })).default([]),
  pending_transactions: z.array(z.object({ method: methodSchema, reference: nul(z.string()), expires_at: nul(z.string()) })).default([]),
  credit_notes: z.array(z.object({ move_id: int, name: nul(z.string()), amount_total: money, state: z.enum(ODOO_MOVE_STATES) })).default([]),
  pdf_url: nul(z.string()),
  // v1.4 (§24.5): the invoice's product lines — absent / null from a v1.3 Odoo; sent but unreadable → `lines_malformed`
  // (review #8: B1's per-product check refuses it, the totals alone never decide an invoice that has lines)
  lines: z.unknown().optional(),
}).transform(({ lines, ...inv }) => {
  if (lines === undefined || lines === null) return inv;
  const r = InvoiceLinesSchema.safeParse(lines);
  return r.success ? { ...inv, lines: r.data } : { ...inv, lines_malformed: true as const };
}) satisfies z.ZodType<OdooInvoice>;

const GetInvoicesSchema = z.object({ invoices: z.array(InvoiceSchema), missing: z.array(z.string()).default([]) }) satisfies z.ZodType<OdooGetInvoicesData>;

/**
 * list_events (§10.6). The event `type` is read as a plain string: an event is a doorbell (ECMS pulls the invoice
 * whatever the type), so a type this client does not know yet never stops the polling.
 */
const ListEventsSchema = z.object({
  // v1.2: an order event adds ecms_order_ref (§21)
  events: z.array(z.object({ event_id: z.string().min(1).max(64), type: z.string(), ecms_invoice_ref: invoiceRef, occurred_at: z.string(), ecms_order_ref: nul(invoiceRef) })),
  next_cursor: nul(z.string()),
  has_more: z.boolean().default(false),
});
/** OdooListEventsData with `type` widened to string (every OdooListEventsData is one). */
export type OdooListEventsPage = z.infer<typeof ListEventsSchema>;

const RefreshPayLinkSchema = z.object({ pay_url: z.string().min(1) }) satisfies z.ZodType<OdooRefreshPayLinkData>;
const CancelPendingReferenceSchema = z.object({
  cancelled: z.boolean(), method: nul(methodSchema), reference: nul(z.string()),
}) satisfies z.ZodType<OdooCancelPendingReferenceData>;
const CancelInvoiceSchema = z.discriminatedUnion('method', [
  z.object({ state: z.literal('cancel'), method: z.literal('cancelled'), credit_note: z.null().optional().transform(() => null) }),
  z.object({
    state: z.literal('posted'), payment_state: z.literal('reversed'), method: z.literal('credit_note'),
    credit_note: z.object({ move_id: int, name: nul(z.string()).transform((v) => v ?? '') }),
  }),
]) satisfies z.ZodType<OdooCancelInvoiceData>;
const CreditInvoiceSchema = z.object({
  credit_note: z.object({ move_id: int, name: nul(z.string()).transform((v) => v ?? ''), amount_total: nul(money), state: z.enum(ODOO_MOVE_STATES) }),
  invoice: z.object({ payment_state: z.enum(ODOO_PAYMENT_STATES), amount_residual: nul(money) }),
}) satisfies z.ZodType<OdooCreditInvoiceData>;
const SendNotificationSchema = z.object({
  sent: z.boolean(),
  channel: z.enum(['sms', 'whatsapp']).nullish().transform((v): 'sms' | 'whatsapp' | null => v ?? null),
  reason_code: nul(z.string()),
}) satisfies z.ZodType<OdooSendNotificationData>;

/* ------------------------------------------------------------------ v1.2 wire schemas (§16–§22), typed against @ecms/shared */

const cartMethod = z.enum(SAAS_CART_METHODS);
const isoTime = z.string().min(10).max(40);
const AttemptSchema = z.object({
  attempt_key: z.string().min(1).max(128),
  method: cartMethod,
  state: z.enum(ODOO_ATTEMPT_STATES),
  reference: nul(z.string().max(64)),
  expires_at: nul(isoTime),
  // a code this client does not know is read as `unknown` rather than failing the pull
  error: z.enum(ODOO_PAYMENT_ATTEMPT_ERRORS).nullish().catch('unknown').transform((v) => v ?? null),
  card_saved_needs_cvv: z.boolean().default(false),
  token_id: nul(int),
  booked: z.boolean().default(false),
  started_at: isoTime,
}) satisfies z.ZodType<OdooOrderAttempt>;

const OrderSchema = z.object({
  ecms_order_ref: invoiceRef,
  ecms_invoice_ref: invoiceRef,
  order_id: int,
  name: z.string(),
  environment: environmentSchema,
  state: z.enum(ODOO_ORDER_STATES),
  currency: z.string(),
  price_gross: money,
  amount_untaxed: money,
  amount_tax: money,
  period: z.enum(['month', 'year']),
  period_start: day,
  period_end: day,
  due_date: day,
  expires_at: isoTime,
  method: nul(cartMethod),
  attempts: int.default(0),
  attempt: nul(AttemptSchema),
  paid_at: nul(isoTime),
  paid_after_cancel: z.boolean().default(false),
  // only amount_mismatch is defined: anything else is read as it (never applied, alerted)
  booking_error: z.enum(['amount_mismatch']).nullish().catch('amount_mismatch').transform((v) => v ?? null),
  invoice: nul(InvoiceSchema),
  // v1.4 (§24.3): the order's lines (absent from a v1.3 Odoo: one line of its product at price_gross)
  lines: z.array(z.object({
    product_code: z.string().max(64), description: z.object({ ar: z.string().max(4096).default(''), en: z.string().max(4096).default('') }).catch({ ar: '', en: '' }),
    quantity: money, price_unit_gross: money, amount_gross: money, amount_untaxed: money, amount_tax: money,
  })).nullish().catch(null).transform((v) => v ?? undefined),
}) satisfies z.ZodType<OdooOrder>;

const OrderReplySchema = z.object({ order: OrderSchema }) satisfies z.ZodType<OdooGetOrderData>;
const CreateOrderSchema = z.object({ order: OrderSchema, created: z.boolean() }) satisfies z.ZodType<OdooCreateOrderData>;
const GetOrdersSchema = z.object({ orders: z.array(OrderSchema), missing: z.array(z.string()).default([]) }) satisfies z.ZodType<OdooGetOrdersData>;
const PaymentMethodsSchema = z.object({
  // an entry this client does not know (a new method, an express_checkout card) is dropped
  methods: z.array(z.unknown()).default([]).transform((l) => l.flatMap((m) => {
    const r = z.discriminatedUnion('code', [
      z.object({ code: z.literal('card'), rail: z.literal('creditcard').catch('creditcard'), provider: z.string(), provider_state: z.enum(['enabled', 'test']), mode: z.literal('server_side'), saved_cards: z.boolean().default(true) }),
      z.object({ code: z.literal('pay_at_fawry'), reference_hours: z.number().default(48) }),
      z.object({ code: z.literal('wallet'), subtypes: z.array(z.enum(['r2p', 'qr'])).default(['r2p', 'qr']) }),
      z.object({ code: z.literal('myfawry') }),
    ]).safeParse(m);
    return r.success ? [r.data] : [];
  })),
}) satisfies z.ZodType<OdooListPaymentMethodsData>;
const InitPaymentSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('redirect_3ds'), order: OrderSchema, redirect_url: z.string().min(1).max(4096) }),
  z.object({ status: z.literal('paid'), order: OrderSchema }),
  z.object({ status: z.literal('awaiting_offline_payment'), order: OrderSchema, reference: z.string().min(1).max(64), expires_at: nul(isoTime), amount: money }),
  z.object({ status: z.literal('awaiting_wallet_approval'), order: OrderSchema }),
  z.object({ status: z.literal('awaiting_wallet_scan'), order: OrderSchema, wallet_qr: z.string().min(1).max(400_000), reference: nul(z.string().max(64)) }),
  z.object({ status: z.literal('awaiting_myfawry'), order: OrderSchema, deep_link: z.string().min(1).max(2048), qr: nul(z.string().max(400_000)), reference: nul(z.string().max(64)) }),
]);
const DisplaySchema = z.object({ wallet_qr: nul(z.string().max(400_000)), deep_link: nul(z.string().max(2048)), qr: nul(z.string().max(400_000)) });
const PollPaymentSchema = z.object({ order: OrderSchema, display: DisplaySchema.nullish().transform((v) => v ?? null) }) satisfies z.ZodType<OdooPollPaymentData>;
const ResetPaymentSchema = z.object({ outcome: z.enum(['reset', 'paid_not_reset', 'nothing_to_reset']), order: OrderSchema }) satisfies z.ZodType<OdooResetPaymentData>;
const CancelOrderSchema = z.object({ outcome: z.enum(['cancelled', 'paid_not_cancelled', 'already_cancelled']), order: OrderSchema }) satisfies z.ZodType<OdooCancelOrderData>;
const SavedCardsSchema = z.object({
  saved_cards: z.array(z.object({ token_id: int, brand: nul(z.string().max(32)), last_four: z.string().regex(/^[0-9]{4}$/), label: z.string().max(64) })).default([]),
}) satisfies z.ZodType<OdooListSavedCardsData>;
const DeleteSavedCardSchema = z.object({ deleted: z.literal(true) });

/** The data schema of every v1.2 callname. */
export const ODOO_V12_SCHEMAS = {
  create_order: CreateOrderSchema,
  get_order: OrderReplySchema,
  get_orders: GetOrdersSchema,
  list_payment_methods: PaymentMethodsSchema,
  init_payment: InitPaymentSchema,
  poll_payment: PollPaymentSchema,
  reset_payment: ResetPaymentSchema,
  cancel_order: CancelOrderSchema,
  list_saved_cards: SavedCardsSchema,
  delete_saved_card: DeleteSavedCardSchema,
} as const satisfies Record<OdooV12Call, z.ZodType>;
/** The validated `data` of a v1.2 call. */
export type OdooV12Data<C extends OdooV12Call> = z.infer<(typeof ODOO_V12_SCHEMAS)[C]>;

/** v1.3 (§23.1): the plugin session's page and end (the URL is checked against isFawryPluginUrl by the caller). */
const StartCardTokenizationSchema = z.object({ plugin_url: z.string().min(1).max(4096), expires_at: isoTime }) satisfies z.ZodType<OdooStartCardTokenizationData>;

/** The data schema of every Phase 2 callname. */
export const ODOO_PHASE2_SCHEMAS = {
  get_config: GetConfigSchema,
  upsert_customer: UpsertCustomerSchema,
  upsert_product: UpsertProductSchema,
  create_invoice: CreateInvoiceSchema,
  get_invoice: InvoiceSchema,
  get_invoices: GetInvoicesSchema,
  list_events: ListEventsSchema,
  refresh_pay_link: RefreshPayLinkSchema,
  cancel_pending_reference: CancelPendingReferenceSchema,
  cancel_invoice: CancelInvoiceSchema,
  credit_invoice: CreditInvoiceSchema,
  send_notification: SendNotificationSchema,
} as const satisfies Record<OdooPhase2Call, z.ZodType>;
/** The validated `data` of a Phase 2 call. */
export type OdooPhase2Data<C extends OdooPhase2Call> = z.infer<(typeof ODOO_PHASE2_SCHEMAS)[C]>;

/**
 * The business outcome. An error carries the envelope's `data` (v1.2: `invalid_card {field}`, `payment_declined
 * {reason}`, `order_open {ecms_order_ref}`; v1.1: `invalid_field {field}`) — only its plain scalar values, ≤ 64 characters
 * each: Odoo never answers an input value there (§22.3), and nothing longer is kept.
 */
export type OdooOutcome = { kind: 'ok'; code: 200 } | { kind: 'error'; code: number; error: string; message: string | null; data: Record<string, string | number | boolean> };

export interface OdooCallResult<T> {
  outcome: OdooOutcome;
  /** validated payload (outcome ok only) */
  data: T | null;
  replayed: boolean;
  dryRun: boolean;
  environment: string | null;
  ms: number;
}

export interface SendOtpInput {
  idempotencyKey: string;
  phoneE164: string;
  /** a string of 6 digits (a JSON number would lose leading zeros) */
  code: string;
  lang: Lang;
  purpose: string;
  brand?: string;
  /** the rendered platform_settings.otp.smsTemplate (contains the code) */
  smsText?: string;
  prefer?: OtpPrefer;
  isResend?: boolean;
}

/** `otp:<challengeId>:<n>` / `otp:test-<uuid>:1` (§5). */
export const ODOO_OTP_KEY_RE = /^otp:[A-Za-z0-9_-]{1,100}:[0-9]{1,6}$/;

const DEFAULTS = { readTimeoutMs: 15_000, writeTimeoutMs: 45_000, maxBytes: 2 * 1024 * 1024 };
/** The cart's own timeouts (F8: a new card's init_payment may take 30 s + 35 s). */
const CALL_TIMEOUTS: Partial<Record<OdooCallName, number>> = {
  init_payment: SAAS_ORDER_LIMITS.initTimeoutMs, reset_payment: SAAS_ORDER_LIMITS.resetTimeoutMs, cancel_order: SAAS_ORDER_LIMITS.cancelTimeoutMs,
  poll_payment: SAAS_ORDER_LIMITS.pollTimeoutMs, start_card_tokenization: SAAS_ORDER_LIMITS.cardTokenizationTimeoutMs,
};

/** An error envelope's `data`, reduced to short scalars (never an echoed input). */
function errorData(d: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(d).slice(0, 8)) {
    if (!/^[a-z_]{1,32}$/.test(k)) continue;
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && v.length <= 64) out[k] = v;
  }
  return out;
}

const secrets = new WeakMap<OdooClient, string>();

export class OdooClient {
  readonly environment: OdooEnvironment;
  readonly publicKeyHint: string | null;
  private readonly publicKey: string;
  private readonly url: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly opts: Required<Pick<OdooClientOptions, 'readTimeoutMs' | 'writeTimeoutMs' | 'maxBytes'>> & Pick<OdooClientOptions, 'signal' | 'onCall' | 'callTimeoutsMs'>;
  private seq = 0;

  constructor(creds: OdooCredentials, o: OdooClientOptions = {}) {
    this.environment = creds.environment;
    this.publicKey = creds.publicKey;
    this.publicKeyHint = odooPublicKeyHint(creds.publicKey);
    secrets.set(this, creds.secret);
    const url = o.url ?? env().ODOO_API_URL;
    if (!url) throw new Error('ODOO_API_URL is not set');
    this.url = url;
    this.fetchImpl = o.fetch ?? globalThis.fetch;
    this.opts = {
      readTimeoutMs: o.readTimeoutMs ?? DEFAULTS.readTimeoutMs, writeTimeoutMs: o.writeTimeoutMs ?? DEFAULTS.writeTimeoutMs,
      maxBytes: o.maxBytes ?? DEFAULTS.maxBytes, signal: o.signal, onCall: o.onCall, callTimeoutsMs: { ...CALL_TIMEOUTS, ...(o.callTimeoutsMs ?? {}) },
    };
  }

  toJSON(): Record<string, unknown> {
    return { publicKeyHint: this.publicKeyHint, environment: this.environment };
  }

  [inspect.custom](): string {
    return `OdooClient(${this.publicKeyHint ?? '-'}, ${this.environment})`;
  }

  ping(): Promise<OdooCallResult<OdooPingData>> {
    return this.call('ping', {}, PingSchema);
  }

  sendOtp(i: SendOtpInput): Promise<OdooCallResult<OdooSendOtpData>> {
    if (!ODOO_OTP_KEY_RE.test(i.idempotencyKey)) throw new Error('Odoo send_otp: invalid idempotency key');
    if (!/^\d{4,8}$/.test(i.code)) throw new Error('Odoo send_otp: the code must be 4–8 digits');
    const data: Record<string, unknown> = {
      idempotency_key: i.idempotencyKey, phone_e164: i.phoneE164, code: i.code, lang: i.lang, purpose: i.purpose,
      prefer: i.prefer ?? 'sms_first', is_resend: i.isResend ?? false,
    };
    if (i.brand) data['brand'] = i.brand.slice(0, 64);
    if (i.smsText) data['sms_text'] = i.smsText;
    return this.call('send_otp', data, SendOtpSchema, i.idempotencyKey);
  }

  /**
   * A Phase 2 call (§10). `data` is sent as given: a write must carry `idempotency_key` (= billing_ops.op_key, sent
   * again unchanged on a resend), a read none. The billing worker stores `data` before the call (the intent).
   */
  billing<C extends OdooPhase2Call>(callname: C, data: Record<string, unknown>): Promise<OdooCallResult<OdooPhase2Data<C>>> {
    const key = ODOO_WRITE_CALLS.has(callname) ? data['idempotency_key'] : null;
    if (ODOO_WRITE_CALLS.has(callname) && (typeof key !== 'string' || !key || key.length > 128)) throw new Error(`Odoo ${callname}: idempotency key required`);
    return this.call(callname, data, ODOO_PHASE2_SCHEMAS[callname] as unknown as z.ZodType<OdooPhase2Data<C>>, typeof key === 'string' ? key : null);
  }

  /**
   * A v1.2 call (§16–§22). `data` is sent as given and kept nowhere (init_payment carries card data or a wallet phone:
   * the caller builds it in the request that needs it and drops it after the call).
   */
  cart<C extends OdooV12Call>(callname: C, data: Record<string, unknown>): Promise<OdooCallResult<OdooV12Data<C>>> {
    const key = ODOO_WRITE_CALLS.has(callname) ? data['idempotency_key'] : null;
    if (ODOO_WRITE_CALLS.has(callname) && (typeof key !== 'string' || !key || key.length > 128)) throw new Error(`Odoo ${callname}: idempotency key required`);
    return this.call(callname, data, ODOO_V12_SCHEMAS[callname] as unknown as z.ZodType<OdooV12Data<C>>, typeof key === 'string' ? key : null);
  }

  /**
   * v1.3 (§23.1): a one-time session of Fawry's card tokenization plugin for the order. Synchronous, no key (its only
   * side effect is the session); nothing of the reply is kept here.
   */
  startCardTokenization(data: OdooStartCardTokenizationRequest): Promise<OdooCallResult<OdooStartCardTokenizationData>> {
    return this.call('start_card_tokenization', { ...data }, StartCardTokenizationSchema, null);
  }

  getConfig(): Promise<OdooCallResult<OdooPhase2Data<'get_config'>>> {
    return this.billing('get_config', {});
  }

  getInvoice(ref: string): Promise<OdooCallResult<OdooPhase2Data<'get_invoice'>>> {
    return this.billing('get_invoice', { ecms_invoice_ref: ref });
  }

  getInvoices(refs: readonly string[]): Promise<OdooCallResult<OdooPhase2Data<'get_invoices'>>> {
    return this.billing('get_invoices', { refs: [...refs] });
  }

  listEvents(cursor: string | null, limit: number): Promise<OdooCallResult<OdooPhase2Data<'list_events'>>> {
    return this.billing('list_events', { cursor, limit });
  }

  refreshPayLink(ref: string): Promise<OdooCallResult<OdooPhase2Data<'refresh_pay_link'>>> {
    return this.billing('refresh_pay_link', { ecms_invoice_ref: ref });
  }

  /** One JSON-RPC call (see the file comment for the failure kinds). */
  private async call<S extends z.ZodType>(callname: OdooCallName, data: Record<string, unknown>, schema: S, opKey: string | null = null): Promise<OdooCallResult<z.infer<S>>> {
    const write = ODOO_WRITE_CALLS.has(callname);
    if (write && typeof data['idempotency_key'] !== 'string') throw new Error(`Odoo ${callname}: idempotency key required`);
    const started = Date.now();
    const log = (code: number | null, outcome: OdooCallLog['outcome'], error: string | null, replayed = false, dryRun = false) => {
      try {
        this.opts.onCall?.({ callname, code, error, ms: Date.now() - started, replayed, dryRun, outcome, opKey });
      } catch {
        /* a logging failure never fails the call */
      }
    };
    const fail = (kind: OdooTransportKind, httpStatus: number | null = null): OdooTransportError => {
      log(null, 'transport', kind);
      // a JSON-RPC error on a write is in doubt too (§1): only the LMS can rely on "rpc = not run"
      return new OdooTransportError(kind, callname, write, httpStatus);
    };

    const timeout = AbortSignal.timeout(this.opts.callTimeoutsMs?.[callname] ?? (write ? this.opts.writeTimeoutMs : this.opts.readTimeoutMs));
    const signal = this.opts.signal ? AbortSignal.any([timeout, this.opts.signal]) : timeout;
    const body = JSON.stringify({
      jsonrpc: '2.0', id: ++this.seq, method: 'call',
      params: { publickey: this.publicKey, callname, environment: this.environment, data },
    });

    let res: Response;
    try {
      res = await this.fetchImpl(this.url, {
        method: 'POST',
        // the only place the secret exists outside the WeakMap; never logged
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${secrets.get(this) ?? ''}` },
        body,
        redirect: 'error',
        signal,
      });
    } catch (e) {
      throw fail(abortKind(e, timeout, this.opts.signal) ?? (isRedirectError(e) ? 'redirect' : 'network'));
    }

    let text: string;
    try {
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => undefined);
        throw fail('http', res.status);
      }
      text = await readCapped(res, this.opts.maxBytes);
    } catch (e) {
      if (e instanceof OdooTransportError) throw e;
      if (e instanceof SizeError) throw fail('size');
      throw fail(abortKind(e, timeout, this.opts.signal) ?? 'network');
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw fail('json');
    }
    const rpc = RpcSchema.safeParse(json);
    if (!rpc.success) throw fail('envelope');
    if (rpc.data.error !== undefined && rpc.data.error !== null) throw fail('rpc');
    const envelope = EnvelopeSchema.safeParse(rpc.data.result);
    if (!envelope.success) throw fail('envelope');
    const e = envelope.data;
    const replayed = e.replayed === true;
    const dryRun = e.dry_run === true;
    const environment = e.environment ?? null;
    if (e.code !== 200 || e.status !== 'success') {
      const error = e.error ?? `http_${e.code}`;
      log(e.code, 'error', error, replayed, dryRun);
      return { outcome: { kind: 'error', code: e.code, error, message: e.message ?? null, data: errorData(e.data) }, data: null, replayed, dryRun, environment, ms: Date.now() - started };
    }
    const parsed = schema.safeParse(e.data);
    if (!parsed.success) throw fail('envelope');
    log(e.code, 'ok', null, replayed, dryRun);
    return { outcome: { kind: 'ok', code: 200 }, data: parsed.data as z.infer<S>, replayed, dryRun, environment, ms: Date.now() - started };
  }
}

class SizeError extends Error {}

/** The body as text, aborting once it exceeds `max` bytes. */
async function readCapped(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new SizeError();
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new SizeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** 'timeout' / 'aborted' when the failure comes from our signals; null otherwise. */
function abortKind(e: unknown, timeout: AbortSignal, shutdown: AbortSignal | undefined): OdooTransportKind | null {
  if (timeout.aborted) return 'timeout';
  if (shutdown?.aborted) return 'aborted';
  const name = (e as { name?: string })?.name;
  if (name === 'TimeoutError') return 'timeout';
  if (name === 'AbortError') return 'aborted';
  return null;
}

/** undici rejects a redirect under `redirect: 'error'` with a TypeError whose cause says so. */
function isRedirectError(e: unknown): boolean {
  const msg = `${(e as { message?: string })?.message ?? ''} ${((e as { cause?: { message?: string } })?.cause?.message) ?? ''}`;
  return /redirect/i.test(msg);
}
