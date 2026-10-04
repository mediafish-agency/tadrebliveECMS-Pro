import type { ImportRowError, L } from '@ecms/shared';
import { IMPORT_LIMITS } from '@ecms/shared';
import { apiError } from '../core/http/errors.js';

/**
 * Row-level error catalog. Arabic copy is Egyptian colloquial (the people fixing the file are
 * secretaries at the center), English is plain.
 */
export const rowMsg = {
  required: (label: L): L => ({ ar: `«${label.ar}» مطلوب ومينفعش يبقى فاضي`, en: `${label.en} is required` }),
  invalidMobile: (): L => ({
    ar: 'رقم الموبايل مش صحيح — لازم 11 رقم ويبدأ بـ 010/011/012/015',
    en: 'Invalid mobile number — must be 11 digits starting with 010/011/012/015',
  }),
  invalidPhone: (): L => ({
    ar: 'رقم التليفون مش صحيح — اكتب موبايل 11 رقم أو أرضي بكود المحافظة',
    en: 'Invalid phone number — use an 11-digit mobile or a landline with its area code',
  }),
  invalidNid: (): L => ({
    ar: 'الرقم القومي مش صحيح — لازم 14 رقم ويبدأ بـ 2 أو 3 وتاريخ الميلاد اللي فيه يكون صح',
    en: 'Invalid national ID — 14 digits starting with 2 or 3 with a valid birth date',
  }),
  invalidDate: (): L => ({ ar: 'التاريخ مش مفهوم — اكتبه كده 25/09/2010', en: 'Unrecognized date — use 25/09/2010' }),
  invalidTime: (): L => ({ ar: 'الوقت مش مفهوم — اكتبه كده 16:30', en: 'Unrecognized time — use 16:30' }),
  invalidInt: (): L => ({ ar: 'لازم يكون رقم صحيح من غير كسور', en: 'Must be a whole number' }),
  invalidNumber: (): L => ({ ar: 'لازم يكون رقم', en: 'Must be a number' }),
  invalidMoney: (): L => ({ ar: 'المبلغ مش مفهوم — اكتبه أرقام بس زي 350', en: 'Unrecognized amount — use digits like 350' }),
  invalidBool: (): L => ({ ar: 'اكتب نعم أو لا', en: 'Use yes or no' }),
  invalidEmail: (): L => ({ ar: 'الإيميل مش صحيح', en: 'Invalid email address' }),
  invalidJson: (): L => ({ ar: 'القيمة دي مش مفهومة', en: 'Invalid value' }),
  invalidOption: (value: string, allowed: L[]): L => ({
    ar: `«${value}» مش من الاختيارات المتاحة: ${allowed.map((a) => a.ar).join('، ')}`,
    en: `"${value}" is not an allowed value: ${allowed.map((a) => a.en).join(', ')}`,
  }),
  tooLong: (max: number): L => ({ ar: `النص أطول من المسموح (${max} حرف بالكتير)`, en: `Too long (max ${max} characters)` }),
  belowMin: (min: number): L => ({ ar: `القيمة لازم تكون ${min} أو أكتر`, en: `Must be at least ${min}` }),
  aboveMax: (max: number): L => ({ ar: `القيمة لازم تكون ${max} أو أقل`, en: `Must be at most ${max}` }),
  relationNotFound: (label: L, value: string): L => ({
    ar: `مش لاقيين «${label.ar}» بالقيمة دي: «${value}» — اتأكد من الكتابة أو ضيفه الأول`,
    en: `No ${label.en} matches "${value}" — check the spelling or create it first`,
  }),
  ambiguousRelation: (label: L, value: string): L => ({
    ar: `فيه أكتر من «${label.ar}» بنفس القيمة «${value}» — استخدم الكود بدل الاسم`,
    en: `More than one ${label.en} matches "${value}" — use the code instead`,
  }),
  duplicateInFile: (firstRow: number): L => ({
    ar: `الصف ده متكرر في الملف — نفس البيانات موجودة في صف ${firstRow}`,
    en: `Duplicate of row ${firstRow} in this file`,
  }),
  alreadyExists: (): L => ({ ar: 'السجل ده موجود قبل كده في السيستم', en: 'This record already exists' }),
  uniqueViolation: (): L => ({ ar: 'القيمة دي متسجلة لسجل تاني قبل كده', en: 'This value is already used by another record' }),
  dbError: (detail: string): L => ({ ar: `حصلت مشكلة وإحنا بنحفظ الصف ده (${detail})`, en: `Could not save this row (${detail})` }),
} as const;

export function rowError(row: number, code: string, message: L, extra: Partial<Pick<ImportRowError, 'column' | 'field' | 'value'>> = {}): ImportRowError {
  return { row, code, message, ...extra };
}

/** Request-level (HTTP) errors of the import flow. */
export const importHttpError = {
  notImportable: (model: string) =>
    apiError(404, 'model_not_importable', { ar: 'الشاشة دي مفيهاش استيراد', en: 'This model cannot be imported' }, { model }),
  fileRequired: () => apiError(422, 'file_required', { ar: 'اختار ملف الأول', en: 'Please choose a file' }),
  unsupportedFile: () =>
    apiError(422, 'unsupported_file', {
      ar: 'الملف لازم يكون Excel (.xlsx) أو CSV — لو ملفك .xls افتحه في Excel واحفظه xlsx',
      en: 'The file must be Excel (.xlsx) or CSV — re-save .xls files as .xlsx',
    }),
  unreadableFile: () =>
    apiError(422, 'unreadable_file', { ar: 'مش قادرين نقرا الملف ده — اتأكد إنه مش تالف ومش محمي بباسورد', en: 'The file could not be read — make sure it is not corrupted or password-protected' }),
  fileTooLarge: () =>
    apiError(413, 'file_too_large', {
      ar: `الملف كبير أوي — أقصى حجم ${IMPORT_LIMITS.maxBytes / 1024 / 1024} ميجا. قسّمه على كذا ملف`,
      en: `File too large — max ${IMPORT_LIMITS.maxBytes / 1024 / 1024} MB. Split it into several files`,
    }),
  /** Raised while reading, as soon as data row maxRows + 1 shows up (the file is not read to the end). */
  tooManyRows: () =>
    apiError(422, 'too_many_rows', {
      ar: `الملف فيه أكتر من ${IMPORT_LIMITS.maxRows} صف — ده أقصى عدد في المرة. قسّمه على كذا ملف`,
      en: `The file has more than ${IMPORT_LIMITS.maxRows} rows — the limit per import. Split it into several files`,
    }, { max: IMPORT_LIMITS.maxRows }),
  /** Too much to read: a zip that inflates past the limits, or a sheet full of empty formatted rows/cells. */
  fileTooComplex: () =>
    apiError(422, 'file_too_complex', {
      ar: 'الملف فيه بيانات أو تنسيقات أكتر من المسموح (ممكن صفوف أو أعمدة فاضية متنسّقة) — انسخ البيانات بس في ملف جديد وارفعه',
      en: 'The file holds more data or formatting than an import allows (possibly empty formatted rows or columns) — copy just the data into a new file and upload that',
    }),
  tooManyColumns: (cols: number) =>
    apiError(422, 'too_many_columns', {
      ar: `الملف فيه ${cols} عمود — أقصى عدد ${IMPORT_LIMITS.maxColumns} عمود`,
      en: `The file has ${cols} columns — the limit is ${IMPORT_LIMITS.maxColumns}`,
    }, { columns: cols, max: IMPORT_LIMITS.maxColumns }),
  sheetNotFound: (sheet: string) =>
    apiError(422, 'sheet_not_found', { ar: `مفيش شيت اسمه «${sheet}» في الملف`, en: `Sheet "${sheet}" not found` }),
  emptySheet: () =>
    apiError(422, 'empty_sheet', { ar: 'مفيش بيانات تحت صف العناوين — اتأكد من الشيت ورقم صف العناوين', en: 'No data rows under the header row — check the sheet and header row' }),
  jobNotFound: () =>
    apiError(404, 'import_job_not_found', { ar: 'عملية الاستيراد دي انتهت أو مش موجودة — ارفع الملف تاني', en: 'Import job expired or not found — upload the file again' }),
  jobBusy: () => apiError(409, 'import_job_busy', { ar: 'الاستيراد ده شغال دلوقتي — استنى لما يخلص', en: 'This import is already running' }),
  serverBusy: () =>
    apiError(429, 'import_busy', { ar: 'فيه عمليات استيراد تانية شغالة دلوقتي — جرّب كمان دقيقة', en: 'Other imports are running — try again in a minute' }),
  alreadyCommitted: () => apiError(409, 'import_already_committed', { ar: 'الملف ده اتسجل قبل كده', en: 'This import was already committed' }),
  badMapping: (ar: string, en: string, details?: Record<string, unknown>) => apiError(422, 'invalid_mapping', { ar, en }, details),
  noErrors: () => apiError(404, 'no_import_errors', { ar: 'مفيش أخطاء في الملف ده', en: 'This import has no errors' }),
};
