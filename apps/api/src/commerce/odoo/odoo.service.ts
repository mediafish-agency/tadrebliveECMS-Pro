/**
 * The Odoo channel as commerce uses it in Phase 1 (docs/ODOO-ECMS-API.md §8–§9, docs/SAAS-DESIGN.md §3.6–3.7, §5.6):
 *  - ping()      «اختبار الاتصال»: the readiness checklist as OdooPingResult. Every result is recorded in
 *                platform_audit (`odoo.ping`, no secret), which is where billingReady() finds the last one (§4.2 rule 1:
 *                billing enabled AND a successful ping within 24 h with portal payment enabled);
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
import { odooBillingReady, type Lang, type OdooPingResult, type OdooTestOtpResponse, type OtpChannel, type OtpPrefer } from '@ecms/shared';
import { and, desc, eq, gt } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { platformAudit } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { platformAuditLog } from '../../platform/audit.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { getSetting, platformConn } from '../settings/platform-settings.js';
import { loadOdooCredentials } from './credentials.js';
import { OdooClient, OdooTransportError, type OdooCallLog, type OdooClientOptions, type OdooTransportKind, type SendOtpInput } from './odoo-client.js';

/** How long OTP delivery stays "unavailable" after Odoo refused it (not installed, credentials): no call meanwhile. */
const UNAVAILABLE_MS = 10 * 60_000;
const PING_FRESH_MS = 24 * 3600_000;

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

@Injectable()
export class OdooService {
  private readonly log = new Logger('Odoo');
  private unavailableUntil = 0;

  /** A client over the stored keys, or null when Odoo is not configured. */
  async client(conn?: PlatformConn): Promise<OdooClient | null> {
    const creds = await loadOdooCredentials(conn);
    if (!creds) return null;
    return new OdooClient(creds, { ...(testClientOptions ?? {}), onCall: (l) => this.logCall(l) });
  }

  /** «اختبار الاتصال»: always answers (a failure is `ok: false` + `error`); recorded for billingReady(). */
  async ping(): Promise<OdooPingResult> {
    const checkedAt = new Date();
    const base: OdooPingResult = {
      ok: false, error: null, environment: env().ODOO_ENV, dryRun: false, company: null, currency: null, journalOk: false, journal: null,
      taxOk: false, tax: null, outstandingAccountOk: false, portalPaymentEnabled: false, providers: [],
      otp: { installed: false, sms: false, whatsappAr: false, whatsappEn: false }, schemaVersion: null, clockSkewSec: null, billingReady: false,
      checkedAt: checkedAt.toISOString(),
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
          result.billingReady = odooBillingReady(result);
          if (result.otp.installed) this.unavailableUntil = 0;
        }
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        result = { ...base, error: transportError(e.kind) };
      }
    }
    await platformAuditLog('odoo.ping', null, { result });
    return result;
  }

  /** The newest recorded ping (any age), or null. */
  async lastPing(conn: PlatformConn = platformConn()): Promise<OdooPingResult | null> {
    const [row] = await conn.select({ details: platformAudit.details }).from(platformAudit)
      .where(eq(platformAudit.action, 'odoo.ping')).orderBy(desc(platformAudit.id)).limit(1);
    return ((row?.details as { result?: OdooPingResult } | null)?.result) ?? null;
  }

  /**
   * TransitionContext.billingReady (§4.2 rule 1): billing enabled in platform_settings, no BILLING_KILL_SWITCH, and a
   * successful ping within 24 h that passed the billing checklist (portal payment enabled included).
   */
  async billingReady(conn: PlatformConn = platformConn(), now: Date = new Date()): Promise<boolean> {
    if (env().BILLING_KILL_SWITCH) return false;
    const billing = await getSetting('billing', conn);
    if (!billing.enabled) return false;
    const since = new Date(now.getTime() - PING_FRESH_MS);
    const [row] = await conn.select({ details: platformAudit.details }).from(platformAudit)
      .where(and(eq(platformAudit.action, 'odoo.ping'), gt(platformAudit.at, since))).orderBy(desc(platformAudit.id)).limit(1);
    const ping = (row?.details as { result?: OdooPingResult } | null)?.result;
    return !!ping && ping.ok && ping.billingReady === true;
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
    // one line per call: never the phone, the code, the SMS text or a key
    const line = { level: l.outcome === 'ok' ? 'info' : 'warn', msg: 'odoo call', callname: l.callname, code: l.code, error: l.error, ms: l.ms, replayed: l.replayed, dryRun: l.dryRun };
    if (l.outcome === 'ok') this.log.log(line);
    else this.log.warn(line);
  }
}
