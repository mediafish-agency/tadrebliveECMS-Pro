/**
 * The Odoo channel as commerce uses it in Phase 1 (docs/ODOO-ECMS-API.md §8–§9, docs/SAAS-DESIGN.md §3.6–3.7, §5.6):
 *  - ping()      «اختبار الاتصال»: the readiness checklist as OdooPingResult. Every result is recorded in
 *                platform_audit (`odoo.ping`, no secret) and in `billing_cursor` (last_ping_at; last_ping_ok =
 *                ok ∧ odooBillingReady(…, 'invoice'), last_ping_cart_ok = ok ∧ odooBillingReady(…, 'cart') — both
 *                every time, so a mode switch never waits for the next ping), which is where billingReady() /
 *                pingReady() read it for the CURRENT billing.mode (§4.2 rule 1: billing enabled AND a successful ping
 *                within 24 h that passed the billing checklist — portal payment in invoice mode, get_config.cart
 *                available with a method in cart mode);
 *  - billing calls (Phase 2, docs/ODOO-ECMS-API.md v1.1): client() logs every call into `billing_calls` (callname,
 *                code, ms, op key — never params, a phone or a pay link); billingSlot() caps the Odoo billing calls in
 *                flight at SAAS_BILLING_LIMITS.maxInFlight for the whole process; config() caches get_config;
 *  - cart payments (v1.2 §16–§22, v1.3 §23): the v1.2 / v1.3 calls are logged the same way (the call log row has no
 *                data at all; since v1.3 no card data exists in ECMS anyway); paymentSlot() is the payment calls' own
 *                pool (SAAS_ORDER_LIMITS.paymentSlots, 4 in flight, F8: an init_payment may wait on Fawry for a minute
 *                and must not starve the outbox); cachedConfig() carries get_config.cart;
 *  - testOtp()   «إرسال رمز تجريبي»: send_otp, purpose `admin_test`, key `otp:test-<uuid>:1`, a random code never shown,
 *                stored or logged;
 *  - sendOtp()   the delivery of the OTP service (otp/otp-delivery.ts). An in-doubt transport failure is resent ONCE
 *                with the same key and the same code (Odoo never acts twice for one key, §5); `otp_not_installed`,
 *                401 and 403 mark OTP delivery unavailable for a while (signup falls back to assisted) and raise a
 *                critical alert; `sent: false` because no OTP app is configured or the call was a dry run is
 *                "unavailable" for that call only; any other `sent: false` is a failed delivery (§9: the user gets
 *                otp_delivery_failed and may resend after the cooldown).
 */
import { randomInt, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  ODOO_PHASE2_CALLS, ODOO_V12_CALLS, ODOO_V13_CALLS, SAAS_ADDON_LIMITS, SAAS_BILLING_LIMITS, SAAS_ORDER_LIMITS, odooBillingReady,
  type Lang, type OdooPingResult, type OdooTestOtpResponse, type OtpChannel, type OtpPrefer, type SaasBillingMode,
} from '@ecms/shared';
import { desc, eq, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { platformDb } from '../../db/platform-db.js';
import { platformAudit, saasBillingCalls } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { platformAuditLog } from '../../platform/audit.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { getSetting, platformConn } from '../settings/platform-settings.js';
import { loadOdooCredentials } from './credentials.js';
import {
  OdooClient, OdooTransportError, type OdooCallLog, type OdooCallResult, type OdooClientOptions, type OdooPhase2Data, type OdooTransportKind,
  type SendOtpInput,
} from './odoo-client.js';

/** How long OTP delivery stays "unavailable" after Odoo refused it (not installed, credentials): no call meanwhile. */
const UNAVAILABLE_MS = 10 * 60_000;
const PING_FRESH_MS = 24 * 3600_000;
/**
 * A `billing_paused` alert bumped this recently means the billing worker is paused (it re-raises it on every pause, the
 * probe cycle is 5 minutes): billingReady() is false meanwhile (R1-F4 — a payment may be waiting behind the pause).
 */
export const BILLING_PAUSE_FRESH_MS = 10 * 60_000;

export interface OdooOtpDelivery {
  sent: boolean;
  channel: OtpChannel | null;
  /** send_otp's reason_code, the envelope error or the transport kind */
  reason: string | null;
  /** Odoo cannot deliver at all right now (not configured / not installed / refused credentials) */
  unavailable: boolean;
}

/** A transport failure as the admin checklist names it. */
function transportError(kind: OdooTransportKind): string {
  if (kind === 'timeout') return 'timeout';
  if (kind === 'size' || kind === 'json' || kind === 'envelope' || kind === 'rpc') return 'bad_envelope';
  return 'unreachable';
}

let testClientOptions: OdooClientOptions | null = null;
/** Tests only: options for every client built from now on (e.g. `{url}` of the in-process fake). null = env. */
export function setOdooClientOptionsForTests(o: OdooClientOptions | null): void {
  testClientOptions = o;
}

/** the calls logged in billing_calls: Phase 2 (v1.1) and the cart's (v1.2, v1.3) */
const PHASE2: ReadonlySet<string> = new Set<string>([...ODOO_PHASE2_CALLS, ...ODOO_V12_CALLS, ...ODOO_V13_CALLS]);

/** The process-wide cap on Odoo billing calls in flight (SAAS_BILLING_LIMITS.maxInFlight): a FIFO semaphore. */
class Slots {
  private used = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.used >= this.max) await new Promise<void>((r) => this.waiting.push(r));
    else this.used++;
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.used--;
    }
  }

  get inFlight(): number {
    return this.used;
  }
}

const slots = new Slots(SAAS_BILLING_LIMITS.maxInFlight);
/** the payment calls' own pool (init_payment, poll_payment, the synchronous reads of the pay pages) */
const paymentSlots = new Slots(SAAS_ORDER_LIMITS.paymentSlots);

/** What billingReady() / pingReady() read: the cursor row written by ping() (and reset by the environment switch). */
export interface PingState {
  at: Date | null;
  ok: boolean;
}

@Injectable()
export class OdooService {
  private readonly log = new Logger('Odoo');
  private unavailableUntil = 0;

  private configCache: { at: number; data: OdooPhase2Data<'get_config'> | null; error: string | null } | null = null;

  /** A client over the stored keys, or null when Odoo is not configured. */
  async client(conn?: PlatformConn): Promise<OdooClient | null> {
    const creds = await loadOdooCredentials(conn);
    if (!creds) return null;
    return new OdooClient(creds, { ...(testClientOptions ?? {}), onCall: (l) => this.logCall(l) });
  }

  /**
   * Run one Odoo billing call under the process-wide cap (≤ SAAS_BILLING_LIMITS.maxInFlight at once). Never call it
   * inside a database transaction: the slot may wait, and no transaction is ever held across an HTTP call.
   */
  billingSlot<T>(fn: () => Promise<T>): Promise<T> {
    return slots.run(fn);
  }

  /**
   * Run one synchronous payment call (init_payment, poll_payment, list_payment_methods, list_saved_cards…) under its
   * own process-wide cap (SAAS_ORDER_LIMITS.paymentSlots). Never inside a database transaction.
   */
  paymentSlot<T>(fn: () => Promise<T>): Promise<T> {
    return paymentSlots.run(fn);
  }

  /** Payment calls in flight right now (tests). */
  get paymentCallsInFlight(): number {
    return paymentSlots.inFlight;
  }

  /** Billing calls in flight right now (tests, health). */
  get billingCallsInFlight(): number {
    return slots.inFlight;
  }

  /**
   * get_config (§10.1), cached for `maxAgeMs`: `data` null with `error` = the envelope error (`unknown_call_name` /
   * `not_implemented`: no Phase 2 addon) or the transport kind; `not_configured` without keys.
   */
  async config(maxAgeMs = 10 * 60_000): Promise<{ data: OdooPhase2Data<'get_config'> | null; error: string | null }> {
    const c = this.configCache;
    if (c && Date.now() - c.at < maxAgeMs) return { data: c.data, error: c.error };
    const client = await this.client();
    let out: { data: OdooPhase2Data<'get_config'> | null; error: string | null };
    if (!client) out = { data: null, error: 'not_configured' };
    else {
      try {
        const r: OdooCallResult<OdooPhase2Data<'get_config'>> = await this.billingSlot(() => client.getConfig());
        out = r.outcome.kind === 'ok' ? { data: r.data, error: null } : { data: null, error: r.outcome.error };
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        out = { data: null, error: transportError(e.kind) };
      }
    }
    this.configCache = { at: Date.now(), ...out };
    return out;
  }

  /**
   * v1.4 (docs/ODOO-ECMS-API.md §24.4): mediafish takes create_order `lines[]` — get_config.cart.lines, read within
   * `maxAgeMs` (a call when older; never inside a transaction). False while unknown or unreachable (fail closed: packs and
   * mid-period changes are then not offered, a plan alone is one v1.3 product).
   */
  async linesSupported(maxAgeMs = 10 * 60_000): Promise<boolean> {
    return (await this.config(maxAgeMs)).data?.cart?.lines === true;
  }

  /** The same from the cache only (no call; refreshed in the background when old; false while unknown). */
  cachedLinesSupported(): boolean {
    return this.cachedConfig()?.cart?.lines === true;
  }

  /**
   * The most lines one order may carry (mediafish review): get_config.cart.max_lines from the cache, never above ECMS's
   * own SAAS_ADDON_LIMITS.maxLines (10; also while unknown — a v1.3 cart sells one plan line anyway).
   */
  maxLines(): number {
    const m = this.cachedConfig()?.cart?.max_lines;
    return typeof m === 'number' && Number.isInteger(m) && m >= 1 ? Math.min(m, SAAS_ADDON_LIMITS.maxLines) : SAAS_ADDON_LIMITS.maxLines;
  }

  /** The cached get_config answer without calling Odoo (null when none yet); refreshed in the background when old. */
  cachedConfig(): OdooPhase2Data<'get_config'> | null {
    const c = this.configCache;
    if (!c || Date.now() - c.at > 10 * 60_000) void this.config().catch(() => undefined);
    return c?.data ?? null;
  }

  /**
   * «اختبار الاتصال»: always answers (a failure is `ok: false` + `error`); recorded for billingReady(). The cart-mode
   * checklist needs get_config.cart: read fresh after a healthy ping in cart mode or when `withCart` (the readiness page,
   * so B4's invoice → cart switch records it before the mode changes); an invoice-mode ping uses the cached get_config
   * only (no extra Odoo call: the invoice-mode flows are unchanged).
   */
  async ping(opts: { withCart?: boolean } = {}): Promise<OdooPingResult> {
    const checkedAt = new Date();
    const base: OdooPingResult = {
      ok: false, error: null, environment: env().ODOO_ENV, dryRun: false, company: null, currency: null, journalOk: false, journal: null,
      taxOk: false, tax: null, outstandingAccountOk: false, portalPaymentEnabled: false, providers: [],
      otp: { installed: false, sms: false, whatsappAr: false, whatsappEn: false }, schemaVersion: null, clockSkewSec: null, cart: null,
      billingReady: false, cartReady: false, checkedAt: checkedAt.toISOString(),
    };
    let result: OdooPingResult;
    const client = await this.client();
    if (!client) {
      result = { ...base, error: 'not_configured' };
    } else {
      try {
        const r = await client.ping();
        if (r.outcome.kind !== 'ok' || !r.data) {
          result = { ...base, error: r.outcome.kind === 'error' ? r.outcome.error : 'bad_envelope', dryRun: r.dryRun };
        } else {
          const d = r.data;
          const serverMs = d.server_time ? Date.parse(d.server_time) : NaN;
          result = {
            ...base, ok: true, dryRun: r.dryRun, company: d.company, currency: d.currency, journalOk: d.journal_ok, journal: d.journal,
            taxOk: d.tax_ok, tax: d.tax ? { id: d.tax.id, name: d.tax.name, amount: d.tax.amount, priceInclude: d.tax.price_include } : null,
            outstandingAccountOk: d.outstanding_account_ok, portalPaymentEnabled: d.portal_payment_enabled, providers: d.providers,
            otp: { installed: d.otp.installed, sms: d.otp.sms, whatsappAr: d.otp.whatsapp_ar, whatsappEn: d.otp.whatsapp_en },
            schemaVersion: d.schema_version, clockSkewSec: Number.isFinite(serverMs) ? Math.round((serverMs - checkedAt.getTime()) / 1000) : null,
          };
          if (result.otp.installed) this.unavailableUntil = 0;
        }
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        result = { ...base, error: transportError(e.kind) };
      }
    }
    let invoiceReady = false;
    if (result.ok) {
      // cart payments (v1.2 §19.6): the cart-mode checklist needs get_config.cart instead of the portal payment — fresh
      // in cart mode (or when asked), else whatever config() last cached (none yet: the cart checklist fails closed)
      const mode = (await getSetting('billing', platformDb()).catch(() => null))?.mode ?? 'invoice';
      const cfg = mode === 'cart' || opts.withCart
        ? (await this.config(0).catch(() => null))?.data ?? null
        : this.configCache?.data ?? null;
      const cart = cfg?.cart ?? null;
      result.cart = cart ? { available: cart.available, methods: [...cart.methods] } : null;
      invoiceReady = odooBillingReady(result, 'invoice');
      result.cartReady = odooBillingReady(result, 'cart');
      result.billingReady = mode === 'cart' ? result.cartReady : invoiceReady;
    }
    await platformAuditLog('odoo.ping', null, { result });
    // the billing gate's copy (billing_cursor is a singleton: written by 0005 — inserted here on an older database);
    // both checklists every time: the gate reads the one of the current billing.mode (pingState)
    await platformDb().execute(sql`
      insert into billing_cursor (id, last_ping_at, last_ping_ok, last_ping_cart_ok, updated_at)
      values (1, ${checkedAt}, ${result.ok && invoiceReady}, ${result.ok && result.cartReady === true}, now())
      on conflict (id) do update set last_ping_at = excluded.last_ping_at, last_ping_ok = excluded.last_ping_ok,
        last_ping_cart_ok = excluded.last_ping_cart_ok, updated_at = now()`)
      .catch((e: unknown) => this.log.warn(`billing_cursor ping not recorded: ${(e as Error).message}`));
    return result;
  }

  /**
   * The last ping as the billing gate sees it (billing_cursor, the current environment only), against the checklist of
   * `mode` (default: the stored billing.mode) — invoice: last_ping_ok (portal payment); cart: last_ping_cart_ok
   * (get_config.cart available with a method, no portal payment).
   */
  async pingState(conn: PlatformConn = platformConn(), mode?: SaasBillingMode): Promise<PingState> {
    const m = mode ?? (await getSetting('billing', conn)).mode;
    const r = await conn.execute(sql`select environment, last_ping_at as at, last_ping_ok as ok, last_ping_cart_ok as cart_ok from billing_cursor where id = 1`);
    const row = r.rows[0] as { environment: string | null; at: Date | string | null; ok: boolean | null; cart_ok: boolean | null } | undefined;
    // a ping recorded before an environment switch counts for nothing (env-switch.ts resets it anyway)
    if (!row || (row.environment !== null && row.environment !== env().ODOO_ENV)) return { at: null, ok: false };
    return { at: row.at ? new Date(row.at) : null, ok: (m === 'cart' ? row.cart_ok : row.ok) === true };
  }

  /** A successful ping within 24 h that passed the billing checklist of `mode` (odooBillingReady), in this environment. */
  async pingReady(conn: PlatformConn = platformConn(), now: Date = new Date(), mode?: SaasBillingMode): Promise<boolean> {
    const p = await this.pingState(conn, mode);
    return p.ok && !!p.at && now.getTime() - p.at.getTime() <= PING_FRESH_MS;
  }

  /** The newest recorded ping (any age), or null. */
  async lastPing(conn: PlatformConn = platformConn()): Promise<OdooPingResult | null> {
    const [row] = await conn.select({ details: platformAudit.details }).from(platformAudit)
      .where(eq(platformAudit.action, 'odoo.ping')).orderBy(desc(platformAudit.id)).limit(1);
    return ((row?.details as { result?: OdooPingResult } | null)?.result) ?? null;
  }

  /**
   * TransitionContext.billingReady (§4.2 rule 1; B3's RESTRICT_OK): billing enabled in platform_settings, no
   * BILLING_KILL_SWITCH, a successful ping within 24 h that passed the billing checklist of the current billing.mode
   * (invoice: portal payment enabled; cart: get_config.cart available with a method; in production every provider
   * `enabled`, D4) — read from billing_cursor (pingReady) — and the billing
   * worker not paused: no unacknowledged `billing_paused` alert raised or bumped in the last 10 minutes (R1-F4; the
   * pause itself lives in the worker's memory, the alert is what every process sees).
   */
  async billingReady(conn: PlatformConn = platformConn(), now: Date = new Date()): Promise<boolean> {
    if (env().BILLING_KILL_SWITCH) return false;
    const billing = await getSetting('billing', conn);
    if (!billing.enabled) return false;
    if (!(await this.pingReady(conn, now, billing.mode))) return false;
    return !(await this.recentlyPaused(conn, now));
  }

  /** An open `billing_paused` alert bumped within BILLING_PAUSE_FRESH_MS of `now`. */
  async recentlyPaused(conn: PlatformConn = platformConn(), now: Date = new Date()): Promise<boolean> {
    const since = new Date(now.getTime() - BILLING_PAUSE_FRESH_MS);
    const r = await conn.execute(sql`select 1 from ops_alerts where kind = 'billing_paused' and acked_at is null and last_at > ${since} and last_at <= ${new Date(now.getTime() + 60_000)} limit 1`);
    return r.rows.length > 0;
  }

  /** false while a recent refusal (not installed / credentials) says Odoo cannot deliver codes. */
  deliveryLikelyAvailable(now = Date.now()): boolean {
    return now >= this.unavailableUntil;
  }

  /** send_otp for the OTP service; an in-doubt failure is resent once with the same key and code. */
  async sendOtp(i: SendOtpInput): Promise<OdooOtpDelivery> {
    const client = await this.client();
    if (!client) return { sent: false, channel: null, reason: 'not_configured', unavailable: true };
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await client.sendOtp(i);
        if (r.outcome.kind === 'error') {
          const { code, error } = r.outcome;
          if (code === 501 || code === 401 || code === 403) {
            this.unavailableUntil = Date.now() + UNAVAILABLE_MS;
            await raiseOpsAlert({ kind: 'otp_failure_rate', severity: 'critical', subject: `odoo:${error}`, details: { code, error, purpose: i.purpose } });
            return { sent: false, channel: null, reason: error, unavailable: true };
          }
          return { sent: false, channel: null, reason: error, unavailable: false };
        }
        const d = r.data!;
        // nothing CAN be delivered (no OTP app on the Odoo client, or a test environment without a sandbox company):
        // like a missing addon for this call (signup falls back to assisted), without the 10-minute pause
        const unavailable = !d.sent && (d.reason_code === 'otp_app_not_configured' || d.reason_code === 'dry_run');
        return { sent: d.sent, channel: d.sent ? d.channel : null, reason: d.reason_code, unavailable };
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        if (e.inDoubt && attempt === 0) continue; // same key, same code: Odoo replays or runs it once
        return { sent: false, channel: null, reason: transportError(e.kind), unavailable: false };
      }
    }
  }

  /** «إرسال رمز تجريبي» to a staff phone (purpose admin_test; the code is random and goes nowhere else). */
  async testOtp(phoneE164: string, lang: Lang, prefer: OtpPrefer | undefined, smsTemplate: string): Promise<OdooTestOtpResponse> {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const r = await this.sendOtp({
      idempotencyKey: `otp:test-${randomUUID()}:1`, phoneE164, code, lang, purpose: 'admin_test', prefer: prefer ?? 'sms_first',
      smsText: smsTemplate.replaceAll('{{code}}', code), brand: 'ECMS Pro',
    });
    await platformAuditLog('odoo.test_otp', null, { sent: r.sent, channel: r.channel, reasonCode: r.reason });
    return { sent: r.sent, channel: r.channel, reasonCode: r.reason };
  }

  private logCall(l: OdooCallLog): void {
    // one line per call: never the phone, the code, the SMS text, params, a pay link or a key
    const line = { level: l.outcome === 'ok' ? 'info' : 'warn', msg: 'odoo call', callname: l.callname, code: l.code, error: l.error, ms: l.ms, replayed: l.replayed, dryRun: l.dryRun };
    if (l.outcome === 'ok') this.log.log(line);
    else this.log.warn(line);
    // the billing call log (Phase 2 calls): outside any transaction, never failing the call
    if (PHASE2.has(l.callname)) {
      void platformDb().insert(saasBillingCalls).values({
        callname: l.callname, environment: env().ODOO_ENV, code: l.code, error: l.error, ms: l.ms, replayed: l.replayed, dryRun: l.dryRun,
        opKey: l.opKey, outcome: l.outcome,
      }).catch((e: unknown) => this.log.warn(`billing_calls not recorded: ${(e as Error).message}`));
    }
  }
}
