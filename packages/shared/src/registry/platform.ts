import type { ModelDef } from '../model.js';
import { ACTIVE_FIELD, CREATED_AT, opt } from './common.js';

export const TENANT_STATUS = [
  opt('provisioning', 'جاري التجهيز', 'Provisioning', 'info'),
  opt('active', 'نشط', 'Active', 'ok'),
  opt('suspended', 'موقوف', 'Suspended', 'warn'),
  opt('failed', 'فشل', 'Failed', 'bad'),
  opt('archived', 'مؤرشف', 'Archived', 'muted'),
];

export const tenantModel: ModelDef = {
  name: 'tenant', table: 'tenants', scope: 'platform', icon: 'domain',
  label: { one: { ar: 'سنتر', en: 'Center' }, many: { ar: 'السناتر', en: 'Centers' } },
  rec: 'nameAr', order: 'id desc', exportable: true,
  crud: { create: false, delete: false },
  fields: {
    slug: { type: 'char', label: { ar: 'المعرّف', en: 'Slug' }, readonly: true, search: true, sort: true, list: true, exp: true },
    nameAr: { type: 'char', label: { ar: 'اسم السنتر', en: 'Name (AR)' }, required: true, search: true, sort: true, list: true, exp: true },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزي', en: 'Name (EN)' }, search: true, list: 'optional', exp: true },
    primaryDomain: { type: 'char', label: { ar: 'الدومين', en: 'Domain' }, sql: '(select d.domain from tenant_domains d where d.tenant_id = t.id and d.is_primary limit 1)', list: true, exp: true },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: TENANT_STATUS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    plan: { type: 'selection', label: { ar: 'الباقة', en: 'Plan' }, filter: true, groupBy: true, list: true, exp: true, options: [opt('trial', 'تجريبي', 'Trial'), opt('basic', 'أساسي', 'Basic'), opt('pro', 'احترافي', 'Pro')] }, // a tier, not a state: no colour
    ownerName: { type: 'char', label: { ar: 'اسم المدير', en: 'Owner' }, search: true, list: 'optional', exp: true },
    ownerPhone: { type: 'phone', label: { ar: 'موبايل المدير', en: 'Owner mobile' }, validator: 'egMobile', search: true, list: 'optional', exp: true },
    dbName: { type: 'char', label: { ar: 'قاعدة البيانات', en: 'Database' }, readonly: true, list: 'optional' },
    schemaVersion: { type: 'int', label: { ar: 'إصدار القاعدة', en: 'Schema version' }, readonly: true },
    migrationError: { type: 'text', label: { ar: 'خطأ الترحيل', en: 'Migration error' }, readonly: true, filter: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'active', group: 'status', label: { ar: 'نشط', en: 'Active' }, domain: ['status', '=', 'active'] },
    { key: 'suspended', group: 'status', label: { ar: 'موقوف', en: 'Suspended' }, domain: ['status', '=', 'suspended'] },
    { key: 'failed', group: 'status', label: { ar: 'فشل', en: 'Failed' }, domain: ['status', '=', 'failed'] },
  ],
};

export const tenantDomainModel: ModelDef = {
  name: 'tenant-domain', table: 'tenantDomains', scope: 'platform', icon: 'language',
  label: { one: { ar: 'دومين', en: 'Domain' }, many: { ar: 'الدومينات', en: 'Domains' } },
  rec: 'domain', order: 'id desc',
  crud: { create: false, update: false, delete: false },
  fields: {
    tenantId: { type: 'many2one', label: { ar: 'السنتر', en: 'Center' }, readonly: true, relation: { model: 'tenant', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true },
    domain: { type: 'char', label: { ar: 'الدومين', en: 'Domain' }, readonly: true, search: true, list: true },
    kind: { type: 'selection', label: { ar: 'النوع', en: 'Kind' }, readonly: true, filter: true, list: true, options: [opt('subdomain', 'دومين فرعي', 'Subdomain'), opt('custom', 'دومين خاص', 'Custom')] },
    isPrimary: { type: 'bool', label: { ar: 'أساسي', en: 'Primary' }, readonly: true, list: true },
    verifiedAt: { type: 'datetime', label: { ar: 'اتأكد', en: 'Verified' }, readonly: true, filter: true, list: true },
  },
};

export const platformAdminModel: ModelDef = {
  name: 'platform-admin', table: 'platformAdmins', scope: 'platform', icon: 'shield_person',
  label: { one: { ar: 'مدير منصة', en: 'Platform admin' }, many: { ar: 'مديرين المنصة', en: 'Platform admins' } },
  rec: 'name', order: 'id asc', archivable: true,
  crud: { create: false, delete: false },
  fields: {
    name: { type: 'char', label: { ar: 'الاسم', en: 'Name' }, required: true, search: true, list: true },
    email: { type: 'email', label: { ar: 'البريد', en: 'Email' }, required: true, search: true, list: true },
    lastLoginAt: { type: 'datetime', label: { ar: 'آخر دخول', en: 'Last login' }, readonly: true, list: true },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
};
