import { describe, expect, it } from 'vitest';
import { normalizeHeader, type ImportColumn, type ImportMapping } from '@ecms/shared';
import { mergeTemplateMapping, type ImportableFields } from './template-mapping';

const FIELDS: ImportableFields = new Map([
  ['nameAr', { lookupKeys: [] }],
  ['phone', { lookupKeys: [] }],
  ['guardianPhone', { lookupKeys: [] }],
  ['gradeId', { lookupKeys: [{ key: 'nameAr' }, { key: 'code' }] }],
]);

const col = (index: number, header: string): ImportColumn => ({ index, header, samples: [] });

/** what template-repo.toStoredMapping writes: normalized header → "field" | "field:lookupKey" */
function stored(entries: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(entries).map(([h, v]) => [normalizeHeader(h), v]));
}

describe('mergeTemplateMapping (#30)', () => {
  it('maps columns by normalized header from a stored template (reordered columns)', () => {
    const tpl = stored({ 'اسم الطالب': 'nameAr', 'الصف': 'gradeId:nameAr', 'رقم محمول ولي الأمر': 'guardianPhone' });
    // same file, columns reordered and spacing/ال differences in the headers
    const columns = [col(0, 'الصف'), col(1, 'رقم محمول  ولي الامر'), col(2, ' اسم الطالب ')];
    const out = mergeTemplateMapping({ 0: null, 1: null, 2: null }, columns, tpl, FIELDS);
    expect(out).toEqual({
      0: { field: 'gradeId', lookupKey: 'nameAr', confidence: 1 },
      1: { field: 'guardianPhone', confidence: 1 },
      2: { field: 'nameAr', confidence: 1 },
    });
  });

  it('keeps the mapping of columns the template does not know', () => {
    const tpl = stored({ 'اسم الطالب': 'nameAr' });
    const columns = [col(0, 'اسم الطالب'), col(1, 'رقم المحمول'), col(2, 'ملاحظات')];
    const current: ImportMapping = { 0: null, 1: { field: 'phone', confidence: 0.7 }, 2: null };
    const out = mergeTemplateMapping(current, columns, tpl, FIELDS);
    expect(out[0]).toEqual({ field: 'nameAr', confidence: 1 });
    expect(out[1]).toEqual({ field: 'phone', confidence: 0.7 });
    expect(out[2]).toBeNull();
  });

  it('the template wins when it moves a field to another column (one column per field)', () => {
    const tpl = stored({ 'الاسم الرباعي': 'nameAr' });
    const columns = [col(0, 'اسم مختصر'), col(1, 'الاسم الرباعي')];
    const current: ImportMapping = { 0: { field: 'nameAr', confidence: 0.7 }, 1: null };
    const out = mergeTemplateMapping(current, columns, tpl, FIELDS);
    expect(out).toEqual({ 0: null, 1: { field: 'nameAr', confidence: 1 } });
  });

  it('drops fields that are no longer importable and unknown lookup keys', () => {
    const tpl = stored({ 'الصف': 'gradeId:serial', 'الرصيد': 'balance' });
    const columns = [col(0, 'الصف'), col(1, 'الرصيد')];
    const out = mergeTemplateMapping({ 0: null, 1: null }, columns, tpl, FIELDS);
    expect(out).toEqual({ 0: { field: 'gradeId', confidence: 1 }, 1: null });
  });

  it('accepts legacy index-keyed entries and ignores junk', () => {
    const columns = [col(0, 'A'), col(1, 'B')];
    expect(mergeTemplateMapping({}, columns, { 1: { field: 'phone' } }, FIELDS)).toEqual({ 0: null, 1: { field: 'phone', confidence: 1 } });
    const current: ImportMapping = { 0: { field: 'nameAr', confidence: 1 }, 1: null };
    expect(mergeTemplateMapping(current, columns, null, FIELDS)).toEqual(current);
    expect(mergeTemplateMapping(current, columns, 'oops', FIELDS)).toEqual(current);
  });

  it('a header the template lists twice maps the field only once', () => {
    const tpl = stored({ 'محمول': 'phone' });
    const columns = [col(0, 'محمول'), col(1, 'المحمول')]; // both normalize to the same key
    const out = mergeTemplateMapping({}, columns, tpl, FIELDS);
    expect(out).toEqual({ 0: { field: 'phone', confidence: 1 }, 1: null });
  });
});
