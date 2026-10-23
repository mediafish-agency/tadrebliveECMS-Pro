/**
 * L-C1 — the console's limits units (limits.model.ts): bytes edited as GB (learning) or MB (the website's media) in
 * binary units, as LIMIT_DEFAULTS are written; a typed value back to a positive integer, else null (inherit); the PUT
 * body carries only what changed; the availability losses of the learning setting (asked before saving).
 */
import { describe, expect, it } from 'vitest';
import { LIMIT_DEFAULTS, LIMIT_KEYS, resolveLimitValue } from '@ecms/shared';
import { addonSplit, changedLimits, editUnitMatches, formatLimit, fromEditValue, inheritedBase, LIMIT_GROUPS, toEditValue } from './limits.model';
import { learningLosses } from '../settings/learning-availability';

describe('limits.model', () => {
  it('every key in one group, every byte key edited in GB or MB', () => {
    expect(LIMIT_GROUPS.flatMap((g) => g.keys).sort()).toEqual([...LIMIT_KEYS].sort());
    for (const k of LIMIT_KEYS) expect(editUnitMatches(k), k).toBe(true);
  });

  it('the defaults read as round numbers in their units', () => {
    expect(toEditValue('learningStorageBytes', LIMIT_DEFAULTS.learningStorageBytes)).toBe(5);
    expect(toEditValue('learningBandwidthBytes', LIMIT_DEFAULTS.learningBandwidthBytes)).toBe(100);
    expect(toEditValue('learningMaxSourceBytes', LIMIT_DEFAULTS.learningMaxSourceBytes)).toBe(4);
    expect(toEditValue('siteMediaBytes', LIMIT_DEFAULTS.siteMediaBytes)).toBe(300);
    expect(toEditValue('siteMediaCount', 300)).toBe(300);
    expect(toEditValue('learningMaxVideoMinutes', 180)).toBe(180);
    expect(formatLimit('learningStorageBytes', 5 * 1024 ** 3, 'en')).toBe('5 GB');
    expect(formatLimit('learningStorageBytes', 1.5 * 1024 ** 3, 'en')).toBe('1.5 GB');
    expect(formatLimit('siteMediaBytes', 300 * 1024 ** 2, 'en')).toBe('300 MB');
    expect(formatLimit('learningMaxVideoMinutes', 180, 'en')).toBe('180 min');
    expect(formatLimit('learningStorageBytes', 5 * 1024 ** 3, 'ar')).toContain('جيجابايت');
  });

  it('a typed value back to what is stored: a positive integer, else null (inherit)', () => {
    expect(fromEditValue('learningStorageBytes', 5)).toBe(5 * 1024 ** 3);
    expect(fromEditValue('learningStorageBytes', 1.5)).toBe(1.5 * 1024 ** 3);
    expect(fromEditValue('siteMediaBytes', 512)).toBe(512 * 1024 ** 2);
    expect(fromEditValue('siteMediaCount', 40)).toBe(40);
    for (const v of [null, undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) expect(fromEditValue('siteMediaCount', v as number | null), String(v)).toBeNull();
    // round trip of every default
    for (const k of LIMIT_KEYS) expect(fromEditValue(k, toEditValue(k, LIMIT_DEFAULTS[k])), k).toBe(LIMIT_DEFAULTS[k]);
  });

  it('only what changed goes in the PUT body (null = back to inheriting)', () => {
    expect(changedLimits({ siteMediaCount: 300, learningStorageBytes: null }, { siteMediaCount: 300, learningStorageBytes: 9 })).toEqual({ learningStorageBytes: 9 });
    expect(changedLimits({ siteMediaCount: 300 }, { siteMediaCount: null })).toEqual({ siteMediaCount: null });
    expect(changedLimits({}, {})).toEqual({});
  });

  it('the learning setting: who loses «التعلّم» with a change', () => {
    expect(learningLosses({ allCenters: false, tenantIds: [1, 2] }, { allCenters: false, tenantIds: [1, 2, 3] })).toBe('none');
    expect(learningLosses({ allCenters: false, tenantIds: [1, 2] }, { allCenters: false, tenantIds: [2] })).toBe('some');
    expect(learningLosses({ allCenters: true, tenantIds: [] }, { allCenters: false, tenantIds: [2] })).toBe('all');
    expect(learningLosses({ allCenters: false, tenantIds: [1] }, { allCenters: true, tenantIds: [] })).toBe('none');
  });
});

describe('Phase 10: the `addon` source (packs ADD to the base, D7)', () => {
  const GiB = 1024 ** 3;
  it('a value the packs raise is its base (the plan, the default or the center\'s own) + the packs\' part', () => {
    const plan = resolveLimitValue('learningStorageBytes', null, { learningStorageBytes: 5 * GiB }, { learningStorageBytes: 10 * GiB });
    expect(plan.source).toBe('addon');
    expect(addonSplit(plan)).toEqual({ base: 5 * GiB, baseSource: 'plan', packs: 10 * GiB });
    const own = resolveLimitValue('learningStorageBytes', { learningStorageBytes: 20 * GiB }, null, { learningStorageBytes: 5 * GiB });
    expect(addonSplit(own)).toEqual({ base: 20 * GiB, baseSource: 'center', packs: 5 * GiB });
    // without packs (or from an API before Phase 10): no split
    expect(addonSplit(resolveLimitValue('learningStorageBytes', null, null))).toBeNull();
    expect(addonSplit({ value: 15 * GiB, source: 'addon' })).toBeNull();
  });

  it('what an empty field of «تعديل الحدود» falls back to is the base without the packs (the center\'s own value: the field shows it)', () => {
    expect(inheritedBase(resolveLimitValue('learningStorageBytes', null, { learningStorageBytes: 5 * GiB }, { learningStorageBytes: 5 * GiB }))).toEqual({ value: 5 * GiB, source: 'plan' });
    expect(inheritedBase(resolveLimitValue('learningStorageBytes', null, null))).toEqual({ value: LIMIT_DEFAULTS.learningStorageBytes, source: 'default' });
    expect(inheritedBase(resolveLimitValue('learningStorageBytes', { learningStorageBytes: GiB }, null, { learningStorageBytes: 5 * GiB }))).toBeNull();
    expect(inheritedBase(resolveLimitValue('learningStorageBytes', { learningStorageBytes: GiB }, null))).toBeNull();
  });

  it('the source badge and the split have their words in both languages', async () => {
    const { readFileSync } = await import('node:fs');
    for (const lang of ['ar', 'en']) {
      const t = JSON.parse(readFileSync(new URL(`../../../../../public/i18n/platform/${lang}.json`, import.meta.url), 'utf8')) as { limits: Record<string, unknown> & { source: Record<string, string> } };
      for (const s of ['center', 'plan', 'default', 'addon']) expect(t.limits.source[s], `${lang} ${s}`).toBeTruthy();
      expect(t.limits['addonSplit'], lang).toEqual(expect.stringContaining('{{packs}}'));
      expect(t.limits['packsOnTop'], lang).toEqual(expect.stringContaining('{{packs}}'));
    }
  });
});
