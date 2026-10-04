import type { ModelDef } from '../model.js';
import { ACTIVE_FIELD, opt } from './common.js';

export const gradeModel: ModelDef = {
  name: 'grade', table: 'grades', scope: 'tenant', icon: 'graduation-cap',
  label: { one: { ar: 'صف دراسي', en: 'Grade' }, many: { ar: 'الصفوف الدراسية', en: 'Grades' } },
  rec: 'nameAr', order: 'sequence asc', archivable: true, importable: true, exportable: true,
  upsertKeys: [['nameAr']],
  fields: {
    nameAr: { type: 'char', label: { ar: 'الاسم', en: 'Name (AR)' }, required: true, search: true, sort: true, list: true, imp: true, exp: true, aliases: ['الصف', 'الاسم'] },
    shortAr: { type: 'char', label: { ar: 'الاسم المختصر', en: 'Short name' }, search: true, list: true, imp: true, exp: true },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزي', en: 'Name (EN)' }, search: true, list: 'optional', imp: true, exp: true },
    stage: {
      type: 'selection', label: { ar: 'المرحلة', en: 'Stage' }, required: true, filter: true, groupBy: true, list: true, imp: true, exp: true,
      // a school stage is a category, not a state: no status colour
      options: [
        opt('kg', 'رياض أطفال', 'Kindergarten', undefined, ['حضانة', 'kg']),
        opt('primary', 'ابتدائي', 'Primary', undefined, ['الابتدائية', 'ابتدائية']),
        opt('preparatory', 'إعدادي', 'Preparatory', undefined, ['الاعدادية', 'اعدادي']),
        opt('secondary', 'ثانوي', 'Secondary', undefined, ['الثانوية', 'ثانوي']),
        opt('university', 'جامعي', 'University'),
        opt('other', 'أخرى', 'Other'),
      ],
    },
    level: { type: 'int', label: { ar: 'السنة', en: 'Level' }, sort: true, imp: true, exp: true },
    sequence: { type: 'int', label: { ar: 'الترتيب', en: 'Sequence' }, sort: true, default: 10 },
    active: ACTIVE_FIELD,
  },
  filters: [{ key: 'archived', group: 'archive', label: { ar: 'المؤرشف', en: 'Archived' }, domain: ['active', '=', false] }],
};

export const subjectModel: ModelDef = {
  name: 'subject', table: 'subjects', scope: 'tenant', icon: 'book-open',
  label: { one: { ar: 'مادة', en: 'Subject' }, many: { ar: 'المواد', en: 'Subjects' } },
  rec: 'nameAr', order: 'nameAr asc', archivable: true, importable: true, exportable: true,
  upsertKeys: [['code'], ['nameAr']],
  fields: {
    code: { type: 'char', label: { ar: 'الكود', en: 'Code' }, search: true, sort: true, list: true, imp: true, exp: true },
    nameAr: { type: 'char', label: { ar: 'اسم المادة', en: 'Name (AR)' }, required: true, search: true, sort: true, list: true, imp: true, exp: true, aliases: ['المادة', 'الاسم'] },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزي', en: 'Name (EN)' }, search: true, list: true, imp: true, exp: true },
    color: { type: 'char', label: { ar: 'اللون', en: 'Color' }, widget: 'color' },
    active: ACTIVE_FIELD,
  },
};

export const teacherModel: ModelDef = {
  name: 'teacher', table: 'teachers', scope: 'tenant', icon: 'book-user',
  label: { one: { ar: 'مدرس', en: 'Teacher' }, many: { ar: 'المدرسين', en: 'Teachers' } },
  rec: 'nameAr', order: 'nameAr asc', archivable: true, searchText: true, importable: true, exportable: true,
  upsertKeys: [['code'], ['phone']],
  fields: {
    code: { type: 'char', label: { ar: 'الكود', en: 'Code' }, search: true, sort: true, list: true, imp: true, exp: true },
    title: {
      type: 'selection', label: { ar: 'اللقب', en: 'Title' }, list: true, imp: true, exp: true,
      options: [opt('mr', 'مستر', 'Mr.', undefined, ['أستاذ', 'استاذ', 'mr']), opt('ms', 'ميس', 'Ms.', undefined, ['أستاذة', 'ms', 'miss']), opt('dr', 'دكتور', 'Dr.', undefined, ['د', 'د.']), opt('none', 'بدون', 'None')],
    },
    nameAr: { type: 'char', label: { ar: 'اسم المدرس', en: 'Name (AR)' }, required: true, search: true, sort: true, list: true, imp: true, exp: true, aliases: ['المدرس', 'الاسم'] },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزي', en: 'Name (EN)' }, search: true, list: 'optional', imp: true, exp: true },
    phone: { type: 'phone', label: { ar: 'الموبايل', en: 'Mobile' }, validator: 'egMobile', search: true, list: true, imp: true, exp: true, aliases: ['موبايل', 'رقم الموبايل', 'التليفون'] },
    whatsapp: { type: 'phone', label: { ar: 'واتساب', en: 'WhatsApp' }, validator: 'egMobile', imp: true, exp: true },
    shareType: {
      type: 'selection', label: { ar: 'نوع النسبة', en: 'Share type' }, filter: true, groupBy: true, imp: true, exp: true,
      options: [opt('percent', 'نسبة من التحصيل', 'Percent of collection'), opt('per_session', 'بالحصة', 'Per session'), opt('monthly', 'شهري ثابت', 'Fixed monthly'), opt('none', 'بدون', 'None')],
    },
    shareValue: { type: 'decimal', label: { ar: 'قيمة النسبة', en: 'Share value' }, imp: true, exp: true },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, widget: 'textarea', imp: true, exp: true },
    active: ACTIVE_FIELD,
  },
  filters: [{ key: 'archived', group: 'archive', label: { ar: 'المؤرشف', en: 'Archived' }, domain: ['active', '=', false] }],
};

export const roomModel: ModelDef = {
  name: 'room', table: 'rooms', scope: 'tenant', icon: 'door-open',
  label: { one: { ar: 'قاعة', en: 'Room' }, many: { ar: 'القاعات', en: 'Rooms' } },
  rec: 'name', order: 'name asc', archivable: true, importable: true, exportable: true,
  upsertKeys: [['name']],
  fields: {
    name: { type: 'char', label: { ar: 'اسم القاعة', en: 'Name' }, required: true, search: true, sort: true, list: true, imp: true, exp: true, aliases: ['القاعة'] },
    capacity: { type: 'int', label: { ar: 'السعة', en: 'Capacity' }, sort: true, list: true, imp: true, exp: true, min: 0 },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, widget: 'textarea', imp: true, exp: true },
    active: ACTIVE_FIELD,
  },
};
