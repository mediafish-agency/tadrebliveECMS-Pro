import { describe, expect, it } from 'vitest';
import type { FieldDef } from '@ecms/shared';
import { studentModel, teacherModel, paymentPlanModel } from '@ecms/shared';
import { coerceCell, parseImportBool, parseImportDate, parseImportTime, splitTags } from '../../src/import-export/pipeline/coerce.js';

const f = (key: string): FieldDef => studentModel.fields[key]!;
const value = (def: FieldDef, raw: unknown, order: 'dmy' | 'ymd' | 'mdy' = 'dmy') => {
  const r = coerceCell(def, raw, order);
  return r.ok ? r.value : { error: r.code };
};

describe('import coercion — dates', () => {
  it('parses dd/mm/yyyy (default), yyyy-mm-dd and Arabic digits', () => {
    expect(parseImportDate('25/09/2010')).toBe('2010-09-25');
    expect(parseImportDate('5-1-2011')).toBe('2011-01-05');
    expect(parseImportDate('2010-09-25')).toBe('2010-09-25');
    expect(parseImportDate('٢٥/٠٩/٢٠١٠')).toBe('2010-09-25');
    expect(parseImportDate('25/09/2010 00:00:00')).toBe('2010-09-25');
  });
  it('honours the month-first order and two-digit years', () => {
    expect(parseImportDate('09/25/2010', 'mdy')).toBe('2010-09-25');
    expect(parseImportDate('01/02/08')).toBe('2008-02-01');
    expect(parseImportDate('01/02/85')).toBe('1985-02-01');
  });
  it('converts Excel serials (1899-12-30 epoch) and Date objects by UTC parts', () => {
    expect(parseImportDate(40446)).toBe('2010-09-25');
    expect(parseImportDate('40446')).toBe('2010-09-25');
    expect(parseImportDate(new Date(Date.UTC(2010, 8, 25)))).toBe('2010-09-25');
  });
  it('rejects impossible dates', () => {
    expect(parseImportDate('31/02/2010')).toBeNull();
    expect(parseImportDate('بكرة')).toBeNull();
    expect(value(f('birthdate'), '32/01/2010')).toEqual({ error: 'invalid_date' });
  });
});

describe('import coercion — phones and national ID', () => {
  it('normalizes Egyptian mobiles to E.164 (Arabic digits, +20, missing 0, spaces)', () => {
    expect(value(f('phone'), '01012345678')).toBe('+201012345678');
    expect(value(f('phone'), '٠١١٢٣٤٥٦٧٨٩')).toBe('+201123456789');
    expect(value(f('phone'), '+20 122 345 6789')).toBe('+201223456789');
    expect(value(f('phone'), 1512345678)).toBe('+201512345678');
  });
  it('rejects bad mobiles with an Egyptian-Arabic message', () => {
    const r = coerceCell(f('phone'), '0131234567');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('invalid_mobile');
      expect(r.message.ar).toContain('010/011/012/015');
    }
  });
  it('accepts landlines only where the validator allows them', () => {
    expect(value(f('guardianPhone'), '0223456789')).toBe('+20223456789');
    expect(value(f('phone'), '0223456789')).toEqual({ error: 'invalid_mobile' });
  });
  it('keeps all 14 digits of numeric national IDs', () => {
    expect(value(f('nationalId'), 30805011234567)).toBe('30805011234567');
    expect(value(f('nationalId'), '3.0805011234567e13')).toBe('30805011234567');
    expect(value(f('nationalId'), '12345')).toEqual({ error: 'invalid_nid' });
  });
});

describe('import coercion — numbers, money, booleans', () => {
  const amount = paymentPlanModel.fields['amount']!;
  const count = paymentPlanModel.fields['installmentsCount']!;
  it('parses money with currency words and Arabic separators', () => {
    expect(value(amount, '1,250 ج.م')).toBe(1250);
    expect(value(amount, '١٬٢٥٠٫٥٠ جنيه')).toBe(1250.5);
    expect(value(amount, 300)).toBe(300);
    expect(value(amount, 'ثلاثمية')).toEqual({ error: 'invalid_money' });
    expect(value(amount, '-5')).toEqual({ error: 'below_min' });
  });
  it('requires whole numbers for int fields and checks ranges', () => {
    expect(value(count, '٣')).toBe(3);
    expect(value(count, '2.5')).toEqual({ error: 'invalid_int' });
    expect(value(count, 99)).toEqual({ error: 'above_max' });
  });
  it('understands Arabic and English booleans', () => {
    for (const t of ['نعم', 'آه', 'صح', 'yes', '1', '✓', true]) expect(parseImportBool(t)).toBe(true);
    for (const n of ['لا', 'لأ', 'no', '0', false]) expect(parseImportBool(n)).toBe(false);
    expect(parseImportBool('ممكن')).toBeNull();
  });
});

describe('import coercion — selections, tags, text, time', () => {
  it('matches value, Arabic/English label and aliases (normalized)', () => {
    expect(value(f('gender'), 'ذكر')).toBe('male');
    expect(value(f('gender'), 'Female')).toBe('female');
    expect(value(f('gender'), 'بنت')).toBe('female');
    expect(value(f('gender'), 'انثى')).toBe('female');
    expect(value(f('governorate'), 'الاسكندريه')).toBe('alexandria');
    expect(value(f('governorate'), 'Giza')).toBe('giza');
    expect(value(f('guardianRelation'), 'الأب')).toBe('father');
    expect(value(teacherModel.fields['title']!, 'أستاذ')).toBe('mr');
  });
  it('still accepts the option labels used before the formal-Arabic rename (old files and exports)', () => {
    expect(value(f('status'), 'اتخرج')).toBe('graduated');
    expect(value(f('status'), 'متخرج')).toBe('graduated');
    expect(value(f('status'), 'انسحب')).toBe('withdrawn');
    expect(value(teacherModel.fields['title']!, 'مستر')).toBe('mr');
    expect(value(teacherModel.fields['title']!, 'ميس')).toBe('ms');
    expect(value(paymentPlanModel.fields['type']!, 'الكورس كامل')).toBe('full_course');
    expect(value(paymentPlanModel.fields['type']!, 'الدورة كاملة')).toBe('full_course');
  });
  it('lists the allowed options when nothing matches', () => {
    const r = coerceCell(f('gender'), 'غير معروف');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('invalid_option');
      expect(r.message.ar).toContain('ذكر');
    }
  });
  it('splits tags on Arabic/latin separators and dedupes', () => {
    expect(splitTags('متفوق، أخوات; متفوق,VIP')).toEqual(['متفوق', 'أخوات', 'VIP']);
  });
  it('cleans names (spaces, tatweel) and enforces maxLen', () => {
    expect(value(f('nameAr'), '  محمــد   أحمد ')).toBe('محمد أحمد');
    expect(value(f('nameAr'), 'ا'.repeat(121))).toEqual({ error: 'too_long' });
  });
  it('treats blank cells as not provided', () => {
    expect(value(f('nameAr'), '   ')).toBeUndefined();
    expect(value(f('phone'), null)).toBeUndefined();
  });
  it('parses times in 24h, ص/م and Excel fractions', () => {
    expect(parseImportTime('16:30')).toBe('16:30');
    expect(parseImportTime('4:30 م')).toBe('16:30');
    expect(parseImportTime('١٢ ص')).toBe('00:00');
    expect(parseImportTime(0.6875)).toBe('16:30');
    expect(parseImportTime('25:00')).toBeNull();
  });
});
