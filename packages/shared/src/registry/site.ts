import type { ModelDef } from '../model.js';
import { CREATED_AT, opt } from './common.js';

/**
 * «طلبات الالتحاق» (center websites, Phase 3; site/center-dto.ts): one row per inquiry / registration request sent from
 * the center's public site (POST API.publicSite.inquiries, A5). Created only by that intake (create off); the front desk
 * follows up here — status, assignee, notes — and «تسجيل طالب جديد بهذه البيانات» opens the student form prefilled (W5);
 * nothing is ever created automatically. Permissions: site-inquiry:read (the list, the badge, the `inquiry.new`
 * notification), site-inquiry:update (follow-up), site-inquiry:export. A teacher-limited user sees no rows whatever
 * its roles grant (record rule; `status` is NOT NULL, so 'not set' matches nothing).
 */
export const SITE_INQUIRY_STATUS_OPTIONS = [
  opt('new', 'جديد', 'New', 'info'),
  opt('contacted', 'تم التواصل', 'Contacted', 'warn'),
  opt('enrolled', 'تم التسجيل', 'Enrolled', 'ok'),
  opt('closed', 'مغلق', 'Closed', 'muted'),
  opt('spam', 'غير جاد', 'Spam', 'bad'),
];

export const siteInquiryModel: ModelDef = {
  name: 'site-inquiry', table: 'siteInquiries', scope: 'tenant', icon: 'inbox',
  label: { one: { ar: 'طلب التحاق', en: 'Inquiry' }, many: { ar: 'طلبات الالتحاق', en: 'Inquiries' } },
  emptyHint: {
    ar: 'لا توجد طلبات التحاق حتى الآن. تظهر هنا الطلبات المرسلة من موقع المركز.',
    en: 'No inquiries yet. The requests sent from the center’s website appear here.',
  },
  rec: 'studentName', order: 'id desc', searchText: true, exportable: true,
  crud: { create: false, delete: false },
  recordRules: [{ role: 'teacher', domain: ['status', 'not set'] }],
  defaultFilters: ['open'],
  fields: {
    kind: {
      type: 'selection', label: { ar: 'نوع الطلب', en: 'Kind' }, readonly: true, filter: true, groupBy: true, list: true, exp: true,
      options: [opt('inquiry', 'استفسار', 'Inquiry'), opt('registration', 'طلب تسجيل', 'Registration request')],
    },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: SITE_INQUIRY_STATUS_OPTIONS, required: true, default: 'new', filter: true, groupBy: true, list: true, exp: true },
    studentName: { type: 'char', label: { ar: 'اسم الطالب', en: 'Student name' }, readonly: true, search: true, sort: true, list: true, exp: true },
    guardianName: { type: 'char', label: { ar: 'اسم ولي الأمر', en: 'Guardian name' }, readonly: true, search: true, list: 'optional', exp: true },
    phoneE164: { type: 'phone', label: { ar: 'رقم المحمول', en: 'Mobile' }, readonly: true, search: true, list: true, exp: true },
    guardianPhoneE164: { type: 'phone', label: { ar: 'رقم محمول ولي الأمر', en: 'Guardian mobile' }, readonly: true, search: true, list: 'optional', exp: true },
    gradeId: { type: 'many2one', label: { ar: 'الصف الدراسي', en: 'Grade' }, readonly: true, relation: { model: 'grade', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    subjectId: { type: 'many2one', label: { ar: 'المادة', en: 'Subject' }, readonly: true, relation: { model: 'subject', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    groupId: { type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, readonly: true, relation: { model: 'group', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    message: { type: 'text', label: { ar: 'الرسالة', en: 'Message' }, readonly: true, widget: 'textarea', exp: true },
    sourcePath: { type: 'char', label: { ar: 'الصفحة', en: 'Source page' }, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    assignedTo: { type: 'many2one', label: { ar: 'المسؤول', en: 'Assigned to' }, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    notes: { type: 'text', label: { ar: 'ملاحظات المتابعة', en: 'Follow-up notes' }, widget: 'textarea', maxLen: 2000, exp: true },
    studentId: { type: 'many2one', label: { ar: 'الطالب المسجل', en: 'Registered student' }, relation: { model: 'student', display: 'nameAr', importKeys: [] }, filter: true, list: 'optional' },
    closedAt: { type: 'datetime', label: { ar: 'تاريخ الإغلاق', en: 'Closed on' }, readonly: true, filter: true, sort: true, list: 'optional', exp: true },
    createdAt: { ...CREATED_AT, list: true },
  },
  filters: [
    { key: 'open', group: 'status', label: { ar: 'مفتوح', en: 'Open' }, domain: ['status', 'in', ['new', 'contacted']] },
    { key: 'new', group: 'status', label: { ar: 'جديد', en: 'New' }, domain: ['status', '=', 'new'] },
    { key: 'mine', group: 'owner', label: { ar: 'المسندة إليّ', en: 'Assigned to me' }, domain: ['assignedTo', '=', '$uid'] },
    { key: 'registration', group: 'kind', label: { ar: 'طلبات التسجيل', en: 'Registration requests' }, domain: ['kind', '=', 'registration'] },
  ],
  form: [
    { label: { ar: 'الطلب', en: 'Request' }, fields: ['kind', 'studentName', 'guardianName', 'phoneE164', 'guardianPhoneE164', 'gradeId', 'subjectId', 'groupId', 'message', 'sourcePath', 'createdAt'] },
    { label: { ar: 'المتابعة', en: 'Follow-up' }, fields: ['status', 'assignedTo', 'notes', 'studentId', 'closedAt'] },
  ],
};
