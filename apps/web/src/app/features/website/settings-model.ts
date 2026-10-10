/**
 * The «الإعدادات» screen's form, pure: the part of `site_settings` it edits, what changed (only those keys are sent:
 * CenterSiteSettingsWrite is any subset) and the checks the API applies too (https links, an e-mail, the 404 / 503
 * texts in Arabic).
 */
import { isSafeHref, normalizeEgPhone, type CenterSiteSettingsDto, type CenterSiteSettingsWrite, type L, type Lang } from '@ecms/shared';

export type SettingsForm = Pick<
  CenterSiteSettingsDto,
  'langs' | 'showFees' | 'showSeats' | 'autoPublishGroups' | 'poweredBy' | 'header' | 'footer' | 'contact' | 'social' | 'seoDefaults' | 'notFoundText' | 'unavailableText'
>;

export const SETTINGS_FORM_KEYS: readonly (keyof SettingsForm)[] = [
  'langs', 'showFees', 'showSeats', 'autoPublishGroups', 'poweredBy', 'header', 'footer', 'contact', 'social', 'seoDefaults', 'notFoundText', 'unavailableText',
];

export function settingsForm(s: CenterSiteSettingsDto): SettingsForm {
  const out = {} as Record<string, unknown>;
  for (const k of SETTINGS_FORM_KEYS) out[k] = structuredClone(s[k]);
  return out as SettingsForm;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The keys of `form` that differ from `saved` (the PUT body). */
export function settingsPatch(form: SettingsForm, saved: CenterSiteSettingsDto): CenterSiteSettingsWrite {
  const out: Record<string, unknown> = {};
  for (const k of SETTINGS_FORM_KEYS) if (!same(form[k], saved[k])) out[k] = form[k];
  return out as CenterSiteSettingsWrite;
}

/** «English on» = langs ['ar', 'en']; off = ['ar'] (Arabic is always offered). */
export const langsWith = (english: boolean): Lang[] => (english ? ['ar', 'en'] : ['ar']);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const https = (v: string | null): boolean => !v || (/^https:\/\//i.test(v) && isSafeHref(v));

export type SettingsProblem = 'email' | 'whatsapp' | 'phones' | 'map' | `social.${string}` | 'notFoundText' | 'unavailableText';

/** What keeps the form from being saved (each shown under its field). */
export function settingsProblems(f: SettingsForm): SettingsProblem[] {
  const out: SettingsProblem[] = [];
  const c = f.contact;
  if (c.email && !EMAIL_RE.test(c.email)) out.push('email');
  if (c.whatsapp && !normalizeEgPhone(c.whatsapp) && !/^\+?\d{8,15}$/.test(c.whatsapp.replace(/[\s-]/g, ''))) out.push('whatsapp');
  if (c.phones.some((p) => !/^\+?[\d\s-]{6,20}$/.test(p))) out.push('phones');
  if (c.map && !https(c.map.url)) out.push('map');
  for (const [k, v] of Object.entries(f.social)) if (!https(v as string | null)) out.push(`social.${k}`);
  if (!f.notFoundText.ar.trim()) out.push('notFoundText');
  if (!f.unavailableText.ar.trim()) out.push('unavailableText');
  return out;
}

/** The phones as typed in one field («010…، 02…»): split on commas / Arabic commas / new lines, blanks dropped. */
export const parsePhones = (text: string): string[] => text.split(/[,،\n]+/).map((p) => p.trim()).filter(Boolean);

/** An optional text: '' → null. */
export const orNull = (v: string): string | null => (v.trim() ? v.trim() : null);

/** The coordinates a Google Maps link carries (`@30.04,31.23`, `?q=30.04,31.23`, `ll=` / `query=`), or null. */
export function coordsOf(url: string): { lat: number; lng: number } | null {
  const m = /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/.exec(url) ?? /[?&](?:q|ll|query|center)=(-?\d{1,2}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)/i.exec(url);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/**
 * A map link typed by the center (an https Google Maps link) as `contact.map`: its coordinates when the link carries
 * them, else the ones known before (0, 0 = none: the map facade then only links out).
 */
export function mapFrom(url: string, prev: SettingsForm['contact']['map']): SettingsForm['contact']['map'] {
  const u = url.trim();
  if (!u) return null;
  const c = coordsOf(u);
  return { lat: c?.lat ?? prev?.lat ?? 0, lng: c?.lng ?? prev?.lng ?? 0, url: u };
}

export const emptyText = (): L => ({ ar: '', en: '' });
