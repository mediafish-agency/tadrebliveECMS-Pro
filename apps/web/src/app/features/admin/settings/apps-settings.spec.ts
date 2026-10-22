import { describe, expect, it } from 'vitest';
import { AppReleaseSettingsSchema, DEFAULT_PLATFORM_SETTINGS } from '@ecms/shared';
import { appsLosses, orderErrors, releaseErrors, releaseFromForm, releaseToForm, sameRelease, storeUrlError, versionError, type ReleaseForm } from './apps-settings';

const empty = (): ReleaseForm => releaseToForm(DEFAULT_PLATFORM_SETTINGS.app_release);

describe('«إصدارات التطبيق» (P8-W, platform setting app_release)', () => {
  it('the default round-trips: every field empty ↔ null, no notes', () => {
    const f = empty();
    expect(f).toEqual({ android: { latest: '', min: '', soft: '', storeUrl: '' }, ios: { latest: '', min: '', soft: '', storeUrl: '' }, notesAr: '', notesEn: '' });
    expect(releaseFromForm(f)).toEqual(DEFAULT_PLATFORM_SETTINGS.app_release);
    expect(releaseErrors(f)).toEqual({});
  });

  it('a filled form saves what the shared schema accepts (trimmed; notes in both languages)', () => {
    const f = empty();
    f.android = { latest: ' 1.4.0 ', min: '1.2.0', soft: '1.3.0', storeUrl: 'https://play.google.com/store/apps/details?id=live.tadreb.ecms.app' };
    f.ios = { latest: '1.4.0', min: '', soft: '', storeUrl: 'https://apps.apple.com/eg/app/ecms-pro/id1' };
    f.notesAr = 'تحسينات في كشف الحضور';
    const v = releaseFromForm(f);
    expect(releaseErrors(f)).toEqual({});
    expect(AppReleaseSettingsSchema.safeParse(v).success).toBe(true);
    expect(v.android.latest).toBe('1.4.0');
    expect(v.ios.min).toBeNull();
    expect(v.notes).toEqual({ ar: 'تحسينات في كشف الحضور', en: '' });
    expect(sameRelease(releaseToForm(v), { ...f, android: { ...f.android, latest: '1.4.0' } })).toBe(true);
  });

  it('each field says what is wrong, as the schema would refuse it', () => {
    expect(versionError('1.2')).toBe('version');
    expect(versionError('v1.2.0')).toBe('version');
    expect(versionError('')).toBeNull();
    expect(storeUrlError('android', 'https://apps.apple.com/x')).toBe('storeUrl');
    expect(storeUrlError('ios', 'http://apps.apple.com/x')).toBe('storeUrl');
    expect(storeUrlError('ios', 'https://apps.apple.com/eg/app/x/id1')).toBeNull();
    expect(orderErrors({ latest: '1.0.0', min: '1.1.0', soft: '', storeUrl: '' })).toEqual({ min: 'minAboveLatest' });
    expect(orderErrors({ latest: '2.0.0', min: '1.5.0', soft: '1.2.0', storeUrl: '' })).toEqual({ min: 'minAboveSoft' });
    expect(orderErrors({ latest: '1.0.0', min: '', soft: '1.2.0', storeUrl: '' })).toEqual({ soft: 'softAboveLatest' });
    const f = empty();
    f.android = { latest: '1.0.0', min: '1.1.0', soft: 'x', storeUrl: 'https://evil.example/app' };
    f.notesEn = 'x'.repeat(501);
    expect(releaseErrors(f)).toEqual({ 'android.soft': 'version', 'android.storeUrl': 'storeUrl', 'android.min': 'minAboveLatest', notesEn: 'tooLong' });
    expect(AppReleaseSettingsSchema.safeParse(releaseFromForm(f)).success).toBe(false);
  });
});

describe('«إتاحة التطبيق» (P8-W, platform setting apps)', () => {
  const m = (allCenters: boolean, tenantIds: number[]) => ({ mobile: { allCenters, tenantIds } });
  it('asks first only when a center loses the app', () => {
    expect(appsLosses(m(false, [1, 2]), m(false, [1, 2, 3]))).toBe('none');
    expect(appsLosses(m(false, [1, 2]), m(true, []))).toBe('none');
    expect(appsLosses(m(false, [1, 2]), m(false, [2]))).toBe('some');
    expect(appsLosses(m(true, [1]), m(false, [1]))).toBe('all');
    expect(appsLosses(m(false, []), m(false, []))).toBe('none');
  });
});
