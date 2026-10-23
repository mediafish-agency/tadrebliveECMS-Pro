/**
 * Phase 10 — the console's plans and add-ons rules (plan-catalog.ts): the entitlements editor keeps protected video
 * with «التعلّم» only; what a plan card says it includes; an add-on's unit in words; the product code a new price row
 * proposes and when one is required (every price but the Basic plan's carries its own); the page's texts exist.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIMIT_DEFAULTS, SAAS_PLAN_ENTITLEMENTS_0018, SAAS_PRODUCT_CODES, SAAS_STORAGE_PACK_BYTES, checkPlanEntitlements } from '@ecms/shared';
import { PRODUCT_CODE_RE, addonUnitText, includedKeys, includedStorage, isLimitKey, productCodeRequired, setEntitlement, suggestedProductCode } from './plan-catalog';

const GiB = 1024 ** 3;

describe('«ما تشمله الباقة» (plans.entitlements)', () => {
  it('turning «التعلّم» off takes protected video with it; video cannot be turned on without «التعلّم»', () => {
    expect(setEntitlement({}, 'learning', true)).toEqual({ learning: true, video: false });
    expect(setEntitlement({ learning: true }, 'video', true)).toEqual({ learning: true, video: true });
    expect(setEntitlement({ learning: true, video: true }, 'learning', false)).toEqual({ learning: false, video: false });
    expect(setEntitlement({ learning: false }, 'video', true)).toEqual({ learning: false, video: false });
    expect(setEntitlement(null, 'learning', false)).toEqual({ learning: false, video: false });
    // whatever the editor writes, the plan hook accepts it
    for (const prev of [{}, { learning: true }, { learning: true, video: true }]) {
      for (const k of ['learning', 'video'] as const) {
        for (const on of [true, false]) expect(checkPlanEntitlements(setEntitlement(prev, k, on)).ok, JSON.stringify([prev, k, on])).toBe(true);
      }
    }
  });

  it('a card lists what the plan includes (migration 0018: Basic none, Learning and founding both) and its learning storage', () => {
    expect(includedKeys(SAAS_PLAN_ENTITLEMENTS_0018.standard)).toEqual([]);
    expect(includedKeys(SAAS_PLAN_ENTITLEMENTS_0018.learning)).toEqual(['learning', 'video']);
    expect(includedKeys({ video: true })).toEqual([]);
    expect(includedStorage(SAAS_PLAN_ENTITLEMENTS_0018.learning, { learningStorageBytes: 5 * GiB }, LIMIT_DEFAULTS.learningStorageBytes)).toBe(5 * GiB);
    expect(includedStorage({ learning: true }, {}, LIMIT_DEFAULTS.learningStorageBytes)).toBe(LIMIT_DEFAULTS.learningStorageBytes);
    expect(includedStorage(SAAS_PLAN_ENTITLEMENTS_0018.standard, { learningStorageBytes: 5 * GiB }, LIMIT_DEFAULTS.learningStorageBytes)).toBeNull();
  });
});

describe('«الإضافات»', () => {
  it('a pack\'s unit in its limit\'s own unit («5 GB»); an unknown key or no unit reads «—»', () => {
    expect(addonUnitText('learningStorageBytes', SAAS_STORAGE_PACK_BYTES, 'en')).toBe('5 GB');
    expect(addonUnitText('learningStorageBytes', SAAS_STORAGE_PACK_BYTES, 'ar')).toContain('جيجابايت');
    expect(addonUnitText('siteMediaCount', 100, 'en')).toBe('100 items');
    expect(addonUnitText('nope', 5, 'en')).toBe('—');
    expect(addonUnitText('learningStorageBytes', 0, 'en')).toBe('—');
    expect(isLimitKey('learningStorageBytes')).toBe(true);
    expect(isLimitKey('learning_storage')).toBe(false);
  });

  it('the product code a new price proposes: the known ones (§24.2), else ECMS-<CODE>-M / -Y; every one fits the check', () => {
    expect(suggestedProductCode({ kind: 'plan', code: 'learning' }, 'month')).toBe(SAAS_PRODUCT_CODES.plans.learning.month);
    expect(suggestedProductCode({ kind: 'plan', code: 'standard' }, 'year')).toBe('ECMS-STD-Y');
    expect(suggestedProductCode({ kind: 'addon', code: 'learning_storage_5gb' }, 'year')).toBe('ECMS-STG5-Y');
    expect(suggestedProductCode({ kind: 'plan', code: 'pro_plus' }, 'month')).toBe('ECMS-PROPLUS-M');
    expect(suggestedProductCode({ kind: 'addon', code: 'sms_pack_500' }, 'year')).toBe('ECMS-SMSPACK500-Y');
    expect(suggestedProductCode({ kind: 'plan', code: 'toString' }, 'month')).toBe('ECMS-TOSTRING-M');
    for (const c of ['ECMS-LRN-M', 'ECMS-STG5-Y', suggestedProductCode({ kind: 'plan', code: 'a'.repeat(31) }, 'year')]) expect(c).toMatch(PRODUCT_CODE_RE);
    expect('ecms-lrn-m').not.toMatch(PRODUCT_CODE_RE);
  });

  it('only the Basic plan\'s prices may leave the code empty (they fall back to ECMS-STD-*)', () => {
    expect(productCodeRequired({ kind: 'plan', code: 'standard' })).toBe(false);
    expect(productCodeRequired({ kind: 'plan', code: 'learning' })).toBe(true);
    expect(productCodeRequired({ kind: 'plan', code: 'founding' })).toBe(true);
    expect(productCodeRequired({ kind: 'addon', code: 'standard' })).toBe(true);
  });
});

describe('the plans and add-ons texts (platform scope)', () => {
  const load = (lang: string) => JSON.parse(readFileSync(new URL(`../../../../../public/i18n/platform/${lang}.json`, import.meta.url), 'utf8')) as Record<string, unknown>;
  const get = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);
  const files = ['plans.page.ts', 'plan-entitlements.ts', 'addon-edit.page.ts', 'addon-unit.ts', 'plan-prices.ts', 'price.dialog.ts'];

  it('every platform.plans / platform.addons key the pages name exists in Arabic and English', () => {
    const keys = new Set<string>();
    for (const f of files) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      for (const m of src.matchAll(/'platform\.((?:plans|addons)\.[a-zA-Z0-9_.-]+)'/g)) if (!m[1]!.endsWith('.')) keys.add(m[1]!);
    }
    for (const k of ['learning', 'video']) keys.add(`addons.requires.${k}`);
    for (const k of ['none', 'learning', 'video']) keys.add(`addons.requiresOption.${k}`);
    expect(keys.size).toBeGreaterThan(40);
    for (const lang of ['ar', 'en']) {
      const copy = load(lang);
      for (const k of keys) expect(typeof get(copy, k) === 'string' && (get(copy, k) as string).length > 0, `${lang}: platform.${k}`).toBe(true);
    }
  });
});
