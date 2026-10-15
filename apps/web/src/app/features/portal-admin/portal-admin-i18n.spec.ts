/**
 * W7 (Phase 4) texts: the `portal-admin` scope (Arabic and English hold the same keys; every key the panel, the dialogs
 * and the settings section name exists), the console's labels in the `platform` scope, the website builder's switch in
 * the `website` scope, and the Phase 4 glossary of docs/ARABIC-STYLE.md (Egyptian MSA; no colloquial word).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PORTAL_SECTIONS } from '@ecms/shared';
import { ERASE_COUNT_KEYS } from './student-portal.model';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n');
const load = (scope: string, lang: string) => JSON.parse(readFileSync(join(I18N, scope, `${lang}.json`), 'utf8')) as Record<string, unknown>;

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}
const get = (o: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);

/** Every literal '<prefix>.<key>' of W7's code and templates. */
function usedKeys(prefix: string, files: string[]): Set<string> {
  const out = new Set<string>();
  const re = new RegExp(`'${prefix.replace('.', '\\.')}\\.([a-zA-Z0-9_.-]+)'`, 'g');
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(re)) if (!/[._]$/.test(m[1]!)) out.add(m[1]!);
  return out;
}

const W7_FILES = [
  ...readdirSync(HERE).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')).map((f) => join(HERE, f)),
  resolve(HERE, '../settings/center/portal.section.ts'),
];

describe('the portal-admin i18n scope', () => {
  const ar = load('portal-admin', 'ar');
  const en = load('portal-admin', 'en');

  it('Arabic and English hold the same keys, none empty', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
    for (const k of keys(ar)) {
      expect(String(get(ar, k)).trim(), `ar ${k}`).not.toBe('');
      expect(String(get(en, k)).trim(), `en ${k}`).not.toBe('');
    }
  });

  it('every key the panel, the dialogs and the section name exists (and the dynamic ones)', () => {
    const have = new Set(keys(ar));
    const dynamic = [
      ...['guardian', 'student', 'contact'].map((k) => `panel.via.${k}`),
      ...['eligible', 'blocked', 'ineligible'].map((k) => `panel.state.${k}`),
      ...['blocked', 'guardians_off', 'students_off', 'status'].map((k) => `panel.reason.${k}`),
      ...PORTAL_SECTIONS.map((k) => `show.sections.${k}`),
      ...['mother', 'father', 'other'].map((k) => `contact.relations.${k}`),
      ...ERASE_COUNT_KEYS.map((k) => `erase.counts.${k}`),
      'state.on', 'state.off', 'enable.on', 'enable.off', 'enable.needsNotice',
    ];
    const missing = [...usedKeys('portalAdmin', W7_FILES), ...dynamic].filter((k) => !have.has(k));
    expect(missing).toEqual([]);
  });

  it('the Phase 4 glossary (docs/ARABIC-STYLE.md): the terms used, the ones to avoid never', () => {
    const text = JSON.stringify(ar);
    for (const term of [
      'رقم محمول إضافي', 'منع الوصول', 'إلغاء المنع', 'رابط الدخول إلى البوابة', 'رمز QR', 'إشعار معالجة البيانات', 'قبول الإشعار', 'إشعار الخصوصية',
      'تفعيل البوابة', 'إيقاف البوابة', 'إظهار المستحقات والإيصالات', 'الإرسال برسالة نصية عند تعذّر واتساب', 'تسجيل الخروج من جميع الأجهزة',
      'رقم محمول ولي الأمر', 'رقم محمول الطالب', 'إرسال رابط الدخول', 'الأم', 'الأب', 'ولي أمر آخر',
      'حذف بيانات البوابة لهذا الرقم', 'منع الوصول أيضًا', 'سجل الاطلاع', 'لا يمكن التراجع عن ذلك.',
    ]) expect(text, term).toContain(term);
    for (const avoid of ['البورتال', 'بوابة الأهالي', 'بلوك', 'حظر', 'الجوال', 'الموبايل', 'السنتر', 'الكود', 'لينك', 'السيشن', 'مش ', ' ده ', 'اللي', 'عشان']) {
      expect(text, avoid).not.toContain(avoid);
    }
  });
});

describe('«حذف بيانات البوابة لهذا الرقم»: the dialog says what goes, what stays, and that the number can come back', () => {
  const e = load('portal-admin', 'ar')['erase'] as Record<string, string>;
  it('what is deleted: sign-ins, devices, links, the access history', () => {
    for (const w of ['تسجيلات دخول', 'أجهزته', 'روابط الدخول', 'سجل الاطلاع']) expect(e['deleted'], w).toContain(w);
  });
  it('what is NOT: the student\'s data and the number stored on the student\'s record (corrected there)', () => {
    for (const w of ['بيانات الطالب', 'رقم المحمول المسجّل في بيانات الطالب', 'البيانات الأساسية للطالب']) expect(e['kept'], w).toContain(w);
  });
  it('the number can sign in again while still linked, unless «منع الوصول أيضًا» is ticked', () => {
    expect(e['again']).toContain('الدخول إلى البوابة من جديد');
    expect(e['again']).toContain('«منع الوصول أيضًا»');
    expect(e['block']).toBe('منع الوصول أيضًا');
  });
});

describe('the other scopes W7 adds to', () => {
  it('the console: the tab and every label of the availability section, in both languages', () => {
    const files = [resolve(HERE, 'console-portal.section.ts')];
    for (const lang of ['ar', 'en']) {
      const p = load('platform', lang);
      expect(get(p, 'settings.sections.portal'), lang).toBeTruthy();
      expect(get(p, 'settings.hints.portal'), lang).toBeTruthy();
      const missing = [...usedKeys('platform', files)].filter((k) => !get(p, k));
      expect(missing, lang).toEqual([]);
    }
    expect(get(load('platform', 'ar'), 'settings.sections.portal')).toBe('بوابة الطلاب وأولياء الأمور');
  });

  it('the website builder: «بوابة أولياء الأمور» (the site header\'s link) and its hints', () => {
    for (const lang of ['ar', 'en']) {
      const w = load('website', lang);
      for (const k of ['portalLogin', 'portalLoginHint', 'portalLoginOff']) expect(get(w, `settings.${k}`), `${lang} ${k}`).toBeTruthy();
    }
    expect(String(get(load('website', 'ar'), 'settings.portalLogin'))).toContain('بوابة أولياء الأمور');
  });
});
