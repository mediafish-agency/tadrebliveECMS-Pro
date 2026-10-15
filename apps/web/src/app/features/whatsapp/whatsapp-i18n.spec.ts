/**
 * W1 (Phase 5) texts: the `whatsapp` scope (Arabic and English hold the same keys, none empty; every key the section,
 * its blocks, the chips, the send fallbacks and the login link dialog name exists — the dynamic ones too), the console's
 * labels in the `platform` scope, and the Phase 5 glossary of docs/ARABIC-STYLE.md (Egyptian MSA; no colloquial word).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { WA_MESSAGE_STATUSES, WA_PAUSE_REASONS, WA_TEMPLATE_CATEGORIES, WA_TEMPLATE_KINDS, WA_TEMPLATE_STATUSES } from '@ecms/shared';
import { WA_HELP_STEPS, WA_TEST_CHECKS } from './wa-settings.model';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '..', '..');
const I18N = resolve(HERE, '../../../../public/i18n');
const load = (scope: string, lang: string) => JSON.parse(readFileSync(join(I18N, scope, `${lang}.json`), 'utf8')) as Record<string, unknown>;

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}
const get = (o: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);

const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

/** W1's code and templates (the whatsapp feature, the section, the screens whose send calls it changed). */
const W1_FILES = [
  // the console's section speaks the `platform` scope (and names a test id 'whatsapp.addTenant')
  ...walk(HERE).filter((f) => /\.(ts|html)$/.test(f) && !f.endsWith('.spec.ts') && !f.endsWith('console-whatsapp.section.ts')),
  join(APP, 'features/settings/center/whatsapp-business.section.ts'),
  join(APP, 'features/portal-admin/login-link.dialog.ts'),
  join(APP, 'features/reminders/reminders.page.html'),
  join(APP, 'features/attendance/attendance-sheet.page.html'),
  join(APP, 'features/marks/exam-sheet.html'),
];

/** Every literal '<prefix>.<key>' (a key ending with «.» is a dynamic prefix: listed below). */
function usedKeys(prefix: string, files: string[]): Set<string> {
  const out = new Set<string>();
  const re = new RegExp(`'${prefix.replace(/\./g, '\\.')}\\.([a-zA-Z0-9_.-]+)'`, 'g');
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(re)) if (!/[._]$/.test(m[1]!)) out.add(m[1]!);
  return out;
}

describe('the whatsapp i18n scope', () => {
  const ar = load('whatsapp', 'ar');
  const en = load('whatsapp', 'en');

  it('Arabic and English hold the same keys, none empty', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
    for (const k of keys(ar)) {
      expect(String(get(ar, k)).trim(), `ar ${k}`).not.toBe('');
      expect(String(get(en, k)).trim(), `en ${k}`).not.toBe('');
    }
  });

  it('every key the screens name exists (and the dynamic ones)', () => {
    const have = new Set(keys(ar));
    const dynamic = [
      ...['notConfigured', 'off', 'on', 'paused'].map((k) => `state.${k}`),
      ...WA_PAUSE_REASONS.flatMap((r) => [`paused.reason.${r}`, `paused.fix.${r}`]),
      ...['creds', 'webhook', 'templates', 'notice', 'enable', 'done', 'todo'].map((k) => `steps.${k}`),
      ...WA_HELP_STEPS.map((s) => `help.${s}`),
      ...['phoneNumberId', 'wabaId', 'appId'].flatMap((f) => [`creds.${f}`, `creds.${f}Hint`]),
      ...WA_TEST_CHECKS.map((c) => `test.checks.${c}`),
      ...['GREEN', 'YELLOW', 'RED', 'UNKNOWN'].map((q) => `quality.${q}`),
      ...['missing', ...WA_TEMPLATE_STATUSES].map((s) => `templates.status.${s}`),
      ...WA_TEMPLATE_KINDS.map((k) => `templates.kind.${k}`),
      ...['ar', 'en'].map((l) => `templates.lang.${l}`),
      ...WA_TEMPLATE_CATEGORIES.map((c) => `templates.category.${c}`),
      ...['notice', 'token', 'phone', 'registered'].map((n) => `enable.needs.${n}`),
      ...['autoAbsence', 'autoResults', 'autoExams'].map((t) => `options.${t}`),
      ...[...WA_MESSAGE_STATUSES, 'opted_out'].map((s) => `send.status.${s}`),
    ];
    const missing = [...usedKeys('whatsapp', W1_FILES), ...dynamic].filter((k) => !have.has(k));
    expect(missing).toEqual([]);
  });

  it('the console\'s labels (the platform scope) exist in both languages', () => {
    const files = [join(HERE, 'console-whatsapp.section.ts'), join(APP, 'features/admin/settings/platform-settings.page.ts')];
    for (const lang of ['ar', 'en']) {
      const p = load('platform', lang);
      const have = new Set(keys(p));
      const used = [...usedKeys('platform', files)].filter((k) => k.includes('whatsapp'));
      const missing = [...used, 'settings.sections.whatsapp', 'settings.hints.whatsapp'].filter((k) => !have.has(k));
      expect(missing, lang).toEqual([]);
      expect(keys(get(p, 'settings.whatsapp') as Record<string, unknown>).sort()).toEqual(keys(get(load('platform', 'ar'), 'settings.whatsapp') as Record<string, unknown>).sort());
    }
  });

  it('the Phase 5 glossary (docs/ARABIC-STYLE.md): the terms used, the ones to avoid never', () => {
    const text = JSON.stringify(ar) + JSON.stringify(get(load('platform', 'ar'), 'settings.whatsapp'));
    for (const term of [
      'واتساب للأعمال', 'كيف أربط رقم المركز؟', 'بيانات الربط', 'معرّف الرقم', 'معرّف حساب واتساب للأعمال', 'معرّف التطبيق', 'رمز الوصول الدائم',
      'المفتاح السري للتطبيق', 'اختبار الاتصال', 'تسجيل الرقم', 'رمز PIN', 'رابط الاستقبال', 'رمز التحقق من الاستقبال', 'ضبط الاستقبال تلقائيًا',
      'تم التحقق من رابط الاستقبال', 'إرسال القوالب للمراجعة', 'تحديث حالة القوالب', 'لم يُرسل بعد', 'قيد المراجعة', 'معتمد', 'مرفوض', 'متوقف مؤقتًا', 'معطّل',
      'إشعار معالجة البيانات', 'قبول الإشعار', 'يقبله مالك المركز', 'تفعيل واتساب للأعمال', 'توقف الإرسال المباشر عبر واتساب للأعمال', 'إلغاء الربط',
      'الإرسال التلقائي', 'الحد اليومي للرسائل المباشرة', 'المرسلة اليوم', 'تقييم الجودة', 'حد المراسلة', 'إشعارات القراءة', 'محادثات واتساب',
      'في قائمة الإرسال', 'قيد الإرسال', 'تم الإرسال', 'تم التسليم', 'تمت القراءة', 'تعذّر الإرسال', 'إعادة الإرسال', 'إرسال مرة أخرى', 'الإرسال المباشر',
      'طلب صاحب هذا الرقم إيقاف الرسائل', 'رقم المحمول', 'حدّث رمز الوصول', 'راجع حساب واتساب للأعمال في Meta',
    ]) expect(text, term).toContain(term);
    for (const avoid of [
      'التوكن', 'السيكرت', 'الويب هوك', 'التمبلت', 'واتساب بيزنس', 'الشات', 'الإنبوكس', 'الكواليتي', 'التير', 'بندنج', 'أبروفد', 'موقوف', 'الجوال', 'الموبايل',
      'السنتر', 'الكود', 'مش ', ' ده ', 'اللي', 'عشان', 'هيتم', 'دلوقتي', 'ابعت',
    ]) expect(text, avoid).not.toContain(avoid);
  });
});
