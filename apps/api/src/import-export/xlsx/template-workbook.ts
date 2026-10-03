import ExcelJS from 'exceljs';
import type { FieldDef, L, Lang, ModelDef } from '@ecms/shared';
import { getModelDef, IMPORT_LIMITS, tr } from '@ecms/shared';
import { columnLetter } from '../parse/cell.js';
import { HEADER_FILL, HEADER_FONT, REQUIRED_FILL, safeSheetName, sheetViews, workbookBuffer } from './styles.js';

/** Importable fields offered in a blank template (readonly ones such as generated codes are skipped). */
export function templateFields(model: ModelDef): [string, FieldDef][] {
  return Object.entries(model.fields).filter(([, f]) => f.imp && !f.readonly && !f.sql);
}

export const isRequiredForImport = (f: FieldDef): boolean => !!f.required && f.default === undefined;

const LISTS_SHEET = 'lists';
const VALIDATED_ROWS = IMPORT_LIMITS.maxRows + 1;
const BOOL_LABELS: Record<Lang, [string, string]> = { ar: ['نعم', 'لا'], en: ['Yes', 'No'] };

const EXAMPLES: Record<string, L> = {
  nameAr: { ar: 'محمد أحمد محمود علي', en: 'محمد أحمد محمود علي' },
  nameEn: { ar: 'Mohamed Ahmed Mahmoud', en: 'Mohamed Ahmed Mahmoud' },
  guardianName: { ar: 'أحمد محمود علي', en: 'أحمد محمود علي' },
  schoolName: { ar: 'مدرسة الشهيد أحمد زويل الثانوية', en: 'Ahmed Zewail Secondary School' },
  area: { ar: 'مدينة نصر', en: 'Nasr City' },
  address: { ar: '12 شارع عباس العقاد', en: '12 Abbas El Akkad St.' },
  name: { ar: 'فيزياء تالتة ثانوي - سبت وتلات', en: 'Physics S3 - Sat/Tue' },
  tags: { ar: 'متفوق، أخوات', en: 'top, siblings' },
};
const PHONE_EXAMPLES: Record<string, string> = { phone: '01012345678', whatsapp: '01112345678', guardianPhone: '01223456789' };

const TYPE_HINT: Partial<Record<FieldDef['type'], L>> = {
  char: { ar: 'نص', en: 'Text' },
  text: { ar: 'نص طويل', en: 'Long text' },
  int: { ar: 'رقم صحيح', en: 'Whole number' },
  money: { ar: 'مبلغ بالجنيه — أرقام بس (ممكن تكتب ج.م)', en: 'Amount in EGP — digits only' },
  decimal: { ar: 'رقم', en: 'Number' },
  bool: { ar: 'نعم / لا', en: 'Yes / No' },
  date: { ar: 'تاريخ: يوم/شهر/سنة زي 25/09/2010', en: 'Date: day/month/year e.g. 25/09/2010' },
  time: { ar: 'وقت زي 16:30 أو 4:30 م', en: 'Time e.g. 16:30' },
  phone: { ar: 'موبايل مصري 11 رقم (010/011/012/015) — ممكن بـ +20', en: 'Egyptian mobile, 11 digits (010/011/012/015)' },
  nid: { ar: '14 رقم — تاريخ الميلاد والنوع والمحافظة بيتملوا منه لوحدهم', en: '14 digits — birth date, gender and governorate are filled from it' },
  tags: { ar: 'كذا قيمة بينهم فاصلة (،)', en: 'Several values separated by commas' },
  email: { ar: 'إيميل', en: 'Email' },
};

function exampleFor(key: string, f: FieldDef, lang: Lang, list: string[] | undefined): string | number {
  if (EXAMPLES[key]) return tr(EXAMPLES[key], lang);
  switch (f.type) {
    case 'phone':
      return PHONE_EXAMPLES[key] ?? '01012345678';
    case 'nid':
      return '30805011234567';
    case 'date':
      return key === 'birthdate' ? '01/05/2008' : '01/09/2026';
    case 'time':
      return '16:00';
    case 'int':
      return f.min != null && f.min > 1 ? f.min : 30;
    case 'money':
      return 300;
    case 'decimal':
      return 10;
    case 'bool':
      return BOOL_LABELS[lang][0];
    case 'email':
      return 'name@example.com';
    case 'selection':
    case 'many2one':
      return list?.[0] ?? '';
    default:
      return lang === 'ar' ? 'مثال' : 'Example';
  }
}

function allowedHint(f: FieldDef, lang: Lang): string {
  if (f.type === 'selection') return (f.options ?? []).map((o) => tr(o.label, lang)).join(lang === 'ar' ? '، ' : ', ');
  if (f.type === 'many2one' && f.relation) {
    const target = getModelDef(f.relation.model);
    const keys = (f.relation.importKeys.length ? f.relation.importKeys : [f.relation.display]).map((k) => tr(target?.fields[k]?.label, lang) || k);
    const name = target ? tr(target.label.one, lang) : f.relation.model;
    return lang === 'ar'
      ? `لازم ${name} يكون متسجل في السيستم — اكتب ${keys.join(' أو ')}`
      : `The ${name} must already exist — use its ${keys.join(' or ')}`;
  }
  return tr(TYPE_HINT[f.type], lang);
}

/**
 * Blank import template: headers = field labels in `lang` (required ones marked *), a grey example
 * row, dropdowns for selection/bool/many2one columns from a hidden `lists` sheet, and an
 * instructions sheet. `relationValues` holds existing display names per many2one field.
 */
export async function buildTemplateWorkbook(model: ModelDef, lang: Lang, relationValues: Map<string, string[]>): Promise<Buffer> {
  const fields = templateFields(model);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ECMS Pro';
  const ws = wb.addWorksheet(safeSheetName(tr(model.label.many, lang)), { views: sheetViews(lang) });
  const instructions = wb.addWorksheet(lang === 'ar' ? 'تعليمات' : 'Instructions', { views: [{ rightToLeft: lang === 'ar' }] });
  const lists = wb.addWorksheet(LISTS_SHEET, { state: 'hidden' });

  const listsByField = new Map<string, string[]>();
  for (const [key, f] of fields) {
    if (f.type === 'selection') listsByField.set(key, (f.options ?? []).map((o) => tr(o.label, lang)));
    else if (f.type === 'bool') listsByField.set(key, [...BOOL_LABELS[lang]]);
    else if (f.type === 'many2one' && relationValues.get(key)?.length) listsByField.set(key, relationValues.get(key)!);
  }

  // header + example row
  ws.columns = fields.map(([, f]) => ({ width: Math.max(tr(f.label, lang).length + 6, 16) }));
  const header = ws.addRow(fields.map(([, f]) => `${tr(f.label, lang)}${isRequiredForImport(f) ? ' *' : ''}`));
  header.font = HEADER_FONT;
  header.height = 22;
  fields.forEach(([, f], i) => (header.getCell(i + 1).fill = isRequiredForImport(f) ? REQUIRED_FILL : HEADER_FILL));
  const example = ws.addRow(fields.map(([key, f]) => exampleFor(key, f, lang, listsByField.get(key))));
  example.font = { italic: true, color: { argb: 'FF808080' } };
  ws.getCell('A2').note = lang === 'ar' ? 'ده صف مثال — امسحه قبل ما ترفع الملف' : 'Example row — delete it before uploading';

  // text format for phone / national ID columns keeps leading zeros
  fields.forEach(([, f], i) => {
    if (f.type === 'phone' || f.type === 'nid') ws.getColumn(i + 1).numFmt = '@';
  });

  // dropdowns
  let listCol = 0;
  fields.forEach(([key], i) => {
    const values = listsByField.get(key);
    if (!values?.length) return;
    const letter = columnLetter(listCol++);
    values.forEach((v, r) => (lists.getCell(`${letter}${r + 1}`).value = v));
    const target = columnLetter(i);
    const dv: ExcelJS.DataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`${LISTS_SHEET}!$${letter}$1:$${letter}$${values.length}`],
      showErrorMessage: true,
      errorStyle: 'warning',
      errorTitle: lang === 'ar' ? 'قيمة مش في القائمة' : 'Not in the list',
      error: lang === 'ar' ? 'اختار من القائمة لو سمحت' : 'Please pick a value from the list',
    };
    (ws as unknown as { dataValidations: { add(range: string, v: ExcelJS.DataValidation): void } }).dataValidations.add(`${target}2:${target}${VALIDATED_ROWS}`, dv);
  });

  // instructions
  instructions.columns = [{ width: 28 }, { width: 10 }, { width: 80 }];
  const notes = lang === 'ar'
    ? [
      `استيراد ${tr(model.label.many, lang)} — إزاي تملى الملف`,
      '• امسح صف المثال (الصف الرمادي) قبل ما ترفع الملف.',
      '• الأعمدة اللي عليها * لازم تتملى لكل صف.',
      '• ممكن تغيّر ترتيب الأعمدة أو تشيل اللي مش محتاجه — هنربطها تاني وقت الرفع.',
      `• أقصى عدد ${IMPORT_LIMITS.maxRows} صف في الملف الواحد.`,
    ]
    : [
      `Importing ${tr(model.label.many, lang)} — how to fill this file`,
      '• Delete the grey example row before uploading.',
      '• Columns marked * are required for every row.',
      '• You may reorder or remove columns — they are mapped again on upload.',
      `• At most ${IMPORT_LIMITS.maxRows} rows per file.`,
    ];
  notes.forEach((n, i) => {
    const r = instructions.addRow([n]);
    if (i === 0) r.font = { bold: true, size: 13 };
  });
  instructions.addRow([]);
  const ih = instructions.addRow(lang === 'ar' ? ['العمود', 'مطلوب؟', 'الشكل / القيم المسموحة'] : ['Column', 'Required?', 'Format / allowed values']);
  ih.font = HEADER_FONT;
  ih.eachCell((c) => (c.fill = HEADER_FILL));
  for (const [, f] of fields) {
    const yes = lang === 'ar' ? 'أيوه' : 'Yes';
    instructions.addRow([tr(f.label, lang), isRequiredForImport(f) ? yes : '', allowedHint(f, lang)]).alignment = { wrapText: true, vertical: 'top' };
  }
  return workbookBuffer(wb);
}
