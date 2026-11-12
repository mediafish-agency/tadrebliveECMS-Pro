/**
 * The `payments` translation scope (and the student account's «خطة الدفع والمدفوعات» keys of `students`): Arabic and
 * English hold the same keys, none empty, and every literal 'payments.…' / 'students.billing.…' key the plan, «تعديل
 * الخطة» and refund dialogs and the student account read exists.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n');
const load = (scope: string, lang: string) => JSON.parse(readFileSync(join(I18N, scope, `${lang}.json`), 'utf8')) as Record<string, unknown>;

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}
const get = (o: Record<string, unknown>, k: string) => k.split('.').reduce<unknown>((x, p) => (x as Record<string, unknown> | undefined)?.[p], o);

/** the files and the scope their quoted keys belong to */
const FILES: Record<string, string> = {
  'assign-plan.dialog.ts': 'payments',
  'edit-plan.dialog.ts': 'payments',
  'refund.dialog.html': 'payments',
  'refund.dialog.ts': 'payments',
  '../students/student-billing.html': 'students',
  '../students/student-billing.ts': 'students',
};

describe('the payments i18n scope', () => {
  for (const scope of ['payments', 'students']) {
    it(`${scope}: Arabic and English hold the same keys, none empty`, () => {
      const ar = load(scope, 'ar');
      const en = load(scope, 'en');
      expect(keys(ar).sort()).toEqual(keys(en).sort());
      for (const k of keys(ar)) {
        expect(String(get(ar, k)).trim(), `ar ${k}`).not.toBe('');
        expect(String(get(en, k)).trim(), `en ${k}`).not.toBe('');
      }
    });
  }

  it('every quoted key of the plan / refund dialogs and the student account exists in both languages', () => {
    const missing: string[] = [];
    for (const [file, scope] of Object.entries(FILES)) {
      const src = readFileSync(join(HERE, file), 'utf8');
      const ar = load(scope, 'ar');
      const en = load(scope, 'en');
      for (const m of src.matchAll(new RegExp(`'${scope}\\.([A-Za-z0-9_.]+)'`, 'g'))) {
        const k = m[1]!;
        if (k.endsWith('.')) continue;
        if (typeof get(ar, k) !== 'string' || typeof get(en, k) !== 'string') missing.push(`${file}: ${scope}.${k}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('«تعديل الخطة» and the new warnings speak of the plan edit by its button’s name', () => {
    const ar = load('payments', 'ar');
    const button = String(get(load('students', 'ar'), 'billing.editPlan'));
    expect(get(ar, 'planEdit.title')).toBe(button);
    for (const k of ['plan.keepsMonth', 'refund.monthlyWarning']) expect(String(get(ar, k)), k).toContain(`«${button}»`);
  });
});
