import type { L } from './i18n.js';
import { MODELS } from './registry/index.js';

export const CRUD_ACTIONS = ['read', 'create', 'update', 'delete', 'import', 'export'] as const;
export type CrudAction = (typeof CRUD_ACTIONS)[number];

/** Permission strings: `${model}:${action}` plus the special ones below. `*` = everything. */
export const SPECIAL_PERMS: Record<string, L> = {
  'attendance:mark': { ar: 'تسجيل الحضور', en: 'Mark attendance' },
  'payment:collect': { ar: 'تحصيل المدفوعات', en: 'Collect payments' },
  'payment:void': { ar: 'إلغاء الإيصالات', en: 'Void payments' },
  'settings:center': { ar: 'إعدادات المركز', en: 'Center settings' },
  'users:manage': { ar: 'إدارة المستخدمين', en: 'Manage users' },
  'report:finance': { ar: 'التقارير المالية', en: 'Finance reports' },
  'reminder:send': { ar: 'إرسال رسائل واتساب', en: 'Send WhatsApp reminders' },
  'announcement:send': { ar: 'إرسال الإعلانات', en: 'Send announcements' },
};

export const perm = (model: string, action: CrudAction | string): string => `${model}:${action}`;

export function hasPerm(perms: readonly string[] | ReadonlySet<string>, p: string): boolean {
  const has = (x: string) => (perms instanceof Set ? perms.has(x) : (perms as readonly string[]).includes(x));
  return has('*') || has(p) || has(p.split(':')[0] + ':*');
}

/** The parts of a signed-in user the permission rules look at (SessionUser on the web, AuthUser on the API). */
export interface PermUser {
  isOwner: boolean;
  roles: readonly string[];
  perms: readonly string[] | ReadonlySet<string>;
}

/** Owner, or has the permission (`*`, exact, or `model:*`). */
export function userCan(u: PermUser | null | undefined, p: string): boolean {
  return !!u && (u.isOwner || hasPerm(u.perms, p));
}

/**
 * Teacher record rule (the registry's `teacherId = $teacher_id` rule for role 'teacher'): a non-owner with the
 * 'teacher' role only sees their own groups' sessions and records, and never money.
 */
export function isTeacherLimited(u: Pick<PermUser, 'isOwner' | 'roles'>): boolean {
  return !u.isOwner && u.roles.includes('teacher');
}

/** All permission strings (for the role editor matrix). */
export function allPermissions(): string[] {
  const out: string[] = [];
  for (const m of Object.keys(MODELS)) for (const a of CRUD_ACTIONS) out.push(perm(m, a));
  return [...out, ...Object.keys(SPECIAL_PERMS)];
}

const readAll = (models: string[]) => models.map((m) => perm(m, 'read'));
const BASE_READ = ['student', 'group', 'enrollment', 'session', 'attendance', 'teacher', 'subject', 'grade', 'room', 'payment-plan', 'saved-filter', 'import-template'];

export interface RoleSeed {
  key: string;
  nameAr: string;
  nameEn: string;
  permissions: string[];
}

export const SEEDED_ROLES: RoleSeed[] = [
  { key: 'owner', nameAr: 'المالك', nameEn: 'Owner', permissions: ['*'] },
  {
    key: 'admin', nameAr: 'مدير المركز', nameEn: 'Administrator',
    permissions: Object.keys(MODELS).flatMap((m) => CRUD_ACTIONS.map((a) => perm(m, a))).concat(['attendance:mark', 'payment:collect', 'payment:void', 'settings:center', 'users:manage', 'report:finance', 'reminder:send', 'announcement:send']),
  },
  {
    key: 'secretary', nameAr: 'السكرتير', nameEn: 'Secretary',
    permissions: [
      ...readAll([...BASE_READ, 'student-plan', 'installment', 'payment']),
      ...['student', 'group', 'enrollment', 'session', 'saved-filter', 'import-template'].flatMap((m) => [perm(m, 'create'), perm(m, 'update')]),
      'student:import', 'student:export', 'group:export', 'enrollment:import', 'attendance:export', 'saved-filter:delete',
      'attendance:mark', 'attendance:update', 'payment:collect', 'reminder:send',
    ],
  },
  {
    key: 'accountant', nameAr: 'المحاسب', nameEn: 'Accountant',
    permissions: [
      ...readAll([...BASE_READ, 'student-plan', 'installment', 'payment', 'audit-log']),
      'payment:collect', 'payment:void', 'payment:export', 'installment:export', 'installment:update', 'student-plan:update',
      'payment-plan:create', 'payment-plan:update', 'saved-filter:create', 'saved-filter:update', 'saved-filter:delete', 'report:finance',
      'reminder:send',
    ],
  },
  {
    key: 'teacher', nameAr: 'المدرس', nameEn: 'Teacher',
    permissions: [...readAll(['student', 'group', 'enrollment', 'session', 'attendance', 'saved-filter']), 'attendance:mark', 'attendance:update', 'session:update', 'saved-filter:create', 'saved-filter:delete'],
  },
  {
    key: 'assistant', nameAr: 'المساعد', nameEn: 'Assistant',
    permissions: [...readAll(['student', 'group', 'enrollment', 'session', 'attendance', 'saved-filter']), 'attendance:mark', 'saved-filter:create'],
  },
];
