import { LIMIT_KEYS, LIMIT_UNITS, type Lang, type LimitBaseSource, type LimitKey, type LimitSource, type ResolvedLimit } from '@ecms/shared';
import { ltrNumber } from '@ecms/client/i18n/ltr-number';

/**
 * L-C1 — how the console shows and edits a limit (@ecms/shared limits.ts): bytes as GB (the learning keys) or MB (the
 * website's media), counts and minutes as they are. Binary units, as LIMIT_DEFAULTS are written (5 GiB = «5 جيجابايت»).
 */
export type LimitEditUnit = 'gb' | 'mb' | 'items' | 'minutes';

export const LIMIT_EDIT_UNIT: Readonly<Record<LimitKey, LimitEditUnit>> = {
  siteMediaBytes: 'mb', siteMediaCount: 'items', learningStorageBytes: 'gb', learningBandwidthBytes: 'gb', learningMaxSourceBytes: 'gb',
  learningMaxVideoMinutes: 'minutes', learningTranscodeMinutes: 'minutes',
};

/** The two groups the editors show them in: the website's, then «التعلّم»'s. */
export const LIMIT_GROUPS: readonly { key: 'site' | 'learning'; keys: readonly LimitKey[] }[] = [
  { key: 'site', keys: LIMIT_KEYS.filter((k) => k.startsWith('site')) },
  { key: 'learning', keys: LIMIT_KEYS.filter((k) => k.startsWith('learning')) },
];

const FACTOR: Readonly<Record<LimitEditUnit, number>> = { gb: 1024 ** 3, mb: 1024 ** 2, items: 1, minutes: 1 };
/** decimals a field accepts: 2 for GB (1.5 GB), none for the rest */
export const LIMIT_DECIMALS: Readonly<Record<LimitEditUnit, number>> = { gb: 2, mb: 0, items: 0, minutes: 0 };

/** A stored value in its edit unit (bytes → GB / MB, rounded to the unit's decimals). */
export function toEditValue(key: LimitKey, stored: number): number {
  const u = LIMIT_EDIT_UNIT[key];
  const f = 10 ** LIMIT_DECIMALS[u];
  return Math.round((stored / FACTOR[u]) * f) / f;
}

/** A typed value back to what is stored: a positive integer (bytes, items or minutes), or null when it is not one. */
export function fromEditValue(key: LimitKey, typed: number | null | undefined): number | null {
  if (typed === null || typed === undefined || !Number.isFinite(typed) || typed <= 0) return null;
  const v = Math.round(typed * FACTOR[LIMIT_EDIT_UNIT[key]]);
  return v > 0 && Number.isSafeInteger(v) ? v : null;
}

const UNIT_LABEL: Readonly<Record<LimitEditUnit, Record<Lang, string>>> = {
  gb: { ar: 'جيجابايت', en: 'GB' }, mb: { ar: 'ميجابايت', en: 'MB' }, items: { ar: 'صورة', en: 'items' }, minutes: { ar: 'دقيقة', en: 'min' },
};
export const limitUnitLabel = (key: LimitKey, lang: Lang): string => UNIT_LABEL[LIMIT_EDIT_UNIT[key]][lang];

/** «5 جيجابايت» / «5 GB», «300 صورة», «180 دقيقة»: the number left to right in Arabic. */
export function formatLimit(key: LimitKey, stored: number, lang: Lang): string {
  const n = toEditValue(key, stored);
  const text = new Intl.NumberFormat('en-US', { maximumFractionDigits: LIMIT_DECIMALS[LIMIT_EDIT_UNIT[key]], useGrouping: false }).format(n);
  return lang === 'ar' ? `${ltrNumber(text)} ${limitUnitLabel(key, lang)}` : `${text} ${limitUnitLabel(key, lang)}`;
}

/** The i18n key of a source («حد خاص بالمركز» / «حسب الباقة» / «القيمة الافتراضية» / Phase 10 «مع الحزم الإضافية»). */
export const sourceKey = (s: LimitSource): string => `platform.limits.source.${s}`;

/**
 * Phase 10 (limits.ts ResolvedLimit, D7): a value the packs raise is their base (the center's own value, the plan's or
 * the default — where it comes from) plus what the packs add. Null for any other value, or an answer of an API before
 * Phase 10 (no `base`).
 */
export function addonSplit(e: Pick<ResolvedLimit, 'value' | 'source'> & Partial<Pick<ResolvedLimit, 'base' | 'addon'>>): { base: number; baseSource: LimitBaseSource; packs: number } | null {
  if (e.source !== 'addon' || !e.base) return null;
  return { base: e.base.value, baseSource: e.base.source, packs: e.addon ?? Math.max(0, e.value - e.base.value) };
}

/**
 * What an empty field of «تعديل الحدود» falls back to: the base the center gets without its own value (the plan's or the
 * default) — never the packs' part, which is added on top whatever the field holds. Null when the center's own value is
 * the base (the field shows it).
 */
export function inheritedBase(e: Pick<ResolvedLimit, 'value' | 'source'> & Partial<Pick<ResolvedLimit, 'base' | 'addon'>>): { value: number; source: LimitBaseSource } | null {
  const base = e.source === 'addon' ? e.base ?? null : { value: e.value, source: e.source as LimitBaseSource };
  return base && base.source !== 'center' ? base : null;
}

/** Only what changed between two value maps (null = inherit): the PUT body's `values`. */
export function changedLimits(before: Partial<Record<LimitKey, number | null>>, after: Partial<Record<LimitKey, number | null>>): Partial<Record<LimitKey, number | null>> {
  const out: Partial<Record<LimitKey, number | null>> = {};
  for (const k of LIMIT_KEYS) {
    const a = before[k] ?? null;
    const b = after[k] ?? null;
    if (a !== b) out[k] = b;
  }
  return out;
}

/** LIMIT_UNITS stays the API's unit (bytes / items / minutes): a check that every byte key edits in GB or MB. */
export const editUnitMatches = (key: LimitKey): boolean =>
  (LIMIT_UNITS[key] === 'bytes') === (LIMIT_EDIT_UNIT[key] === 'gb' || LIMIT_EDIT_UNIT[key] === 'mb');
