import { Pipe, type PipeTransform, inject } from '@angular/core';
import { formatEgPhone, toArabicDigits, type L } from '@ecms/shared';
import { I18nService } from './i18n.service';

const fmtCache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
function nf(locale: string, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const k = 'n' + locale + JSON.stringify(opts);
  if (!fmtCache.has(k)) fmtCache.set(k, new Intl.NumberFormat(locale, opts));
  return fmtCache.get(k) as Intl.NumberFormat;
}
function df(locale: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = 'd' + locale + JSON.stringify(opts);
  if (!fmtCache.has(k)) fmtCache.set(k, new Intl.DateTimeFormat(locale, { timeZone: 'Africa/Cairo', ...opts }));
  return fmtCache.get(k) as Intl.DateTimeFormat;
}

/** 1250 → "1,250 ج.م." (EGP, whole pounds unless fraction). Usage: {{ amount | money }} */
@Pipe({ name: 'money', pure: false })
export class MoneyPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: number | string | null | undefined): string {
    if (v === null || v === undefined || v === '') return '';
    const n = Number(v);
    const frac = Math.round(n * 100) % 100 !== 0;
    return nf(this.i18n.locale(), { style: 'currency', currency: 'EGP', minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: frac ? 2 : 0 }).format(n);
  }
}

/** Plain number in the user's numerals. Usage: {{ n | num }} */
@Pipe({ name: 'num', pure: false })
export class NumPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: number | null | undefined, maxFrac = 2): string {
    if (v === null || v === undefined) return '';
    return nf(this.i18n.locale(), { maximumFractionDigits: maxFrac }).format(Number(v));
  }
}

/**
 * Dates: 'YYYY-MM-DD' (date-only) or ISO datetime. Formats in Africa/Cairo.
 * Usage: {{ d | appDate }} {{ d | appDate:'datetime' }} {{ d | appDate:'time' }} {{ d | appDate:'month' }}
 */
@Pipe({ name: 'appDate', pure: false })
export class AppDatePipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: string | Date | null | undefined, mode: 'date' | 'datetime' | 'time' | 'month' | 'weekday' = 'date'): string {
    if (!v) return '';
    let d: Date;
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) d = new Date(v + 'T12:00:00Z');
    else if (typeof v === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(v)) d = new Date(`1970-01-01T${v.slice(0, 5)}:00+02:00`);
    else d = new Date(v);
    if (isNaN(d.getTime())) return String(v);
    const loc = this.i18n.locale();
    switch (mode) {
      case 'datetime': return df(loc, { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
      case 'time': return df(loc, { hour: 'numeric', minute: '2-digit' }).format(d);
      case 'month': return df(loc, { month: 'long', year: 'numeric' }).format(d);
      case 'weekday': return df(loc, { weekday: 'long', day: 'numeric', month: 'long' }).format(d);
      default: return df(loc, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
    }
  }
}

/** E.164/local Egyptian phone → "010 1234 5678" (wrap in <bdi dir="ltr">). */
@Pipe({ name: 'phone', pure: false })
export class PhonePipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: string | null | undefined): string {
    const s = formatEgPhone(v);
    return this.i18n.lang() === 'ar' && this.i18n.numerals() === 'arab' ? toArabicDigits(s) : s;
  }
}

/** Bilingual label → current language. Usage: {{ field.label | l }} */
@Pipe({ name: 'l', pure: false })
export class LabelPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: L | null | undefined): string {
    return this.i18n.l(v);
  }
}

export const I18N_PIPES = [MoneyPipe, NumPipe, AppDatePipe, PhonePipe, LabelPipe] as const;
