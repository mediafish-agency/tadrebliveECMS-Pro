/**
 * A stateful stand-in for the Odoo side of the ECMS billing channel (docs/ODOO-ECMS-API.md v1.1, addons
 * `mf_ecms_billing_api` + `mf_ecms_billing_otp`), for tests and e2e. Modeled on test/lms/fake-lms-server.ts and
 * self-contained (node: built-ins; the `@ecms/shared` imports are types only, erased when Node strips the types), so
 * Node 22 runs it directly:
 *
 *   node apps/api/test/fakes/fake-odoo-server.ts --port 3419
 *   API: ODOO_API_URL=http://127.0.0.1:3419/ecms/api/v1 ODOO_ENV=test ECMS_INSTANCE_ID=dev-a1 OTP_DELIVERY=odoo ECMS_SECRET_KEY=…
 *        then `node dist/cli/odoo-credentials.js --stdin` with any `pk_ecms_<32 hex>` and a secret (not `wrong-secret`);
 *        for callbacks POST /__env {callbackUrl: 'http://127.0.0.1:3311/api/public/billing/odoo-events', callbackSecret}
 *
 * BEHAVIOUR (every v1 and v1.1 callname; the wire answers are typed with @ecms/shared's Odoo*Data):
 *  - the §2 validation order: 401 missing_credentials → 400 invalid_call_name → 401 invalid_credentials (any key
 *    `pk_ecms_<32 hex>` with any secret but `wrong-secret`; `/__env {secret}` pins one) / 403 client_suspended → 400
 *    invalid_environment → 403 production_disabled → 400 invalid_data → 404 unknown_call_name; the §4 messages;
 *  - the envelope always carries every key (§3); `dry_run` is true for `test` without a sandbox company
 *    (`/__env {sandbox: false}`): every call answers its dry-run fixture (§10), nothing is stored;
 *  - idempotency (§5) for every write: the params hash covers {callname, environment, data without the key} (and for
 *    send_otp without `code` / `sms_text`); same key + same hash after a success → the stored reply, `replayed: true`,
 *    nothing runs again; same key + another hash → 409 idempotency_key_conflict; a first call that ended in an error
 *    runs again. Validation happens before the key is claimed (an invalid request claims nothing);
 *  - natural keys: upsert_customer on `ecms_ref`, upsert_product on (environment, code), create_invoice on the ref
 *    (same environment + customer + price → the existing move, `created: false`; else 409 invoice_ref_conflict);
 *  - invoices (§10.4–10.10): VAT 14 % included (1140 → 1000 + 140; 999 → 876.32 + 122.68); `amountDrift` makes Odoo's
 *    computed total differ (503 environment_not_configured, nothing booked); the return URL is matched from its start
 *    against `returnUrlPattern`; pay links are `<base>/ecms/pay/<move>?access_token=…` (`/my/invoices/` in portal
 *    fallback); cancel_invoice cancels, or credits when `hashLocked` or when only credit notes made it partial;
 *    credit_invoice reconciles while open; every change emits its event (§11) — one doorbell, never a state;
 *  - callbacks (§11): each event is POSTed to `callbackUrl`, signed with `callbackSecret` exactly like Odoo
 *    (signOdooCallback: `v1=` hex HMAC-SHA256 of `<timestamp>.<body>`, the key = the secret's TEXT), re-signed per
 *    attempt with the fake clock; `/__callbacks` adds duplicates, reordering, bad signatures, delays and holding.
 *
 * v1.2 — CART PAYMENTS (docs/ODOO-ECMS-API.md §16–§22; T1): every v1.2 callname (create_order, get_order(s),
 * list_payment_methods, init_payment, poll_payment, reset_payment, cancel_order, list_saved_cards, delete_saved_card,
 * get_config.cart) with its own Fawry. init_payment keeps NO body (its replay is rebuilt from the transaction of its
 * attempt key; the params hash leaves out card, cvv and wallet); money that arrived but is not booked yet keeps the order
 * `pending` with `attempt: {state: done, booked: false}` (`order.pending`), and meanwhile init_payment answers 409
 * order_paid, cancel_order `paid_not_cancelled`, reset_payment `paid_not_reset` (O2, ec84e52); `/__calls` shows a
 * wallet as `[dropped]`. A fault `{callname: 'init_payment', kind: 'timeout', applied: true, processing: true}` keeps the
 * key `processing` for 5 minutes of the fake clock: a retry answers 409 request_in_progress.
 *
 * v1.3 — THE CARD BY FAWRY'S TOKENIZATION PLUGIN (docs/ODOO-ECMS-API.md §23): no card data ever reaches this fake Odoo.
 * `start_card_tokenization` opens a one-time session (15 min of the fake clock, keyed by its nonce's SHA-256) and
 * answers the fake Fawry's plugin page `<base>/atfawry/plugin/card-token?accNo&customerProfileId&returnUrl&locale`; the
 * page (Fawry's: the only place a test card is typed) tokenizes the card and posts the browser on, multipart
 * form-data, to Odoo's card return `<base>/ecms/fawry/card/return/<nonce>`, which verifies the token against the fake
 * Fawry's list, saves it (a payment.token) and 303s to ECMS's card page with `card=added&token_id=…` or
 * `card=failed&reason=…`. init_payment takes a card as `token_id` only (a `card` / `cvv` key → 400
 * card_data_not_accepted before anything else, the key included) and charges it without a CVV. Plugin test cards
 * (PLUGIN_CARDS; the charges as Odoo's own fake_fawry): 4000000000000002 / 5123450000000008 added (their charge goes
 * through the 3DS page), 4111111111111111 added (charge frictionless → paid), 4000000000000010 added (charge declined),
 * 4000000000000101 added (Fawry answers the charge without PAID: 502 provider_error, the attempt stays pending),
 * 4000000000000069 refused by the plugin (reason=declined); «Cancel» → reason=cancelled. A running attempt does not
 * prevent start_card_tokenization (adding a card charges nothing); a Return URL Pattern tightened during the session
 * answers the return with a plain 410 page (the verified card stays saved).
 *
 * v1.4 — ORDER LINES (docs/ODOO-ECMS-API.md §24; Phase 10 T1): `create_order` takes `lines[]` in place of
 * `product_code` (exactly one of the two; 1–`max_lines` lines of exactly {product_code, description, quantity,
 * price_unit_gross}; integer quantities 1–100; gross unit prices; each line's total = round(unit × quantity, 2) half up
 * and Σ = `price_gross` to the piastre; an unknown product → 404 product_not_found {product_code: the first unknown}); the
 * order stores its lines with Odoo's split per line (untaxed = round(gross / 1.14, 2) half up, tax = the rest) and its
 * amounts are their sums; a v1.3 request (`product_code`) is ONE line of its product at `price_gross`. The natural key
 * compares the lines (product, quantity, unit price, in order). Every order object and invoice object carries `lines`;
 * the invoice booked at payment has one line per order line (the description in the partner's language), and a v1.1
 * `create_invoice` one line. `get_config.cart` answers `lines: true, max_lines: 10`. `/__env {lines: false}` is a v1.3
 * Odoo (no `lines` / `max_lines`, no `lines` on orders and invoices, a request with `lines` → 400 invalid_field
 * `product_code`); `/__env {linesDrift: {product_code, delta, compensate?}}` books that product's line `delta` EGP off at
 * payment (the total drifts too, unless `compensate` moves −delta to another line); `bookingDrift` keeps acting on the
 * total, as an accountant's line without a product (`product_code: ''`). A `change` order (a mid-period upgrade / packs:
 * prorated lines, due today, valid to its Cairo day + 2) is an order like any other: paid with its lines, expired by the
 * cron, cancelled with reason `repriced`. O1's settled points (cart doc/API.md §9 items 12–18) are mirrored: each line's
 * keys are checked in the order product_code, quantity, price_unit_gross, description (the first wrong key of the first
 * wrong line answers); `quantity` must be a JSON integer (`2.0` is refused: the HTTP server reads the number's source
 * text); the natural key compares the lines only for a request WITH lines, never the descriptions.
 *
 * THE INVOICE PRODUCT (api addon 19.0.1.3.0 §7A; production keeps ONE per environment — the owner's choice):
 * `/__env {invoiceProduct}` (default true, as production). While it is set `upsert_product` validates and keys as
 * before but creates and changes nothing (`{product_id: <the invoice product>, created: false}`), and neither
 * create_invoice nor create_order looks a code up (no 404 product_not_found); every invoice line books on it but keeps
 * the ECMS code it was ordered with (`lines[].product_code`). A create_invoice made before 19.0.1.5.0 (while `lines` is
 * false) on the invoice product recorded no code: its line reports `product_code: ""` from then on. ping / get_config
 * answer `invoice_product: {configured, name}`. Off = the per-code products of upsert_product (the 404 path).
 *
 * CONTROL API (JSON; ECMS-side only — Odoo has no equivalent):
 *   POST /__reset               everything back to the start
 *   GET  /__calls[?callname=]   every call: [{at, callname, environment, data (code / sms_text / params redacted), code, error, replayed}]
 *   GET  /__otp                 the OTP deliveries WITH their codes (the only place a code is readable; e2e)
 *   POST /__otp {key, phone, code, …}  records a delivery made elsewhere (the API's OTP_DELIVERY=log posts here)
 *   GET  /__notifications       the send_notification deliveries [{at, key, phone, templateCode, lang, params, channel}]
 *   POST /__faults  {callname?, kind, times?, applied?, delayMs?}  kind: timeout | drop_response | http500 | rpc_error |
 *                               envelope | in_progress (409 request_in_progress, never applied) | not_sent (send_otp /
 *                               send_notification answer 200 sent:false, reason sms_failed); `applied` runs the call
 *                               first (Odoo acted, the answer is lost: the in-doubt path); `drop_response` always runs it
 *   POST /__clock   {advanceSec}  move the fake clock (server_time, key expiry, event times, callback timestamps)
 *   GET|POST /__env {…}          FakeOdooEnv (v1 flags + callbackUrl, callbackSecret, providers, paymentMethods,
 *                               portalFallback, returnUrlPattern, templates, amountDrift, hashLocked, foreignRefs, phase2)
 *   POST /__pay {ref, method?, amount?, inPayment?, providerReference?, settle?}  pay (or partly pay) an invoice; settle = in_payment → paid
 *   POST /__pending {ref, method?, reference?, expiresAt?, refuse?}       a pending transaction (refuse: Fawry refuses to cancel it)
 *   POST /__cancel {ref} / POST /__credit {ref, amount?}                  the accountant cancels / credits it in Odoo
 *   POST /__delete {ref}        the accountant DELETES the move by hand (no event): get_invoice / cancel_invoice /
 *                               credit_invoice then answer 404 invoice_not_found (the console's «إغلاق محليًا»)
 *   GET  /__invoices            the invoices (no tokens) · GET /__events the outbox
 *   GET|POST /__callbacks {duplicate?, reorder?, badSignature?, delayMs?, hold?}  the callback settings (POST) and the
 *                               attempts [{eventId, type, status, at, signatureOk}] (GET)
 *   POST /__callbacks/flush     send every held event (newest first with `reorder`) and retry every failed one now
 *   GET  /__health              {ok: true}
 *   v1.2:
 *   GET  /__orders              the orders (refs, states, attempts; never card data)
 *   GET  /__card_seen           the last 4 digits of every card init_payment received (v1.3: always empty)
 *   GET  /__fawry/3ds/:tx       Fawry's 3DS page (HTML «Approve» / «Decline» → POST /payment/fawry/return)
 *   GET|POST /payment/fawry/return {tx, decision}  Fawry's return to Odoo → 303 to the order's return_url (re-checked;
 *                               Fawry's parameters never forwarded)
 *   POST /__fawry/kiosk {reference} · /__fawry/wallet {ref, approve?} · /__fawry/myfawry {ref} · /__fawry/expire {ref}
 *        /__fawry/refuse {ref}  (Fawry refuses to cancel the live reference: reset / cancel answer 502 provider_error)
 *   POST /__order_pay {ref, late?, unbooked?}  order `ref` is paid by its current method (late: booked on the next
 *                               poll_payment / cron, F9; unbooked: the order says paid before its invoice exists)
 *   POST /__order_cancel {ref}  the accountant cancels the order in Odoo
 *   POST /__cron                the order reconcile cron: books late payments, expires orders past expires_at
 *   v1.3:
 *   GET  /atfawry/plugin/card-token?…   the fake Fawry plugin page (a card number, «Add card», «Cancel»)
 *   POST /atfawry/plugin/card-token     its submit: the fake Fawry tokenizes, then an auto-submitted multipart POST to returnUrl
 *   GET|POST /ecms/fawry/card/return/:nonce  Odoo's card return controller → 303 to the session's return_url (§23.2)
 *   GET  /__card_sessions       the plugin sessions (state, order ref, expiry; never the nonce)
 *   /__env {cardEntry, pluginUrl, pluginVerify, pluginConfigured}  native = a v1.2 Odoo; a plugin URL to answer instead;
 *                               the token check; false = no merchant code / security key (503 environment_not_configured)
 *   v1.4:
 *   /__env {lines, maxLines, linesDrift}  false = a v1.3 Odoo; the most lines one order takes (10); a product's line
 *                               booked `delta` EGP off at payment ({product_code, delta, compensate?}; null = none)
 *   /__env {invoiceProduct}     the environment's invoice product (default true = production): no code looked up
 *   /__env {currency, linesEchoDrift}  the currency of get_config / ping / orders / invoices (EGP; another one = api
 *                               19.0.1.5.1's «not configured»: every booking write 503 environment_not_configured,
 *                               get_config.cart.available false); the order objects echo a product's line with another
 *                               quantity / unit price ({product_code, quantity?, price_unit_gross?})
 *   cart 19.0.1.2.1: the natural key of a v1.3 create_order compares its one line [(product_code, 1, price_gross)]
 *   GET  /__orders              also each order's stored lines (even with lines: false) and `viaLines`
 *   GET  /__products            the upserted products [{environment, code, productId, name, period}]
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type {
  OdooAnyEventType, OdooCallbackBody, OdooCancelInvoiceData, OdooCancelPendingReferenceData, OdooCreateInvoiceData, OdooCreditInvoiceData, OdooCreditNoteRef, OdooEvent,
  OdooEventType, OdooGetConfigData, OdooGetInvoicesData, OdooInvoice, OdooListEventsData, OdooPendingTransaction,
  OdooRefreshPayLinkData, OdooSendNotificationData, OdooUpsertCustomerData, OdooUpsertProductData, SaasPaymentMethod,
  OdooCancelOrderData, OdooCartConfig, OdooCreateOrderData, OdooGetOrdersData, OdooInitPaymentData, OdooListPaymentMethodsData, OdooListSavedCardsData,
  OdooOrder, OdooOrderAttempt, OdooOrderEventType, OdooOrderState, OdooPaymentMethodInfo, OdooPollPaymentData, OdooResetPaymentData,
  OdooStartCardTokenizationData,
  OdooInvoiceLine, OdooOrderLine, OdooOrderLineRequest,
} from '@ecms/shared';

export type FakeOdooFaultKind = 'timeout' | 'drop_response' | 'http500' | 'rpc_error' | 'envelope' | 'in_progress' | 'not_sent';

export interface FakeOdooFault {
  callname?: string;
  kind: FakeOdooFaultKind;
  times?: number;
  applied?: boolean;
  /** timeout: how long the answer is held before the socket is closed (default 20 s) */
  delayMs?: number;
  /** v1.2 two-phase writes: the key stays `processing` for 5 minutes of the fake clock (a retry: 409 request_in_progress) */
  processing?: boolean;
}

type Env = 'test' | 'production';
type ProviderState = 'disabled' | 'enabled' | 'test';

export interface FakeOdooEnv {
  /** `test` has a sandbox company (false = dry run) */
  sandbox: boolean;
  productionEnabled: boolean;
  suspended: boolean;
  /** when set, the only accepted secret */
  secret: string | null;
  otpInstalled: boolean;
  sms: boolean;
  whatsappAr: boolean;
  whatsappEn: boolean;
  portalPaymentEnabled: boolean;
  journalOk: boolean;
  taxOk: boolean;
  outstandingAccountOk: boolean;
  /* ---- v1.1 */
  /** where events are POSTed (null = no callback: Odoo counts `callback_not_configured` failures) */
  callbackUrl: string | null;
  /** the callback secret (its TEXT is the HMAC key) */
  callbackSecret: string | null;
  /** ping's providers; null = Demo `test` for the test environment, Fawry `enabled` for production */
  providers: { code: string; name: string; state: ProviderState }[] | null;
  /** get_config's methods; null = `card` (demo) for test, the four Fawry methods for production */
  paymentMethods: SaasPaymentMethod[] | null;
  /** «Use the Standard Portal Pay Page»: pay links on /my/invoices/ */
  portalFallback: boolean;
  /** the client's Return URL Pattern (matched from the start); the default accepts production and local hosts */
  returnUrlPattern: string;
  /** send_notification templates and their required parameters; null = every code exists, no parameter required */
  templates: Record<string, string[]> | null;
  /** Odoo's computed total = price_gross + amountDrift (a misconfigured tax: 503 environment_not_configured) */
  amountDrift: number;
  /** the journal is hash-locked: cancel_invoice answers with a credit note */
  hashLocked: boolean;
  /** ecms_refs and invoice refs that belong to ANOTHER API client (409 customer_ref_conflict / invoice_ref_conflict) */
  foreignRefs: string[];
  /** false = an Odoo that still runs the Phase 1 addon: every Phase 2 callname answers 501 not_implemented (§14 D2) */
  phase2: boolean;
  /* ---- v1.2 (cart payments) */
  /** mf_ecms_billing_cart is installed (false: the v1.2 callnames answer 404 unknown_call_name, get_config has no `cart`) */
  cart: boolean;
  /** the cart methods of the client (null = all four) */
  cartMethods: CartMethod[] | null;
  /** the Fawry provider's integration mode (the card form needs server_side) */
  cardMode: 'server_side' | 'express_checkout';
  /** the card provider's state (`test` in the test environment, `enabled` in production by default; null = that default) */
  cardProviderState: 'enabled' | 'test' | null;
  /** hours a Pay-at-Fawry reference stays valid */
  referenceHours: number;
  /** the invoice Odoo builds at payment totals price_gross + bookingDrift (≠ 0: booking_error amount_mismatch) */
  bookingDrift: number;
  /* ---- v1.3 (the card by Fawry's plugin) */
  /** get_config.cart.card_entry: `native` = a v1.2 Odoo (start_card_tokenization answers 404 unknown_call_name) */
  cardEntry: string;
  /** start_card_tokenization answers this plugin URL instead of the fake's own page (null = the fake's) */
  pluginUrl: string | null;
  /** the return controller's check at Fawry: ok · unlisted (the token is not on Fawry's list → unverified) · down (→ provider_error) */
  pluginVerify: 'ok' | 'unlisted' | 'down';
  /** the card provider has its merchant code and security key (false: start_card_tokenization → 503 environment_not_configured) */
  pluginConfigured: boolean;
  /* ---- v1.4 (order lines, §24) */
  /**
   * the cart addon takes `lines[]` (19.0.1.2.0 + the api addon 19.0.1.5.0). false = a v1.3 Odoo: get_config.cart without
   * `lines` / `max_lines`, order and invoice objects without `lines`, a create_order with `lines` → 400 invalid_field
   * `product_code` (its required field)
   */
  lines: boolean;
  /** get_config.cart.max_lines: the most lines one order takes */
  maxLines: number;
  /**
   * the invoice booked at payment books the (first) line of `product_code` `delta` EGP off: the per-line mismatch. The
   * total drifts too, unless `compensate` moves −delta to another line (the total then matches, the products do not)
   */
  linesDrift: FakeLinesDrift | null;
  /**
   * review #8: get_invoice / get_order answer the invoice's `lines` in a shape ECMS cannot read (a line without its
   * amounts) — ECMS must treat it as a per-product mismatch, never as a v1.3 invoice without lines
   */
  linesMalformed: boolean;
  /**
   * the environment has an invoice product (api addon 19.0.1.3.0 §7A; production: ONE «Invoice Product» per environment,
   * the owner's choice — the default): upsert_product creates nothing, no code is looked up (no 404 product_not_found),
   * every line books on it keeping its ECMS code. false = the per-code products of upsert_product
   */
  invoiceProduct: boolean;
  /**
   * the currency of get_config, ping, every order and invoice object (mediafish review: ECMS refuses anything but EGP —
   * readiness `currency_egp`, never applied, never offered for payment)
   */
  currency: string;
  /**
   * create_order / get_order echo the order's lines with this drift (the line of `product_code`: another `quantity` /
   * `price_unit_gross`): ECMS compares the echo with its own lines before offering the payment (mediafish review)
   */
  linesEchoDrift: FakeLinesEchoDrift | null;
}

/** `/__env {linesEchoDrift}`: the echoed line of a product with another quantity and / or unit price. */
export interface FakeLinesEchoDrift {
  product_code: string;
  quantity?: number;
  price_unit_gross?: number;
}

/** `/__env {linesDrift}` (§24.8). */
export interface FakeLinesDrift {
  product_code: string;
  delta: number;
  compensate?: boolean;
}

export interface FakeOdooCall {
  at: string;
  callname: string;
  environment: string | null;
  data: Record<string, unknown>;
  code: number;
  error: string | null;
  replayed: boolean;
}

export interface FakeOtpDelivery {
  at: string;
  key: string;
  phone: string;
  code: string;
  channel: 'sms' | 'whatsapp';
  purpose: string;
  lang: string;
  smsText: string | null;
  isResend: boolean;
}

export interface FakeNotification {
  at: string;
  key: string;
  phone: string;
  templateCode: string;
  lang: string;
  params: Record<string, unknown>;
  channel: 'sms' | 'whatsapp';
}

/** A fake invoice: the wire object plus what Odoo keeps on the move. */
export interface FakeInvoice extends OdooInvoice {
  customerRef: string;
  productCode: string;
  priceGross: number;
  returnUrl: string;
  token: string;
  /** gross credited so far by credit notes */
  credited: number;
  /** pending transactions Fawry refuses to cancel */
  refusing: Set<string>;
  /** v1.4: the move's product lines (`display_type = 'product'`, in sequence order); answered as `lines` unless env.lines is false */
  bookedLines: OdooInvoiceLine[];
}

export interface FakeCallbackSettings {
  duplicate: boolean;
  reorder: boolean;
  badSignature: boolean;
  delayMs: number;
  hold: boolean;
}

export interface FakeCallbackAttempt {
  eventId: string;
  type: OdooAnyEventType;
  /** HTTP status, 0 = a network error / no callback URL */
  status: number;
  at: string;
  signatureOk: boolean;
}

interface Envelope {
  code: number;
  status: 'success' | 'error';
  error: string | null;
  message: string;
  data: Record<string, unknown>;
  environment: Env | null;
  schema_version: string;
  replayed: boolean;
  dry_run: boolean;
}

interface KeyEntry {
  hash: string;
  reply: Envelope | null;
  at: number;
  /** v1.2 two-phase writes: fake-clock ms until which a retry answers 409 request_in_progress */
  processingUntil?: number;
}

interface StoredEvent extends OdooEvent {
  seq: number;
  environment: Env;
}

type CartMethod = 'card' | 'pay_at_fawry' | 'wallet' | 'myfawry';

/** A transaction of an order (`payment.transaction` of mf_payment_fawry). Never card data beyond the last 4 digits. */
export interface FakeTx {
  id: number;
  attemptKey: string;
  method: CartMethod;
  state: 'draft' | 'pending' | 'done' | 'cancel' | 'error';
  reference: string | null;
  expiresAt: string | null;
  error: OdooOrderAttempt['error'];
  tokenId: number | null;
  booked: boolean;
  startedAt: string;
  /** the 3DS page of a token charge is open («Approve» books it) */
  threeDs: 'charge' | null;
  walletSubtype: 'r2p' | 'qr' | null;
  /** fake-clock ms of the last Fawry inquiry (poll_payment re-asks at most every 15 s) */
  lastPoll: number | null;
  /** paid at Fawry, not booked yet (F9: Odoo's post-processing runs later): the next poll / cron books it */
  late: boolean;
  /** paid, the booking failed: only the reconcile cron books it (the order may already say paid: `unbooked`) */
  awaitCron: boolean;
  /** Fawry refuses to cancel this transaction's reference */
  refusing: boolean;
}

/** A fake order (`mf.ecms.billing.order`): the wire object's data plus what Odoo keeps. */
export interface FakeOrder {
  ref: string;
  invoiceRef: string;
  orderId: number;
  name: string;
  environment: Env;
  state: OdooOrderState;
  customerRef: string;
  productCode: string;
  priceGross: number;
  amountUntaxed: number;
  amountTax: number;
  period: 'month' | 'year';
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  expiresAt: string;
  returnUrl: string;
  description: unknown;
  lang: string;
  txs: FakeTx[];
  paidAt: string | null;
  paidAfterCancel: boolean;
  bookingError: 'amount_mismatch' | null;
  /**
   * v1.4: the order's lines with Odoo's split per line (`mf.ecms.billing.order.line`); a v1.3 request stores ONE line of
   * its product at `price_gross`. `productCode` is the first line's product (the order's `product_id`)
   */
  lines: OdooOrderLine[];
  /** the create_order carried `lines` (v1.4); false = a v1.3 request (`product_code`) */
  viaLines: boolean;
}

/** A saved card (`payment.token`) of a customer: Fawry's token (`provider_ref`), its brand and last four digits only. */
export interface FakeToken {
  tokenId: number;
  customerRef: string;
  brand: string | null;
  lastFour: string;
  active: boolean;
  /** Fawry's card token (`provider_ref`; never answered on the wire) */
  providerRef: string | null;
  /** what a charge of it does (the plugin test card it came from) */
  charge: PluginCharge;
}

/** How the fake Fawry charges a token (PLUGIN_CARDS); `unanswered` = 200 without PAID: 502 provider_error, the attempt pending. */
export type PluginCharge = 'three_ds' | 'frictionless' | 'decline' | 'unanswered';

/** A token at the fake Fawry (its Manage Card Tokens list per customerProfileId). Never the card number. */
export interface FakeFawryToken {
  token: string;
  customerProfileId: string;
  lastFour: string;
  firstSix: string;
  brand: string;
  createdAt: number;
  charge: PluginCharge;
}

/** A card plugin session (`mf.ecms.card.session`): only the nonce's hash is kept. */
export interface FakeCardSession {
  nonceHash: string;
  orderRef: string;
  customerRef: string;
  customerProfileId: string;
  returnUrl: string;
  lang: 'ar' | 'en';
  createdAt: number;
  expiresAt: number;
  state: 'open' | 'used' | 'expired';
}

/** §4 messages (v1 and v1.1). */
const MSG: Record<string, string> = {
  missing_credentials: 'Missing API credentials.',
  invalid_call_name: 'Invalid call name.',
  invalid_credentials: 'Invalid API credentials.',
  client_suspended: 'This API client is suspended.',
  invalid_environment: "Invalid environment. Use 'test' or 'production'.",
  production_disabled: 'Production access is not enabled for this client.',
  ip_not_allowed: 'This IP address is not allowed for this client.',
  invalid_data: 'data must be an object.',
  unknown_call_name: 'Unknown call name.',
  invalid_field: 'Invalid field.',
  missing_idempotency_key: 'idempotency_key is required and must be a string of 1 to 128 characters.',
  idempotency_key_conflict: 'This idempotency_key was already used with different parameters.',
  request_in_progress: 'An identical request is still being processed. Please retry in a few seconds.',
  invalid_request: 'Invalid request.',
  internal_error: 'Internal server error.',
  otp_not_installed: 'OTP delivery is not installed on this server.',
  not_implemented: 'This call is not available on this server yet.',
  environment_not_configured: 'The environment is not configured on this server.',
  customer_not_found: 'Customer not found.',
  customer_ref_conflict: 'This ecms_ref belongs to another API client.',
  product_not_found: 'Product not found.',
  invoice_not_found: 'Invoice not found.',
  invalid_return_url: 'return_url does not match the allowed pattern.',
  invoice_ref_conflict: 'This ecms_invoice_ref already exists with different data.',
  invoice_paid: 'The invoice is already paid.',
  payment_pending: 'A payment is pending on this invoice.',
  invoice_cancelled: 'The invoice is cancelled.',
  invoice_not_posted: 'The invoice is not posted.',
  no_pending_reference: 'There is no pending payment reference on this invoice.',
  invalid_amount: 'amount must be positive and at most the invoice total.',
  provider_error: 'The payment provider refused the operation.',
  template_not_found: 'Notification template not found.',
  // v1.2 (§20)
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
  card_data_not_accepted: "Card data is not accepted: the card is added on Fawry's page.",
};

const KEY_TTL_MS = 30 * 86_400_000;
const WRITES = new Set([
  'send_otp', 'upsert_customer', 'upsert_product', 'create_invoice', 'cancel_pending_reference', 'cancel_invoice', 'credit_invoice', 'send_notification',
  'create_order', 'init_payment', 'reset_payment', 'cancel_order', 'delete_saved_card',
]);
const V12_CALLS = new Set(['create_order', 'get_order', 'get_orders', 'list_payment_methods', 'init_payment', 'poll_payment', 'reset_payment', 'cancel_order', 'list_saved_cards', 'delete_saved_card']);
/** init_payment's keys that never enter the params hash nor the call log (F5, PCI) */
const CARD_KEYS = new Set(['card', 'cvv', 'wallet']);
const V13_CALLS = new Set(['start_card_tokenization']);
const CART_METHODS: CartMethod[] = ['card', 'pay_at_fawry', 'wallet', 'myfawry'];
const ORDER_NAME_RE = /^ORD-\d{4}-\d{6,}$/;
const WALLET_PHONE_RE = /^01[0125][0-9]{8}$/;
/** a 1×1 PNG: the fake's wallet / myFawry QR images as `data:` URIs */
const QR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** The fake plugin's test cards: added (with what their charge does) or refused by the plugin (`null`). */
export const PLUGIN_CARDS: Readonly<Record<string, { brand: string; charge: PluginCharge } | null>> = {
  '4000000000000002': { brand: 'Visa Card', charge: 'three_ds' },
  '5123450000000008': { brand: 'MasterCard', charge: 'three_ds' },
  '4111111111111111': { brand: 'Visa Card', charge: 'frictionless' },
  '4000000000000010': { brand: 'Visa Card', charge: 'decline' },
  '4000000000000101': { brand: 'Visa Card', charge: 'unanswered' },
  '4000000000000069': null,
};
/** v1.3 (§23.3): the keys init_payment refuses as card data — whatever the method, before anything else. */
const CARD_DATA_KEYS = ['card', 'cvv', 'cvc', 'pan', 'card_number', 'number', 'expiry', 'expiry_month', 'expiry_year'];
const CARD_SESSION_MS = 15 * 60_000;
const PROCESSING_MS = 5 * 60_000;
const luhn = (n: string): boolean => {
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
};
/** Fawry's brand text → the normalized brand of list_saved_cards (§19.4). */
const brandOf = (b: string): string | null => {
  const x = b.toLowerCase();
  return x.includes('visa') ? 'visa' : x.includes('master') ? 'mastercard' : x.includes('meeza') ? 'meeza' : x.includes('amex') || x.includes('american') ? 'amex' : x || null;
};
const fawryBrandOf = (n: string): string => (/^4/.test(n) ? 'Visa Card' : /^(5[1-5]|2[2-7])/.test(n) ? 'MasterCard' : /^507803/.test(n) ? 'Meeza' : 'Card');
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
const REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ECMS_REF_RE = /^ecms:[a-z0-9-]{1,40}:(test|production):[0-9]{1,12}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PHONE_RE = /^\+[1-9][0-9]{7,14}$/;
const DEFAULT_RETURN_URL_PATTERN = '^https?://([a-z0-9-]+\\.)?(ecms\\.tadreb\\.live|ecms\\.localhost)(:[0-9]+)?/';
const FAWRY_METHODS: SaasPaymentMethod[] = ['card', 'pay_at_fawry', 'wallet', 'myfawry'];

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/* ---- v1.4 money (§24.6): piastre-exact, half up */
/** v1.4 (§24.4): the most lines one order takes */
export const MAX_LINES = 10;
/** The environments' invoice product (§7A Setup's «ECMS Pro subscription», internal reference ECMS-PRO). */
export const INVOICE_PRODUCT = { id: { test: 61, production: 60 } as Record<Env, number>, name: 'ECMS Pro subscription' };
const LINE_KEYS = ['product_code', 'description', 'quantity', 'price_unit_gross'];
const PRODUCT_CODE_RE = /^[A-Z0-9-]{1,32}$/;
/** EGP → integer piastres (exact for amounts with at most 2 decimals) */
const piastres = (n: number): number => Math.round(n * 100);
/** A line's total: round(price_unit_gross × quantity, 2) — exact, since the unit has ≤ 2 decimals and the quantity is an integer. */
export const fakeLineTotal = (unit: number, quantity: number): number => (piastres(unit) * quantity) / 100;
/**
 * Odoo's split of a gross amount (VAT 14 % price-included, rounded per line, half up — away from zero for an
 * accountant's negative line): untaxed = round(gross / 1.14, 2), tax = gross − untaxed.
 */
export function fakeVatSplit(gross: number): { amount_untaxed: number; amount_tax: number } {
  const g = piastres(gross);
  const u = Math.sign(g) * Math.floor((Math.abs(g) * 200 + 114) / 228);
  return { amount_untaxed: u / 100, amount_tax: (g - u) / 100 };
}
/** Σ of amounts, piastre-exact. */
const sumMoney = (xs: number[]): number => xs.reduce((s, x) => s + piastres(x), 0) / 100;
/** A text of `{ar, en}` in a language, else the other (the invoice line's name, §24.5). */
const textIn = (t: unknown, lang: string): string => {
  const o = isObj(t) ? t : {};
  const want = typeof o[lang] === 'string' ? (o[lang] as string) : '';
  const other = typeof o[lang === 'ar' ? 'en' : 'ar'] === 'string' ? (o[lang === 'ar' ? 'en' : 'ar'] as string) : '';
  return want.trim() ? want : other;
};
/** An order line as Odoo stores it: the request's line, its total and Odoo's split. */
const orderLine = (l: OdooOrderLineRequest): OdooOrderLine => {
  const amount = fakeLineTotal(l.price_unit_gross, l.quantity);
  return { product_code: l.product_code, description: l.description, quantity: l.quantity, price_unit_gross: l.price_unit_gross, amount_gross: amount, ...fakeVatSplit(amount) };
};
/** Two line lists are the same for the natural key: product, quantity and unit price, in order. */
const sameLines = (a: OdooOrderLine[], b: OdooOrderLine[]): boolean =>
  a.length === b.length && a.every((x, i) => x.product_code === b[i]!.product_code && x.quantity === b[i]!.quantity && piastres(x.price_unit_gross) === piastres(b[i]!.price_unit_gross));
const isoSec = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const twoDecimals = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const validDate = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const reduceLang = (v: unknown): 'ar' | 'en' | null => (typeof v === 'string' ? (/^ar([_-]|$)/i.test(v) ? 'ar' : /^en([_-]|$)/i.test(v) ? 'en' : null) : null);

/** `X-ECMS-Signature` of a callback (§11): `v1=` + lowercase hex HMAC-SHA256(secret as UTF-8 text, `<timestamp>.<rawBody>`). */
export function signOdooCallback(secret: string, timestamp: string, rawBody: string | Buffer): string {
  return `v1=${createHmac('sha256', Buffer.from(secret, 'utf8')).update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8')])).digest('hex')}`;
}

/** The callback body's exact bytes (compact JSON in Odoo's key order). */
export function odooCallbackBody(e: { event_id: string; type: OdooAnyEventType; occurred_at: string; environment: Env; ecms_invoice_ref: string; ecms_order_ref?: string | null }): string {
  // v1.2: an order event adds ecms_order_ref after the invoice ref; an invoice event's bytes are v1.1's exactly
  const data: OdooCallbackBody['data'] = e.ecms_order_ref ? { ecms_invoice_ref: e.ecms_invoice_ref, ecms_order_ref: e.ecms_order_ref } : { ecms_invoice_ref: e.ecms_invoice_ref };
  const body: OdooCallbackBody = { event_id: e.event_id, type: e.type, occurred_at: e.occurred_at, environment: e.environment, data };
  return JSON.stringify(body);
}

// no parameter properties: e2e/helpers/stack.sh runs this file with Node's type stripping (strip-only mode)
class FieldError {
  readonly field: string;
  readonly message: string;
  readonly error: string;
  readonly code: number;
  constructor(field: string, message: string, error = 'invalid_field', code = 400) {
    this.field = field;
    this.message = message;
    this.error = error;
    this.code = code;
  }
}

export class FakeOdoo {
  env: FakeOdooEnv = FakeOdoo.defaultEnv();
  calls: FakeOdooCall[] = [];
  deliveries: FakeOtpDelivery[] = [];
  notifications: FakeNotification[] = [];
  faults: FakeOdooFault[] = [];
  customers = new Map<string, { partnerId: number; environment: Env; data: Record<string, unknown> }>();
  products = new Map<string, { productId: number; name: unknown; period: string }>();
  invoices = new Map<string, FakeInvoice>();
  /* v1.2 */
  orders = new Map<string, FakeOrder>();
  tokens: FakeToken[] = [];
  /** the last 4 digits of every card init_payment received (v1.3: none ever; kept for the PCI specs) */
  cardSeen: string[] = [];
  /** v1.3: the card plugin sessions, by the nonce's SHA-256 */
  cardSessions = new Map<string, FakeCardSession>();
  /** v1.3: the fake Fawry's tokens (its Manage Card Tokens list) */
  fawryTokens: FakeFawryToken[] = [];
  events: StoredEvent[] = [];
  callbackSettings: FakeCallbackSettings = FakeOdoo.defaultCallbacks();
  callbackAttempts: FakeCallbackAttempt[] = [];
  /** the fake's own origin (pay links); set by startFakeOdooServer */
  baseUrl = 'http://fake-odoo.invalid';
  private keys = new Map<string, KeyEntry>();
  private offsetMs = 0;
  private seq = { partner: 800, product: 70, move: 1200, name: 0, credit: 0, payment: 30, event: 0, order: 50, tx: 900, token: 30, reference: 0 };
  private held: StoredEvent[] = [];
  private failed: StoredEvent[] = [];
  private inFlight = new Set<Promise<void>>();

  static defaultEnv(): FakeOdooEnv {
    return {
      sandbox: true, productionEnabled: true, suspended: false, secret: null, otpInstalled: true, sms: true, whatsappAr: true, whatsappEn: true,
      portalPaymentEnabled: true, journalOk: true, taxOk: true, outstandingAccountOk: true,
      callbackUrl: null, callbackSecret: null, providers: null, paymentMethods: null, portalFallback: false, returnUrlPattern: DEFAULT_RETURN_URL_PATTERN,
      templates: null, amountDrift: 0, hashLocked: false, foreignRefs: [], phase2: true,
      cart: true, cartMethods: null, cardMode: 'server_side', cardProviderState: null, referenceHours: 48, bookingDrift: 0,
      cardEntry: 'fawry_plugin', pluginUrl: null, pluginVerify: 'ok', pluginConfigured: true,
      lines: true, maxLines: MAX_LINES, linesDrift: null, linesMalformed: false, invoiceProduct: true, currency: 'EGP', linesEchoDrift: null,
    };
  }

  static defaultCallbacks(): FakeCallbackSettings {
    return { duplicate: false, reorder: false, badSignature: false, delayMs: 0, hold: false };
  }

  now(): number {
    return Date.now() + this.offsetMs;
  }

  advance(sec: number): void {
    this.offsetMs += sec * 1000;
  }

  reset(): void {
    this.env = FakeOdoo.defaultEnv();
    this.calls = [];
    this.deliveries = [];
    this.notifications = [];
    this.faults = [];
    this.keys.clear();
    this.offsetMs = 0;
    this.customers.clear();
    this.products.clear();
    this.invoices.clear();
    this.orders.clear();
    this.tokens = [];
    this.cardSeen = [];
    this.cardSessions.clear();
    this.fawryTokens = [];
    this.events = [];
    this.callbackSettings = FakeOdoo.defaultCallbacks();
    this.callbackAttempts = [];
    this.held = [];
    this.failed = [];
    this.seq = { partner: 800, product: 70, move: 1200, name: 0, credit: 0, payment: 30, event: 0, order: 50, tx: 900, token: 30, reference: 0 };
  }

  callsOf(callname?: string): FakeOdooCall[] {
    return callname ? this.calls.filter((c) => c.callname === callname) : [...this.calls];
  }

  /** The next fault for this call, consumed. */
  takeFault(callname: string): FakeOdooFault | null {
    const i = this.faults.findIndex((f) => !f.callname || f.callname === callname);
    if (i < 0) return null;
    const f = this.faults[i]!;
    const left = (f.times ?? 1) - 1;
    if (left <= 0) this.faults.splice(i, 1);
    else this.faults[i] = { ...f, times: left };
    return f;
  }

  /** Waits until every callback in flight has been answered (in-process tests). */
  async settle(): Promise<void> {
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  /** Handle one parsed JSON-RPC body with its Authorization header; returns the JSON-RPC response. */
  handle(body: unknown, authorization: string | null, fault: FakeOdooFault | null = null, transport: FakeOdooFault | null = null): Record<string, unknown> {
    const rpc = (body ?? {}) as { id?: unknown; params?: Record<string, unknown> };
    const id = rpc.id ?? null;
    if (!rpc || typeof rpc !== 'object' || !rpc.params || typeof rpc.params !== 'object') {
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } };
    }
    const p = rpc.params;
    const callname = typeof p['callname'] === 'string' ? p['callname'] : '';
    const environment = p['environment'] === 'test' || p['environment'] === 'production' ? p['environment'] : null;
    const data = p['data'] === undefined ? {} : p['data'];
    const env = this.dispatch(p, authorization, callname, environment, data, fault);
    // a two-phase write whose answer is lost while it still runs (v1.2): retries see `processing` for 5 minutes
    if (transport?.processing && env.code === 200 && isObj(data) && typeof data['idempotency_key'] === 'string') {
      const k = this.keys.get(data['idempotency_key']);
      if (k) k.processingUntil = this.now() + PROCESSING_MS;
    }
    this.calls.push({
      at: new Date(this.now()).toISOString(), callname, environment: typeof p['environment'] === 'string' ? p['environment'] : null,
      data: redact(callname, data), code: env.code, error: env.error, replayed: env.replayed,
    });
    return { jsonrpc: '2.0', id, result: env };
  }

  private dry(environment: Env | null): boolean {
    return environment === 'test' && !this.env.sandbox;
  }

  private envelope(code: number, error: string | null, data: Record<string, unknown>, environment: Env | null, extra: Partial<Envelope> = {}): Envelope {
    return {
      code, status: code === 200 ? 'success' : 'error', error, message: error ? (MSG[error] ?? 'Error.') : '', data, environment, schema_version: '1.0',
      replayed: false, dry_run: this.dry(environment), ...extra,
    };
  }

  private ok<T>(data: T, environment: Env): Envelope {
    return this.envelope(200, null, data as unknown as Record<string, unknown>, environment);
  }

  private fail(code: number, error: string, environment: Env | null, data: Record<string, unknown> = {}): Envelope {
    return this.envelope(code, error, data, environment);
  }

  private dispatch(p: Record<string, unknown>, authorization: string | null, callname: string, environment: Env | null, data: unknown, fault: FakeOdooFault | null): Envelope {
    const secret = (authorization ?? '').replace(/^bearer\s+/i, '').trim();
    const publickey = typeof p['publickey'] === 'string' ? p['publickey'] : '';
    if (!publickey || !secret) return this.fail(401, 'missing_credentials', environment);
    if (!/^[a-z0-9_]+$/.test(callname)) return this.fail(400, 'invalid_call_name', environment);
    const goodSecret = this.env.secret ? secret === this.env.secret : secret !== 'wrong-secret';
    if (!/^pk_ecms_[0-9a-f]{32}$/.test(publickey) || !goodSecret) return this.fail(401, 'invalid_credentials', environment);
    if (this.env.suspended) return this.fail(403, 'client_suspended', environment);
    if (!environment) return this.fail(400, 'invalid_environment', null);
    if (environment === 'production' && !this.env.productionEnabled) return this.fail(403, 'production_disabled', environment);
    if (!isObj(data)) return this.fail(400, 'invalid_data', environment);
    const handler = this.calls_[callname];
    if (!handler || (V12_CALLS.has(callname) && !this.env.cart)) return this.fail(404, 'unknown_call_name', environment);
    if (V13_CALLS.has(callname) && (!this.env.cart || this.env.cardEntry !== 'fawry_plugin')) return this.fail(404, 'unknown_call_name', environment);
    if (!this.env.phase2 && callname !== 'ping' && callname !== 'send_otp') return this.fail(501, 'not_implemented', environment);
    if (fault?.kind === 'in_progress' && WRITES.has(callname)) return this.fail(409, 'request_in_progress', environment);
    try {
      if (!WRITES.has(callname)) return handler(data, environment, fault);
      // v1.3 (§23.3): card data is never accepted — before anything else, the idempotency key included
      if (callname === 'init_payment' && CARD_DATA_KEYS.some((k) => k in data)) return this.fail(400, 'card_data_not_accepted', environment);
      // writes: the key and the shape first (an invalid request claims nothing), then the ledger
      const key = data['idempotency_key'];
      if (typeof key !== 'string' || key.length < 1 || key.length > 128) return this.fail(400, 'missing_idempotency_key', environment);
      const validate = this.validators[callname];
      validate?.(data, environment);
      // init_payment stores no body: its replay is rebuilt from the transaction of its attempt key (§19.2)
      if (callname === 'init_payment') return this.withInitKey(environment, data, key, () => handler(data, environment, fault));
      return this.withKey(callname, environment, data, key, () => handler(data, environment, fault));
    } catch (e) {
      if (e instanceof FieldError) return this.fail(e.code, e.error, environment, e.error === 'invalid_field' || e.error === 'invalid_card' ? { field: e.field } : {});
      throw e;
    }
  }

  /**
   * init_payment's ledger (§19.2): no body is ever stored. Same key + same hash (card, cvv and wallet are not part of it,
   * F5) → the reply REBUILT from the transaction of that attempt key (`replayed`), nothing runs again; still processing
   * (a lost answer, two-phase) → 409 request_in_progress; no transaction yet (the first call ended in an error before
   * creating one) → it runs again.
   */
  private withInitKey(environment: Env, d: Record<string, unknown>, key: string, run: () => Envelope): Envelope {
    const now = this.now();
    for (const [k, v] of this.keys) if (now - v.at > KEY_TTL_MS) this.keys.delete(k);
    const hash = paramsHash('init_payment', environment, d);
    const prev = this.keys.get(key);
    if (prev) {
      if (prev.hash !== hash) return this.fail(409, 'idempotency_key_conflict', environment);
      if (prev.processingUntil && prev.processingUntil > now) return this.fail(409, 'request_in_progress', environment);
    }
    this.keys.set(key, { hash, reply: null, at: prev?.at ?? now });
    const tx = this.txByKey(key);
    if (tx) return { ...this.initReplay(tx.order, tx.tx, environment), replayed: true };
    return run();
  }

  /** §5: same key + same hash → the stored reply (replayed); another hash → 409; an earlier error → run again. */
  private withKey(callname: string, environment: Env, d: Record<string, unknown>, key: string, run: () => Envelope): Envelope {
    const now = this.now();
    for (const [k, v] of this.keys) if (now - v.at > KEY_TTL_MS) this.keys.delete(k);
    const hash = paramsHash(callname, environment, d);
    const prev = this.keys.get(key);
    if (prev) {
      if (prev.hash !== hash) return this.fail(409, 'idempotency_key_conflict', environment);
      if (prev.processingUntil && prev.processingUntil > now) return this.fail(409, 'request_in_progress', environment);
      if (prev.reply) return { ...prev.reply, replayed: true };
    }
    const entry: KeyEntry = { hash, reply: null, at: prev?.at ?? now };
    this.keys.set(key, entry);
    const out = run();
    if (out.code === 200) entry.reply = out;
    return out;
  }

  /* ------------------------------------------------------------------ validation (§9, §10 messages) */

  private readonly validators: Record<string, (d: Record<string, unknown>, environment: Env) => void> = {
    send_otp: (d) => {
      const f = invalidOtpField(d);
      if (f) throw new FieldError(f, OTP_FIELD_MESSAGES[f] ?? 'Invalid field.');
    },
    upsert_customer: (d, environment) => {
      const ref = d['ecms_ref'];
      if (typeof ref !== 'string' || !ECMS_REF_RE.test(ref) || ref.split(':')[2] !== environment) {
        throw new FieldError('ecms_ref', "ecms_ref must look like ecms:<instance>:<environment>:<tenantId> and name the call's environment.");
      }
      if (typeof d['name'] !== 'string' || !d['name'].trim() || d['name'].length > 128) throw new FieldError('name', 'name must be a non-empty string of at most 128 characters.');
      if (d['name_en'] != null && (typeof d['name_en'] !== 'string' || d['name_en'].length > 128)) throw new FieldError('name_en', 'name_en must be a string of at most 128 characters.');
      if (typeof d['phone_e164'] !== 'string' || !PHONE_RE.test(d['phone_e164'])) throw new FieldError('phone_e164', 'phone_e164 must be a phone number in E.164 format, e.g. +201012345678.');
      if (d['email'] != null && (typeof d['email'] !== 'string' || d['email'].length > 254 || !/^[^\s@]+@[^\s@]+$/.test(d['email']))) throw new FieldError('email', 'email must be an email address of at most 254 characters.');
      if (d['vat'] != null && (typeof d['vat'] !== 'string' || d['vat'].length > 32)) throw new FieldError('vat', 'vat must be a string of at most 32 characters.');
      if (d['national_id'] != null && (typeof d['national_id'] !== 'string' || !/^[A-Za-z0-9-]{1,32}$/.test(d['national_id']))) throw new FieldError('national_id', 'national_id must be at most 32 letters, digits or dashes.');
      const a = d['address'];
      if (a != null && (!isObj(a) || Object.keys(a).some((k) => !['governorate', 'city', 'street'].includes(k)) || Object.values(a).some((v) => v != null && (typeof v !== 'string' || v.length > 128)))) {
        throw new FieldError('address', 'address must be an object with governorate, city and street strings of at most 128 characters.');
      }
      if (!reduceLang(d['lang'])) throw new FieldError('lang', "lang must be 'ar' or 'en'.");
    },
    upsert_product: (d) => {
      if (typeof d['code'] !== 'string' || !/^[A-Z0-9-]{1,32}$/.test(d['code'])) throw new FieldError('code', 'code must be 1 to 32 uppercase letters, digits or dashes.');
      const n = d['name'];
      if (!isObj(n) || [n['ar'], n['en']].some((t) => typeof t !== 'string' || !t.trim() || t.length > 128)) {
        throw new FieldError('name', 'name must be {"ar": …, "en": …} with non-empty texts of at most 128 characters.');
      }
      if (d['period'] !== 'month' && d['period'] !== 'year') throw new FieldError('period', "period must be 'month' or 'year'.");
    },
    create_invoice: (d, environment) => {
      refField(d['ecms_invoice_ref']);
      const c = d['customer_ref'];
      if (typeof c !== 'string' || !ECMS_REF_RE.test(c) || c.split(':')[2] !== environment) {
        throw new FieldError('customer_ref', "customer_ref must look like ecms:<instance>:<environment>:<tenantId> and name the call's environment.");
      }
      if (typeof d['product_code'] !== 'string' || !/^[A-Z0-9-]{1,32}$/.test(d['product_code'])) throw new FieldError('product_code', 'product_code must be 1 to 32 uppercase letters, digits or dashes.');
      if (!reduceLang(d['lang'])) throw new FieldError('lang', "lang must be 'ar' or 'en'.");
      const t = d['description'];
      if (!isObj(t) || [t['ar'], t['en']].some((x) => typeof x !== 'string' || x.length > 512) || ![t['ar'], t['en']].some((x) => typeof x === 'string' && x.trim())) {
        throw new FieldError('description', 'description must be {"ar": …, "en": …} with a non-empty text of at most 512 characters.');
      }
      const g = d['price_gross'];
      if (!twoDecimals(g) || g <= 0 || g > 1_000_000_000) throw new FieldError('price_gross', 'price_gross must be a positive number with at most 2 decimals.');
      for (const f of ['period_start', 'period_end', 'invoice_date', 'due_date']) if (!validDate(d[f])) throw new FieldError(f, `${f} must be a date (YYYY-MM-DD).`);
      if (String(d['period_end']) < String(d['period_start'])) throw new FieldError('period_end', 'period_end must not be before period_start.');
      if (String(d['due_date']) < String(d['invoice_date'])) throw new FieldError('due_date', 'due_date must not be before invoice_date.');
      const u = d['return_url'];
      if (typeof u !== 'string' || u.length > 2048 || /[\s\x00-\x1f]/.test(u) || !/^https?:\/\/[^/]+/i.test(u)) throw new FieldError('return_url', 'return_url must be an absolute http(s) URL.');
      if (d['send_email'] !== undefined && typeof d['send_email'] !== 'boolean') throw new FieldError('send_email', 'send_email must be a boolean.');
    },
    cancel_pending_reference: (d) => refField(d['ecms_invoice_ref']),
    cancel_invoice: (d) => {
      refField(d['ecms_invoice_ref']);
      if (d['reason'] != null && (typeof d['reason'] !== 'string' || d['reason'].length > 128)) throw new FieldError('reason', 'reason must be a string of at most 128 characters.');
    },
    credit_invoice: (d) => {
      refField(d['ecms_invoice_ref']);
      if (d['amount'] != null && (!twoDecimals(d['amount']) || d['amount'] <= 0)) throw new FieldError('amount', MSG['invalid_amount']!, 'invalid_amount');
      if (d['reason'] != null && (typeof d['reason'] !== 'string' || d['reason'].length > 128)) throw new FieldError('reason', 'reason must be a string of at most 128 characters.');
    },
    /* ---- v1.2 */
    create_order: (d, environment) => {
      refField(d['ecms_order_ref'], 'ecms_order_ref');
      refField(d['ecms_invoice_ref'], 'ecms_invoice_ref');
      if (typeof d['order_name'] !== 'string' || !ORDER_NAME_RE.test(d['order_name'])) throw new FieldError('order_name', 'order_name must look like ORD-<year>-<6 digits>.');
      const c = d['customer_ref'];
      if (typeof c !== 'string' || !ECMS_REF_RE.test(c) || c.split(':')[2] !== environment) {
        throw new FieldError('customer_ref', "customer_ref must look like ecms:<instance>:<environment>:<tenantId> and name the call's environment.");
      }
      // v1.4 (§24.1): exactly one of product_code and lines; a v1.3 Odoo knows only product_code (its required field)
      const withLines = this.env.lines && d['lines'] != null;
      if (this.env.lines && (d['product_code'] != null) === withLines) throw new FieldError('lines', 'give either product_code or lines, not both.');
      if (withLines) checkLines(d['lines'], this.env.maxLines);
      else if (typeof d['product_code'] !== 'string' || !PRODUCT_CODE_RE.test(d['product_code'])) throw new FieldError('product_code', 'product_code must be 1 to 32 uppercase letters, digits or dashes.');
      const t = d['description'];
      if (!isObj(t) || [t['ar'], t['en']].some((x) => typeof x !== 'string' || x.length > 512) || ![t['ar'], t['en']].some((x) => typeof x === 'string' && x.trim())) {
        throw new FieldError('description', 'description must be {"ar": …, "en": …} with a non-empty text of at most 512 characters.');
      }
      const g = d['price_gross'];
      if (!twoDecimals(g) || g <= 0 || g > 1_000_000_000) throw new FieldError('price_gross', 'price_gross must be a positive number with at most 2 decimals.');
      if (withLines && piastres(sumMoney((d['lines'] as OdooOrderLineRequest[]).map((l) => fakeLineTotal(l.price_unit_gross, l.quantity)))) !== piastres(g)) {
        throw new FieldError('lines', 'the line totals must add up to price_gross.');
      }
      if (d['period'] !== 'month' && d['period'] !== 'year') throw new FieldError('period', "period must be 'month' or 'year'.");
      for (const f of ['period_start', 'period_end', 'due_date']) if (!validDate(d[f])) throw new FieldError(f, `${f} must be a date (YYYY-MM-DD).`);
      if (String(d['period_end']) < String(d['period_start'])) throw new FieldError('period_end', 'period_end must not be before period_start.');
      const x = d['expires_at'];
      if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(x) || Number.isNaN(Date.parse(x)) || x.slice(0, 10) <= String(d['due_date'])) {
        throw new FieldError('expires_at', 'expires_at must be an ISO 8601 UTC date-time after due_date.');
      }
      const u = d['return_url'];
      if (typeof u !== 'string' || u.length > 2048 || /[\s\x00-\x1f]/.test(u) || !/^https?:\/\/[^/]+/i.test(u)) throw new FieldError('return_url', 'return_url must be an absolute http(s) URL.');
      if (!reduceLang(d['lang'])) throw new FieldError('lang', "lang must be 'ar' or 'en'.");
    },
    init_payment: (d) => {
      refField(d['ecms_order_ref'], 'ecms_order_ref');
      const method = d['method'];
      if (typeof method !== 'string' || !(CART_METHODS as string[]).includes(method)) throw new FieldError('method', "method must be 'card', 'pay_at_fawry', 'wallet' or 'myfawry'.");
      const card = (field: string) => new FieldError(field, MSG['invalid_card']!, 'invalid_card');
      if (method === 'card') {
        if (typeof d['token_id'] !== 'number' || !Number.isInteger(d['token_id'])) throw new FieldError('token_id', MSG['token_not_found']!, 'token_not_found', 404);
        return;
      }
      if (method === 'wallet') {
        const w = d['wallet'];
        if (!isObj(w) || (w['subtype'] !== 'r2p' && w['subtype'] !== 'qr')) throw card('wallet');
        if (w['subtype'] === 'r2p' && (typeof w['phone'] !== 'string' || !WALLET_PHONE_RE.test(w['phone']))) throw card('wallet');
      }
    },
    reset_payment: (d) => refField(d['ecms_order_ref'], 'ecms_order_ref'),
    cancel_order: (d) => {
      refField(d['ecms_order_ref'], 'ecms_order_ref');
      if (typeof d['reason'] !== 'string' || !d['reason'] || d['reason'].length > 128) throw new FieldError('reason', 'reason must be a string of 1 to 128 characters.');
    },
    delete_saved_card: (d) => {
      if (typeof d['customer_ref'] !== 'string' || !ECMS_REF_RE.test(d['customer_ref'])) throw new FieldError('customer_ref', MSG['token_not_found']!, 'token_not_found', 404);
      if (typeof d['token_id'] !== 'number' || !Number.isInteger(d['token_id'])) throw new FieldError('token_id', MSG['token_not_found']!, 'token_not_found', 404);
    },
    send_notification: (d) => {
      if (typeof d['phone_e164'] !== 'string' || !PHONE_RE.test(d['phone_e164'])) throw new FieldError('phone_e164', 'phone_e164 must be a phone number in E.164 format, e.g. +201012345678.');
      if (typeof d['template_code'] !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(d['template_code'])) throw new FieldError('template_code', 'template_code must be a short lowercase identifier, e.g. invoice_due.');
      if (!reduceLang(d['lang'])) throw new FieldError('lang', "lang must be 'ar' or 'en'.");
      const p = d['params'];
      if (!isObj(p) || Object.keys(p).length > 20 || Object.entries(p).some(([k, v]) => !/^[a-z][a-z0-9_]{0,31}$/.test(k) || !((typeof v === 'string' && v.length >= 1 && v.length <= 200) || (typeof v === 'number' && String(v).length <= 200)))) {
        throw new FieldError('params', 'params must be an object of at most 20 parameters whose values are texts or numbers of 1 to 200 characters.');
      }
      if (d['prefer'] !== undefined && !['sms_first', 'whatsapp_first', 'whatsapp_only'].includes(String(d['prefer']))) throw new FieldError('prefer', "prefer must be 'sms_first', 'whatsapp_first' or 'whatsapp_only'.");
    },
  };

  /* ------------------------------------------------------------------ the callnames */

  private readonly calls_: Record<string, (d: Record<string, unknown>, environment: Env, fault: FakeOdooFault | null) => Envelope> = {
    ping: (_d, environment) => this.ping(environment),
    send_otp: (d, environment, fault) => this.sendOtp(d, environment, fault),
    get_config: (_d, environment) => this.getConfig(environment),
    upsert_customer: (d, environment) => this.upsertCustomer(d, environment),
    upsert_product: (d, environment) => this.upsertProduct(d, environment),
    create_invoice: (d, environment) => this.createInvoice(d, environment),
    get_invoice: (d, environment) => {
      try {
        refField(d['ecms_invoice_ref']);
      } catch (e) {
        if (e instanceof FieldError) return this.fail(400, 'invalid_field', environment, { field: e.field });
        throw e;
      }
      const inv = this.invoiceOf(String(d['ecms_invoice_ref']), environment);
      return inv ? this.ok<OdooInvoice>(wire(inv, this.env.lines, this.env.linesMalformed), environment) : this.fail(404, 'invoice_not_found', environment);
    },
    get_invoices: (d, environment) => {
      const refs = d['refs'];
      if (!Array.isArray(refs) || refs.length < 1 || refs.length > 100 || refs.some((r) => typeof r !== 'string' || !REF_RE.test(r))) {
        return this.fail(400, 'invalid_field', environment, { field: 'refs' });
      }
      const unique = [...new Set(refs as string[])];
      const out: OdooGetInvoicesData = { invoices: [], missing: [] };
      for (const r of unique) {
        const inv = this.invoiceOf(r, environment);
        if (inv) out.invoices.push(wire(inv, this.env.lines, this.env.linesMalformed));
        else out.missing.push(r);
      }
      return this.ok(out, environment);
    },
    list_events: (d, environment) => this.listEvents(d, environment),
    refresh_pay_link: (d, environment) => {
      try {
        refField(d['ecms_invoice_ref']);
      } catch (e) {
        if (e instanceof FieldError) return this.fail(400, 'invalid_field', environment, { field: e.field });
        throw e;
      }
      const inv = this.invoiceOf(String(d['ecms_invoice_ref']), environment);
      if (!inv) return this.fail(404, 'invoice_not_found', environment);
      if (inv.payment_state === 'paid' || inv.payment_state === 'in_payment') return this.fail(409, 'invoice_paid', environment);
      if (inv.state === 'cancel' || inv.payment_state === 'reversed') return this.fail(409, 'invoice_cancelled', environment);
      return this.ok<OdooRefreshPayLinkData>({ pay_url: this.payUrl(inv) }, environment);
    },
    cancel_pending_reference: (d, environment) => this.cancelPendingReference(d, environment),
    cancel_invoice: (d, environment) => this.cancelInvoice(d, environment),
    credit_invoice: (d, environment) => this.creditInvoice(d, environment),
    send_notification: (d, environment, fault) => this.sendNotification(d, environment, fault),
    /* ---- v1.2 */
    create_order: (d, environment) => this.createOrder(d, environment),
    get_order: (d, environment) => this.readOrder(d, environment, (o) => this.ok({ order: this.orderWire(o) }, environment)),
    get_orders: (d, environment) => {
      const refs = d['refs'];
      if (!Array.isArray(refs) || refs.length < 1 || refs.length > 100 || refs.some((r) => typeof r !== 'string' || !REF_RE.test(r))) {
        return this.fail(400, 'invalid_field', environment, { field: 'refs' });
      }
      const out: OdooGetOrdersData = { orders: [], missing: [] };
      for (const r of [...new Set(refs as string[])]) {
        const o = this.orderOf(r, environment);
        if (o) out.orders.push(this.orderWire(o));
        else out.missing.push(r);
      }
      return this.ok(out, environment);
    },
    list_payment_methods: (d, environment) => this.readOrder(d, environment, (o) => this.ok<OdooListPaymentMethodsData>({ methods: this.methodsFor(o) }, environment)),
    init_payment: (d, environment) => this.initPayment(d, environment),
    start_card_tokenization: (d, environment) => this.startCardTokenization(d, environment),
    poll_payment: (d, environment) => this.readOrder(d, environment, (o) => this.pollPayment(o, d['display'] === true, environment)),
    reset_payment: (d, environment) => this.resetPayment(d, environment),
    cancel_order: (d, environment) => this.cancelOrder(d, environment),
    list_saved_cards: (d, environment) => {
      const c = d['customer_ref'];
      if (typeof c !== 'string' || !ECMS_REF_RE.test(c)) return this.fail(400, 'invalid_field', environment, { field: 'customer_ref' });
      if (this.dry(environment)) return this.ok<OdooListSavedCardsData>({ saved_cards: [] }, environment);
      const customer = this.customers.get(c);
      if (!customer || customer.environment !== environment) return this.fail(404, 'customer_not_found', environment);
      return this.ok<OdooListSavedCardsData>({ saved_cards: this.tokens.filter((t) => t.active && t.customerRef === c).map((t) => ({ token_id: t.tokenId, brand: t.brand, last_four: t.lastFour, label: `•••• ${t.lastFour}` })) }, environment);
    },
    delete_saved_card: (d, environment) => {
      if (this.dry(environment)) return this.fail(404, 'token_not_found', environment);
      const t = this.tokens.find((x) => x.active && x.tokenId === d['token_id'] && x.customerRef === d['customer_ref']);
      if (!t) return this.fail(404, 'token_not_found', environment);
      t.active = false;
      return this.ok({ deleted: true }, environment);
    },
  };

  private providers(environment: Env): { code: string; name: string; state: ProviderState }[] {
    if (this.env.providers) return this.env.providers;
    return environment === 'test' ? [{ code: 'demo', name: 'Demo', state: 'test' }] : [{ code: 'fawry', name: 'Fawry', state: 'enabled' }];
  }

  private company(environment: Env): { id: number; name: string; vat: string | null } {
    return { id: environment === 'test' ? 7 : 1, name: environment === 'test' ? 'ECMS Sandbox' : 'Mediafish', vat: '100200300' };
  }

  private ping(environment: Env): Envelope {
    const dry = this.dry(environment);
    const otp = { installed: this.env.otpInstalled, sms: !dry && this.env.otpInstalled && this.env.sms, whatsapp_ar: !dry && this.env.otpInstalled && this.env.whatsappAr, whatsapp_en: !dry && this.env.otpInstalled && this.env.whatsappEn };
    const data = dry
      ? {
        environment, company: { id: 0, name: 'ECMS Dry Run', vat: null }, currency: 'EGP', journal_ok: true, journal: { id: 0, name: 'اشتراكات ECMS', code: 'ECMS' },
        tax: { id: 0, name: 'VAT 14% (incl.)', amount: 14.0, price_include: true }, tax_ok: true, outstanding_account_ok: true, portal_payment_enabled: true,
        providers: [{ code: 'demo', name: 'Demo', state: 'test' }], otp, schema_version: '1.0', server_time: isoSec(this.now()),
      }
      : {
        environment, company: this.company(environment), currency: this.env.currency,
        journal_ok: this.env.journalOk, journal: this.env.journalOk ? { id: 31, name: 'اشتراكات ECMS', code: 'ECMS' } : null,
        tax: this.env.taxOk ? { id: 55, name: 'VAT 14% (incl.)', amount: 14.0, price_include: true } : null, tax_ok: this.env.taxOk,
        outstanding_account_ok: this.env.outstandingAccountOk, portal_payment_enabled: this.env.portalPaymentEnabled,
        providers: this.providers(environment), otp, schema_version: '1.0', server_time: isoSec(this.now()),
      };
    // 19.0.1.3.0 (§7A), additive
    return this.envelope(200, null, { ...data, invoice_product: this.invoiceProductInfo(environment) }, environment);
  }

  private sendOtp(d: Record<string, unknown>, environment: Env, fault: FakeOdooFault | null): Envelope {
    if (!this.env.otpInstalled) return this.fail(501, 'otp_not_installed', environment);
    if (this.dry(environment)) return this.ok({ sent: false, channel: null, reason_code: 'dry_run' }, environment);
    if (fault?.kind === 'not_sent') return this.ok({ sent: false, channel: null, reason_code: 'sms_failed' }, environment);
    const lang = String(d['lang']);
    const channel = this.route(lang, typeof d['prefer'] === 'string' ? d['prefer'] : 'sms_first');
    if (!channel.channel) return this.ok({ sent: false, channel: null, reason_code: channel.reason }, environment);
    this.deliveries.push({
      at: new Date(this.now()).toISOString(), key: String(d['idempotency_key']), phone: String(d['phone_e164']), code: String(d['code']), channel: channel.channel,
      purpose: String(d['purpose']), lang, smsText: channel.channel === 'sms' && typeof d['sms_text'] === 'string' ? d['sms_text'] : null, isResend: d['is_resend'] === true,
    });
    return this.ok({ sent: true, channel: channel.channel, reason_code: channel.reason }, environment);
  }

  /** The channel order of `prefer` against the configured channels: the first that works, and why the first tried did not. */
  private route(lang: string, prefer: string): { channel: 'sms' | 'whatsapp' | null; reason: string | null } {
    const wa = reduceLang(lang) === 'en' ? this.env.whatsappEn : this.env.whatsappAr;
    const order: ('sms' | 'whatsapp')[] = prefer === 'whatsapp_only' ? ['whatsapp'] : prefer === 'whatsapp_first' ? ['whatsapp', 'sms'] : ['sms', 'whatsapp'];
    let reason: string | null = null;
    for (const ch of order) {
      if (ch === 'sms' ? this.env.sms : wa) return { channel: ch, reason };
      reason ??= ch === 'sms' ? 'sms_not_configured' : 'whatsapp_template_unusable';
    }
    return { channel: null, reason };
  }

  private getConfig(environment: Env): Envelope {
    const dry = this.dry(environment);
    const methods: OdooGetConfigData['payment_methods'] = dry
      ? [{ code: 'card', provider: 'demo', provider_state: 'test' }]
      : (this.env.paymentMethods ?? (environment === 'test' ? ['card'] : FAWRY_METHODS)).map((code) => ({
        code, provider: environment === 'test' ? 'demo' : 'fawry', provider_state: environment === 'test' ? 'test' : 'enabled',
      }));
    const data: OdooGetConfigData = {
      environment,
      company: dry ? { id: 0, name: 'ECMS Dry Run', vat: null } : this.company(environment),
      currency: dry ? 'EGP' : this.env.currency,
      journal: dry || this.env.journalOk ? { id: dry ? 0 : 31, name: 'اشتراكات ECMS', code: 'ECMS' } : null,
      tax: dry || this.env.taxOk ? { id: dry ? 0 : 55, name: 'VAT 14% (incl.)', amount: 14.0, price_include: true } : null,
      pay_page_base_url: dry ? null : `${this.baseUrl}${this.env.portalFallback ? '/my/invoices/' : '/ecms/pay/'}`,
      portal_payment_enabled: dry ? true : this.env.portalPaymentEnabled,
      payment_methods: methods,
    };
    if (this.env.cart) data.cart = this.cartConfig(environment);
    // 19.0.1.3.0 (§7A), additive
    return this.ok({ ...data, invoice_product: this.invoiceProductInfo(environment) }, environment);
  }

  /** `invoice_product` of ping / get_config: `{configured, name}` (its English name; not configured in a dry run). */
  private invoiceProductInfo(environment: Env): { configured: boolean; name: string | null } {
    return this.env.invoiceProduct && !this.dry(environment) ? { configured: true, name: INVOICE_PRODUCT.name } : { configured: false, name: null };
  }

  /**
   * The environment can book (`_ecms_not_configured`): the journal (when asked), the tax — and, api 19.0.1.5.1 (the
   * second Phase 10 review), the company keeping its books in EGP (`/__env {currency}`).
   */
  private configured(environment: Env, journal = true): boolean {
    return this.dry(environment) || (this.env.currency === 'EGP' && (!journal || this.env.journalOk) && this.env.taxOk);
  }

  private upsertCustomer(d: Record<string, unknown>, environment: Env): Envelope {
    if (this.dry(environment)) return this.ok<OdooUpsertCustomerData>({ partner_id: 0, created: true }, environment);
    const ref = String(d['ecms_ref']);
    if (this.env.foreignRefs.includes(ref)) return this.fail(409, 'customer_ref_conflict', environment);
    const prev = this.customers.get(ref);
    const merged: Record<string, unknown> = { ...(prev?.data ?? {}) };
    for (const [k, v] of Object.entries(d)) if (k !== 'idempotency_key' && v !== undefined && v !== null) merged[k] = v;
    merged['lang'] = reduceLang(d['lang']);
    if (prev) {
      prev.data = merged;
      return this.ok<OdooUpsertCustomerData>({ partner_id: prev.partnerId, created: false }, environment);
    }
    const partnerId = ++this.seq.partner;
    this.customers.set(ref, { partnerId, environment, data: merged });
    return this.ok<OdooUpsertCustomerData>({ partner_id: partnerId, created: true }, environment);
  }

  private upsertProduct(d: Record<string, unknown>, environment: Env): Envelope {
    if (this.dry(environment)) return this.ok<OdooUpsertProductData>({ product_id: 0, created: true }, environment);
    if (!this.configured(environment, false)) return this.fail(503, 'environment_not_configured', environment);
    // an invoice product (§7A): validated, keyed and replayed as before, but nothing is created or changed
    if (this.env.invoiceProduct) return this.ok<OdooUpsertProductData>({ product_id: INVOICE_PRODUCT.id[environment], created: false }, environment);
    const key = `${environment}:${String(d['code'])}`;
    const prev = this.products.get(key);
    if (prev) {
      Object.assign(prev, { name: d['name'], period: String(d['period']) });
      return this.ok<OdooUpsertProductData>({ product_id: prev.productId, created: false }, environment);
    }
    const productId = ++this.seq.product;
    this.products.set(key, { productId, name: d['name'], period: String(d['period']) });
    return this.ok<OdooUpsertProductData>({ product_id: productId, created: true }, environment);
  }

  private createInvoice(d: Record<string, unknown>, environment: Env): Envelope {
    const ref = String(d['ecms_invoice_ref']);
    const gross = Number(d['price_gross']);
    const returnUrl = String(d['return_url']);
    const pattern = this.env.returnUrlPattern ? new RegExp(this.env.returnUrlPattern.startsWith('^') ? this.env.returnUrlPattern : `^(?:${this.env.returnUrlPattern})`) : null;
    if (!pattern || !pattern.test(returnUrl)) return this.fail(400, 'invalid_return_url', environment);
    if (this.dry(environment)) {
      const untaxed = round2(gross / 1.14);
      return this.ok<OdooCreateInvoiceData>({
        move_id: 0, name: `DRYRUN/${ref.slice(0, 8)}`, ecms_invoice_ref: ref, state: 'posted', currency: 'EGP', amount_total: gross, amount_untaxed: untaxed,
        amount_tax: round2(gross - untaxed), amount_residual: gross, payment_state: 'not_paid', pay_url: null, created: true,
      }, environment);
    }
    if (!this.configured(environment)) return this.fail(503, 'environment_not_configured', environment);
    const customerRef = String(d['customer_ref']);
    if (this.env.foreignRefs.includes(ref)) return this.fail(409, 'invoice_ref_conflict', environment);
    const existing = this.invoices.get(ref);
    if (existing) {
      if (existing.environment !== environment || existing.customerRef !== customerRef || existing.priceGross !== gross) return this.fail(409, 'invoice_ref_conflict', environment);
      return this.ok<OdooCreateInvoiceData>(this.createReply(existing, false), environment);
    }
    const customer = this.customers.get(customerRef);
    if (!customer || customer.environment !== environment) return this.fail(404, 'customer_not_found', environment);
    if (!this.env.invoiceProduct && !this.products.has(`${environment}:${String(d['product_code'])}`)) return this.fail(404, 'product_not_found', environment);
    const total = round2(gross + this.env.amountDrift);
    if (total !== gross) return this.fail(503, 'environment_not_configured', environment);
    const untaxed = round2(total / 1.14);
    const moveId = ++this.seq.move;
    const inv: FakeInvoice = {
      ecms_invoice_ref: ref, move_id: moveId, name: `ECMS/2026/${String(++this.seq.name).padStart(5, '0')}`, environment, state: 'posted', payment_state: 'not_paid',
      currency: 'EGP', amount_total: total, amount_untaxed: untaxed, amount_tax: round2(total - untaxed), amount_residual: total, overpaid_amount: 0,
      invoice_date: String(d['invoice_date']), due_date: String(d['due_date']), period_start: String(d['period_start']), period_end: String(d['period_end']),
      payments: [], pending_transactions: [], credit_notes: [], pdf_url: null,
      customerRef, productCode: String(d['product_code']), priceGross: gross, returnUrl, token: randomBytes(16).toString('hex'), credited: 0, refusing: new Set(),
      // v1.4 (§24.5): a v1.1 create_invoice invoice has ONE line. Its code: the request's (19.0.1.5.0 keeps it on every
      // line); booked on the invoice product before 19.0.1.5.0 (lines off) no code was kept → "" for ever
      bookedLines: [{
        product_code: this.env.invoiceProduct && !this.env.lines ? '' : String(d['product_code']), description: textIn(d['description'], this.partnerLang(customerRef, String(d['lang']))), quantity: 1, price_unit_gross: gross,
        amount_total: total, ...fakeVatSplit(total),
      }],
    };
    inv.pdf_url = `${this.baseUrl}/my/invoices/${moveId}?access_token=${inv.token}&report_type=pdf&download=true`;
    this.invoices.set(ref, inv);
    return this.ok<OdooCreateInvoiceData>(this.createReply(inv, true), environment);
  }

  private createReply(inv: FakeInvoice, created: boolean): OdooCreateInvoiceData {
    return {
      move_id: inv.move_id, name: inv.name, ecms_invoice_ref: inv.ecms_invoice_ref, state: inv.state, currency: 'EGP', amount_total: inv.amount_total,
      amount_untaxed: inv.amount_untaxed, amount_tax: inv.amount_tax, amount_residual: inv.amount_residual, payment_state: inv.payment_state, pay_url: this.payUrl(inv), created,
    };
  }

  payUrl(inv: FakeInvoice): string {
    return `${this.baseUrl}${this.env.portalFallback ? '/my/invoices/' : '/ecms/pay/'}${inv.move_id}?access_token=${inv.token}`;
  }

  /** An invoice of this client and environment (dry run: none). */
  private invoiceOf(ref: string, environment: Env): FakeInvoice | null {
    if (this.dry(environment)) return null;
    const inv = this.invoices.get(ref);
    return inv && inv.environment === environment ? inv : null;
  }

  private listEvents(d: Record<string, unknown>, environment: Env): Envelope {
    const cursor = d['cursor'] ?? null;
    let after = 0;
    if (cursor !== null) {
      const id = typeof cursor === 'string' ? decodeCursor(cursor) : null;
      if (id === null) return this.fail(400, 'invalid_field', environment, { field: 'cursor' });
      after = id;
    }
    const limit = d['limit'] ?? 100;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 200) return this.fail(400, 'invalid_field', environment, { field: 'limit' });
    if (this.dry(environment)) return this.ok<OdooListEventsData>({ events: [], next_cursor: cursor as string | null, has_more: false }, environment);
    const mine = this.events.filter((e) => e.environment === environment && e.seq > after);
    const page = mine.slice(0, limit);
    const out: OdooListEventsData = {
      events: page.map((e) => ({ event_id: e.event_id, type: e.type, ecms_invoice_ref: e.ecms_invoice_ref, ...(e.ecms_order_ref ? { ecms_order_ref: e.ecms_order_ref } : {}), occurred_at: e.occurred_at })),
      next_cursor: page.length ? encodeCursor(page.at(-1)!.seq) : (cursor as string | null),
      has_more: mine.length > page.length,
    };
    return this.ok(out, environment);
  }

  private cancelPendingReference(d: Record<string, unknown>, environment: Env): Envelope {
    if (this.dry(environment)) return this.fail(409, 'no_pending_reference', environment);
    const inv = this.invoiceOf(String(d['ecms_invoice_ref']), environment);
    if (!inv) return this.fail(404, 'invoice_not_found', environment);
    if (inv.payment_state === 'paid' || inv.payment_state === 'in_payment') return this.fail(409, 'invoice_paid', environment);
    if (!inv.pending_transactions.length) return this.fail(409, 'no_pending_reference', environment);
    if (inv.pending_transactions.some((t) => inv.refusing.has(String(t.reference)))) return this.fail(502, 'provider_error', environment);
    const last = inv.pending_transactions.at(-1)!;
    inv.pending_transactions = [];
    return this.ok<OdooCancelPendingReferenceData>({ cancelled: true, method: last.method, reference: last.reference }, environment);
  }

  private cancelInvoice(d: Record<string, unknown>, environment: Env): Envelope {
    const cancelled: OdooCancelInvoiceData = { state: 'cancel', method: 'cancelled', credit_note: null };
    if (this.dry(environment)) return this.ok(cancelled, environment);
    const inv = this.invoiceOf(String(d['ecms_invoice_ref']), environment);
    if (!inv) return this.fail(404, 'invoice_not_found', environment);
    if (inv.state === 'cancel') return this.ok(cancelled, environment);
    const lastCredit = (): OdooCancelInvoiceData => {
      const cn = [...inv.credit_notes].reverse().find((c) => c.state === 'posted')!;
      return { state: 'posted', payment_state: 'reversed', method: 'credit_note', credit_note: { move_id: cn.move_id, name: cn.name ?? '' } };
    };
    if (inv.payment_state === 'reversed') return this.ok(lastCredit(), environment);
    const moneyIn = inv.payments.reduce((s, p) => s + p.amount, 0) > 0;
    if (inv.payment_state === 'paid' || inv.payment_state === 'in_payment' || (inv.payment_state === 'partial' && moneyIn)) return this.fail(409, 'invoice_paid', environment);
    if (inv.pending_transactions.length) return this.fail(409, 'payment_pending', environment);
    if (inv.credited > 0 || this.env.hashLocked) {
      this.credit(inv, round2(inv.amount_total - inv.credited));
      return this.ok(lastCredit(), environment);
    }
    inv.state = 'cancel';
    this.emit(inv, 'invoice.cancelled');
    return this.ok(cancelled, environment);
  }

  private creditInvoice(d: Record<string, unknown>, environment: Env): Envelope {
    const amount = d['amount'] == null ? null : Number(d['amount']);
    if (this.dry(environment)) {
      return this.ok<OdooCreditInvoiceData>({ credit_note: { move_id: 0, name: 'DRYRUN/RECMS', amount_total: amount, state: 'posted' }, invoice: { payment_state: 'not_paid', amount_residual: null } }, environment);
    }
    const inv = this.invoiceOf(String(d['ecms_invoice_ref']), environment);
    if (!inv) return this.fail(404, 'invoice_not_found', environment);
    if (inv.state !== 'posted') return this.fail(409, 'invoice_not_posted', environment);
    const left = round2(inv.amount_total - inv.credited);
    const amt = amount ?? left;
    if (left <= 0 || amt > left) return this.fail(400, 'invalid_amount', environment);
    const cn = this.credit(inv, amt);
    return this.ok<OdooCreditInvoiceData>({ credit_note: { move_id: cn.move_id, name: cn.name ?? '', amount_total: cn.amount_total, state: 'posted' }, invoice: { payment_state: inv.payment_state, amount_residual: inv.amount_residual } }, environment);
  }

  /** A posted credit note of `amount`, reconciled while the invoice is open; emits invoice.credited. */
  private credit(inv: FakeInvoice, amount: number): OdooCreditNoteRef {
    const cn: OdooCreditNoteRef = { move_id: ++this.seq.move, name: `RECMS/2026/${String(++this.seq.credit).padStart(5, '0')}`, amount_total: round2(amount), state: 'posted' };
    inv.credit_notes.push(cn);
    inv.credited = round2(inv.credited + amount);
    const paid = inv.payment_state === 'paid' || inv.payment_state === 'in_payment';
    if (!paid) {
      inv.amount_residual = round2(Math.max(0, inv.amount_residual - amount));
      const moneyIn = inv.payments.reduce((s, p) => s + p.amount, 0) > 0;
      inv.payment_state = inv.amount_residual <= 0 ? (moneyIn ? 'paid' : 'reversed') : 'partial';
    }
    this.emit(inv, 'invoice.credited');
    return cn;
  }

  private sendNotification(d: Record<string, unknown>, environment: Env, fault: FakeOdooFault | null): Envelope {
    if (!this.env.otpInstalled) return this.fail(501, 'otp_not_installed', environment);
    const code = String(d['template_code']);
    const required = this.env.templates ? this.env.templates[code] : [];
    if (!required) return this.fail(404, 'template_not_found', environment);
    const params = d['params'] as Record<string, unknown>;
    if (required.some((k) => !(k in params))) return this.fail(400, 'invalid_field', environment, { field: 'params' });
    if (this.dry(environment)) return this.ok<OdooSendNotificationData>({ sent: false, channel: null, reason_code: 'dry_run' }, environment);
    if (fault?.kind === 'not_sent') return this.ok<OdooSendNotificationData>({ sent: false, channel: null, reason_code: 'sms_failed' }, environment);
    const lang = String(reduceLang(d['lang']));
    const r = this.route(lang, typeof d['prefer'] === 'string' ? d['prefer'] : 'whatsapp_first');
    if (!r.channel) return this.ok<OdooSendNotificationData>({ sent: false, channel: null, reason_code: r.reason }, environment);
    this.notifications.push({ at: new Date(this.now()).toISOString(), key: String(d['idempotency_key']), phone: String(d['phone_e164']), templateCode: code, lang, params, channel: r.channel });
    return this.ok<OdooSendNotificationData>({ sent: true, channel: r.channel, reason_code: r.reason }, environment);
  }

  /* ------------------------------------------------------------------ v1.2: orders and payments (§16–§22) */

  /** The client's cart methods in this environment: an express_checkout card provider is never one (§19.1). */
  private cartMethodsOf(_environment: Env): CartMethod[] {
    return (this.env.cartMethods ?? CART_METHODS).filter((m) => m !== 'card' || this.env.cardMode === 'server_side');
  }

  private cardProviderState(environment: Env): 'enabled' | 'test' {
    return this.env.cardProviderState ?? (environment === 'test' ? 'test' : 'enabled');
  }

  private cartConfig(environment: Env): OdooCartConfig {
    // v1.4 (§24.4): `lines` / `max_lines` (also in a dry run: validation only); a v1.3 cart addon leaves them out
    const lines: Pick<OdooCartConfig, 'lines' | 'max_lines'> = this.env.lines ? { lines: true, max_lines: this.env.maxLines } : {};
    if (this.dry(environment)) return { available: false, card_entry: this.env.cardEntry as OdooCartConfig['card_entry'], saved_cards: false, methods: [], reference_hours: this.env.referenceHours, card_mode: null, ...lines };
    const methods = this.cartMethodsOf(environment);
    return {
      // cart 19.0.1.2.1: a company that does not keep its books in EGP is not configured — the cart is not available
      available: methods.length > 0 && this.env.currency === 'EGP', card_entry: this.env.cardEntry as OdooCartConfig['card_entry'], saved_cards: methods.includes('card'), methods, reference_hours: this.env.referenceHours,
      card_mode: methods.includes('card') ? 'server_side' : (this.env.cartMethods ?? CART_METHODS).includes('card') && this.env.cardMode === 'express_checkout' ? 'express_checkout' : null,
      ...lines,
    };
  }

  private methodsFor(o: FakeOrder): OdooPaymentMethodInfo[] {
    if (o.state === 'paid' || o.state === 'cancelled' || o.state === 'expired') return [];
    return this.cartMethodsOf(o.environment).map((code): OdooPaymentMethodInfo => {
      if (code === 'card') return { code, rail: 'creditcard', provider: 'fawry', provider_state: this.cardProviderState(o.environment), mode: 'server_side', saved_cards: true };
      if (code === 'pay_at_fawry') return { code, reference_hours: this.env.referenceHours };
      if (code === 'wallet') return { code, subtypes: ['r2p', 'qr'] };
      return { code };
    });
  }

  /** An order of this client and environment (dry run: none). */
  orderOf(ref: string, environment: Env): FakeOrder | null {
    if (this.dry(environment)) return null;
    const o = this.orders.get(ref);
    return o && o.environment === environment ? o : null;
  }

  private readOrder(d: Record<string, unknown>, environment: Env, then: (o: FakeOrder) => Envelope): Envelope {
    try {
      refField(d['ecms_order_ref'], 'ecms_order_ref');
    } catch (e) {
      if (e instanceof FieldError) return this.fail(400, 'invalid_field', environment, { field: e.field });
      throw e;
    }
    const o = this.orderOf(String(d['ecms_order_ref']), environment);
    return o ? then(o) : this.fail(404, 'order_not_found', environment);
  }

  private currentTx(o: FakeOrder): FakeTx | null {
    return o.txs.at(-1) ?? null;
  }

  /** The money arrived but Odoo has not booked it yet (O2: the order stays pending, `attempt.booked: false`). */
  private unbooked(o: FakeOrder): boolean {
    const t = this.currentTx(o);
    return !!t && t.state === 'done' && !t.booked && o.state !== 'paid';
  }

  /** The current transaction while it is live (draft / pending). */
  private liveTx(o: FakeOrder): FakeTx | null {
    const t = this.currentTx(o);
    return t && (t.state === 'draft' || t.state === 'pending') ? t : null;
  }

  private txByKey(key: string): { order: FakeOrder; tx: FakeTx } | null {
    for (const o of this.orders.values()) {
      const tx = o.txs.find((t) => t.attemptKey === key);
      if (tx) return { order: o, tx };
    }
    return null;
  }

  private txById(id: number): { order: FakeOrder; tx: FakeTx } | null {
    for (const o of this.orders.values()) {
      const tx = o.txs.find((t) => t.id === id);
      if (tx) return { order: o, tx };
    }
    return null;
  }

  /** An order line as echoed (`/__env {linesEchoDrift}`: the product's line with another quantity / unit price). */
  private echoLine(l: OdooOrderLine): OdooOrderLine {
    const d = this.env.linesEchoDrift;
    if (!d || d.product_code !== l.product_code) return l;
    const quantity = d.quantity ?? l.quantity;
    const unit = d.price_unit_gross ?? l.price_unit_gross;
    return { ...l, quantity, price_unit_gross: unit, amount_gross: round2(quantity * unit) };
  }

  /** The order object of §17 (never card data, a phone, a display or the 3DS URL). */
  orderWire(o: FakeOrder): OdooOrder {
    const t = this.currentTx(o);
    const inv = this.invoices.get(o.invoiceRef);
    const attempt: OdooOrderAttempt | null = t ? {
      attempt_key: t.attemptKey, method: t.method, state: t.state, reference: t.reference, expires_at: t.expiresAt, error: t.error, card_saved_needs_cvv: false,
      token_id: t.tokenId, booked: t.booked, started_at: t.startedAt,
    } : null;
    return {
      ecms_order_ref: o.ref, ecms_invoice_ref: o.invoiceRef, order_id: o.orderId, name: o.name, environment: o.environment, state: o.state, currency: this.env.currency,
      price_gross: o.priceGross, amount_untaxed: o.amountUntaxed, amount_tax: o.amountTax, period: o.period, period_start: o.periodStart, period_end: o.periodEnd,
      due_date: o.dueDate, expires_at: o.expiresAt, method: t?.method ?? null, attempts: o.txs.length, attempt, paid_at: o.paidAt, paid_after_cancel: o.paidAfterCancel,
      booking_error: o.bookingError, invoice: inv ? { ...wire(inv, this.env.lines, this.env.linesMalformed), currency: this.env.currency } : null,
      // v1.4 (§24.3): every order object carries its lines (a v1.3 order: one line); a v1.3 Odoo has no such key
      ...(this.env.lines ? { lines: o.lines.map((l) => this.echoLine({ ...l, description: { ...l.description } })) } : {}),
    };
  }

  private createOrder(d: Record<string, unknown>, environment: Env): Envelope {
    const ref = String(d['ecms_order_ref']);
    const invoiceRef = String(d['ecms_invoice_ref']);
    const gross = Number(d['price_gross']);
    const returnUrl = String(d['return_url']);
    const pattern = this.env.returnUrlPattern ? new RegExp(this.env.returnUrlPattern.startsWith('^') ? this.env.returnUrlPattern : `^(?:${this.env.returnUrlPattern})`) : null;
    if (!pattern || !pattern.test(returnUrl)) return this.fail(400, 'invalid_return_url', environment);
    // v1.4 (§24.1): the lines as Odoo stores them (a v1.3 request: ONE line of its product at price_gross, quantity 1)
    const viaLines = this.env.lines && Array.isArray(d['lines']);
    const lines = viaLines
      ? (d['lines'] as OdooOrderLineRequest[]).map(orderLine)
      : [orderLine({ product_code: String(d['product_code']), description: d['description'] as OdooOrderLineRequest['description'], quantity: 1, price_unit_gross: gross })];
    // the order's split = the sum of its lines' (may differ by 0.01 from round(price_gross / 1.14, 2), §24.6)
    const untaxed = sumMoney(lines.map((l) => l.amount_untaxed));
    const base = (): FakeOrder => ({
      ref, invoiceRef, orderId: 0, name: String(d['order_name']), environment, state: 'open', customerRef: String(d['customer_ref']), productCode: lines[0]!.product_code,
      priceGross: gross, amountUntaxed: untaxed, amountTax: (piastres(gross) - piastres(untaxed)) / 100, period: d['period'] === 'year' ? 'year' : 'month', periodStart: String(d['period_start']),
      periodEnd: String(d['period_end']), dueDate: String(d['due_date']), expiresAt: String(d['expires_at']), returnUrl, description: d['description'],
      lang: String(reduceLang(d['lang'])), txs: [], paidAt: null, paidAfterCancel: false, bookingError: null, lines, viaLines,
    });
    if (this.dry(environment)) return this.ok<OdooCreateOrderData>({ order: this.orderWire(base()), created: true }, environment);
    if (!this.configured(environment, false)) return this.fail(503, 'environment_not_configured', environment);
    if (this.env.foreignRefs.includes(ref)) return this.fail(409, 'order_ref_conflict', environment);
    const existing = this.orders.get(ref);
    if (existing) {
      // the natural key: v1.3's fields and the same lines (product, quantity, unit price, in order; never the
      // descriptions — O1 item 16). cart 19.0.1.2.1 (the second Phase 10 review): a v1.3 request (`product_code`)
      // compares too, as its one line [(product_code, 1, price_gross)] — another product → order_ref_conflict; a v1.3
      // Odoo (`lines: false`) never compared lines
      const same = existing.environment === environment && existing.customerRef === String(d['customer_ref']) && existing.priceGross === gross
        && existing.period === d['period'] && existing.periodStart === String(d['period_start']) && existing.periodEnd === String(d['period_end']) && existing.invoiceRef === invoiceRef
        && (!this.env.lines || sameLines(existing.lines, lines));
      return same ? this.ok<OdooCreateOrderData>({ order: this.orderWire(existing), created: false }, environment) : this.fail(409, 'order_ref_conflict', environment);
    }
    if (this.env.foreignRefs.includes(invoiceRef) || this.invoices.has(invoiceRef) || [...this.orders.values()].some((o) => o.invoiceRef === invoiceRef)) {
      return this.fail(409, 'invoice_ref_conflict', environment);
    }
    const customer = this.customers.get(String(d['customer_ref']));
    if (!customer || customer.environment !== environment) return this.fail(404, 'customer_not_found', environment);
    // every line's product must exist in the environment's company (v1.4: the first unknown one is named) — unless the
    // environment has an invoice product: then no code is looked up (§7A)
    const unknown = this.env.invoiceProduct ? undefined : lines.find((l) => !this.products.has(`${environment}:${l.product_code}`));
    if (unknown) return this.fail(404, 'product_not_found', environment, viaLines ? { product_code: unknown.product_code } : {});
    // the snapshot tax computes the total (per line, Σ total_included): a misconfigured tax (amountDrift) books nothing
    if (round2(gross + this.env.amountDrift) !== gross) return this.fail(503, 'environment_not_configured', environment);
    const open = [...this.orders.values()].find((o) => o.environment === environment && o.customerRef === String(d['customer_ref']) && (o.state === 'open' || o.state === 'pending'));
    if (open) return this.fail(409, 'order_open', environment, { ecms_order_ref: open.ref });
    const o = { ...base(), orderId: ++this.seq.order };
    this.orders.set(ref, o);
    return this.ok<OdooCreateOrderData>({ order: this.orderWire(o), created: true }, environment);
  }

  private nextReference(): string {
    return String(7_700_000_000 + ++this.seq.reference);
  }

  private newTx(o: FakeOrder, key: string, method: CartMethod): FakeTx {
    const tx: FakeTx = {
      id: ++this.seq.tx, attemptKey: key, method, state: 'draft', reference: null, expiresAt: null, error: null, tokenId: null, booked: false,
      startedAt: isoSec(this.now()), threeDs: null, walletSubtype: null, lastPoll: null, late: false, awaitCron: false, refusing: false,
    };
    o.txs.push(tx);
    return tx;
  }

  /** A live attempt (a reference, a wallet request, a 3DS page): the order is pending (order.pending). */
  private makePending(o: FakeOrder, tx: FakeTx): void {
    tx.state = 'pending';
    if (o.state === 'open') o.state = 'pending';
    this.emitOrder(o, 'order.pending');
  }

  /** The attempt failed (declined, 3DS failed, expired, cancelled): the order is open again (order.failed). */
  private failTx(o: FakeOrder, tx: FakeTx, state: 'error' | 'cancel', error: NonNullable<OdooOrderAttempt['error']>): void {
    tx.state = state;
    tx.error = error;
    if (o.state === 'pending') o.state = 'open';
    this.emitOrder(o, 'order.failed');
  }

  private initPayment(d: Record<string, unknown>, environment: Env): Envelope {
    const o = this.orderOf(String(d['ecms_order_ref']), environment);
    if (!o) return this.fail(404, 'order_not_found', environment);
    if (o.state === 'paid') return this.fail(409, 'order_paid', environment);
    if (o.state === 'cancelled' || o.state === 'expired') return this.fail(409, 'order_closed', environment);
    if (this.unbooked(o)) return this.fail(409, 'order_paid', environment);
    if (this.liveTx(o)) return this.fail(409, 'payment_in_progress', environment);
    const method = d['method'] as CartMethod;
    if (!this.cartMethodsOf(environment).includes(method)) return this.fail(400, 'method_unavailable', environment);
    let token: FakeToken | null = null;
    if (method === 'card' && d['token_id'] != null) {
      token = this.tokens.find((t) => t.active && t.tokenId === d['token_id'] && t.customerRef === o.customerRef) ?? null;
      if (!token) return this.fail(404, 'token_not_found', environment);
    }
    // phase 1: the draft transaction is committed before Fawry is called (two-phase)
    const tx = this.newTx(o, String(d['idempotency_key']), method);
    // phase 2: «Fawry» — a card is a token charge without a CVV, 3DS on (v1.3, §23.3)
    if (method === 'card' && token) {
      tx.tokenId = token.tokenId;
      if (token.charge === 'decline') {
        this.failTx(o, tx, 'error', 'declined');
        return this.fail(402, 'payment_declined', environment, { reason: 'declined' });
      }
      if (token.charge === 'frictionless') {
        this.book(o, tx);
        return this.ok<OdooInitPaymentData>({ status: 'paid', order: this.orderWire(o) }, environment);
      }
      if (token.charge === 'unanswered') {
        // Fawry answered 200 without PAID and no 3DS page: the attempt stays pending, the poll / the webhook settle it
        this.makePending(o, tx);
        return this.fail(502, 'provider_error', environment);
      }
      tx.threeDs = 'charge';
      this.makePending(o, tx);
      return this.ok<OdooInitPaymentData>({ status: 'redirect_3ds', order: this.orderWire(o), redirect_url: this.threeDsUrl(tx) }, environment);
    }
    tx.reference = this.nextReference();
    if (method === 'pay_at_fawry') tx.expiresAt = isoSec(this.now() + this.env.referenceHours * 3600_000);
    if (method === 'wallet') tx.walletSubtype = (d['wallet'] as { subtype: 'r2p' | 'qr' }).subtype;
    this.makePending(o, tx);
    return this.ok<OdooInitPaymentData>(this.pendingReply(o, tx), environment);
  }

  private threeDsUrl(tx: FakeTx): string {
    return `${this.baseUrl}/__fawry/3ds/${tx.id}`;
  }

  /** The init_payment answer of a live (pending) attempt. */
  private pendingReply(o: FakeOrder, tx: FakeTx): OdooInitPaymentData {
    const order = this.orderWire(o);
    if (tx.method === 'card') return { status: 'redirect_3ds', order, redirect_url: this.threeDsUrl(tx) };
    if (tx.method === 'pay_at_fawry') return { status: 'awaiting_offline_payment', order, reference: tx.reference!, expires_at: tx.expiresAt, amount: o.priceGross };
    if (tx.method === 'wallet') return tx.walletSubtype === 'qr' ? { status: 'awaiting_wallet_scan', order, wallet_qr: QR_PNG, reference: tx.reference } : { status: 'awaiting_wallet_approval', order };
    return { status: 'awaiting_myfawry', order, deep_link: `myfawry://pay?ref=${tx.reference}`, qr: QR_PNG, reference: tx.reference };
  }

  /** A replay of init_payment: rebuilt from the attempt's transaction as it is now (no body was stored). */
  private initReplay(o: FakeOrder, tx: FakeTx, environment: Env): Envelope {
    if (tx.state === 'pending' && tx.method === 'card' && !tx.threeDs) return this.fail(502, 'provider_error', environment);
    if (tx.state === 'pending') return this.ok<OdooInitPaymentData>(this.pendingReply(o, tx), environment);
    if (tx.state === 'done') return this.ok<OdooInitPaymentData>({ status: 'paid', order: this.orderWire(o) }, environment);
    if (tx.state === 'error' && tx.error && tx.error !== 'provider_error' && tx.error !== 'unknown') return this.fail(402, 'payment_declined', environment, { reason: tx.error });
    // a draft that never reached Fawry (9938) is cancelled: a new attempt needs a new key
    if (tx.state === 'draft') tx.state = 'cancel';
    return this.fail(502, 'provider_error', environment);
  }

  /** Fawry's status (a forced poll, or poll_payment past its throttle): books a late payment, expires a reference. */
  private inquire(o: FakeOrder, force: boolean): void {
    const tx = this.currentTx(o);
    if (!tx) return;
    const now = this.now();
    if (!force && tx.lastPoll !== null && now - tx.lastPoll < 15_000) return;
    tx.lastPoll = now;
    if (tx.state === 'done' && tx.late) this.book(o, tx);
    else if (tx.state === 'pending' && tx.expiresAt && Date.parse(tx.expiresAt) <= now) this.failTx(o, tx, 'cancel', 'expired');
  }

  private pollPayment(o: FakeOrder, display: boolean, environment: Env): Envelope {
    this.inquire(o, false);
    const live = this.liveTx(o);
    const shows = display && live && live.state === 'pending' && ((live.method === 'wallet' && live.walletSubtype === 'qr') || live.method === 'myfawry');
    const out: OdooPollPaymentData = {
      order: this.orderWire(o),
      display: shows ? { wallet_qr: live.method === 'wallet' ? QR_PNG : null, deep_link: live.method === 'myfawry' ? `myfawry://pay?ref=${live.reference}` : null, qr: live.method === 'myfawry' ? QR_PNG : null } : null,
    };
    return this.ok(out, environment);
  }

  private resetPayment(d: Record<string, unknown>, environment: Env): Envelope {
    const o = this.orderOf(String(d['ecms_order_ref']), environment);
    if (!o) return this.fail(404, 'order_not_found', environment);
    if (o.state === 'paid') return this.fail(409, 'order_paid', environment);
    if (o.state === 'cancelled' || o.state === 'expired') return this.fail(409, 'order_closed', environment);
    this.inquire(o, true);
    if ((o.state as OdooOrderState) === 'paid' || this.unbooked(o)) return this.ok<OdooResetPaymentData>({ outcome: 'paid_not_reset', order: this.orderWire(o) }, environment);
    const live = this.liveTx(o);
    if (!live) return this.ok<OdooResetPaymentData>({ outcome: 'nothing_to_reset', order: this.orderWire(o) }, environment);
    if (live.reference && live.refusing) return this.fail(502, 'provider_error', environment);
    this.failTx(o, live, 'cancel', 'cancelled');
    return this.ok<OdooResetPaymentData>({ outcome: 'reset', order: this.orderWire(o) }, environment);
  }

  private cancelOrder(d: Record<string, unknown>, environment: Env): Envelope {
    const o = this.orderOf(String(d['ecms_order_ref']), environment);
    if (!o) return this.fail(404, 'order_not_found', environment);
    if (o.state === 'paid') return this.ok<OdooCancelOrderData>({ outcome: 'paid_not_cancelled', order: this.orderWire(o) }, environment);
    if (o.state === 'cancelled' || o.state === 'expired') return this.ok<OdooCancelOrderData>({ outcome: 'already_cancelled', order: this.orderWire(o) }, environment);
    this.inquire(o, true);
    if ((o.state as OdooOrderState) === 'paid' || this.unbooked(o)) return this.ok<OdooCancelOrderData>({ outcome: 'paid_not_cancelled', order: this.orderWire(o) }, environment);
    const live = this.liveTx(o);
    if (live?.reference && live.refusing) return this.fail(502, 'provider_error', environment);
    if (live) {
      live.state = 'cancel';
      live.error = 'cancelled';
    }
    o.state = 'cancelled';
    this.emitOrder(o, 'order.cancelled');
    return this.ok<OdooCancelOrderData>({ outcome: 'cancelled', order: this.orderWire(o) }, environment);
  }

  /**
   * The money arrived (tx done) and Odoo books it: the invoice under the order's pre-chosen ref is created (the ECMS
   * journal, VAT included, invoice date = the payment date) and the payment registered against it — a second payment
   * on a paid order is a credit (`overpaid_amount`). The order becomes paid (`paid_after_cancel` when it was closed).
   */
  private book(o: FakeOrder, tx: FakeTx): void {
    tx.state = 'done';
    tx.late = false;
    tx.awaitCron = false;
    const day = cairoDay(this.now());
    let inv = this.invoices.get(o.invoiceRef);
    if (!inv) {
      const bookedLines = this.bookLines(o);
      const total = sumMoney(bookedLines.map((l) => l.amount_total));
      const untaxed = sumMoney(bookedLines.map((l) => l.amount_untaxed));
      const moveId = ++this.seq.move;
      inv = {
        ecms_invoice_ref: o.invoiceRef, move_id: moveId, name: `ECMS/2026/${String(++this.seq.name).padStart(5, '0')}`, environment: o.environment, state: 'posted',
        payment_state: 'not_paid', currency: 'EGP', amount_total: total, amount_untaxed: untaxed, amount_tax: (piastres(total) - piastres(untaxed)) / 100, amount_residual: total, overpaid_amount: 0,
        invoice_date: day, due_date: day, period_start: o.periodStart, period_end: o.periodEnd, payments: [], pending_transactions: [], credit_notes: [], pdf_url: null,
        customerRef: o.customerRef, productCode: o.productCode, priceGross: o.priceGross, returnUrl: o.returnUrl, token: randomBytes(16).toString('hex'), credited: 0, refusing: new Set(),
        bookedLines,
      };
      inv.pdf_url = `${this.baseUrl}/my/invoices/${moveId}?access_token=${inv.token}&report_type=pdf&download=true`;
      this.invoices.set(o.invoiceRef, inv);
    }
    const amount = o.priceGross;
    inv.payments.push({
      ref: `PBNK1/2026/${String(++this.seq.payment).padStart(5, '0')}`, date: day, amount, method: tx.method, provider_reference: tx.reference ?? `999${String(this.seq.payment).padStart(7, '0')}`,
    });
    const due = inv.amount_residual;
    inv.amount_residual = round2(Math.max(0, due - amount));
    inv.overpaid_amount = round2(inv.overpaid_amount + Math.max(0, amount - due));
    if (due > 0) {
      inv.payment_state = inv.amount_residual > 0 ? 'partial' : 'paid';
      if (inv.payment_state === 'paid') this.emit(inv, 'invoice.paid');
    }
    tx.booked = true;
    o.bookingError = round2(inv.amount_total) === round2(o.priceGross) ? null : 'amount_mismatch';
    if (o.state !== 'paid') {
      o.paidAfterCancel = o.state === 'cancelled' || o.state === 'expired';
      o.state = 'paid';
      o.paidAt = isoSec(this.now());
    }
    this.emitOrder(o, 'order.paid');
  }

  /** The partner's language (the invoice line's name, §24.5), else the order's / request's. */
  private partnerLang(customerRef: string, fallback: string): 'ar' | 'en' {
    return reduceLang(this.customers.get(customerRef)?.data['lang']) ?? reduceLang(fallback) ?? 'ar';
  }

  /**
   * The product lines of the invoice booked at payment (§24.5): one per order line, in sequence — its product, its
   * description in the partner's language (else the other), its quantity, price_unit = price_unit_gross, VAT 14 %
   * included per line. `linesDrift` books one product's line `delta` off (`compensate`: another line takes −delta);
   * `bookingDrift` is an accountant's line without a product (the total drifts, §22.5).
   */
  private bookLines(o: FakeOrder): OdooInvoiceLine[] {
    const lang = this.partnerLang(o.customerRef, o.lang);
    const line = (product: string, description: string, quantity: number, unit: number, total: number): OdooInvoiceLine => ({
      product_code: product, description, quantity, price_unit_gross: unit, amount_total: total, ...fakeVatSplit(total),
    });
    const out = o.lines.map((l) => line(l.product_code, textIn(l.description, lang), l.quantity, l.price_unit_gross, l.amount_gross));
    const drift = this.env.linesDrift;
    const at = drift && drift.delta ? out.findIndex((l) => l.product_code === drift.product_code) : -1;
    if (drift && at >= 0) {
      const shift = (i: number, delta: number) => {
        const l = out[i]!;
        out[i] = line(l.product_code, l.description, l.quantity, l.price_unit_gross, (piastres(l.amount_total) + piastres(delta)) / 100);
      };
      shift(at, drift.delta);
      const other = drift.compensate ? out.findIndex((l, i) => i !== at && l.product_code !== drift.product_code) : -1;
      if (other >= 0) shift(other, -drift.delta);
    }
    if (this.env.bookingDrift) out.push(line('', 'Adjustment', 1, this.env.bookingDrift, this.env.bookingDrift));
    return out;
  }

  /* ---- what happens at Fawry and in Odoo (control endpoints) */

  /** Fawry's 3DS page of a token charge answered: approve → booked; decline → three_ds_failed. */
  threeDs(txId: number, approve: boolean): FakeOrder | null {
    const f = this.txById(txId);
    if (!f || f.tx.state !== 'pending' || !f.tx.threeDs) return f?.order ?? null;
    const { order: o, tx } = f;
    if (!approve) {
      this.failTx(o, tx, 'error', 'three_ds_failed');
      return o;
    }
    this.book(o, tx);
    return o;
  }

  /* ---- v1.3: the card by Fawry's plugin (§23) */

  /** `start_card_tokenization` (§23.1): the checks, then a one-time session and the plugin URL. */
  private startCardTokenization(d: Record<string, unknown>, environment: Env): Envelope {
    try {
      refField(d['ecms_order_ref'], 'ecms_order_ref');
    } catch (e) {
      if (e instanceof FieldError) return this.fail(400, 'invalid_field', environment, { field: e.field });
      throw e;
    }
    // `lang` is optional (the order's language without it)
    const lang = d['lang'] === undefined || d['lang'] === null ? null : reduceLang(d['lang']);
    if (d['lang'] !== undefined && d['lang'] !== null && !lang) return this.fail(400, 'invalid_field', environment, { field: 'lang' });
    const u = d['return_url'];
    if (typeof u !== 'string' || !u) return this.fail(400, 'invalid_field', environment, { field: 'return_url' });
    if (this.dry(environment)) return this.fail(404, 'order_not_found', environment);
    const o = this.orderOf(String(d['ecms_order_ref']), environment);
    if (!o) return this.fail(404, 'order_not_found', environment);
    if (o.state === 'paid' || this.unbooked(o)) return this.fail(409, 'order_paid', environment);
    if (o.state === 'cancelled' || o.state === 'expired') return this.fail(409, 'order_closed', environment);
    // a running attempt does not prevent it: adding a card charges nothing
    if (!this.cartMethodsOf(environment).includes('card')) return this.fail(400, 'method_unavailable', environment);
    if (u.length > 2048 || /[\s\x00-\x1f]/.test(u) || !/^https?:\/\/[^/]+/i.test(u) || !this.returnUrlOk(u)) return this.fail(400, 'invalid_return_url', environment);
    if (!this.env.pluginConfigured) return this.fail(503, 'environment_not_configured', environment);
    const customer = this.customers.get(o.customerRef);
    if (!customer) return this.fail(404, 'order_not_found', environment);
    const nonce = randomBytes(32).toString('base64url');
    const now = this.now();
    const session: FakeCardSession = {
      nonceHash: sha256(nonce), orderRef: o.ref, customerRef: o.customerRef, customerProfileId: String(customer.partnerId), returnUrl: u, lang: lang ?? (reduceLang(o.lang) ?? 'ar'),
      createdAt: now, expiresAt: now + CARD_SESSION_MS, state: 'open',
    };
    this.cardSessions.set(session.nonceHash, session);
    const q = new URLSearchParams({ accNo: 'is0N+YQzlE4=', customerProfileId: session.customerProfileId, returnUrl: `${this.baseUrl}/ecms/fawry/card/return/${nonce}`, locale: session.lang });
    const plugin_url = this.env.pluginUrl ?? `${this.baseUrl}/atfawry/plugin/card-token?${q.toString()}`;
    return this.ok<OdooStartCardTokenizationData>({ plugin_url, expires_at: isoSec(session.expiresAt) }, environment);
  }

  /** The client's Return URL Pattern (matched from the start). */
  private returnUrlOk(url: string): boolean {
    const pattern = this.env.returnUrlPattern ? new RegExp(this.env.returnUrlPattern.startsWith('^') ? this.env.returnUrlPattern : `^(?:${this.env.returnUrlPattern})`) : null;
    return !!pattern && pattern.test(url);
  }

  /**
   * The fake Fawry's plugin submit (its page's form): a test card of PLUGIN_CARDS is tokenized (its token added to the
   * customer profile's list; only the last four / first six digits and the brand are kept) or refused. Answers what the
   * plugin then posts to `returnUrl` (§23 «After the card is added»); the card number goes nowhere else.
   */
  pluginSubmit(customerProfileId: string, number: string): { card: Record<string, unknown> | null; statusCode: number; statusDescription: string } | 'invalid' {
    const n = number.replace(/[\s-]/g, '');
    if (!/^[0-9]{13,19}$/.test(n) || !luhn(n)) return 'invalid';
    const known = Object.prototype.hasOwnProperty.call(PLUGIN_CARDS, n) ? PLUGIN_CARDS[n] : { brand: fawryBrandOf(n), charge: 'three_ds' as const };
    if (!known) return { card: null, statusCode: 9946, statusDescription: 'Card declined by the issuer bank' };
    const t: FakeFawryToken = {
      token: randomBytes(32).toString('hex'), customerProfileId, lastFour: n.slice(-4), firstSix: n.slice(0, 6), brand: known.brand, createdAt: this.now(), charge: known.charge,
    };
    this.fawryTokens.push(t);
    return {
      card: { token: t.token, creationDate: t.createdAt, lastFourDigits: t.lastFour, firstSixDigits: t.firstSix, brand: t.brand },
      statusCode: 200, statusDescription: 'Operation done successfully',
    };
  }

  /**
   * Odoo's card return controller (§23.2): the session of the nonce (single use), Fawry's post read (`card` JSON,
   * `card[token]` or `card.token`; `statusCode` from the form or the query), the token verified against the fake Fawry's
   * list, the payment.token saved → the redirect to ECMS's card page. A plain page instead: 404 for an unknown nonce
   * (nothing changes), 410 when the client's Return URL Pattern no longer passes the session's return URL (the outcome
   * stands: a verified card stays saved).
   */
  cardReturn(nonce: string, form: URLSearchParams | Map<string, string>, query: URLSearchParams): { location: string } | { status: 404 | 410 } {
    const s = this.cardSessions.get(sha256(nonce));
    if (!s) return { status: 404 };
    const now = this.now();
    const back = (q: Record<string, string>): { location: string } | { status: 410 } => {
      if (!this.returnUrlOk(s.returnUrl)) return { status: 410 };
      return { location: `${s.returnUrl}${s.returnUrl.includes('?') ? '&' : '?'}${new URLSearchParams(q).toString()}` };
    };
    if (s.state !== 'open' || now > s.expiresAt) {
      if (s.state === 'open') s.state = 'expired';
      return back({ card: 'failed', reason: 'session_expired' });
    }
    s.state = 'used';
    const field = (k: string): string | null => (form.get(k) ?? null);
    let card: Record<string, unknown> | null = null;
    const raw = field('card');
    if (raw) {
      try {
        const j = JSON.parse(raw) as unknown;
        if (isObj(j)) card = j;
      } catch {
        card = null;
      }
    }
    const token = (card && typeof card['token'] === 'string' ? card['token'] : null) ?? field('card[token]') ?? field('card.token');
    const status = field('statusCode') ?? query.get('statusCode');
    if (status !== null && status !== '200') return back({ card: 'failed', reason: 'declined' });
    if (!token && status === null) return back({ card: 'failed', reason: 'cancelled' });
    if (this.env.pluginVerify === 'down') return back({ card: 'failed', reason: 'provider_error' });
    const listed = this.env.pluginVerify === 'unlisted' ? [] : this.fawryTokens.filter((t) => t.customerProfileId === s.customerProfileId);
    const found = token ? listed.find((t) => t.token === token) : [...listed].reverse().find((t) => t.createdAt >= s.createdAt);
    if (!found) return back({ card: 'failed', reason: 'unverified' });
    let pt = this.tokens.find((t) => t.providerRef === found.token && t.customerRef === s.customerRef);
    if (!pt) {
      pt = { tokenId: ++this.seq.token, customerRef: s.customerRef, brand: brandOf(found.brand), lastFour: found.lastFour, active: true, providerRef: found.token, charge: found.charge };
      this.tokens.push(pt);
    }
    pt.active = true;
    return back({ card: 'added', token_id: String(pt.tokenId) });
  }

  /** The sessions without their nonce (GET /__card_sessions). */
  cardSessionList(): Record<string, unknown>[] {
    return [...this.cardSessions.values()].map((x) => ({ orderRef: x.orderRef, customerProfileId: x.customerProfileId, returnUrl: x.returnUrl, lang: x.lang, state: x.state, expiresAt: isoSec(x.expiresAt) }));
  }

  /** Tests: a saved card added as through the plugin (the token at the fake Fawry and the payment.token). */
  addSavedCard(customerRef: string, number = '4000000000000002'): FakeToken {
    const c = this.customers.get(customerRef);
    if (!c) throw new Error(`unknown customer ${customerRef}`);
    const r = this.pluginSubmit(String(c.partnerId), number);
    if (r === 'invalid' || !r.card) throw new Error('the plugin refused the test card');
    const f = this.fawryTokens.at(-1)!;
    const pt: FakeToken = { tokenId: ++this.seq.token, customerRef, brand: brandOf(f.brand), lastFour: f.lastFour, active: true, providerRef: f.token, charge: f.charge };
    this.tokens.push(pt);
    return pt;
  }

  private mustOrder(ref: string): FakeOrder {
    const o = this.orders.get(ref);
    if (!o) throw new Error(`unknown order ${ref}`);
    return o;
  }

  /** A Pay-at-Fawry reference paid at an outlet. */
  kioskPay(reference: string): FakeOrder {
    for (const o of this.orders.values()) {
      const tx = o.txs.find((t) => t.reference === reference && t.method === 'pay_at_fawry' && t.state === 'pending');
      if (tx) {
        this.book(o, tx);
        return o;
      }
    }
    throw new Error(`no pending reference ${reference}`);
  }

  /** The wallet request / QR of an order approved (or refused) in the wallet app. */
  walletPay(ref: string, approve = true): FakeOrder {
    const o = this.mustOrder(ref);
    const tx = this.liveTx(o);
    if (!tx || tx.method !== 'wallet') throw new Error(`no live wallet attempt on ${ref}`);
    if (approve) this.book(o, tx);
    else this.failTx(o, tx, 'error', 'declined');
    return o;
  }

  /** The myFawry payment of an order. */
  myfawryPay(ref: string): FakeOrder {
    const o = this.mustOrder(ref);
    const tx = this.liveTx(o);
    if (!tx || tx.method !== 'myfawry') throw new Error(`no live myFawry attempt on ${ref}`);
    this.book(o, tx);
    return o;
  }

  /** The live reference of an order expires at Fawry. */
  expireReference(ref: string): FakeOrder {
    const o = this.mustOrder(ref);
    const tx = this.liveTx(o);
    if (tx) this.failTx(o, tx, 'cancel', 'expired');
    return o;
  }

  /** Fawry refuses to cancel the live reference of an order (reset / cancel → 502 provider_error). */
  refuseCancel(ref: string): FakeOrder {
    const o = this.mustOrder(ref);
    const tx = this.liveTx(o);
    if (tx) tx.refusing = true;
    return o;
  }

  /**
   * The order is paid by its current method (a new pay_at_fawry transaction when it has none live — money arriving
   * after a cancel included). `late`: Fawry has the money, Odoo books it on the next poll / cron (F9); `unbooked`: the
   * booking failed, only the cron books it. Either way the order stays `pending` with `attempt {state: done, booked:
   * false}` and emits `order.pending` (token `pending:<tx>:done`) until booked.
   */
  orderPay(ref: string, o2: { late?: boolean; unbooked?: boolean } = {}): FakeOrder {
    const o = this.mustOrder(ref);
    let tx = this.liveTx(o);
    if (!tx) {
      const last = this.currentTx(o);
      tx = last && last.state === 'cancel' && last.reference ? last : this.newTx(o, `fawry-late-${++this.seq.tx}`, 'pay_at_fawry');
      tx.reference ??= this.nextReference();
    }
    if (o2.late || o2.unbooked) {
      tx.state = 'done';
      tx.late = !o2.unbooked;
      tx.awaitCron = !!o2.unbooked;
      tx.booked = false;
      if (o.state === 'open') o.state = 'pending';
      this.emitOrder(o, 'order.pending');
      return o;
    }
    this.book(o, tx);
    return o;
  }

  /** The accountant cancels the order in Odoo. */
  cancelOrderInOdoo(ref: string): FakeOrder {
    const o = this.mustOrder(ref);
    const tx = this.liveTx(o);
    if (tx) {
      tx.state = 'cancel';
      tx.error = 'cancelled';
    }
    o.state = 'cancelled';
    this.emitOrder(o, 'order.cancelled');
    return o;
  }

  /** The order reconcile cron (§21.2): books late payments, expires references and orders past their expiry. */
  cron(): void {
    const now = this.now();
    for (const o of this.orders.values()) {
      const tx = this.currentTx(o);
      if (tx?.state === 'done' && (tx.late || tx.awaitCron)) this.book(o, tx);
      else if (tx?.state === 'pending' && tx.expiresAt && Date.parse(tx.expiresAt) <= now) this.failTx(o, tx, 'cancel', 'expired');
      if ((o.state === 'open' || o.state === 'pending') && !this.liveTx(o) && Date.parse(o.expiresAt) <= now) {
        o.state = 'expired';
        this.emitOrder(o, 'order.expired');
      }
    }
  }

  /** The orders without card data (assertions; GET /__orders): v1.4 — always the stored lines (also with lines: false). */
  orderList(): Record<string, unknown>[] {
    return [...this.orders.values()].map((o) => ({
      ...this.orderWire(o), customerRef: o.customerRef, returnUrl: o.returnUrl, lines: o.lines.map((l) => ({ ...l, description: { ...l.description } })), viaLines: o.viaLines,
      txs: o.txs.map((t) => ({ id: t.id, attemptKey: t.attemptKey, method: t.method, state: t.state, reference: t.reference, error: t.error, tokenId: t.tokenId, booked: t.booked, late: t.late })),
    }));
  }

  /** The upserted products (GET /__products): what ECMS named them (v1.4: the plan and pack products of §24.2). */
  productList(): { environment: string; code: string; productId: number; name: unknown; period: string }[] {
    return [...this.products.entries()].map(([k, p]) => ({ environment: k.slice(0, k.indexOf(':')), code: k.slice(k.indexOf(':') + 1), productId: p.productId, name: p.name, period: p.period }));
  }

  /* ------------------------------------------------------------------ what happens in Odoo (control endpoints) */

  /**
   * A payment (provider, bank or manual): paid / in_payment / partial; clears the pending transactions; emits the event.
   * `settle`: an `in_payment` invoice is matched with the bank → `paid` (no new payment). A payment on a paid invoice is a
   * double payment: `overpaid_amount` grows, the state stays.
   */
  pay(ref: string, o: { method?: SaasPaymentMethod; amount?: number; inPayment?: boolean; providerReference?: string | null; settle?: boolean } = {}): FakeInvoice {
    const inv = this.mustInvoice(ref);
    if (o.settle) {
      if (inv.payment_state === 'in_payment') {
        inv.payment_state = 'paid';
        this.emit(inv, 'invoice.paid');
      }
      return inv;
    }
    const amount = round2(o.amount ?? inv.amount_residual);
    inv.payments.push({
      ref: `PBNK1/2026/${String(++this.seq.payment).padStart(5, '0')}`, date: new Date(this.now()).toISOString().slice(0, 10), amount, method: o.method ?? 'card',
      provider_reference: o.providerReference ?? (o.method === 'bank' || o.method === 'manual' ? null : `999${String(this.seq.payment).padStart(7, '0')}`),
    });
    inv.pending_transactions = [];
    const due = inv.amount_residual;
    inv.amount_residual = round2(Math.max(0, due - amount));
    inv.overpaid_amount = round2(inv.overpaid_amount + Math.max(0, amount - due));
    if (due <= 0) return inv; // a double payment
    inv.payment_state = inv.amount_residual > 0 ? 'partial' : o.inPayment ? 'in_payment' : 'paid';
    if (inv.payment_state === 'paid') this.emit(inv, 'invoice.paid');
    else if (inv.payment_state === 'in_payment') this.emit(inv, 'invoice.in_payment');
    return inv;
  }

  /** A pending online transaction (a Pay-at-Fawry reference by default); `refuse`: Fawry refuses to cancel it. */
  pending(ref: string, o: { method?: SaasPaymentMethod; reference?: string; expiresAt?: string | null; refuse?: boolean } = {}): FakeInvoice {
    const inv = this.mustInvoice(ref);
    const t: OdooPendingTransaction = {
      method: o.method ?? 'pay_at_fawry', reference: o.reference ?? String(9_876_543_210 + inv.pending_transactions.length),
      expires_at: o.expiresAt === undefined ? isoSec(this.now() + 3 * 86_400_000) : o.expiresAt,
    };
    inv.pending_transactions.push(t);
    if (o.refuse) inv.refusing.add(String(t.reference));
    this.emit(inv, 'payment.pending');
    return inv;
  }

  /** The accountant cancels the invoice in Odoo. */
  cancelInOdoo(ref: string): FakeInvoice {
    const inv = this.mustInvoice(ref);
    inv.state = 'cancel';
    this.emit(inv, 'invoice.cancelled');
    return inv;
  }

  /**
   * The accountant deletes the move by hand (production, SUB-2026-000006): Odoo forgets it — no event, every read and
   * write of its ref answers 404 invoice_not_found from then on. The idempotency ledger keeps its keys (as Odoo's does).
   */
  deleteInOdoo(ref: string): { deleted: boolean; ref: string } {
    this.mustInvoice(ref);
    this.invoices.delete(ref);
    return { deleted: true, ref };
  }

  /** The accountant posts a credit note in Odoo (default: everything not credited yet). */
  creditInOdoo(ref: string, amount?: number): FakeInvoice {
    const inv = this.mustInvoice(ref);
    this.credit(inv, round2(amount ?? inv.amount_total - inv.credited));
    return inv;
  }

  private mustInvoice(ref: string): FakeInvoice {
    const inv = this.invoices.get(ref);
    if (!inv) throw new Error(`unknown invoice ${ref}`);
    return inv;
  }

  /* ------------------------------------------------------------------ events and callbacks (§11) */

  private emit(inv: FakeInvoice, type: OdooEventType): void {
    const e: StoredEvent = { seq: ++this.seq.event, event_id: randomUUID(), type, ecms_invoice_ref: inv.ecms_invoice_ref, occurred_at: isoSec(this.now()), environment: inv.environment };
    this.push(e);
  }

  /** An order event (§21): its invoice ref (the pre-chosen one, F6) and its order ref. */
  private emitOrder(o: FakeOrder, type: OdooOrderEventType): void {
    this.push({ seq: ++this.seq.event, event_id: randomUUID(), type, ecms_invoice_ref: o.invoiceRef, ecms_order_ref: o.ref, occurred_at: isoSec(this.now()), environment: o.environment });
  }

  private push(e: StoredEvent): void {
    this.events.push(e);
    if (this.callbackSettings.hold) this.held.push(e);
    else this.track(this.send(e));
  }

  private track(p: Promise<void>): void {
    this.inFlight.add(p);
    void p.finally(() => this.inFlight.delete(p));
  }

  /** Every held event (newest first with `reorder`) and every failed one, now. */
  flushCallbacks(): Promise<void> {
    const batch = [...this.held, ...this.failed];
    this.held = [];
    this.failed = [];
    if (this.callbackSettings.reorder) batch.reverse();
    const p = (async () => {
      for (const e of batch) await this.send(e);
    })();
    this.track(p);
    return p;
  }

  /** One delivery attempt (twice with `duplicate`): signed with the fake clock, never following a redirect. */
  private async send(e: StoredEvent): Promise<void> {
    const s = this.callbackSettings;
    if (s.delayMs) await new Promise((r) => setTimeout(r, s.delayMs));
    for (let i = 0; i < (s.duplicate ? 2 : 1); i++) {
      const at = new Date(this.now()).toISOString();
      const url = this.env.callbackUrl;
      const secret = this.env.callbackSecret;
      if (!url || !secret) {
        this.callbackAttempts.push({ eventId: e.event_id, type: e.type, status: 0, at, signatureOk: false });
        this.failed.push(e);
        return;
      }
      const body = odooCallbackBody({ event_id: e.event_id, type: e.type, occurred_at: e.occurred_at, environment: e.environment, ecms_invoice_ref: e.ecms_invoice_ref, ecms_order_ref: e.ecms_order_ref });
      const ts = String(Math.floor(this.now() / 1000));
      const signature = signOdooCallback(s.badSignature ? `${secret}-wrong` : secret, ts, body);
      let status = 0;
      try {
        const res = await fetch(url, {
          method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000), body,
          headers: { 'content-type': 'application/json', 'x-ecms-event-id': e.event_id, 'x-ecms-timestamp': ts, 'x-ecms-signature': signature },
        });
        status = res.status;
        await res.body?.cancel().catch(() => undefined);
      } catch {
        status = 0;
      }
      this.callbackAttempts.push({ eventId: e.event_id, type: e.type, status, at, signatureOk: !s.badSignature });
      if (status < 200 || status > 299) {
        if (!this.failed.includes(e)) this.failed.push(e);
        return;
      }
    }
  }

  /** The invoices without their tokens (assertions; GET /__invoices). */
  invoiceList(): Record<string, unknown>[] {
    return [...this.invoices.values()].map((i) => ({ ...wire(i, true), pdf_url: i.pdf_url ? '***' : null, customerRef: i.customerRef, productCode: i.productCode, credited: i.credited, refusing: [...i.refusing] }));
  }
}

function refField(ref: unknown, field = 'ecms_invoice_ref'): void {
  if (typeof ref !== 'string' || !REF_RE.test(ref)) throw new FieldError(field, `${field} must be a lowercase UUID.`);
}

/**
 * v1.4 (§24.1): `lines` is a list of 1 to `max` objects with EXACTLY the keys product_code, description, quantity and
 * price_unit_gross; then each line's fields in that order (`data.field` = `lines[<i>].<key>`, i from 0).
 */
function checkLines(v: unknown, max: number): void {
  if (!Array.isArray(v) || v.length < 1 || v.length > max || v.some((l) => !isObj(l) || Object.keys(l).length !== LINE_KEYS.length || !LINE_KEYS.every((k) => k in l))) {
    throw new FieldError('lines', `lines must be a list of 1 to ${max} lines with product_code, description, quantity and price_unit_gross.`);
  }
  // O1 (cart doc/API.md §9 item 12): the keys in the order product_code, quantity, price_unit_gross, description
  (v as Record<string, unknown>[]).forEach((l, i) => {
    if (typeof l['product_code'] !== 'string' || !PRODUCT_CODE_RE.test(l['product_code'])) {
      throw new FieldError(`lines[${i}].product_code`, `lines[${i}].product_code must be 1 to 32 uppercase letters, digits or dashes.`);
    }
    // a JSON integer only: `2.0` reaches here as a Number object (the HTTP server's reviver, item 14)
    const q = l['quantity'];
    if (typeof q !== 'number' || !Number.isInteger(q) || q < 1 || q > 100) throw new FieldError(`lines[${i}].quantity`, `lines[${i}].quantity must be an integer from 1 to 100.`);
    const p = l['price_unit_gross'];
    if (!twoDecimals(p) || p <= 0 || p > 1_000_000_000) throw new FieldError(`lines[${i}].price_unit_gross`, `lines[${i}].price_unit_gross must be a positive number with at most 2 decimals.`);
    const t = l['description'];
    if (!isObj(t) || [t['ar'], t['en']].some((x) => typeof x !== 'string' || x.length > 512) || ![t['ar'], t['en']].some((x) => typeof x === 'string' && x.trim())) {
      throw new FieldError(`lines[${i}].description`, `lines[${i}].description must be {"ar": …, "en": …} with a non-empty text of at most 512 characters.`);
    }
  });
}

/** The Cairo calendar day of an instant (Egypt: UTC+2, or +3 in summer; the fake keeps +2). */
const cairoDay = (ms: number): string => new Date(ms + 2 * 3600_000).toISOString().slice(0, 10);

/**
 * The invoice object of get_invoice (§10.5); v1.4 (§24.5) adds its product lines unless `lines` is false (a v1.3 Odoo) —
 * `malformed` (/__env linesMalformed): lines ECMS cannot read (no amounts).
 */
function wire(i: FakeInvoice, lines: boolean, malformed = false): OdooInvoice {
  return {
    ecms_invoice_ref: i.ecms_invoice_ref, move_id: i.move_id, name: i.name, environment: i.environment, state: i.state, payment_state: i.payment_state, currency: i.currency,
    amount_total: i.amount_total, amount_untaxed: i.amount_untaxed, amount_tax: i.amount_tax, amount_residual: i.amount_residual, overpaid_amount: i.overpaid_amount,
    invoice_date: i.invoice_date, due_date: i.due_date, period_start: i.period_start, period_end: i.period_end,
    payments: i.payments.map((p) => ({ ...p })), pending_transactions: i.pending_transactions.map((p) => ({ ...p })), credit_notes: i.credit_notes.map((c) => ({ ...c })),
    pdf_url: i.pdf_url,
    ...(lines ? { lines: malformed ? (i.bookedLines.map((l) => ({ product_code: l.product_code, quantity: String(l.quantity) })) as unknown as OdooInvoiceLine[]) : i.bookedLines.map((l) => ({ ...l })) } : {}),
  };
}

const encodeCursor = (seq: number): string => Buffer.from(JSON.stringify({ id: seq })).toString('base64url');
function decodeCursor(c: string): number | null {
  try {
    const v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as { id?: unknown };
    return typeof v.id === 'number' && Number.isInteger(v.id) && v.id >= 0 ? v.id : null;
  } catch {
    return null;
  }
}

const OTP_FIELD_MESSAGES: Record<string, string> = {
  idempotency_key: 'idempotency_key must look like otp:<challengeId>:<send_count>.',
  phone_e164: 'phone_e164 must be a phone number in E.164 format, e.g. +201012345678.',
  code: 'code must be a string of 4 to 8 digits.',
  lang: "lang must be 'ar' or 'en'.",
  purpose: 'purpose must be a short lowercase identifier, e.g. signup.',
  brand: 'brand must be a string of at most 64 characters.',
  sms_text: 'sms_text must be a string of at most 640 characters that contains the code.',
  prefer: "prefer must be 'sms_first', 'whatsapp_first' or 'whatsapp_only'.",
  is_resend: 'is_resend must be a boolean.',
};

/** §9 field checks (the first bad field's name, or null). */
function invalidOtpField(d: Record<string, unknown>): string | null {
  if (!/^otp:[A-Za-z0-9_-]{1,100}:[0-9]{1,6}$/.test(String(d['idempotency_key']))) return 'idempotency_key';
  if (typeof d['phone_e164'] !== 'string' || !/^\+[1-9][0-9]{7,14}$/.test(d['phone_e164'])) return 'phone_e164';
  if (typeof d['code'] !== 'string' || !/^[0-9]{4,8}$/.test(d['code'])) return 'code';
  if (d['lang'] !== 'ar' && d['lang'] !== 'en') return 'lang';
  if (typeof d['purpose'] !== 'string' || !/^[a-z][a-z0-9_]{0,31}$/.test(d['purpose'])) return 'purpose';
  if (d['brand'] !== undefined && (typeof d['brand'] !== 'string' || d['brand'].length > 64)) return 'brand';
  if (d['sms_text'] !== undefined && (typeof d['sms_text'] !== 'string' || d['sms_text'].length > 640 || !d['sms_text'].includes(String(d['code'])))) return 'sms_text';
  if (d['prefer'] !== undefined && !['sms_first', 'whatsapp_first', 'whatsapp_only'].includes(String(d['prefer']))) return 'prefer';
  if (d['is_resend'] !== undefined && typeof d['is_resend'] !== 'boolean') return 'is_resend';
  return null;
}

/** §5: {callname, environment, data without idempotency_key} — and for send_otp without code / sms_text. */
function paramsHash(callname: string, environment: string, d: Record<string, unknown>): string {
  const body: Record<string, unknown> = {};
  for (const k of Object.keys(d).sort()) {
    if (k === 'idempotency_key') continue;
    if (callname === 'send_otp' && (k === 'code' || k === 'sms_text')) continue;
    // F5: card data and the wallet phone never enter the hash input
    if (callname === 'init_payment' && CARD_KEYS.has(k)) continue;
    body[k] = d[k];
  }
  return createHash('sha256').update(JSON.stringify({ callname, environment, data: body })).digest('hex');
}

/** The recorded copy of a call's data: never an OTP code, the SMS text or notification params (like the addon's redacted audit). */
function redact(callname: string, data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out: Record<string, unknown> = { ...(data as Record<string, unknown>) };
  if (callname !== 'upsert_product' && 'code' in out) out['code'] = '[redacted]';
  if ('sms_text' in out) out['sms_text'] = '[redacted]';
  if ('params' in out) out['params'] = '[redacted]';
  // card data (v1.3: every key init_payment refuses) and the wallet phone are dropped from the call log
  for (const k of [...CARD_KEYS, ...CARD_DATA_KEYS]) if (k in out) out[k] = '[dropped]';
  return out;
}

/* ------------------------------------------------------------------ HTTP server */

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 1_000_000) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(html), 'cache-control': 'no-store' });
  res.end(html);
}

/** Fawry's 3DS page (the fake's): two buttons POSTing the decision back to Odoo's Fawry return route. */
function threeDsPage(txId: number): string {
  const form = (decision: string, label: string) =>
    `<form method="post" action="/payment/fawry/return"><input type="hidden" name="tx" value="${txId}"><input type="hidden" name="decision" value="${decision}">`
    + `<button type="submit" id="${decision}" data-testid="fawry-3ds-${decision}">${label}</button></form>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fawry 3D Secure</title></head><body><h1>3D Secure</h1>${form('approve', 'Approve')}${form('decline', 'Decline')}</body></html>`;
}

const esc = (v: string): string => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The fake Fawry's Web Client Card Tokenization plugin page (§23): a card number (the only place a test card is typed),
 * «Add card» (POSTs to the plugin itself) and «Cancel» (back to `returnUrl` with nothing). `error`: the number was not a
 * valid card.
 */
function pluginPage(q: URLSearchParams, error = false): string {
  const hidden = ['accNo', 'customerProfileId', 'returnUrl', 'locale'].map((k) => `<input type="hidden" name="${k}" value="${esc(q.get(k) ?? '')}">`).join('');
  const ar = q.get('locale') === 'ar';
  return `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>FawryPay — Add card</title></head><body>`
    + `<h1>FawryPay</h1><form method="post" action="/atfawry/plugin/card-token">${hidden}`
    + `<label for="n">Card number</label><input id="n" name="cardNumber" inputmode="numeric" autocomplete="cc-number" data-testid="fawry-plugin-number">`
    + `<label for="e">MM/YY</label><input id="e" name="expiry" data-testid="fawry-plugin-expiry"><label for="c">CVV</label><input id="c" name="cvv" data-testid="fawry-plugin-cvv">`
    + (error ? '<p role="alert" data-testid="fawry-plugin-error">Invalid card number</p>' : '')
    + `<button type="submit" data-testid="fawry-plugin-add">Add card</button></form>`
    + `<a href="${esc(q.get('returnUrl') ?? '')}" data-testid="fawry-plugin-cancel">Cancel</a></body></html>`;
}

/** What the plugin sends the browser on with: an auto-submitted multipart form-data POST to `returnUrl` (Fawry's way). */
function pluginReturnPage(returnUrl: string, fields: Record<string, string>): string {
  const inputs = Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>FawryPay</title></head><body>`
    + `<form id="back" method="post" action="${esc(returnUrl)}" enctype="multipart/form-data">${inputs}<button type="submit" data-testid="fawry-plugin-continue">Continue</button></form>`
    + `<script>document.getElementById('back').submit()</script></body></html>`;
}

/** A multipart/form-data body's text fields (enough for the plugin's post: no files). */
export function parseMultipart(body: string, contentType: string): Map<string, string> {
  const out = new Map<string, string>();
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = m?.[1] ?? m?.[2];
  if (!boundary) return out;
  for (const part of body.split(`--${boundary.trim()}`)) {
    const sep = part.indexOf('\r\n\r\n');
    if (sep < 0) continue;
    const name = /name="([^"]*)"/i.exec(part.slice(0, sep))?.[1];
    if (name === undefined) continue;
    out.set(name, part.slice(sep + 4).replace(/\r\n$/, ''));
  }
  return out;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = async <T>(req: IncomingMessage): Promise<T> => JSON.parse((await readBody(req)) || '{}') as T;

/**
 * JSON.parse's reviver for the RPC body: a `quantity` written as a non-integer JSON number (`2.0`, `2e0`) becomes a Number
 * OBJECT, which the validators refuse like Python's float (O1 item 14) and which serializes back as the number.
 */
function jsonIntegers(key: string, value: unknown, ...more: unknown[]): unknown {
  const source = (more[0] as { source?: string } | undefined)?.source;
  if (key === 'quantity' && typeof value === 'number' && typeof source === 'string' && !/^-?\d+$/.test(source)) return new Number(value);
  return value;
}

/** The JSON-RPC endpoint path (ODOO_API_URL = http://127.0.0.1:<port>/ecms/api/v1). */
export const FAKE_ODOO_PATH = '/ecms/api/v1';

/** Start the fake on 127.0.0.1:`port` (0 = any free port). */
export function startFakeOdooServer(port: number, fake: FakeOdoo = new FakeOdoo()): Promise<{ server: Server; port: number; fake: FakeOdoo; url: string }> {
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;
      try {
        if (req.method === 'GET' && path === '/__health') return send(res, 200, { ok: true });
        if (req.method === 'POST' && path === '/__reset') {
          fake.reset();
          return send(res, 200, { ok: true });
        }
        if (req.method === 'GET' && path === '/__calls') return send(res, 200, fake.callsOf(url.searchParams.get('callname') ?? undefined));
        if (req.method === 'GET' && path === '/__otp') return send(res, 200, fake.deliveries);
        if (req.method === 'POST' && path === '/__otp') {
          const b = await json<Partial<FakeOtpDelivery>>(req);
          if (typeof b.key !== 'string' || typeof b.phone !== 'string' || typeof b.code !== 'string') return send(res, 400, { error: 'key, phone and code are required' });
          fake.deliveries.push({
            at: new Date(fake.now()).toISOString(), key: b.key, phone: b.phone, code: b.code, channel: b.channel === 'whatsapp' ? 'whatsapp' : 'sms',
            purpose: String(b.purpose ?? ''), lang: String(b.lang ?? 'ar'), smsText: typeof b.smsText === 'string' ? b.smsText : null, isResend: b.isResend === true,
          });
          return send(res, 200, { ok: true });
        }
        if (req.method === 'GET' && path === '/__notifications') return send(res, 200, fake.notifications);
        if (req.method === 'POST' && path === '/__faults') {
          const b = await json<FakeOdooFault | FakeOdooFault[]>(req);
          fake.faults.push(...(Array.isArray(b) ? b : [b]));
          return send(res, 200, { ok: true, faults: fake.faults.length });
        }
        if (req.method === 'POST' && path === '/__clock') {
          const b = await json<{ advanceSec?: number }>(req);
          fake.advance(Number(b.advanceSec ?? 0));
          return send(res, 200, { now: new Date(fake.now()).toISOString() });
        }
        if (path === '/__env') {
          if (req.method === 'POST') fake.env = { ...fake.env, ...(await json<Partial<FakeOdooEnv>>(req)) };
          return send(res, 200, { ...fake.env, secret: fake.env.secret ? '***' : null, callbackSecret: fake.env.callbackSecret ? '***' : null });
        }
        if (req.method === 'POST' && path === '/__pay') {
          const b = await json<{ ref: string; method?: SaasPaymentMethod; amount?: number; inPayment?: boolean; providerReference?: string; settle?: boolean }>(req);
          return send(res, 200, wire(fake.pay(b.ref, b), fake.env.lines));
        }
        if (req.method === 'POST' && path === '/__pending') {
          const b = await json<{ ref: string; method?: SaasPaymentMethod; reference?: string; expiresAt?: string | null; refuse?: boolean }>(req);
          return send(res, 200, wire(fake.pending(b.ref, b), fake.env.lines));
        }
        if (req.method === 'POST' && path === '/__cancel') return send(res, 200, wire(fake.cancelInOdoo((await json<{ ref: string }>(req)).ref), fake.env.lines));
        if (req.method === 'POST' && path === '/__delete') return send(res, 200, fake.deleteInOdoo((await json<{ ref: string }>(req)).ref));
        if (req.method === 'POST' && path === '/__credit') {
          const b = await json<{ ref: string; amount?: number }>(req);
          return send(res, 200, wire(fake.creditInOdoo(b.ref, b.amount), fake.env.lines));
        }
        if (req.method === 'GET' && path === '/__invoices') return send(res, 200, fake.invoiceList());
        /* ---- v1.2 */
        if (req.method === 'GET' && path === '/__orders') return send(res, 200, fake.orderList());
        if (req.method === 'GET' && path === '/__products') return send(res, 200, fake.productList());
        if (req.method === 'GET' && path === '/__card_seen') return send(res, 200, fake.cardSeen);
        const threeDs = /^\/__fawry\/3ds\/(\d+)$/.exec(path);
        if (req.method === 'GET' && threeDs) return sendHtml(res, 200, threeDsPage(Number(threeDs[1])));
        if (path === '/payment/fawry/return') {
          const form = req.method === 'POST' ? new URLSearchParams(await readBody(req)) : url.searchParams;
          const o = fake.threeDs(Number(form.get('tx')), form.get('decision') === 'approve');
          const pattern = fake.env.returnUrlPattern ? new RegExp(fake.env.returnUrlPattern.startsWith('^') ? fake.env.returnUrlPattern : `^(?:${fake.env.returnUrlPattern})`) : null;
          // the order's return_url, re-checked; Fawry's parameters are never forwarded
          if (o && pattern?.test(o.returnUrl)) {
            res.writeHead(303, { location: o.returnUrl, 'content-length': 0 });
            return res.end();
          }
          return sendHtml(res, 200, '<!doctype html><title>Fawry</title><p>Done.</p>');
        }
        /* ---- v1.3: the fake Fawry's plugin and Odoo's card return (§23) */
        if (req.method === 'GET' && path === '/__card_sessions') return send(res, 200, fake.cardSessionList());
        if (path === '/atfawry/plugin/card-token') {
          if (req.method === 'GET') return sendHtml(res, 200, pluginPage(url.searchParams));
          const form = new URLSearchParams(await readBody(req));
          const returnUrl = form.get('returnUrl') ?? '';
          const r = fake.pluginSubmit(form.get('customerProfileId') ?? '', form.get('cardNumber') ?? '');
          if (r === 'invalid' || !/^https?:\/\//.test(returnUrl)) return sendHtml(res, 200, pluginPage(form, true));
          return sendHtml(res, 200, pluginReturnPage(returnUrl, {
            ...(r.card ? { card: JSON.stringify(r.card) } : {}), statusCode: String(r.statusCode), statusDescription: r.statusDescription,
          }));
        }
        const cardReturn = /^\/ecms\/fawry\/card\/return\/([A-Za-z0-9_-]{1,128})$/.exec(path);
        if (cardReturn && (req.method === 'GET' || req.method === 'POST')) {
          let form: URLSearchParams | Map<string, string> = new URLSearchParams();
          if (req.method === 'POST') {
            const type = String(req.headers['content-type'] ?? '');
            const text = await readBody(req);
            form = /multipart\/form-data/i.test(type) ? parseMultipart(text, type) : new URLSearchParams(text);
          }
          const r = fake.cardReturn(cardReturn[1]!, form, url.searchParams);
          if ('location' in r) {
            res.writeHead(303, { location: r.location, 'content-length': 0 });
            return res.end();
          }
          return sendHtml(res, r.status, `<!doctype html><title>Odoo</title><h1>${r.status === 410 ? '410: Gone' : '404: Not Found'}</h1>`);
        }
        if (req.method === 'POST' && path === '/__fawry/kiosk') return send(res, 200, fake.orderWire(fake.kioskPay(String((await json<{ reference: string }>(req)).reference))));
        if (req.method === 'POST' && path === '/__fawry/wallet') {
          const b = await json<{ ref: string; approve?: boolean }>(req);
          return send(res, 200, fake.orderWire(fake.walletPay(b.ref, b.approve !== false)));
        }
        if (req.method === 'POST' && path === '/__fawry/myfawry') return send(res, 200, fake.orderWire(fake.myfawryPay((await json<{ ref: string }>(req)).ref)));
        if (req.method === 'POST' && path === '/__fawry/expire') return send(res, 200, fake.orderWire(fake.expireReference((await json<{ ref: string }>(req)).ref)));
        if (req.method === 'POST' && path === '/__fawry/refuse') return send(res, 200, fake.orderWire(fake.refuseCancel((await json<{ ref: string }>(req)).ref)));
        if (req.method === 'POST' && path === '/__order_pay') {
          const b = await json<{ ref: string; late?: boolean; unbooked?: boolean }>(req);
          return send(res, 200, fake.orderWire(fake.orderPay(b.ref, b)));
        }
        if (req.method === 'POST' && path === '/__order_cancel') return send(res, 200, fake.orderWire(fake.cancelOrderInOdoo((await json<{ ref: string }>(req)).ref)));
        if (req.method === 'POST' && path === '/__cron') {
          fake.cron();
          return send(res, 200, { ok: true });
        }
        if (req.method === 'GET' && path === '/__events') return send(res, 200, fake.events);
        if (path === '/__callbacks') {
          if (req.method === 'POST') fake.callbackSettings = { ...fake.callbackSettings, ...(await json<Partial<FakeCallbackSettings>>(req)) };
          return send(res, 200, req.method === 'POST' ? fake.callbackSettings : fake.callbackAttempts);
        }
        if (req.method === 'POST' && path === '/__callbacks/flush') {
          await fake.flushCallbacks();
          return send(res, 200, fake.callbackAttempts);
        }
        if (req.method === 'POST' && path === FAKE_ODOO_PATH) {
          const text = await readBody(req);
          let body: unknown;
          try {
            body = JSON.parse(text, jsonIntegers);
          } catch {
            return send(res, 200, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
          }
          const callname = String((body as { params?: { callname?: unknown } })?.params?.callname ?? '');
          const fault = fake.takeFault(callname);
          // envelope-level faults are answered by handle(); transport faults decide whether the call runs
          const answerFault = fault && (fault.kind === 'in_progress' || fault.kind === 'not_sent') ? fault : null;
          const transport = fault && !answerFault ? fault : null;
          const runIt = !transport || transport.applied || transport.kind === 'drop_response';
          const answer = runIt ? fake.handle(body, req.headers.authorization ?? null, answerFault, transport) : null;
          if (transport) {
            if (transport.kind === 'timeout') {
              await sleep(transport.delayMs ?? 20_000);
              res.destroy();
              return;
            }
            if (transport.kind === 'drop_response') {
              res.destroy();
              return;
            }
            if (transport.kind === 'http500') return send(res, 500, 'Internal Server Error');
            if (transport.kind === 'rpc_error') return send(res, 200, { jsonrpc: '2.0', id: (body as { id?: unknown })?.id ?? null, error: { code: 200, message: 'Odoo Server Error' } });
            return send(res, 200, { jsonrpc: '2.0', id: (body as { id?: unknown })?.id ?? null, result: { code: 200 } });
          }
          return send(res, 200, answer);
        }
        return send(res, 404, { error: 'not found' });
      } catch (e) {
        return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
      }
    })();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const p = typeof addr === 'object' && addr ? addr.port : port;
      fake.baseUrl = `http://127.0.0.1:${p}`;
      resolve({ server, port: p, fake, url: `http://127.0.0.1:${p}${FAKE_ODOO_PATH}` });
    });
  });
}

// `node fake-odoo-server.ts --port 3419`
if (process.argv[1] && /fake-odoo-server\.ts$/.test(process.argv[1])) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 3419;
  startFakeOdooServer(port).then(
    (s) => console.log(`fake Odoo listening on ${s.url}`),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
