import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { headerSignature, suggestMapping, type ImportMapping } from '../src/import.js';
import { studentModel } from '../src/registry/student.js';

/** column index → mapped field key (null = skipped) */
const fields = (m: ImportMapping, count: number): (string | null)[] =>
  Array.from({ length: count }, (_, i) => m[i]?.field ?? null);

describe('suggestMapping — student model', () => {
  it('maps Arabic labels and aliases exactly', () => {
    const headers = ['اسم الطالب', 'موبايل', 'موبايل ولي الأمر', 'الصف', 'المحافظة', 'الرقم القومي'];
    const m = suggestMapping(studentModel, headers);
    expect(fields(m, headers.length)).toEqual(['nameAr', 'phone', 'guardianPhone', 'gradeId', 'governorate', 'nationalId']);
    expect(Object.values(m).every((e) => e?.confidence === 1)).toBe(true);
  });

  it('maps English headers regardless of case and spacing', () => {
    const headers = ['Student Name', 'MOBILE', 'parent phone', 'Grade', 'whatsapp'];
    expect(fields(suggestMapping(studentModel, headers), headers.length)).toEqual(['nameAr', 'phone', 'guardianPhone', 'gradeId', 'whatsapp']);
  });

  it('tolerates hamza / taa marbuta / tashkeel variants in headers', () => {
    const headers = ['الاسم بالكامل', 'رقم ولى الامر', 'الْمُحَافَظَة', 'السنه'];
    expect(fields(suggestMapping(studentModel, headers), headers.length)).toEqual(['nameAr', 'guardianPhone', 'governorate', 'gradeId']);
  });

  it('does not depend on column order', () => {
    const headers = ['اسم الطالب', 'موبايل الطالب', 'موبايل ولي الأمر', 'الصف الدراسي'];
    const shuffled = [headers[3]!, headers[1]!, headers[0]!, headers[2]!];
    expect(fields(suggestMapping(studentModel, shuffled), 4)).toEqual(['gradeId', 'phone', 'nameAr', 'guardianPhone']);
  });

  it('falls back to partial matches with lower confidence', () => {
    const m = suggestMapping(studentModel, ['اسم الطالب رباعي بالعربي']);
    expect(m[0]).toEqual({ field: 'nameAr', confidence: 0.7 });
  });

  it('leaves unknown and empty headers unmapped', () => {
    const headers = ['اسم الطالب', 'لون الشنطة', '', 'xyz'];
    expect(fields(suggestMapping(studentModel, headers), headers.length)).toEqual(['nameAr', null, null, null]);
  });

  it('maps every field at most once (the first matching column wins)', () => {
    expect(fields(suggestMapping(studentModel, ['موبايل', 'رقم الموبايل']), 2)).toEqual(['phone', null]);
    // a third phone-ish column falls through to the next partial candidate instead of reusing «phone»
    const mapped = fields(suggestMapping(studentModel, ['موبايل', 'رقم الموبايل', 'تليفون']), 3).filter(Boolean);
    expect(new Set(mapped).size).toBe(mapped.length);
  });

  it('ignores the «سبب الخطأ» column of our own error file', () => {
    expect(fields(suggestMapping(studentModel, ['سبب الخطأ', 'اسم الطالب']), 2)).toEqual([null, 'nameAr']);
  });

  it('never suggests computed or non-importable fields', () => {
    const m = suggestMapping(studentModel, ['عليه فلوس كام', 'عدد المجموعات', 'تاريخ الإنشاء']);
    for (const e of Object.values(m)) if (e) expect(studentModel.fields[e.field]?.imp, e.field).toBe(true);
  });

  it('still auto-maps the column titles used before the formal-Arabic rename (files customers already have)', () => {
    // «موبايل الطالب» is now «رقم محمول الطالب»: the old title stays an alias, so old files map exactly as before
    expect(studentModel.fields['phone']!.label.ar).toBe('رقم محمول الطالب');
    const headers = ['موبايل الطالب', 'موبايل ولي الأمر', 'الاسم بالإنجليزي', 'عرفتنا منين', 'رصيد سابق (عليه)'];
    const m = suggestMapping(studentModel, headers);
    expect(fields(m, headers.length)).toEqual(['phone', 'guardianPhone', 'nameEn', 'source', 'openingBalance']);
    expect(Object.values(m).every((e) => e?.confidence === 1)).toBe(true);
    // and the new titles of our own export / template
    const now = ['رقم محمول الطالب', 'رقم محمول ولي الأمر', 'الاسم بالإنجليزية', 'مصدر التعرف على المركز', 'متأخرات سابقة'];
    expect(fields(suggestMapping(studentModel, now), now.length)).toEqual(['phone', 'guardianPhone', 'nameEn', 'source', 'openingBalance']);
  });

  it('never guesses an exported, non-importable column into another field', () => {
    // «المتأخرات» (computed) partially matches «متأخرات سابقة» (opening balance): it must stay unmapped
    expect(fields(suggestMapping(studentModel, ['المستحق', 'المتأخرات', 'الرصيد', 'تاريخ الإنشاء']), 4)).toEqual([null, null, null, null]);
  });

  it('returns an entry for every column', () => {
    const m = suggestMapping(studentModel, ['a', 'b', 'c']);
    expect(Object.keys(m)).toEqual(['0', '1', '2']);
  });
});

describe('headerSignature', () => {
  const headers = ['اسم الطالب', 'موبايل الطالب', 'الصف'];

  it('is independent of column order', () => {
    expect(headerSignature([...headers].reverse())).toBe(headerSignature(headers));
  });

  it('is independent of Arabic spelling variants and spacing', () => {
    expect(headerSignature(['اسم  الطالب', 'موبايل الطالب ', 'الصّف'])).toBe(headerSignature(headers));
  });

  it('ignores empty headers', () => {
    expect(headerSignature([...headers, '', '  '])).toBe(headerSignature(headers));
  });

  it('changes when a column is added or renamed', () => {
    expect(headerSignature([...headers, 'المدرسة'])).not.toBe(headerSignature(headers));
    expect(headerSignature(['اسم الطالب', 'موبايل الطالب', 'المرحلة'])).not.toBe(headerSignature(headers));
  });
});

/** Keeps the committed e2e fixture honest: the e2e remaps exactly the columns listed as manual. */
describe('e2e/fixtures/students.xlsx headers', () => {
  interface ExpectedFixture {
    headers: string[];
    columns: { index: number; header: string; field: string; manual: boolean }[];
  }
  const expected = JSON.parse(
    readFileSync(new URL('../../../e2e/fixtures/students-expected.json', import.meta.url), 'utf8'),
  ) as ExpectedFixture;

  it('auto-map every column except the two manual ones', () => {
    const m = suggestMapping(studentModel, expected.headers);
    for (const c of expected.columns) {
      expect(m[c.index]?.field ?? null, c.header).toBe(c.manual ? null : c.field);
    }
    expect(expected.columns.filter((c) => c.manual).map((c) => c.field).sort()).toEqual(['gradeId', 'whatsapp']);
  });

  it('cover the fields the e2e asserts on', () => {
    const mapped = expected.columns.map((c) => c.field);
    expect(mapped).toEqual(expect.arrayContaining(['nameAr', 'phone', 'guardianPhone', 'gradeId']));
  });
});
