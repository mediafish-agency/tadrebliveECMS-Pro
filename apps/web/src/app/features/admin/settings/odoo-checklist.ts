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
}

export function odooChecklist(p: OdooPingResult): CheckRow[] {
  const row = (key: CheckKey, ok: boolean | null, value: string | null = null): CheckRow => ({ key, ok, value });
  if (!p.ok) return [row('connection', false, p.error), row('environment', null, p.environment), row('billingReady', false)];
  const enabled = p.providers.filter((x) => x.state !== 'disabled');
  return [
    row('connection', true, p.schemaVersion ? `v${p.schemaVersion}` : null),
    row('environment', null, p.environment + (p.dryRun ? ' · dry run' : '')),
    row('company', !!p.company, p.company ? p.company.name + (p.company.vat ? ` · ${p.company.vat}` : '') : null),
    row('currency', p.currency === 'EGP', p.currency),
    row('journal', p.journalOk, p.journal ? `${p.journal.name} (${p.journal.code})` : null),
    row('tax', p.taxOk, p.tax ? p.tax.name : null),
    row('outstandingAccount', p.outstandingAccountOk),
    row('portalPayment', p.portalPaymentEnabled),
    row('providers', enabled.length > 0, p.providers.map((x) => `${x.name} (${x.state})`).join(', ') || null),
    row('otpInstalled', p.otp.installed),
    row('otpSms', p.otp.sms),
    row('otpWhatsappAr', p.otp.whatsappAr),
    row('otpWhatsappEn', p.otp.whatsappEn),
    row('clock', p.clockSkewSec === null ? null : Math.abs(p.clockSkewSec) <= ODOO_MAX_SKEW_SEC, p.clockSkewSec === null ? null : `${p.clockSkewSec > 0 ? '+' : ''}${p.clockSkewSec}s`),
    row('billingReady', p.billingReady),
  ];
}
