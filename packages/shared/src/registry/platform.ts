import type { ModelDef, SelectionOption } from '../model.js';
import { PLATFORM_ROLES, PLATFORM_ROLE_LABELS } from '../platform-perms.js';
import { ACTIVE_FIELD, CREATED_AT, GOVERNORATE_OPTIONS, opt } from './common.js';
import { LIMIT_KEYS, LIMIT_LABELS } from '../limit-keys.js';
import { ACTIVATION_WINDOW_HOURS, TENANT_ACTIVATION_LABELS, TENANT_ACTIVATION_STATES } from '../sales.js';

export const TENANT_STATUS = [
  opt('provisioning', 'جارٍ التجهيز', 'Provisioning', 'info'),
  opt('active', 'نشط', 'Active', 'ok'),
  opt('suspended', 'موقوف', 'Suspended', 'warn'),
  opt('failed', 'فشل', 'Failed', 'bad'),
  opt('archived', 'مؤرشف', 'Archived', 'muted'),
  // a wipe job runs (center-wipe.ts): the center's hosts answer 503 until it ends
  opt('resetting', 'جارٍ إعادة التهيئة', 'Resetting', 'info'),
];

/* «اشتراك المركز» (commerce.ts) */
export const SUBSCRIPTION_STATE_OPTIONS: SelectionOption[] = [
  opt('trialing', 'فترة تجريبية', 'Trial', 'info'),
  opt('active', 'ساري', 'Active', 'ok'),
  opt('past_due', 'متأخر في السداد', 'Past due', 'warn'),
  opt('read_only', 'للقراءة فقط', 'Read-only', 'warn'),
  opt('locked', 'مغلق', 'Locked', 'bad'),
  opt('cancelled', 'ملغى', 'Cancelled', 'muted'),
  opt('ended', 'منتهٍ', 'Ended', 'muted'),
];
export const ACCESS_MODE_OPTIONS: SelectionOption[] = [
  opt('full', 'كامل', 'Full', 'ok'),
  opt('read_only', 'للقراءة فقط', 'Read-only', 'warn'),
  opt('billing_only', 'السداد فقط', 'Billing only', 'bad'),
];
export const SAAS_PERIOD_OPTIONS: SelectionOption[] = [opt('month', 'شهري', 'Monthly'), opt('year', 'سنوي', 'Yearly')];
const BILLING_MODE_OPTIONS = [opt('free', 'مجاني', 'Free'), opt('invoice', 'بالفواتير', 'Invoiced')];
const TENANT_SOURCE_OPTIONS = [opt('console', 'لوحة تحكم المنصة', 'Console'), opt('signup', 'التسجيل الذاتي', 'Self-serve signup')];

/** A center's activation (sales.ts activationState; the console's centers list and «النشاط» card). */
const ACTIVATION_COLOR = { activated: 'ok', late: 'info', waiting: 'muted', inactive: 'warn' } as const;
export const TENANT_ACTIVATION_OPTIONS: SelectionOption[] = TENANT_ACTIVATION_STATES.map((s) =>
  opt(s, TENANT_ACTIVATION_LABELS[s].ar, TENANT_ACTIVATION_LABELS[s].en, ACTIVATION_COLOR[s]));
/** activationState() in SQL, over the center's tenant_activity row `a` (null: never read yet). */
const ACTIVATION_SQL = `(select case
    when a.first_attendance_at is not null and a.first_attendance_at <= t.created_at + interval '${ACTIVATION_WINDOW_HOURS} hours' then 'activated'
    when a.first_attendance_at is not null then 'late'
    when now() < t.created_at + interval '${ACTIVATION_WINDOW_HOURS} hours' then 'waiting'
    else 'inactive' end
  from tenant_activity a where a.tenant_id = t.id)`;

/* leads and signups */
export const LEAD_KIND_OPTIONS: SelectionOption[] = [
  opt('demo', 'طلب عرض توضيحي', 'Demo request'),
  opt('contact', 'تواصل', 'Contact'),
  opt('pricing', 'استفسار عن الأسعار', 'Pricing question'),
  opt('signup', 'تسجيل في الموقع', 'Website signup'),
  opt('assisted_signup', 'تسجيل بمساعدة الفريق', 'Assisted signup'),
  opt('signup_abandoned', 'تسجيل غير مكتمل', 'Abandoned signup'),
];
export const LEAD_STATUS_OPTIONS: SelectionOption[] = [
  opt('new', 'جديد', 'New', 'warn'),
  opt('contacted', 'تم التواصل', 'Contacted', 'info'),
  opt('demo_scheduled', 'تم تحديد عرض توضيحي', 'Demo scheduled', 'info'),
  opt('qualified', 'مؤهل', 'Qualified', 'ok'),
  opt('won', 'تم التعاقد', 'Won', 'ok'),
  opt('lost', 'لم يتم التعاقد', 'Lost', 'muted'),
  opt('spam', 'غير جاد', 'Spam', 'bad'),
];
export const STUDENTS_RANGE_OPTIONS: SelectionOption[] = [
  opt('lt_50', 'أقل من 50', 'Under 50'),
  opt('50_150', 'من 50 إلى 150', '50–150'),
  opt('150_400', 'من 150 إلى 400', '150–400'),
  opt('400_1000', 'من 400 إلى 1000', '400–1,000'),
  opt('gt_1000', 'أكثر من 1000', 'Over 1,000'),
];
/** «المصدر» (Phase 7, tracking.ts UTM_CHANNELS; the platform DB's ecms_utm_channel). Brand names stay in Latin. */
export const UTM_CHANNEL_OPTIONS: SelectionOption[] = [
  opt('google', 'Google', 'Google'),
  opt('meta', 'Meta', 'Meta'),
  opt('tiktok', 'TikTok', 'TikTok'),
  opt('other', 'مصدر آخر', 'Other'),
  opt('direct', 'مباشر', 'Direct'),
];

/**
 * The campaign fields of a lead / signup (Phase 7, P7-B): computed from the row's `utm` / `utm_first` jsonb on the base
 * alias `t`, read-only, filterable, groupable and exported.
 */
const utmKey = (key: string) => `nullif(btrim(t.utm ->> '${key}'), '')`;
const CLICK_ID_SQL = `nullif(concat_ws(', ', ${['gclid', 'gbraid', 'wbraid', 'fbclid', 'ttclid'].map((k) => `case when coalesce(btrim(t.utm ->> '${k}'), '') <> '' then '${k}' end`).join(', ')}), '')`;
const CAMPAIGN_FIELDS = {
  channel: { type: 'selection', label: { ar: 'المصدر', en: 'Channel' }, options: UTM_CHANNEL_OPTIONS, sql: 'ecms_utm_channel(t.utm)', readonly: true, filter: true, groupBy: true, list: true, exp: true },
  utmSource: { type: 'char', label: { ar: 'مصدر الحملة', en: 'UTM source' }, sql: utmKey('source'), readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
  utmMedium: { type: 'char', label: { ar: 'وسيط الحملة', en: 'UTM medium' }, sql: utmKey('medium'), readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
  utmCampaign: { type: 'char', label: { ar: 'الحملة', en: 'Campaign' }, sql: utmKey('campaign'), readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
  utmContent: { type: 'char', label: { ar: 'محتوى الحملة', en: 'UTM content' }, sql: utmKey('content'), readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
  clickIds: { type: 'char', label: { ar: 'معرّفات النقر', en: 'Click ids' }, sql: CLICK_ID_SQL, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
  firstChannel: {
    type: 'selection', label: { ar: 'مصدر أول زيارة', en: 'First-touch channel' }, options: UTM_CHANNEL_OPTIONS,
    sql: 'case when t.utm_first is null then null else ecms_utm_channel(t.utm_first) end', readonly: true, filter: true, groupBy: true, list: 'optional', exp: true,
  },
} satisfies ModelDef['fields'];

export const SIGNUP_STATUS_OPTIONS: SelectionOption[] = [
  opt('started', 'بدأ التسجيل', 'Started', 'muted'),
  opt('otp_sent', 'تم إرسال الرمز', 'Code sent', 'info'),
  opt('verified', 'تم تأكيد الرقم', 'Verified', 'info'),
  opt('awaiting_approval', 'بانتظار الاعتماد', 'Awaiting approval', 'warn'),
  opt('provisioning', 'جارٍ التجهيز', 'Provisioning', 'info'),
  opt('done', 'تم', 'Done', 'ok'),
  opt('failed', 'فشل', 'Failed', 'bad'),
  opt('rejected', 'مرفوض', 'Rejected', 'muted'),
  opt('expired', 'منتهي الصلاحية', 'Expired', 'muted'),
];
const LANG_OPTIONS = [opt('ar', 'العربية', 'Arabic'), opt('en', 'الإنجليزية', 'English')];

/* CMS */
const CMS_POST_KIND_OPTIONS = [opt('blog', 'المدونة', 'Blog'), opt('help', 'مركز المساعدة', 'Help center')];
const CMS_STATUS_OPTIONS = [
  opt('draft', 'مسودة', 'Draft', 'muted'),
  opt('scheduled', 'مجدولة', 'Scheduled', 'info'),
  opt('published', 'منشورة', 'Published', 'ok'),
  opt('archived', 'مؤرشفة', 'Archived', 'muted'),
];

/* operations */
const OPS_SEVERITY_OPTIONS = [opt('info', 'معلومة', 'Info', 'info'), opt('warning', 'تحذير', 'Warning', 'warn'), opt('critical', 'حرج', 'Critical', 'bad')];
const PLATFORM_ROLE_OPTIONS: SelectionOption[] = PLATFORM_ROLES.map((r) => ({ value: r, label: PLATFORM_ROLE_LABELS[r] }));

/**
 * Bilingual jsonb columns ({ar, en}) are edited by the `bilingual` widget (maxLen per language; json-widgets.ts checks
 * them on every generic write); lists show their computed Arabic / English text.
 */
const lAr = (col: string) => `(t.${col} ->> 'ar')`;
const lEn = (col: string) => `(t.${col} ->> 'en')`;

export const tenantModel: ModelDef = {
  name: 'tenant', table: 'tenants', scope: 'platform', icon: 'building-2',
  label: { one: { ar: 'مركز', en: 'Center' }, many: { ar: 'المراكز', en: 'Centers' } },
  rec: 'nameAr', order: 'id desc', exportable: true,
  crud: { create: false, delete: false },
  defaultFilters: ['not_archived'],
  fields: {
    slug: { type: 'char', label: { ar: 'المعرّف', en: 'Slug' }, readonly: true, search: true, sort: true, list: true, exp: true },
    nameAr: { type: 'char', label: { ar: 'اسم المركز', en: 'Name (AR)' }, required: true, search: true, sort: true, list: true, exp: true },
    // the centers' activity (sales.ts; tenant_activity, read hourly from each center's database): the activation badge —
    // right after the name, so a phone's card shows it too (its two secondary lines are the first list columns) — and
    // «students · groups · sessions taken» (the console's display format puts their labels on them)
    activation: { type: 'selection', label: { ar: 'بدء العمل', en: 'Activation' }, options: TENANT_ACTIVATION_OPTIONS, sql: ACTIVATION_SQL, filter: true, groupBy: true, list: true, exp: true },
    activity: {
      type: 'char', label: { ar: 'النشاط', en: 'Activity' }, list: true,
      sql: "(select concat_ws(' · ', a.metrics ->> 'students', a.metrics ->> 'groups', a.metrics ->> 'sessionsTaken') from tenant_activity a where a.tenant_id = t.id)",
    },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, search: true, list: 'optional', exp: true },
    primaryDomain: { type: 'char', label: { ar: 'النطاق', en: 'Domain' }, sql: '(select d.domain from tenant_domains d where d.tenant_id = t.id and d.is_primary limit 1)', list: true, exp: true },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: TENANT_STATUS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    // «اشتراك المركز» (the legacy `plan` column is no longer shown: every new row gets 'trial' and nothing reads it)
    subscriptionPlan: { type: 'char', label: { ar: 'الباقة', en: 'Plan' }, sql: "(select p.name ->> 'ar' from subscriptions s join plans p on p.id = s.plan_id where s.tenant_id = t.id)", filter: true, list: true, exp: true },
    subscriptionState: { type: 'selection', label: { ar: 'حالة الاشتراك', en: 'Subscription' }, options: SUBSCRIPTION_STATE_OPTIONS, sql: '(select s.state from subscriptions s where s.tenant_id = t.id)', filter: true, list: true, exp: true },
    access: { type: 'selection', label: { ar: 'صلاحية الوصول', en: 'Access' }, options: ACCESS_MODE_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    source: { type: 'selection', label: { ar: 'مصدر الإنشاء', en: 'Source' }, options: TENANT_SOURCE_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    ownerName: { type: 'char', label: { ar: 'اسم المالك', en: 'Owner' }, search: true, list: 'optional', exp: true },
    ownerPhone: { type: 'phone', label: { ar: 'رقم محمول المالك', en: 'Owner mobile' }, validator: 'egMobile', search: true, list: 'optional', exp: true },
    dbName: { type: 'char', label: { ar: 'قاعدة البيانات', en: 'Database' }, readonly: true, list: 'optional' },
    schemaVersion: { type: 'int', label: { ar: 'إصدار القاعدة', en: 'Schema version' }, readonly: true },
    migrationError: { type: 'text', label: { ar: 'خطأ الترحيل', en: 'Migration error' }, readonly: true, filter: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'active', group: 'status', label: { ar: 'نشط', en: 'Active' }, domain: ['status', '=', 'active'] },
    { key: 'suspended', group: 'status', label: { ar: 'موقوف', en: 'Suspended' }, domain: ['status', '=', 'suspended'] },
    { key: 'failed', group: 'status', label: { ar: 'فشل', en: 'Failed' }, domain: ['status', '=', 'failed'] },
    // «حذف المركز» (center-wipe.ts) archives the center: the list hides the deleted ones by default; «المحذوفة» shows them
    { key: 'not_archived', group: 'archive', label: { ar: 'غير المحذوفة', en: 'Not deleted' }, domain: ['status', '!=', 'archived'] },
    { key: 'archived', group: 'archive', label: { ar: 'المحذوفة', en: 'Deleted' }, domain: ['status', '=', 'archived'] },
    { key: 'trialing', group: 'subscription', label: { ar: 'فترة تجريبية', en: 'Trial' }, domain: ['subscriptionState', '=', 'trialing'] },
    { key: 'past_due', group: 'subscription', label: { ar: 'متأخر في السداد', en: 'Past due' }, domain: ['subscriptionState', '=', 'past_due'] },
    { key: 'activated', group: 'activation', label: TENANT_ACTIVATION_LABELS.activated, domain: ['activation', '=', 'activated'] },
    { key: 'not_started', group: 'activation', label: TENANT_ACTIVATION_LABELS.inactive, domain: ['activation', '=', 'inactive'] },
  ],
};

export const tenantDomainModel: ModelDef = {
  name: 'tenant-domain', table: 'tenantDomains', scope: 'platform', icon: 'globe',
  label: { one: { ar: 'نطاق', en: 'Domain' }, many: { ar: 'النطاقات', en: 'Domains' } },
  rec: 'domain', order: 'id desc',
  crud: { create: false, update: false, delete: false },
  fields: {
    tenantId: { type: 'many2one', label: { ar: 'المركز', en: 'Center' }, readonly: true, relation: { model: 'tenant', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true },
    domain: { type: 'char', label: { ar: 'النطاق', en: 'Domain' }, readonly: true, search: true, list: true },
    kind: { type: 'selection', label: { ar: 'النوع', en: 'Kind' }, readonly: true, filter: true, list: true, options: [opt('subdomain', 'نطاق فرعي', 'Subdomain'), opt('custom', 'نطاق خاص', 'Custom')] },
    isPrimary: { type: 'bool', label: { ar: 'أساسي', en: 'Primary' }, readonly: true, list: true },
    verifiedAt: { type: 'datetime', label: { ar: 'تاريخ التحقق', en: 'Verified' }, readonly: true, filter: true, list: true },
  },
};

/**
 * Platform staff «فريق المنصة» (platform-perms.ts). Listed and edited here (role, phone, archive); created ONLY by
 * API.platform.staff.create in /admin/staff (owner only, staff:manage), which answers the one-time password (A3) — the
 * generic create cannot return it, hence `create: false`. The DB default role is `owner` (existing admins); the staff
 * form has no default, so a new member's role is always chosen.
 */
export const platformAdminModel: ModelDef = {
  name: 'platform-admin', table: 'platformAdmins', scope: 'platform', icon: 'shield-user',
  label: { one: { ar: 'عضو فريق المنصة', en: 'Platform admin' }, many: { ar: 'فريق المنصة', en: 'Platform staff' } },
  rec: 'name', order: 'id asc', archivable: true,
  crud: { create: false, delete: false },
  fields: {
    name: { type: 'char', label: { ar: 'الاسم', en: 'Name' }, required: true, search: true, list: true },
    email: { type: 'email', label: { ar: 'البريد الإلكتروني', en: 'Email' }, validator: 'email', required: true, search: true, list: true },
    role: { type: 'selection', label: { ar: 'الدور', en: 'Role' }, options: PLATFORM_ROLE_OPTIONS, required: true, filter: true, groupBy: true, list: true },
    phone: { type: 'phone', label: { ar: 'رقم المحمول', en: 'Mobile' }, validator: 'egMobile', list: 'optional' },
    totpEnabled: { type: 'bool', label: { ar: 'التحقق بخطوتين', en: 'Two-step verification' }, readonly: true, list: 'optional' },
    lastLoginAt: { type: 'datetime', label: { ar: 'آخر تسجيل دخول', en: 'Last login' }, readonly: true, list: true },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
};

/* ------------------------------------------------------------------ plans and subscriptions */

/** «الباقات» (plans): `name` / `tagline` / `features` are bilingual JSON edited on /admin/plans with a pricing preview. */
export const saasPlanModel: ModelDef = {
  name: 'saas-plan', table: 'saasPlans', scope: 'platform', icon: 'badge-percent',
  label: { one: { ar: 'باقة', en: 'Plan' }, many: { ar: 'الباقات', en: 'Plans' } },
  // named by its Arabic name (computed from `name`): pickers, titles and the many2one cells of prices / subscriptions
  rec: 'nameAr', order: 'sort asc', archivable: true,
  crud: { delete: false },
  fields: {
    code: { type: 'char', label: { ar: 'الرمز', en: 'Code' }, required: true, search: true, list: true, maxLen: 31 },
    nameAr: { type: 'char', label: { ar: 'اسم الباقة', en: 'Name (AR)' }, sql: lAr('name'), search: true, sort: true, list: true },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, sql: lEn('name'), list: 'optional' },
    name: { type: 'json', label: { ar: 'اسم الباقة', en: 'Name' }, required: true, widget: 'bilingual', maxLen: 60 },
    tagline: { type: 'json', label: { ar: 'الوصف المختصر', en: 'Tagline' }, widget: 'bilingual', maxLen: 160 },
    features: { type: 'json', label: { ar: 'المزايا', en: 'Features' }, widget: 'plan-features' },
    billable: { type: 'bool', label: { ar: 'مدفوعة', en: 'Billable' }, filter: true, list: true, default: true },
    isPublic: { type: 'bool', label: { ar: 'تظهر في صفحة الأسعار', en: 'Public' }, filter: true, list: true, default: false },
    trialDays: { type: 'int', label: { ar: 'أيام الفترة التجريبية', en: 'Trial days' }, min: 0, max: 90, list: true, default: 14 },
    highlight: { type: 'bool', label: { ar: 'مميزة', en: 'Highlighted' }, list: 'optional' },
    // enforced since Phase 9 (L-A1's LIMITS_RESOLVER: a center's own value, else its plan's, else the default)
    limits: { type: 'json', label: { ar: 'حدود الباقة', en: 'Plan limits' } },
    // Phase 10 (saas-plans.ts PLAN_ENTITLEMENT_KEYS): {learning, video} — «التعلّم» and protected video by plan, edited on
    // /admin/plans/:id beside the limits; checked by the plan hook (checkPlanEntitlements)
    entitlements: { type: 'json', label: { ar: 'ما تشمله الباقة', en: 'Included' } },
    sort: { type: 'int', label: { ar: 'الترتيب', en: 'Order' }, sort: true, list: 'optional' },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
};

/** A plan's price (VAT included). Immutable once a subscription references it: a change inserts a new price (A1 hook). */
export const saasPlanPriceModel: ModelDef = {
  name: 'saas-plan-price', table: 'saasPlanPrices', scope: 'platform', icon: 'tag',
  label: { one: { ar: 'سعر باقة', en: 'Plan price' }, many: { ar: 'أسعار الباقات', en: 'Plan prices' } },
  rec: 'id', order: 'id desc', archivable: true,
  crud: { delete: false },
  fields: {
    planId: { type: 'many2one', label: { ar: 'الباقة', en: 'Plan' }, required: true, relation: { model: 'saas-plan', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true },
    period: { type: 'selection', label: { ar: 'الفترة', en: 'Period' }, options: SAAS_PERIOD_OPTIONS, required: true, filter: true, groupBy: true, list: true },
    amountGross: { type: 'money', label: { ar: 'السعر شامل الضريبة', en: 'Price incl. VAT' }, required: true, min: 0.01, list: true },
    currency: { type: 'char', label: { ar: 'العملة', en: 'Currency' }, readonly: true, list: 'optional' },
    validFrom: { type: 'date', label: { ar: 'ساري من', en: 'Valid from' }, sort: true, list: true },
    odooProductCode: { type: 'char', label: { ar: 'رمز المنتج في mediafish', en: 'mediafish product code' }, list: 'optional' },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
};

/**
 * Phase 10 (p10-0; NOT registered in PLATFORM_MODELS at step 0 — W2 registers both in its merge, with B1's engine hooks
 * of `saas-addon` / `saas-addon-price` and the platform-perms hunk, so they never exist without their guards): «الإضافات»
 * (the `addons` catalog: the storage pack). `limitKey`, `unitValue` and `code` of an add-on a subscription uses never
 * change (B1's hook, as plans).
 */
/** The limits an add-on may raise (addons_limit_key_chk) and the entitlements it may need (addons_requires_chk), in words. */
export const SAAS_ADDON_LIMIT_OPTIONS: SelectionOption[] = LIMIT_KEYS.map((k) => ({ value: k, label: LIMIT_LABELS[k] }));
export const SAAS_ADDON_REQUIRES_OPTIONS: SelectionOption[] = [opt('learning', 'التعلّم', 'Learning'), opt('video', 'الفيديو المحمي', 'Protected video')];

export const saasAddonModel: ModelDef = {
  name: 'saas-addon', table: 'saasAddons', scope: 'platform', icon: 'database',
  label: { one: { ar: 'إضافة', en: 'Add-on' }, many: { ar: 'الإضافات', en: 'Add-ons' } },
  rec: 'nameAr', order: 'sort asc', archivable: true,
  crud: { delete: false },
  fields: {
    code: { type: 'char', label: { ar: 'الرمز', en: 'Code' }, required: true, search: true, list: true, maxLen: 31 },
    nameAr: { type: 'char', label: { ar: 'اسم الإضافة', en: 'Name (AR)' }, sql: lAr('name'), search: true, sort: true, list: true },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, sql: lEn('name'), list: 'optional' },
    name: { type: 'json', label: { ar: 'اسم الإضافة', en: 'Name' }, required: true, widget: 'bilingual', maxLen: 60 },
    description: { type: 'json', label: { ar: 'الوصف', en: 'Description' }, widget: 'bilingual', maxLen: 160 },
    // W2 [lead-diff]: the limit and the entitlement read in words in the engine's list («الإضافات» in the menu), not as keys
    limitKey: { type: 'selection', label: { ar: 'الحد الذي تزيده', en: 'Limit raised' }, options: SAAS_ADDON_LIMIT_OPTIONS, required: true, list: true },
    // bytes for the storage pack: the add-on page shows it in its unit (5 GB); the list leaves the raw number optional
    unitValue: { type: 'int', label: { ar: 'الزيادة لكل وحدة', en: 'Increase per unit' }, required: true, min: 1, list: 'optional' },
    requiresEntitlement: { type: 'selection', label: { ar: 'تتطلب في الباقة', en: 'Requires in the plan' }, options: SAAS_ADDON_REQUIRES_OPTIONS, list: true },
    maxQuantity: { type: 'int', label: { ar: 'أقصى عدد للمركز', en: 'Maximum per center' }, min: 1, max: 100, list: true, default: 20 },
    isPublic: { type: 'bool', label: { ar: 'تظهر في صفحة الأسعار', en: 'Public' }, filter: true, list: true, default: true },
    sort: { type: 'int', label: { ar: 'الترتيب', en: 'Order' }, sort: true, list: 'optional' },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
};

/** An add-on's price per unit (VAT included; its OWN mediafish product code, required). Immutable once referenced. */
export const saasAddonPriceModel: ModelDef = {
  name: 'saas-addon-price', table: 'saasAddonPrices', scope: 'platform', icon: 'tag',
  label: { one: { ar: 'سعر إضافة', en: 'Add-on price' }, many: { ar: 'أسعار الإضافات', en: 'Add-on prices' } },
  rec: 'id', order: 'id desc', archivable: true,
  crud: { delete: false },
  fields: {
    addonId: { type: 'many2one', label: { ar: 'الإضافة', en: 'Add-on' }, required: true, relation: { model: 'saas-addon', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true },
    period: { type: 'selection', label: { ar: 'الفترة', en: 'Period' }, options: SAAS_PERIOD_OPTIONS, required: true, filter: true, groupBy: true, list: true },
    amountGross: { type: 'money', label: { ar: 'السعر شامل الضريبة', en: 'Price incl. VAT' }, required: true, min: 0.01, list: true },
    currency: { type: 'char', label: { ar: 'العملة', en: 'Currency' }, readonly: true, list: 'optional' },
    validFrom: { type: 'date', label: { ar: 'ساري من', en: 'Valid from' }, sort: true, list: true },
    odooProductCode: { type: 'char', label: { ar: 'رمز المنتج في mediafish', en: 'mediafish product code' }, required: true, list: true },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
};

/** «اشتراكات المراكز»: read-only in the engine; changes go through the subscription service and the override endpoints. */
export const saasSubscriptionModel: ModelDef = {
  name: 'saas-subscription', table: 'saasSubscriptions', scope: 'platform', icon: 'calendar-sync',
  label: { one: { ar: 'اشتراك مركز', en: 'Center subscription' }, many: { ar: 'اشتراكات المراكز', en: 'Center subscriptions' } },
  rec: 'id', order: 'id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    tenantId: { type: 'many2one', label: { ar: 'المركز', en: 'Center' }, readonly: true, relation: { model: 'tenant', display: 'nameAr', importKeys: [] }, filter: true, list: true, exp: true },
    planId: { type: 'many2one', label: { ar: 'الباقة', en: 'Plan' }, readonly: true, relation: { model: 'saas-plan', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'State' }, options: SUBSCRIPTION_STATE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    billingMode: { type: 'selection', label: { ar: 'طريقة المحاسبة', en: 'Billing mode' }, options: BILLING_MODE_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    period: { type: 'selection', label: { ar: 'الفترة', en: 'Period' }, options: SAAS_PERIOD_OPTIONS, readonly: true, filter: true, list: 'optional', exp: true },
    trialEndsAt: { type: 'date', label: { ar: 'نهاية الفترة التجريبية', en: 'Trial ends' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    currentPeriodStart: { type: 'date', label: { ar: 'بداية الفترة', en: 'Period start' }, readonly: true, sort: true, exp: true },
    currentPeriodEnd: { type: 'date', label: { ar: 'نهاية الفترة', en: 'Period end' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    graceEndsAt: { type: 'date', label: { ar: 'نهاية المهلة', en: 'Grace ends' }, readonly: true, sort: true, list: 'optional' },
    readOnlyEndsAt: { type: 'date', label: { ar: 'نهاية وضع القراءة فقط', en: 'Read-only ends' }, readonly: true, list: 'optional' },
    lockedEndsAt: { type: 'date', label: { ar: 'نهاية الإغلاق', en: 'Lock ends' }, readonly: true, list: 'optional' },
    cancelAtPeriodEnd: { type: 'bool', label: { ar: 'الإلغاء في نهاية الفترة', en: 'Cancel at period end' }, readonly: true, filter: true },
    exemptUntil: { type: 'date', label: { ar: 'أيام مجانية حتى', en: 'Complimentary until' }, readonly: true, filter: true, list: 'optional' },
    // Phase 10: a paying Basic center keeps «التعلّم» through this day (the override `learning-grace`)
    learningGraceUntil: { type: 'date', label: { ar: 'يستمر التعلّم حتى', en: 'Learning kept until' }, readonly: true, filter: true, sort: true, list: 'optional', exp: true },
    payOfferedAt: { type: 'datetime', label: { ar: 'تاريخ عرض الدفع', en: 'Payment offered' }, readonly: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'trialing', group: 'state', label: { ar: 'فترة تجريبية', en: 'Trial' }, domain: ['state', '=', 'trialing'] },
    { key: 'active', group: 'state', label: { ar: 'ساري', en: 'Active' }, domain: ['state', '=', 'active'] },
    { key: 'past_due', group: 'state', label: { ar: 'متأخر في السداد', en: 'Past due' }, domain: ['state', '=', 'past_due'] },
    { key: 'restricted', group: 'state', label: { ar: 'مقيّد', en: 'Restricted' }, domain: ['state', 'in', ['read_only', 'locked', 'cancelled', 'ended']] },
    { key: 'paying', group: 'mode', label: { ar: 'مدفوع', en: 'Paying' }, domain: ['billingMode', '=', 'invoice'] },
    { key: 'founding', group: 'mode', label: { ar: 'المراكز المؤسسة', en: 'Founding' }, domain: ['billingMode', '=', 'free'] },
  ],
};

/* ------------------------------------------------------------------ invoices and payments (Phase 2, saas-billing.ts) */

export const SAAS_INVOICE_STATE_OPTIONS: SelectionOption[] = [
  opt('pending', 'قيد الإصدار', 'Issuing', 'info'),
  opt('open', 'مستحقة', 'Open', 'warn'),
  opt('paid', 'مدفوعة', 'Paid', 'ok'),
  opt('cancelled', 'ملغاة', 'Cancelled', 'muted'),
  opt('credited', 'ملغاة بإشعار دائن', 'Credited', 'muted'),
  opt('failed', 'تعذّر إصدارها', 'Failed', 'bad'),
];
export const SAAS_INVOICE_KIND_OPTIONS: SelectionOption[] = [
  opt('initial', 'أول فترة', 'First period'),
  opt('renewal', 'تجديد', 'Renewal'),
  opt('reactivation', 'إعادة تفعيل', 'Reactivation'),
  opt('manual', 'يدوية', 'Manual'),
  opt('change', 'ترقية أو مساحة إضافية', 'Upgrade or extra storage'),
];
export const SAAS_INVOICE_CANCEL_REASON_OPTIONS: SelectionOption[] = [
  opt('lock', 'إغلاق المركز', 'Center locked'),
  opt('plan_change', 'تغيير الباقة أو الفترة', 'Plan or period change'),
  opt('env_switch', 'تغيير بيئة mediafish', 'mediafish environment switch'),
  opt('admin', 'إجراء إداري', 'Admin action'),
  opt('owner', 'إلغاء من مالك المركز', 'Cancelled by the owner'),
  opt('odoo', 'من mediafish', 'In mediafish'),
  opt('mode_switch', 'تغيير طريقة الدفع على المنصة', 'Payment mode switch'),
  opt('missing_in_odoo', 'غير موجودة في mediafish (أُغلقت محليًا)', 'Missing in mediafish (closed locally)'),
];
export const SAAS_PAYMENT_METHOD_OPTIONS: SelectionOption[] = [
  opt('card', 'بطاقة بنكية', 'Card'),
  opt('pay_at_fawry', 'الدفع في منافذ فوري', 'Pay at Fawry'),
  opt('wallet', 'محفظة إلكترونية', 'Mobile wallet'),
  opt('myfawry', 'تطبيق myFawry', 'myFawry'),
  opt('bank', 'تحويل بنكي', 'Bank transfer'),
  opt('manual', 'تسوية يدوية', 'Manual'),
  opt('other', 'أخرى', 'Other'),
];
/** a kind, not a signal: plain chips */
export const ODOO_ENVIRONMENT_OPTIONS: SelectionOption[] = [opt('test', 'تجريبية', 'Test'), opt('production', 'فعلية', 'Production')];
const RECONCILE_STATUS_OPTIONS = [opt('ok', 'مطابقة', 'Matched', 'ok'), opt('fixed', 'صُحّحت تلقائيًا', 'Fixed', 'info'), opt('mismatch', 'غير مطابقة', 'Mismatch', 'bad')];

/**
 * «فواتير الاشتراكات»: a read-only mirror of `billing_invoices` (Phase 2). Created and changed only by the billing
 * service (commerce/billing/**) and the console actions (API.platform.billing.*). The pay / PDF links (secret-bearing)
 * and the pending reference are never fields of the model.
 */
export const saasInvoiceModel: ModelDef = {
  name: 'saas-invoice', table: 'saasInvoices', scope: 'platform', icon: 'receipt-text',
  label: { one: { ar: 'فاتورة اشتراك', en: 'Subscription invoice' }, many: { ar: 'فواتير الاشتراكات', en: 'Subscription invoices' } },
  rec: 'number', order: 'id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    number: { type: 'char', label: { ar: 'رقم الفاتورة', en: 'Invoice no.' }, readonly: true, search: true, sort: true, list: true, exp: true },
    tenantId: { type: 'many2one', label: { ar: 'المركز', en: 'Center' }, readonly: true, relation: { model: 'tenant', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    kind: { type: 'selection', label: { ar: 'النوع', en: 'Kind' }, options: SAAS_INVOICE_KIND_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'State' }, options: SAAS_INVOICE_STATE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    environment: { type: 'selection', label: { ar: 'بيئة mediafish', en: 'mediafish environment' }, options: ODOO_ENVIRONMENT_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    planId: { type: 'many2one', label: { ar: 'الباقة', en: 'Plan' }, readonly: true, relation: { model: 'saas-plan', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    period: { type: 'selection', label: { ar: 'الفترة', en: 'Period' }, options: SAAS_PERIOD_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    periodStart: { type: 'date', label: { ar: 'بداية الفترة', en: 'Period start' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    periodEnd: { type: 'date', label: { ar: 'نهاية الفترة', en: 'Period end' }, readonly: true, sort: true, list: true, exp: true },
    expectedGross: { type: 'money', label: { ar: 'المبلغ شامل الضريبة', en: 'Amount incl. VAT' }, readonly: true, list: true, exp: true },
    amountResidual: { type: 'money', label: { ar: 'المتبقي', en: 'Amount due' }, readonly: true, list: 'optional', exp: true },
    invoiceDate: { type: 'date', label: { ar: 'تاريخ الفاتورة', en: 'Invoice date' }, readonly: true, filter: true, sort: true, list: 'optional', exp: true },
    dueDate: { type: 'date', label: { ar: 'تاريخ الاستحقاق', en: 'Due date' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    paidAt: { type: 'datetime', label: { ar: 'تاريخ السداد', en: 'Paid on' }, readonly: true, filter: true, sort: true, list: 'optional', exp: true },
    odooName: { type: 'char', label: { ar: 'رقم الفاتورة في mediafish', en: 'mediafish number' }, readonly: true, search: true, list: 'optional', exp: true },
    odooPaymentState: { type: 'char', label: { ar: 'حالة السداد في mediafish', en: 'mediafish payment state' }, readonly: true, filter: true, list: 'optional' },
    cancelReason: { type: 'selection', label: { ar: 'سبب الإلغاء', en: 'Cancel reason' }, options: SAAS_INVOICE_CANCEL_REASON_OPTIONS, readonly: true, filter: true, list: 'optional', exp: true },
    reconcileStatus: { type: 'selection', label: { ar: 'المطابقة', en: 'Reconciliation' }, options: RECONCILE_STATUS_OPTIONS, readonly: true, filter: true, list: 'optional' },
    lastPulledAt: { type: 'datetime', label: { ar: 'آخر تحديث من mediafish', en: 'Last pulled from mediafish' }, readonly: true, list: 'optional' },
    /** cart payments (W2): a mirror invoice's order (empty = an invoice-mode invoice) — the list's order tag */
    orderId: { type: 'many2one', label: { ar: 'الطلب', en: 'Order' }, readonly: true, relation: { model: 'saas-order', display: 'number', importKeys: [] }, filter: true, list: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'open', group: 'state', label: { ar: 'مستحقة', en: 'Open' }, domain: ['state', 'in', ['pending', 'open']] },
    { key: 'paid', group: 'state', label: { ar: 'مدفوعة', en: 'Paid' }, domain: ['state', '=', 'paid'] },
    { key: 'void', group: 'state', label: { ar: 'ملغاة', en: 'Void' }, domain: ['state', 'in', ['cancelled', 'credited', 'failed']] },
    { key: 'mismatch', group: 'reconcile', label: { ar: 'غير مطابقة', en: 'Mismatch' }, domain: ['reconcileStatus', '=', 'mismatch'] },
    { key: 'production', group: 'environment', label: { ar: 'الفعلية', en: 'Production' }, domain: ['environment', '=', 'production'] },
  ],
};

/** «مدفوعات الاشتراكات»: the payments Odoo reported for each invoice (from pulled get_invoice answers); read-only. */
export const saasPaymentModel: ModelDef = {
  name: 'saas-payment', table: 'saasPayments', scope: 'platform', icon: 'banknote',
  label: { one: { ar: 'دفعة اشتراك', en: 'Subscription payment' }, many: { ar: 'مدفوعات الاشتراكات', en: 'Subscription payments' } },
  rec: 'odooPaymentRef', order: 'id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    invoiceId: { type: 'many2one', label: { ar: 'الفاتورة', en: 'Invoice' }, readonly: true, relation: { model: 'saas-invoice', display: 'number', importKeys: [] }, filter: true, list: true, exp: true },
    odooPaymentRef: { type: 'char', label: { ar: 'مرجع الدفعة في mediafish', en: 'mediafish payment ref' }, readonly: true, search: true, list: true, exp: true },
    amount: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, list: true, exp: true },
    method: { type: 'selection', label: { ar: 'طريقة الدفع', en: 'Method' }, options: SAAS_PAYMENT_METHOD_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    providerReference: { type: 'char', label: { ar: 'مرجع فوري', en: 'Provider reference' }, readonly: true, search: true, list: 'optional', exp: true },
    paymentDate: { type: 'date', label: { ar: 'تاريخ الدفع', en: 'Payment date' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    createdAt: CREATED_AT,
  },
};

/* ------------------------------------------------------------------ cart payments (C0, saas-orders.ts) */

export const SAAS_ORDER_STATE_OPTIONS: SelectionOption[] = [
  opt('draft', 'قيد الإنشاء', 'Draft', 'info'),
  opt('awaiting_payment', 'بانتظار الدفع', 'Awaiting payment', 'warn'),
  opt('pending', 'دفع قيد التأكيد', 'Payment pending', 'info'),
  opt('paid', 'مدفوع', 'Paid', 'ok'),
  opt('failed', 'تعذّر إنشاؤه', 'Failed', 'bad'),
  opt('cancelled', 'ملغى', 'Cancelled', 'muted'),
  opt('expired', 'منتهي الصلاحية', 'Expired', 'muted'),
];
export const SAAS_ORDER_CANCEL_REASON_OPTIONS: SelectionOption[] = [
  opt('lock', 'إغلاق المركز', 'Center locked'),
  opt('plan_change', 'تغيير الباقة أو الفترة', 'Plan or period change'),
  opt('env_switch', 'تغيير بيئة mediafish', 'mediafish environment switch'),
  opt('admin', 'إجراء إداري', 'Admin action'),
  opt('owner', 'إلغاء من مالك المركز', 'Cancelled by the owner'),
  opt('odoo', 'من mediafish', 'In mediafish'),
  opt('mode_switch', 'تغيير طريقة الدفع على المنصة', 'Payment mode switch'),
  opt('expired', 'انتهت صلاحيته', 'Expired'),
  opt('repriced', 'انتهى يوم عرض السعر', 'Quote day ended'),
];
export const SAAS_CART_METHOD_OPTIONS: SelectionOption[] = [
  opt('card', 'بطاقة بنكية', 'Card'),
  opt('pay_at_fawry', 'الدفع في منافذ فوري', 'Pay at Fawry'),
  opt('wallet', 'محفظة إلكترونية', 'Mobile wallet'),
  opt('myfawry', 'تطبيق myFawry', 'myFawry'),
];

/**
 * «طلبات الاشتراك»: a read-only mirror of `billing_orders` (cart payments). Created and changed only by the billing
 * service (commerce/billing/orders/**) and the console's order actions (API.platform.billing.orderAction). The current
 * attempt (`attempt` jsonb), the refs and anything secret-bearing are never fields of the model.
 */
export const saasOrderModel: ModelDef = {
  name: 'saas-order', table: 'saasOrders', scope: 'platform', icon: 'shopping-cart',
  label: { one: { ar: 'طلب اشتراك', en: 'Subscription order' }, many: { ar: 'طلبات الاشتراك', en: 'Subscription orders' } },
  rec: 'number', order: 'id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    number: { type: 'char', label: { ar: 'رقم الطلب', en: 'Order no.' }, readonly: true, search: true, sort: true, list: true, exp: true },
    tenantId: { type: 'many2one', label: { ar: 'المركز', en: 'Center' }, readonly: true, relation: { model: 'tenant', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    kind: { type: 'selection', label: { ar: 'النوع', en: 'Kind' }, options: SAAS_INVOICE_KIND_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'State' }, options: SAAS_ORDER_STATE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    environment: { type: 'selection', label: { ar: 'بيئة mediafish', en: 'mediafish environment' }, options: ODOO_ENVIRONMENT_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    period: { type: 'selection', label: { ar: 'الفترة', en: 'Period' }, options: SAAS_PERIOD_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    periodStart: { type: 'date', label: { ar: 'بداية الفترة', en: 'Period start' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    periodEnd: { type: 'date', label: { ar: 'نهاية الفترة', en: 'Period end' }, readonly: true, sort: true, list: true, exp: true },
    expectedGross: { type: 'money', label: { ar: 'المبلغ شامل الضريبة', en: 'Amount incl. VAT' }, readonly: true, list: true, exp: true },
    dueDate: { type: 'date', label: { ar: 'تاريخ الاستحقاق', en: 'Due date' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    method: { type: 'selection', label: { ar: 'طريقة الدفع', en: 'Method' }, options: SAAS_CART_METHOD_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    attemptNo: { type: 'int', label: { ar: 'محاولات الدفع', en: 'Payment attempts' }, readonly: true, list: 'optional', exp: true },
    paidAt: { type: 'datetime', label: { ar: 'تاريخ السداد', en: 'Paid on' }, readonly: true, filter: true, sort: true, list: 'optional', exp: true },
    invoiceId: { type: 'many2one', label: { ar: 'الفاتورة', en: 'Invoice' }, readonly: true, relation: { model: 'saas-invoice', display: 'number', importKeys: [] }, list: 'optional', exp: true },
    cancelReason: { type: 'selection', label: { ar: 'سبب الإلغاء', en: 'Cancel reason' }, options: SAAS_ORDER_CANCEL_REASON_OPTIONS, readonly: true, filter: true, list: 'optional', exp: true },
    reconcileStatus: { type: 'selection', label: { ar: 'المطابقة', en: 'Reconciliation' }, options: RECONCILE_STATUS_OPTIONS, readonly: true, filter: true, list: 'optional' },
    lastPulledAt: { type: 'datetime', label: { ar: 'آخر تحديث من mediafish', en: 'Last pulled from mediafish' }, readonly: true, list: 'optional' },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'live', group: 'state', label: { ar: 'قائمة', en: 'Live' }, domain: ['state', 'in', ['draft', 'awaiting_payment', 'pending']] },
    { key: 'paid', group: 'state', label: { ar: 'مدفوعة', en: 'Paid' }, domain: ['state', '=', 'paid'] },
    { key: 'void', group: 'state', label: { ar: 'ملغاة أو منتهية', en: 'Void' }, domain: ['state', 'in', ['cancelled', 'expired', 'failed']] },
    { key: 'mismatch', group: 'reconcile', label: { ar: 'غير مطابقة', en: 'Mismatch' }, domain: ['reconcileStatus', '=', 'mismatch'] },
    { key: 'production', group: 'environment', label: { ar: 'الفعلية', en: 'Production' }, domain: ['environment', '=', 'production'] },
  ],
};

/* ------------------------------------------------------------------ leads and signups */

/** «العملاء المحتملون» (leads from /demo, /contact, pricing and assisted signups). Created by the public forms. */
export const leadModel: ModelDef = {
  name: 'lead', table: 'leads', scope: 'platform', icon: 'contact-round',
  label: { one: { ar: 'عميل محتمل', en: 'Lead' }, many: { ar: 'العملاء المحتملون', en: 'Leads' } },
  rec: 'name', order: 'lastInboundAt desc, id desc', searchText: true, exportable: true,
  crud: { delete: false },
  defaultFilters: ['open'],
  fields: {
    number: { type: 'char', label: { ar: 'الرقم', en: 'Number' }, readonly: true, search: true, list: true, exp: true },
    name: { type: 'char', label: { ar: 'الاسم', en: 'Name' }, required: true, search: true, sort: true, list: true, exp: true, maxLen: 120 },
    phoneE164: { type: 'phone', label: { ar: 'رقم المحمول', en: 'Mobile' }, validator: 'egMobile', search: true, list: true, exp: true },
    email: { type: 'email', label: { ar: 'البريد الإلكتروني', en: 'Email' }, validator: 'email', list: 'optional', exp: true },
    centerName: { type: 'char', label: { ar: 'اسم المركز', en: 'Center name' }, search: true, list: true, exp: true },
    kind: { type: 'selection', label: { ar: 'نوع الطلب', en: 'Kind' }, options: LEAD_KIND_OPTIONS, required: true, filter: true, groupBy: true, list: true, exp: true },
    lastInboundAt: { type: 'datetime', label: { ar: 'آخر تواصل من العميل', en: 'Last contact from customer' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    signupStage: { type: 'selection', label: { ar: 'مرحلة التسجيل', en: 'Signup stage' }, options: SIGNUP_STATUS_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: LEAD_STATUS_OPTIONS, required: true, default: 'new', filter: true, groupBy: true, list: true, exp: true },
    governorate: { type: 'selection', label: { ar: 'المحافظة', en: 'Governorate' }, options: GOVERNORATE_OPTIONS, filter: true, groupBy: true, list: 'optional', exp: true },
    studentsRange: { type: 'selection', label: { ar: 'عدد الطلاب التقريبي', en: 'Students' }, options: STUDENTS_RANGE_OPTIONS, filter: true, groupBy: true, list: 'optional', exp: true },
    message: { type: 'text', label: { ar: 'الرسالة', en: 'Message' }, widget: 'textarea', maxLen: 2000, exp: true },
    preferredTime: { type: 'char', label: { ar: 'الوقت المناسب للتواصل', en: 'Preferred time' }, exp: true },
    assignedTo: { type: 'many2one', label: { ar: 'المسؤول', en: 'Assigned to' }, relation: { model: 'platform-admin', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    nextFollowUpAt: { type: 'datetime', label: { ar: 'موعد المتابعة التالي', en: 'Next follow-up' }, filter: true, sort: true, list: true, exp: true },
    lang: { type: 'selection', label: { ar: 'اللغة', en: 'Language' }, options: LANG_OPTIONS, readonly: true, filter: true, list: 'optional' },
    sourcePath: { type: 'char', label: { ar: 'الصفحة', en: 'Source page' }, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    tenantId: { type: 'many2one', label: { ar: 'المركز', en: 'Center' }, readonly: true, relation: { model: 'tenant', display: 'nameAr', importKeys: [] }, filter: true },
    signupId: { type: 'many2one', label: { ar: 'طلب التسجيل', en: 'Signup' }, readonly: true, relation: { model: 'signup', display: 'ownerName', importKeys: [] } },
    utm: { type: 'json', label: { ar: 'مصدر الزيارة', en: 'UTM' }, readonly: true },
    ...CAMPAIGN_FIELDS,
    consent: { type: 'json', label: { ar: 'الموافقات', en: 'Consent' }, readonly: true },
    closedAt: { type: 'datetime', label: { ar: 'تاريخ الإغلاق', en: 'Closed on' }, readonly: true, filter: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'open', group: 'status', label: { ar: 'مفتوح', en: 'Open' }, domain: ['status', 'in', ['new', 'contacted', 'demo_scheduled', 'qualified']] },
    { key: 'new', group: 'status', label: { ar: 'جديد', en: 'New' }, domain: ['status', '=', 'new'] },
    { key: 'mine', group: 'owner', label: { ar: 'المسندة إليّ', en: 'Assigned to me' }, domain: ['assignedTo', '=', '$uid'] },
    { key: 'unassigned', group: 'owner', label: { ar: 'غير مسندة', en: 'Unassigned' }, domain: ['assignedTo', 'not set'] },
  ],
};

export const leadActivityModel: ModelDef = {
  name: 'lead-activity', table: 'leadActivities', scope: 'platform', icon: 'message-square-text',
  label: { one: { ar: 'نشاط متابعة', en: 'Lead activity' }, many: { ar: 'أنشطة المتابعة', en: 'Lead activities' } },
  rec: 'id', order: 'at desc',
  crud: { delete: false },
  fields: {
    leadId: { type: 'many2one', label: { ar: 'العميل المحتمل', en: 'Lead' }, required: true, relation: { model: 'lead', display: 'name', importKeys: [] }, filter: true, list: true },
    at: { type: 'datetime', label: { ar: 'الوقت', en: 'At' }, readonly: true, sort: true, filter: true, list: true },
    adminId: { type: 'many2one', label: { ar: 'بواسطة', en: 'By' }, readonly: true, relation: { model: 'platform-admin', display: 'name', importKeys: [] }, filter: true, list: true },
    kind: {
      type: 'selection', label: { ar: 'النوع', en: 'Kind' }, required: true, filter: true, groupBy: true, list: true,
      options: [opt('note', 'ملاحظة', 'Note'), opt('call', 'مكالمة', 'Call'), opt('whatsapp', 'واتساب', 'WhatsApp'), opt('status', 'تغيير الحالة', 'Status change'), opt('demo', 'عرض توضيحي', 'Demo'), opt('inbound', 'تواصل جديد من العميل', 'New contact from customer')],
    },
    leadKind: { type: 'selection', label: { ar: 'نوع الطلب', en: 'Request kind' }, options: LEAD_KIND_OPTIONS, readonly: true, filter: true },
    sourcePath: { type: 'char', label: { ar: 'الصفحة', en: 'Source page' }, readonly: true },
    body: { type: 'text', label: { ar: 'التفاصيل', en: 'Details' }, widget: 'textarea', maxLen: 2000, list: true },
    dueAt: { type: 'datetime', label: { ar: 'موعد المتابعة', en: 'Due' }, filter: true, sort: true, list: true },
  },
};

/** «طلبات التسجيل» (read-only; assisted signups are approved or rejected with API.platform.signups.action). */
export const signupModel: ModelDef = {
  name: 'signup', table: 'signups', scope: 'platform', icon: 'user-round-plus',
  label: { one: { ar: 'طلب تسجيل', en: 'Signup' }, many: { ar: 'طلبات التسجيل', en: 'Signups' } },
  rec: 'ownerName', order: 'id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    ownerName: { type: 'char', label: { ar: 'اسم المالك', en: 'Owner' }, readonly: true, search: true, list: true, exp: true },
    phoneE164: { type: 'phone', label: { ar: 'رقم المحمول', en: 'Mobile' }, readonly: true, search: true, list: true, exp: true },
    centerNameAr: { type: 'char', label: { ar: 'اسم المركز', en: 'Center name' }, readonly: true, search: true, list: true, exp: true },
    centerNameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, readonly: true, list: 'optional', exp: true },
    slug: { type: 'char', label: { ar: 'المعرّف', en: 'Slug' }, readonly: true, search: true, list: true, exp: true },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: SIGNUP_STATUS_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    governorate: { type: 'selection', label: { ar: 'المحافظة', en: 'Governorate' }, options: GOVERNORATE_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    studentsRange: { type: 'selection', label: { ar: 'عدد الطلاب التقريبي', en: 'Students' }, options: STUDENTS_RANGE_OPTIONS, readonly: true, filter: true, list: 'optional', exp: true },
    planCode: { type: 'char', label: { ar: 'الباقة', en: 'Plan' }, readonly: true, filter: true, list: 'optional', exp: true },
    periodPref: { type: 'selection', label: { ar: 'الفترة المفضلة', en: 'Preferred period' }, options: SAAS_PERIOD_OPTIONS, readonly: true, list: 'optional' },
    // the wizard's language = the owner's language in the new center (platform migration 0004; empty on older rows)
    lang: { type: 'selection', label: { ar: 'اللغة', en: 'Language' }, options: LANG_OPTIONS, readonly: true, filter: true, list: 'optional', exp: true },
    tenantId: { type: 'many2one', label: { ar: 'المركز', en: 'Center' }, readonly: true, relation: { model: 'tenant', display: 'nameAr', importKeys: [] }, filter: true, list: 'optional' },
    utm: { type: 'json', label: { ar: 'مصدر الزيارة', en: 'UTM' }, readonly: true },
    ...CAMPAIGN_FIELDS,
    error: { type: 'text', label: { ar: 'الخطأ', en: 'Error' }, readonly: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'awaiting', group: 'status', label: { ar: 'بانتظار الاعتماد', en: 'Awaiting approval' }, domain: ['status', '=', 'awaiting_approval'] },
    { key: 'done', group: 'status', label: { ar: 'تم', en: 'Done' }, domain: ['status', '=', 'done'] },
    { key: 'failed', group: 'status', label: { ar: 'فشل', en: 'Failed' }, domain: ['status', '=', 'failed'] },
  ],
};

/* ------------------------------------------------------------------ CMS (cms.ts) */

/**
 * Blog and help posts: the engine lists and creates them and edits their metadata; the Markdown body, SEO and the
 * status change only through API.platform.cms.postDraft / postPublish (If-Match), hence read-only here.
 */
export const cmsPostModel: ModelDef = {
  name: 'cms-post', table: 'cmsPosts', scope: 'platform', icon: 'newspaper',
  label: { one: { ar: 'مقال', en: 'Post' }, many: { ar: 'المقالات', en: 'Posts' } },
  rec: 'slug', order: 'id desc', searchText: true,
  crud: { delete: false },
  fields: {
    titleAr: { type: 'char', label: { ar: 'العنوان', en: 'Title (AR)' }, sql: lAr('title'), search: true, sort: true, list: true },
    titleEn: { type: 'char', label: { ar: 'العنوان بالإنجليزية', en: 'Title (EN)' }, sql: lEn('title'), list: 'optional' },
    title: { type: 'json', label: { ar: 'العنوان', en: 'Title' }, required: true, widget: 'bilingual', maxLen: 200 },
    kind: { type: 'selection', label: { ar: 'القسم', en: 'Kind' }, options: CMS_POST_KIND_OPTIONS, required: true, filter: true, groupBy: true, list: true },
    slug: { type: 'char', label: { ar: 'المعرّف في الرابط', en: 'Slug' }, required: true, search: true, list: true, maxLen: 120 },
    categoryId: { type: 'many2one', label: { ar: 'التصنيف', en: 'Category' }, relation: { model: 'cms-category', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: CMS_STATUS_OPTIONS, readonly: true, filter: true, groupBy: true, list: true },
    excerpt: { type: 'json', label: { ar: 'الملخص', en: 'Excerpt' }, widget: 'bilingual', maxLen: 300 },
    authorName: { type: 'json', label: { ar: 'الكاتب', en: 'Author' }, widget: 'bilingual', maxLen: 80 },
    tags: { type: 'tags', label: { ar: 'الوسوم', en: 'Tags' }, filter: true },
    featured: { type: 'bool', label: { ar: 'مميز', en: 'Featured' }, filter: true, list: 'optional' },
    publishAt: { type: 'datetime', label: { ar: 'موعد النشر', en: 'Publish at' }, readonly: true, sort: true, list: 'optional' },
    publishedAt: { type: 'datetime', label: { ar: 'تاريخ النشر', en: 'Published on' }, readonly: true, filter: true, sort: true, list: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'blog', group: 'kind', label: { ar: 'المدونة', en: 'Blog' }, domain: ['kind', '=', 'blog'] },
    { key: 'help', group: 'kind', label: { ar: 'مركز المساعدة', en: 'Help center' }, domain: ['kind', '=', 'help'] },
    { key: 'drafts', group: 'status', label: { ar: 'المسودات', en: 'Drafts' }, domain: ['status', '=', 'draft'] },
    { key: 'published', group: 'status', label: { ar: 'المنشورة', en: 'Published' }, domain: ['status', '=', 'published'] },
  ],
};

export const cmsCategoryModel: ModelDef = {
  name: 'cms-category', table: 'cmsCategories', scope: 'platform', icon: 'folder-tree',
  label: { one: { ar: 'تصنيف', en: 'Category' }, many: { ar: 'التصنيفات', en: 'Categories' } },
  rec: 'nameAr', order: 'sort asc', archivable: true,
  crud: { delete: false },
  fields: {
    nameAr: { type: 'char', label: { ar: 'الاسم', en: 'Name (AR)' }, sql: lAr('name'), search: true, sort: true, list: true },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, sql: lEn('name'), list: 'optional' },
    name: { type: 'json', label: { ar: 'الاسم', en: 'Name' }, required: true, widget: 'bilingual', maxLen: 80 },
    kind: { type: 'selection', label: { ar: 'القسم', en: 'Kind' }, options: CMS_POST_KIND_OPTIONS, required: true, filter: true, groupBy: true, list: true },
    slug: { type: 'char', label: { ar: 'المعرّف في الرابط', en: 'Slug' }, required: true, search: true, list: true, maxLen: 120 },
    description: { type: 'json', label: { ar: 'الوصف', en: 'Description' }, widget: 'bilingual', maxLen: 300 },
    icon: { type: 'char', label: { ar: 'الأيقونة', en: 'Icon' }, widget: 'icon' },
    sort: { type: 'int', label: { ar: 'الترتيب', en: 'Order' }, sort: true, list: true },
    active: ACTIVE_FIELD,
  },
};

/** «إعادة التوجيه» (301 rows are also created automatically when a published slug changes). */
export const cmsRedirectModel: ModelDef = {
  name: 'cms-redirect', table: 'cmsRedirects', scope: 'platform', icon: 'corner-up-right',
  label: { one: { ar: 'إعادة توجيه', en: 'Redirect' }, many: { ar: 'إعادة التوجيه', en: 'Redirects' } },
  rec: 'fromPath', order: 'id desc',
  fields: {
    fromPath: { type: 'char', label: { ar: 'من المسار', en: 'From' }, required: true, search: true, list: true, maxLen: 300 },
    toPath: { type: 'char', label: { ar: 'إلى', en: 'To' }, required: true, search: true, list: true, maxLen: 500 },
    // `smallint` column: an int (selection values are strings and would never match the stored number); 301 = permanent,
    // 302 = temporary. A2's hook also refuses anything but CMS_REDIRECT_CODES and checks the paths (cms.ts).
    code: { type: 'int', label: { ar: 'رمز التوجيه (301 دائم، 302 مؤقت)', en: 'Code (301 permanent, 302 temporary)' }, required: true, min: 301, max: 302, default: 301, list: true },
    auto: { type: 'bool', label: { ar: 'تلقائية', en: 'Automatic' }, readonly: true, filter: true, list: true },
    createdAt: CREATED_AT,
  },
};

/* ------------------------------------------------------------------ operations */

/**
 * The platform_audit actions named in words (/admin/audit «سجل العمليات»: the list, its filters and groups, the entry
 * dialog). An open list (`openOptions`): the engine's `<model>.<create|update|delete|archive>` rows and any later
 * action are valid values too, shown as their code.
 */
export const PLATFORM_AUDIT_ACTION_OPTIONS: SelectionOption[] = [
  opt('tenant.created', 'إنشاء مركز', 'Center created'),
  opt('tenant.provisioned', 'اكتمال تجهيز مركز', 'Center provisioned'),
  opt('tenant.provision_failed', 'تعذّر تجهيز مركز', 'Center provisioning failed'),
  opt('tenant.retry', 'إعادة تجهيز مركز', 'Center provisioning retried'),
  opt('tenant.migrated', 'تشغيل ترحيلات مركز', 'Center migrations run'),
  opt('tenant.suspended', 'إيقاف مركز', 'Center suspended'), opt('tenant.activated', 'تفعيل مركز', 'Center activated'),
  opt('domain.added', 'إضافة نطاق', 'Domain added'), opt('domain.verified', 'توثيق نطاق', 'Domain verified'),
  opt('domain.removed', 'حذف نطاق', 'Domain removed'),
  opt('domain.claim_expired', 'انتهاء مهلة توثيق نطاق', 'Domain verification expired'),
  opt('signup.awaiting_approval', 'طلب تسجيل بانتظار الاعتماد', 'Signup awaiting approval'),
  opt('signup.approved', 'اعتماد طلب تسجيل', 'Signup approved'),
  opt('signup.rejected', 'رفض طلب تسجيل', 'Signup rejected'),
  opt('signup.done', 'اكتمال طلب تسجيل', 'Signup completed'),
  opt('subscription.extend-trial', 'تمديد الفترة التجريبية', 'Trial extended'),
  opt('subscription.exempt', 'أيام مجانية', 'Complimentary days'),
  opt('subscription.set-founding', 'تغيير وضع المركز المؤسس', 'Founding status changed'),
  opt('subscription.set-plan', 'تغيير الباقة أو المدة', 'Plan or period changed'),
  opt('subscription.force-state', 'تغيير حالة الاشتراك يدويًا', 'Subscription state forced'),
  opt('subscription.note', 'ملاحظة على الاشتراك', 'Subscription note'),
  opt('staff.created', 'إضافة عضو إلى الفريق', 'Staff member added'),
  opt('staff.updated', 'تعديل بيانات عضو', 'Staff member updated'),
  opt('staff.archived', 'أرشفة عضو', 'Staff member archived'),
  opt('staff.restored', 'إعادة تفعيل عضو', 'Staff member restored'),
  opt('staff.password_reset', 'إعادة تعيين كلمة مرور عضو', 'Staff password reset'),
  // Phase 2 (A4): two-step verification
  opt('staff.totp_reset', 'إعادة ضبط التحقق بخطوتين لعضو', 'Staff two-step verification reset'),
  opt('auth.totp_enabled', 'تفعيل التحقق بخطوتين', 'Two-step verification turned on'),
  opt('auth.totp_disabled', 'إيقاف التحقق بخطوتين', 'Two-step verification turned off'),
  opt('auth.totp_recovery_regenerated', 'إنشاء رموز استرداد جديدة', 'Recovery codes regenerated'),
  opt('auth.totp_recovery_used', 'الدخول برمز استرداد', 'Recovery code used'),
  opt('auth.totp_failed', 'رمز تحقق خاطئ', 'Wrong verification code'),
  opt('auth.owner_password_reset', 'إعادة تعيين كلمة مرور مالك المركز برمز التحقق', 'Center owner password reset (verification code)'),
  // Phase 2 (B1): the console's invoice actions
  opt('billing.invoice.resync', 'مزامنة فاتورة اشتراك', 'Subscription invoice synced'),
  opt('billing.invoice.cancel', 'إلغاء فاتورة اشتراك', 'Subscription invoice cancelled'),
  opt('billing.invoice.credit', 'إشعار دائن لفاتورة اشتراك', 'Subscription invoice credited'),
  opt('billing.invoice.refresh-link', 'تحديث رابط الدفع', 'Pay link refreshed'),
  opt('billing.invoice.cancel-reference', 'إلغاء الرقم المرجعي', 'Payment reference cancelled'),
  opt('billing.invoice.issue', 'إصدار فاتورة اشتراك', 'Subscription invoice issued'),
  opt('billing.invoice_close_missing', 'إغلاق فاتورة اشتراك محليًا (غير موجودة في mediafish)', 'Subscription invoice closed locally (missing in mediafish)'),
  opt('settings.updated', 'تعديل إعداد للمنصة', 'Platform setting changed'),
  opt('secret.set', 'تعديل مفتاح سري', 'Secret changed'), opt('ops_alert.acked', 'إغلاق تنبيه', 'Alert acknowledged'),
  opt('odoo.ping', 'اختبار الاتصال بـ mediafish', 'mediafish connection test'),
  opt('odoo.test_otp', 'إرسال رمز تجريبي', 'Test code sent'),
  // written by the server CLI (cli/odoo-credentials.ts), labelled so the console never shows its code
  opt('odoo.credentials', 'حفظ مفاتيح الاتصال بـ mediafish', 'mediafish keys saved'),
];

export const platformAuditModel: ModelDef = {
  name: 'platform-audit', table: 'platformAudit', scope: 'platform', icon: 'scroll-text',
  label: { one: { ar: 'سجل إجراء', en: 'Audit entry' }, many: { ar: 'سجل العمليات', en: 'Audit log' } },
  rec: 'action', order: 'at desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    at: { type: 'datetime', label: { ar: 'الوقت', en: 'At' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month'], list: true, exp: true },
    adminId: { type: 'many2one', label: { ar: 'بواسطة', en: 'By' }, readonly: true, relation: { model: 'platform-admin', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    action: {
      type: 'selection', label: { ar: 'الإجراء', en: 'Action' }, options: PLATFORM_AUDIT_ACTION_OPTIONS, openOptions: true, readonly: true, search: true,
      filter: true, groupBy: true, list: true, exp: true,
    },
    tenantId: { type: 'many2one', label: { ar: 'المركز', en: 'Center' }, readonly: true, relation: { model: 'tenant', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    details: { type: 'json', label: { ar: 'التفاصيل', en: 'Details' }, readonly: true },
    ip: { type: 'char', label: { ar: 'عنوان IP', en: 'IP' }, readonly: true, list: 'optional' },
  },
};

/** «التنبيهات» for the platform team (provisioning failures, OTP budgets, reserved-slug collisions, centers without a subscription…). */
export const opsAlertModel: ModelDef = {
  name: 'ops-alert', table: 'opsAlerts', scope: 'platform', icon: 'siren',
  label: { one: { ar: 'تنبيه', en: 'Alert' }, many: { ar: 'التنبيهات', en: 'Alerts' } },
  rec: 'kind', order: 'lastAt desc',
  crud: { create: false, update: false, delete: false },
  defaultFilters: ['open'],
  fields: {
    kind: { type: 'char', label: { ar: 'النوع', en: 'Kind' }, readonly: true, search: true, filter: true, groupBy: true, list: true },
    severity: { type: 'selection', label: { ar: 'الأهمية', en: 'Severity' }, options: OPS_SEVERITY_OPTIONS, readonly: true, filter: true, groupBy: true, list: true },
    subject: { type: 'char', label: { ar: 'الموضوع', en: 'Subject' }, readonly: true, search: true, list: true },
    details: { type: 'json', label: { ar: 'التفاصيل', en: 'Details' }, readonly: true },
    count: { type: 'int', label: { ar: 'عدد المرات', en: 'Count' }, readonly: true, list: true },
    firstAt: { type: 'datetime', label: { ar: 'أول مرة', en: 'First seen' }, readonly: true, sort: true, list: 'optional' },
    lastAt: { type: 'datetime', label: { ar: 'آخر مرة', en: 'Last seen' }, readonly: true, filter: true, sort: true, list: true },
    ackedBy: { type: 'many2one', label: { ar: 'أُغلق بواسطة', en: 'Acknowledged by' }, readonly: true, relation: { model: 'platform-admin', display: 'name', importKeys: [] }, list: 'optional' },
    ackedAt: { type: 'datetime', label: { ar: 'تاريخ الإغلاق', en: 'Acknowledged on' }, readonly: true, filter: true, list: 'optional' },
  },
  filters: [
    { key: 'open', group: 'state', label: { ar: 'مفتوحة', en: 'Open' }, domain: ['ackedAt', 'not set'] },
    { key: 'critical', group: 'severity', label: { ar: 'حرجة', en: 'Critical' }, domain: ['severity', '=', 'critical'] },
  ],
};
