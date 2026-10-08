import type { ModelDef } from '../model.js';
import { ACTIVE_FIELD, CREATED_AT, GOVERNORATE_OPTIONS, opt } from './common.js';

export const STUDENT_STATUS = [
  opt('active', 'مستمر', 'Active', 'ok', ['نشط', 'مستمر']),
  opt('suspended', 'موقوف', 'Suspended', 'warn', ['متوقف', 'موقوف']),
  opt('graduated', 'متخرج', 'Graduated', 'info', ['خريج', 'اتخرج']),
  opt('withdrawn', 'منسحب', 'Withdrawn', 'muted', ['انسحب']),
];

export const studentModel: ModelDef = {
  name: 'student', table: 'students', scope: 'tenant', icon: 'graduation-cap',
  label: { one: { ar: 'طالب', en: 'Student' }, many: { ar: 'الطلاب', en: 'Students' } },
  rec: 'nameAr', order: 'id desc', archivable: true, searchText: true, importable: true, exportable: true,
  upsertKeys: [['code'], ['nationalId'], ['phone'], ['nameAr', 'guardianPhone']],
  fields: {
    code: { type: 'char', label: { ar: 'كود الطالب', en: 'Code' }, readonly: true, search: true, sort: true, list: true, imp: true, exp: true, aliases: ['الكود', 'كود', 'رقم الطالب', 'code'] },
    nameAr: { type: 'char', label: { ar: 'اسم الطالب', en: 'Name (AR)' }, required: true, maxLen: 120, search: true, sort: true, list: true, imp: true, exp: true, aliases: ['الاسم', 'الاسم رباعي', 'الاسم بالكامل', 'اسم', 'name', 'student name'] },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, maxLen: 120, search: true, list: 'optional', imp: true, exp: true, aliases: ['الاسم بالإنجليزي', 'english name'] },
    gender: {
      type: 'selection', label: { ar: 'النوع', en: 'Gender' }, filter: true, groupBy: true, list: 'optional', imp: true, exp: true, aliases: ['الجنس'],
      options: [opt('male', 'ذكر', 'Male', undefined, ['ولد', 'm', 'ذ']), opt('female', 'أنثى', 'Female', undefined, ['بنت', 'f', 'انثي', 'ا'])],
    },
    birthdate: { type: 'date', label: { ar: 'تاريخ الميلاد', en: 'Birthdate' }, filter: true, sort: true, imp: true, exp: true, aliases: ['الميلاد'] },
    nationalId: { type: 'nid', label: { ar: 'الرقم القومي', en: 'National ID' }, validator: 'egNid', search: true, imp: true, exp: true, aliases: ['رقم قومي', 'القومي', 'national id', 'nid'] },
    phone: { type: 'phone', label: { ar: 'رقم محمول الطالب', en: 'Mobile' }, validator: 'egMobile', search: true, list: true, imp: true, exp: true, aliases: ['موبايل الطالب', 'محمول الطالب', 'رقم المحمول', 'المحمول', 'موبايل', 'رقم الموبايل', 'تليفون', 'تليفون الطالب', 'رقم التليفون', 'mobile', 'phone'] },
    whatsapp: { type: 'phone', label: { ar: 'واتساب', en: 'WhatsApp' }, validator: 'egMobile', list: 'optional', imp: true, exp: true, aliases: ['رقم الواتساب', 'whatsapp'] },
    guardianName: { type: 'char', label: { ar: 'اسم ولي الأمر', en: 'Guardian name' }, search: true, list: 'optional', imp: true, exp: true, aliases: ['ولي الامر', 'اسم الاب', 'اسم الأب', 'guardian'] },
    guardianPhone: { type: 'phone', label: { ar: 'رقم محمول ولي الأمر', en: 'Guardian mobile' }, validator: 'egPhone', search: true, list: true, imp: true, exp: true, aliases: ['موبايل ولي الأمر', 'محمول ولي الأمر', 'رقم ولي الامر', 'تليفون ولي الامر', 'تليفون الاب', 'رقم الاب', 'موبايل الاب', 'محمول الأب', 'parent phone'] },
    guardianRelation: {
      type: 'selection', label: { ar: 'صلة القرابة', en: 'Relation' }, imp: true, exp: true, aliases: ['القرابة'],
      options: [
        opt('father', 'أب', 'Father', undefined, ['الاب', 'والد']), opt('mother', 'أم', 'Mother', undefined, ['الام', 'والدة']),
        opt('brother', 'أخ', 'Brother'), opt('sister', 'أخت', 'Sister'), opt('uncle_paternal', 'عم', 'Paternal uncle'),
        opt('uncle_maternal', 'خال', 'Maternal uncle'), opt('grandparent', 'جد / جدة', 'Grandparent', undefined, ['جد', 'جدة']), opt('other', 'أخرى', 'Other'),
      ],
    },
    gradeId: { type: 'many2one', label: { ar: 'الصف الدراسي', en: 'Grade' }, relation: { model: 'grade', display: 'nameAr', importKeys: ['nameAr', 'shortAr', 'nameEn'] }, filter: true, groupBy: true, sort: true, list: true, imp: true, exp: true, aliases: ['الصف', 'السنة الدراسية', 'السنه', 'grade'] },
    track: {
      type: 'selection', label: { ar: 'الشعبة', en: 'Track' }, filter: true, groupBy: true, list: 'optional', imp: true, exp: true, aliases: ['القسم', 'الشعبه'],
      options: [
        opt('science_sci', 'علمي علوم', 'Science'), opt('science_math', 'علمي رياضة', 'Mathematics', undefined, ['رياضه', 'علمي رياضيات']),
        opt('literary', 'أدبي', 'Literary', undefined, ['ادبي']), opt('bac_medicine', 'بكالوريا - طب وعلوم حياة', 'Bac. Medicine & Life Sciences'),
        opt('bac_engineering', 'بكالوريا - هندسة وحاسبات', 'Bac. Engineering & Computing'), opt('bac_business', 'بكالوريا - أعمال', 'Bac. Business'),
        opt('bac_arts', 'بكالوريا - آداب وفنون', 'Bac. Arts & Humanities'), opt('none', 'لا يوجد', 'None'),
      ],
    },
    schoolName: { type: 'char', label: { ar: 'المدرسة', en: 'School' }, search: true, list: 'optional', imp: true, exp: true, aliases: ['اسم المدرسة', 'school'] },
    schoolType: {
      type: 'selection', label: { ar: 'نوع المدرسة', en: 'School type' }, filter: true, groupBy: true, imp: true, exp: true,
      options: [
        opt('public', 'حكومي', 'Public', undefined, ['حكومية', 'عربي']), opt('experimental', 'تجريبي', 'Experimental', undefined, ['تجريبية', 'رسمي لغات']),
        opt('private_ar', 'خاص عربي', 'Private (Arabic)'), opt('private_lang', 'خاص لغات', 'Private (Languages)', undefined, ['لغات']),
        opt('azhar', 'أزهري', 'Azhar', undefined, ['ازهر', 'الأزهر']), opt('international', 'دولي', 'International', undefined, ['انترناشونال', 'IG', 'american']),
      ],
    },
    governorate: { type: 'selection', label: { ar: 'المحافظة', en: 'Governorate' }, options: GOVERNORATE_OPTIONS, filter: true, groupBy: true, list: 'optional', imp: true, exp: true, aliases: ['المحافظه', 'governorate'] },
    area: { type: 'char', label: { ar: 'المنطقة', en: 'Area' }, search: true, imp: true, exp: true, aliases: ['الحي', 'المنطقه'] },
    address: { type: 'text', label: { ar: 'العنوان', en: 'Address' }, imp: true, exp: true },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: STUDENT_STATUS, default: 'active', required: true, filter: true, groupBy: true, list: true, imp: true, exp: true, aliases: ['الحاله'] },
    joinDate: { type: 'date', label: { ar: 'تاريخ الالتحاق', en: 'Join date' }, filter: true, sort: true, groupBy: ['month', 'year'], list: 'optional', imp: true, exp: true, aliases: ['تاريخ التسجيل'] },
    source: {
      type: 'selection', label: { ar: 'مصدر التعرف على المركز', en: 'Source' }, filter: true, groupBy: true, imp: true, exp: true, aliases: ['عرفتنا منين'],
      options: [opt('facebook', 'فيسبوك', 'Facebook'), opt('friend', 'صديق / قريب', 'Friend', undefined, ['صاحب / قريب', 'صاحب', 'قريب']), opt('flyer', 'إعلان ورقي', 'Flyer'), opt('school', 'المدرسة', 'School'), opt('other', 'أخرى', 'Other')],
    },
    tags: { type: 'tags', label: { ar: 'وسوم', en: 'Tags' }, filter: true, imp: true, exp: true },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, widget: 'textarea', imp: true, exp: true },
    balanceDue: { type: 'money', label: { ar: 'المستحق', en: 'Due' }, sql: 'coalesce((select b.due_now from student_balances b where b.student_id = t.id), 0)', filter: true, sort: true, list: true, agg: 'sum', exp: true, balances: true },
    overdueAmount: { type: 'money', label: { ar: 'المتأخرات', en: 'Overdue' }, sql: 'coalesce((select b.overdue from student_balances b where b.student_id = t.id), 0)', filter: true, sort: true, list: 'optional', agg: 'sum', exp: true, balances: true },
    credit: { type: 'money', label: { ar: 'الرصيد', en: 'Credit' }, sql: "coalesce((select sum(p.unallocated_amount) from payments p where p.student_id = t.id and p.state = 'posted'), 0)", filter: true, list: 'optional', exp: true, balances: true },
    groupsCount: { type: 'int', label: { ar: 'عدد المجموعات', en: 'Groups' }, sql: "(select count(*)::int from enrollments e where e.student_id = t.id and e.state = 'active')", filter: true, sort: true, list: 'optional' },
    // import-only pseudo fields (handled by the student import hook)
    enrollGroup: { type: 'many2one', virtual: 'import', label: { ar: 'المجموعة', en: 'Group' }, relation: { model: 'group', display: 'name', importKeys: ['code', 'name'] }, imp: true, aliases: ['المجموعه', 'group'] },
    openingBalance: { type: 'money', virtual: 'import', label: { ar: 'متأخرات سابقة', en: 'Opening balance' }, imp: true, aliases: ['رصيد سابق (عليه)', 'عليه', 'رصيد سابق'] },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'active', group: 'status', label: { ar: 'مستمر', en: 'Active' }, domain: ['status', '=', 'active'] },
    { key: 'suspended', group: 'status', label: { ar: 'موقوف', en: 'Suspended' }, domain: ['status', '=', 'suspended'] },
    { key: 'owing', group: 'money', label: { ar: 'لديه مستحقات', en: 'Has dues' }, domain: ['balanceDue', '>', 0] },
    { key: 'overdue', group: 'money', label: { ar: 'متأخر في السداد', en: 'Overdue' }, domain: ['overdueAmount', '>', 0] },
    { key: 'no_group', group: 'groups', label: { ar: 'غير مشترك في أي مجموعة', en: 'Not in any group' }, domain: ['groupsCount', '=', 0] },
    { key: 'joined_month', group: 'date', label: { ar: 'التحق هذا الشهر', en: 'Joined this month' }, domain: ['joinDate', 'range', 'this_month'] },
    { key: 'archived', group: 'archive', label: { ar: 'المؤرشف', en: 'Archived' }, domain: ['active', '=', false] },
  ],
  defaultFilters: ['active'],
  form: [
    { label: { ar: 'البيانات الأساسية', en: 'Basic info' }, fields: ['nameAr', 'nameEn', 'code', 'phone', 'whatsapp', 'gender', 'birthdate', 'nationalId', 'status', 'joinDate'] },
    { label: { ar: 'ولي الأمر', en: 'Guardian' }, fields: ['guardianName', 'guardianPhone', 'guardianRelation'] },
    { label: { ar: 'الدراسة', en: 'Study' }, fields: ['gradeId', 'track', 'schoolName', 'schoolType'] },
    { label: { ar: 'العنوان', en: 'Address' }, fields: ['governorate', 'area', 'address'] },
    { label: { ar: 'أخرى', en: 'Other' }, fields: ['source', 'tags', 'notes'] },
  ],
};
