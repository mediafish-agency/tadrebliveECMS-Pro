/** Bilingual label. Arabic (ar-EG) is the primary language, English secondary. */
export type L = { ar: string; en: string };
export type Lang = 'ar' | 'en';
export const LANGS: readonly Lang[] = ['ar', 'en'] as const;
export const DEFAULT_LANG: Lang = 'ar';
export const TIMEZONE = 'Africa/Cairo';
export const CURRENCY = 'EGP';

export function tr(l: L | undefined | null, lang: Lang): string {
  if (!l) return '';
  return l[lang] || l.ar || l.en;
}
