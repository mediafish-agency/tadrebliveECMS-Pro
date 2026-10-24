/// <reference types="node" />
/**
 * A center's activity in the console (activity.model.ts, activity-panel.ts, the dashboard's activationFigure), read with
 * the real translation files (apps/web/public/i18n/{,platform/}<lang>.json) in Arabic and English:
 *  - the centers list's `activity` column «طلاب: 12 · مجموعات: 3 · حضور: 5» (any other value shows as it is), and the
 *    `activation` badge's words and colour (the registry's options: the list and the card say the same);
 *  - the «النشاط» card's rows: the five counts, the four first-* dates, nothing before the first read;
 *  - the dashboard's «بدء العمل خلال 3 أيام» figure;
 *  - every key the card and the dashboard block use exists in both languages, and none says «Odoo».
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TENANT_ACTIVATION_STATES, tenantModel, type L, type Lang, type TenantActivityDto } from '@ecms/shared';
import { displayWords, type DisplayText } from '../../../engine/display/display-text';
import { DISPLAY_FORMAT_LIST } from '../../display-formats';
import { activationFigure } from '../dashboard/dashboard-figures';
import { TENANT_FORMAT, activationOption, activityCellText, activityCountRows, activityFirstRows } from './activity.model';

const WEB = new URL('../../../../../', import.meta.url); // apps/web/
const json = (path: string) => JSON.parse(readFileSync(new URL(path, WEB), 'utf8')) as Record<string, unknown>;
const FILES: Record<Lang, Record<string, unknown>> = {
  ar: { ...json('public/i18n/ar.json'), platform: json('public/i18n/platform/ar.json') },
  en: { ...json('public/i18n/en.json'), platform: json('public/i18n/platform/en.json') },
};
const lookup = (lang: Lang, key: string): unknown => key.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], FILES[lang]);
const tr = (lang: Lang) => (key: string, params: Record<string, unknown> = {}) => {
  const v = lookup(lang, key);
  return typeof v === 'string' ? v.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, p: string) => String(params[p] ?? '')) : key;
};
const words = (t: DisplayText | null, lang: Lang): string | null => (t ? displayWords(t, tr(lang), (l: L) => l[lang]) : null);

const DTO: TenantActivityDto = {
  tenantId: 7, createdAt: '2026-10-20T08:00:00.000Z', windowHours: 72, computedAt: '2026-10-24T09:00:00.000Z',
  metrics: { students: 42, groups: 3, sessionsTaken: 5, attendanceMarks: 120, payments: 9 },
  firstStudentAt: '2026-10-20T10:00:00.000Z', firstGroupAt: '2026-10-20T09:00:00.000Z', firstAttendanceAt: '2026-10-21T15:00:00.000Z', firstPaymentAt: null,
  activation: 'activated', activated: true, hasStudents: true,
};

describe('the centers list: the activity column and the activation badge', () => {
  it('«students · groups · sessions» in words, in both languages', () => {
    expect(DISPLAY_FORMAT_LIST).toContain(TENANT_FORMAT);
    const cell = TENANT_FORMAT.text!['activity']!('42 · 3 · 5', {});
    expect(words(cell, 'ar')).toBe('طلاب: 42 · مجموعات: 3 · حضور: 5');
    expect(words(cell, 'en')).toBe('Students: 42 · Groups: 3 · Attendance: 5');
    expect(words(activityCellText('0 · 0 · 0'), 'ar')).toBe('طلاب: 0 · مجموعات: 0 · حضور: 0');
    // anything else (never read: null; an unexpected text) is the engine's own rendering
    for (const v of [null, '', '12 · 3', 'a · b · c', 5]) expect(activityCellText(v)).toBeNull();
  });

  it('the badge: the registry\'s words and colour, «بدأ العمل خلال 3 أيام» when activated', () => {
    const field = tenantModel.fields['activation']!;
    expect(field.type).toBe('selection');
    expect(field.list).toBe(true);
    expect(tenantModel.fields['activity']!.list).toBe(true);
    const label = (s: (typeof TENANT_ACTIVATION_STATES)[number], lang: Lang) => activationOption(s)!.label[lang];
    expect(label('activated', 'ar')).toBe('بدأ العمل خلال 3 أيام');
    expect(label('activated', 'en')).toBe('Started within 3 days');
    expect(label('late', 'ar')).toBe('بدأ العمل بعد 3 أيام');
    expect(label('waiting', 'ar')).toBe('في أيامه الأولى');
    expect(label('inactive', 'ar')).toBe('لم يبدأ العمل بعد');
    expect(label('inactive', 'en')).toBe('Not started yet');
    // the colours the card's badge turns into appearances (platform-api.ts statusAppearance: ok → positive, warn → warning)
    expect(activationOption('activated')!.color).toBe('ok');
    expect(activationOption('inactive')!.color).toBe('warn');
    expect(activationOption(null)).toBeNull();
    for (const s of TENANT_ACTIVATION_STATES) expect(activationOption(s)?.value).toBe(s);
  });
});

describe('the «النشاط» card', () => {
  it('the five counts and the four first dates, labelled in both languages', () => {
    const counts = activityCountRows(DTO);
    expect(counts.map((r) => [r.key, r.value])).toEqual([['students', 42], ['groups', 3], ['sessionsTaken', 5], ['attendanceMarks', 120], ['payments', 9]]);
    expect(counts.map((r) => tr('ar')(r.label))).toEqual(['الطلاب', 'المجموعات', 'حصص سُجّل حضورها', 'سجلات الحضور', 'المدفوعات']);
    expect(counts.map((r) => tr('en')(r.label))).toEqual(['Students', 'Groups', 'Sessions with attendance', 'Attendance marks', 'Payments']);
    const firsts = activityFirstRows(DTO);
    expect(firsts.map((r) => [r.key, r.at])).toEqual([
      ['firstStudentAt', DTO.firstStudentAt], ['firstGroupAt', DTO.firstGroupAt], ['firstAttendanceAt', DTO.firstAttendanceAt], ['firstPaymentAt', null],
    ]);
    expect(firsts.map((r) => tr('ar')(r.label))).toEqual(['أول طالب', 'أول مجموعة', 'أول حضور', 'أول دفعة']);
    expect(firsts.map((r) => tr('en')(r.label))).toEqual(['First student', 'First group', 'First attendance', 'First payment']);
    expect(tr('ar')('platform.activity.window', { hours: 72 })).toBe('يُعد المركز قد بدأ العمل عند تسجيل أول حضور خلال 72 ساعة من إنشائه.');
    expect(tr('en')('platform.activity.window', { hours: 72 })).toBe('A center has started when it takes its first attendance within 72 hours of its creation.');
  });

  it('before the first read: no rows, no badge', () => {
    const none: TenantActivityDto = { ...DTO, computedAt: null, metrics: null, activation: null, activated: false, hasStudents: false, firstStudentAt: null, firstGroupAt: null, firstAttendanceAt: null };
    expect(activityCountRows(none)).toEqual([]);
    expect(activityFirstRows(none)).toEqual([]);
    expect(activationOption(none.activation)).toBeNull();
    expect(activityCountRows(null)).toEqual([]);
  });

  it('every key of the card and of the dashboard block exists in Arabic and English, none says «Odoo»', () => {
    const files = ['src/app/features/admin/centers/activity-panel.ts', 'src/app/features/admin/dashboard/dashboard.page.html'];
    const keys = new Set<string>();
    for (const f of files) {
      for (const m of readFileSync(new URL(f, WEB), 'utf8').matchAll(/'(platform\.(?:activity|dashboard\.activation)\.[\w.]+)'/g)) keys.add(m[1]!);
    }
    for (const r of [...activityCountRows(DTO), ...activityFirstRows(DTO)]) keys.add(r.label);
    keys.add('platform.activity.cell');
    expect(keys.size).toBeGreaterThan(15);
    for (const lang of ['ar', 'en'] as const) {
      for (const k of keys) {
        const v = lookup(lang, k);
        expect(typeof v === 'string' && v.length > 0, `${lang} ${k}`).toBe(true);
        expect(v as string, k).not.toMatch(/odoo/i);
      }
    }
  });
});

describe('the dashboard: «بدء العمل خلال 3 أيام»', () => {
  it('the figure (the bar\'s length) and its words in both languages', () => {
    const a = activationFigure({ days: 30, windowHours: 72, centers: 10, activated: 4, waiting: 2, rate: 40 })!;
    expect(a.pct).toBe(40);
    expect(activationFigure({ days: 30, windowHours: 72, centers: 0, activated: 0, waiting: 3, rate: null })!.pct).toBe(0);
    expect(activationFigure({ days: 30, windowHours: 72, centers: 300, activated: 1, waiting: 0, rate: 0.3 })!.pct).toBe(1); // a visible sliver
    expect(activationFigure(null)).toBeNull();
    expect(activationFigure(undefined)).toBeNull();
    expect(tr('ar')('platform.dashboard.activation.title')).toBe('بدء العمل خلال 3 أيام');
    expect(tr('ar')('platform.dashboard.activation.value', { activated: 4, centers: 10 })).toBe('4 من 10');
    expect(tr('en')('platform.dashboard.activation.value', { activated: 4, centers: 10 })).toBe('4 of 10');
    expect(tr('ar')('platform.dashboard.activation.waiting', { n: 2 })).toBe('مراكز في أيامها الأولى: 2');
    expect(tr('en')('platform.dashboard.activation.caption', { days: 30 })).toContain('last 30 days');
  });
});
