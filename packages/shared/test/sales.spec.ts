/**
 * Sales signals (sales.ts): the platform setting `sales` (the new-trial alert: off by default, the owner's phone, E.164,
 * an Egyptian number a mobile, a phone to switch it on) and a center's activation (its first attendance within 72 h of
 * its creation), the same rule the registry's `activation` field computes in SQL.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, PLATFORM_SETTINGS_SCHEMAS, parsePlatformSetting } from '../src/platform-settings.js';
import { tenantModel } from '../src/registry/platform.js';
import {
  ACTIVATION_WINDOW_HOURS, SALES_NEW_TRIAL_PARAMS, SALES_NEW_TRIAL_TEMPLATE, TENANT_ACTIVATION_LABELS, TENANT_ACTIVATION_STATES, activationState, isSalesPhone,
} from '../src/sales.js';

describe('the platform setting `sales` (the new-trial alert)', () => {
  it('is off by default, with the owner\'s phone', () => {
    expect(DEFAULT_PLATFORM_SETTINGS.sales).toEqual({ trialAlert: { enabled: false, phone: '+201125353363' }, activationNudges: { enabled: false } });
    expect(PLATFORM_SETTINGS_SCHEMAS.sales).toBeDefined();
  });

  it('takes an E.164 mobile; an Egyptian number must be a mobile (010 / 011 / 012 / 015)', () => {
    for (const ok of ['+201125353363', '+201001234567', '+201212345678', '+201512345678', '+966501234567', '+447700900123']) {
      expect(isSalesPhone(ok), ok).toBe(true);
      expect(parsePlatformSetting('sales', { trialAlert: { enabled: true, phone: ok } }), ok).not.toBeNull();
    }
    for (const bad of ['01125353363', '201125353363', '+2011253533630', '+20112535336', '+201312345678', '+20212345678', '+0123456789', '+20 112 535 3363', '']) {
      expect(isSalesPhone(bad), bad).toBe(false);
      expect(parsePlatformSetting('sales', { trialAlert: { enabled: false, phone: bad } }), bad).toBeNull();
    }
  });

  it('switching it on needs a phone; off, the phone may be empty', () => {
    expect(parsePlatformSetting('sales', { trialAlert: { enabled: true, phone: null } })).toBeNull();
    const r = PLATFORM_SETTINGS_SCHEMAS.sales.safeParse({ trialAlert: { enabled: true, phone: null } });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['trialAlert.phone', 'sales_phone_required']]);
    expect(parsePlatformSetting('sales', { trialAlert: { enabled: false, phone: null } })).toEqual({ trialAlert: { enabled: false, phone: null }, activationNudges: { enabled: false } });
    expect(parsePlatformSetting('sales', {})).toBeNull();
  });

  it('the template and its params (mf_ecms_billing_otp sales_new_trial)', () => {
    expect(SALES_NEW_TRIAL_TEMPLATE).toBe('sales_new_trial');
    expect(SALES_NEW_TRIAL_PARAMS).toEqual(['center', 'owner_name', 'owner_phone', 'governorate', 'plan', 'source']);
  });
});

describe('a center\'s activation', () => {
  const created = '2026-10-20T10:00:00.000Z';
  const plus = (h: number) => new Date(Date.parse(created) + h * 3_600_000);

  it('activated: the first attendance within 72 h of the creation (72 h included); late after; waiting / inactive without one', () => {
    expect(ACTIVATION_WINDOW_HOURS).toBe(72);
    expect(activationState(created, plus(1), plus(500))).toBe('activated');
    expect(activationState(created, plus(72), plus(500))).toBe('activated');
    expect(activationState(new Date(created), plus(72).toISOString(), plus(500))).toBe('activated');
    expect(activationState(created, new Date(plus(72).getTime() + 1), plus(500))).toBe('late');
    expect(activationState(created, null, plus(71))).toBe('waiting');
    expect(activationState(created, null, plus(72))).toBe('inactive');
  });

  it('every state has its words and a badge option on the centers list', () => {
    const field = tenantModel.fields['activation']!;
    expect(field.options?.map((o) => o.value)).toEqual([...TENANT_ACTIVATION_STATES]);
    expect(field.options?.map((o) => o.color)).toEqual(['ok', 'info', 'muted', 'warn']);
    for (const s of TENANT_ACTIVATION_STATES) {
      expect(TENANT_ACTIVATION_LABELS[s].ar).not.toBe('');
      expect(TENANT_ACTIVATION_LABELS[s].en).not.toBe('');
    }
    expect(TENANT_ACTIVATION_LABELS.activated).toEqual({ ar: 'بدأ العمل خلال 3 أيام', en: 'Started within 3 days' });
    // the SQL says the same window
    expect(field.sql).toContain(`interval '${ACTIVATION_WINDOW_HOURS} hours'`);
    expect(tenantModel.filters?.map((f) => f.key)).toEqual(expect.arrayContaining(['activated', 'not_started']));
  });
});
