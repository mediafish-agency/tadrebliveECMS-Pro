import type { ModelDef } from '../model.js';
import { ACTIVE_FIELD, CREATED_AT, opt } from './common.js';

export const userModel: ModelDef = {
  name: 'user', table: 'users', scope: 'tenant', icon: 'id-card',
  label: { one: { ar: 'مستخدم', en: 'User' }, many: { ar: 'المستخدمون', en: 'Users' } },
  rec: 'name', order: 'name asc', archivable: true, exportable: true, avatar: 'avatarPath',
  fields: {
    name: { type: 'char', label: { ar: 'الاسم', en: 'Name' }, required: true, maxLen: 120, search: true, sort: true, list: true, exp: true },
    login: { type: 'char', label: { ar: 'اسم المستخدم', en: 'Login' }, required: true, search: true, list: true, exp: true },
    phone: { type: 'phone', label: { ar: 'رقم المحمول', en: 'Mobile' }, validator: 'egMobile', search: true, list: true, exp: true },
    email: { type: 'email', label: { ar: 'البريد الإلكتروني', en: 'Email' }, validator: 'email', list: 'optional', exp: true },
    teacherId: { type: 'many2one', label: { ar: 'المدرس المرتبط', en: 'Linked teacher' }, relation: { model: 'teacher', display: 'nameAr', importKeys: [] }, filter: true },
    isOwner: { type: 'bool', label: { ar: 'مالك المركز', en: 'Owner' }, readonly: true, filter: true, list: true },
    lastLoginAt: { type: 'datetime', label: { ar: 'آخر تسجيل دخول', en: 'Last login' }, readonly: true, sort: true, list: true },
    /** «الصورة الشخصية» (0021): only through API.me.avatar / API.users.avatar(id), never the engine */
    avatarPath: { type: 'char', label: { ar: 'الصورة الشخصية', en: 'Photo' }, readonly: true, widget: 'avatar' },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
};

export const roleModel: ModelDef = {
  name: 'role', table: 'roles', scope: 'tenant', icon: 'shield-user',
  label: { one: { ar: 'دور', en: 'Role' }, many: { ar: 'الأدوار والصلاحيات', en: 'Roles' } },
  rec: 'nameAr', order: 'id asc',
  fields: {
    key: { type: 'char', label: { ar: 'المفتاح', en: 'Key' }, required: true, list: true },
    nameAr: { type: 'char', label: { ar: 'الاسم', en: 'Name (AR)' }, required: true, search: true, list: true },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, search: true, list: true },
    permissions: { type: 'tags', label: { ar: 'الصلاحيات', en: 'Permissions' }, widget: 'permissions' },
    isSystem: { type: 'bool', label: { ar: 'دور أساسي', en: 'System role' }, readonly: true, list: true },
  },
};

export const savedFilterModel: ModelDef = {
  name: 'saved-filter', table: 'savedFilters', scope: 'tenant', icon: 'star',
  label: { one: { ar: 'مفضلة', en: 'Favorite' }, many: { ar: 'المفضلة', en: 'Favorites' } },
  rec: 'name', order: 'name asc',
  baseDomain: { or: [['userId', '=', '$uid'], ['userId', 'not set']] },
  fields: {
    model: { type: 'char', label: { ar: 'الشاشة', en: 'Model' }, required: true, filter: true },
    name: { type: 'char', label: { ar: 'الاسم', en: 'Name' }, required: true, search: true, list: true },
    userId: { type: 'many2one', label: { ar: 'المستخدم', en: 'User' }, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, list: true },
    domain: { type: 'json', label: { ar: 'التصفية', en: 'Domain' } },
    facets: { type: 'json', label: { ar: 'عناصر البحث', en: 'Facets' } },
    groupBy: { type: 'tags', label: { ar: 'التجميع حسب', en: 'Group by' } },
    orderBy: { type: 'char', label: { ar: 'الترتيب', en: 'Order' } },
    columns: { type: 'tags', label: { ar: 'الأعمدة', en: 'Columns' } },
    isDefault: { type: 'bool', label: { ar: 'افتراضي', en: 'Default' }, filter: true, list: true },
  },
};

export const importTemplateModel: ModelDef = {
  name: 'import-template', table: 'importTemplates', scope: 'tenant', icon: 'file-up',
  label: { one: { ar: 'قالب استيراد', en: 'Import template' }, many: { ar: 'قوالب الاستيراد', en: 'Import templates' } },
  rec: 'name', order: 'name asc',
  fields: {
    model: { type: 'char', label: { ar: 'الشاشة', en: 'Model' }, required: true, filter: true, list: true },
    name: { type: 'char', label: { ar: 'الاسم', en: 'Name' }, required: true, search: true, list: true },
    userId: { type: 'many2one', label: { ar: 'المستخدم', en: 'User' }, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true },
    headerSignature: { type: 'char', label: { ar: 'بصمة الأعمدة', en: 'Header signature' }, readonly: true },
    mapping: { type: 'json', label: { ar: 'الربط', en: 'Mapping' } },
    options: { type: 'json', label: { ar: 'الخيارات', en: 'Options' } },
    createdAt: CREATED_AT,
  },
};

export const importJobModel: ModelDef = {
  name: 'import-job', table: 'importJobs', scope: 'tenant', icon: 'history',
  label: { one: { ar: 'عملية استيراد', en: 'Import job' }, many: { ar: 'سجل الاستيراد', en: 'Import history' } },
  rec: 'fileName', order: 'id desc',
  crud: { create: false, update: false, delete: false },
  fields: {
    model: { type: 'char', label: { ar: 'الشاشة', en: 'Model' }, filter: true, groupBy: true, list: true },
    fileName: { type: 'char', label: { ar: 'الملف', en: 'File' }, search: true, list: true },
    rows: { type: 'int', label: { ar: 'الصفوف', en: 'Rows' }, list: true },
    created: { type: 'int', label: { ar: 'جديد', en: 'Created' }, list: true },
    updated: { type: 'int', label: { ar: 'محدَّث', en: 'Updated' }, list: true },
    failed: { type: 'int', label: { ar: 'فشل', en: 'Failed' }, list: true },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, filter: true, list: true, options: [opt('done', 'تم', 'Done', 'ok'), opt('failed', 'فشل', 'Failed', 'bad'), opt('partial', 'جزئي', 'Partial', 'warn')] },
    userId: { type: 'many2one', label: { ar: 'المستخدم', en: 'User' }, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, list: true },
    createdAt: CREATED_AT,
  },
};

export const auditLogModel: ModelDef = {
  name: 'audit-log', table: 'auditLog', scope: 'tenant', icon: 'scroll-text',
  label: { one: { ar: 'سجل تغيير', en: 'Audit entry' }, many: { ar: 'سجل التغييرات', en: 'Audit log' } },
  rec: 'id', order: 'at desc',
  crud: { create: false, update: false, delete: false },
  fields: {
    at: { type: 'datetime', label: { ar: 'الوقت', en: 'At' }, filter: true, sort: true, groupBy: ['day', 'month'], list: true },
    userId: { type: 'many2one', label: { ar: 'المستخدم', en: 'User' }, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: true },
    model: { type: 'char', label: { ar: 'الشاشة', en: 'Model' }, filter: true, groupBy: true, list: true },
    recordId: { type: 'int', label: { ar: 'رقم السجل', en: 'Record' }, filter: true, list: true },
    action: {
      type: 'selection', label: { ar: 'العملية', en: 'Action' }, filter: true, groupBy: true, list: true,
      options: [opt('create', 'إضافة', 'Create'), opt('update', 'تعديل', 'Update'), opt('delete', 'حذف', 'Delete'), opt('archive', 'أرشفة', 'Archive'), opt('import', 'استيراد', 'Import'), opt('void', 'إلغاء', 'Void'), opt('login', 'تسجيل الدخول', 'Login')],
    },
    changes: { type: 'json', label: { ar: 'التغييرات', en: 'Changes' } },
  },
};
