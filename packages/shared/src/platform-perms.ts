/**
 * Platform staff roles «فريق المنصة» (docs/SAAS-DESIGN.md §5.6, decision 15): `platform_admins.role` → permissions.
 * PlatformAccounts (auth/accounts.ts, A3) maps a signed-in admin's role through platformPermsFor(); `@Can(...)` on
 * `/api/platform/*` routes and the generic engine on the platform host check them with hasPerm() (perms.ts): `*`,
 * an exact permission, or `<model>:*`. Engine permissions are `<platform model>:<action>` (registry/platform.ts);
 * the special ones are listed in PLATFORM_SPECIAL_PERMS. TOTP becomes mandatory for owner and accounting (Phase 2).
 */
import type { L } from './i18n.js';

export const PLATFORM_ROLES = ['owner', 'sales', 'support', 'accounting', 'content'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const isPlatformRole = (r: unknown): r is PlatformRole => (PLATFORM_ROLES as readonly unknown[]).includes(r);

export const PLATFORM_ROLE_LABELS: Record<PlatformRole, L> = {
  owner: { ar: 'المالك', en: 'Owner' },
  sales: { ar: 'المبيعات', en: 'Sales' },
  support: { ar: 'الدعم الفني', en: 'Support' },
  accounting: { ar: 'الحسابات', en: 'Accounting' },
  content: { ar: 'المحتوى', en: 'Content' },
};

/** Permissions that are not `<model>:<action>` of a platform engine model. */
export const PLATFORM_SPECIAL_PERMS: Record<string, L> = {
  'dashboard:read': { ar: 'عرض لوحة المؤشرات', en: 'View the dashboard' },
  /** create a center, retry provisioning, run migrations, suspend / activate */
  'tenant:provision': { ar: 'تجهيز المراكز وإدارتها', en: 'Provision and manage centers' },
  /**
   * «إعادة تهيئة» and «حذف المركز» (center-wipe.ts): granted to no role, so only the owner (`*`) has it — support keeps
   * tenant:provision but never wipes a center
   */
  'tenant:wipe': { ar: 'إعادة تهيئة المراكز وحذفها', en: 'Reset and delete centers' },
  'subscription:extend_trial': { ar: 'تمديد الفترة التجريبية', en: 'Extend trials' },
  /** every override of §4.6 (complimentary days, founding, plan change, forced state, notes) */
  'subscription:override': { ar: 'تعديل اشتراكات المراكز', en: 'Override center subscriptions' },
  'signup:approve': { ar: 'اعتماد طلبات التسجيل', en: 'Approve signups' },
  'cms:edit': { ar: 'تحرير محتوى الموقع', en: 'Edit site content' },
  'cms:publish': { ar: 'نشر محتوى الموقع', en: 'Publish site content' },
  'media:manage': { ar: 'إدارة مكتبة الوسائط', en: 'Manage the media library' },
  'ops-alert:ack': { ar: 'إغلاق التنبيهات', en: 'Acknowledge alerts' },
  /** Odoo «اختبار الاتصال» and «إرسال رمز تجريبي»; the billing readiness checklist «جاهزية الفوترة» (Phase 2) */
  'integrations:test': { ar: 'اختبار التكاملات', en: 'Test integrations' },
  /**
   * Phase 2 console invoice actions (API.platform.billing.invoiceAction / issue): pull now, cancel, credit, refresh the
   * pay link, cancel a pending reference, issue an invoice. `saas-invoice:*` (accounting) and `*` (owner) include it.
   */
  'saas-invoice:manage': { ar: 'إدارة فواتير اشتراكات المراكز', en: 'Manage center subscription invoices' },
  /** platform settings (signup, lifecycle, enforcement, OTP, billing.testTenantIds): owner only */
  'settings:platform': { ar: 'إعدادات المنصة', en: 'Platform settings' },
  /** write-only secrets (analytics keys): owner only */
  'secrets:manage': { ar: 'إدارة المفاتيح السرية', en: 'Manage secrets' },
  /** create platform staff and change their roles: owner only */
  'staff:manage': { ar: 'إدارة فريق المنصة', en: 'Manage platform staff' },
};

const read = (...models: string[]) => models.map((m) => `${m}:read`);
const all = (...models: string[]) => models.map((m) => `${m}:*`);

/**
 * §5.6 roles table. The owner has everything. Every role reads `platform-admin` (the team list: names in the lead
 * assignee, activity, audit and alert pickers); creating, editing and archiving staff stays the owner's (staff:manage).
 */
export const PLATFORM_ROLE_PERMS: Record<PlatformRole, readonly string[]> = {
  owner: ['*'],
  sales: [
    'dashboard:read', ...all('lead', 'lead-activity'), ...read('signup', 'tenant', 'tenant-domain', 'saas-subscription', 'saas-plan', 'saas-plan-price', 'saas-addon', 'saas-addon-price', 'platform-admin'),
    'signup:approve',
  ],
  support: [
    // Phase 2: support also reads the invoices and payments of the center-detail panel (payment questions); no actions
    'dashboard:read', ...read('tenant', 'saas-subscription', 'saas-plan', 'saas-plan-price', 'saas-addon', 'saas-addon-price', 'signup', 'ops-alert', 'platform-admin', 'saas-invoice', 'saas-payment', 'saas-order'),
    'tenant:update',
    ...all('tenant-domain'), 'tenant:provision', 'subscription:extend_trial',
  ],
  accounting: [
    'dashboard:read', ...all('saas-subscription', 'saas-plan', 'saas-plan-price', 'saas-addon', 'saas-addon-price', 'saas-invoice', 'saas-payment', 'saas-order'), ...read('tenant', 'tenant-domain', 'ops-alert', 'platform-audit', 'platform-admin'),
    'subscription:override', 'subscription:extend_trial', 'ops-alert:ack', 'integrations:test',
  ],
  content: ['dashboard:read', ...all('cms-post', 'cms-category', 'cms-redirect'), 'cms:edit', 'cms:publish', 'media:manage', ...read('lead', 'platform-admin')],
};

/** The permissions of a role; an unknown role gets none (never `*`). */
export const platformPermsFor = (role: string | null | undefined): readonly string[] => (isPlatformRole(role) ? PLATFORM_ROLE_PERMS[role] : []);

/** Roles that must enrol TOTP before billing goes to production (Phase 2, A4). */
export const TOTP_REQUIRED_ROLES: readonly PlatformRole[] = ['owner', 'accounting'];
