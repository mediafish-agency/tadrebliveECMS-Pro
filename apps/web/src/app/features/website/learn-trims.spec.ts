import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CenterLearnTrim, CenterPublishIssue, Lang } from '@ecms/shared';
import { learnTrimLines, learnTrimsOf } from './learn-trims';

/** Item 20 (p9-fix): the «التعلّم الإلكتروني» notice after «نشر الموقع» — the warnings' lines, with the real texts. */
const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n/website');
const texts = (lang: Lang) => JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as Record<string, unknown>;
const tOf = (lang: Lang) => {
  const root = texts(lang);
  return (key: string, params: Record<string, unknown> = {}) => {
    const v = key.replace(/^website\./, '').split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], root);
    if (typeof v !== 'string') throw new Error(`missing ${key}`);
    return v.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(params[k] ?? `{{${k}}}`));
  };
};
const num = (n: number) => String(n);
const physics = { slug: 'physics', title: { ar: 'الفيزياء الحديثة', en: 'Modern physics' } };
const chem = { slug: 'chem', title: { ar: 'الكيمياء', en: '' } };
const TRIMS: CenterLearnTrim[] = [
  { reason: 'courses_cap', course: physics, lesson: null, count: 1 },
  { reason: 'courses_cap', course: null, lesson: null, count: 7 },
  { reason: 'lessons_cap', course: chem, lesson: null, count: 5 },
  { reason: 'previews_cap', course: physics, lesson: { ar: 'المعاينة الثالثة', en: 'Third preview' }, count: 1 },
  { reason: 'preview_bytes', course: chem, lesson: { ar: 'مقدمة طويلة', en: '' }, count: 1 },
  { reason: 'bytes', course: chem, lesson: null, count: 1 },
];

describe('the learn catalog\'s trims after «نشر الموقع»', () => {
  it('learnTrimsOf: the `learn_trimmed` warnings of an answer; none for an answer without `warnings` (learning closed)', () => {
    expect(learnTrimsOf({})).toEqual([]);
    expect(learnTrimsOf(null)).toEqual([]);
    const warnings: CenterPublishIssue[] = [
      { sectionId: null, path: 'learn', lang: null, code: 'learn_trimmed', learn: TRIMS[0]! },
      { sectionId: null, path: 'x', lang: null, code: 'required' },
    ];
    expect(learnTrimsOf({ warnings })).toEqual([TRIMS[0]]);
  });

  it('Arabic: one line per reason in the builder\'s order, the names in «…», the limits as «label: n»', () => {
    expect(learnTrimLines(TRIMS, 'ar', tOf('ar'), num)).toEqual([
      'مقررات لم تظهر على الموقع (الحد الأقصى للمقررات المعروضة: 60): «الفيزياء الحديثة»، مقررات أخرى: 7. تبقى متاحة في البوابة.',
      'يعرض فهرس المقرر على الموقع أول دروسه فقط (الحد الأقصى: 120): «الكيمياء» (دروس لم تظهر: 5).',
      'معاينات مجانية لم تظهر (الحد الأقصى لكل مقرر: 2): «المعاينة الثالثة» من «الفيزياء الحديثة».',
      'معاينات مجانية لم تظهر لأن نصّها أطول من المسموح على الموقع: «مقدمة طويلة» من «الكيمياء». اختصر نص الدرس أو اختر درسًا آخر للمعاينة.',
      'مقررات لم يتّسع لها الموقع مع صفحاته: «الكيمياء». تبقى متاحة في البوابة. لإظهارها قلّل محتوى صفحات الموقع أو عدد المقررات العامة.',
    ]);
  });

  it('English: the English titles (the Arabic one when a title has no English), in “…”', () => {
    const lines = learnTrimLines(TRIMS, 'en', tOf('en'), num);
    expect(lines[0]).toBe('Courses not on the site (it shows 60 at most): “Modern physics”, other courses: 7. They stay available in the portal.');
    expect(lines[2]).toBe('Free previews not shown (2 at most per course): “Third preview” in “Modern physics”.');
    expect(lines[3]).toContain('“مقدمة طويلة” in “الكيمياء”');
    expect(lines).toHaveLength(5);
    expect(learnTrimLines([], 'en', tOf('en'), num)).toEqual([]);
  });
});
