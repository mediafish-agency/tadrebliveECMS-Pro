import { describe, expect, it } from 'vitest';
import { odooBillingReady, type OdooPingResult } from '@ecms/shared';
import { odooChecklist, odooCodeKey } from './odoo-checklist';

const ping = (over: Partial<OdooPingResult> = {}): OdooPingResult => ({
  ok: true, error: null, environment: 'test', dryRun: false, company: { id: 1, name: 'Tadreb', vat: '123' }, currency: 'EGP', journalOk: true,
  journal: { id: 7, name: 'ECMS', code: 'ECMS' }, taxOk: true, tax: { id: 3, name: 'VAT 14%', amount: 14, priceInclude: true }, outstandingAccountOk: true,
  portalPaymentEnabled: true, providers: [{ code: 'fawry', name: 'Fawry', state: 'enabled' }], otp: { installed: true, sms: true, whatsappAr: true, whatsappEn: true },
  schemaVersion: '1.0', clockSkewSec: 3, billingReady: true, checkedAt: '2026-10-09T09:00:00Z', ...over,
});
const row = (p: OdooPingResult, key: string) => odooChecklist(p).find((r) => r.key === key);

describe('«اختبار الاتصال»: the Odoo readiness checklist', () => {
  it('a failed call: the error, the environment and «not ready» only', () => {
    const rows = odooChecklist(ping({ ok: false, error: 'invalid_credentials', billingReady: false }));
    expect(rows).toEqual([
      { key: 'connection', ok: false, value: 'invalid_credentials', explain: 'platform.settings.odoo.errors.invalid_credentials' },
      { key: 'environment', ok: null, value: 'test', explain: 'platform.settings.odoo.env.test' },
      { key: 'billingReady', ok: false, value: null },
    ]);
  });

  it('explains the known error / reason codes only (the others show the code)', () => {
    expect(odooCodeKey('not_configured')).toBe('platform.settings.odoo.errors.not_configured');
    expect(odooCodeKey('whatsapp_debug_logging')).toBe('platform.settings.odoo.errors.whatsapp_debug_logging');
    expect(odooCodeKey('something_else')).toBeNull();
    expect(odooCodeKey(null)).toBeNull();
  });

  it('a ready Odoo: every check passes and billing is ready', () => {
    const p = ping();
    expect(odooBillingReady(p)).toBe(true);
    expect(odooChecklist(p).filter((r) => r.ok === false)).toEqual([]);
    expect(row(p, 'connection')!.value).toBe('v1.0');
  });

  it('online payment in the portal off: that row fails and billing is not ready', () => {
    const p = ping({ portalPaymentEnabled: false, billingReady: false });
    expect(row(p, 'portalPayment')!.ok).toBe(false);
    expect(row(p, 'billingReady')!.ok).toBe(false);
  });

  it('a currency other than EGP, no enabled provider, a clock beyond ±300 s and a dry run show as such', () => {
    const p = ping({ currency: 'USD', providers: [{ code: 'fawry', name: 'Fawry', state: 'disabled' }], clockSkewSec: -420, dryRun: true });
    expect(row(p, 'currency')).toEqual({ key: 'currency', ok: false, value: 'USD' });
    expect(row(p, 'providers')!.ok).toBe(false);
    expect(row(p, 'clock')).toEqual({ key: 'clock', ok: false, value: '-420s' });
    expect(row(p, 'environment')!.value).toBe('test · dry run');
    expect(row(ping({ clockSkewSec: null }), 'clock')!.ok).toBeNull();
  });

  it('names typed in Odoo (company, journal, tax, payment methods) are text in their own direction; codes stay codes', () => {
    const p = ping({ journal: { id: 7, name: 'اشتراكات ECMS', code: 'ECMS' } });
    for (const key of ['company', 'journal', 'tax', 'providers']) expect(row(p, key)!.text).toBe(true);
    for (const key of ['connection', 'environment', 'currency', 'clock']) expect(row(p, key)!.text).toBeUndefined();
    expect(row(p, 'journal')!.value).toBe('اشتراكات ECMS (ECMS)');
  });
});
