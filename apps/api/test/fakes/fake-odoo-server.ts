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
 *   GET  /__invoices            the invoices (no tokens) · GET /__events the outbox
 *   GET|POST /__callbacks {duplicate?, reorder?, badSignature?, delayMs?, hold?}  the callback settings (POST) and the
 *                               attempts [{eventId, type, status, at, signatureOk}] (GET)
 *   POST /__callbacks/flush     send every held event (newest first with `reorder`) and retry every failed one now
 *   GET  /__health              {ok: true}
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type {
  OdooAnyEventType, OdooCallbackBody, OdooCancelInvoiceData, OdooCancelPendingReferenceData, OdooCreateInvoiceData, OdooCreditInvoiceData, OdooCreditNoteRef, OdooEvent,
  OdooEventType, OdooGetConfigData, OdooGetInvoicesData, OdooInvoice, OdooListEventsData, OdooPendingTransaction,
  OdooRefreshPayLinkData, OdooSendNotificationData, OdooUpsertCustomerData, OdooUpsertProductData, SaasPaymentMethod,
} from '@ecms/shared';

export type FakeOdooFaultKind = 'timeout' | 'drop_response' | 'http500' | 'rpc_error' | 'envelope' | 'in_progress' | 'not_sent';

export interface FakeOdooFault {
  callname?: string;
  kind: FakeOdooFaultKind;
  times?: number;
  applied?: boolean;
  /** timeout: how long the answer is held before the socket is closed (default 20 s) */
  delayMs?: number;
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
}

interface StoredEvent extends OdooEvent {
  seq: number;
  environment: Env;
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
};

const KEY_TTL_MS = 30 * 86_400_000;
const WRITES = new Set(['send_otp', 'upsert_customer', 'upsert_product', 'create_invoice', 'cancel_pending_reference', 'cancel_invoice', 'credit_invoice', 'send_notification']);
const REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ECMS_REF_RE = /^ecms:[a-z0-9-]{1,40}:(test|production):[0-9]{1,12}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PHONE_RE = /^\+[1-9][0-9]{7,14}$/;
const DEFAULT_RETURN_URL_PATTERN = '^https?://([a-z0-9-]+\\.)?(ecms\\.tadreb\\.live|ecms\\.localhost)(:[0-9]+)?/';
const FAWRY_METHODS: SaasPaymentMethod[] = ['card', 'pay_at_fawry', 'wallet', 'myfawry'];

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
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
export function odooCallbackBody(e: { event_id: string; type: OdooAnyEventType; occurred_at: string; environment: Env; ecms_invoice_ref: string }): string {
  const body: OdooCallbackBody = { event_id: e.event_id, type: e.type, occurred_at: e.occurred_at, environment: e.environment, data: { ecms_invoice_ref: e.ecms_invoice_ref } };
  return JSON.stringify(body);
}

// no parameter properties: e2e/helpers/stack.sh runs this file with Node's type stripping (strip-only mode)
class FieldError {
  readonly field: string;
  readonly message: string;
  readonly error: string;
  constructor(field: string, message: string, error = 'invalid_field') {
    this.field = field;
    this.message = message;
    this.error = error;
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
  events: StoredEvent[] = [];
  callbackSettings: FakeCallbackSettings = FakeOdoo.defaultCallbacks();
  callbackAttempts: FakeCallbackAttempt[] = [];
  /** the fake's own origin (pay links); set by startFakeOdooServer */
  baseUrl = 'http://fake-odoo.invalid';
  private keys = new Map<string, KeyEntry>();
  private offsetMs = 0;
  private seq = { partner: 800, product: 70, move: 1200, name: 0, credit: 0, payment: 30, event: 0 };
  private held: StoredEvent[] = [];
  private failed: StoredEvent[] = [];
  private inFlight = new Set<Promise<void>>();

  static defaultEnv(): FakeOdooEnv {
    return {
      sandbox: true, productionEnabled: true, suspended: false, secret: null, otpInstalled: true, sms: true, whatsappAr: true, whatsappEn: true,
      portalPaymentEnabled: true, journalOk: true, taxOk: true, outstandingAccountOk: true,
      callbackUrl: null, callbackSecret: null, providers: null, paymentMethods: null, portalFallback: false, returnUrlPattern: DEFAULT_RETURN_URL_PATTERN,
      templates: null, amountDrift: 0, hashLocked: false, foreignRefs: [], phase2: true,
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
    this.events = [];
    this.callbackSettings = FakeOdoo.defaultCallbacks();
    this.callbackAttempts = [];
    this.held = [];
    this.failed = [];
    this.seq = { partner: 800, product: 70, move: 1200, name: 0, credit: 0, payment: 30, event: 0 };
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
  handle(body: unknown, authorization: string | null, fault: FakeOdooFault | null = null): Record<string, unknown> {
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
    if (!handler) return this.fail(404, 'unknown_call_name', environment);
    if (!this.env.phase2 && callname !== 'ping' && callname !== 'send_otp') return this.fail(501, 'not_implemented', environment);
    if (fault?.kind === 'in_progress' && WRITES.has(callname)) return this.fail(409, 'request_in_progress', environment);
    try {
      if (!WRITES.has(callname)) return handler(data, environment, fault);
      // writes: the key and the shape first (an invalid request claims nothing), then the ledger
      const key = data['idempotency_key'];
      if (typeof key !== 'string' || key.length < 1 || key.length > 128) return this.fail(400, 'missing_idempotency_key', environment);
      const validate = this.validators[callname];
      validate?.(data, environment);
      return this.withKey(callname, environment, data, key, () => handler(data, environment, fault));
    } catch (e) {
      if (e instanceof FieldError) return this.fail(400, e.error, environment, e.error === 'invalid_field' ? { field: e.field } : {});
      throw e;
    }
  }

  /** §5: same key + same hash → the stored reply (replayed); another hash → 409; an earlier error → run again. */
  private withKey(callname: string, environment: Env, d: Record<string, unknown>, key: string, run: () => Envelope): Envelope {
    const now = this.now();
    for (const [k, v] of this.keys) if (now - v.at > KEY_TTL_MS) this.keys.delete(k);
    const hash = paramsHash(callname, environment, d);
    const prev = this.keys.get(key);
    if (prev) {
      if (prev.hash !== hash) return this.fail(409, 'idempotency_key_conflict', environment);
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
      return inv ? this.ok<OdooInvoice>(wire(inv), environment) : this.fail(404, 'invoice_not_found', environment);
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
        if (inv) out.invoices.push(wire(inv));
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
        environment, company: this.company(environment), currency: 'EGP',
        journal_ok: this.env.journalOk, journal: this.env.journalOk ? { id: 31, name: 'اشتراكات ECMS', code: 'ECMS' } : null,
        tax: this.env.taxOk ? { id: 55, name: 'VAT 14% (incl.)', amount: 14.0, price_include: true } : null, tax_ok: this.env.taxOk,
        outstanding_account_ok: this.env.outstandingAccountOk, portal_payment_enabled: this.env.portalPaymentEnabled,
        providers: this.providers(environment), otp, schema_version: '1.0', server_time: isoSec(this.now()),
      };
    return this.envelope(200, null, data, environment);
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
      currency: 'EGP',
      journal: dry || this.env.journalOk ? { id: dry ? 0 : 31, name: 'اشتراكات ECMS', code: 'ECMS' } : null,
      tax: dry || this.env.taxOk ? { id: dry ? 0 : 55, name: 'VAT 14% (incl.)', amount: 14.0, price_include: true } : null,
      pay_page_base_url: dry ? null : `${this.baseUrl}${this.env.portalFallback ? '/my/invoices/' : '/ecms/pay/'}`,
      portal_payment_enabled: dry ? true : this.env.portalPaymentEnabled,
      payment_methods: methods,
    };
    return this.ok(data, environment);
  }

  private configured(environment: Env, journal = true): boolean {
    return this.dry(environment) || ((!journal || this.env.journalOk) && this.env.taxOk);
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
    if (!this.products.has(`${environment}:${String(d['product_code'])}`)) return this.fail(404, 'product_not_found', environment);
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
      events: page.map((e) => ({ event_id: e.event_id, type: e.type, ecms_invoice_ref: e.ecms_invoice_ref, occurred_at: e.occurred_at })),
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
      const body = odooCallbackBody({ event_id: e.event_id, type: e.type, occurred_at: e.occurred_at, environment: e.environment, ecms_invoice_ref: e.ecms_invoice_ref });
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
    return [...this.invoices.values()].map((i) => ({ ...wire(i), pdf_url: i.pdf_url ? '***' : null, customerRef: i.customerRef, productCode: i.productCode, credited: i.credited, refusing: [...i.refusing] }));
  }
}

function refField(ref: unknown): void {
  if (typeof ref !== 'string' || !REF_RE.test(ref)) throw new FieldError('ecms_invoice_ref', 'ecms_invoice_ref must be a lowercase UUID.');
}

/** The invoice object of get_invoice (§10.5). */
function wire(i: FakeInvoice): OdooInvoice {
  return {
    ecms_invoice_ref: i.ecms_invoice_ref, move_id: i.move_id, name: i.name, environment: i.environment, state: i.state, payment_state: i.payment_state, currency: i.currency,
    amount_total: i.amount_total, amount_untaxed: i.amount_untaxed, amount_tax: i.amount_tax, amount_residual: i.amount_residual, overpaid_amount: i.overpaid_amount,
    invoice_date: i.invoice_date, due_date: i.due_date, period_start: i.period_start, period_end: i.period_end,
    payments: i.payments.map((p) => ({ ...p })), pending_transactions: i.pending_transactions.map((p) => ({ ...p })), credit_notes: i.credit_notes.map((c) => ({ ...c })),
    pdf_url: i.pdf_url,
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

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = async <T>(req: IncomingMessage): Promise<T> => JSON.parse((await readBody(req)) || '{}') as T;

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
          return send(res, 200, wire(fake.pay(b.ref, b)));
        }
        if (req.method === 'POST' && path === '/__pending') {
          const b = await json<{ ref: string; method?: SaasPaymentMethod; reference?: string; expiresAt?: string | null; refuse?: boolean }>(req);
          return send(res, 200, wire(fake.pending(b.ref, b)));
        }
        if (req.method === 'POST' && path === '/__cancel') return send(res, 200, wire(fake.cancelInOdoo((await json<{ ref: string }>(req)).ref)));
        if (req.method === 'POST' && path === '/__credit') {
          const b = await json<{ ref: string; amount?: number }>(req);
          return send(res, 200, wire(fake.creditInOdoo(b.ref, b.amount)));
        }
        if (req.method === 'GET' && path === '/__invoices') return send(res, 200, fake.invoiceList());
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
            body = JSON.parse(text);
          } catch {
            return send(res, 200, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
          }
          const callname = String((body as { params?: { callname?: unknown } })?.params?.callname ?? '');
          const fault = fake.takeFault(callname);
          // envelope-level faults are answered by handle(); transport faults decide whether the call runs
          const answerFault = fault && (fault.kind === 'in_progress' || fault.kind === 'not_sent') ? fault : null;
          const transport = fault && !answerFault ? fault : null;
          const runIt = !transport || transport.applied || transport.kind === 'drop_response';
          const answer = runIt ? fake.handle(body, req.headers.authorization ?? null, answerFault) : null;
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
