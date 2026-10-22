import { ltrNumber } from '@ecms/client/i18n/ltr-number';
import type { Lang } from '@ecms/shared';

/** A size for people: «12.5 ميجابايت» / «12.5 MB» (one decimal below 10, none above); left to right in Arabic. */
export function formatBytes(bytes: number, lang: Lang): string {
  const mb = Math.max(0, bytes) / (1024 * 1024);
  const kb = Math.max(0, bytes) / 1024;
  const [n, unit] = mb >= 1 ? [mb, lang === 'ar' ? 'ميجابايت' : 'MB'] : [kb, lang === 'ar' ? 'كيلوبايت' : 'KB'];
  const text = n >= 10 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(1);
  return lang === 'ar' ? `${ltrNumber(text)} ${unit}` : `${text} ${unit}`;
}
