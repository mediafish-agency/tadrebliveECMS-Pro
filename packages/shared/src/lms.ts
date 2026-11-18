/**
 * LMS integration (the tadreb.live LMS developer API, Odoo addon `mf_lms_api_developer`): when a student's monthly
 * installment is settled, ECMS subscribes the student to the LMS course mapped to (grade, month[, subject]); when the
 * month becomes unpaid again, the subscription is removed (or suspended). Shared contracts only: architecture, state
 * machine and security notes are in docs/LMS.md, the API in apps/api/src/modules/lms, the web in
 * apps/web/src/app/features/lms. Permission helpers (`canManageLms`, `canSyncLms`) live in perms.ts.
 *
 * Conventions:
 * - a month is its first day, 'YYYY-MM-01' (Africa/Cairo calendar), like installments.period_month;
 * - LMS ids (instance, course, group, subscription) are the platform's integer ids; account numbers are digit strings;
 * - timestamps are ISO strings; LMS course dates are passed through as the LMS sends them (ISO 8601 UTC or null);
 * - everything LMS-side is scoped to (environment, instanceId): switching either freezes the rows of the old scope.
 */
import type { L } from './i18n.js';
import type { BadgeColor, SelectionOption } from './model.js';
import { cairoToday } from './eg/calendar.js';

/* ------------------------------------------------------------------ environments */

/** `test` answers from the LMS's fixtures (nothing is created or billed); `production` is real and billable. */
export const LMS_ENVIRONMENTS = ['test', 'production'] as const;
export type LmsEnvironment = (typeof LMS_ENVIRONMENTS)[number];
export const isLmsEnvironment = (v: unknown): v is LmsEnvironment => v === 'test' || v === 'production';

/** `label` for prose and lists, `short` for the segmented control in the settings section. */
export const LMS_ENVIRONMENT_LABELS: Readonly<Record<LmsEnvironment, { label: L; short: L }>> = {
  test: { label: { ar: 'البيئة التجريبية', en: 'Test environment' }, short: { ar: 'التجريبية', en: 'Test' } },
  production: { label: { ar: 'البيئة الفعلية', en: 'Production environment' }, short: { ar: 'الفعلية', en: 'Production' } },
};

/* ------------------------------------------------------------------ sync statuses */

/** Status colour family. The registry maps it to a BadgeColor (LMS_TONE_BADGE); Taiga chips map it to an appearance. */
export type LmsTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';
export const LMS_TONE_BADGE: Readonly<Record<LmsTone, BadgeColor>> = { success: 'ok', warning: 'warn', danger: 'bad', info: 'info', neutral: 'muted' };

export interface LmsStatusDef {
  label: L;
  tone: LmsTone;
  /** one sentence for a tooltip / the row form: what the status means and what to do */
  hint: L;
}

/** lms_subscriptions.status, in display order (also the DB check constraint, migration 0006). */
export const LMS_SYNC_STATUS_KEYS = [
  'pending', 'no_mapping', 'no_account', 'ambiguous', 'active', 'removing', 'removed', 'suspended', 'conflict', 'failed', 'disabled',
] as const;
export type LmsSyncStatus = (typeof LMS_SYNC_STATUS_KEYS)[number];
export const isLmsSyncStatus = (v: unknown): v is LmsSyncStatus => typeof v === 'string' && (LMS_SYNC_STATUS_KEYS as readonly string[]).includes(v);

/**
 * Every sync status with its labels and tone (docs/LMS.md has the state machine).
 * - pending: settled and mapped; the worker will create (or is retrying with backoff).
 * - no_mapping / no_account / ambiguous: waiting for staff (a course mapping, an account number, a choice of account).
 * - active: subscribed by ECMS (or an existing subscription of ours adopted after a 409).
 * - removing: the month became unpaid; remove (or suspend) runs after the grace period.
 * - removed: removed on the LMS (not billed) or released locally; suspended: access paused on the LMS (still billed).
 * - conflict: the LMS already has a subscription for this course made by someone else (satisfied, not ours to manage).
 * - failed: a permanent error or the retries ran out; disabled: excluded («بدون دورة», staff «تخطي», integration off).
 */
export const LMS_SYNC_STATUSES: Readonly<Record<LmsSyncStatus, LmsStatusDef>> = {
  pending: {
    label: { ar: 'قيد المزامنة', en: 'Syncing' }, tone: 'info',
    hint: { ar: 'سيُرسل الاشتراك إلى المنصة تلقائيًا.', en: 'The subscription will be sent to the platform automatically.' },
  },
  no_mapping: {
    label: { ar: 'لا توجد دورة مرتبطة', en: 'No linked course' }, tone: 'warning',
    hint: {
      ar: 'لم تُربط دورة بهذا الصف لهذا الشهر. اربطها من «ربط الدورات بالصفوف».',
      en: 'No course is linked to this grade for this month. Link one in «Courses by grade».',
    },
  },
  no_account: {
    label: { ar: 'لا يوجد حساب على المنصة', en: 'No platform account' }, tone: 'warning',
    hint: {
      ar: 'لم يُعثر على حساب على المنصة برقم محمول الطالب أو ولي الأمر. أدخل رقم حساب المنصة.',
      en: "No platform account matches the student's or the guardian's mobile. Enter the platform account number.",
    },
  },
  ambiguous: {
    label: { ar: 'أكثر من حساب', en: 'Several accounts' }, tone: 'warning',
    hint: {
      ar: 'يطابق رقم المحمول أكثر من حساب على المنصة. ابحث في المنصة واختر الحساب الصحيح.',
      en: 'Several platform accounts match the mobile number. Search the platform and choose the right one.',
    },
  },
  active: {
    label: { ar: 'مشترك', en: 'Subscribed' }, tone: 'success',
    hint: { ar: 'الطالب مشترك في الدورة على المنصة.', en: 'The student is subscribed to the course on the platform.' },
  },
  removing: {
    label: { ar: 'جارٍ الإلغاء', en: 'Removing' }, tone: 'info',
    hint: {
      ar: 'لم يعد الشهر مسددًا، وسيُلغى الاشتراك على المنصة تلقائيًا.',
      en: 'The month is no longer paid; the platform subscription will be cancelled automatically.',
    },
  },
  removed: {
    label: { ar: 'أُلغي الاشتراك', en: 'Removed' }, tone: 'neutral',
    hint: { ar: 'أُلغي الاشتراك على المنصة.', en: 'The platform subscription was removed.' },
  },
  suspended: {
    label: { ar: 'موقوف', en: 'Suspended' }, tone: 'neutral',
    hint: {
      ar: 'أُوقف وصول الطالب إلى الدورة على المنصة، وتُحتسب تكلفة الاشتراك.',
      en: "The student's access to the course is suspended on the platform; the subscription is still billed.",
    },
  },
  conflict: {
    label: { ar: 'مشترك مسبقًا', en: 'Already subscribed' }, tone: 'success',
    hint: {
      ar: 'الطالب مشترك بالفعل في هذه الدورة على المنصة عن طريق جهة أخرى.',
      en: 'The student already has this course on the platform through another account.',
    },
  },
  failed: {
    label: { ar: 'تعذّرت المزامنة', en: 'Sync failed' }, tone: 'danger',
    hint: { ar: 'تعذّر الاشتراك على المنصة. راجع السبب، ثم أعد المحاولة.', en: 'The platform subscription failed. Check the reason, then retry.' },
  },
  disabled: {
    label: { ar: 'مُستبعَد', en: 'Excluded' }, tone: 'neutral',
    hint: { ar: 'لن يُرسل هذا الشهر إلى المنصة.', en: 'This month will not be sent to the platform.' },
  },
};

/** «تحتاج متابعة»: rows that wait for staff action. */
export const LMS_ATTENTION_STATUSES = ['no_mapping', 'no_account', 'ambiguous', 'failed'] as const satisfies readonly LmsSyncStatus[];
/** The student has access on the LMS for the month. */
export const LMS_LIVE_STATUSES = ['active', 'conflict'] as const satisfies readonly LmsSyncStatus[];
/**
 * Sticky rows (with `subscription_id IS NOT NULL OR in_doubt`): they touched the LMS, so reconcile never moves them to
 * another slot and a mapping edit never changes them (design §2, «no double subscriptions»).
 */
export const LMS_STICKY_STATUSES = ['active', 'suspended', 'conflict', 'removing'] as const satisfies readonly LmsSyncStatus[];
/**
 * Staff «إعادة المحاولة» (API.lms.subscriptionRetry): run the row now. `disabled` only when statusReason is 'skipped'
 * (it goes back to reconcile); an in-doubt row older than LMS_TIMING.inDoubtConfirmHours needs `confirmInDoubt`.
 */
export const LMS_RETRYABLE_STATUSES = ['pending', 'no_mapping', 'no_account', 'ambiguous', 'failed', 'disabled'] as const satisfies readonly LmsSyncStatus[];
/** Staff «تخطي» (API.lms.subscriptionSkip): only rows that never reached the LMS (no subscription_id, not in doubt). */
export const LMS_SKIPPABLE_STATUSES = ['pending', 'no_mapping', 'no_account', 'ambiguous', 'failed'] as const satisfies readonly LmsSyncStatus[];

const inList = (list: readonly string[], s: string): boolean => list.includes(s);
export const isLmsAttention = (s: string): boolean => inList(LMS_ATTENTION_STATUSES, s);

/** The parts of a row the action helpers read (LmsSubscriptionRow, or a `lms-subscription` record). */
export interface LmsRowFacts {
  status: string;
  statusReason?: string | null;
  desired: boolean;
  /** «إيقاف مؤقت»: the row's course is held for the student (a paid month stays suspended on purpose) */
  held?: boolean;
}

/**
 * The LMS side still differs from the month: an unpaid month whose subscription is live (a remove / suspend to do) or
 * a paid month whose subscription is suspended / being removed / removed (an unsuspend / create to do). The worker
 * keeps retrying these; staff may retry them too.
 */
export function lmsNeedsSync(r: LmsRowFacts): boolean {
  if (r.held && r.desired) return false; // suspended / not created on purpose until «استئناف»
  return r.desired ? r.status === 'suspended' || r.status === 'removing' || r.status === 'removed' : r.status === 'active' || r.status === 'removing';
}

/**
 * Staff «إعادة المحاولة» is offered (API.lms.subscriptionRetry): LMS_RETRYABLE_STATUSES (`disabled` only when skipped),
 * and any row whose LMS side still differs from the month (lmsNeedsSync). LmsSubscriptionRow.canRetry is this.
 */
export function lmsCanRetry(r: LmsRowFacts): boolean {
  // «إيقاف مؤقت»: a held paid month waits / stays suspended on purpose; only a failed one is retried
  if (r.held && r.desired && r.status !== 'failed') return false;
  if (r.status === 'disabled') return r.statusReason === 'skipped';
  return inList(LMS_RETRYABLE_STATUSES, r.status) || lmsNeedsSync(r);
}

/** The status as registry selection options (coloured by tone). */
export function lmsStatusOptions(): SelectionOption[] {
  return LMS_SYNC_STATUS_KEYS.map((value) => ({ value, label: LMS_SYNC_STATUSES[value].label, color: LMS_TONE_BADGE[LMS_SYNC_STATUSES[value].tone] }));
}

/**
 * lms_subscriptions.status_reason: why a row is in its status (free text is allowed for LMS messages; these are the
 * known values the UI labels).
 */
export const LMS_STATUS_REASONS = {
  /** staff «تخطي» */
  skipped: { ar: 'تم التخطي يدويًا', en: 'Skipped by staff' },
  /** staff «إيقاف مؤقت» (lms_holds): a paid month kept suspended until «استئناف» */
  staff_hold: { ar: 'أوقفه فريق المركز مؤقتًا', en: 'Suspended by staff' },
  /** the slot is mapped to «بدون دورة» */
  no_course: { ar: 'الصف مرتبط بخيار «بدون دورة»', en: 'Mapped to «No course»' },
  /** the integration is disabled (untouched rows) */
  integration_disabled: { ar: 'التكامل مع المنصة متوقف', en: 'The LMS integration is off' },
  /** a 409 named our own subscription: adopted instead of creating a second one */
  adopted: { ar: 'اشتراك قائم بالفعل على المنصة', en: 'An existing platform subscription was adopted' },
  /** a 409 named a subscription made by another account */
  not_ours: { ar: 'اشتراك قائم عن طريق جهة أخرى', en: 'Subscribed through another account' },
  /** another month of the student holds the same subscription_id (fixed-duration course) */
  shared: { ar: 'الاشتراك نفسه يغطي شهرًا آخر', en: 'The same subscription covers another month' },
  /** remove refused: the month was already billed → suspended */
  billed: { ar: 'احتُسبت تكلفة الاشتراك، فأُوقف بدلًا من إلغائه', en: 'Already billed, so it was suspended instead' },
  /** remove refused: older than the LMS's 7-day window → suspended */
  window_expired: { ar: 'انقضت مهلة الإلغاء، فأُوقف الاشتراك بدلًا من إلغائه', en: 'The removal window passed, so it was suspended instead' },
  /** a create whose result is unknown for longer than LMS_TIMING.inDoubtConfirmHours: not resent automatically (failed) */
  in_doubt_expired: {
    ar: 'لم تتأكد نتيجة طلب الاشتراك، وانقضت مهلة إعادة المحاولة التلقائية. راجع الاشتراك على المنصة، ثم أكّد إعادة المحاولة.',
    en: 'The result of the subscription request is unknown and the automatic retry window has passed. Check the platform, then confirm a retry.',
  },
  /** staff confirmed the retry of an in-doubt create (resent with the same key while the LMS still remembers it) */
  in_doubt_confirmed: { ar: 'أُكّدت إعادة المحاولة', en: 'Retry confirmed' },
  /** a remove / suspend / unsuspend answered «not found» (removed elsewhere, instance unlinked, another developer account) */
  not_found_on_lms: {
    ar: 'لم تعثر المنصة على هذا الاشتراك لحساب المطوّر الحالي. راجعه مع إدارة المنصة.',
    en: 'The platform did not find this subscription for the current developer account. Check it with the platform team.',
  },
  /** the subscription was created with other developer keys than the ones saved now: this account cannot manage it */
  key_changed: {
    ar: 'أُنشئ هذا الاشتراك بمفاتيح حساب مطوّر آخر، ولا يمكن تعديله بالمفاتيح الحالية.',
    en: 'This subscription was created with another developer account’s keys and cannot be changed with the current ones.',
  },
  /** the LMS kept rejecting a remove / suspend / unsuspend request (400) */
  lms_rejected: { ar: 'رفضت المنصة الطلب أكثر من مرة. راجع الخطأ، ثم أعد المحاولة.', en: 'The platform kept rejecting the request. Check the error, then retry.' },
  /** an automatic match whose account number is already used by another student */
  account_in_use: {
    ar: 'رقم حساب المنصة المطابق مستخدم لطالب آخر. أدخل رقم حساب المنصة لهذا الطالب.',
    en: 'The matching platform account is already used by another student. Enter this student’s platform account number.',
  },
  /** an automatic match through a mobile shared by several students (siblings), without a national-ID match */
  shared_phone: {
    ar: 'رقم المحمول مسجّل لأكثر من طالب. أدخل رقم حساب المنصة لهذا الطالب.',
    en: 'The mobile number belongs to several students. Enter this student’s platform account number.',
  },
} as const satisfies Record<string, L>;
export type LmsStatusReason = keyof typeof LMS_STATUS_REASONS;

/* ------------------------------------------------------------------ accounts, subscriptions, operations */

/** How the account number of a create was found: the manual number, or an auto match by phone / guardian phone / NID. */
export type LmsAccountSource = 'manual' | 'phone' | 'guardian' | 'nid';
export const LMS_ACCOUNT_SOURCES: Readonly<Record<LmsAccountSource, L>> = {
  manual: { ar: 'رقم حساب المنصة المُدخل يدويًا', en: 'Platform account number entered by staff' },
  phone: { ar: 'رقم محمول الطالب', en: "Student's mobile" },
  guardian: { ar: 'رقم محمول ولي الأمر', en: "Guardian's mobile" },
  nid: { ar: 'الرقم القومي', en: 'National ID' },
};
/** «رقم حساب المنصة» as typed by staff (spaces removed first). */
export const LMS_ACCOUNT_NUMBER_RE = /^\d{6,20}$/;

/** create_subscription's `type_of_subscription`: term dates, or rolling months chained from the latest end. */
export type LmsSubscriptionType = 'fixed_duration' | 'subscribe_duration';
export const LMS_SUBSCRIPTION_TYPES: Readonly<Record<LmsSubscriptionType, L>> = {
  fixed_duration: { ar: 'بمواعيد الدورة', en: 'Course dates' },
  subscribe_duration: { ar: 'اشتراك شهري متجدد', en: 'Rolling monthly' },
};

/** The write calls (lms_subscriptions.op, the persisted intent). */
export const LMS_OPS = ['create', 'suspend', 'unsuspend', 'remove'] as const;
export type LmsOp = (typeof LMS_OPS)[number];

/**
 * Idempotency key of a write: stable across retries of one logical operation, new (`opSeq + 1`) for the next one.
 * At most 128 characters (LMS limit).
 */
export function lmsOpKey(tenantId: number | string, rowId: number, opSeq: number): string {
  return `ecms-${tenantId}-${rowId}-${opSeq}`;
}

/* ------------------------------------------------------------------ mapping slots */

/**
 * `mapped`: a course mapping resolves the slot (grade-wide or subject); `none`: the slot is mapped to «بدون دورة»;
 * `nomap`: nothing is mapped for the installment's (grade, subject).
 */
export type LmsSlotKind = 'mapped' | 'none' | 'nomap';

/**
 * lms_subscriptions.slot_key, part of the unique key (student, month, environment, instance, slot). It is the mapping
 * slot, never an installment / payment / plan / group / course id, so a plan change, a credit re-application or a
 * void-and-re-pay lands on the same row:
 *   mapped grade-wide `g{grade}` · subject mapping `g{grade}s{subject}` · «بدون دورة» `none:` + one of those ·
 *   unmapped `nomap:g{grade|0}s{subject|0}` (0 = unknown: a plan with no group and a student with no grade).
 */
export function lmsSlotKey(gradeId: number | null, subjectId: number | null, kind: LmsSlotKind = 'mapped'): string {
  const g = gradeId ?? 0;
  if (kind === 'nomap') return `nomap:g${g}s${subjectId ?? 0}`;
  const base = subjectId == null ? `g${g}` : `g${g}s${subjectId}`;
  return kind === 'none' ? `none:${base}` : base;
}

/** Inverse of lmsSlotKey (null for anything else). `subjectId` null = grade-wide (or unknown subject for nomap). */
export function parseLmsSlotKey(key: string): { kind: LmsSlotKind; gradeId: number; subjectId: number | null } | null {
  const m = /^(?:(none|nomap):)?g(\d+)(?:s(\d+))?$/.exec(key);
  if (!m) return null;
  const kind: LmsSlotKind = m[1] === 'none' ? 'none' : m[1] === 'nomap' ? 'nomap' : 'mapped';
  if (kind === 'nomap' && m[3] === undefined) return null;
  const subject = m[3] === undefined ? null : Number(m[3]);
  return { kind, gradeId: Number(m[2]), subjectId: kind === 'nomap' && subject === 0 ? null : subject };
}

/* ------------------------------------------------------------------ months */

const DATE_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;

/** 'YYYY-MM-DD' or 'YYYY-MM' → 'YYYY-MM-01'; null for anything else. */
export function firstOfMonth(date: string | null | undefined): string | null {
  const m = DATE_RE.exec(date ?? '');
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return `${m[1]}-${m[2]}-01`;
}

export const isFirstOfMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(v);

/** Add `n` months to a month ('YYYY-MM-01' or any date in it) → 'YYYY-MM-01'. */
export function shiftMonth(month: string, n: number): string {
  const m = DATE_RE.exec(month);
  if (!m) throw new Error(`shiftMonth: not a date: ${month}`);
  const idx = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
  const y = Math.floor(idx / 12);
  return `${String(y).padStart(4, '0')}-${String(idx - y * 12 + 1).padStart(2, '0')}-01`;
}

/** At most this many months (two academic years) for one academicMonths() call. */
export const ACADEMIC_MONTHS_MAX = 24;

/**
 * The months of the mapping grid: first-of-month dates from the month of `start` to the month of `end`, both Cairo
 * calendar dates ('YYYY-MM-DD', e.g. center_settings.academicYearStart / End). With only `start`: 12 months from it;
 * with only `end`: the 12 months up to it; neither (or end before start): September → August of the academic year
 * that contains `today` (a September start: from September on it is this year's, before it last year's). At most
 * ACADEMIC_MONTHS_MAX months.
 */
export function academicMonths(start?: string | null, end?: string | null, today: string = cairoToday()): string[] {
  const s = firstOfMonth(start);
  const e = firstOfMonth(end);
  let from: string;
  let count: number;
  if (s && e && s <= e) {
    from = s;
    count = monthsBetween(s, e) + 1;
  } else if (s && !e) {
    from = s;
    count = 12;
  } else if (e && !s) {
    from = shiftMonth(e, -11);
    count = 12;
  } else {
    const t = firstOfMonth(today) ?? firstOfMonth(cairoToday())!;
    const year = Number(t.slice(0, 4));
    from = `${Number(t.slice(5, 7)) >= 9 ? year : year - 1}-09-01`;
    count = 12;
  }
  return Array.from({ length: Math.min(count, ACADEMIC_MONTHS_MAX) }, (_, i) => shiftMonth(from, i));
}

function monthsBetween(a: string, b: string): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
}

/* ------------------------------------------------------------------ errors */

/**
 * Error codes of LMS-related failures (ApiError.code on /api/lms/*, LmsTestResult.code, LmsSettingsDto.pausedReason).
 * Never 401 / 403 on our API for an LMS-side auth problem: the web treats those as the user's own session / permission.
 */
export const LMS_ERROR_CODES = [
  'lms_not_configured', 'lms_server_key_missing', 'lms_auth_failed', 'lms_forbidden', 'lms_unreachable', 'lms_invalid_course',
  'lms_group_required', 'lms_instance_not_found', 'lms_secret_unreadable',
] as const;
export type LmsErrorCode = (typeof LMS_ERROR_CODES)[number];

/** Request-level refusals of /api/lms/* (no LMS call involved). */
export const LMS_REQUEST_ERROR_CODES = [
  'lms_confirm_production', 'lms_confirm_in_doubt', 'lms_not_retryable', 'lms_account_in_use', 'lms_pending_revocations', 'lms_key_changed',
  'lms_hold_no_course',
] as const;
export type LmsRequestErrorCode = (typeof LMS_REQUEST_ERROR_CODES)[number];

export type LmsApiErrorCode = LmsErrorCode | LmsRequestErrorCode;

/** HTTP status and message of every LMS error code: `throw apiError(e.status, code, e.message)`. */
export const LMS_ERRORS: Readonly<Record<LmsApiErrorCode, { status: number; message: L }>> = {
  /** no keys / no instance chosen / integration not enabled where it must be */
  lms_not_configured: {
    status: 409,
    message: { ar: 'لم يكتمل إعداد التكامل مع المنصة التعليمية.', en: 'The LMS integration is not set up yet.' },
  },
  /** ECMS_SECRET_KEY is not set on the server: secrets cannot be stored or read */
  lms_server_key_missing: {
    status: 503,
    message: { ar: 'لم يُضبط مفتاح التشفير على الخادم. تواصل مع الدعم الفني.', en: "The server's encryption key is not configured. Contact support." },
  },
  /** LMS 401: missing / invalid public key or secret */
  lms_auth_failed: {
    status: 422,
    message: { ar: 'رفضت المنصة التعليمية المفتاح العام أو المفتاح السري.', en: 'The LMS rejected the public key or the secret key.' },
  },
  /** LMS 403: developer account suspended, production access or subscription creation not enabled */
  lms_forbidden: {
    status: 422,
    message: {
      ar: 'لا يسمح حساب المطوّر على المنصة التعليمية بهذه العملية. تواصل مع إدارة المنصة.',
      en: 'The LMS developer account does not allow this operation. Contact the LMS team.',
    },
  },
  /** network error, timeout, HTTP ≠ 200, a non-JSON body, LMS 500 / 502 */
  lms_unreachable: {
    status: 502,
    message: { ar: 'تعذّر الاتصال بالمنصة التعليمية. حاول مرة أخرى.', en: 'Could not reach the LMS. Try again.' },
  },
  /** the course is not in the instance's catalog, or not available for subscription */
  lms_invalid_course: {
    status: 422,
    message: {
      ar: 'الدورة غير موجودة على الموقع التعليمي أو غير متاحة للاشتراك.',
      en: 'The course does not exist on the LMS site or is not available for subscription.',
    },
  },
  /** the course has groups and none (or a group of another course) was chosen */
  lms_group_required: {
    status: 422,
    message: { ar: 'يجب اختيار مجموعة من مجموعات هذه الدورة.', en: 'Choose one of the groups of this course.' },
  },
  /** the instance is not one of the account's instances in this environment */
  lms_instance_not_found: {
    status: 422,
    message: { ar: 'الموقع التعليمي غير موجود لهذا الحساب.', en: 'The LMS site was not found for this account.' },
  },
  /** PUT settings switches to production without confirmProduction: true */
  lms_confirm_production: {
    status: 409,
    message: {
      ar: 'يجب تأكيد التحويل إلى البيئة الفعلية، لأن كل اشتراك فيها تُحتسب تكلفته.',
      en: 'Confirm the switch to the production environment: every subscription there is billed.',
    },
  },
  /** retry of a row whose last write is in doubt for longer than LMS_TIMING.inDoubtConfirmHours, without confirmInDoubt */
  lms_confirm_in_doubt: {
    status: 409,
    message: {
      ar: 'لم تتأكد نتيجة المحاولة السابقة. يجب تأكيد إعادة المحاولة، فقد يُنشأ اشتراك ثانٍ.',
      en: 'The result of the previous attempt is unknown. Confirm the retry: it may create a second subscription.',
    },
  },
  /** «إيقاف مؤقت» on a row without a course (no mapping yet, or «بدون دورة») */
  lms_hold_no_course: {
    status: 409,
    message: { ar: 'لا توجد دورة على المنصة لهذا الشهر، فلا يوجد ما يُوقف.', en: 'This month has no LMS course, so there is nothing to suspend.' },
  },
  /** retry / skip of a row whose status does not allow it */
  lms_not_retryable: {
    status: 409,
    message: { ar: 'لا يمكن تنفيذ هذه العملية على الاشتراك في حالته الحالية.', en: 'This action is not available for the subscription in its current status.' },
  },
  /** the saved secret cannot be opened on this server (another center's value, a removed server key): sync is paused */
  lms_secret_unreadable: {
    status: 409,
    message: {
      ar: 'تعذّرت قراءة المفتاح السري المحفوظ، فتوقفت المزامنة. أدخل المفتاح السري مرة أخرى.',
      en: 'The saved secret key cannot be read, so the sync is paused. Enter the secret key again.',
    },
  },
  /** PUT studentAccount: the number is already another student's (manual, matched, or used by a subscription); details.studentIds */
  lms_account_in_use: {
    status: 409,
    message: {
      ar: 'رقم حساب المنصة مستخدم لطالب آخر. تأكد من الرقم، أو أكّد الحفظ إذا كان الحساب مشتركًا فعلًا.',
      en: 'This platform account number is used by another student. Check it, or confirm saving if the account really is shared.',
    },
  },
  /**
   * retry of a row failed with reason key_changed while the saved keys are still another developer account's: the
   * subscription can only be managed with the keys it was created with
   */
  lms_key_changed: {
    status: 409,
    message: {
      ar: 'لا يمكن إعادة المحاولة بعد تغيير حساب المطوّر؛ أعد المفاتيح السابقة أو عالج الاشتراك على المنصة.',
      en: 'This cannot be retried after the developer account changed: restore the previous keys, or handle the subscription on the platform.',
    },
  },
  /** PUT settings changes the environment / instance while subscriptions of the current one still have to be taken back */
  lms_pending_revocations: {
    status: 409,
    message: {
      ar: 'توجد اشتراكات لم يُلغَ أو يُوقف وصولها بعد في الإعداد الحالي. انتظر اكتمالها، أو أكّد التغيير، وستبقى كما هي.',
      en: 'Some subscriptions of the current setup still have to be removed or suspended. Wait for them, or confirm the change and they stay as they are.',
    },
  },
};

/* ------------------------------------------------------------------ limits and timing */

export const LMS_LIMITS = {
  publicKeyMax: 200,
  secretMin: 8,
  secretMax: 512,
  /** LMS idempotency_key max length */
  idempotencyKeyMax: 128,
  /** «إيقاف مؤقت»: the reason staff may give */
  holdReasonMax: 200,
  /** get_catalog pages of 200, at most 25 pages (then LmsCatalogResponse.truncated) */
  catalogPageSize: 200,
  catalogMaxPages: 25,
  /** PUT mappings: set + clear entries */
  mappingsPerRequest: 500,
  /** POST subscriptions/retry: ids */
  bulkRetryMax: 500,
  /** POST students/:id/lookup: identifier (phone or email) */
  lookupIdentifierMax: 120,
} as const;

/** Worker timing (API) that the web may mention. Test-only env overrides: LMS_OFF_GRACE_SEC, LMS_SWEEP_MS. */
export const LMS_TIMING = {
  /** every LMS action after a month becomes unpaid waits this long (a void-and-re-enter correction costs nothing) */
  offGraceSec: 300,
  /** retryable errors: the delay before attempt n+1; after the last one the row is `failed` (~16 h, inside the LMS's 24 h key memory) */
  backoffSec: [30, 120, 300, 900, 1800, 3600, 7200, 14400, 28800],
  /** no_account / ambiguous rechecks, then daily until period_month + 2 months */
  waitingRecheckSec: [600, 3600, 21600],
  /** identical writes inside the LMS's 120 s collapse window are deferred to keep them distinct */
  spacingSec: 130,
  /**
   * an in-doubt create older than this is not resent automatically (failed, reason in_doubt_expired) and a staff retry
   * needs confirmInDoubt; the same key is resent until inDoubtForgetHours, a new one after that
   */
  inDoubtConfirmHours: 20,
  /** the LMS forgets idempotency keys after 24 h */
  inDoubtForgetHours: 24,
  /** a remove / suspend / unsuspend never stops: after backoffSec, every 6 h for a day, then daily (same key) */
  lifecycleSlowRetrySec: [21600, 21600, 21600, 21600],
  lifecycleDailyRetrySec: 86400,
  /** staff are told once when a remove / suspend / unsuspend has been failing this long */
  lifecycleStuckNotifyHours: 24,
  /** the LMS removes (not billed) within 7 days of creation; ECMS tries remove up to 8 days, then suspends */
  lmsRemoveWindowDays: 7,
  removeTryDays: 8,
  /** paused center: get_instances probe interval */
  pauseProbeMin: 30,
  /** catalog cache (per tenant, environment, instance) */
  catalogTtlSec: 600,
  /** lms_events retention */
  eventsRetentionDays: 180,
} as const;

/* ------------------------------------------------------------------ in-app links (notifications, menus) */

export const LMS_LINKS = {
  /** «ربط الدورات بالصفوف» */
  courses: '/lms/courses',
  /** «اشتراكات المنصة» */
  subscriptions: '/lms/subscriptions',
  /** one row (FORM_OVERRIDES['lms-subscription']) */
  subscription: (id: number) => `/m/lms-subscription/${id}`,
  /** center settings → «المنصة التعليمية» */
  settings: '/settings/center/lms',
} as const;

/* ------------------------------------------------------------------ keys */

/**
 * Display hint of a public key: its `pk_<kind>_` prefix, an ellipsis and the last 4 characters
 * ('pk_lmsdev_…a1b2'). The secret never has a hint (only LmsSettingsDto.hasSecret).
 */
export function lmsPublicKeyHint(publicKey: string | null | undefined): string | null {
  const k = (publicKey ?? '').trim();
  if (!k) return null;
  const prefix = /^[A-Za-z]+_[A-Za-z0-9]+_/.exec(k)?.[0] ?? '';
  return k.length >= prefix.length + 8 ? `${prefix}…${k.slice(-4)}` : `${prefix}…`;
}

/* ------------------------------------------------------------------ REST DTOs (API.lms.*) */

/** One LMS instance («الموقع التعليمي») of the developer account, from get_instances. */
export interface LmsInstance {
  id: number;
  name: string;
}

/**
 * GET API.lms.status (lms:manage or lms:sync). Loaded once by the web's LmsStatusService (menu, student tab, badges).
 * Counts cover the current (environment, instance) only.
 */
export interface LmsStatus {
  /** a public key and a secret are saved and an instance is chosen */
  configured: boolean;
  enabled: boolean;
  environment: LmsEnvironment;
  instanceId: number | null;
  instanceName: string | null;
  /** paused after an LMS 401 / 403: no API calls until the settings are saved or a test succeeds */
  paused: boolean;
  pausedReason: LmsPausedReason | null;
  /** rows in LMS_ATTENTION_STATUSES («تحتاج متابعة») */
  attention: number;
  /** rows per status; a missing status = 0 */
  counts: Partial<Record<LmsSyncStatus, number>>;
  /** ECMS_SECRET_KEY is set on the server (false: PUT settings answers 503 lms_server_key_missing) */
  serverKeyReady: boolean;
}

export type LmsPausedReason = Extract<LmsErrorCode, 'lms_auth_failed' | 'lms_forbidden' | 'lms_secret_unreadable'>;

/**
 * GET / PUT API.lms.settings (lms:manage). Lives in its own table (lms_settings), never in center_settings: the secret
 * is write-only and only `hasSecret` / `secretUpdatedAt` come back.
 */
export interface LmsSettingsDto {
  enabled: boolean;
  environment: LmsEnvironment;
  /** lmsPublicKeyHint(publicKey), null when none is saved */
  publicKeyHint: string | null;
  hasSecret: boolean;
  /** ISO */
  secretUpdatedAt: string | null;
  instanceId: number | null;
  /** snapshot of the instance's name when it was chosen */
  instanceName: string | null;
  /** 'YYYY-MM-01': months before it never sync; null until the integration is first enabled (then: that month) */
  syncFromMonth: string | null;
  paused: boolean;
  pausedReason: LmsPausedReason | null;
  /** ISO */
  pausedAt: string | null;
  /** last connection test of the saved credentials (ISO, ok, 'ok' or the error code) */
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestCode: 'ok' | LmsErrorCode | null;
  /** ISO */
  updatedAt: string | null;
  serverKeyReady: boolean;
}

/**
 * PUT API.lms.settings body; omitted fields keep their value. Rules (API):
 * - `secret` is write-only (never echoed, never logged); the audit entry says `secretChanged: true` only;
 * - enabling (or saving while enabled) needs working credentials and `instanceId` among get_instances (LMS call first,
 *   then the transaction), else 422 lms_auth_failed / lms_forbidden / lms_instance_not_found, 502 lms_unreachable;
 * - switching the environment to production needs `confirmProduction: true` (409 lms_confirm_production);
 * - changing the environment without an instanceId clears the instance and disables the integration;
 * - a successful save un-pauses; first enable without syncFromMonth sets it to the current Cairo month.
 * Answers LmsSettingsDto.
 */
export interface LmsSettingsUpdate {
  publicKey?: string;
  /** write-only */
  secret?: string;
  environment?: LmsEnvironment;
  instanceId?: number | null;
  enabled?: boolean;
  /** 'YYYY-MM-01' */
  syncFromMonth?: string | null;
  confirmProduction?: boolean;
  /**
   * Changing the environment or instance while rows of the current one still wait for a remove / suspend (or a write
   * in doubt) answers 409 lms_pending_revocations (details.count); true changes it anyway (those rows stay as they are).
   */
  confirmPendingRevocations?: boolean;
}

/**
 * POST API.lms.settingsTest (lms:manage, throttled 10/min): get_instances with unsaved values when given (each missing
 * one falls back to the saved value). Only a test of the saved credentials updates lastTest* and un-pauses.
 * An LMS refusal is a normal answer (`ok: false`), not an HTTP error.
 */
export interface LmsTestRequest {
  publicKey?: string;
  secret?: string;
  environment?: LmsEnvironment;
}

export interface LmsTestResult {
  ok: boolean;
  code: 'ok' | LmsErrorCode;
  /** LMS_ERRORS[code].message; null when ok */
  message: L | null;
  environment: LmsEnvironment;
  /** the account's instances (empty when not ok) */
  instances: LmsInstance[];
  /** ISO */
  testedAt: string;
}

/** A course group (get_catalog courses[].groups[]): create_subscription needs one when the course has any. */
export interface LmsCourseGroup {
  id: number;
  name: string;
}

/** One course of GET API.lms.catalog. */
export interface LmsCatalogCourse {
  id: number;
  name: string;
  shortName: string | null;
  displayName: string | null;
  categoryId: number | null;
  /** the category's complete name ('Mathematics / Algebra') */
  categoryName?: string | null;
  groups: LmsCourseGroup[];
  /** ISO 8601 UTC as the LMS sends it, or null */
  startDate: string | null;
  endDate: string | null;
}

/**
 * GET API.lms.catalog `?refresh=1` (lms:manage): the current instance's whole catalog (pages of 200, at most 25), cached
 * LMS_TIMING.catalogTtlSec per (tenant, environment, instance); `refresh` bypasses the cache (throttled).
 * 409 lms_not_configured without credentials / instance.
 */
export interface LmsCatalogResponse {
  environment: LmsEnvironment;
  instanceId: number;
  courses: LmsCatalogCourse[];
  /** the catalog has more than catalogMaxPages × catalogPageSize courses: the list is cut */
  truncated: boolean;
  /** ISO: when the API fetched it from the LMS */
  fetchedAt: string;
}

/** lms_course_map.course_meta: a snapshot of the course when it was mapped (for display without the catalog). */
export interface LmsCourseMeta {
  shortName?: string | null;
  categoryId?: number | null;
  categoryName?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  /** the course had groups when it was mapped */
  hasGroups?: boolean;
}

/** One cell of the mapping grid: grade × month, grade-wide (subjectId null) or one subject's override. */
export interface LmsMappingKey {
  gradeId: number;
  /** null = the whole grade; a subject id = «تخصيص حسب المادة» (wins over the grade-wide mapping) */
  subjectId: number | null;
  /** 'YYYY-MM-01' */
  periodMonth: string;
}

/** A saved mapping of the current (environment, instance). */
export interface LmsMapping extends LmsMappingKey {
  id: number;
  /** null = «بدون دورة» (explicitly no course: settled months become `disabled`) */
  courseId: number | null;
  groupId: number | null;
  /** snapshots taken when saved */
  courseName: string | null;
  groupName: string | null;
  courseMeta: LmsCourseMeta | null;
  /** rows of this slot that reached the LMS (LMS_STICKY_STATUSES): editing the cell leaves them as they are */
  activeCount: number;
  /** ISO */
  updatedAt: string;
}

/** A grade row of the grid with the subjects of its active groups (the «تخصيص حسب المادة» rows). */
export interface LmsMappingGrade {
  id: number;
  nameAr: string;
  nameEn: string | null;
  subjects: { id: number; nameAr: string; nameEn: string | null }[];
}

/** A count per cell (`subjectId` = the paid group's subject; null when the plan has no group). */
export interface LmsCellCount extends LmsMappingKey {
  count: number;
}

/**
 * GET API.lms.mappings (lms:manage or lms:sync): everything the grid needs for the current (environment, instance).
 * 409 lms_not_configured when no instance is chosen.
 */
export interface LmsMappingsResponse {
  environment: LmsEnvironment;
  instanceId: number;
  /** academicMonths(center academicYearStart, academicYearEnd) */
  months: string[];
  /** active grades in sequence order */
  grades: LmsMappingGrade[];
  mappings: LmsMapping[];
  /** `no_mapping` rows per (grade, subject, month): the «بانتظار الربط» badges (a grade-wide cell sums its subjects) */
  waiting: LmsCellCount[];
}

/** Set one cell: a course (+ its group when it has groups) or `courseId: null` for «بدون دورة». */
export interface LmsMappingSet extends LmsMappingKey {
  courseId: number | null;
  groupId?: number | null;
}

/**
 * PUT API.lms.mappings (lms:manage), at most LMS_LIMITS.mappingsPerRequest entries. Validated against the catalog
 * (422 lms_invalid_course / lms_group_required), names snapshotted, affected (student, month) pairs re-queued in the
 * same transaction. Existing subscriptions never move. `clear` deletes the cell's mapping (back to unmapped).
 */
export interface LmsMappingsUpdate {
  set?: LmsMappingSet[];
  clear?: LmsMappingKey[];
}

export interface LmsMappingsUpdateResult {
  saved: number;
  cleared: number;
  /** (student, month) pairs queued for reconcile */
  requeued: number;
  /** rows that already reached the LMS on a changed cell and were left as they are */
  activeUnchanged: number;
}

/**
 * One lms_subscriptions row as the student tab and the row form show it. Field names equal the registry model
 * `lms-subscription` (and the Drizzle columns) where both exist.
 */
export interface LmsSubscriptionRow {
  id: number;
  studentId: number;
  /** 'YYYY-MM-01' */
  periodMonth: string;
  environment: LmsEnvironment;
  instanceId: number;
  slotKey: string;
  gradeId: number | null;
  subjectId: number | null;
  lmsCourseId: number | null;
  lmsGroupId: number | null;
  courseName: string | null;
  lmsGroupName: string | null;
  /** the month is settled (the row should be subscribed) */
  desired: boolean;
  status: LmsSyncStatus;
  /** a LmsStatusReason, or free text */
  statusReason: string | null;
  accountNumber: string | null;
  accountSource: LmsAccountSource | null;
  subscriptionId: number | null;
  subscriptionType: LmsSubscriptionType | null;
  /** 'YYYY-MM-DD' from the LMS */
  startDate: string | null;
  endDate: string | null;
  /** ISO */
  subscribedAt: string | null;
  adopted: boolean;
  /** a write was sent and its result is unknown: it is resent with the same key */
  inDoubt: boolean;
  attempts: number;
  /** ISO */
  nextAttemptAt: string | null;
  lastAttemptAt: string | null;
  /** last LMS result code ('200', '409', …) or transport failure ('timeout', 'network', 'http', 'json') */
  lastCode: string | null;
  /** last error message (the LMS's English message, never personal data) */
  lastError: string | null;
  /** ISO */
  updatedAt: string;
  /** what the current user may do now (the web shows only these actions) */
  canRetry: boolean;
  canSkip: boolean;
  /** a retry must send confirmInDoubt: true */
  retryNeedsConfirm: boolean;
  /** «إيقاف مؤقت» of the row's course (lms_holds), or null */
  hold: LmsHold | null;
  /** «إيقاف مؤقت» / «استئناف» are offered */
  canHold: boolean;
  canRelease: boolean;
}

/**
 * «إيقاف مؤقت» (POST API.lms.subscriptionHold): staff hold a student's course on the LMS — a paid month's subscription is
 * suspended and stays so (no refund: the LMS bills at create), a month not created yet is not created, other courses
 * sync as usual — until «استئناف» (POST API.lms.subscriptionRelease). Per course: the LMS has one enrolment per student
 * and course, so every month of the student on that course follows.
 */
export interface LmsHold {
  lmsCourseId: number;
  reason: string | null;
  /** the staff member's name */
  by: string | null;
  /** ISO */
  at: string;
}

/** POST API.lms.subscriptionHold(id) body */
export interface LmsHoldRequest {
  reason?: string | null;
}

/** The cached automatic match of a student's account (valid for the current environment + instance only). */
export interface LmsAutoMatch {
  accountNumber: string;
  source: Exclude<LmsAccountSource, 'manual'>;
  /** the phone it was matched by (or the national ID) */
  identifier: string | null;
  /** ISO */
  checkedAt: string | null;
}

/** GET API.lms.student(id) (lms:sync): the student tab «المنصة». */
export interface LmsStudentLms {
  studentId: number;
  enabled: boolean;
  environment: LmsEnvironment;
  instanceId: number | null;
  /** «رقم حساب المنصة» entered by staff: always wins, never filled automatically */
  manualAccountNumber: string | null;
  auto: LmsAutoMatch | null;
  /** what the next create uses: manual, else auto; null = looked up when a month is processed */
  effective: { accountNumber: string; source: LmsAccountSource } | null;
  /** current environment + instance, newest month first */
  rows: LmsSubscriptionRow[];
}

/** PUT API.lms.studentAccount(id) (lms:sync, audited): `null` clears. Re-queues the student's waiting rows. Answers LmsStudentLms. */
export interface LmsAccountUpdate {
  /** LMS_ACCOUNT_NUMBER_RE after removing spaces */
  accountNumber: string | null;
  /** save even when another student already uses the number (else 409 lms_account_in_use) */
  force?: boolean;
}

/**
 * POST API.lms.studentLookup(id) (lms:sync, throttled): get_accounts_by_user. Without `identifier`: the student's
 * mobile, then the guardian's (Egyptian mobile only, when different). Nothing is stored.
 */
export interface LmsLookupRequest {
  /** a phone or an email, at most LMS_LIMITS.lookupIdentifierMax */
  identifier?: string;
}

/** An LMS account found by a lookup (role 'students' only). */
export interface LmsAccountCandidate {
  accountNumber: string;
  displayName: string | null;
  educationGrade: string | null;
  matchedBy: 'phone' | 'guardian' | 'identifier';
  /** the LMS identification_number vs students.national_id: equal / different / unknown (either missing) */
  nidMatch: boolean | null;
}

export interface LmsLookupResult {
  candidates: LmsAccountCandidate[];
  /** the identifiers searched, in order */
  searched: { identifier: string; matchedBy: LmsAccountCandidate['matchedBy']; found: number }[];
}

/**
 * POST API.lms.subscriptionRetry(id) (lms:sync): run the row now (LMS_RETRYABLE_STATUSES). 409 lms_confirm_in_doubt
 * when `retryNeedsConfirm` and no confirmInDoubt; 409 lms_not_retryable otherwise. Answers the LmsSubscriptionRow.
 */
export interface LmsRetryRequest {
  confirmInDoubt?: boolean;
}

/**
 * POST API.lms.subscriptionsRetry (lms:sync): «إعادة المحاولة للمتعثرة». `ids` (at most bulkRetryMax), or every row
 * of a status / of LMS_ATTENTION_STATUSES ('attention') in the current scope. In-doubt rows past the confirm limit
 * are skipped.
 */
export interface LmsBulkRetryRequest {
  ids?: number[];
  status?: LmsSyncStatus | 'attention';
}

export interface LmsBulkRetryResult {
  queued: number;
  skipped: number;
}

/* POST API.lms.subscriptionSkip(id) (lms:sync): no body; sets `disabled` with reason 'skipped'. Answers the LmsSubscriptionRow. */

/* ------------------------------------------------------------------ notification params */

/**
 * Params of the LMS notification kinds (notifications.ts; category `system`; audience perms ['lms:sync'], never
 * teacher-limited users). Names of people are L, course names text, months 'YYYY-MM'. A summary of several events
 * has params exactly `{ count }` and links to LMS_LINKS.subscriptions.
 */
export interface LmsNotifParams {
  /** a row ended `failed` (link LMS_LINKS.subscription(rowId)), or the center paused (only `reason`, link LMS_LINKS.settings) */
  'lms.sync_failed': { rowId?: number; studentId?: number; studentName?: L; month?: string; courseName?: string; reason: L };
  /** daily: grades with active monthly plans but no mapping for the month (link LMS_LINKS.courses) */
  'lms.mapping_missing': { month: string; count: number; grades: L };
  /** a row went `no_account` (dedupe `lms-no-account:{rowId}`) */
  'lms.no_account': { rowId: number; studentId: number; studentName: L; month: string; courseName?: string };
  /** after a void: removed (not billed) or suspended (billed); `outcome` = LMS_REVOKE_OUTCOMES[action] */
  'lms.access_revoked': {
    rowId: number; studentId: number; studentName: L; month: string; courseName?: string;
    action: 'removed' | 'suspended'; billable: 0 | 1; outcome: L;
  };
}

export const LMS_REVOKE_OUTCOMES: Readonly<Record<'removed' | 'suspended', L>> = {
  removed: { ar: 'أُلغي الاشتراك على المنصة دون احتساب تكلفة', en: 'removed from the platform, not billed' },
  suspended: { ar: 'أُوقف الاشتراك على المنصة وتُحتسب تكلفته', en: 'suspended on the platform, still billed' },
};
