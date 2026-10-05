import type { ImportRowError, L } from '@ecms/shared';
import { IMPORT_LIMITS } from '@ecms/shared';
import { apiError } from '../core/http/errors.js';

/**
 * Row-level error catalog. Arabic copy is formal Arabic in plain, short words (docs/ARABIC-STYLE.md; the people
 * fixing the file are secretaries at the center), English is plain.
 */
export const rowMsg = {
  required: (label: L): L => ({ ar: `الحقل «${label.ar}» مطلوب، ولا يمكن تركه فارغًا`, en: `${label.en} is required` }),
  invalidMobile: (): L => ({
    ar: 'رقم المحمول غير صحيح — يجب أن يتكون من 11 رقمًا ويبدأ بـ 010/011/012/015',
    en: 'Invalid mobile number — must be 11 digits starting with 010/011/012/015',
  }),
  invalidPhone: (): L => ({
    ar: 'رقم الهاتف غير صحيح — اكتب رقم محمول من 11 رقمًا، أو رقمًا أرضيًا مسبوقًا برمز المحافظة',
    en: 'Invalid phone number — use an 11-digit mobile or a landline with its area code',
  }),
  invalidNid: (): L => ({
    ar: 'الرقم القومي غير صحيح — يجب أن يتكون من 14 رقمًا ويبدأ بـ 2 أو 3، وأن يتضمن تاريخ ميلاد صحيحًا',
    en: 'Invalid national ID — 14 digits starting with 2 or 3 with a valid birth date',
  }),
  invalidDate: (): L => ({ ar: 'تعذّرت قراءة التاريخ — اكتبه بهذا الشكل: 25/09/2010', en: 'Unrecognized date — use 25/09/2010' }),
  invalidTime: (): L => ({ ar: 'تعذّرت قراءة الوقت — اكتبه بهذا الشكل: 16:30', en: 'Unrecognized time — use 16:30' }),
  invalidInt: (): L => ({ ar: 'يجب أن تكون القيمة عددًا صحيحًا بدون كسور', en: 'Must be a whole number' }),
  invalidNumber: (): L => ({ ar: 'يجب أن تكون القيمة رقمًا', en: 'Must be a number' }),
  invalidMoney: (): L => ({ ar: 'تعذّرت قراءة المبلغ — اكتبه بالأرقام فقط، مثل 350', en: 'Unrecognized amount — use digits like 350' }),
  invalidBool: (): L => ({ ar: 'اكتب نعم أو لا', en: 'Use yes or no' }),
  invalidEmail: (): L => ({ ar: 'البريد الإلكتروني غير صحيح', en: 'Invalid email address' }),
  invalidJson: (): L => ({ ar: 'تعذّرت قراءة هذه القيمة', en: 'Invalid value' }),
  invalidOption: (value: string, allowed: L[]): L => ({
    ar: `القيمة «${value}» ليست من القيم المتاحة: ${allowed.map((a) => a.ar).join('، ')}`,
    en: `"${value}" is not an allowed value: ${allowed.map((a) => a.en).join(', ')}`,
  }),
  tooLong: (max: number): L => ({ ar: `النص أطول من المسموح به (الحد الأقصى لعدد الأحرف: ${max})`, en: `Too long (max ${max} characters)` }),
  belowMin: (min: number): L => ({ ar: `يجب أن تكون القيمة ${min} أو أكثر`, en: `Must be at least ${min}` }),
  aboveMax: (max: number): L => ({ ar: `يجب أن تكون القيمة ${max} أو أقل`, en: `Must be at most ${max}` }),
  relationNotFound: (label: L, value: string): L => ({
    ar: `لا توجد القيمة «${value}» في «${label.ar}» — تأكد من الكتابة، أو أضف هذه القيمة أولًا`,
    en: `No ${label.en} matches "${value}" — check the spelling or create it first`,
  }),
  ambiguousRelation: (label: L, value: string): L => ({
    ar: `القيمة «${value}» تطابق أكثر من سجل في «${label.ar}» — استخدم الكود بدلًا من الاسم`,
    en: `More than one ${label.en} matches "${value}" — use the code instead`,
  }),
  duplicateInFile: (firstRow: number): L => ({
    ar: `هذا الصف مكرر في الملف — البيانات نفسها موجودة في الصف ${firstRow}`,
    en: `Duplicate of row ${firstRow} in this file`,
  }),
  alreadyExists: (): L => ({ ar: 'هذا السجل موجود بالفعل في النظام', en: 'This record already exists' }),
  uniqueViolation: (): L => ({ ar: 'هذه القيمة مسجلة بالفعل لسجل آخر', en: 'This value is already used by another record' }),
  dbError: (detail: string): L => ({ ar: `تعذّر حفظ هذا الصف (${detail})`, en: `Could not save this row (${detail})` }),
} as const;

export function rowError(row: number, code: string, message: L, extra: Partial<Pick<ImportRowError, 'column' | 'field' | 'value'>> = {}): ImportRowError {
  return { row, code, message, ...extra };
}

/** Request-level (HTTP) errors of the import flow. */
export const importHttpError = {
  notImportable: (model: string) =>
    apiError(404, 'model_not_importable', { ar: 'الاستيراد غير متاح في هذه الشاشة', en: 'This model cannot be imported' }, { model }),
  fileRequired: () => apiError(422, 'file_required', { ar: 'اختر ملفًا أولًا', en: 'Please choose a file' }),
  unsupportedFile: () =>
    apiError(422, 'unsupported_file', {
      ar: 'يجب أن يكون الملف بصيغة إكسل (.xlsx) أو CSV — إذا كان ملفك بصيغة .xls فافتحه في إكسل واحفظه بصيغة .xlsx',
      en: 'The file must be Excel (.xlsx) or CSV — re-save .xls files as .xlsx',
    }),
  unreadableFile: () =>
    apiError(422, 'unreadable_file', { ar: 'تعذّرت قراءة الملف — تأكد أنه غير تالف وغير محمي بكلمة مرور', en: 'The file could not be read — make sure it is not corrupted or password-protected' }),
  fileTooLarge: () =>
    apiError(413, 'file_too_large', {
      ar: `حجم الملف أكبر من المسموح به — الحد الأقصى ${IMPORT_LIMITS.maxBytes / 1024 / 1024} ميجابايت. قسّمه على عدة ملفات`,
      en: `File too large — max ${IMPORT_LIMITS.maxBytes / 1024 / 1024} MB. Split it into several files`,
    }),
  /** Raised while reading, as soon as data row maxRows + 1 shows up (the file is not read to the end). */
  tooManyRows: () =>
    apiError(422, 'too_many_rows', {
      ar: `عدد صفوف الملف أكبر من الحد الأقصى في المرة الواحدة (${IMPORT_LIMITS.maxRows}). قسّمه على عدة ملفات`,
      en: `The file has more than ${IMPORT_LIMITS.maxRows} rows — the limit per import. Split it into several files`,
    }, { max: IMPORT_LIMITS.maxRows }),
  /** Too much to read: a zip that inflates past the limits, or a sheet full of empty formatted rows/cells. */
  fileTooComplex: () =>
    apiError(422, 'file_too_complex', {
      ar: 'يحتوي الملف على بيانات أو تنسيقات أكثر من المسموح به (ربما صفوف أو أعمدة فارغة منسّقة) — انسخ البيانات فقط إلى ملف جديد ثم ارفعه',
      en: 'The file holds more data or formatting than an import allows (possibly empty formatted rows or columns) — copy just the data into a new file and upload that',
    }),
  tooManyColumns: (cols: number) =>
    apiError(422, 'too_many_columns', {
      ar: `عدد أعمدة الملف ${cols}، والحد الأقصى ${IMPORT_LIMITS.maxColumns}`,
      en: `The file has ${cols} columns — the limit is ${IMPORT_LIMITS.maxColumns}`,
    }, { columns: cols, max: IMPORT_LIMITS.maxColumns }),
  sheetNotFound: (sheet: string) =>
    apiError(422, 'sheet_not_found', { ar: `لا توجد في الملف ورقة باسم «${sheet}»`, en: `Sheet "${sheet}" not found` }),
  emptySheet: () =>
    apiError(422, 'empty_sheet', { ar: 'لا توجد بيانات أسفل صف العناوين — تأكد من الورقة المختارة ومن رقم صف العناوين', en: 'No data rows under the header row — check the sheet and header row' }),
  jobNotFound: () =>
    apiError(404, 'import_job_not_found', { ar: 'انتهت صلاحية عملية الاستيراد هذه أو أنها غير موجودة — ارفع الملف مرة أخرى', en: 'Import job expired or not found — upload the file again' }),
  jobBusy: () => apiError(409, 'import_job_busy', { ar: 'عملية الاستيراد هذه قيد التنفيذ الآن — انتظر حتى تنتهي', en: 'This import is already running' }),
  serverBusy: () =>
    apiError(429, 'import_busy', { ar: 'توجد عمليات استيراد أخرى قيد التنفيذ الآن — حاول مرة أخرى بعد دقيقة', en: 'Other imports are running — try again in a minute' }),
  alreadyCommitted: () => apiError(409, 'import_already_committed', { ar: 'تم استيراد هذا الملف من قبل', en: 'This import was already committed' }),
  badMapping: (ar: string, en: string, details?: Record<string, unknown>) => apiError(422, 'invalid_mapping', { ar, en }, details),
  noErrors: () => apiError(404, 'no_import_errors', { ar: 'لا توجد أخطاء في هذا الملف', en: 'This import has no errors' }),
};
