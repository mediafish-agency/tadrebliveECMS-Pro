import { Injectable, inject } from '@angular/core';
import {
  isNotifKind, notifKindDef, toArabicDigits, type Lang, type NotifCategory, type NotifParam, type NotifParams, type NotifSeverity, type NotificationItem,
} from '@ecms/shared';
import { I18nService } from '../i18n/i18n.service';
import { ltrNumber } from '../i18n/ltr-number';
import { formatTime12 } from '../../shared/forms/time12';

/**
 * The one renderer of a notification's text: the bell panel, the /notifications page, the live toast and the desktop
 * popup all show `renderNotification(item)`. A notification stores its kind + params; the text comes from
 * `notif.k.<kind>.title` / `.body` in the viewer's language (core i18n). Announcements carry their own title / body.
 *
 * Param values: an `{ar, en}` label resolves by language; a number is formatted in the user's numerals (an amount as
 * money); a 'HH:mm' string is a 12-hour time («4:00 م»), a 'YYYY-MM-DD' string a date («04/10/2026»); numbers, times
 * and dates read left to right (`ltrNumber`) in the Arabic UI; text (names) is a bidi isolate (`isolate`).
 *
 * `count` is reserved for merged summaries: when the API folds several events of one kind into one notification it
 * sets `params.count`, and kinds listed in MANY_KINDS then use `notif.k.<kind>.many` («دفعات محصّلة: {{count}}») as
 * the title with no body. A kind that may be merged names its own counts otherwise (`absent`, `waiting`, `seats`); a
 * kind that is never merged (the daily overdue digest) may use `count` for its own number.
 *
 * Params per kind (the API's contract; ids for links travel in `link`, names are stored as they were):
 *   payment.collected / payment.voided  student, amount
 *   dues.overdue_digest                 count (students), amount (total overdue)
 *   billing.monthly_ran                 month ('YYYY-MM'), count (installments)
 *   attendance.not_taken                group, date, time
 *   attendance.absences                 group, date, time, absent
 *   attendance.guest_joined             student, group, time
 *   session.cancelled                   group, date, time
 *   session.moved                       group, date, time, toDate, toTime
 *   session.substitute                  group, date, time, teacher
 *   group.full                          group
 *   group.low_seats                     group, seats
 *   group.waitlist                      group, waiting
 *   import.done                         model ({ar, en}), created, updated
 *   import.failed                       model ({ar, en}), error ({ar, en} or text)
 *   user.created                        name
 *   account.roles_changed / account.password_reset   (none)
 *   announcement                        (none: `title` / `body`)
 */

/** Kinds that have a `notif.k.<kind>.many` summary title (the API may merge them). */
export const MANY_KINDS: ReadonlySet<string> = new Set([
  'payment.collected', 'payment.voided', 'attendance.not_taken', 'attendance.absences', 'attendance.guest_joined',
  'session.cancelled', 'session.moved', 'session.substitute', 'group.full', 'group.low_seats', 'group.waitlist',
  'import.done', 'import.failed', 'user.created',
]);

export interface NotifTextEnv {
  lang: Lang;
  numerals: 'latn' | 'arab';
  /** Intl locale ('ar-EG-u-nu-latn', 'en-GB') */
  locale: string;
  t(key: string, params?: Record<string, unknown>): string;
}

export interface RenderedNotification {
  title: string;
  body: string;
  /** '@tui.<lucide>' */
  icon: string;
  severity: NotifSeverity;
  category: NotifCategory;
}

type Renderable = Pick<NotificationItem, 'kind' | 'params'> & Partial<Pick<NotificationItem, 'title' | 'body' | 'severity' | 'category'>>;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const MONEY_KEY = /amount|total|paid|due|balance/i;

const fmtCache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>();
function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>(key: string, make: () => T): T {
  let f = fmtCache.get(key) as T | undefined;
  if (!f) fmtCache.set(key, (f = make()));
  return f;
}
const BIDI_MARKS = /[\u200e\u200f\u061c]/g;

const FSI = '\u2068';
const PDI = '\u2069';
/**
 * User data (names, group titles, typed text) as a first-strong isolate: an Arabic name in the English UI (or a Latin
 * one in the Arabic UI) keeps its own reading order and does not pull the numbers after it into its run («فيزياء ٣ث،
 * 04/10/2026» would otherwise read «04/10/2026 ,فيزياء ٣ث» in the English UI).
 */
export function isolate(s: string): string {
  return s ? FSI + s + PDI : '';
}

/** A param value as display text in the env's language and numerals. */
export function formatParam(key: string, v: NotifParam | undefined, env: NotifTextEnv): string {
  if (v === null || v === undefined) return '';
  const ltr = (s: string) => (env.lang === 'ar' ? ltrNumber(s) : s);
  if (typeof v === 'object') return isolate(v[env.lang] || v.ar || v.en || '');
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '';
    if (MONEY_KEY.test(key)) {
      const frac = Math.round(v * 100) % 100 !== 0;
      const opts = { style: 'currency', currency: 'EGP', minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: frac ? 2 : 0 } as const;
      return ltr(cached(`m${env.locale}${frac}`, () => new Intl.NumberFormat(env.locale, opts)).format(v));
    }
    return ltr(cached(`n${env.locale}`, () => new Intl.NumberFormat(env.locale, { maximumFractionDigits: 2 })).format(v));
  }
  const s = String(v);
  if (TIME_RE.test(s)) return ltr(formatTime12(s, { lang: env.lang, arabicDigits: env.numerals === 'arab' }));
  if (DATE_RE.test(s)) {
    const d = new Date(`${s}T12:00:00Z`);
    if (isNaN(d.getTime())) return s;
    const df = cached(`d${env.locale}`, () => new Intl.DateTimeFormat(env.locale, { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric' }));
    return ltr(df.format(d).replace(BIDI_MARKS, ''));
  }
  if (MONTH_RE.test(s)) {
    const d = new Date(`${s}-15T12:00:00Z`);
    if (isNaN(d.getTime())) return s;
    return cached(`mo${env.locale}`, () => new Intl.DateTimeFormat(env.locale, { timeZone: 'Africa/Cairo', month: 'long', year: 'numeric' })).format(d);
  }
  return isolate(s);
}

/** All params formatted for interpolation. */
export function formatParams(params: NotifParams | null | undefined, env: NotifTextEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params ?? {})) out[k] = formatParam(k, v, env);
  return out;
}

export function renderNotification(item: Renderable, env: NotifTextEnv): RenderedNotification {
  const def = notifKindDef(item.kind);
  const base = { icon: '@tui.' + def.icon, severity: item.severity ?? def.severity, category: item.category ?? def.category };
  if (item.kind === 'announcement') {
    // typed by a person in either language: each text keeps its own direction
    return { ...base, title: isolate((item.title ?? '').trim()) || env.t('notif.k.announcement.title'), body: isolate((item.body ?? '').trim()) };
  }
  // a kind this build does not know (a newer API): a plain notice, no params to trust
  if (!isNotifKind(item.kind)) return { ...base, title: env.t('notif.k.unknown.title'), body: '' };
  const key = `notif.k.${item.kind}`;
  const params = formatParams(item.params, env);
  const count = item.params?.['count'];
  if (typeof count === 'number' && count > 1 && MANY_KINDS.has(item.kind)) return { ...base, title: env.t(`${key}.many`, params), body: '' };
  return { ...base, title: env.t(`${key}.title`, params), body: clean(env.t(`${key}.body`, params)) };
}

/** Collapse the gaps a missing optional param leaves («، » at either end, doubled spaces). */
function clean(s: string): string {
  return s.replace(/\s{2,}/g, ' ').replace(/^[\s،,·—-]+|[\s،,·—-]+$/g, '').trim();
}


/**
 * «الآن» / «منذ 5 دقائق» up to a day, then the date and time («04/10/2026، 4:00 م»). Not a bidi-isolated number: the
 * relative phrase is a sentence; the absolute form reads left to right like `appDate: 'datetime'`.
 */
export function relativeTime(iso: string, now: number, env: NotifTextEnv): string {
  const t = Date.parse(iso);
  if (isNaN(t)) return '';
  const sec = Math.round((now - t) / 1000);
  if (sec < 45) return env.t('notif.justNow');
  const rtf = cached(`r${env.locale}`, () => new Intl.RelativeTimeFormat(env.locale, { numeric: 'auto', style: 'long' }));
  const min = Math.round(sec / 60);
  if (min < 60) return rtf.format(-min, 'minute');
  const hours = Math.round(min / 60);
  if (hours < 24) return rtf.format(-hours, 'hour');
  const d = new Date(t);
  const date = cached(`d${env.locale}`, () => new Intl.DateTimeFormat(env.locale, { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric' }))
    .format(d).replace(BIDI_MARKS, '');
  const hhmm = cached('hm', () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }))
    .format(d);
  const time = formatTime12(hhmm, { lang: env.lang, arabicDigits: env.numerals === 'arab' });
  const s = `${date}${env.lang === 'ar' ? '، ' : ', '}${time}`;
  return env.lang === 'ar' ? ltrNumber(s) : s;
}

/** A count badge: «99+» at most, in the user's numerals; null for none. */
export function badgeText(n: number, env: Pick<NotifTextEnv, 'lang' | 'numerals'>): string | null {
  if (!(n > 0)) return null;
  const s = n > 99 ? '99+' : String(Math.floor(n));
  return env.lang === 'ar' && env.numerals === 'arab' ? toArabicDigits(s) : s;
}

/** The renderer bound to the current language (reactive: reads I18nService signals, so use it inside computed / templates). */
@Injectable({ providedIn: 'root' })
export class NotificationText {
  private i18n = inject(I18nService);

  env(): NotifTextEnv {
    return { lang: this.i18n.lang(), numerals: this.i18n.numerals(), locale: this.i18n.locale(), t: (k, p) => this.i18n.t(k, p) };
  }

  render(item: Renderable): RenderedNotification {
    return renderNotification(item, this.env());
  }

  ago(iso: string, now = Date.now()): string {
    return relativeTime(iso, now, this.env());
  }

  badge(n: number): string | null {
    return badgeText(n, { lang: this.i18n.lang(), numerals: this.i18n.numerals() });
  }
}
