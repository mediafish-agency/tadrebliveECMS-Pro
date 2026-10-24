import { Pipe, type PipeTransform, inject } from '@angular/core';
import { formatEgPhone, localizeDeviceLabel, toArabicDigits, toLatinDigits, type L } from '@ecms/shared';
import { TIME24_RE, cairoHhmm, formatTime12 } from '@ecms/client/format/time12';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ltrNumber } from '@ecms/client/i18n/ltr-number';

export { ltrNumber };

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

/**
 * Intl's ar-EG puts a RIGHT-TO-LEFT MARK after each «/», which turns «04/10/2026» into «2026/10/04» on screen in the
 * Arabic UI, while the date inputs (tuiInputDate) show dd/mm/yyyy. Without the marks the digits and slashes form one
 * number run, so every date reads «04/10/2026» in both languages.
 */
const BIDI_MARKS = /[\u200e\u200f\u061c]/g;
const plain = (s: string): string => s.replace(BIDI_MARKS, '');

/** 1250 → "1,250 ج.م." (EGP, whole pounds unless fraction). Usage: {{ amount | money }} */
@Pipe({ name: 'money', pure: false })
export class MoneyPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: number | string | null | undefined): string {
    if (v === null || v === undefined || v === '') return '';
    const n = Number(v);
    const frac = Math.round(n * 100) % 100 !== 0;
    const s = nf(this.i18n.locale(), { style: 'currency', currency: 'EGP', minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: frac ? 2 : 0 }).format(n);
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }
}

/**
 * Plain number in the user's numerals; `'percent'` appends «%», `'signed'` prefixes «+» on positives — inside the
 * number, so the sign stays on its left in the Arabic UI too. Usage: {{ n | num }} {{ rate | num: 0 : 'percent' }}
 */
@Pipe({ name: 'num', pure: false })
export class NumPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: number | null | undefined, maxFrac = 2, affix?: 'percent' | 'signed'): string {
    if (v === null || v === undefined) return '';
    const n = Number(v);
    const s = (affix === 'signed' && n > 0 ? '+' : '') + nf(this.i18n.locale(), { maximumFractionDigits: maxFrac }).format(n) + (affix === 'percent' ? '%' : '');
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }
}

/**
 * Dates: 'YYYY-MM-DD' (date-only), 'HH:mm[:ss]' (time of day) or ISO datetime. Formats in Africa/Cairo.
 * Times are always the 12-hour clock: «4:00 م» / «4:00 PM» (`formatTime12`, the same as the time inputs' ص/م toggle).
 * Usage: {{ d | appDate }} {{ d | appDate:'datetime' }} {{ t | appDate:'time' }} {{ d | appDate:'month' }}
 */
@Pipe({ name: 'appDate', pure: false })
export class AppDatePipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: string | Date | null | undefined, mode: 'date' | 'datetime' | 'time' | 'month' | 'weekday' = 'date'): string {
    if (!v) return '';
    if (typeof v === 'string' && TIME24_RE.test(toLatinDigits(v))) return mode === 'time' ? this.ltr(this.time(v)) : String(v);
    const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T12:00:00Z') : new Date(v);
    if (isNaN(d.getTime())) return String(v);
    const loc = this.i18n.locale();
    const date = () => plain(df(loc, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d));
    switch (mode) {
      case 'datetime': return this.ltr(`${date()}${this.i18n.lang() === 'ar' ? '، ' : ', '}${this.time(cairoHhmm(d))}`);
      case 'time': return this.ltr(this.time(cairoHhmm(d)));
      case 'month': return df(loc, { month: 'long', year: 'numeric' }).format(d);
      case 'weekday': return df(loc, { weekday: 'long', day: 'numeric', month: 'long' }).format(d);
      default: return this.ltr(date());
    }
  }

  private ltr(s: string): string {
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }

  private time(hhmm: string): string {
    return formatTime12(hhmm, { lang: this.i18n.lang(), arabicDigits: this.i18n.numerals() === 'arab' });
  }
}

/** E.164/local Egyptian phone → "010 1234 5678", left to right in both languages. */
@Pipe({ name: 'phone', pure: false })
export class PhonePipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: string | null | undefined): string {
    const s = formatEgPhone(v);
    if (!s || this.i18n.lang() !== 'ar') return s;
    return ltrNumber(this.i18n.numerals() === 'arab' ? toArabicDigits(s) : s);
  }
}

/**
 * A login name: a mobile number shows in the phone format («010 0000 0009», as in the Mobile column), anything else
 * (an email) as typed. Wrap in <bdi dir="ltr">. Usage: {{ user.login | login }}
 */
@Pipe({ name: 'login', pure: false })
export class LoginPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: string | null | undefined): string {
    if (!v || !/^\+?[\d\s-]{8,}$/.test(v.trim())) return v ?? '';
    const s = formatEgPhone(v);
    if (this.i18n.lang() !== 'ar') return s;
    return ltrNumber(this.i18n.numerals() === 'arab' ? toArabicDigits(s) : s);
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

/**
 * A device's label («Chrome على Android», stored once in the language of its sign-in) in the reader's language (Q1:
 * @ecms/shared localizeDeviceLabel; anything else — a phone's model — as stored). Usage: {{ d.deviceLabel | deviceLabel }}
 */
@Pipe({ name: 'deviceLabel', pure: false })
export class DeviceLabelPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: string | null | undefined): string | null {
    return localizeDeviceLabel(v, this.i18n.lang());
  }
}

export const I18N_PIPES = [MoneyPipe, NumPipe, AppDatePipe, PhonePipe, LoginPipe, LabelPipe, DeviceLabelPipe] as const;
