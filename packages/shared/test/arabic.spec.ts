import { describe, expect, it } from 'vitest';
import { cleanName, escapeLike, normalizeArabic, normalizeHeader } from '../src/eg/arabic.js';
import { toArabicDigits, toLatinDigits } from '../src/eg/digits.js';

describe('normalizeArabic', () => {
  it.each([
    ['أحمد', 'احمد', 'hamza above alef'],
    ['إبراهيم', 'ابراهيم', 'hamza below alef'],
    ['آمنة', 'امنه', 'madda alef + taa marbuta'],
    ['ٱلقاهرة', 'القاهره', 'alef wasla'],
    ['مصطفى', 'مصطفي', 'alef maqsura → yaa'],
    ['فاطمة', 'فاطمه', 'taa marbuta → haa'],
    ['مؤمن', 'مومن', 'waw with hamza'],
    ['هانئ', 'هاني', 'yaa with hamza'],
    ['مُحَمَّد', 'محمد', 'tashkeel (damma, fatha, shadda)'],
    ['سَلْمَى', 'سلمي', 'sukun + alef maqsura'],
    ['كِتَابٌ', 'كتاب', 'kasra + tanween'],
    ['الرَّحْمٰن', 'الرحمن', 'superscript alef U+0670'],
    ['محـــمد', 'محمد', 'tatweel'],
    ['٠١٢٣٤٥٦٧٨٩', '0123456789', 'Arabic-Indic digits'],
    ['۰۱۲۳۴۵۶۷۸۹', '0123456789', 'Persian digits'],
    ['ST00012', 'st00012', 'Latin is lower-cased'],
    ['Mohamed ALI', 'mohamed ali', 'English names'],
    ['', '', 'empty'],
  ])('%s → %s (%s)', (input, expected) => {
    expect(normalizeArabic(input)).toBe(expected);
  });

  it.each([null, undefined])('%s → empty string', (input) => {
    expect(normalizeArabic(input)).toBe('');
  });

  it('makes spelling variants of the same name equal', () => {
    const variants = ['أسامة', 'اسامه', 'إسامة', 'أُسَامَة', 'اسـامة'];
    expect(new Set(variants.map(normalizeArabic))).toEqual(new Set(['اسامه']));
  });

  it('is idempotent', () => {
    const samples = ['أحمد مُحَمَّد إبراهيم', 'مَلَك عَلِيّ', 'هبة الله السيد', '٠١٠ ١٢٣٤ ٥٦٧٨'];
    for (const s of samples) expect(normalizeArabic(normalizeArabic(s))).toBe(normalizeArabic(s));
  });

  it('keeps spaces so multi-token search still works', () => {
    expect(normalizeArabic('عبد الرحمن  أحمد')).toBe('عبد الرحمن  احمد');
  });
});

describe('cleanName', () => {
  it('trims, collapses spaces and drops tatweel but keeps hamza', () => {
    expect(cleanName('  أحمـــد   محمد\tإبراهيم  ')).toBe('أحمد محمد إبراهيم');
  });
});

describe('normalizeHeader', () => {
  it('folds Arabic, strips punctuation and the leading «ال»', () => {
    expect(normalizeHeader('اسم الطالب')).toBe('اسم طالب');
    expect(normalizeHeader('موبايل ولي الأمر')).toBe('موبايل ولي امر');
    expect(normalizeHeader('رقم_الموبايل:')).toBe('رقم موبايل');
    expect(normalizeHeader('  Student Name ')).toBe('student name');
  });

  it('does not strip «ال» from short words', () => {
    expect(normalizeHeader('الف')).toBe('الف');
  });
});

describe('escapeLike', () => {
  it('escapes LIKE wildcards and the escape character', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
    expect(escapeLike('محمد')).toBe('محمد');
  });
});

describe('digits', () => {
  it('converts Arabic separators with the digits', () => {
    expect(toLatinDigits('١٬٢٥٠٫٥٠')).toBe('1,250.50');
  });

  it('round-trips Latin → Arabic-Indic → Latin', () => {
    expect(toArabicDigits('01012345678')).toBe('٠١٠١٢٣٤٥٦٧٨');
    expect(toLatinDigits(toArabicDigits('2026-10-03'))).toBe('2026-10-03');
  });
});
