import type { PortalAuthConfig, PortalBootFlags } from './portal.js';
import type { WaBootFlags, WaMessageStatus } from './whatsapp.js';
import type { LearningBootFlags } from './learning/availability.js';
import type { AppBootFlags } from './mobile.js';
import type { L, Lang } from './i18n.js';
import type { M2O } from './model.js';
import type { ScheduleSlot } from './eg/calendar.js';
import { DEFAULT_NAV_PREFS, DEFAULT_NOTIFICATION_PREFS, NOTIF_LIMITS } from './notifications.js';
import type { ReceiptPaper } from './receipt.js';
import type { AccessMode } from './commerce.js';
import type { MarkRejected, SavedSessionMarks, SessionMarksSettings } from './marks.js';
import type { NavPrefs, NavPrefsPatch, NotificationPrefs } from './notifications.js';
import { DEFAULT_TOUR_STATE, mergeTourState, normalizeTourState, type TourState, type TourStatePatch } from './tours-state.js';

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
  /**
   * The center's access mode (`tenants.access`, commerce.ts): `full`, `read_only` or `billing_only` (the minimal paywall
   * shell). Center hosts only; absent on the platform host. Subscription details come from API.saas.subscription.
   */
  access?: AccessMode;
  /**
   * Center hosts (Phase 3): the center's website is switched on (`site_settings.enabled`). Then the staff app's entry is
   * `/admin` — a sign-in at the root base lands there with a full page load (landing.ts staffEntryHref), because `/`
   * becomes the public site once published. Absent / false: everything behaves exactly as before Phase 3.
   */
  siteEnabled?: boolean;
  /**
   * Center hosts (Phase 4, portal.ts): `available` = the platform made the student and guardian portal available to this
   * center (platform setting `portal`); `enabled` = available and the center switched it on (`portal_settings.enabled`).
   * The staff app shows the portal's settings section / roles permissions only while available, the student page's
   * «البوابة» tab only while enabled. Absent / false (the default, and any read failure): nothing of the portal shows.
   */
  portal?: PortalBootFlags;
  /**
   * Phase 4 (the startup of `/portal/**`): `GET /api/boot?portal=1` on a center host whose portal is OPEN also carries
   * the portal's PortalAuthConfig (exactly API.portal.auth.config's answer), so the portal starts with one call instead
   * of two in a row. Absent otherwise (closed, another host, no `?portal=1`, any read failure): the portal asks
   * API.portal.auth.config as before.
   */
  portalConfig?: PortalAuthConfig;
  /**
   * Center hosts (Phase 5, whatsapp.ts): the center's WhatsApp Business — ABSENT while the platform has not made it
   * available (platform setting `whatsapp`): then the staff app shows nothing of it (no settings section, no permissions in
   * the roles editor, no «المحادثات» menu) and every message goes through wa.me exactly as before. Present: `active`,
   * `paused`, `chat` and the send mode of each kind (`api` / `link`).
   */
  whatsapp?: WaBootFlags;
  /**
   * Center hosts (Phase 9, learning/availability.ts): «التعلّم» — ABSENT while the platform has not made it available
   * (platform setting `learning`, default no center): the answer is then byte for byte the one before Phase 9 and the
   * staff app shows nothing of it (no menu entry, no permissions in the roles editor, no student tab). Present:
   * `available` (true), `video` (protected video, P2), `app` (the learner area is open: the portal's «التعلّم» and
   * Phase 8's app `learn` tab).
   */
  learning?: LearningBootFlags;
  /**
   * Center hosts (Phase 8, mobile.ts): the «ECMS Pro» app — ABSENT while the platform setting `apps.mobile` does not list
   * the center (the default: no center), and then the boot is byte for byte the one before Phase 8. Present: `mobile`
   * (true) and `push` (`apps.push`). The app shows «أنا من فريق المركز» only while it is present, and the web shows
   * nothing of Phase 8 (the devices panels list web sessions only, no «تطبيق المحمول» section) while it is absent.
   */
  app?: AppBootFlags;
  /**
   * D1 (desktop.ts): `true` while the platform setting `desktop_release.downloads` is on: the web app then shows its
   * «تطبيق الكمبيوتر» links. ABSENT otherwise, so the answer stays byte for byte the one before.
   */
  desktopDownloads?: true;
  /**
   * Center hosts (Phase 8), sent ONLY together with `app`: the center's own subdomain `<slug>.<TENANT_BASE_DOMAIN>`
   * (cms/center/canonical.ts slugHost) — the only host the app talks to (D7). A custom domain's boot names it, and the
   * app re-boots there and requires the same `tenant.id`. A host name, never a scheme or a port.
   */
  primaryHost?: string;
  /**
   * Phase 5 (Spaces + CDN): the media CDN origin while MEDIA_STORAGE=spaces (`MEDIA_CDN_BASE`); stored `/files/…` paths
   * are shown through it (cms.ts mediaHref). Absent with local storage: paths stay same-origin, as before.
   */
  mediaBase?: string;
  /**
   * Phase 7 (docs/PHASE7-PLAN.md §A.2, the console on its own host): the platform host's face this boot came from —
   * `console` (CONSOLE_HOST), `site` (the marketing host once the console moved: no console, no session restore),
   * `both` (the platform host during the transition). Sent only once CONSOLE_HOST is set (absent = `both`: the answer
   * before Phase 7, byte for byte); never on center hosts.
   */
  surface?: BootSurface;
  /** Phase 7 (with `surface`): the marketing site's origin (https://ecms.tadreb.live; development with the dev server's port). */
  siteOrigin?: string;
  /** Phase 7 (with `surface`): the console's own origin (https://admin.ecms.tadreb.live). */
  consoleOrigin?: string | null;
}

/** BootResponse.surface (Phase 7). */
export type BootSurface = 'console' | 'site' | 'both';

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
  /** «الجولة الإرشادية» (tours.ts): automatic tours on / off, the invitation of older accounts, the tours seen */
  tours: TourState;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  lang: 'ar', numerals: 'latn', theme: 'light', density: 'comfortable', pageSize: 80, home: '/', sidebarCollapsed: false, listPrefs: {},
  notificationPrefs: DEFAULT_NOTIFICATION_PREFS, nav: DEFAULT_NAV_PREFS, tours: DEFAULT_TOUR_STATE,
};

/**
 * PATCH /api/settings/me body. Plain fields replace; `listPrefs` merges per model (null removes a model);
 * `notificationPrefs` merges per field; `nav.open` merges per key (null removes a key), `nav.pins` replaces the list;
 * `tours` as mergeTourState: `auto` / `invite` replace, `seen` merges per tour id (null forgets it; unknown ids dropped).
 */
export type UserSettingsPatch = Partial<Omit<UserSettings, 'listPrefs' | 'notificationPrefs' | 'nav' | 'tours'>> & {
  listPrefs?: Record<string, UserSettings['listPrefs'][string] | null>;
  notificationPrefs?: Partial<NotificationPrefs>;
  nav?: NavPrefsPatch;
  tours?: TourStatePatch;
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
    tours: normalizeTourState(stored?.tours),
  };
}

/** Apply a PATCH (API before saving, web for the optimistic local copy). See UserSettingsPatch for the rules. */
export function mergeUserSettings(current: UserSettings, patch: UserSettingsPatch): UserSettings {
  const { listPrefs, notificationPrefs, nav, tours, ...rest } = patch;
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
    tours: tours ? mergeTourState(current.tours, tours) : current.tours,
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
  /** «الصورة الشخصية»: the 256 px photo's path (people.ts avatarSrc), null = initials; always null for platform staff */
  avatar: string | null;
  settings: UserSettings;
}

export interface LoginRequest {
  /** username, email (platform) or Egyptian mobile */
  login: string;
  password: string;
  /**
   * Platform staff with two-step verification (Phase 2, A4; platform-console.ts PlatformTotp*): the 6-digit code or a
   * recovery code, sent again with the password after a 401 `totp_required`.
   */
  totp?: string;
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
  /** WhatsApp texts of the marks messages (marks.ts, reminders.ts REMINDER_TEMPLATE_FIELD); null = the default */
  waResultTemplate: string | null;
  waResultStudentTemplate: string | null;
  waExamTemplate: string | null;
  waExamStudentTemplate: string | null;
  /** «الدرجات»: the per-session boxes of the attendance sheet (both on by default) */
  marksRecitationEnabled: boolean;
  marksHomeworkEnabled: boolean;
  /**
   * The default maximum of each session mark (> 0, ≤ MARKS_LIMITS.maxScoreMax, default 10). Copied onto a mark when it
   * is first written: changing it never alters old marks.
   */
  marksRecitationMax: number;
  marksHomeworkMax: number;
  /**
   * «الحضور الذاتي»: how many minutes before a session starts the student may check in at the kiosk (0–180, default 30;
   * POS_LIMITS). Until the session's end; after start + lateAfterMin the mark is «متأخر».
   */
  selfCheckinBeforeMin: number;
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
   * Session marks «التسميع» / «الواجب» (marks.ts): the score and the maximum copied onto it when it was first written;
   * null = no mark. Only present / late rows have marks (a guest's marks live on this row too). The sheet GET always
   * sends these four and the two below (optional only for rows the web builds itself, e.g. a guest just added).
   */
  recitationScore?: number | null;
  recitationMax?: number | null;
  homeworkScore?: number | null;
  homeworkMax?: number | null;
  /** the student's private results link (`/s/<token>`) when the user may send results (result:send), else null */
  resultsUrl?: string | null;
  /**
   * Last WhatsApp message about this session per kind ('absence', 'result', 'result_student'), ISO timestamps from
   * reminder_log; only kinds the user may log (canLogReminder).
   */
  lastSent?: Partial<Record<ReminderKind, string>>;
  /**
   * Phase 5: per kind (the same kinds as lastSent), the latest send of that message through the center's WhatsApp
   * Business number (ReminderLastWa) — the status chip of a send from another tab, device or the automatic sends.
   * Absent when there is none (always, for a center without WhatsApp Business).
   */
  lastWa?: Partial<Record<ReminderKind, ReminderLastWa>>;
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
    /** the subject in Arabic whatever the UI language: the WhatsApp marks messages are written in Arabic */
    subjectAr: string | null;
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
    /** the center's «الدرجات» settings: which boxes the sheet shows and the maximum a new mark gets */
    marks: SessionMarksSettings;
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

/**
 * How a mark is written when the student already has one on the session (PUT API.attendance.save):
 * - `set` (the default; an explicit tap on the sheet): the status sent replaces the stored one;
 * - `ifUnmarked` («الباقون غائبون»): written only when the student has no mark yet; a stored mark (any status, e.g. a
 *   check-in at the reception since the sheet was opened) is kept and comes back in `kept`;
 * - `checkIn` (a scan, an added guest, a typed score, «الكل حاضر» for unmarked rows): status present or late only;
 *   written when there is no mark or the stored one is `absent` (upgraded), while a present / late / excused mark is kept
 *   (`kept`), so a check-in never turns «متأخر» into «حاضر» nor overrides an excuse.
 */
export type AttendanceWriteMode = 'set' | 'ifUnmarked' | 'checkIn';
export const ATTENDANCE_WRITE_MODES: readonly AttendanceWriteMode[] = ['set', 'ifUnmarked', 'checkIn'];

export interface AttendanceMark {
  studentId: number;
  status: AttendanceStatus;
  /** omitted = keep the stored note (null for a new mark); null or '' = clear it; a string = the note */
  note?: string | null;
  /** default `set` (AttendanceWriteMode); `checkIn` needs status present or late (else 422) */
  mode?: AttendanceWriteMode;
  /**
   * Session marks (marks.ts): omitted = keep the stored score; null = clear it; a number = the score out of the row's
   * maximum (the center default is copied onto the row on its first write). Send only the boxes the user touched, so
   * another device's marks are never overwritten. A status other than present / late clears both scores.
   */
  recitation?: number | null;
  homework?: number | null;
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
/** A mark the save did not write because of its `mode` (AttendanceWriteMode): the row as it is stored. */
export interface KeptMark {
  studentId: number;
  status: AttendanceStatus;
  note: string | null;
  checkInAt: string | null;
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
  /** scores NOT saved (the status was): marks switched off, not present / late, out of range. Always present. */
  marksRejected: MarkRejected[];
  /**
   * The stored marks of every saved or kept row after the save (also untouched boxes: the sheet refreshes boxes nobody is
   * editing).
   */
  savedMarks: SavedSessionMarks[];
  /**
   * Marks not written because of their `mode` (another device marked the student since the sheet was loaded): the sheet
   * shows the stored status instead. Scores sent with them are still checked against the stored row (an excused or absent
   * row: `not_present`). Kept rows are not counted in `saved` and are never settled again. Always present.
   */
  kept: KeptMark[];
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

/**
 * «تعديل الخطة»: new terms for an active monthly student plan (POST /api/student-plans/:id/edit[/preview]). They apply
 * from the current month: the enrollment's live monthly charges of this month and later are re-priced (money paid
 * beyond a new net goes back to credit, a charge now worth more reopens), and later months bill the new terms.
 */
export interface PlanEditRequest {
  /** the monthly price */
  amount: number;
  discountType: 'none' | 'percent' | 'fixed';
  discountValue: number;
  discountReason?: string | null;
  discountNote?: string | null;
}

export interface PlanEditTerms {
  amount: number;
  discountType: 'none' | 'percent' | 'fixed';
  discountValue: number;
  discountReason: string | null;
  discountNote: string | null;
}

/** One re-priced charge (before → after). `after.state` is the state once the student's credit was applied. */
export interface PlanEditCharge {
  installmentId: number;
  periodMonth: string;
  groupName: string | null;
  before: { amount: number; discountAmount: number; paidAmount: number; residual: number; state: string };
  after: { amount: number; discountAmount: number; paidAmount: number; residual: number; state: string };
}

export interface PlanEditResult {
  studentPlanId: number;
  studentId: number;
  before: PlanEditTerms;
  after: PlanEditTerms;
  charges: PlanEditCharge[];
  /** money that went back to credit because a paid month is now worth less */
  released: number;
  /** the student's credit before and after (after = once credit was spent on open dues) */
  creditBefore: number;
  creditAfter: number;
  /** months whose LMS access follows the change: settled now (subscribed) / no longer settled (removed after a grace) */
  lms: { settled: string[]; unsettled: string[] };
  balance: StudentBalance;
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
  /** what an `extra` charge is for (e.g. «مبلغ مستقطع عند الاسترداد»); other kinds: null */
  note?: string | null;
  /**
   * A book line's charge («الكتب والمذكرات», inventory.ts): the order it belongs to (BO-…), else null. Never a «استرداد»
   * candidate (D5): a book comes back through the order's «إرجاع», which restocks it and turns its money into credit.
   */
  bookOrderId?: number | null;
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
  /** `refundedAmount` = what refunds drew from the payment (amount = allocated + unallocated + refunded) */
  payments: (Record<string, unknown> & { id: number; receiptNo: string; amount: number; method: string; paymentDate: string; state: string; refundedAmount: number })[];
  /** the student's refunds («عمليات الاسترداد»), newest first */
  refunds: RefundRow[];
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

/* ------------------------------------------------------------------ refunds («استرداد») */
/**
 * Charge kinds whose paid money a refund may release by cancelling the charge. Never a per-session charge (it bills
 * attendance that happened), the registration fee (never refundable) or the imported opening debt («رصيد سابق»).
 */
export const REFUNDABLE_KINDS = ['monthly', 'installment', 'full', 'extra'] as const;
export type RefundableKind = (typeof REFUNDABLE_KINDS)[number];

/** The installment fields isRefundCandidate looks at (InstallmentRow has them). */
export interface RefundCandidateFields {
  kind: string;
  state: string;
  paidAmount: number;
  periodMonth: string | null;
  dueDate: string;
  /** a book line's charge (InstallmentRow.bookOrderId): never a candidate */
  bookOrderId?: number | null;
}

/**
 * A charge staff may tick in the refund dialog: live (open or paid), something paid on it, a REFUNDABLE_KINDS kind,
 * for the current month or a later one (its period month, else its due date; `today` = the Cairo date, cairoToday()),
 * and not a book line's charge (D5: books come back through the order's «إرجاع»). The API mirrors this rule in SQL
 * (modules/billing/refunds.ts) and also leaves out the deduction charge of a posted refund.
 */
export function isRefundCandidate(i: RefundCandidateFields, today: string): boolean {
  const from = `${today.slice(0, 7)}-01`;
  return (i.state === 'open' || i.state === 'paid') && i.paidAmount > 0 && !i.bookOrderId
    && (REFUNDABLE_KINDS as readonly string[]).includes(i.kind) && (i.periodMonth ?? i.dueDate) >= from;
}

/** POST API.refunds.preview: what a refund would do (a dry run of the refund itself; nothing is kept). */
export interface RefundPreviewRequest {
  studentId: number;
  /** ticked candidates (installment ids): cancelled, their paid money joins the refund */
  chargeIds?: number[];
  /** withdraw the student from all groups (active, waitlist, suspended) and set the status to «منسحب» */
  deactivate?: boolean;
}

/** POST API.refunds.create (Idempotency-Key header required; permission payment:refund). */
export interface RefundRequest extends RefundPreviewRequest {
  /** paid out to the student: > 0 and amount + deduction ≤ the refundable maximum */
  amount: number;
  /** kept by the center («مبلغ مستقطع»): recorded as a charge paid from the credit; the rest stays credit */
  deduction?: number;
  method: string;
  reference?: string | null;
  /** today or earlier (default today) */
  refundDate?: string;
  /** 3–300 characters; also the enrollments' withdraw reason when deactivating */
  reason: string;
  notes?: string | null;
}

/** A charge a refund cancelled («المبالغ المحررة») or paid from the credit («سداد مستحقات على الطالب»). */
export interface RefundChargeLine {
  installmentId: number;
  kind: string;
  seqNo: number;
  periodMonth: string | null;
  dueDate: string;
  groupName: string | null;
  note: string | null;
  /** cancelled: what had been paid on it; settled: what the credit paid on it */
  amount: number;
}

/** An enrollment ended by «سحب الطالب من جميع المجموعات». */
export interface RefundWithdrawal {
  enrollmentId: number;
  groupId: number;
  groupName: string;
  previousState: 'active' | 'waitlist' | 'suspended';
}

/** A general plan (a student plan with no group) closed by «سحب الطالب من جميع المجموعات». */
export interface RefundClosedPlan {
  studentPlanId: number;
  type: string;
  /** the plan's name; null when its template was deleted */
  planName: L | null;
}

/**
 * How the refundable maximum comes about: «الرصيد الحالي» (creditBefore) + «المبالغ المحررة» (released) − «سداد
 * مستحقات على الطالب» (settled) = «الحد الأقصى للاسترداد» (refundable).
 */
export interface RefundBreakdown {
  /** the student's credit before the refund (after the current month was billed) */
  creditBefore: number;
  released: RefundChargeLine[];
  settled: RefundChargeLine[];
  refundable: number;
  /** filled when deactivating */
  withdrawn: RefundWithdrawal[];
  /** general plans closed when deactivating (absent on refunds stored before this field) */
  closedPlans?: RefundClosedPlan[];
}

/** A charge the dialog lists as a tick box. */
export interface RefundCandidate {
  id: number;
  kind: string;
  seqNo: number;
  periodMonth: string | null;
  dueDate: string;
  groupId: number | null;
  groupName: string | null;
  /** net (amount − discount) */
  amount: number;
  paidAmount: number;
  state: string;
  /** cancelled anyway by the withdrawal (deactivate): shown ticked and disabled */
  autoCancelled: boolean;
}

/** POST API.refunds.preview answer. */
export interface RefundPreview extends RefundBreakdown {
  studentId: number;
  /** the student's candidates before anything was cancelled (ticked or not) */
  candidates: RefundCandidate[];
}

/** refunds.breakdown as stored with a refund: the vouchers are built from it, so a reprint never changes. */
export interface StoredRefundBreakdown extends RefundBreakdown {
  amount: number;
  deduction: number;
  /** refundable − amount − deduction: stays as the student's credit («يبقى رصيدًا للطالب») */
  keptAsCredit: number;
}

/** POST API.refunds.create answer (an Idempotency-Key replay returns the original). */
export interface RefundResponse {
  refundId: number;
  refundNo: string;
  amount: number;
  deduction: number;
  keptAsCredit: number;
  deactivated: boolean;
  withdrawn: RefundWithdrawal[];
  closedPlans: RefundClosedPlan[];
  balance: StudentBalance;
}

/** POST API.refunds.void(id) («إلغاء الاسترداد»): the money goes back to the credit only. */
export interface RefundVoidRequest {
  reason: string;
}
export interface RefundVoidResponse {
  refundId: number;
  refundNo: string;
  state: 'void';
  balance: StudentBalance;
}

/** One refund in the student account («عمليات الاسترداد»). */
export interface RefundRow {
  id: number;
  refundNo: string;
  refundDate: string;
  amount: number;
  deduction: number;
  method: string;
  reference: string | null;
  state: 'posted' | 'void';
  reason: string;
  voidReason: string | null;
  deactivated: boolean;
  /** the «مبلغ مستقطع» charge (never itself a refund candidate while the refund is posted) */
  deductionInstallmentId: number | null;
  paidBy: string | null;
  /** ISO timestamp */
  createdAt: string;
}

/* ------------------------------------------------------------------ dashboard */
export interface DashboardData {
  activeStudents: number;
  newStudentsThisMonth: number;
  todaySessions: SessionCard[];
  attendanceRate7d: number | null;
  /** gross: posted payments (refunds are not subtracted here; the home page shows collected − refunded) */
  collectedToday: number;
  collectedThisMonth: number;
  /** posted refunds by refund date */
  refundedToday: number;
  refundedThisMonth: number;
  overdueAmount: number;
  overdueStudents: number;
  topOverdue: { studentId: number; name: string; code: string; phone: string | null; overdue: number }[];
  /** `amount` gross collected, `refunded` posted refunds of the month */
  collectionsByMonth: { month: string; amount: number; refunded: number }[];
}

/* ------------------------------------------------------------------ reminders (WhatsApp to guardians) */
/**
 * What a WhatsApp message is about, and to whom: 'absence' / 'due' go to the guardian (else the student's own
 * number); 'result' (session marks) and 'exam' (a published exam's result) go to the guardian, their '_student'
 * twins to the student (reminders.ts reminderRecipients).
 */
export type ReminderKind = 'absence' | 'due' | 'result' | 'result_student' | 'exam' | 'exam_student';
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
  /** Phase 5: the latest send of it through the center's WhatsApp Business number (ReminderLastWa); absent = none */
  lastWa?: ReminderLastWa | null;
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
  /** Phase 5: the latest dues send within that window through the center's WhatsApp Business number; absent = none */
  lastWa?: ReminderLastWa | null;
}

/**
 * Phase 5 (W1's chips): the LATEST send of one message through the center's WhatsApp Business number — a reminder_log
 * `wa_api` row whose wa_messages row still exists — unless a later send of that message went another way (a wa.me
 * link): then there is none. Any status, `failed` included (the chip offers «إعادة الإرسال»); the lists' «تم الإرسال»
 * (lastSentAt / lastSent) still ignore failed sends.
 */
export interface ReminderLastWa {
  logId: number;
  messageId: number;
  status: WaMessageStatus;
  /** reminder_log.sent_at, ISO */
  sentAt: string;
}

/** What a reminder was about. */
export interface ReminderRef {
  /** 'absence', 'result', 'result_student' */
  sessionId?: number;
  date?: string;
  /** 'due' */
  installmentIds?: number[];
  /** 'exam', 'exam_student' */
  examId?: number;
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
  /** Phase 5: a `wa_api` row's message status (reminder_log.wa_message_id → wa_messages; M2 fills it); absent for wa.me rows */
  waStatus?: WaMessageStatus | null;
}

/* ------------------------------------------------------------------ platform */
export interface CreateTenantRequest {
  slug: string;
  nameAr: string;
  nameEn?: string | null;
  /** @deprecated accepted and ignored (the legacy `tenants.plan` is written 'trial'); choose `subscription.planCode` */
  plan?: 'trial' | 'basic' | 'pro';
  /**
   * The center's SaaS subscription: `founding` (free, never invoiced) or a billable plan's trial (`standard`). Optional
   * while the console migrates (W1); the commerce service decides the default.
   */
  subscription?: { planCode: string };
  /**
   * The lead this center converts («تحويل إلى مركز» on /admin/leads/:id): in the same transaction `leads.tenant_id` is
   * set and the lead becomes `won` (a `status` activity by the admin) unless it already is. Needs `lead:update` (403
   * otherwise); 422 `lead_not_found`; 409 `lead_converted` when the lead already names another center.
   * `planCode: 'founding'` needs `subscription:override` (403 otherwise: support creates standard trials only).
   */
  leadId?: number | null;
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
  /** `resetting`: a wipe job runs (center-wipe.ts) */
  status: 'provisioning' | 'active' | 'suspended' | 'failed' | 'archived' | 'resetting';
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

/**
 * Slugs no center may take (subdomains and paths of the platform). Never add a LIVE center's slug ('demo' and
 * 'ibrahiemel-tatawy' stay allowed): tls-ask refuses a reserved slug, so that center would lose its certificate. A unit
 * test (reserved-slugs.spec.ts) and the API's startup self-check guard this. 'en' / 'ar' need no entry (SLUG_RE wants
 * 3+ characters).
 */
export const RESERVED_SLUGS = [
  'www', 'api', 'admin', 'app', 'static', 'cdn', 'mail', 'ecms', 'platform', 'status', 'help', 'internal', 'demo-admin',
  // sales & marketing program (docs/SAAS-DESIGN.md §2.6)
  'blog', 'pricing', 'signup', 'signin', 'login', 'portal', 'billing', 'pay', 'files', 'media', 'assets', 'support', 'account',
  'dashboard', 'sites', 'preview', 'docs', 'console', 'sandbox', 'odoo', 'tadreb', 'sales', 'subscription',
  // the example center of the public site, the copy deck and the sample links («مركز النور التعليمي», docs/design/copy)
  'alnour',
];
export const SLUG_RE = /^[a-z][a-z0-9-]{2,30}$/;

export type { ScheduleSlot };
