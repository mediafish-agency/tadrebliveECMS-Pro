import type { L, Lang } from './i18n.js';
import type { M2O } from './model.js';
import type { ScheduleSlot } from './eg/calendar.js';
import { DEFAULT_NAV_PREFS, DEFAULT_NOTIFICATION_PREFS, NOTIF_LIMITS } from './notifications.js';
import type { NavPrefs, NavPrefsPatch, NotificationPrefs } from './notifications.js';

/* ------------------------------------------------------------------ errors */
/** Every non-2xx JSON body. `code` doubles as an i18n key suffix: errors.<code>. */
export interface ApiError {
  statusCode: number;
  code: string;
  message?: L | string;
  /** validation issues: path = field key */
  issues?: { path: string; code: string; message?: L }[];
  details?: Record<string, unknown>;
}

/* ------------------------------------------------------------------ boot / auth */
export interface TenantPublicInfo {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string | null;
  logoUrl: string | null;
  brand: string | null;
  status: string;
}

/** GET /api/boot — works on any host without auth. */
export interface BootResponse {
  kind: 'platform' | 'tenant';
  platformHost: string;
  tenant: TenantPublicInfo | null;
  version: string;
}

export interface UserSettings {
  lang: Lang;
  numerals: 'latn' | 'arab';
  theme: 'light' | 'dark' | 'system';
  density: 'comfortable' | 'compact';
  pageSize: number;
  /** landing route, e.g. '/', '/attendance', '/m/student' */
  home: string;
  sidebarCollapsed: boolean;
  /** per model: visible columns / order */
  listPrefs: Record<string, { columns?: string[]; order?: string }>;
  /** muted notification categories, desktop popups */
  notificationPrefs: NotificationPrefs;
  /** side menu: open accordion groups, favorites */
  nav: NavPrefs;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  lang: 'ar', numerals: 'latn', theme: 'light', density: 'comfortable', pageSize: 80, home: '/', sidebarCollapsed: false, listPrefs: {},
  notificationPrefs: DEFAULT_NOTIFICATION_PREFS, nav: DEFAULT_NAV_PREFS,
};

/**
 * PATCH /api/settings/me body. Plain fields replace; `listPrefs` merges per model (null removes a model);
 * `notificationPrefs` merges per field; `nav.open` merges per key (null removes a key), `nav.pins` replaces the list.
 */
export type UserSettingsPatch = Partial<Omit<UserSettings, 'listPrefs' | 'notificationPrefs' | 'nav'>> & {
  listPrefs?: Record<string, UserSettings['listPrefs'][string] | null>;
  notificationPrefs?: Partial<NotificationPrefs>;
  nav?: NavPrefsPatch;
};

/**
 * Stored settings (a user_settings row, platform_admins.settings JSON, an older session) → complete UserSettings:
 * missing / null fields take the defaults, nested objects are fresh copies (never the shared defaults).
 */
export function normalizeUserSettings(stored: Partial<Record<keyof UserSettings, unknown>> | null | undefined): UserSettings {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(DEFAULT_USER_SETTINGS) as (keyof UserSettings)[]) {
    const v = stored?.[k];
    out[k] = v === undefined || v === null ? DEFAULT_USER_SETTINGS[k] : v;
  }
  const s = out as unknown as UserSettings;
  const np = (stored?.notificationPrefs ?? {}) as Partial<NotificationPrefs>;
  const nav = (stored?.nav ?? {}) as Partial<NavPrefs>;
  return {
    ...s,
    listPrefs: { ...s.listPrefs },
    notificationPrefs: { muted: [...(np.muted ?? [])], desktop: np.desktop ?? DEFAULT_NOTIFICATION_PREFS.desktop },
    nav: { open: { ...(nav.open ?? {}) }, pins: [...(nav.pins ?? [])] },
  };
}

/** Apply a PATCH (API before saving, web for the optimistic local copy). See UserSettingsPatch for the rules. */
export function mergeUserSettings(current: UserSettings, patch: UserSettingsPatch): UserSettings {
  const { listPrefs, notificationPrefs, nav, ...rest } = patch;
  const prefs = { ...current.listPrefs };
  for (const [model, p] of Object.entries(listPrefs ?? {})) {
    if (p === null) delete prefs[model];
    else prefs[model] = p;
  }
  const open = { ...current.nav.open };
  for (const [key, v] of Object.entries(nav?.open ?? {})) {
    delete open[key]; // re-inserted last: the oldest keys are the ones dropped past the limit
    if (v !== null) open[key] = v;
  }
  const keys = Object.keys(open);
  for (const key of keys.slice(0, Math.max(0, keys.length - NOTIF_LIMITS.navOpenKeysMax))) delete open[key];
  return {
    ...current,
    ...rest,
    listPrefs: prefs,
    notificationPrefs: { ...current.notificationPrefs, ...notificationPrefs },
    nav: { open, pins: nav?.pins ? [...nav.pins] : current.nav.pins },
  };
}

export interface SessionUser {
  id: number;
  name: string;
  login: string;
  kind: 'tenant' | 'platform';
  isOwner: boolean;
  roles: string[];
  perms: string[];
  teacherId: number | null;
  settings: UserSettings;
}

export interface LoginRequest {
  /** username, email (platform) or Egyptian mobile */
  login: string;
  password: string;
}

export interface AuthResponse {
  accessToken: string;
  /** seconds */
  expiresIn: number;
  user: SessionUser;
}

export interface ChangePasswordRequest {
  current: string;
  next: string;
}

/* ------------------------------------------------------------------ center settings */
/** Receipt paper: A5 sheet, or an 80 mm / 58 mm thermal roll (the printer's roll setting decides the length). */
export const RECEIPT_PAPERS = ['a5', '80mm', '58mm'] as const;
export type ReceiptPaper = (typeof RECEIPT_PAPERS)[number];

/**
 * The center logo (PUT API.settings.centerLogo, multipart field `file`): PNG, JPEG or WebP, recognized by its bytes
 * (never SVG). The browser scales it to `targetSide` px before the upload; the server refuses more than `maxBytes`
 * (413 logo_too_large) or a side longer than `maxSide` px (422 logo_too_big_dimensions).
 */
export const LOGO_LIMITS = { maxBytes: 300 * 1024, maxSide: 1024, targetSide: 512 } as const;
export const LOGO_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type LogoMime = (typeof LOGO_MIMES)[number];

/**
 * A logo URL the app may show: a same-origin path (the uploaded logo, `/api/public/center-logo?v=<etag>`). A link to
 * another site (the old «رابط الشعار» field) is never rendered: the CSP blocks it (img-src 'self' data: blob:).
 */
export function renderableLogo(url: string | null | undefined): string | null {
  const u = url?.trim();
  return u && /^\/(?![/\\])\S*$/.test(u) ? u : null;
}

export interface CenterSettings {
  nameAr: string;
  nameEn: string | null;
  logoUrl: string | null;
  brand: string | null;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  governorate: string | null;
  currency: 'EGP';
  timezone: 'Africa/Cairo';
  /** JS weekday, 6 = Saturday */
  weekStart: number;
  workingDays: number[];
  academicYearStart: string | null;
  academicYearEnd: string | null;
  defaultSessionMinutes: number;
  lateAfterMin: number;
  sessionHorizonDays: number;
  graceDays: number;
  studentCodePrefix: string;
  receiptPrefix: string;
  receiptFooter: string | null;
  receiptPaper: ReceiptPaper;
  paymentMethods: string[];
  showPiasters: boolean;
  defaultPlanId: number | null;
  waAbsenceTemplate: string | null;
  waDueTemplate: string | null;
}

/* ------------------------------------------------------------------ domains (center side) */
export interface TenantDomainInfo {
  id: number;
  domain: string;
  kind: 'subdomain' | 'custom';
  isPrimary: boolean;
  verifiedAt: string | null;
}

/* ------------------------------------------------------------------ groups / sessions / attendance */
export interface EnrollRequest {
  studentIds: number[];
  startDate?: string;
  /** override group default plan */
  planId?: number;
  discountType?: 'none' | 'percent' | 'fixed';
  discountValue?: number;
  discountReason?: string | null;
  waitlist?: boolean;
}
export interface EnrollResponse {
  enrolled: number[];
  waitlisted: number[];
  errors: { studentId: number; code: string; message: L }[];
  warnings: { studentId: number; code: string; message: L }[];
}

export interface GenerateSessionsRequest {
  from?: string;
  to?: string;
}

export interface SessionCard {
  id: number;
  groupId: number;
  groupName: string;
  subject: string | null;
  teacher: string | null;
  room: string | null;
  date: string;
  startTime: string;
  endTime: string;
  state: 'scheduled' | 'done' | 'cancelled';
  enrolled: number;
  present: number;
  absent: number;
  color: string | null;
}

export type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused';

export interface AttendanceSheetRow {
  studentId: number;
  code: string;
  /** in the UI language (English name in the English UI when there is one) */
  name: string;
  /** always the Arabic name: messages to guardians (WhatsApp) are written in Arabic whatever the UI language */
  nameAr: string;
  phone: string | null;
  guardianPhone: string | null;
  /** for the {guardian} placeholder of the WhatsApp absence message */
  guardianName?: string | null;
  /** the student's own WhatsApp number (WhatsApp absence message when the guardian has no mobile) */
  whatsapp?: string | null;
  enrollmentId: number | null;
  /** null = not marked yet */
  status: AttendanceStatus | null;
  note: string | null;
  checkInAt: string | null;
  balanceDue: number;
  /** true when the student is not enrolled in the group (make-up / guest) */
  guest: boolean;
  /**
   * A member without their own present / late / excused mark who attended this lesson (same lesson number) in another
   * equivalent group (same teacher, subject and grade): «حضر في مجموعة أخرى». Derived (ecms_covered_by), never stored;
   * null otherwise and for guests.
   */
  coveredBy?: CoveredBy | null;
}

/**
 * The session of another equivalent group where the student attended the lesson that covers their own session. Outside a
 * teacher-limited user's scope it is `hidden`: no session id (no link) and no group name.
 */
export interface CoveredBy {
  sessionId: number | null;
  groupName: string | null;
  hidden: boolean;
  date: string;
  /** 'HH:mm' */
  startTime: string;
  lessonNo: number;
}

/** PATCH /api/sessions/:id/lesson — the lesson number «رقم الحصة» (null clears it) and the optional «عنوان الدرس». */
export interface SessionLessonRequest {
  lessonNo: number | null;
  /** left as it is when omitted */
  topic?: string | null;
}
export interface SessionLessonResponse {
  lessonNo: number | null;
  topic: string | null;
  /** the suggestion for this session now (null when it has a number) */
  suggestedLessonNo: number | null;
  /** the sheet's members covered by another group's session of this lesson, after the change */
  coverage: { studentId: number; coveredBy: CoveredBy }[];
}

export interface AttendanceSheet {
  session: SessionCard & {
    topic: string | null;
    startsAt: string;
    lateAfterMin: number;
    /** the lesson number entered by the teacher («رقم الحصة») */
    lessonNo: number | null;
    /**
     * When the session has no number: the number an equivalent group already used in the same Saturday–Friday week at
     * the same position, else this group's last number + 1; null when there is nothing to suggest.
     */
    suggestedLessonNo: number | null;
    /**
     * Other groups' sessions running at the same time (same date, overlapping times, not cancelled) with the same
     * teacher or the same room (the sheet's parallel-sessions notice). A teacher-limited user only gets the ones in their scope.
     */
    parallel: ParallelSession[];
  };
  rows: AttendanceSheetRow[];
}

/**
 * Another session (or a weekly slot whose session is not generated yet) overlapping the one being marked.
 * Outside a teacher-limited user's scope it is `hidden`: ids, group name, subject, teacher and room are null
 * (the UI says «مجموعة أخرى»), only the date and times are given.
 */
export interface OverlapSession {
  /** null when hidden, or for a weekly slot without a session yet */
  sessionId: number | null;
  /** null when hidden */
  groupId: number | null;
  /** null when hidden */
  groupName: string | null;
  hidden: boolean;
  date: string;
  /** 'HH:mm' */
  startTime: string;
  /** 'HH:mm' */
  endTime: string;
  subject: string | null;
  teacher: string | null;
  room: string | null;
}

/** A parallel session: same date, overlapping times, the same (effective) teacher and/or room. */
export interface ParallelSession extends OverlapSession {
  sameTeacher: boolean;
  sameRoom: boolean;
}

/** One of the student's own groups' sessions overlapping this one (`time_conflict`). */
export interface GuestConflict extends OverlapSession {
  /** 'session' = a generated session; 'schedule' = a weekly slot on a date whose session is not generated yet */
  source: 'session' | 'schedule';
}

/** An overlapping session the same day where the student is already marked present / late (`already_marked_elsewhere`). */
export interface GuestMarkedElsewhere extends OverlapSession {
  status: AttendanceStatus;
}

/** One of the student's own active groups, compared with the session's group. */
export interface GuestOwnGroup {
  /** null when hidden */
  groupId: number | null;
  /** null when hidden («مجموعة أخرى») */
  name: string | null;
  hidden: boolean;
  subject: string | null;
  grade: string | null;
  sameSubject: boolean;
  sameGrade: boolean;
  /** same teacher, subject and grade as the session's group: the same lessons (lesson numbers) */
  equivalent: boolean;
}

export const GUEST_WARNING_CODES = [
  'not_enrolled', 'inactive_member', 'time_conflict', 'already_marked_elsewhere', 'lesson_already_attended', 'other_subject', 'other_grade',
  'parallel_session',
] as const;
export type GuestWarningCode = (typeof GUEST_WARNING_CODES)[number];

export type GuestMemberState = 'member' | 'inactive_member' | 'not_member';

/**
 * GET /api/sessions/:id/guest-check?studentId=… | ?code=… — may this student be marked on the session as a guest
 * (free make-up visit), and what should the user know first. A member gets `memberState: 'member'` and nothing else
 * (just mark them). Never carries money.
 */
export interface GuestCheckResponse {
  student: {
    id: number;
    code: string;
    /** in the UI language */
    name: string;
    nameAr: string;
    phone: string | null;
    guardianPhone: string | null;
    guardianName: string | null;
    whatsapp: string | null;
    /** the student's own grade */
    grade: string | null;
  };
  memberState: GuestMemberState;
  /** state of the student's enrollment in this group when `inactive_member` ('active' = not running on the session date) */
  enrollmentState: 'active' | 'waitlist' | 'suspended' | 'withdrawn' | 'completed' | null;
  /** the session's group, for the subject / grade warnings */
  target: { subject: string | null; grade: string | null };
  /** the student's own active groups (this one excluded) */
  groups: GuestOwnGroup[];
  conflicts: GuestConflict[];
  markedElsewhere: GuestMarkedElsewhere[];
  parallelSessions: ParallelSession[];
  /** sessions of this lesson (same number, equivalent groups, ±90 days) the student already attended (`lesson_already_attended`) */
  lessonAttended: GuestMarkedElsewhere[];
  /** whether this visit will count for the student's own group (null for a member) */
  lesson: GuestLessonInfo | null;
  /** in GUEST_WARNING_CODES order; empty for a member */
  warnings: GuestWarningCode[];
}

/**
 * What the visit means for the student's own group, by lesson number:
 * - `counts`: their own equivalent group has a session with this number → «ستُحتسب حضورًا للحصة n في مجموعته (…)»;
 * - `pending`: it has none with this number yet → it will count once one is numbered so;
 * - `no_number`: this session has no lesson number → «حدّد رقم الحصة ليُحتسب الحضور لمجموعة الطالب»;
 * - `not_equivalent`: none of the student's groups has this teacher, subject and grade → «لن تُحتسب حضورًا لمجموعته».
 */
export type GuestLessonInfo =
  | { kind: 'counts'; lessonNo: number; session: CoveredBy }
  | { kind: 'pending'; lessonNo: number }
  | { kind: 'no_number' }
  | { kind: 'not_equivalent' };

export interface AttendanceMark {
  studentId: number;
  status: AttendanceStatus;
  note?: string | null;
}
export interface SaveAttendanceRequest {
  marks: AttendanceMark[];
  /**
   * Students the user confirmed as guests (not members of the session's group) on this sheet. A mark for a non-member
   * who is not listed here and has no mark on this session yet is not saved: it comes back in `rejected` as
   * `guest_unconfirmed` (the other marks are saved).
   */
  guestsConfirmed?: number[];
}
/** Why a mark was not saved: a NEW guest (a non-member with no mark on the session yet) the server refuses. */
export type RejectedMarkCode = 'guest_unconfirmed' | 'student_archived' | 'student_inactive';
export interface RejectedMark {
  studentId: number;
  code: RejectedMarkCode;
}
export interface SaveAttendanceResponse {
  /** marks saved */
  saved: number;
  /** per-session charges created or reopened */
  charged: number;
  /**
   * Marks NOT saved — every other mark of the batch is. The save never fails as a whole for these (no 409): a member
   * withdrawn while the sheet was open (`guest_unconfirmed`) or a confirmed guest archived / deactivated before the
   * first save must not block the rest of the sheet. Always present (empty when everything was saved).
   */
  rejected: RejectedMark[];
}

/* ------------------------------------------------------------------ billing */
export interface AssignPlanRequest {
  enrollmentId?: number | null;
  planId: number;
  startDate: string;
  endDate?: string | null;
  discountType?: 'none' | 'percent' | 'fixed';
  discountValue?: number;
  discountReason?: string | null;
  discountNote?: string | null;
}

export interface InstallmentPreview {
  kind: string;
  seqNo: number;
  periodMonth: string | null;
  dueDate: string;
  amount: number;
  discountAmount: number;
}

export interface InstallmentRow extends InstallmentPreview {
  id: number;
  studentPlanId: number | null;
  groupId: number | null;
  groupName: string | null;
  paidAmount: number;
  residual: number;
  payStatus: 'paid' | 'overdue' | 'partial' | 'due' | 'upcoming' | 'cancelled';
  state: string;
}

export interface StudentBalance {
  dueNow: number;
  overdue: number;
  totalOpen: number;
  nextDue: string | null;
  credit: number;
}

export interface StudentAccount {
  studentId: number;
  plans: (Record<string, unknown> & { id: number; plan: M2O | null; group: M2O | null })[];
  installments: InstallmentRow[];
  payments: (Record<string, unknown> & { id: number; receiptNo: string; amount: number; method: string; paymentDate: string; state: string })[];
  balance: StudentBalance;
}

export interface CollectPaymentRequest {
  studentId: number;
  amount: number;
  method: string;
  reference?: string | null;
  paymentDate?: string;
  notes?: string | null;
  /** optional manual allocation; default FIFO by due date */
  allocations?: { installmentId: number; amount: number }[];
  /** limit FIFO to one enrollment */
  enrollmentId?: number | null;
}

export interface CollectPaymentResponse {
  paymentId: number;
  receiptNo: string;
  allocations: { installmentId: number; amount: number }[];
  unallocated: number;
  balance: StudentBalance;
}

export interface VoidPaymentRequest {
  reason: string;
}

/** One line of a receipt: what the money paid (a month, an installment…) or the advance credit it left. */
export interface ReceiptLine {
  description: string;
  groupName: string | null;
  periodMonth: string | null;
  amount: number;
}

/**
 * GET API.publicReceipt(token) (no sign-in, center host): what the QR on a printed receipt opens. A whitelist —
 * never the cashier's name, internal ids or the student's phone.
 */
export interface PublicReceiptData {
  /** `logoUrl` is renderable (renderableLogo) or null */
  center: Pick<CenterSettings, 'nameAr' | 'nameEn' | 'logoUrl' | 'phone' | 'address' | 'receiptFooter' | 'receiptPaper'>;
  /** `state` 'void' = the payment was voided (the receipt shows «ملغى») */
  payment: { receiptNo: string; paymentDate: string; createdAt: string; amount: number; method: string; reference: string | null; state: string; notes: string | null };
  student: { code: string; name: string };
  lines: ReceiptLine[];
  /** the student's balance after this payment (balanceAt 'payment'), or today's (balanceAt 'now': older or voided payments) */
  balanceAfter: StudentBalance;
  balanceAt: 'payment' | 'now';
  /** the QR link: `https://<slug>.<base domain>/r/<token>` */
  publicUrl: string;
}

/** GET API.billing.receipt(id) (staff): the public receipt plus the ids, the student's phone and the cashier. */
export interface ReceiptData extends PublicReceiptData {
  payment: PublicReceiptData['payment'] & { id: number };
  student: PublicReceiptData['student'] & { id: number; phone: string | null };
  receivedBy: string | null;
}

/** 22 base64url characters (128 random bits): the token of a receipt's public link. */
export const RECEIPT_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

/** Error codes of the public receipt and the center logo (ApiError.code), with their HTTP status and message. */
export const RECEIPT_ERRORS = {
  /** a malformed or unknown receipt token */
  receipt_link_invalid: {
    status: 404,
    message: { ar: 'رابط الإيصال غير صحيح أو لم يعد متاحًا.', en: 'This receipt link is not valid or no longer available.' },
  },
  /** PUT logo without a file */
  logo_required: { status: 422, message: { ar: 'اختر صورة الشعار أولًا.', en: 'Choose the logo image first.' } },
  /** PUT logo over LOGO_LIMITS.maxBytes */
  logo_too_large: {
    status: 413,
    message: {
      ar: `حجم الشعار أكبر من ${LOGO_LIMITS.maxBytes / 1024} كيلوبايت. اختر صورة أصغر.`,
      en: `The logo is larger than ${LOGO_LIMITS.maxBytes / 1024} KB. Choose a smaller image.`,
    },
  },
  /** not a PNG / JPEG / WebP (by its bytes): SVG, GIF, text… */
  logo_invalid_type: {
    status: 422,
    message: { ar: 'يجب أن يكون الشعار صورة بصيغة PNG أو JPEG أو WebP.', en: 'The logo must be a PNG, JPEG or WebP image.' },
  },
  /** a side over LOGO_LIMITS.maxSide px */
  logo_too_big_dimensions: {
    status: 422,
    message: {
      ar: `أبعاد الشعار أكبر من ${LOGO_LIMITS.maxSide} بكسل. اختر صورة أصغر.`,
      en: `The logo is larger than ${LOGO_LIMITS.maxSide} pixels. Choose a smaller image.`,
    },
  },
  /** GET the logo of a center that has none */
  logo_not_found: { status: 404, message: { ar: 'لا يوجد شعار للمركز.', en: 'The center has no logo.' } },
} as const satisfies Record<string, { status: number; message: L }>;
export type ReceiptErrorCode = keyof typeof RECEIPT_ERRORS;

/* ------------------------------------------------------------------ dashboard */
export interface DashboardData {
  activeStudents: number;
  newStudentsThisMonth: number;
  todaySessions: SessionCard[];
  attendanceRate7d: number | null;
  collectedToday: number;
  collectedThisMonth: number;
  overdueAmount: number;
  overdueStudents: number;
  topOverdue: { studentId: number; name: string; code: string; phone: string | null; overdue: number }[];
  collectionsByMonth: { month: string; amount: number }[];
}

/* ------------------------------------------------------------------ reminders (WhatsApp to guardians) */
export type ReminderKind = 'absence' | 'due';
/**
 * How a reminder left the center: 'wa_link' = a person tapped a wa.me link (WhatsApp opens with the text ready);
 * 'wa_api' is reserved for a WhatsApp Business API sender (server-side delivery).
 */
export type ReminderChannel = 'wa_link' | 'wa_api';
/** Whose number a reminder goes to: the guardian's, else the student's own. */
export type ReminderPhoneSource = 'guardian' | 'student';
/** GET /api/reminders/dues?scope= — 'overdue' = past the grace days, 'due' = anything due today or earlier. */
export type DueReminderScope = 'overdue' | 'due';
/** A dues reminder counts as "sent" for this many days (the list shows it as sent, the queue skips it). */
export const DUE_REMINDER_WINDOW_DAYS = 7;

/** GET /api/reminders/absences?date= — one absent mark on that date. */
export interface AbsenceReminderRow {
  studentId: number;
  studentName: string;
  code: string;
  guardianName: string | null;
  /** E.164 mobile: the guardian's, else the student's; null = no number WhatsApp can reach */
  phone: string | null;
  phoneSource: ReminderPhoneSource | null;
  groupId: number;
  groupName: string;
  sessionId: number;
  date: string;
  /** 'HH:mm' */
  startTime: string;
  /** last reminder about this absence (this session), ISO timestamp */
  lastSentAt: string | null;
}

/** GET /api/reminders/dues?scope= — one student with money due. */
export interface DueReminderRow {
  studentId: number;
  studentName: string;
  code: string;
  guardianName: string | null;
  phone: string | null;
  phoneSource: ReminderPhoneSource | null;
  /** due today or earlier */
  dueNow: number;
  /** due past the center's grace days */
  overdue: number;
  /** next installment date after today (null = nothing upcoming) */
  nextDue: string | null;
  /** oldest unpaid due date (today or earlier) */
  oldestDueDate: string | null;
  /** the open installments that are due now (recorded as the reminder's ref) */
  installmentIds: number[];
  /** last dues reminder within the last DUE_REMINDER_WINDOW_DAYS days, ISO timestamp */
  lastSentAt: string | null;
}

/** What a reminder was about. */
export interface ReminderRef {
  sessionId?: number;
  date?: string;
  installmentIds?: number[];
}

/** POST /api/reminders/log — record a reminder that was just sent (the rendered text is stored as sent). */
export interface LogReminderRequest {
  kind: ReminderKind;
  studentId: number;
  /** E.164 */
  phone: string;
  message: string;
  ref: ReminderRef;
}

/** POST /api/reminders/log answer and GET /api/reminders/history?studentId=&limit= rows (newest first). */
export interface ReminderLogEntry {
  id: number;
  kind: ReminderKind;
  studentId: number;
  phone: string;
  message: string;
  ref: ReminderRef;
  channel: ReminderChannel;
  sentBy: number | null;
  sentByName: string | null;
  sentAt: string;
}

/* ------------------------------------------------------------------ platform */
export interface CreateTenantRequest {
  slug: string;
  nameAr: string;
  nameEn?: string | null;
  plan?: 'trial' | 'basic' | 'pro';
  ownerName: string;
  /** Egyptian mobile — also the owner's login */
  ownerPhone: string;
  /** optional; generated when omitted */
  ownerPassword?: string | null;
}

export type ProvisionStep = 'database' | 'migrations' | 'seed' | 'domain';
export interface ProvisionStatus {
  tenantId: number;
  slug: string;
  status: 'provisioning' | 'active' | 'suspended' | 'failed' | 'archived';
  steps: { step: ProvisionStep; state: 'pending' | 'running' | 'done' | 'failed' }[];
  error: string | null;
  url: string;
}

export interface CreateTenantResponse {
  tenantId: number;
  slug: string;
  url: string;
  ownerLogin: string;
  /** shown ONCE */
  ownerPassword: string;
  status: ProvisionStatus;
}

export const RESERVED_SLUGS = ['www', 'api', 'admin', 'app', 'static', 'cdn', 'mail', 'ecms', 'platform', 'status', 'help', 'internal', 'demo-admin'];
export const SLUG_RE = /^[a-z][a-z0-9-]{2,30}$/;

export type { ScheduleSlot };
