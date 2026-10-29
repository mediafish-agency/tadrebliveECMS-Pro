/**
 * The «الإعدادات» screen's form, pure: the part of `site_settings` it edits, what changed (only those keys are sent:
 * CenterSiteSettingsWrite is any subset) and the checks the API applies too (https links, an e-mail, the 404 / 503
 * texts in Arabic).
 */
import {
  VERIFICATION_VALUE_RE, isSafeHref, mapCoords, normalizeEgPhone, realCoords,
  type CenterOpeningHours, type CenterSiteSettingsDto, type CenterSiteSettingsWrite, type L, type Lang, type VerificationMetaName,
} from '@ecms/shared';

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

export type SettingsProblem = 'email' | 'whatsapp' | 'phones' | 'map' | `social.${string}` | 'notFoundText' | 'unavailableText' | 'hours' | `verification.${string}`;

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
  // SEO-B: every detailed-hours row complete (days, from < to); every verification code as the API takes it
  if ((c.openingHours ?? []).some((r) => !r.days.length || !HHMM_RE.test(r.opens) || !HHMM_RE.test(r.closes) || r.opens >= r.closes)) out.push('hours');
  for (const v of f.seoDefaults.verification) if (!VERIFICATION_VALUE_RE.test(v.value)) out.push(`verification.${v.name}`);
  return out;
}

const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** The phones as typed in one field («010…، 02…»): split on commas / Arabic commas / new lines, blanks dropped. */
export const parsePhones = (text: string): string[] => text.split(/[,،\n]+/).map((p) => p.trim()).filter(Boolean);

/** An optional text: '' → null. */
export const orNull = (v: string): string | null => (v.trim() ? v.trim() : null);

/** The coordinates a Google Maps link carries (@ecms/shared mapCoords: `@lat,lng`, `!3d…!4d…`, `?q=` …), or null. */
export const coordsOf = (url: string): { lat: number; lng: number } | null => mapCoords(url);

/**
 * A map link typed by the center (an https Google Maps link) as `contact.map`: its coordinates when the link carries
 * them, else the real ones known before; SEO-B: else none (null) — never 0,0 (the embed would show the ocean and
 * Google would read a wrong place).
 */
export function mapFrom(url: string, prev: SettingsForm['contact']['map']): SettingsForm['contact']['map'] {
  const u = url.trim();
  if (!u) return null;
  const c = coordsOf(u) ?? (prev && realCoords(prev.lat, prev.lng) ? { lat: prev.lat!, lng: prev.lng! } : null);
  return { lat: c?.lat ?? null, lng: c?.lng ?? null, url: u };
}

/* ------------------------------------------------------------------ SEO-B: the detailed hours and the verification codes */

/** The detailed hours as the editor shows them (the stored rows, cleaned). */
export const hoursRows = (f: SettingsForm): CenterOpeningHours[] => (f.contact.openingHours ?? []).map((r) => ({ ...r, days: [...r.days] }));

/** A new row: the center's working week (Saturday to Thursday) from 2 to 10 p.m., or the days no row has yet. */
export function newHoursRow(rows: readonly CenterOpeningHours[]): CenterOpeningHours {
  const taken = new Set(rows.flatMap((r) => r.days));
  const free = [6, 0, 1, 2, 3, 4, 5].filter((d) => !taken.has(d));
  return { days: rows.length ? free.slice(0, 1) : [6, 0, 1, 2, 3, 4], opens: rows.length ? '10:00' : '14:00', closes: rows.length ? '13:00' : '22:00' };
}

/** The verification tags of the builder (Google Search Console, Bing Webmaster Tools, Facebook domain verification). */
export const VERIFICATION_FIELDS: readonly { name: VerificationMetaName; key: 'google' | 'bing' | 'facebook' }[] = [
  { name: 'google-site-verification', key: 'google' },
  { name: 'msvalidate.01', key: 'bing' },
  { name: 'facebook-domain-verification', key: 'facebook' },
];

/**
 * What the center pasted as a verification code: the code itself, or the whole `<meta name="…" content="CODE">` tag
 * the tool gives (only its content is kept); spaces and quotes around it dropped.
 */
export function verificationCode(pasted: string): string {
  const t = pasted.trim();
  const tag = /content\s*=\s*["']([^"']*)["']/i.exec(t);
  return (tag ? tag[1]! : t).trim().replace(/^["']|["']$/g, '');
}

/** The SEO defaults' verification list with `name` set to `pasted` ('' removes it), in the builder's order. */
export function withVerification(list: readonly { name: string; value: string }[], name: VerificationMetaName, pasted: string): { name: string; value: string }[] {
  const value = verificationCode(pasted);
  const byName = new Map(list.map((v) => [v.name, v.value]));
  if (value) byName.set(name, value);
  else byName.delete(name);
  return VERIFICATION_FIELDS.flatMap((f) => (byName.has(f.name) ? [{ name: f.name, value: byName.get(f.name)! }] : []));
}

export const emptyText = (): L => ({ ar: '', en: '' });
