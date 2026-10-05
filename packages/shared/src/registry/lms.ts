import type { ModelDef } from '../model.js';
import { LMS_ATTENTION_STATUSES, LMS_ENVIRONMENT_LABELS, LMS_LIVE_STATUSES, lmsStatusOptions } from '../lms.js';

/**
 * «اشتراكات المنصة»: one row per (student, month, environment, instance, mapping slot), written only by the LMS
 * worker (apps/api/src/modules/lms). Read-only in the generic engine (list, filters, group-by, export); actions go
 * through API.lms.* (retry, skip). Teacher-limited users see nothing even with a custom role (record rule).
 */
export const lmsSubscriptionModel: ModelDef = {
  name: 'lms-subscription', table: 'lmsSubscriptions', scope: 'tenant', icon: 'monitor-play',
  label: { one: { ar: 'اشتراك منصة', en: 'Platform subscription' }, many: { ar: 'اشتراكات المنصة', en: 'Platform subscriptions' } },
  rec: 'courseName', order: 'periodMonth desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  // status is NOT NULL, so 'not set' matches nothing: a teacher-limited user sees no rows whatever its roles grant
  recordRules: [{ role: 'teacher', domain: ['status', 'not set'] }],
  fields: {
    studentId: {
      type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, readonly: true, relation: { model: 'student', display: 'nameAr', importKeys: ['code'] },
      filter: true, groupBy: true, search: true, list: true, exp: true,
    },
    periodMonth: { type: 'date', label: { ar: 'عن شهر', en: 'For month' }, readonly: true, filter: true, sort: true, groupBy: ['month'], list: true, exp: true },
    gradeId: { type: 'many2one', label: { ar: 'الصف الدراسي', en: 'Grade' }, readonly: true, relation: { model: 'grade', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    subjectId: { type: 'many2one', label: { ar: 'المادة', en: 'Subject' }, readonly: true, relation: { model: 'subject', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    courseName: { type: 'char', label: { ar: 'الدورة', en: 'Course' }, readonly: true, search: true, filter: true, groupBy: true, sort: true, list: true, exp: true },
    lmsGroupName: { type: 'char', label: { ar: 'مجموعة الدورة', en: 'Course group' }, readonly: true, filter: true, list: 'optional', exp: true },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, readonly: true, options: lmsStatusOptions(), filter: true, groupBy: true, list: true, exp: true },
    statusReason: { type: 'char', label: { ar: 'سبب الحالة', en: 'Status reason' }, readonly: true, exp: true },
    accountNumber: { type: 'char', label: { ar: 'رقم حساب المنصة', en: 'Platform account number' }, readonly: true, search: true, filter: true, list: 'optional', exp: true },
    subscriptionId: { type: 'int', label: { ar: 'رقم الاشتراك على المنصة', en: 'Platform subscription ID' }, readonly: true, filter: true, list: 'optional', exp: true },
    startDate: { type: 'date', label: { ar: 'بداية الاشتراك', en: 'Starts' }, readonly: true, filter: true, sort: true, list: 'optional', exp: true },
    endDate: { type: 'date', label: { ar: 'نهاية الاشتراك', en: 'Ends' }, readonly: true, filter: true, sort: true, list: 'optional', exp: true },
    attempts: { type: 'int', label: { ar: 'المحاولات', en: 'Attempts' }, readonly: true, filter: true, list: 'optional', exp: true },
    lastError: { type: 'text', label: { ar: 'آخر خطأ', en: 'Last error' }, readonly: true, list: 'optional', exp: true },
    environment: {
      type: 'selection', label: { ar: 'البيئة', en: 'Environment' }, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true,
      options: [
        { value: 'test', label: LMS_ENVIRONMENT_LABELS.test.short },
        { value: 'production', label: LMS_ENVIRONMENT_LABELS.production.short },
      ],
    },
    /** the row belongs to the integration's current environment and instance (older scopes are frozen) */
    isCurrent: {
      type: 'bool', label: { ar: 'ضمن الإعداد الحالي', en: 'In the current setup' }, filter: true,
      sql: 'exists (select 1 from lms_settings s where s.id = 1 and s.environment = t.environment and s.instance_id = t.instance_id)',
    },
    updatedAt: { type: 'datetime', label: { ar: 'آخر تحديث', en: 'Updated' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month'], list: 'optional', exp: true },
  },
  filters: [
    { key: 'attention', group: 'status', label: { ar: 'تحتاج متابعة', en: 'Needs attention' }, domain: ['status', 'in', [...LMS_ATTENTION_STATUSES]] },
    { key: 'subscribed', group: 'status', label: { ar: 'مشترك', en: 'Subscribed' }, domain: ['status', 'in', [...LMS_LIVE_STATUSES]] },
    { key: 'this_month', group: 'month', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['periodMonth', 'range', 'this_month'] },
    { key: 'current', group: 'scope', label: { ar: 'الإعداد الحالي', en: 'Current setup' }, domain: ['isCurrent', '=', true] },
  ],
  defaultFilters: ['current'],
};
