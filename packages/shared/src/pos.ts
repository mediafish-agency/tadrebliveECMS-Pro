/**
 * The reception screen «شاشة الاستقبال» (POS, `/pos`): staff scan a student's card, then collect fees and print the
 * receipt, check the student in, enter «التسميع» / «الواجب» and exam scores. The self check-in device «جهاز الحضور
 * الذاتي» (`/kiosk`): students scan their own card at the door; it shows the first name and the session only, never
 * money or marks. Student cards «بطاقة الطالب» (`/print/cards`): name, code, a QR and a Code128 barcode of the code.
 * Shared contracts only: the API is in apps/api/src/modules/pos (and attendance), the web in
 * apps/web/src/app/features/pos. docs/CONTRACTS.md «POS and self check-in».
 */
import type { L } from './i18n.js';
import type { AttendanceStatus, CoveredBy, InstallmentRow, SessionCard, StudentBalance } from './api.js';
import type { MarkRejected, SavedSessionMarks, SessionMarksSettings } from './marks.js';
import { hasPerm, isTeacherLimited, userCan, type PermUser } from './perms.js';

/* ------------------------------------------------------------------ permissions */

/**
 * Any of these opens the reception screen; each tab needs its own (the collect tab also canCollectAtPos; «الكتب»
 * canSellBooks — inventory.ts).
 */
export const POS_PERMS = ['attendance:mark', 'payment:collect', 'exam:mark', 'book:sell'] as const;
export type PosPerm = (typeof POS_PERMS)[number];

/** The self check-in device's only permission (perms.ts SPECIAL_PERMS, seeded role `kiosk`). */
export const KIOSK_PERM = 'kiosk:checkin';

/**
 * A device account for the self check-in: not the owner, and every permission it holds is kiosk:checkin. The web sends
 * it to /kiosk and nowhere else (the shell's kioskLockGuard, home.ts). A user with no permission at all is not one.
 */
export function isKioskOnly(u: PermUser | null | undefined): boolean {
  if (!u || u.isOwner) return false;
  const perms = [...u.perms];
  return perms.length > 0 && perms.every((p) => p === KIOSK_PERM);
}

/** May open the reception screen: any of POS_PERMS (owner included). */
export function canUsePos(u: PermUser | null | undefined): boolean {
  return POS_PERMS.some((p) => userCan(u, p));
}

/** The «تحصيل» tab: payment:collect, never for a teacher-limited user (teachers never see money). */
export function canCollectAtPos(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'payment:collect');
}

/** May use the self check-in (POST API.kiosk.checkIn): the owner, or kiosk:checkin. */
export function canKioskCheckIn(u: PermUser | null | undefined): boolean {
  return !!u && (u.isOwner || hasPerm(u.perms, KIOSK_PERM));
}

/* ------------------------------------------------------------------ limits */

export const POS_LIMITS = {
  /** the scan / search text (GET API.pos.lookup?q=, the kiosk code) */
  queryMax: 100,
  /** phone and name matches listed (siblings share a guardian's number) */
  candidatesMax: 8,
  /** a name search needs at least this many characters */
  nameMinChars: 2,
  /** the card's exams: those dated in the last N days (today included) */
  examDays: 21,
  /** students one GET API.cards prints */
  cardsMax: 500,
  /** POST API.kiosk.checkIn per minute (per center host and client ip) */
  kioskPerMinute: 60,
  /** center_settings.self_checkin_before_min: default and range (minutes) */
  selfCheckinBeforeDefault: 30,
  selfCheckinBeforeMax: 180,
} as const;

/* ------------------------------------------------------------------ lookup (GET API.pos.lookup?q=) */

export type PosStudentStatus = 'active' | 'suspended' | 'graduated' | 'withdrawn';

/**
 * Which rule found the student, in the order they are tried (the first that finds anyone wins): the exact code
 * (normalizeScanText, case-insensitive: the scan), the national ID (14 digits), the student's or the guardian's mobile
 * (up to POS_LIMITS.candidatesMax: siblings share numbers), the name (up to candidatesMax).
 */
export type PosMatch = 'code' | 'nationalId' | 'phone' | 'name';

/** One student a lookup found. Archived and inactive students are found too, with their state. */
export interface PosCandidate {
  id: number;
  code: string;
  /** in the UI language */
  name: string;
  /** always Arabic */
  nameAr: string;
  grade: string | null;
  /** null without student:read */
  phone: string | null;
  guardianPhone: string | null;
  guardianName: string | null;
  status: PosStudentStatus;
  /** false = archived («مؤرشف») */
  active: boolean;
}

/** GET API.pos.lookup?q= (any of POS_PERMS). */
export interface PosLookupResponse {
  /** the text as received (trimmed) */
  query: string;
  /** the rule that found the candidates; null = nobody */
  matchedBy: PosMatch | null;
  candidates: PosCandidate[];
  /** more students matched than POS_LIMITS.candidatesMax (refine the search) */
  more: boolean;
  /** the card of the only candidate (exactly one match), else null: a scan opens the card in one round trip */
  card: PosStudentCard | null;
}

/* ------------------------------------------------------------------ the student card (GET API.pos.student(id)) */

/** قادمة / جارية الآن / انتهت / ملغاة (the web's SessionPhase), from Cairo time when the card was built. */
export type PosSessionPhase = 'upcoming' | 'live' | 'done' | 'cancelled';

/** One of the student's groups (active / waitlist / suspended enrollment; a teacher-limited user: their groups only). */
export interface PosGroup {
  id: number;
  name: string;
  subject: string | null;
  teacher: string | null;
  enrollmentState: 'active' | 'waitlist' | 'suspended';
}

/**
 * A session of today the student belongs on: a member of its group today (the sheet's member rule), or a guest who
 * already has a mark on it. In the user's teacher scope. A guest visit not marked yet is not listed: the reception
 * checks a guest in through API.attendance.guestCheck and API.attendance.checkIn with `guestConfirmed`.
 */
export interface PosSession {
  sessionId: number;
  groupId: number;
  groupName: string;
  /** in the UI language */
  subject: string | null;
  teacher: string | null;
  room: string | null;
  date: string;
  /** 'HH:mm' */
  startTime: string;
  endTime: string;
  /** ISO: the server's late rule is startsAt + lateAfterMin */
  startsAt: string;
  state: SessionCard['state'];
  phase: PosSessionPhase;
  lessonNo: number | null;
  /** true = a member of the group today; false = a guest («طالب من مجموعة أخرى») holding a mark */
  member: boolean;
  /** the student's mark; null = not marked yet («لم يُسجَّل بعد») */
  status: AttendanceStatus | null;
  checkInAt: string | null;
  /** marks.ts: only present / late rows have scores */
  recitationScore: number | null;
  recitationMax: number | null;
  homeworkScore: number | null;
  homeworkMax: number | null;
  /** «حضر في مجموعة أخرى» (ecms_covered_by; hidden outside a teacher's scope); null for a guest */
  coveredBy: CoveredBy | null;
}

/**
 * An exam of one of the student's groups dated in the last POS_LIMITS.examDays days (today included) where the student
 * is a member on the exam date or already has a result. Only with exam:mark, in the group-teacher scope. Scores are
 * entered with PUT API.exams.results(examId) and one row (omit `note`: the stored note is kept).
 */
export interface PosExam {
  examId: number;
  groupId: number;
  groupName: string;
  subject: string | null;
  title: string;
  examDate: string;
  maxScore: number;
  /** ISO; null = not published */
  publishedAt: string | null;
  member: boolean;
  score: number | null;
  absent: boolean;
  note: string | null;
}

/** The last payment of the student (any user's), for «آخر إيصال». */
export interface PosLastPayment {
  id: number;
  receiptNo: string;
  amount: number;
  method: string;
  paymentDate: string;
  /** ISO */
  createdAt: string;
  state: 'posted' | 'void';
}

/** The money part of the card: only for users who may see balances (canSeeBalances), else the card's `money` is null. */
export interface PosMoney {
  /** dueNow prefills the amount */
  balance: StudentBalance;
  /** charges still open (residual > 0), oldest due first: the web's previewFifo */
  installments: InstallmentRow[];
  lastPayment: PosLastPayment | null;
}

/** GET API.pos.student(id) (any of POS_PERMS; 404 unknown student). Also inline in PosLookupResponse.card. */
export interface PosStudentCard {
  student: PosCandidate;
  /** the Cairo date the card is for ('YYYY-MM-DD') */
  today: string;
  /** server time when it was built (ISO) */
  now: string;
  groups: PosGroup[];
  /** today's sessions (generated first if missing), by start time */
  sessions: PosSession[];
  /** the center's «الدرجات» settings: which boxes to show and the maximum a new mark gets */
  marks: SessionMarksSettings;
  lateAfterMin: number;
  /** empty without exam:mark */
  exams: PosExam[];
  /** null unless canSeeBalances (never a teacher-limited user) */
  money: PosMoney | null;
}

/* ------------------------------------------------------------------ check-in (POST API.attendance.checkIn(sessionId)) */

/**
 * One student's check-in on a session of TODAY (attendance:mark, the teacher scope: 404 outside it). The server decides
 * present or late (now > startsAt + lateAfterMin = «متأخر»). No mark or `absent` → checked in; present / late / excused
 * are kept (`already`) — `switchTo` changes a present mark to late or back. Never marks the session as taken (its
 * state and attendance_taken_at stay: the sheet does that), and a re-scan never charges twice.
 */
export interface CheckInRequest {
  studentId: number;
  /**
   * The user confirmed a guest (not a member of the session's group today, no mark on it yet) after the guest check
   * (API.attendance.guestCheck + the guest dialog). Without it such a student is 409 `guest_unconfirmed`.
   */
  guestConfirmed?: boolean;
  /** only for a student already present or late: switch to this status (a new check-in's status is the server's) */
  switchTo?: 'present' | 'late';
}

/** `checked_in`: a new mark, or `absent` upgraded; `already`: present / late / excused kept; `switched`: switchTo applied. */
export type CheckInResult = 'checked_in' | 'already' | 'switched';

export interface CheckInResponse {
  result: CheckInResult;
  sessionId: number;
  studentId: number;
  /** the stored status after the call */
  status: AttendanceStatus;
  /** the status before it (null = no mark) */
  previous: AttendanceStatus | null;
  checkInAt: string | null;
  /** not a member of the group today */
  guest: boolean;
  /** per-session charges created or reopened (0 for `already`) */
  charged: number;
  /** the row's stored marks */
  marks: SavedSessionMarks;
}

/* ------------------------------------------------------------------ one student's marks (PATCH API.attendance.studentMarks) */

/**
 * PATCH API.attendance.studentMarks(sessionId, studentId) (attendance:mark, teacher scope): «التسميع» / «الواجب» of one
 * student — omitted = keep, null = clear, a number = the score. The status is never touched: a student without a present
 * / late mark gets `not_present` for each score sent (marks.ts MarkRejected; never a 4xx), as do out-of-range scores.
 */
export interface StudentSessionMarksRequest {
  recitation?: number | null;
  homework?: number | null;
}
export interface StudentSessionMarksResponse {
  /** the row's stored marks after the call (all null when the student has no mark) */
  marks: SavedSessionMarks;
  marksRejected: MarkRejected[];
}

/* ------------------------------------------------------------------ «ملخص اليوم» (GET API.pos.summary?date=) */

/**
 * A line of «ملخص اليوم»: a payment the user recorded, a refund the user paid out, or a walk-in book sale «بيع سريع» the
 * user took (`walk_in`, WS-…) and the cash paid back on its return (`walk_in_return`, its own WS-… row; counted like a
 * refund) — created on the summary's Cairo day.
 */
export type CashierLineKind = 'payment' | 'refund' | 'walk_in' | 'walk_in_return';
export interface CashierLine {
  kind: CashierLineKind;
  id: number;
  /** receipt RC-…, refund RF-… or walk-in sale WS-… number */
  no: string;
  /** null for a walk-in sale (no student) */
  studentId: number | null;
  studentCode: string | null;
  /** in the UI language; a walk-in sale: the buyer's name when given, else null */
  studentName: string | null;
  amount: number;
  method: string;
  /** the payment / refund date as recorded */
  date: string;
  /** ISO: when it was recorded (what places it on the day) */
  createdAt: string;
  state: 'posted' | 'void';
  /** recorded today for an earlier date («بتاريخ سابق»): counted, flagged */
  backdated: boolean;
  /** in the totals (posted); a payment or refund voided later is listed, not counted */
  counted: boolean;
  /** a walk-in line: the order it belongs to (BO-…), else null */
  orderId?: number | null;
}

/** Totals of one payment method (counted lines only). */
export interface CashierMethodTotal {
  method: string;
  collected: number;
  refunded: number;
  /** collected − refunded */
  net: number;
  payments: number;
  refunds: number;
}

/**
 * The signed-in user's day at the desk: their payments (received_by), refunds (paid_by) and walk-in book sales
 * (received_by) whose created_at falls on the Cairo day `date`. Never for a teacher-limited user (403); any of
 * payment:collect / payment:refund.
 */
export interface CashierSummary {
  date: string;
  cashier: { id: number; name: string };
  /** ISO */
  generatedAt: string;
  /** by method, in PAYMENT_METHODS order then any other */
  methods: CashierMethodTotal[];
  collected: number;
  refunded: number;
  net: number;
  /** counted payments / refunds */
  payments: number;
  refunds: number;
  /** lines listed, not counted (voided since), and the sum of their amounts (payments and refunds alike) */
  voided: number;
  voidedAmount: number;
  /** counted lines dated before the day */
  backdated: number;
  /**
   * «الكتب والمذكرات» (inventory.ts): free copies the user handed over on the day (copies, no money), and the walk-in sales
   * «بيع سريع» among the lines — their count and their net (sales − cash paid back), already inside the totals above.
   */
  handovers: number;
  walkIns: number;
  walkInNet: number;
  /** of the day's payments (voided ones included: they used the numbers), by creation; null when none */
  firstReceiptNo: string | null;
  lastReceiptNo: string | null;
  /** every line, oldest first */
  lines: CashierLine[];
}

/* ------------------------------------------------------------------ the self check-in (POST API.kiosk.checkIn) */

/** POST API.kiosk.checkIn (kiosk:checkin; POS_LIMITS.kioskPerMinute). The exact code only (normalizeScanText applied). */
export interface KioskCheckInRequest {
  code: string;
}

/**
 * Why the kiosk sends the student to the desk («راجع الاستقبال»):
 * - `not_found`: no student has this code;
 * - `inactive`: archived, or not «مستمر» (موقوف / منسحب / متخرج);
 * - `no_session_now`: none of the student's own groups has a session (not cancelled) between its start −
 *   selfCheckinBeforeMin and its end. Guests never check in at the kiosk;
 * - `excused`: the session the kiosk would take has the student marked «بعذر»: nothing is recorded, the desk decides.
 */
export type KioskReason = 'not_found' | 'inactive' | 'no_session_now' | 'excused';
export const KIOSK_REASONS: readonly KioskReason[] = ['not_found', 'inactive', 'no_session_now', 'excused'];

/**
 * The kiosk's answer: a whitelist (the first name, the group, the subject, the start time, the status) — never the code,
 * ids, phones, money or marks. «أهلًا يوسف — تم تسجيل حضورك: رياضيات (أ) ٤:٠٠ م». Of the open sessions the one whose
 * start is nearest now is taken; when the student is already marked on it, an unmarked open session starting after it
 * (back-to-back sessions), else `already` (present / late) or the reason `excused` — a second scan never checks the
 * student in late to a session they skipped.
 * Always 200 (a 4xx only for the guards: 401 / 403 / 429, and 422 for a malformed body).
 */
export type KioskCheckInResult =
  | {
    ok: true;
    result: 'checked_in' | 'already';
    /** firstNameAr of the Arabic name */
    firstName: string;
    groupName: string;
    /** Arabic */
    subject: string | null;
    /** 'HH:mm' */
    startTime: string;
    /** an excused student is never greeted: `{ok: false, reason: 'excused'}` */
    status: 'present' | 'late';
  }
  | { ok: false; reason: KioskReason };

/* ------------------------------------------------------------------ student cards (GET API.cards?ids=|groupId=) */

/** One printed card «بطاقة الطالب». The QR and the barcode hold the bare code. */
export interface StudentCardData {
  id: number;
  code: string;
  nameAr: string;
  nameEn: string | null;
  /** the grade's short Arabic name */
  grade: string | null;
}

/**
 * GET API.cards?ids=1,2,3 (up to POS_LIMITS.cardsMax, in that order; unknown ids left out) or ?groupId= (the group's
 * members today, Arabic name order). student:read; a teacher-limited user: their own groups only (another group → 404,
 * ids → only students of their groups).
 */
export interface StudentCardsResponse {
  center: {
    nameAr: string;
    nameEn: string | null;
    /** same-origin only (renderableLogo) */
    logoUrl: string | null;
    phone: string | null;
  };
  /** set when printed for a group */
  group: { id: number; name: string } | null;
  students: StudentCardData[];
}

/* ------------------------------------------------------------------ error codes */

/** Error codes of the POS / kiosk / cards endpoints (ApiError.code), thrown with tableError(POS_ERRORS, code). */
export const POS_ERRORS = {
  /** a check-in on a session that is not today's */
  session_not_today: {
    status: 409,
    message: { ar: 'لا يمكن تسجيل الحضور من شاشة الاستقبال إلا لحصص اليوم.', en: 'Check-in is only for today\'s sessions.' },
  },
  /** a student who is not a member of the session's group, checked in without guestConfirmed */
  guest_unconfirmed: {
    status: 409,
    message: {
      ar: 'هذا الطالب ليس مشتركًا في هذه المجموعة. أكّد إضافته إلى الكشف أولًا.',
      en: 'This student is not enrolled in this group. Confirm adding them to the sheet first.',
    },
  },
  /** GET API.cards with neither ids nor groupId, or both */
  cards_selection_invalid: {
    status: 422,
    message: { ar: 'اختر الطلاب أو المجموعة لطباعة البطاقات.', en: 'Choose the students or the group to print cards for.' },
  },
} as const satisfies Record<string, { status: number; message: L }>;
export type PosErrorCode = keyof typeof POS_ERRORS;
