import type { L } from './i18n.js';
import type { ModelDef } from './model.js';
import { MODELS } from './registry/index.js';

export const CRUD_ACTIONS = ['read', 'create', 'update', 'delete', 'import', 'export'] as const;
export type CrudAction = (typeof CRUD_ACTIONS)[number];

/** Permission strings: `${model}:${action}` plus the special ones below. `*` = everything. */
export const SPECIAL_PERMS: Record<string, L> = {
  'attendance:mark': { ar: 'تسجيل الحضور', en: 'Mark attendance' },
  'payment:collect': { ar: 'تحصيل المدفوعات', en: 'Collect payments' },
  'payment:void': { ar: 'إلغاء الإيصالات', en: 'Void payments' },
  /** refunds («استرداد»): paying money back, withdrawing the student, «إلغاء الاسترداد» */
  'payment:refund': { ar: 'استرداد المبالغ', en: 'Refund payments' },
  'settings:center': { ar: 'إعدادات المركز', en: 'Center settings' },
  'users:manage': { ar: 'إدارة المستخدمين', en: 'Manage users' },
  'report:finance': { ar: 'التقارير المالية', en: 'Finance reports' },
  'reminder:send': { ar: 'إرسال رسائل واتساب', en: 'Send WhatsApp reminders' },
  /** «الدرجات»: enter exam scores on the exam sheet (session marks need attendance:mark) */
  'exam:mark': { ar: 'إدخال درجات الاختبارات', en: 'Enter exam scores' },
  /** WhatsApp messages with session marks and exam results (and absences from the user's own sheets) */
  'result:send': { ar: 'إرسال الدرجات والنتائج', en: 'Send marks and results' },
  'announcement:send': { ar: 'إرسال الإعلانات', en: 'Send announcements' },
  /** LMS keys, environment, instance, catalog and course mappings (docs/LMS.md) */
  'lms:manage': { ar: 'إدارة التكامل مع المنصة التعليمية', en: 'Manage the LMS integration' },
  /** LMS subscription actions (retry, skip), «رقم حساب المنصة», account lookup */
  'lms:sync': { ar: 'متابعة اشتراكات المنصة', en: 'Follow up LMS subscriptions' },
  /**
   * «جهاز الحضور الذاتي»: the student scans their own card at the door (POST API.kiosk.checkIn). Meant for a device
   * account holding nothing else (isKioskOnly in pos.ts: that account only ever sees /kiosk). Never seeded on a staff role.
   */
  'kiosk:checkin': { ar: 'الحضور الذاتي بالبطاقة', en: 'Self check-in by card (kiosk)' },
  /**
   * «الموقع الإلكتروني» (center websites, Phase 3; site/center-dto.ts): `site:edit` = drafts, settings, theme, media,
   * the public tabs of teachers (with teacher:update) and groups (with group:update); `site:publish` = publish pages and
   * the site. Never for a teacher-limited user, whatever their roles grant (canEditSite / canPublishSite). The website's
   * inquiries «طلبات الالتحاق» are the engine model `site-inquiry` (site-inquiry:read / :update), not a special one.
   */
  /**
   * «أجهزة الكمبيوتر» (desktop.ts, D1): approving the center's PCs for the desktop app, renaming and revoking them. Never for
   * a teacher-limited user, whatever their roles grant (canManagePcs). The owner and the seeded admin hold it.
   */
  'pc:manage': { ar: 'إدارة أجهزة الكمبيوتر', en: 'Manage the center\'s PCs' },
  'site:edit': { ar: 'تعديل الموقع الإلكتروني', en: 'Edit the website' },
  'site:publish': { ar: 'نشر الموقع الإلكتروني', en: 'Publish the website' },
  /**
   * «بوابة الطلاب وأولياء الأمور» (Phase 4, portal.ts PORTAL_PERMS): `portal:manage` = the center's portal settings (and
   * ending every portal session; the processor notice is accepted by the OWNER only); `portal:access` = the student
   * page's «البوابة» panel (second guardians, «منع الوصول», login links + QR, a phone's sessions). Never for a
   * teacher-limited user (canManagePortal / canManagePortalAccess).
   */
  'portal:manage': { ar: 'إدارة بوابة الطلاب وأولياء الأمور', en: 'Manage the student and guardian portal' },
  'portal:access': { ar: 'إدارة دخول الطلاب وأولياء الأمور إلى البوابة', en: 'Manage portal access for students and guardians' },
  /**
   * «واتساب للأعمال» (Phase 5, whatsapp.ts / chat.ts): `whatsapp:manage` = the center's own WhatsApp Business number
   * (credentials, templates, automatic sends, deleting a conversation; the processor notice is accepted by the OWNER
   * only); `chat:read` = the inbox «المحادثات» (conversations, messages, media); `chat:reply` = answering, starting a
   * conversation, assigning, closing, «إيقاف الرسائل لهذا الرقم». Never for a teacher-limited user, whatever their roles
   * grant (canManageWhatsApp / canReadChat / canReplyChat): teachers keep their one-click sends, never the replies.
   */
  'whatsapp:manage': { ar: 'إدارة واتساب للأعمال', en: 'Manage WhatsApp Business' },
  'chat:read': { ar: 'عرض محادثات واتساب', en: 'Read WhatsApp conversations' },
  'chat:reply': { ar: 'الرد على محادثات واتساب', en: 'Reply to WhatsApp conversations' },
  /**
   * «التعلّم» (Phase 9, learning/perms.ts LEARNING_PERMS; the roles editor lists them only while the platform made learning
   * available to the center): `learning:manage` = every course, the settings, grants, the students' PINs, devices and
   * protection alerts (never a teacher-limited user: canManageLearning); `learning:teach` = authoring courses, lessons,
   * banks and quizzes (a teacher-limited user only their own); `quiz:grade` = attempts and grading (scoped likewise).
   */
  'learning:manage': { ar: 'إدارة التعلّم', en: 'Manage learning' },
  'learning:teach': { ar: 'إعداد المقررات والاختبارات الإلكترونية', en: 'Author courses and online quizzes' },
  'quiz:grade': { ar: 'تصحيح الاختبارات الإلكترونية', en: 'Grade online quizzes' },
  /**
   * «الكتب والمذكرات» (inventory.ts INV_PERMS; never a teacher-limited user): `book:sell` = sell and hand over at the
   * reception (a paid line also needs payment:collect — book:sell alone hands over free copies only); `book:return` =
   * returns; `stock:manage` = receiving, adjustments and stock counts.
   */
  'book:sell': { ar: 'بيع الكتب والمذكرات وتسليمها', en: 'Sell and hand over books' },
  'book:return': { ar: 'مرتجعات الكتب والمذكرات', en: 'Book returns' },
  'stock:manage': { ar: 'إدارة المخزون', en: 'Manage stock' },
  /**
   * «الحسابات» (accounting.ts ACC_PERMS, docs/ACCOUNTING.md; never a teacher-limited user): `acc:read` = reports, the
   * journal and the chart; `acc:journal` = manual journals, the chart's edits and the accounting settings; `acc:close` =
   * the period lock «إقفال الفترة» (ACC-2; reopening a locked period is the owner's only); `cash:shift` = one's own cash shift and the POS cash in / out; `cash:transfer` = back-office
   * transfers between treasuries; `expense:approve` = approving the expenses over the limit. Recording expenses and other
   * income are the models' `expense:create` / `income:create`.
   */
  'acc:read': { ar: 'عرض الحسابات والتقارير المالية', en: 'View accounts and financial reports' },
  'acc:journal': { ar: 'القيود اليدوية وشجرة الحسابات', en: 'Manual journals and the chart of accounts' },
  'acc:close': { ar: 'إقفال الفترات المحاسبية', en: 'Lock accounting periods' },
  'cash:shift': { ar: 'وردية الصندوق وإيداع وسحب النقدية', en: 'Cash shift and cash in / out' },
  'cash:transfer': { ar: 'التحويل بين الخزائن', en: 'Transfers between treasuries' },
  'expense:approve': { ar: 'اعتماد المصروفات', en: 'Approve expenses' },
};

/** «الحسابات»: the model permissions of each default role (tenant migration 0025 grants existing centers the same). */
export const ACC_SECRETARY_PERMS = [
  'cash:shift', 'expense:create', 'income:create', 'expense:read', 'income:read', 'cash-transfer:read', 'cash-session:read',
] as const;
export const ACC_ACCOUNTANT_PERMS = [
  'acc:read', 'acc:journal', 'cash:shift', 'cash:transfer', 'expense:approve',
  'acc-account:read', 'acc-account:export', 'acc-entry:read', 'acc-entry:export', 'acc-line:read', 'acc-line:export',
  'expense:read', 'expense:create', 'expense:export', 'income:read', 'income:create', 'income:export',
  'cash-transfer:read', 'cash-transfer:export', 'cash-session:read', 'cash-session:export',
  // ACC-2 (tenant migration 0026 grants existing centers): vendor bills and payments (create = record, delete = void),
  // and the vendors themselves (inv_suppliers grew into general vendors)
  'vendor-bill:read', 'vendor-bill:create', 'vendor-bill:delete', 'vendor-bill:export',
  'vendor-payment:read', 'vendor-payment:create', 'vendor-payment:delete', 'vendor-payment:export',
  'inv-supplier:create', 'inv-supplier:update',
] as const;
export const ACC_ADMIN_SPECIALS = ['acc:read', 'acc:journal', 'acc:close', 'cash:shift', 'cash:transfer', 'expense:approve'] as const;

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

/**
 * LMS integration (lms.ts): `lms:manage` = keys, environment, mappings; `lms:sync` = subscriptions and student accounts.
 * Teacher-limited users never get either, whatever their roles say (defense in depth: credentials trigger billable
 * actions on the LMS).
 */
/** «أجهزة الكمبيوتر» (desktop.ts): never a teacher-limited user. */
export function canManagePcs(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'pc:manage');
}
export function canManageLms(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'lms:manage');
}
export function canSyncLms(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'lms:sync');
}
/** GET API.lms.status / mappings: either LMS permission. */
export function canSeeLms(u: PermUser | null | undefined): boolean {
  return canManageLms(u) || canSyncLms(u);
}

/**
 * Refunds («استرداد»): payment:refund, never for a teacher-limited user whatever their roles grant (teachers never see
 * money; a refund also withdraws the student from every group, including other teachers').
 */
export function canRefund(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'payment:refund');
}

/** The website builder (site:edit): never a teacher-limited user. */
export function canEditSite(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'site:edit');
}
/** Publishing the website (site:publish): never a teacher-limited user. */
export function canPublishSite(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'site:publish');
}

/** The portal's settings (portal:manage): never a teacher-limited user. */
export function canManagePortal(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'portal:manage');
}
/** The student page's «البوابة» panel (portal:access): never a teacher-limited user. */
export function canManagePortalAccess(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'portal:access');
}

/** The center's WhatsApp Business number, templates and automatic sends (whatsapp:manage): never a teacher-limited user. */
export function canManageWhatsApp(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'whatsapp:manage');
}
/** The inbox «المحادثات» (chat:read): never a teacher-limited user (teachers never see replies). */
export function canReadChat(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'chat:read');
}
/** Answering in the inbox (chat:reply, which needs chat:read too): never a teacher-limited user. */
export function canReplyChat(u: PermUser | null | undefined): boolean {
  return canReadChat(u) && userCan(u, 'chat:reply');
}

/**
 * The actions the roles matrix offers for a model: read always; create / update / delete unless the model switches
 * them off in `crud` (then only custom endpoints write) — or lists them in `grantable` because a custom endpoint
 * checks that permission; import / export when the model allows them.
 */
export function roleMatrixActions(m: ModelDef): CrudAction[] {
  const grantable = new Set<string>(m.grantable ?? []);
  const write = (a: 'create' | 'update' | 'delete') => m.crud?.[a] !== false || grantable.has(a);
  return CRUD_ACTIONS.filter((a) =>
    a === 'read' || (a === 'import' ? !!m.importable : a === 'export' ? !!m.exportable : write(a)));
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
    permissions: Object.keys(MODELS).flatMap((m) => CRUD_ACTIONS.map((a) => perm(m, a))).concat(['attendance:mark', 'payment:collect', 'payment:void', 'payment:refund', 'settings:center', 'users:manage', 'report:finance', 'reminder:send', 'announcement:send', 'lms:manage', 'lms:sync', 'exam:mark', 'result:send', 'kiosk:checkin', 'pc:manage', 'site:edit', 'site:publish', 'portal:manage', 'portal:access', 'whatsapp:manage', 'chat:read', 'chat:reply', 'learning:manage', 'learning:teach', 'quiz:grade', 'book:sell', 'book:return', 'stock:manage', ...ACC_ADMIN_SPECIALS]),
  },
  {
    key: 'secretary', nameAr: 'السكرتير', nameEn: 'Secretary',
    permissions: [
      ...readAll([...BASE_READ, 'student-plan', 'installment', 'payment']),
      ...['student', 'group', 'enrollment', 'session', 'saved-filter', 'import-template'].flatMap((m) => [perm(m, 'create'), perm(m, 'update')]),
      'student:import', 'student:export', 'group:export', 'enrollment:import', 'attendance:export', 'saved-filter:delete',
      'attendance:mark', 'attendance:update', 'payment:collect', 'reminder:send',
      'lms:sync', 'lms-subscription:read',
      'exam:read', 'exam:create', 'exam:update', 'exam-result:read', 'exam-result:export', 'exam:mark', 'result:send',
      // the front desk answers the website's inquiries «طلبات الالتحاق» (tenant migration 0013 grants existing centers)
      'site-inquiry:read', 'site-inquiry:update',
      // the front desk gives guardians their portal login links and second numbers (tenant migration 0014 grants existing centers)
      'portal:access',
      // the front desk answers guardians in the WhatsApp inbox «المحادثات» (tenant migration 0015 grants existing centers)
      'chat:read', 'chat:reply',
      // «الكتب والمذكرات»: sells and hands over at the reception (tenant migration 0022 grants existing centers)
      'book:sell', 'inv-item:read', 'inv-order:read', 'inv-free-grant:read',
      // «الحسابات»: her own shift, expenses up to the limit and other income at the reception (tenant migration 0025)
      ...ACC_SECRETARY_PERMS,
    ],
  },
  {
    key: 'accountant', nameAr: 'المحاسب', nameEn: 'Accountant',
    permissions: [
      ...readAll([...BASE_READ, 'student-plan', 'installment', 'payment', 'audit-log']),
      'payment:collect', 'payment:void', 'payment:refund', 'refund:read', 'refund:export', 'payment:export', 'installment:export', 'installment:update', 'student-plan:update',
      'payment-plan:create', 'payment-plan:update', 'saved-filter:create', 'saved-filter:update', 'saved-filter:delete', 'report:finance',
      'reminder:send', 'lms:sync', 'lms-subscription:read',
      'exam:read', 'exam-result:read', 'result:send',
      // «الكتب والمذكرات»: returns and the reports (tenant migration 0022 grants existing centers)
      'book:return', 'inv-item:read', 'inv-order:read', 'inv-order:export', 'inv-order-line:read', 'inv-move:read', 'inv-move:export',
      'inv-free-grant:read', 'inv-receipt:read', 'inv-count:read', 'inv-supplier:read',
      // «الحسابات»: everything but the period lock (tenant migration 0025 grants existing centers)
      ...ACC_ACCOUNTANT_PERMS,
    ],
  },
  {
    key: 'teacher', nameAr: 'المدرس', nameEn: 'Teacher',
    permissions: [
      ...readAll(['student', 'group', 'enrollment', 'session', 'attendance', 'saved-filter']), 'attendance:mark', 'attendance:update', 'session:update', 'saved-filter:create', 'saved-filter:delete',
      'exam:read', 'exam:create', 'exam:update', 'exam:delete', 'exam-result:read', 'exam:mark', 'result:send',
      // «التعلّم» (Phase 9): their own courses and quizzes (tenant migration 0017 grants existing centers)
      'learning:teach', 'quiz:grade',
    ],
  },
  {
    key: 'assistant', nameAr: 'المساعد', nameEn: 'Assistant',
    // «التعلّم» (Phase 9): quiz:grade (tenant migration 0017 grants existing centers); «الكتب والمذكرات»: book:sell without
    // payment:collect = hands over free copies only (tenant migration 0022 grants existing centers)
    permissions: [
      ...readAll(['student', 'group', 'enrollment', 'session', 'attendance', 'saved-filter']), 'attendance:mark', 'saved-filter:create', 'exam:read', 'exam-result:read', 'exam:mark', 'quiz:grade',
      'book:sell', 'inv-item:read',
    ],
  },
  /**
   * The self check-in device «جهاز الحضور الذاتي» (tenant migration 0011 adds it to existing centers; a custom role
   * already named `kiosk` is left as it is). Only kiosk:checkin: no student list, no money, no marks.
   */
  { key: 'kiosk', nameAr: 'جهاز الحضور الذاتي', nameEn: 'Self check-in kiosk', permissions: ['kiosk:checkin'] },
];
