import '@angular/compiler'; // JIT: the LMS tab module is an Angular component (no TestBed in these node tests)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LMS_SYNC_STATUS_KEYS, MARK_RATING_KEYS, PORTAL_SECTIONS } from '@ecms/shared';
import { LMS_GUARDIAN_STATUS } from './student/portal-lms.tab';
import { PORTAL_TAB_ICONS } from './portal-tabs';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n/portal');
const load = (lang: string) => JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as Record<string, unknown>;

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

/** Every literal 'portal.<key>' of the portal's code and templates (a key ending in «.» / «_» is built: listed below). */
function usedKeys(): Set<string> {
  const out = new Set<string>();
  for (const f of files(HERE)) {
    for (const m of readFileSync(f, 'utf8').matchAll(/'portal\.([a-zA-Z0-9_.-]+)'/g)) if (!/[._]$/.test(m[1]!)) out.add(m[1]!);
  }
  return out;
}

describe('the portal i18n scope', () => {
  const ar = load('ar');
  const en = load('en');

  it('Arabic and English hold the same keys, none empty', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
    const flat = (o: Record<string, unknown>) => keys(o).map((k) => k.split('.').reduce<unknown>((x, p) => (x as Record<string, unknown>)[p], o));
    expect(flat(ar).filter((v) => typeof v !== 'string' || !v.trim())).toEqual([]);
    expect(flat(en).filter((v) => typeof v !== 'string' || !v.trim())).toEqual([]);
  });

  it('every key the portal names exists (the built ones too)', () => {
    const have = new Set(keys(ar));
    const dynamic = [
      ...Object.keys(PORTAL_TAB_ICONS).map((k) => `tabs.${k}`),
      ...['present', 'late', 'excused', 'absent', 'covered'].map((k) => `status.${k}`),
      ...['offline', 'not_found', 'section_off', 'error'].flatMap((k) => [`problem.${k}.title`, `problem.${k}.hint`]),
      ...[0, 1, 2, 3, 4, 5, 6].map((d) => `days.${d}`),
      ...MARK_RATING_KEYS.map((r) => `rating.${r}`),
      ...LMS_SYNC_STATUS_KEYS.map((s) => `lms.status.${LMS_GUARDIAN_STATUS[s].key}`),
      ...['cash', 'vodafone_cash', 'instapay', 'bank_transfer', 'card', 'other'].map((m) => `money.method.${m}`),
      ...['recitation', 'homework', 'exams'].map((k) => `results.${k}`),
      'devices.endedOne', 'devices.endedOthers',
    ];
    const missing = [...usedKeys(), ...dynamic].filter((k) => !have.has(k));
    expect(missing).toEqual([]);
    expect(PORTAL_SECTIONS.every((s) => have.has(`tabs.${s}`))).toBe(true);
  });

  it('Egyptian MSA with the Phase 4 glossary terms (docs/ARABIC-STYLE.md)', () => {
    const text = JSON.stringify(ar);
    for (const term of [
      'بوابة الطلاب وأولياء الأمور', 'البوابة غير مفعّلة لهذا المركز', 'رقم المحمول', 'رمز التحقق', 'إرسال الرمز', 'إعادة إرسال الرمز', 'تسجيل الدخول',
      'اطلب رابط الدخول من المركز', 'رابط الدخول إلى البوابة', 'الأجهزة', 'تسجيل الخروج من الأجهزة الأخرى', 'موافق', 'الطلاب', 'ولي الأمر', 'المستحقات',
    ]) {
      expect(text, term).toContain(term);
    }
    for (const avoid of ['الموبايل', 'الجوال', 'السنتر', 'الكود', 'البورتال', 'أبنائي', 'ولادي', 'اللينك', 'مش ', 'عشان', 'دلوقتي']) expect(text, avoid).not.toContain(avoid);
  });
});
