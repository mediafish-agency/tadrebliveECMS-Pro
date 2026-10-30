/// <reference types="node" />
/**
 * «تنبيه المبيعات» (sales-alert.ts, sales-alert.section.ts; platform setting `sales`): the phone as typed — an Egyptian
 * mobile in its local form, with separators or Arabic-Indic digits, or an international E.164 number — saved in E.164;
 * an Egyptian landline or a short number refused; switching the alert on needs a phone; what a save sends is what the
 * shared schema accepts; the stored phone reads back in its local form. Every text the card shows exists in Arabic and
 * English (the real translation files), none says «Odoo», and the hint names mediafish.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, parsePlatformSetting, type Lang } from '@ecms/shared';
import { salesAlertFromForm, salesAlertToForm, salesPhoneOf, salesPhoneShown } from './sales-alert';

const WEB = new URL('../../../../../', import.meta.url); // apps/web/
const json = (path: string) => JSON.parse(readFileSync(new URL(path, WEB), 'utf8')) as Record<string, unknown>;
const FILES: Record<Lang, Record<string, unknown>> = { ar: json('public/i18n/platform/ar.json'), en: json('public/i18n/platform/en.json') };
const lookup = (lang: Lang, key: string): unknown => key.replace(/^platform\./, '').split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], FILES[lang]);

describe('the sales alert form', () => {
  it('a typed phone becomes E.164: Egyptian mobiles in any usual form, international numbers as they are', () => {
    expect(salesPhoneOf('01125353363')).toEqual({ phone: '+201125353363', error: null });
    expect(salesPhoneOf('0112 535 3363')).toEqual({ phone: '+201125353363', error: null });
    expect(salesPhoneOf('٠١١٢٥٣٥٣٣٦٣')).toEqual({ phone: '+201125353363', error: null });
    expect(salesPhoneOf('+20 112-535-3363')).toEqual({ phone: '+201125353363', error: null });
    expect(salesPhoneOf('201125353363')).toEqual({ phone: '+201125353363', error: null });
    expect(salesPhoneOf('+966501234567')).toEqual({ phone: '+966501234567', error: null });
    expect(salesPhoneOf('  ')).toEqual({ phone: null, error: null });
    for (const bad of ['0223456789', '+20223456789', '0112535336', '12345', '+12', 'phone']) expect(salesPhoneOf(bad).error, bad).toBe('invalid');
  });

  it('a save sends what the shared schema accepts; on without a phone is refused here first', () => {
    const on = salesAlertFromForm({ enabled: true, phone: '01125353363', nudges: true });
    expect(on).toEqual({ value: { trialAlert: { enabled: true, phone: '+201125353363' }, activationNudges: { enabled: true } }, error: null });
    expect(parsePlatformSetting('sales', on.value)).toEqual(on.value);
    expect(salesAlertFromForm({ enabled: true, phone: '', nudges: false })).toEqual({ value: null, error: 'required' });
    expect(salesAlertFromForm({ enabled: false, phone: '0223456789', nudges: false })).toEqual({ value: null, error: 'invalid' });
    const off = salesAlertFromForm({ enabled: false, phone: '', nudges: false });
    expect(off.value).toEqual({ trialAlert: { enabled: false, phone: null }, activationNudges: { enabled: false } });
    expect(parsePlatformSetting('sales', off.value)).toEqual(off.value);
  });

  it('the stored phone reads back in its local form (an Egyptian one); the default is off with the owner\'s phone', () => {
    expect(salesAlertToForm(DEFAULT_PLATFORM_SETTINGS.sales)).toEqual({ enabled: false, phone: '01125353363', nudges: false });
    expect(salesPhoneShown('+966501234567')).toBe('+966501234567');
    expect(salesPhoneShown(null)).toBe('');
    // a round trip through the form changes nothing
    const v = DEFAULT_PLATFORM_SETTINGS.sales;
    expect(salesAlertFromForm(salesAlertToForm(v)).value).toEqual(v);
  });
});

describe('the sales alert card\'s texts', () => {
  const section = readFileSync(new URL('src/app/features/admin/settings/sales-alert.section.ts', WEB), 'utf8');
  const keys = [...new Set([...section.matchAll(/'(platform\.settings\.salesAlert\.[\w.]+)'/g)].map((m) => m[1]!))];

  it('every key the card shows exists in Arabic and English (the errors too)', () => {
    expect(keys).toEqual(expect.arrayContaining(['platform.settings.salesAlert.title', 'platform.settings.salesAlert.enabled', 'platform.settings.salesAlert.phone']));
    for (const lang of ['ar', 'en'] as const) {
      for (const k of [...keys.filter((k) => !k.endsWith('.')), 'platform.settings.salesAlert.errors.required', 'platform.settings.salesAlert.errors.invalid']) {
        const v = lookup(lang, k);
        expect(typeof v === 'string' && v.length > 0, `${lang} ${k}`).toBe(true);
      }
    }
  });

  it('the owner\'s words: the switch and the field in Arabic, mediafish (never Odoo) in the hint', () => {
    expect(lookup('ar', 'settings.salesAlert.enabled')).toBe('تنبيه المبيعات بكل مركز جديد');
    expect(lookup('ar', 'settings.salesAlert.phone')).toBe('رقم محمول المبيعات');
    expect(lookup('en', 'settings.salesAlert.enabled')).toBe('Alert sales about every new center');
    for (const lang of ['ar', 'en'] as const) {
      const all = JSON.stringify(lookup(lang, 'settings.salesAlert'));
      expect(all).toContain('mediafish');
      expect(all).not.toMatch(/odoo/i);
      expect(lookup(lang, 'settings.salesAlert.mediafish')).toContain('sales_new_trial');
    }
  });
});
