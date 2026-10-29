/**
 * The student and guardian portal «بوابة الطلاب وأولياء الأمور» (Phase 4; docs/SAAS-DESIGN.md §7, docs/CONTRACTS.md
 * «Phase 4 (portal) — step 0 p4-0»). Plain TypeScript (no zod: the request validators are portal-schemas.ts), safe for
 * any chunk. The texts of the privacy notice and the processor notice are portal-notices.ts (P1's wording).
 *
 * WHO SEES WHAT — the authorization rule (A7 computes it LIVE on every request, nothing cached), for a verified phone P:
 *   linked students = { students.guardian_phone = P (allow_guardians) } ∪ { students.phone = P (allow_students) }
 *                     ∪ { portal_contacts.phone_e164 = P }   — `students.whatsapp` is never used
 *                     minus portal_blocks (P, student), limited to `allowed_statuses`, only while the portal is OPEN.
 * The portal is OPEN for a center only when the platform made it available (platform setting `portal`,
 * portalAvailableFor()) AND the center switched it on (`portal_settings.enabled`, which needs the processor notice
 * accepted). Closed: every /api/portal/** call answers 404 `portal_disabled`, `/portal` shows the neutral page
 * «البوابة غير مفعّلة لهذا المركز», and the staff app shows nothing of the portal (no tab, no section).
 *
 * Every DTO below is a WHITELIST: never another student, never a phone (only the user's own, masked), never notes, the
 * national ID, a guardian's name, money (unless `showMoney`) or teacher data beyond the display name.
 * forbiddenPortalKeys() finds the keys that must never appear; A7's snapshot tests run it over every answer.
 */
import type { MarkRating, MarkValue, PublicResultsData } from './marks.js';
import type { L, Lang } from './i18n.js';
import type { LmsSyncStatus } from './lms.js';
import type { CenterThemeTokens } from './site/themes.js';
import type { WaMessageStatus } from './whatsapp.js';
import type { TourState } from './tours-state.js';

/* ------------------------------------------------------------------ limits and constants */

export const PORTAL_LIMITS = {
  /** the portal access token (JWT, audience `p:<tenantId>`) */
  accessTtlSec: 15 * 60,
  /** the refresh cookie `__Host-ecms_prt`: 60 days, sliding (every rotation issues a fresh 60 days) */
  refreshTtlDays: 60,
  /** live sessions (refresh families = devices) per identity: a 6th login revokes the oldest */
  maxSessionsPerIdentity: 5,
  /** a staff-issued login link «رابط الدخول إلى البوابة»: one use, 24 hours */
  loginLinkTtlHours: 24,
  /** failed OTP verifications (and failed links) of one phone in an hour that lock it… */
  failuresPerHourLock: 10,
  /** …for this long */
  lockMinutes: 60,
  /** login-link redemptions (any outcome) per IP hash and hour */
  linkAttemptsPerIpPerHour: 30,
  /** `portal_settings.daily_otp_cap`: the center's own daily budget of portal codes (also capped by the platform's) */
  dailyOtpCapDefault: 50,
  dailyOtpCapMax: 5000,
  /** second guardians «رقم محمول إضافي» per student (portal_contacts) */
  maxContactsPerStudent: 4,
  /** retention (P1's job, docs/PORTAL.md): access log 180 days; auth attempts 2 days; used / expired login links 7 days */
  accessLogRetentionDays: 180,
  authAttemptRetentionDays: 2,
  loginLinkRetentionDays: 7,
  /** rows per page of the attendance history */
  attendancePageSize: 50,
  /** `device_label` (from the user agent: «Chrome على Android») */
  deviceLabelMax: 120,
  relationMax: 40,
  reasonMax: 200,
  /** «حذف بيانات البوابة لهذا الرقم»: the required reason's shortest length (trimmed) */
  eraseReasonMin: 3,
} as const;

/** The refresh cookie (HttpOnly, Secure, SameSite=Strict, Path=/, host-only). `__Host-` needs Secure: plain-http development uses the bare name. */
export const PORTAL_REFRESH_COOKIE = '__Host-ecms_prt';
export const PORTAL_REFRESH_COOKIE_DEV = 'ecms_prt';

/** JWT audience of a portal access token. Staff tokens are `t:<tenantId>`, the console's `platform`: no guard accepts another's. */
export const portalAudience = (tenantId: number): string => `p:${tenantId}`;

/** The SPA's portal pages (W6), all under the ROOT base (never `/admin/portal`). Staff link to them with absolute URLs. */
export const PORTAL_PATHS = {
  home: '/portal',
  login: '/portal/login',
  student: (id: number) => `/portal/s/${id}`,
  devices: '/portal/devices',
} as const;

/**
 * A staff-issued login link: `https://<center host>/portal/login#t=<token>` — the token rides in the FRAGMENT, so it
 * never reaches a server, a log or a Referer; the SPA posts it to API.portal.auth.link. `origin` = the center's own
 * origin (`https://<slug>.ecms.tadreb.live`, or the verified custom domain the staff member is on).
 */
export const portalLoginUrl = (origin: string, token: string): string => `${origin.replace(/\/+$/, '')}${PORTAL_PATHS.login}#t=${encodeURIComponent(token)}`;
/** How a login link's `#`, `&` and `=` may reach us: as typed, percent-encoded once (`%23`) or twice (`%2523`). */
const LOGIN_FRAG = '#|%23|%2523';
const LOGIN_AMP = '&|%26|%2526';
const LOGIN_EQ = '=|%3D|%253D';
/** A fragment as it may reach us: from its `#` (typed or encoded) to the next whitespace or `#`. */
const LOGIN_FRAGMENT_RE = new RegExp(`(?:${LOGIN_FRAG})[^\\s#]*`, 'gi');
const LOGIN_FRAGMENT_HEAD_RE = new RegExp(`^(?:${LOGIN_FRAG})`, 'i');
/** A `t` parameter of a fragment's body: its first part or any `&`-part (the portal takes `t` from ANY part). */
const LOGIN_PARAM_RE = new RegExp(`(^|${LOGIN_AMP})t(${LOGIN_EQ})[A-Za-z0-9_-]+`, 'gi');
/**
 * Text a center KEEPS (Phase 5: the inbox's stored messages, their previews, an inbound location's name / address) never
 * holds a usable login link: every login token masked — `#t=<token>` → `#t=…` — wherever the portal would find it: the
 * fragment's first parameter or any `&`-parameter after it (`#x=1&t=…`, `#&t=…`), the `#`, `&` and `=` typed or
 * percent-encoded once or twice on the way (`%23t%3D…`, `%23x=1%26t%3D…`, `%2523t%253D…`), any case. What is SENT to
 * Meta keeps the link (the outbox payload; retention masks it there after 24 hours: PORTAL_LOGIN_TOKEN_SCRUB_SQL).
 */
export const maskPortalLoginToken = (text: string): string =>
  text.replace(LOGIN_FRAGMENT_RE, (frag) => {
    const head = LOGIN_FRAGMENT_HEAD_RE.exec(frag)?.[0] ?? '';
    return head + frag.slice(head.length).replace(LOGIN_PARAM_RE, '$1t$2…');
  });
/**
 * The same tokens for a database scrub (a POSIX regular expression for Postgres `regexp_replace(…, 'gi')`, the
 * replacement `\1t\2…`): a `t` parameter right after a fragment start or ANY `&` (typed or encoded) — a superset of
 * maskPortalLoginToken (it also masks a `&t=` outside a fragment, harmless in a payload past its use). Retention R27.
 */
export const PORTAL_LOGIN_TOKEN_SCRUB_SQL = { pattern: `(${LOGIN_FRAG}|${LOGIN_AMP})t(${LOGIN_EQ})[A-Za-z0-9_-]+`, replacement: '\\1t\\2…' } as const;
/** The fragment parameter of a login link. */
export const PORTAL_LINK_FRAGMENT_PARAM = 't';
/** A login link's token: 32 random bytes, base64url (43 characters). Only its sha256 is stored (portal_login_links.token_hash). */
export const PORTAL_LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** A portal phone: an Egyptian mobile in E.164 (`normalizeEgMobile`). Landlines never log in. */
export const PORTAL_PHONE_RE = /^\+201[0125]\d{8}$/;

/** The user's own phone, masked for display: `+201012345678` → `010****5678`. Never anyone else's. */
export function maskPortalPhone(e164: string): string {
  const local = e164.startsWith('+20') ? `0${e164.slice(3)}` : e164;
  return local.length >= 8 ? `${local.slice(0, 3)}****${local.slice(-4)}` : '****';
}

/* ------------------------------------------------------------------ settings «بوابة الطلاب وأولياء الأمور» */

/**
 * The sections a center can switch off (all on by default); money is `showMoney` (off by default). `books` = «كتبي»
 * (inventory.ts PortalBooksResponse; a center whose stored sections predate it reads it as on).
 */
export const PORTAL_SECTIONS = ['attendance', 'marks', 'results', 'exams', 'schedule', 'lms', 'books'] as const;
export type PortalSection = (typeof PORTAL_SECTIONS)[number];
export type PortalSections = Record<PortalSection, boolean>;
/** The money sections, both governed by `showMoney`: the balance «المستحقات» and the receipts with their `/r/<token>` links. */
export const PORTAL_MONEY_SECTIONS = ['balance', 'receipts'] as const;
export type PortalMoneySection = (typeof PORTAL_MONEY_SECTIONS)[number];

/** `students.status` values a center may open the portal to (STUDENT_STATUS keys). Default: `active` only. */
export const PORTAL_STUDENT_STATUSES = ['active', 'suspended', 'graduated', 'withdrawn'] as const;
export type PortalStudentStatus = (typeof PORTAL_STUDENT_STATUSES)[number];

/** The 0014 column defaults (the migration inserts the singleton with them). */
export const DEFAULT_PORTAL_SETTINGS = {
  enabled: false,
  allowGuardians: true,
  allowStudents: false,
  allowedStatuses: ['active'] as PortalStudentStatus[],
  sections: { attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true, books: true } as PortalSections,
  showMoney: false,
  smsFallback: false,
  dailyOtpCap: PORTAL_LIMITS.dailyOtpCapDefault,
} as const;

/**
 * What a center can switch on — the sections as the portal shows them. The money pair (`balance`, `receipts`) is
 * present ONLY while the center shows money (`showMoney`): with it off the keys are ABSENT, not false
 * (forbiddenPortalKeys counts them as money keys); the SPA reads a missing key as off.
 */
export interface PortalSectionsView extends PortalSections {
  balance?: boolean;
  receipts?: boolean;
}
/** The switchable sections exactly (a key missing from the stored JSON reads as on, an unknown key is dropped) + the money pair only with `showMoney`. */
export const portalSectionsView = (s: { sections: Partial<PortalSections> | null | undefined; showMoney: boolean }): PortalSectionsView => {
  const view = Object.fromEntries(PORTAL_SECTIONS.map((k) => [k, s.sections?.[k] !== false])) as unknown as PortalSections;
  return s.showMoney ? { ...view, balance: true, receipts: true } : view;
};

/**
 * GET API.portalAdmin.settings (portal:access — the student panel reads it too; PortalSettingsDto) — the center's portal
 * settings «بوابة الطلاب وأولياء الأمور» in center settings (W7's section). `available` = the platform made the portal
 * available to this center (otherwise the section and the panel are not shown at all).
 */
export interface PortalSettingsDto {
  available: boolean;
  /** `portal_settings.enabled`; true needs the current processor notice accepted (DB check + 409) */
  enabled: boolean;
  allowGuardians: boolean;
  allowStudents: boolean;
  allowedStatuses: PortalStudentStatus[];
  sections: PortalSections;
  /** «إظهار المستحقات والإيصالات»: the balance and the receipt links (`/r/<token>`); off by default */
  showMoney: boolean;
  /** the code goes by WhatsApp; SMS only when the center allows it (Odoo `send_otp.prefer`: whatsapp_first, else whatsapp_only) */
  smsFallback: boolean;
  /** the center's daily budget of portal codes (0…PORTAL_LIMITS.dailyOtpCapMax), within the platform's per-center budget */
  dailyOtpCap: number;
  /** the platform's per-center budget (platform_settings.otp.budgets.portalPerCenterDaily): the effective cap is the smaller */
  platformOtpCap: number;
  /** codes can be delivered now (OTP_DELIVERY + the Odoo bridge); false → guardians sign in with staff login links only */
  otpAvailable: boolean;
  /** the processor notice «إشعار معالجة البيانات» (the DPA): accepted version, when and by whom; `current` = PORTAL_PROCESSOR_NOTICE.version */
  processorNotice: { current: number; acceptedVersion: number | null; acceptedAt: string | null; acceptedBy: string | null };
  /** the privacy notice guardians accept at their first login (PORTAL_PRIVACY_NOTICE.version) */
  privacyNoticeVersion: number;
  /** `https://<this center's host>/portal` — staff open and share it as an absolute URL (never a router link) */
  portalUrl: string;
  updatedAt: string | null;
}

/** PUT API.portalAdmin.settings (portal:manage) — any subset; `enabled: true` refused (409 portal_processor_notice_required) until the current notice is accepted. */
export type PortalSettingsWrite = Partial<Pick<PortalSettingsDto,
  'enabled' | 'allowGuardians' | 'allowStudents' | 'allowedStatuses' | 'sections' | 'showMoney' | 'smsFallback' | 'dailyOtpCap'>>;

/** POST API.portalAdmin.acceptNotice (portal:manage + the center OWNER): accept the processor notice of this version (PortalSettingsDto). */
export interface PortalAcceptNoticeRequest {
  version: number;
}

/* ------------------------------------------------------------------ the platform's availability (platform_settings `portal`) */

/**
 * Platform setting `portal` (platform-settings.ts; /admin → الإعدادات): the portal exists for a center only when the
 * platform made it available — every center (`allCenters`) or the listed ones (the pilot: demo first). Default: none.
 * It is also the platform's switch to close every portal at once.
 */
export interface PortalPlatformSetting {
  allCenters: boolean;
  tenantIds: number[];
}
export const portalAvailableFor = (s: PortalPlatformSetting, tenantId: number): boolean => s.allCenters || s.tenantIds.includes(tenantId);

/** BootResponse.portal (center hosts): the staff app shows the portal's section / tab / links only while `available` (and `enabled` for the student tab). */
export interface PortalBootFlags {
  available: boolean;
  enabled: boolean;
}

/* ------------------------------------------------------------------ guardian / student side: sign-in */

/**
 * GET API.portal.auth.config (public, center host; 404 `portal_disabled` while the portal is closed — the SPA shows the
 * neutral page). What the login page and the portal shell need: the center's name and logo, its look (the website's
 * theme tokens, site_settings — the default theme when it never set one), how to sign in, the privacy notice version.
 */
export interface PortalAuthConfig {
  center: { nameAr: string; nameEn: string | null; logoUrl: string | null };
  theme: CenterThemeTokens;
  /** WhatsApp code login; `available: false` (OTP_DELIVERY off, Odoo not ready) → «اطلب رابط الدخول من المركز» only */
  otp: { available: boolean; smsFallback: boolean; codeLength: number; resendAfterSec: number; expiresInSec: number };
  allowStudents: boolean;
  allowGuardians: boolean;
  privacyNoticeVersion: number;
  /** API.portal.auth.manifest (the per-center web manifest for «إضافة إلى الشاشة الرئيسية») */
  manifestUrl: string;
  /**
   * Phase 9 «التعلّم» (L-A2 fills it): how students may sign in themselves — `studentPhone` = their own mobile number
   * through the code above (a learning-scoped link even while `allowStudents` is off), `code` = «الدخول بكود الطالب»
   * (code + PIN). ABSENT while learning is not open for the center, so the answer's bytes are exactly the ones before
   * Phase 9 (a spec pins it).
   */
  learning?: PortalAuthLearning;
}

/** PortalAuthConfig.learning (Phase 9). */
export interface PortalAuthLearning {
  studentPhone: boolean;
  code: boolean;
}

/**
 * POST API.portal.auth.request (public; X-ECMS + Origin): send a code to a phone. The SAME answer, in the same time, for
 * every phone: a code is generated and counted for any phone (platform otp_challenges, purpose `portal_login`, this
 * center's tenant_id) but DELIVERED only when the phone has a linked student now. `resendOf` = the challenge to send again.
 */
export interface PortalOtpRequest {
  phone: string;
  lang?: Lang;
  resendOf?: string | null;
}
export interface PortalOtpRequestResponse {
  challengeId: string;
  resendAfterSec: number;
  expiresInSec: number;
}

/** POST API.portal.auth.verify (public; X-ECMS + Origin) → PortalAuthResponse + the refresh cookie. The phone must be the challenge's. */
export interface PortalOtpVerifyRequest {
  challengeId: string;
  phone: string;
  code: string;
}

/** POST API.portal.auth.link (public; X-ECMS + Origin) → PortalAuthResponse + the refresh cookie: redeem a staff login link (one use). */
export interface PortalLinkRequest {
  token: string;
}

/**
 * verify / link / refresh (200; refresh answers 204 without any refresh cookie, like the staff's). The access token goes
 * in memory only (Bearer on every /api/portal call); the refresh token only in the cookie.
 */
export interface PortalAuthResponse {
  accessToken: string;
  /** seconds */
  expiresIn: number;
  me: PortalMe;
}

/** GET API.portal.me (@PortalApi) — the signed-in phone. */
export interface PortalMe {
  /** maskPortalPhone() of the user's own phone */
  phoneMasked: string;
  lang: Lang | null;
  /** the privacy notice: `required` = PORTAL_PRIVACY_NOTICE.version; data calls answer 403 portal_notice_required until `accepted` = it */
  notice: { required: number; accepted: number | null };
  /** how many students this phone sees now */
  studentCount: number;
  /** «الجولة الإرشادية» (tours.ts): this identity's tours — in GET API.portal.me only (not in the sign-in answers) */
  tours?: TourState;
}

/** POST API.portal.notice (@PortalApi) — accept the privacy notice of this version (PortalMe). */
export interface PortalNoticeAcceptRequest {
  version: number;
}

/** GET API.portal.sessions (@PortalApi) — «الأجهزة»: the identity's live sessions (one per refresh family), newest first. */
export interface PortalSessionDto {
  /** the family's newest portal_sessions.id (DELETE API.portal.session(id) ends that device) */
  id: number;
  /** «Chrome على Android»; null when unknown */
  deviceLabel: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  /** this device (the access token's family) */
  current: boolean;
  /**
   * Phase 8 (P8-A2): present only for a family of the «ECMS Pro» app (a live portal_devices row) — the label is then the
   * app's («تطبيق ECMS Pro على Android», or the device's manufacturer and model). Absent for browsers: a web-only
   * identity's answer is byte for byte the one before Phase 8.
   */
  app?: { platform: 'ios' | 'android'; appVersion: string; push: boolean };
}

/* ------------------------------------------------------------------ guardian / student side: data (A7) */

/** How a phone reaches a student (never which phone: the user's own is the only one they see, masked). */
export const PORTAL_LINK_KINDS = ['guardian', 'student', 'contact'] as const;
export type PortalLinkKind = (typeof PORTAL_LINK_KINDS)[number];
/**
 * Phase 9: how an identity reaches a student it may STUDY — a phone's PortalLinkKind, or `code` (a center-issued code
 * identity's own student). `code` only ever studies, so the follow scope (PortalChild.via) never holds it.
 */
export type PortalStudyVia = PortalLinkKind | 'code';

/** `portal_identities.kind` (Phase 9, D4): a verified phone, or a center-issued student code + PIN. */
export const PORTAL_IDENTITY_KINDS = ['phone', 'code'] as const;
export type PortalIdentityKind = (typeof PORTAL_IDENTITY_KINDS)[number];

/**
 * The two scopes of a link (Phase 9, docs/PHASE9-LMS-PLAN.md §3.3, D5) — PortalAccessResolver.linksFor (L-A2):
 *   via        follow (progress, results: every existing portal route)         study (lessons, playback, quizzes)
 *   guardian   yes (while allow_guardians)                                      only with lrn_settings.guardians_can_study
 *   contact    yes                                                              only with guardians_can_study
 *   student    only while allow_students                                        while allow_students OR student_sign_in ∈ {phone, phone_code}
 *   code       no                                                               while student_sign_in ∈ {code, phone_code}
 * The portal's `allowed_statuses` applies to the follow scope and learning's (`lrn_settings.allowed_statuses`) to the
 * study scope, on every via; `portal_blocks` (keyed by phone) to every phone via. While learning is not OPEN for the center, `study` is false everywhere (nothing changes before Phase 9).
 * ctx().portal: `studentIds` = the follow scope (every existing route unchanged), `learnerIds` = the study scope; the
 * guard answers 401 portal_no_access only when BOTH are empty.
 */
export interface PortalLinkScopes {
  follow: boolean;
  study: boolean;
}
export interface PortalLink extends PortalLinkScopes {
  studentId: number;
  via: PortalStudyVia;
}

/** One student card on `/portal` (the child switcher). Names and grade in the request language. */
export interface PortalChild {
  id: number;
  code: string;
  name: string;
  grade: string | null;
  /** how the signed-in phone is linked to this student */
  via: PortalLinkKind;
}

/** GET API.portal.children (@PortalApi): every linked student + which sections the center shows. */
export interface PortalChildrenResponse {
  children: PortalChild[];
  sections: PortalSectionsView;
  center: { nameAr: string; nameEn: string | null; logoUrl: string | null };
}

/** A session in the student's schedule (own groups; group / subject / teacher display names only). */
export interface PortalSessionRef {
  date: string;
  /** 'HH:mm' */
  startTime: string;
  endTime: string;
  group: string;
  subject: string | null;
  /** the teacher's display name («أ. أحمد سمير») — nothing else about the teacher */
  teacher: string | null;
  /**
   * The teacher's photo (people.ts avatarSrc: its 256 px path) — only while the teacher's active account has a photo AND
   * the portal consent; null = the teacher's initials. Never on /s/<token> (PublicResultsData has no photo)
   */
  teacherAvatar: string | null;
  lessonNo: number | null;
  /** the room's name when the session has one */
  room: string | null;
}

/** GET API.portal.student(id).overview (@PortalApi): the student page's head. */
export interface PortalOverview {
  student: PortalChild;
  /** own-group attendance in the results period (buildResults' rule): percent truncated to one decimal; null without marks */
  attendanceRate: number | null;
  attended: number;
  marked: number;
  /** the next scheduled (not cancelled) session of the student's active enrollments */
  nextSession: PortalSessionRef | null;
  sections: PortalSectionsView;
}

/** The effective attendance status (EFFECTIVE_ATTENDANCE_STATUS: an absence made up in another group is `covered`). */
export type PortalAttendanceStatus = 'present' | 'late' | 'excused' | 'absent' | 'covered';

/** GET API.portal.student(id).attendance?page= (@PortalApi): the history, newest first, PORTAL_LIMITS.attendancePageSize rows a page. */
export interface PortalAttendanceResponse {
  rows: PortalAttendanceRow[];
  page: number;
  total: number;
}
export interface PortalAttendanceRow {
  date: string;
  startTime: string;
  group: string;
  subject: string | null;
  teacher: string | null;
  lessonNo: number | null;
  status: PortalAttendanceStatus;
  /** a visit to another group's session «في مجموعة أخرى» */
  otherGroup: boolean;
}

/** GET API.portal.student(id).marks (@PortalApi): session marks «التسميع» / «الواجب», newest first (the results period). */
export interface PortalMarksResponse {
  rows: PortalMarkRow[];
}
export interface PortalMarkRow {
  date: string;
  lessonNo: number | null;
  subject: string | null;
  teacher: string | null;
  recitation: MarkValue | null;
  homework: MarkValue | null;
}

/** GET API.portal.student(id).exams (@PortalApi): PUBLISHED exams only, newest first. */
export interface PortalExamsResponse {
  rows: PortalExamRow[];
}
export interface PortalExamRow {
  title: string;
  date: string;
  subject: string | null;
  teacher: string | null;
  max: number;
  /** null when absent «غائب» */
  score: number | null;
  absent: boolean;
  percent: number | null;
  rating: MarkRating | null;
}

/** GET API.portal.student(id).results (@PortalApi): exactly the `/s/<token>` page's whitelist (buildResults, teacherId null). */
export type PortalResultsResponse = PublicResultsData;

/** GET API.portal.student(id).schedule (@PortalApi): the student's active enrollments and their weekly slots. */
export interface PortalScheduleResponse {
  groups: PortalScheduleGroup[];
  /** the next sessions (at most 10) */
  upcoming: PortalSessionRef[];
}
export interface PortalScheduleGroup {
  group: string;
  subject: string | null;
  teacher: string | null;
  /** the teacher's photo with consent, else null (PortalSessionRef.teacherAvatar) */
  teacherAvatar: string | null;
  /** weekly slots: day 0..6 (JS getDay), 'HH:mm' */
  slots: { day: number; start: string; end: string; room: string | null }[];
  startDate: string | null;
}

/** GET API.portal.student(id).lms (@PortalApi): the LMS «المنصة التعليمية» subscriptions as statuses only (never an account number). */
export interface PortalLmsResponse {
  rows: { month: string; course: string | null; status: LmsSyncStatus }[];
}

/** GET API.portal.student(id).balance (@PortalApi; 404 portal_section_off unless showMoney): the student's dues «المستحقات». */
export interface PortalBalanceResponse {
  dueNow: number;
  overdue: number;
  totalOpen: number;
  nextDue: string | null;
  credit: number;
}

/** GET API.portal.student(id).receipts (@PortalApi; 404 portal_section_off unless showMoney): payments with their public receipt link. */
export interface PortalReceiptsResponse {
  rows: PortalReceiptRow[];
}
export interface PortalReceiptRow {
  receiptNo: string;
  date: string;
  amount: number;
  /** the payment method key (cash, vodafone_cash…) */
  method: string;
  /** 'void' = «هذا الإيصال ملغى» */
  state: string;
  /** absolute `https://<center host>/r/<token>` */
  receiptUrl: string;
}

/**
 * `portal_access_log.route_key` (A7 writes one row per data call: identity, student, key; purged after 180 days).
 * Never a phone, never a query string.
 */
export const PORTAL_ROUTE_KEYS = [
  'children', 'overview', 'attendance', 'marks', 'results', 'exams', 'schedule', 'lms', 'balance', 'receipts',
  // «كتبي» (inventory.ts)
  'books',
  // Phase 9 «التعلّم»: one row per course view, lesson view, playback start, attempt start and submit, summary view —
  // never per beat, key, playlist or autosave
  'learn',
] as const;
export type PortalRouteKey = (typeof PORTAL_ROUTE_KEYS)[number];

/* ------------------------------------------------------------------ staff side (/api/portal-admin, W7's screens) */

/** A second guardian «رقم محمول إضافي» (portal_contacts). Staff see the phone (it is theirs to manage). */
export interface PortalContactDto {
  id: number;
  studentId: number;
  phone: string;
  relation: string | null;
  addedBy: string | null;
  createdAt: string;
}
/** POST API.portalAdmin.contacts (portal:access) → PortalContactDto; 409 portal_contact_exists, 422 portal_contacts_full / invalid phone. */
export interface PortalContactCreate {
  studentId: number;
  phone: string;
  relation?: string | null;
}

/** «منع الوصول»: this phone may not see this student, whatever links them (portal_blocks). */
export interface PortalBlockDto {
  id: number;
  studentId: number;
  phone: string;
  reason: string | null;
  by: string | null;
  at: string;
}
/** POST API.portalAdmin.blocks (portal:access) → PortalBlockDto (idempotent: the existing one). */
export interface PortalBlockCreate {
  studentId: number;
  phone: string;
  reason?: string | null;
}

/** POST API.portalAdmin.links (portal:access): a one-time login link for a phone linked to the student. */
export interface PortalLoginLinkCreate {
  studentId: number;
  phone: string;
  /**
   * Phase 5 (M2, portal-staff.service.ts): also SEND it through the center's WhatsApp Business (the `portal_link`
   * template) while that kind's mode is `api`; otherwise nothing is sent and the panel uses `message` with wa.me as before.
   */
  send?: boolean;
}
/**
 * The link as an ABSOLUTE URL (portalLoginUrl on the center's host) — the panel shows it as text and a QR code and sends
 * it through the existing `wa.me` flow; staff never open it themselves. 24 hours, one use.
 */
export interface PortalLoginLinkResponse {
  url: string;
  expiresAt: string;
  /** the WhatsApp message (the center's name and the link), ready for wa.me */
  message: string;
  /** Phase 5: with `send: true` and the kind in `api` mode, the message ECMS sent (null = not sent: use `message` with wa.me) */
  sent?: { messageId: number; status: WaMessageStatus } | null;
}

/** One phone that can (or could) see a student, on the student page's portal panel. */
export interface PortalLinkedPhone {
  /** E.164 (staff) */
  phone: string;
  via: PortalLinkKind;
  /** the portal_contacts row when via = contact */
  contactId: number | null;
  relation: string | null;
  /** the block of this phone for this student, if any */
  block: { id: number; reason: string | null; at: string } | null;
  /** sees the student right now (the live rule: settings, status, block) */
  eligible: boolean;
  /** the phone's portal identity, once it signed in */
  identity: { id: number; status: 'active' | 'disabled'; lastLoginAt: string | null; sessions: number } | null;
}

/** GET API.portalAdmin.student(id) (portal:access): the student page's «البوابة» panel. */
export interface PortalStudentAccessDto {
  studentId: number;
  enabled: boolean;
  otpAvailable: boolean;
  phones: PortalLinkedPhone[];
  /** the user may change settings (portal:manage), e.g. to show «تفعيل البوابة» */
  canManage: boolean;
}

/** GET API.portalAdmin.sessions?studentId= (portal:access): the live portal sessions of the phones linked to a student. */
export interface PortalAdminSessionDto {
  identityId: number;
  phone: string;
  deviceLabel: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/**
 * POST PORTAL_ERASE_PATH (portal:manage, never a teacher-limited user; open in a read_only center — it only takes
 * access away): «حذف بيانات البوابة لهذا الرقم», a data subject's erasure request carried out by the center. For ONE
 * mobile number, at this center only, it deletes the number's portal identity with everything hanging off it — its
 * devices (portal_sessions), its access log «سجل الاطلاع» —, the number's login links, its sign-in attempts (by its
 * phone HMAC) and its code challenges in the platform's otp_challenges (purpose `portal_login`, this center). It never
 * touches the student records (the guardian's / student's number stored on a student is the center's student data:
 * corrected there). The number can sign in again while it is still linked to a student, unless `block`.
 * Idempotent: a second call answers zero counts. docs/PORTAL.md §10, docs/CONTRACTS.md «Portal erase action».
 */
export interface PortalEraseRequest {
  /** any Egyptian mobile format (→ E.164); a landline is 422 validation */
  phone: string;
  /** why (the request and who made it): the audit row keeps it, and so do the blocks `block` adds */
  reason: string;
  /** also «منع الوصول» from every student the number is linked to (guardian / own / extra number), default false */
  block?: boolean;
  /** also remove the number from every student's extra numbers «رقم محمول إضافي», default true */
  contacts?: boolean;
}

/**
 * The route of PortalEraseRequest (POST; the API's PortalAdminController `erase`). Not in routes.ts' API object, which the
 * staff app's initial bundle carries: only the lazy «البوابة» panel imports this.
 */
export const PORTAL_ERASE_PATH = '/api/portal-admin/erase';

/** The answer of PORTAL_ERASE_PATH: counts only (what was deleted or added; never a phone, never an id). */
export interface PortalEraseResult {
  /** portal identities deleted (0 or 1) */
  identities: number;
  /** devices (refresh families) deleted, signed in or not — a signed-in one is refused at once */
  devices: number;
  /** portal_sessions rows deleted (a device holds one row per refresh) */
  sessions: number;
  /** access-log rows deleted */
  accessLog: number;
  /** login links deleted */
  loginLinks: number;
  /** sign-in attempts deleted */
  attempts: number;
  /** code challenges deleted from the platform */
  codes: number;
  /** extra-number rows removed (`contacts`) */
  contacts: number;
  /** blocks added (`block`; an existing block of a pair is not counted) */
  blocks: number;
  /** students the number still sees by the live rule after the erase: > 0 = it can sign in again */
  linkedStudents: number;
}

/* ------------------------------------------------------------------ the per-center web manifest */

/** GET API.portal.auth.manifest (public, `application/manifest+json`; 404 while closed): «إضافة إلى الشاشة الرئيسية». */
export interface PortalWebManifest {
  name: string;
  short_name: string;
  lang: Lang;
  dir: 'rtl' | 'ltr';
  start_url: '/portal';
  scope: '/portal';
  display: 'standalone';
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type?: string; purpose?: string }[];
}

/* ------------------------------------------------------------------ errors */

/**
 * Error codes of the portal (`ApiError.code`), their HTTP status and message. The token errors are the staff's
 * (`unauthenticated`, `token_invalid`, `token_expired`, `token_revoked`, `refresh_*`) and the code errors are the
 * commerce OTP's (`otp_invalid`, `otp_expired`, `otp_attempts_exceeded`, `otp_resend_too_soon`, `otp_rate_limited`,
 * `otp_budget_exhausted`): the SPA handles them as the staff app / signup do.
 */
export const PORTAL_ERRORS = {
  /** the portal is closed for this center (not available, switched off, or the center is locked): every portal call */
  portal_disabled: { status: 404, message: { ar: 'البوابة غير مفعّلة لهذا المركز.', en: 'The portal is not enabled for this center.' } },
  /** the phone no longer sees any student (a phone corrected on the record, a block, a status): the session ends */
  portal_no_access: { status: 401, message: { ar: 'لم يعد هذا الرقم مرتبطًا بأي طالب في المركز. تواصل مع إدارة المركز.', en: 'This number is no longer linked to any student. Please contact the center.' } },
  /** the identity was disabled by the center */
  portal_revoked: { status: 401, message: { ar: 'تم إلغاء الدخول إلى البوابة لهذا الرقم. تواصل مع إدارة المركز.', en: 'Portal access for this number was revoked. Please contact the center.' } },
  /** too many failed codes / links for this phone or this network */
  portal_locked: { status: 429, message: { ar: 'تم إيقاف المحاولات مؤقتًا بسبب تكرار الأخطاء. حاول مرة أخرى بعد ساعة.', en: 'Too many failed attempts. Please try again in an hour.' } },
  /** a login link that is unknown, used or expired (one answer for all) */
  portal_link_invalid: { status: 400, message: { ar: 'رابط الدخول غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا من المركز.', en: 'This login link is not valid or has expired. Ask the center for a new one.' } },
  /** codes cannot be delivered now (OTP_DELIVERY off, Odoo not ready) */
  portal_otp_unavailable: { status: 503, message: { ar: 'تعذّر إرسال رمز التحقق الآن. اطلب رابط الدخول من المركز.', en: 'Verification codes are unavailable right now. Ask the center for a login link.' } },
  /** data calls before the privacy notice is accepted */
  portal_notice_required: { status: 403, message: { ar: 'يجب الاطلاع على إشعار الخصوصية والموافقة عليه أولًا.', en: 'Please read and accept the privacy notice first.' } },
  /** POST me/notice with a version that is not the current PORTAL_PRIVACY_NOTICE (a page opened before a new notice); details {current} */
  portal_notice_outdated: { status: 409, message: { ar: 'تم تحديث إشعار الخصوصية. اطّلع على النسخة الحالية ثم وافق عليها.', en: 'The privacy notice was updated. Please read the current version and accept it.' } },
  /** a section the center switched off (or money while showMoney is off) */
  portal_section_off: { status: 404, message: { ar: 'هذا القسم غير متاح.', en: 'This section is not available.' } },
  /** a student this phone does not see (same answer as one that does not exist) */
  portal_student_not_found: { status: 404, message: { ar: 'الطالب غير موجود.', en: 'Student not found.' } },
  /** staff: enabling before the current processor notice is accepted */
  portal_processor_notice_required: { status: 409, message: { ar: 'يجب قبول إشعار معالجة البيانات قبل تفعيل البوابة.', en: 'Accept the data processing notice before enabling the portal.' } },
  /** staff: only the center owner accepts the processor notice */
  portal_owner_only: { status: 403, message: { ar: 'هذا الإجراء متاح لمالك المركز فقط.', en: 'Only the center owner can do this.' } },
  /** staff: the phone is already a contact of this student */
  portal_contact_exists: { status: 409, message: { ar: 'هذا الرقم مضاف بالفعل لهذا الطالب.', en: 'This number is already added for this student.' } },
  /** staff: PORTAL_LIMITS.maxContactsPerStudent reached */
  portal_contacts_full: { status: 422, message: { ar: 'تم الوصول إلى الحد الأقصى للأرقام الإضافية لهذا الطالب.', en: 'This student already has the maximum number of extra numbers.' } },
  /** staff: a login link for a phone that is not linked to the student (or is blocked) */
  portal_phone_not_linked: { status: 422, message: { ar: 'هذا الرقم غير مرتبط بالطالب.', en: 'This number is not linked to the student.' } },
} as const satisfies Record<string, { status: number; message: L }>;
export type PortalErrorCode = keyof typeof PORTAL_ERRORS;
export const PORTAL_ERROR_CODES = Object.keys(PORTAL_ERRORS) as PortalErrorCode[];

/* ------------------------------------------------------------------ the leak check */

/**
 * Keys that never appear in a portal answer (compared case-insensitively, at any depth). `phoneMasked` (the user's own)
 * is the only phone-like key a portal DTO has. Staff DTOs (/api/portal-admin) are not checked: they show phones.
 */
export const PORTAL_FORBIDDEN_KEYS = [
  'phone', 'phoneE164', 'mobile', 'whatsapp', 'guardianPhone', 'guardianPhoneE164', 'guardianName', 'guardianRelation', 'nationalId',
  'birthdate', 'address', 'email', 'notes', 'note', 'password', 'passwordHash', 'token', 'tokenHash', 'resultsToken', 'publicToken',
  'ip', 'ipHash', 'userAgent', 'uaHash', 'createdBy', 'updatedBy', 'receivedBy', 'cashier', 'userId', 'teacherId', 'teacherPhone',
  'shareType', 'shareValue', 'salary', 'searchText', 'lmsAccount', 'accountNo', 'familyId', 'students', 'roster',
] as const;
/** Keys that appear only while the center shows money (`showMoney`). */
export const PORTAL_MONEY_KEYS = [
  'balance', 'dueNow', 'overdue', 'totalOpen', 'credit', 'amount', 'fee', 'price', 'paid', 'receiptUrl', 'receiptNo', 'payments', 'installments',
] as const;

/**
 * The paths (`a.b[2].c`) of every forbidden key in a portal answer — [] means it is clean. `money` = the center shows
 * money (then PORTAL_MONEY_KEYS are allowed).
 */
export function forbiddenPortalKeys(payload: unknown, opts: { money: boolean } = { money: false }): string[] {
  const banned = new Set<string>([...PORTAL_FORBIDDEN_KEYS, ...(opts.money ? [] : PORTAL_MONEY_KEYS)].map((k) => k.toLowerCase()));
  const hits: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${path}[${i}]`));
      return;
    }
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const p = path ? `${path}.${k}` : k;
      if (banned.has(k.toLowerCase())) hits.push(p);
      walk(x, p);
    }
  };
  walk(payload, '');
  return hits;
}

/* ------------------------------------------------------------------ permissions (perms.ts SPECIAL_PERMS) */

/**
 * `portal:manage` — the center's portal settings (switch on / off, sections, money, SMS, the daily cap, the processor
 * notice — accepted by the OWNER only) and «تسجيل الخروج من جميع الأجهزة»: the admin role «مدير المركز».
 * `portal:access` — the student page's «البوابة» panel: second guardians, blocks «منع الوصول», login links + QR, a phone's
 * sessions: admin and the front desk `secretary` «السكرتير». Never a teacher-limited user (canManagePortal…).
 */
export const PORTAL_PERMS = { manage: 'portal:manage', access: 'portal:access' } as const;
