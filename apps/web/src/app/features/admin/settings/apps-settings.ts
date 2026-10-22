import {
  SEMVER_RE, appsMobileFor, compareSemver, isStoreUrl, type AppReleasePlatform, type AppReleaseSetting, type AppsPlatformSetting, type MobilePlatform,
} from '@ecms/shared';

/**
 * OWNER: P8-W (Phase 8). The console's «تطبيق ECMS Pro» section, pure (unit-tested in apps-settings.spec.ts).
 *
 * Availability (platform setting `apps`, D12): does a change take the app away from centers that had it? Then it stops
 * there at once (the guards' live check; their app devices end) — asked first. 'all' = «جميع المراكز» turned off: every
 * center not on the list loses it; 'some' = listed centers taken off; 'none' = nobody loses it.
 */
export function appsLosses(prev: Pick<AppsPlatformSetting, 'mobile'>, next: Pick<AppsPlatformSetting, 'mobile'>): 'all' | 'some' | 'none' {
  if (next.mobile.allCenters) return 'none';
  if (prev.mobile.allCenters) return 'all';
  return prev.mobile.tenantIds.some((id) => !appsMobileFor(next, id)) ? 'some' : 'none';
}

/**
 * Versions (platform setting `app_release`, plan §2.10): the form's
 * text values ↔ the setting (an empty field is null), and the field checks the shared schema makes on save
 * (AppReleaseSettingsSchema: semver, the platform's own store host over https, min ≤ soft ≤ latest) as i18n keys under
 * `platform.settings.apps.errors.`, so each field says what is wrong before anything is sent.
 */
export interface ReleaseFields {
  latest: string;
  min: string;
  soft: string;
  storeUrl: string;
}
export interface ReleaseForm {
  android: ReleaseFields;
  ios: ReleaseFields;
  notesAr: string;
  notesEn: string;
}

const text = (v: string | null | undefined): string => v ?? '';
const orNull = (v: string): string | null => (v.trim() ? v.trim() : null);

export function releaseToForm(s: AppReleaseSetting): ReleaseForm {
  const one = (p: AppReleasePlatform): ReleaseFields => ({ latest: text(p.latest), min: text(p.min), soft: text(p.soft), storeUrl: text(p.storeUrl) });
  return { android: one(s.android), ios: one(s.ios), notesAr: text(s.notes?.ar), notesEn: text(s.notes?.en) };
}

export function releaseFromForm(f: ReleaseForm): AppReleaseSetting {
  const one = (p: ReleaseFields): AppReleasePlatform => ({ latest: orNull(p.latest), min: orNull(p.min), soft: orNull(p.soft), storeUrl: orNull(p.storeUrl) });
  const ar = f.notesAr.trim();
  const en = f.notesEn.trim();
  return { android: one(f.android), ios: one(f.ios), notes: ar || en ? { ar, en } : null };
}

/** A version field: empty, or `x.y.z` (SEMVER_RE). */
export const versionError = (v: string): string | null => (!v.trim() || SEMVER_RE.test(v.trim()) ? null : 'version');

/** The store link: empty, or https on the platform's own store (APP_STORE_HOSTS). */
export const storeUrlError = (platform: MobilePlatform, v: string): string | null => (!v.trim() || isStoreUrl(platform, v.trim()) ? null : 'storeUrl');

/** The order of one platform's versions (the schema's refinements), reported on the field to fix. */
export function orderErrors(p: ReleaseFields): Partial<Record<keyof ReleaseFields, string>> {
  const ok = (v: string) => SEMVER_RE.test(v.trim());
  const [latest, min, soft] = [p.latest.trim(), p.min.trim(), p.soft.trim()];
  const out: Partial<Record<keyof ReleaseFields, string>> = {};
  if (ok(min) && ok(latest) && compareSemver(min, latest) > 0) out.min = 'minAboveLatest';
  else if (ok(min) && ok(soft) && compareSemver(min, soft) > 0) out.min = 'minAboveSoft';
  if (ok(soft) && ok(latest) && compareSemver(soft, latest) > 0) out.soft = 'softAboveLatest';
  return out;
}

/** Every field's problem (`<platform>.<field>` → key), empty when the form can be saved. */
export function releaseErrors(f: ReleaseForm): Record<string, string> {
  const out: Record<string, string> = {};
  for (const platform of ['android', 'ios'] as const) {
    const p = f[platform];
    for (const k of ['latest', 'min', 'soft'] as const) {
      const e = versionError(p[k]);
      if (e) out[`${platform}.${k}`] = e;
    }
    const s = storeUrlError(platform, p.storeUrl);
    if (s) out[`${platform}.storeUrl`] = s;
    for (const [k, e] of Object.entries(orderErrors(p))) out[`${platform}.${k}`] ??= e;
  }
  if (f.notesAr.length > 500) out['notesAr'] = 'tooLong';
  if (f.notesEn.length > 500) out['notesEn'] = 'tooLong';
  return out;
}

/** The same values (the section's «unsaved» check). */
export const sameRelease = (a: ReleaseForm, b: ReleaseForm): boolean => JSON.stringify(a) === JSON.stringify(b);
