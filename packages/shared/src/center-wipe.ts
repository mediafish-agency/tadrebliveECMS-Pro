/**
 * «إعادة تهيئة بيانات المركز» and «حذف المركز» (owner decision 2026-10-27; docs/CONTRACTS.md «إعادة تهيئة المركز
 * وحذفه»): ONE asynchronous wipe engine (apps/api/src/platform/wipe/**), three entry points.
 *
 *  - the center OWNER's reset (`/settings/reset` on the center host; API.centerReset.*): a fresh start. The center (slug,
 *    addresses, domains), its subscription and invoices and the owner's sign-in (mobile + password) stay; everything else
 *    goes — students, groups, staff, attendance, fees, marks, learning content and videos, the website's pages and
 *    images, WhatsApp chats and the WhatsApp connection. Several warnings, the typed slug, then a one-time code to the
 *    owner's own mobile (purpose `center_reset`). Behind the platform setting `centerReset.owner` (off by default).
 *  - the console's «إعادة تهيئة» (the same reset, `tenant:wipe`, a typed slug and a reason) and «حذف المركز»: the center is
 *    ARCHIVED — the tax-law records stay (billing_*, the subscription and its events, platform_audit, a minimal `tenants`
 *    row: slug, names, db_name), everything else is deleted. Its live invoice / order is voided first, its subscription
 *    ended; a live payment reference refuses the delete (409 center_payment_pending).
 * Before any wipe a verified safety dump of the center's database is taken (kept WIPE_DUMP_KEEP_DAYS days, then deleted
 * automatically; restore is the platform's, docs/OPS.md §18). Each run is a `tenant_wipes` row; while it runs the center's
 * status is `resetting` and its hosts answer 503 `tenant_resetting` (`tenant_reset_failed` after a failure once something
 * was destroyed, until the console resumes it).
 */
import type { L } from './i18n.js';

export const TENANT_WIPE_KINDS = ['reset', 'delete'] as const;
export type TenantWipeKind = (typeof TENANT_WIPE_KINDS)[number];

/** queued → running → done | failed (a failure after the drop is resumed by the console: back to running). */
export const TENANT_WIPE_STATES = ['queued', 'running', 'done', 'failed'] as const;
export type TenantWipeState = (typeof TENANT_WIPE_STATES)[number];

/**
 * The steps, in order. `collect`, `dump` and `billing` destroy nothing (a failure there puts the center back in its
 * previous status); from `detach` on (the WhatsApp connection and the published site are gone) a failure leaves it
 * `resetting` until a resume.
 */
export const TENANT_WIPE_STEPS = ['collect', 'dump', 'billing', 'detach', 'drop', 'storage', 'rebuild', 'cleanup', 'finish'] as const;
export type TenantWipeStep = (typeof TENANT_WIPE_STEPS)[number];

/** The steps of each kind (a reset never touches billing; a delete never rebuilds). */
export const TENANT_WIPE_PLAN: Readonly<Record<TenantWipeKind, readonly TenantWipeStep[]>> = {
  reset: ['collect', 'dump', 'detach', 'drop', 'storage', 'rebuild', 'finish'],
  delete: ['collect', 'dump', 'billing', 'detach', 'drop', 'storage', 'cleanup', 'finish'],
};

/** The first step that destroys something: a failure at it or after it keeps the center `resetting`. */
export const TENANT_WIPE_POINT_OF_NO_RETURN: TenantWipeStep = 'detach';

export const TENANT_WIPE_STEP_LABELS: Readonly<Record<TenantWipeStep, L>> = {
  collect: { ar: 'قراءة بيانات المركز', en: "Reading the center's facts" },
  dump: { ar: 'نسخة الأمان', en: 'Safety copy' },
  billing: { ar: 'إلغاء الفواتير المفتوحة وإنهاء الاشتراك', en: 'Voiding open invoices and ending the subscription' },
  detach: { ar: 'فصل الموقع وواتساب', en: 'Detaching the website and WhatsApp' },
  drop: { ar: 'حذف قاعدة البيانات', en: 'Deleting the database' },
  storage: { ar: 'حذف الملفات', en: 'Deleting the files' },
  rebuild: { ar: 'إنشاء بيانات المركز من جديد', en: "Creating the center's data again" },
  cleanup: { ar: 'أرشفة المركز', en: 'Archiving the center' },
  finish: { ar: 'الانتهاء', en: 'Finishing' },
};

export type TenantWipeStepState = 'pending' | 'running' | 'done' | 'failed';

/** Days a safety dump is kept before the hourly prune deletes it. */
export const WIPE_DUMP_KEEP_DAYS = 7;
/** A wipe job running longer than this is flagged on /admin/health. */
export const WIPE_STUCK_MINUTES = 30;
/** The nightly off-site mirror's per-night delete cap (deploy/ecms-backup.sh OFFSITE_MAX_DELETE): above it an ops alert. */
export const WIPE_OFFSITE_DELETE_CAP = 1000;

/** What the center holds, shown before a wipe (and kept on the job: what was deleted). Counts only, nothing personal. */
export interface CenterWipeCounts {
  students: number;
  groups: number;
  /** users other than the owner */
  staff: number;
  payments: number;
  lessons: number;
  videos: number;
}

/** A finished job's counts: the center's (before the drop) and the files the storage purge deleted. */
export interface TenantWipeResultCounts extends Partial<CenterWipeCounts> {
  files?: number;
}

/** One job (GET API.platform.tenantWipes; the console's job panel). No personal data. */
export interface TenantWipeDto {
  id: number;
  tenantId: number;
  kind: TenantWipeKind;
  /** `owner:<userId>` | `admin:<adminId>` */
  actor: string;
  /** the console's typed reason (null for an owner's reset) */
  reason: string | null;
  state: TenantWipeState;
  /** the step running or failed (null before the first) */
  step: TenantWipeStep | null;
  steps: { step: TenantWipeStep; state: TenantWipeStepState; at: string | null }[];
  counts: TenantWipeResultCounts;
  /** the safety dump's file name (never a path), its size and when it is deleted; null before the dump */
  dumpFile: string | null;
  dumpBytes: number | null;
  dumpExpiresAt: string | null;
  dumpDeletedAt: string | null;
  error: string | null;
  /** the job failed at or after `detach` (TENANT_WIPE_POINT_OF_NO_RETURN) and may be resumed («استكمال») */
  resumable: boolean;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

/** The billing facts of a delete's preview (the console's «حذف المركز» dialog). */
export interface TenantWipeBillingFacts {
  /** the subscription's state (null: none) */
  subscriptionState: string | null;
  billingMode: string | null;
  /** the live invoice / order a delete voids (number), or null */
  liveOffer: { kind: 'invoice' | 'order'; number: string } | null;
  /** a live payment reference: the delete answers 409 center_payment_pending until it is cancelled or expires */
  paymentPending: boolean;
  /** invoices of the center (kept by a delete) */
  invoices: number;
}

/** GET API.platform.tenantWipePreview(id) (`tenant:read`). */
export interface TenantWipePreview {
  tenantId: number;
  slug: string;
  status: string;
  /** null when the center's database is not reachable (a failed center) */
  counts: CenterWipeCounts | null;
  sitePublished: boolean;
  whatsappConnected: boolean;
  billing: TenantWipeBillingFacts;
  /** which actions the status allows now */
  canReset: boolean;
  canDelete: boolean;
  /** the live or resumable job, else null */
  live: TenantWipeDto | null;
  /** the archived center's delete (date, reason), else null */
  archived: { at: string; reason: string | null } | null;
}

/** POST API.platform.tenantReset(id) / tenantDelete(id) → 202 TenantWipeDto. */
export interface TenantWipeRequest {
  /** the center's slug, typed */
  slug: string;
  /** why (audited): 2–500 characters */
  reason: string;
}
export const TENANT_WIPE_REASON_MIN = 2;
export const TENANT_WIPE_REASON_MAX = 500;

/* ------------------------------------------------------------------ the owner's reset (center host) */

/** The one-time code of an owner's reset (otp_challenges, purpose `center_reset`, per center). */
export const CENTER_RESET_LIMITS = {
  codeLength: 6,
  /** a code works for 10 minutes */
  codeTtlSec: 600,
  /** wrong codes per code */
  maxAttempts: 5,
  /** between two codes */
  resendCooldownSec: 60,
  /** codes per center (and per number) in a rolling hour */
  perCenterPerHour: 3,
  perPhonePerHour: 3,
  /** codes from one address in a rolling hour (every center) */
  perIpPerHour: 10,
} as const;

/** GET API.centerReset.info (the owner only). */
export interface CenterResetInfo {
  /** the platform setting `centerReset.owner` (the section is hidden while off) */
  enabled: boolean;
  counts: CenterWipeCounts;
  sitePublished: boolean;
  whatsappConnected: boolean;
  /** the center's slug, to be typed */
  slug: string;
  /** the owner's mobile, masked (+2010****0001) */
  maskedPhone: string;
  /** a code can be sent now (OTP delivery on) */
  otpAvailable: boolean;
}

/** POST API.centerReset.code */
export interface CenterResetCodeRequest {
  /** the slug, typed */
  confirm: string;
  lang?: 'ar' | 'en';
}
export interface CenterResetCodeResponse {
  ok: true;
  maskedPhone: string;
  resendAfterSec: number;
  expiresInSec: number;
}

/** POST API.centerReset.confirm → 202 */
export interface CenterResetConfirmRequest {
  confirm: string;
  code: string;
}
export interface CenterResetConfirmResponse {
  ok: true;
  wipeId: number;
  message: L;
}

export const CENTER_RESET_STARTED_MESSAGE: L = {
  ar: 'بدأت إعادة تهيئة بيانات المركز. سيتوقف النظام دقائق قليلة.',
  en: "The center's data is being reset. The system will be unavailable for a few minutes.",
};

/** The sign-in page after a reset (`/login?reset=1`). */
export const CENTER_RESET_DONE_MESSAGE: L = {
  ar: 'تمت إعادة تهيئة بيانات المركز. سجّل الدخول بكلمة المرور نفسها.',
  en: "The center's data was reset. Sign in with the same password.",
};

/** Errors of API.centerReset.* (ApiError.code). */
export const CENTER_RESET_ERRORS = {
  owner_only: { status: 403, message: { ar: 'إعادة تهيئة بيانات المركز متاحة لمالك المركز فقط.', en: "Only the center's owner can reset its data." } },
  center_reset_off: { status: 403, message: { ar: 'إعادة تهيئة بيانات المركز غير متاحة الآن.', en: "Resetting the center's data is not available right now." } },
  reset_confirm_mismatch: { status: 422, message: { ar: 'الاسم المختصر الذي كتبته لا يطابق اسم المركز.', en: "The slug you typed does not match the center's." } },
  otp_unavailable: { status: 503, message: { ar: 'تعذّر إرسال الرمز الآن؛ حاول بعد قليل.', en: 'The code cannot be sent right now. Please try again shortly.' } },
  reset_too_soon: { status: 429, message: { ar: 'انتظر قليلًا قبل طلب رمز جديد.', en: 'Please wait a little before asking for a new code.' } },
  reset_rate_limited: { status: 429, message: { ar: 'طُلبت رموز كثيرة. حاول مرة أخرى بعد ساعة.', en: 'Too many codes were requested. Please try again in an hour.' } },
  reset_code_invalid: { status: 422, message: { ar: 'رمز التحقق غير صحيح أو انتهت صلاحيته.', en: 'The verification code is wrong or has expired.' } },
  reset_code_locked: { status: 429, message: { ar: 'تكررت المحاولات الخاطئة. اطلب رمزًا جديدًا.', en: 'Too many wrong codes. Please ask for a new one.' } },
  wipe_in_progress: { status: 409, message: { ar: 'تجري إعادة تهيئة بيانات المركز بالفعل.', en: "The center's data is already being reset." } },
  tenant_bad_state: { status: 409, message: { ar: 'لا يمكن تنفيذ هذا الإجراء والمركز في حالته الحالية', en: 'Not allowed in the current center status' } },
} as const satisfies Record<string, { status: number; message: L }>;
export type CenterResetErrorCode = keyof typeof CENTER_RESET_ERRORS;

/** Errors of the console's wipe endpoints (ApiError.code). */
export const TENANT_WIPE_ERRORS = {
  wipe_confirm_mismatch: { status: 422, message: { ar: 'الاسم المختصر الذي كتبته لا يطابق اسم المركز.', en: "The slug you typed does not match the center's." } },
  wipe_in_progress: { status: 409, message: { ar: 'توجد عملية جارية على هذا المركز بالفعل.', en: 'A job is already running on this center.' } },
  tenant_bad_state: { status: 409, message: { ar: 'لا يمكن تنفيذ هذا الإجراء والمركز في حالته الحالية', en: 'Not allowed in the current center status' } },
  center_payment_pending: {
    status: 409,
    message: {
      ar: 'لدى المركز رقم مرجعي للدفع لم ينتهِ بعد. ألغِ الرقم المرجعي أولًا أو انتظر انتهاء صلاحيته.',
      en: 'The center has a payment reference that is still live. Cancel the reference first, or wait for it to expire.',
    },
  },
  wipe_not_resumable: { status: 409, message: { ar: 'لا يمكن استكمال هذه العملية.', en: 'This job cannot be resumed.' } },
  wipe_not_found: { status: 404, message: { ar: 'العملية غير موجودة.', en: 'Job not found.' } },
} as const satisfies Record<string, { status: number; message: L }>;
export type TenantWipeErrorCode = keyof typeof TENANT_WIPE_ERRORS;

/** The gate's answers while a center is `resetting` (core/tenancy/tenant-gate.ts; the web's boot error codes). */
export const TENANT_RESETTING_MESSAGE: L = {
  ar: 'جارٍ إعادة تهيئة بيانات المركز. حاول مرة أخرى بعد دقائق.',
  en: "The center's data is being reset. Please try again in a few minutes.",
};
export const TENANT_RESET_FAILED_MESSAGE: L = {
  ar: 'تتعذّر إعادة تهيئة بيانات المركز الآن، وفريق الدعم الفني يتابع ذلك. حاول مرة أخرى لاحقًا.',
  en: "Resetting the center's data cannot finish right now; our support team is on it. Please try again later.",
};
