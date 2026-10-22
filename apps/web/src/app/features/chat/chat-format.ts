import { Pipe, inject, type PipeTransform } from '@angular/core';
import { cairoToday, formatEgPhone, toArabicDigits } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ltrNumber } from '@ecms/client/i18n/ltr-number';
import { cairoHhmm, formatTime12 } from '@ecms/client/format/time12';
import { dayKind, fileSize, listTimeKind } from '@ecms/client/chat/chat.model';

/**
 * OWNER: W2. The inbox's display formats, in the viewer's language and numerals (docs/DESIGN.md §3): numbers and times
 * read left to right (ltrNumber in Arabic), times are 12-hour with ص/م, dates dd/mm/yyyy (Cairo). Impure pipes: they
 * follow the language switch.
 */

const fmt = new Map<string, Intl.DateTimeFormat>();
function df(locale: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = locale + JSON.stringify(opts);
  let f = fmt.get(k);
  if (!f) fmt.set(k, (f = new Intl.DateTimeFormat(locale, { timeZone: 'Africa/Cairo', ...opts })));
  return f;
}
const BIDI = /[‎‏؜]/g;

/** The helpers behind the pipes (the components use them in TS too). */
export function chatFormat(i18n: I18nService) {
  const ar = () => i18n.lang() === 'ar';
  const arabicDigits = () => ar() && i18n.numerals() === 'arab';
  const ltr = (s: string) => (ar() ? ltrNumber(s) : s);
  const digits = (s: string) => (arabicDigits() ? toArabicDigits(s) : s);
  const time = (d: Date) => formatTime12(cairoHhmm(d), { lang: i18n.lang(), arabicDigits: arabicDigits() });
  const date = (d: Date) => df(i18n.locale(), { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d).replace(BIDI, '');
  return {
    /** «6:40 م» */
    time: (iso: string | Date) => ltr(time(typeof iso === 'string' ? new Date(iso) : iso)),
    /** a list row: the time today, «أمس», the weekday this week, else the date */
    listTime(iso: string, now = new Date()): string {
      const d = new Date(iso);
      switch (listTimeKind(iso, now)) {
        case 'time':
          return ltr(time(d));
        case 'yesterday':
          return i18n.t('chat.list.yesterday');
        case 'weekday':
          return df(i18n.locale(), { weekday: 'long' }).format(d);
        default:
          return ltr(date(d));
      }
    },
    /** a day separator: «اليوم» / «أمس» / «الثلاثاء، 13/10/2026» */
    day(key: string, now = new Date()): string {
      const k = dayKind(key, now);
      if (k === 'today') return i18n.t('chat.thread.today');
      if (k === 'yesterday') return i18n.t('chat.thread.yesterday');
      const d = new Date(`${key}T12:00:00Z`);
      return `${df(i18n.locale(), { weekday: 'long' }).format(d)}${ar() ? '، ' : ', '}${ltr(date(d))}`;
    },
    /** the reply window's end: «6:40 م» today, «غدًا 6:40 م» tomorrow */
    windowEnd(until: Date, now = new Date()): string {
      const t = ltr(time(until));
      return dayKind(cairoToday(until), now) === 'today'
        ? t
        : i18n.t('chat.composer.windowTomorrow', { time: t });
    },
    /** E.164 → «010 1234 5678» (another country: as stored, with its +) */
    phone(e164: string | null | undefined): string {
      if (!e164) return '';
      const s = e164.startsWith('+20') || !e164.startsWith('+') ? formatEgPhone(e164) : e164;
      return ltr(digits(s));
    },
    /** «1.2 ميجابايت» / «350 كيلوبايت» */
    size(bytes: number | null | undefined): string {
      const s = fileSize(bytes);
      if (!s) return '';
      const n = new Intl.NumberFormat(i18n.locale(), { maximumFractionDigits: 1 }).format(s.n);
      return i18n.t(`chat.msg.size.${s.unit}`, { n: ltr(n) });
    },
    /** a count in the viewer's numerals («99+» at most) */
    count(n: number): string {
      return ltr(digits(n > 99 ? '99+' : String(n)));
    },
    num: (n: number) => ltr(digits(String(n))),
  };
}

@Pipe({ name: 'chatTime', pure: false })
export class ChatTimePipe implements PipeTransform {
  private f = chatFormat(inject(I18nService));
  transform(v: string | null | undefined, mode: 'time' | 'list' = 'time'): string {
    if (!v) return '';
    return mode === 'list' ? this.f.listTime(v) : this.f.time(v);
  }
}

@Pipe({ name: 'chatDay', pure: false })
export class ChatDayPipe implements PipeTransform {
  private f = chatFormat(inject(I18nService));
  transform(v: string): string {
    return this.f.day(v);
  }
}

@Pipe({ name: 'chatPhone', pure: false })
export class ChatPhonePipe implements PipeTransform {
  private f = chatFormat(inject(I18nService));
  transform(v: string | null | undefined): string {
    return this.f.phone(v);
  }
}

@Pipe({ name: 'chatSize', pure: false })
export class ChatSizePipe implements PipeTransform {
  private f = chatFormat(inject(I18nService));
  transform(v: number | null | undefined): string {
    return this.f.size(v);
  }
}

@Pipe({ name: 'chatCount', pure: false })
export class ChatCountPipe implements PipeTransform {
  private f = chatFormat(inject(I18nService));
  transform(v: number): string {
    return this.f.count(v);
  }
}

export const CHAT_PIPES = [ChatTimePipe, ChatDayPipe, ChatPhonePipe, ChatSizePipe, ChatCountPipe] as const;
