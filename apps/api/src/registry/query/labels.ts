import { tr, type DateInterval, type FieldDef, type Lang } from '@ecms/shared';

export const UNDEFINED_LABEL: Record<Lang, string> = { ar: 'غير محدد', en: 'Undefined' };
const BOOL_LABEL: Record<Lang, [yes: string, no: string]> = { ar: ['نعم', 'لا'], en: ['Yes', 'No'] };
const WEEK_PREFIX: Record<Lang, string> = { ar: 'أسبوع', en: 'Week of' };

/** Date locale: Arabic month names with Latin digits (the app default), en-GB day-month order. */
export const dateLocale = (lang: Lang): string => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');

export function selectionLabel(f: FieldDef, value: unknown, lang: Lang): string {
  if (value === null || value === undefined || value === '') return UNDEFINED_LABEL[lang];
  const opt = f.options?.find((o) => o.value === value);
  return opt ? tr(opt.label, lang) : String(value);
}

export function boolLabel(value: unknown, lang: Lang): string {
  if (value === null || value === undefined) return UNDEFINED_LABEL[lang];
  return BOOL_LABEL[lang][value ? 0 : 1];
}

function utcDate(ymd: string): Date {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

/** Label of a date bucket starting at `ymd` ('YYYY-MM-DD'). */
export function dateBucketLabel(ymd: unknown, interval: DateInterval, lang: Lang): string {
  if (typeof ymd !== 'string' || !ymd) return UNDEFINED_LABEL[lang];
  const d = utcDate(ymd);
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(dateLocale(lang), { timeZone: 'UTC', ...o }).format(d);
  switch (interval) {
    case 'day': return fmt({ day: 'numeric', month: 'long', year: 'numeric' });
    case 'week': return `${WEEK_PREFIX[lang]} ${fmt({ day: 'numeric', month: 'short', year: 'numeric' })}`;
    case 'month': return fmt({ month: 'long', year: 'numeric' });
    case 'year': return fmt({ year: 'numeric' });
  }
}

/** Generic label for a raw group key of a non-relational field. */
export function valueLabel(f: FieldDef, value: unknown, lang: Lang): string {
  if (value === null || value === undefined || value === '') return UNDEFINED_LABEL[lang];
  if (f.type === 'selection') return selectionLabel(f, value, lang);
  if (f.type === 'bool') return boolLabel(value, lang);
  if (Array.isArray(value)) return value.join('، ');
  return String(value);
}
