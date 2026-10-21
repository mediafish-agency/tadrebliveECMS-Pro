import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOTIF_KINDS, notifKindDef, type Lang, type NotificationItem } from '@ecms/shared';
import { MANY_KINDS, badgeText, formatParam, isSummary, relativeTime, renderNotification, type NotifTextEnv } from './notification-text';

/** The real core translation files, flattened the way Transloco flattens them. */
function flat(obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flat(v as Record<string, unknown>, key, out);
    else out[key] = String(v);
  }
  return out;
}
const I18N = resolve(__dirname, '../../../../apps/web/public/i18n');
const DICT: Record<Lang, Record<string, string>> = {
  ar: flat(JSON.parse(readFileSync(`${I18N}/ar.json`, 'utf8'))),
  en: flat(JSON.parse(readFileSync(`${I18N}/en.json`, 'utf8'))),
};

/** Transloco's default interpolation: `{{ x }}` → the param, '' when missing; a missing key comes back as the key. */
function env(lang: Lang, numerals: 'latn' | 'arab' = 'latn'): NotifTextEnv {
  return {
    lang,
    numerals,
    locale: lang === 'ar' ? `ar-EG-u-nu-${numerals}` : 'en-GB',
    t: (key, params = {}) => (DICT[lang][key] ?? key).replace(/{{\s*(\w+)\s*}}/g, (_, p: string) => String(params[p] ?? '')),
  };
}
const plain = (s: string) => s.replace(/[\u2066-\u2069\u200e\u200f]/g, '');

const item = (kind: string, params: NotificationItem['params'] = {}, extra: Partial<NotificationItem> = {}): NotificationItem => ({
  id: 1, kind: kind as NotificationItem['kind'], category: notifKindDef(kind).category, severity: notifKindDef(kind).severity, params, link: null,
  createdAt: '2026-10-05T10:00:00Z',
  readAt: null, ...extra,
});

describe('notification texts (core i18n)', () => {
  it('every kind has a title in both languages, merge-able kinds a «many» title, no stray params', () => {
    for (const lang of ['ar', 'en'] as const) {
      for (const kind of Object.keys(NOTIF_KINDS)) {
        expect(DICT[lang][`notif.k.${kind}.title`], `${lang} ${kind}.title`).toBeTruthy();
        if (kind !== 'announcement') expect(`notif.k.${kind}.body` in DICT[lang], `${lang} ${kind}.body`).toBe(true);
      }
      for (const kind of MANY_KINDS) expect(DICT[lang][`notif.k.${kind}.many`], `${lang} ${kind}.many`).toMatch(/{{count}}/);
      for (const c of ['money', 'attendance', 'groups', 'system', 'account', 'announcement']) expect(DICT[lang][`notif.cat.${c}`]).toBeTruthy();
    }
    // the same placeholders in Arabic and English
    for (const key of Object.keys(DICT.ar).filter((k) => k.startsWith('notif.'))) {
      const ph = (s = '') => [...s.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1]).sort().join();
      expect(ph(DICT.en[key]), key).toBe(ph(DICT.ar[key]));
    }
  });
});

describe('renderNotification', () => {
  it('a payment: bilingual student name by language, the amount as money read left to right, the receipt number', () => {
    const p = item('payment.collected', { paymentId: 12, receiptNo: 'R-000012', amount: 1250, method: 'cash', studentId: 3, studentName: { ar: 'يوسف أحمد', en: 'Youssef Ahmed' } });
    const ar = renderNotification(p, env('ar'));
    expect(ar.title).toBe('تم تحصيل دفعة');
    expect(ar.body.startsWith('\u2068يوسف أحمد\u2069: \u2066')).toBe(true); // the name is an isolate, the amount an LTR one
    expect(plain(ar.body)).toMatch(/^يوسف أحمد: 1,250\s?ج\.م\.\u200f?، إيصال رقم R-000012$/);
    expect(ar.icon).toBe('@tui.banknote');
    expect(ar.severity).toBe('success');
    const en = renderNotification(p, env('en'));
    expect(en.title).toBe('Payment collected');
    expect(plain(en.body)).toMatch(/^Youssef Ahmed: EGP\s1,250, receipt R-000012$/);
  });

  it('times are 12-hour (ص/م, AM/PM), dates dd/mm/yyyy, in the user\'s numerals', () => {
    const s = item('session.cancelled', { sessionId: 4, groupId: 2, groupName: 'فيزياء ٣ث', date: '2026-10-04', startTime: '16:00' });
    expect(plain(renderNotification(s, env('ar')).body)).toBe('فيزياء ٣ث، 04/10/2026 4:00 م');
    expect(plain(renderNotification(s, env('ar', 'arab')).body)).toBe('فيزياء ٣ث، ٠٤/١٠/٢٠٢٦ ٤:٠٠ م');
    // the Arabic group name is isolated, so the English date after it stays in English order
    expect(renderNotification(s, env('en')).body).toBe('\u2068فيزياء ٣ث\u2069, 04/10/2026 4:00 PM');
    const moved = item('session.moved', { groupName: 'G', fromDate: '2026-10-04', fromTime: '09:30', date: '2026-10-05', startTime: '17:15' });
    expect(plain(renderNotification(moved, env('en')).body)).toBe('G: 04/10/2026 9:30 AM → 05/10/2026 5:15 PM');
  });

  it('counts in titles use «label: n»; a month param is the month name', () => {
    expect(plain(renderNotification(item('dues.overdue_digest', { count: 17, amount: 5400 }), env('ar')).title)).toBe('طلاب متأخرون في السداد: 17');
    expect(renderNotification(item('billing.monthly_ran', { month: '2026-10', count: 40 }), env('en')).title).toBe('Installments created for October 2026');
    expect(plain(renderNotification(item('group.low_seats', { groupName: 'G', capacity: 20, seats: 2 }), env('en')).title)).toBe('Seats left: 2');
    expect(plain(renderNotification(item('attendance.absences', { groupName: 'G', date: '2026-10-04', startTime: '16:00', count: 3 }), env('ar')).title))
      .toBe('الغائبون: 3');
  });

  it('a merged summary (params exactly {count}) of a merge-able kind uses «many» and no body', () => {
    const r = renderNotification(item('payment.collected', { count: 5 }, { link: '/notifications' }), env('ar'));
    expect(plain(r.title)).toBe('دفعات محصّلة: 5');
    expect(r.body).toBe('');
    expect(isSummary({ count: 5 })).toBe(true);
    expect(isSummary({ count: 5, amount: 1 })).toBe(false);
    expect(isSummary({ count: '5' })).toBe(false);
    // a count among other params is the kind's own number, and deduplicated kinds are never merged
    expect(renderNotification(item('dues.overdue_digest', { count: 5, amount: 100 }), env('en')).title).toBe('Students overdue: 5');
    expect(renderNotification(item('dues.overdue_digest', { count: 5 }), env('en')).title).toBe('Students overdue: 5');
  });

  it('a session given back to the group\'s teacher (teacherName null) leaves no dangling colon', () => {
    const s = item('session.substitute', { groupName: 'G', date: '2026-10-04', startTime: '16:00', teacherName: null, previousTeacherName: { ar: 'أ. منى', en: 'Ms. Mona' } });
    expect(plain(renderNotification(s, env('en')).body)).toBe('G, 04/10/2026 4:00 PM');
    const t = item('session.substitute', { groupName: 'G', date: '2026-10-04', startTime: '16:00', teacherName: { ar: 'أ. سامح', en: 'Mr. Sameh' } });
    expect(plain(renderNotification(t, env('en')).body)).toBe('G, 04/10/2026 4:00 PM: Mr. Sameh');
  });

  it('an import names the model in the viewer\'s language', () => {
    const r = renderNotification(item('import.done', { model: 'student', modelLabel: { ar: 'الطلاب', en: 'Students' }, fileName: 'a.xlsx', created: 12, updated: 3 }), env('en'));
    expect(plain(r.title)).toBe('Import finished: Students');
    expect(plain(r.body)).toBe('Added: 12, updated: 3');
  });

  it('the item\'s own severity wins over the kind\'s default', () => {
    expect(renderNotification(item('import.done', {}, { severity: 'warning' }), env('en')).severity).toBe('warning');
  });

  it('an unknown kind (a newer API) renders as a plain notice', () => {
    expect(renderNotification(item('exam.graded', { x: 1 }), env('ar'))).toMatchObject({ title: 'إشعار جديد', body: '', icon: '@tui.bell' });
  });

  it('a missing optional param leaves no dangling separator', () => {
    expect(plain(renderNotification(item('attendance.not_taken', { groupName: 'G' }), env('en')).body)).toBe('G');
  });
});

describe('formatParam', () => {
  it('numbers in the user\'s numerals, null as empty, an L by language with fallback', () => {
    expect(plain(formatParam('n', 1234.5, env('ar', 'arab')))).toBe('١٬٢٣٤٫٥');
    expect(formatParam('n', 1234.5, env('en'))).toBe('1,234.5');
    expect(formatParam('x', null, env('en'))).toBe('');
    expect(formatParam('x', { ar: 'طلاب', en: '' }, env('en'))).toBe('\u2068طلاب\u2069');
    expect(formatParam('x', 'plain text', env('ar'))).toBe('\u2068plain text\u2069');
    expect(formatParam('x', '', env('ar'))).toBe('');
  });
});

describe('relativeTime', () => {
  const now = Date.parse('2026-10-05T12:00:00Z');
  it('«الآن», minutes, hours, then the date and time', () => {
    expect(relativeTime('2026-10-05T11:59:40Z', now, env('ar'))).toBe('الآن');
    expect(relativeTime('2026-10-05T11:55:00Z', now, env('en'))).toBe('5 minutes ago');
    expect(relativeTime('2026-10-05T11:55:00Z', now, env('ar'))).toMatch(/5 دقائق/);
    expect(relativeTime('2026-10-05T09:00:00Z', now, env('en'))).toBe('3 hours ago');
    // Cairo is UTC+3 in October 2026
    expect(relativeTime('2026-10-03T13:00:00Z', now, env('en'))).toBe('03/10/2026, 4:00 PM');
    expect(plain(relativeTime('2026-10-03T13:00:00Z', now, env('ar')))).toBe('03/10/2026، 4:00 م');
    expect(relativeTime('not a date', now, env('ar'))).toBe('');
  });
});

describe('badgeText', () => {
  it('none at zero, 99+ at most, in the user\'s numerals', () => {
    expect(badgeText(0, env('ar'))).toBeNull();
    expect(badgeText(7, env('en'))).toBe('7');
    expect(badgeText(100, env('en'))).toBe('99+');
    expect(badgeText(12, env('ar', 'arab'))).toBe('١٢');
    expect(badgeText(250, env('ar', 'arab'))).toBe('٩٩+');
  });
});
