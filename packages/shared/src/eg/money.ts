import { toLatinDigits } from './digits.js';

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Parse "1,250 ج.م", "١٬٢٥٠٫٥٠ جنيه", "EGP 300" → number, or null. A comma (or «٬») is a thousands separator only in a
 * valid grouping — one to three digits, then groups of exactly three («1,250», «12,500.75»); anything else with a comma
 * («12,5», «1.000,50») is ambiguous and invalid (null: the form shows its error) instead of a silently wrong amount
 * (review fix 8: they read 125 and 1). The decimal point is «.» or «٫».
 */
export function parseMoney(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? round2(raw) : null;
  let s = toLatinDigits(String(raw))
    .replace(/ج\.?\s?م\.?|جنيه(ات|ا)?|egp|le|l\.e\.?/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (s.includes(',')) {
    if (!/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return null;
    s = s.replace(/,/g, '');
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return round2(Number(s));
}

/** Format EGP for the given locale; digits 'latn' | 'arab'. Whole pounds unless there is a fraction. */
export function formatEGP(amount: number | null | undefined, lang: 'ar' | 'en' = 'ar', digits: 'latn' | 'arab' = 'latn'): string {
  const n = Number(amount ?? 0);
  const frac = Math.round(n * 100) % 100 !== 0;
  const locale = lang === 'ar' ? `ar-EG-u-nu-${digits}` : 'en-EG';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'EGP',
    minimumFractionDigits: frac ? 2 : 0,
    maximumFractionDigits: frac ? 2 : 0,
  }).format(n);
}
