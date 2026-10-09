/**
 * «اختبار الاتصال» (POST API.platform.integrations.odooPing → OdooPingResult, docs/ODOO-ECMS-API.md §ping) as the
 * readiness checklist the integrations settings show: one row per condition, ok / missing / not applicable, with what
 * Odoo answered. Pure; unit-tested in odoo-checklist.spec.ts.
 */
import type { OdooPingResult } from '@ecms/shared';

/** Callbacks are refused beyond this clock difference (docs/ODOO-ECMS-API.md). */
export const ODOO_MAX_SKEW_SEC = 300;

export type CheckKey =
  | 'connection' | 'environment' | 'company' | 'currency' | 'journal' | 'tax' | 'outstandingAccount' | 'portalPayment' | 'providers'
  | 'otpInstalled' | 'otpSms' | 'otpWhatsappAr' | 'otpWhatsappEn' | 'clock' | 'billingReady';

export interface CheckRow {
  key: CheckKey;
  /** true = ready, false = missing / failing, null = informative only */
  ok: boolean | null;
  /** what Odoo answered, as plain text (names, codes, numbers) */
  value: string | null;
  /** an i18n key (platform.settings.odoo.*) that says the value in words, when the console knows it */
  explain?: string | null;
  /**
   * the value is a name typed in Odoo (company, journal, tax, payment methods): it can be Arabic, so it is shown in
   * its own direction and the body font — codes and numbers stay left to right in the monospace font
   */
  text?: true;
}

/**
 * Error keys of `ping` / reason codes of `send_otp` the console explains in words (docs/ODOO-ECMS-API.md §4 and the
 * client's transport errors; ODOO_OTP_REASONS): platform.settings.odoo.errors.<code>. Others show the code only.
 */
export const ODOO_EXPLAINED_CODES: ReadonlySet<string> = new Set([
  'not_configured', 'timeout', 'unreachable', 'bad_envelope', 'missing_credentials', 'invalid_credentials', 'client_suspended',
  'production_disabled', 'ip_not_allowed', 'unknown_call_name', 'internal_error', 'otp_not_installed',
  'dry_run', 'otp_app_not_configured', 'sms_not_configured', 'sms_failed', 'whatsapp_not_configured', 'whatsapp_debug_logging',
  'whatsapp_template_unusable', 'whatsapp_failed',
]);

/** The i18n key that explains an Odoo error / reason code, or null. */
export function odooCodeKey(code: string | null | undefined): string | null {
  return code && ODOO_EXPLAINED_CODES.has(code) ? `platform.settings.odoo.errors.${code}` : null;
}

const envKey = (env: string | null | undefined): string | null =>
  env === 'test' || env === 'production' ? `platform.settings.odoo.env.${env}` : null;

export function odooChecklist(p: OdooPingResult): CheckRow[] {
  const row = (key: CheckKey, ok: boolean | null, value: string | null = null): CheckRow => ({ key, ok, value });
  if (!p.ok) {
    return [
      { ...row('connection', false, p.error), explain: odooCodeKey(p.error) },
      { ...row('environment', null, p.environment), explain: envKey(p.environment) },
      row('billingReady', false),
    ];
  }
  const enabled = p.providers.filter((x) => x.state !== 'disabled');
  return [
    row('connection', true, p.schemaVersion ? `v${p.schemaVersion}` : null),
    { ...row('environment', null, p.environment + (p.dryRun ? ' · dry run' : '')), explain: p.dryRun ? 'platform.settings.odoo.env.dryRun' : envKey(p.environment) },
    { ...row('company', !!p.company, p.company ? p.company.name + (p.company.vat ? ` · ${p.company.vat}` : '') : null), text: true },
    row('currency', p.currency === 'EGP', p.currency),
    { ...row('journal', p.journalOk, p.journal ? `${p.journal.name} (${p.journal.code})` : null), text: true },
    { ...row('tax', p.taxOk, p.tax ? p.tax.name : null), text: true },
    row('outstandingAccount', p.outstandingAccountOk),
    row('portalPayment', p.portalPaymentEnabled),
    { ...row('providers', enabled.length > 0, p.providers.map((x) => `${x.name} (${x.state})`).join(', ') || null), text: true },
    row('otpInstalled', p.otp.installed),
    row('otpSms', p.otp.sms),
    row('otpWhatsappAr', p.otp.whatsappAr),
    row('otpWhatsappEn', p.otp.whatsappEn),
    row('clock', p.clockSkewSec === null ? null : Math.abs(p.clockSkewSec) <= ODOO_MAX_SKEW_SEC, p.clockSkewSec === null ? null : `${p.clockSkewSec > 0 ? '+' : ''}${p.clockSkewSec}s`),
    row('billingReady', p.billingReady),
  ];
}
