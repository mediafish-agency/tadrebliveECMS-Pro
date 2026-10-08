/**
 * Arabic lint (docs/ARABIC-STYLE.md): every Arabic UI string is Egyptian Modern Standard Arabic. Scans the web
 * translation files (apps/web/public/i18n/**\/ar.json) and the CMS seed content (apps/api/src/cms/seed/**, C1) for
 * CLEAR violations only — lenient on purpose, so it never blocks correct text:
 *  - colloquial words of the style guide's table (whole words, with the usual proclitics و ف ب ل ك — except for the
 *    short ones that a proclitic makes correct MSA: «لدي», «بزي», «ودي»), leaving out the
 *    ones that are also correct MSA in context (حاجة «لا حاجة إلى», ممكن «غير ممكن», لازم «اللازم», دول «الدول»,
 *    يعني «وهذا يعني», خالص «ذهب خالص»);
 *  - the glossary's «Avoid» column where the word is never right (السنتر، الموبايل، الباسورد، الشيت…);
 *  - common hamza errors: a missing hamzat al-qatʿ (اضافة → إضافة) and a hamza on a hamzat al-waṣl (إستيراد → استيراد).
 * A string that must keep such a word goes in ALLOW with the reason (and a TODO when it should be fixed later).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');

/** Colloquial forms (style guide §1 table and the prefix rules) → the formal replacement shown in the report. */
const COLLOQUIAL: Record<string, string> = {
  'مش': 'ليس / لا / غير', 'ده': 'هذا', 'دي': 'هذه', 'اللي': 'الذي / التي', 'عايز': 'تريد', 'عايزة': 'تريد', 'لسه': 'لم … بعد / ما زال',
  'إيه': 'ما / ماذا', 'ايه': 'ما / ماذا', 'فين': 'أين', 'كده': 'هكذا', 'دلوقتي': 'الآن', 'النهارده': 'اليوم', 'بكرة': 'غدًا',
  'امبارح': 'أمس', 'تاني': 'آخر / ثانٍ', 'تانية': 'أخرى / ثانية', 'عشان': 'لكي / لأن', 'علشان': 'لكي / لأن', 'مفيش': 'لا يوجد',
  'خلاص': 'تم', 'برضه': 'أيضًا', 'برضو': 'أيضًا', 'كمان': 'أيضًا', 'إزاي': 'كيف', 'ازاي': 'كيف', 'زي': 'مثل', 'بتاع': 'الخاص بـ',
  'بتاعة': 'الخاصة بـ', 'هيتم': 'سيتم', 'هيكون': 'سيكون', 'هتكون': 'ستكون', 'بيتم': 'يتم', 'اتلغى': 'أُلغي', 'اتحفظ': 'تم الحفظ',
  'ياريت': 'نرجو', 'معلش': 'عذرًا',
};

/** Glossary «Avoid» column: words that are never the right term in the UI. */
const AVOID: Record<string, string> = {
  'السنتر': 'المركز', 'سنتر': 'مركز', 'الجوال': 'المحمول', 'الموبايل': 'المحمول', 'موبايل': 'محمول', 'الباسورد': 'كلمة المرور',
  'كلمة السر': 'كلمة المرور', 'الفلاتر': 'التصفية', 'الشيت': 'ورقة العمل', 'الكورس': 'الدورة', 'الكورسات': 'الدورات', 'اللينك': 'الرابط',
  'اللوجو': 'الشعار', 'السيرفر': 'الخادم', 'السيستم': 'النظام', 'الباركود': 'الرمز الشريطي', 'الكيوسك': 'جهاز الحضور الذاتي',
  'غايب': 'غائب', 'ميعاد': 'موعد', 'الإنستانس': 'الموقع التعليمي', 'الهوم ورك': 'الواجب', 'الامتحان': 'الاختبار',
};

/** Hamza errors: missing hamzat al-qatʿ, and a hamza written on a hamzat al-waṣl. */
const HAMZA: Record<string, string> = {
  'اضافة': 'إضافة', 'الاضافة': 'الإضافة', 'الغاء': 'إلغاء', 'الالغاء': 'الإلغاء', 'اعادة': 'إعادة', 'ارسال': 'إرسال', 'الارسال': 'الإرسال',
  'اعدادات': 'إعدادات', 'الاعدادات': 'الإعدادات', 'انشاء': 'إنشاء', 'اخرى': 'أخرى', 'الاسبوع': 'الأسبوع', 'اسبوع': 'أسبوع', 'اكثر': 'أكثر',
  'اقل': 'أقل', 'اول': 'أول', 'الاول': 'الأول', 'الى': 'إلى', 'اذا': 'إذا', 'ايضا': 'أيضًا', 'ايضًا': 'أيضًا', 'اسم المستخدم': 'اسم المستخدم',
  'إسم': 'اسم', 'الإسم': 'الاسم', 'إستيراد': 'استيراد', 'إستخدام': 'استخدام', 'إختيار': 'اختيار', 'إنتظار': 'انتظار', 'إشتراك': 'اشتراك',
  'إستعادة': 'استعادة', 'إنتهى': 'انتهى', 'إنتهت': 'انتهت', 'إستمرار': 'استمرار', 'إتصال': 'اتصال', 'الإتصال': 'الاتصال', 'إستخراج': 'استخراج',
};
delete HAMZA['اسم المستخدم']; // correct as written (hamzat al-waṣl): listed only to document that it is not an error

/** `<file>|<key path>|<word>` entries that are deliberately kept (reason; TODO when it should change). */
const ALLOW: Record<string, string> = {};

const AR_LETTER = '\\u0600-\\u06FF';
/**
 * Short colloquial words that a proclitic turns into correct MSA («لدي» I have, «بزي» in a uniform, «ودي» amicable,
 * «وده» his affection): matched only as bare words.
 */
const BARE = new Set(['مش', 'ده', 'دي', 'زي']);
/** The word alone, optionally after the proclitics و ف ب ل ك (one or two; none for BARE), never inside a longer word. */
const wordRe = (w: string) =>
  new RegExp(`(?<![${AR_LETTER}])${BARE.has(w) ? '' : '(?:[وفبلك]{0,2})'}${w.replace(/ /g, '\\s+')}(?![${AR_LETTER}])`, 'u');

const RULES: { kind: string; re: RegExp; word: string; fix: string }[] = [
  ...Object.entries(COLLOQUIAL).map(([word, fix]) => ({ kind: 'colloquial', re: wordRe(word), word, fix })),
  ...Object.entries(AVOID).map(([word, fix]) => ({ kind: 'glossary', re: wordRe(word), word, fix })),
  ...Object.entries(HAMZA).map(([word, fix]) => ({ kind: 'hamza', re: wordRe(word), word, fix })),
];

function files(dir: string, keep: (name: string) => boolean): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries.flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p, keep) : keep(name) ? [p] : [];
  });
}

/** [key path, text] of every string in a JSON document. */
function strings(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => strings(v, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
  return [];
}

/** Arabic string literals of a TS / JSON seed file, with their line numbers as the path. */
function seedStrings(file: string): [string, string][] {
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.json')) return strings(JSON.parse(text));
  const out: [string, string][] = [];
  text.split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // comments may quote what not to write
    for (const m of line.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)) if (new RegExp(`[${AR_LETTER}]`, 'u').test(m[2]!)) out.push([`line ${i + 1}`, m[2]!]);
  });
  return out;
}

export function lintArabic(text: string): { kind: string; word: string; fix: string }[] {
  return RULES.filter((r) => r.re.test(text)).map(({ kind, word, fix }) => ({ kind, word, fix }));
}

describe('Arabic lint (docs/ARABIC-STYLE.md)', () => {
  it('flags clear violations and leaves correct MSA alone', () => {
    expect(lintArabic('مش متاح دلوقتي').map((f) => f.word)).toEqual(['مش', 'دلوقتي']);
    expect(lintArabic('اكتب رقم الموبايل')).toEqual([expect.objectContaining({ kind: 'glossary', word: 'الموبايل' })]);
    expect(lintArabic('بالموبايل').map((f) => f.word)).toEqual(['الموبايل']); // a proclitic does not hide it
    expect(lintArabic('تمت اضافة الطالب').map((f) => f.word)).toEqual(['اضافة']);
    expect(lintArabic('إستيراد ملف إكسل').map((f) => f.word)).toEqual(['إستيراد']);
    expect(lintArabic('الخدمة دي مش متاحة').map((f) => f.word)).toEqual(['مش', 'دي']); // bare short words still count
    for (const ok of [
      'تمت إضافة الطالب', 'استيراد ملف إكسل', 'لا حاجة إلى ذلك', 'غير ممكن', 'الحد الأدنى اللازم', 'الدول العربية', 'مستمر', 'دينار',
      'هيئة', 'زيارة', 'كمانجة', 'وهذا يعني أن', 'الزي المدرسي', 'اسم المستخدم', 'إنشاء مركز', 'أول مرة', 'تواصل معنا', 'ابدأ تجربتك المجانية', 'اشتراك المركز',
      'ليس لدي حساب', 'لدي حساب بالفعل', 'بزي موحد', 'بشكل ودي', 'وده لنا',
    ]) {
      expect(lintArabic(ok), ok).toEqual([]);
    }
  });

  it('every Arabic translation file and the CMS seed are clean', () => {
    const i18n = files(join(ROOT, 'apps/web/public/i18n'), (n) => n === 'ar.json');
    expect(i18n.length).toBeGreaterThan(10); // the scan really finds the files
    const seed = files(join(ROOT, 'apps/api/src/cms/seed'), (n) => /\.(ts|json)$/.test(n));
    const findings: string[] = [];
    for (const file of [...i18n, ...seed]) {
      const rel = relative(ROOT, file);
      const list = file.endsWith('ar.json') ? strings(JSON.parse(readFileSync(file, 'utf8'))) : seedStrings(file);
      for (const [path, text] of list) {
        for (const f of lintArabic(text)) {
          if (`${rel}|${path}|${f.word}` in ALLOW) continue;
          findings.push(`${rel} ${path}: «${f.word}» (${f.kind}) → «${f.fix}»`);
        }
      }
    }
    expect(findings).toEqual([]);
  });
});
