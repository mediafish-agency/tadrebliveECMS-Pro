/**
 * Marks «الدرجات»: per-session recitation «التسميع» and homework «الواجب» on the attendance sheet, exams «الاختبارات»
 * per group (published before students or guardians see them), the student's private results page (`/s/<token>`)
 * and the rating scale. Shared contracts only: the API is in apps/api/src/modules/marks (and attendance / reminders),
 * the web in apps/web/src/app/features/marks (and attendance / students / settings). docs/CONTRACTS.md «Marks».
 *
 * Conventions:
 * - a mark is a score out of its own maximum («الدرجة العظمى»); the maximum is copied onto every mark when it is first
 *   written, so changing the center default never alters an old mark;
 * - scores and maximums have at most 2 decimals (numeric(6,2)); maximums are > 0 and ≤ MARKS_LIMITS.maxScoreMax;
 * - a percentage is truncated to one decimal (markPercent), and the rating compares exact integers (hundredths), so
 *   84.99 % is «جيد جدًا», never «ممتاز»;
 * - averages are Σ scores ÷ Σ maximums (never an average of percentages).
 */
import type { L } from './i18n.js';
import type { BadgeColor } from './model.js';
import type { AttendanceStatus, ReminderKind, ReminderLastWa } from './api.js';

/* ------------------------------------------------------------------ limits */

export const MARKS_LIMITS = {
  /** the highest maximum a mark or an exam may have */
  maxScoreMax: 1000,
  /** the center default for both session marks (center_settings.marks_*_max) */
  defaultMax: 10,
  /** sessions listed per subject on the results page */
  latestSessions: 40,
  /** the results page period when the academic year is not configured (or has not started) */
  recentDays: 120,
  examTitleMax: 120,
  examNotesMax: 500,
  /** groups one «إنشاء في جميع مجموعاتك» request may create the exam in */
  examGroupsMax: 20,
  /** rows of one PUT API.exams.results */
  examResultsMax: 500,
  examNoteMax: 300,
} as const;

/* ------------------------------------------------------------------ ratings «التقدير» */

/** The Egyptian scale, best first: ≥ 85 ممتاز, ≥ 75 جيد جدًا, ≥ 65 جيد, ≥ 50 مقبول, otherwise ضعيف. */
export const MARK_RATINGS = [
  { key: 'excellent', min: 85, label: { ar: 'ممتاز', en: 'Excellent' }, color: 'ok' },
  { key: 'very_good', min: 75, label: { ar: 'جيد جدًا', en: 'Very good' }, color: 'ok' },
  { key: 'good', min: 65, label: { ar: 'جيد', en: 'Good' }, color: 'info' },
  { key: 'pass', min: 50, label: { ar: 'مقبول', en: 'Pass' }, color: 'warn' },
  { key: 'weak', min: 0, label: { ar: 'ضعيف', en: 'Weak' }, color: 'bad' },
] as const satisfies readonly { key: string; min: number; label: L; color: BadgeColor }[];
export type MarkRating = (typeof MARK_RATINGS)[number]['key'];
export const MARK_RATING_KEYS: readonly MarkRating[] = MARK_RATINGS.map((r) => r.key);
export const isMarkRating = (v: unknown): v is MarkRating => typeof v === 'string' && (MARK_RATING_KEYS as readonly string[]).includes(v);

/** The rating's label / colour (registry selection options use the same). */
export function markRatingDef(rating: MarkRating): (typeof MARK_RATINGS)[number] {
  return MARK_RATINGS.find((r) => r.key === rating)!;
}

/** A score or maximum in hundredths (scores have at most 2 decimals): integer math, no 0.1 + 0.2 surprises. */
export const toHundredths = (n: number): number => Math.round(Number(n) * 100);

const valid = (score: number | null | undefined, max: number | null | undefined): boolean =>
  score !== null && score !== undefined && max !== null && max !== undefined && Number.isFinite(Number(score)) && Number(max) > 0;

/**
 * score ÷ max as a percentage, truncated (never rounded up) to one decimal: 17 / 20 → 85, 8.49 / 10 → 84.9,
 * 1 / 3 → 33.3. Null without a score or with a maximum ≤ 0.
 */
export function markPercent(score: number | null | undefined, max: number | null | undefined): number | null {
  if (!valid(score, max)) return null;
  const tenths = Math.floor((toHundredths(score!) * 1000) / toHundredths(max!));
  return tenths / 10;
}

/** The rating of score ÷ max, compared in exact integers: score × 100 ≥ min × max. Null like markPercent. */
export function markRating(score: number | null | undefined, max: number | null | undefined): MarkRating | null {
  if (!valid(score, max)) return null;
  const s = toHundredths(score!) * 100;
  const m = toHundredths(max!);
  return MARK_RATINGS.find((r) => s >= r.min * m)?.key ?? 'weak';
}

/** The rating of a percentage (as markPercent returns it). */
export function percentRating(percent: number | null | undefined): MarkRating | null {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return null;
  const tenths = Math.round(percent * 10);
  return MARK_RATINGS.find((r) => tenths >= r.min * 10)?.key ?? 'weak';
}

/**
 * SQL of the rating of `score` out of `max` (trusted expressions, e.g. 't.score' and 'e.max_score'): the same exact
 * comparison as markRating (Postgres numerics are exact). Null without a score or with a maximum ≤ 0.
 */
export function markRatingSql(score: string, max: string): string {
  const cases = MARK_RATINGS.filter((r) => r.min > 0).map((r) => `when (${score}) * 100 >= ${r.min} * (${max}) then '${r.key}'`).join(' ');
  return `(case when (${score}) is null or (${max}) is null or (${max}) <= 0 then null ${cases} else 'weak' end)`;
}

/** SQL of markPercent: truncated to one decimal, null without a score or with a maximum ≤ 0. */
export function markPercentSql(score: string, max: string): string {
  return `(case when (${score}) is null or (${max}) is null or (${max}) <= 0 then null else floor((${score}) * 1000 / (${max})) / 10 end)`;
}

/* ------------------------------------------------------------------ text */

/** 18 → '18', 8.5 → '8.5', 7.25 → '7.25' (Latin digits; the web shows them through its number pipes). */
export function formatScore(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '';
  const h = toHundredths(n);
  const sign = h < 0 ? '-' : '';
  const abs = Math.abs(h);
  const int = Math.trunc(abs / 100);
  const frac = abs % 100;
  if (!frac) return `${sign}${int}`;
  return `${sign}${int}.${String(frac).padStart(2, '0').replace(/0$/, '')}`;
}

/** «18 من 20» (Arabic, also in every WhatsApp message) / '18 / 20' (English). */
export function scoreText(score: number | null | undefined, max: number | null | undefined, lang: 'ar' | 'en' = 'ar'): string {
  if (score === null || score === undefined || max === null || max === undefined) return '';
  return lang === 'ar' ? `${formatScore(score)} من ${formatScore(max)}` : `${formatScore(score)} / ${formatScore(max)}`;
}

/** 85 → '85%', 84.9 → '84.9%'. */
export function percentText(percent: number | null | undefined): string {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return '';
  return `${Math.round(percent * 10) / 10}%`;
}

/* ------------------------------------------------------------------ session marks (attendance sheet) */

/** The two marks of a session row: «التسميع» and «الواجب». */
export const MARK_FIELDS = ['recitation', 'homework'] as const;
export type MarkField = (typeof MARK_FIELDS)[number];

export const MARK_FIELD_LABELS: Readonly<Record<MarkField, L>> = {
  recitation: { ar: 'التسميع', en: 'Recitation' },
  homework: { ar: 'الواجب', en: 'Homework' },
};

/** One mark as stored: its score out of the maximum copied onto it. */
export interface MarkValue {
  score: number;
  max: number;
}

/** The center's marks settings as the sheet uses them (AttendanceSheet.session.marks, from center_settings). */
export interface SessionMarksSettings {
  recitation: { enabled: boolean; max: number };
  homework: { enabled: boolean; max: number };
}

/**
 * Why a score sent with a mark was not saved (SaveAttendanceResponse.marksRejected; the status is saved anyway):
 * - `marks_disabled`: the center switched this mark off (settings «الدرجات»);
 * - `not_present`: the student is not present or late on the session (absent / excused rows have no marks);
 * - `out_of_range`: below 0, above the row's maximum, or more than 2 decimals.
 */
export const MARK_REJECT_CODES = ['marks_disabled', 'not_present', 'out_of_range'] as const;
export type MarkRejectCode = (typeof MARK_REJECT_CODES)[number];
export interface MarkRejected {
  studentId: number;
  field: MarkField;
  code: MarkRejectCode;
}

/** The stored marks of a saved row (SaveAttendanceResponse.savedMarks): null score = no mark. */
export interface SavedSessionMarks {
  studentId: number;
  recitationScore: number | null;
  recitationMax: number | null;
  homeworkScore: number | null;
  homeworkMax: number | null;
}

/* ------------------------------------------------------------------ the results page «رابط النتائج» */

/**
 * 22 base64url characters: the token of a student's results link `/s/<token>`. 122 random bits from the database default
 * (a UUID v4's bytes: every student gets one), 128 once the link is regenerated (newResultsToken).
 */
export const RESULTS_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

/** An average (Σ scores ÷ Σ maximums) of some marks. */
export interface ResultsAverage {
  score: number;
  max: number;
  /** markPercent(score, max) */
  percent: number;
  rating: MarkRating;
  /** how many marks it counts */
  count: number;
}

/** One session of the student on the results page (newest first). */
export interface ResultsSession {
  date: string;
  lessonNo: number | null;
  status: AttendanceStatus;
  recitation: MarkValue | null;
  homework: MarkValue | null;
  /** a visit to another group's session (not the student's own group): «في مجموعة أخرى» */
  otherGroup: boolean;
}

/** One published exam of the student (newest first). */
export interface ResultsExam {
  title: string;
  date: string;
  max: number;
  /** null when absent («غائب») */
  score: number | null;
  absent: boolean;
  percent: number | null;
  rating: MarkRating | null;
}

/** One card per (subject, teacher) of the groups the student attended or was examined in during the period. */
export interface ResultsSubject {
  /** in the request language */
  subject: string | null;
  teacher: string | null;
  /** own-group marks: (present + late + covered) ÷ all own marks, percent truncated to one decimal; null without marks */
  attendanceRate: number | null;
  /** own-group sessions attended (present, late or covered by another group) / marked */
  attended: number;
  marked: number;
  recitation: ResultsAverage | null;
  homework: ResultsAverage | null;
  /** published exams with a score (an absence is not counted) */
  exams: ResultsAverage | null;
  /** the latest MARKS_LIMITS.latestSessions sessions; an absence covered by another group's session is left out */
  sessions: ResultsSession[];
  /** published exams only */
  examResults: ResultsExam[];
}

/**
 * GET API.publicResults(token) (no sign-in, center host): the student's results page. A whitelist: never phones,
 * guardian data, money, notes, internal ids, other students or unpublished exams. An archived student is a 404.
 */
export interface PublicResultsData {
  /** `logoUrl` is renderable (renderableLogo) or null */
  center: { nameAr: string; nameEn: string | null; logoUrl: string | null };
  /** `name` and `grade` in the request language */
  student: { code: string; name: string; grade: string | null };
  /** the academic year when it is configured and has started, else the last MARKS_LIMITS.recentDays days */
  period: { from: string; to: string; academicYear: boolean };
  subjects: ResultsSubject[];
}

/** GET API.marks.student(studentId) (staff, the student page's «الدرجات» tab). */
export interface StudentResultsData extends PublicResultsData {
  student: PublicResultsData['student'] & { id: number };
  /** `https://<slug>.<base domain>/s/<token>`; null unless the user may send results (result:send) */
  resultsUrl: string | null;
  /** may regenerate the link: student:update and not teacher-limited */
  canRegenerate: boolean;
}

/** POST API.marks.regenerateLink(studentId): a new token; the old link stops working at once. */
export interface ResultsLinkResponse {
  resultsUrl: string;
}

/* ------------------------------------------------------------------ exams «الاختبارات» (modules/marks/exams.*) */

/** GET API.exams.groups?groupId= (exam:create): the group itself first, then its equivalent groups in the user's scope. */
export interface ExamGroupOption {
  groupId: number;
  name: string;
  subject: string | null;
  grade: string | null;
  teacher: string | null;
  /** the group the request named */
  current: boolean;
  /** active members today */
  members: number;
}

/** POST API.exams.create (exam:create): the same exam in 1–MARKS_LIMITS.examGroupsMax equivalent groups. */
export interface CreateExamsRequest {
  groupIds: number[];
  title: string;
  /** 'YYYY-MM-DD' */
  examDate: string;
  /** > 0, ≤ MARKS_LIMITS.maxScoreMax, at most 2 decimals */
  maxScore: number;
  notes?: string | null;
}
export interface CreateExamsResponse {
  /** shared by every copy (exams.series_key) */
  seriesKey: string;
  exams: { id: number; groupId: number; groupName: string }[];
}

/** One student of an exam sheet. */
export interface ExamSheetRow {
  studentId: number;
  code: string;
  /** in the UI language */
  name: string;
  /** always Arabic (messages) */
  nameAr: string;
  /** null without student:read */
  phone: string | null;
  guardianPhone: string | null;
  guardianName: string | null;
  whatsapp: string | null;
  /** a member of the group on the exam date; false = not a member any more but already has a result */
  member: boolean;
  /** the student's mark in the group's session that day (null: no session or not marked) */
  attendance: AttendanceStatus | null;
  score: number | null;
  absent: boolean;
  note: string | null;
  /** the student's results link when the user may send results (result:send), else null */
  resultsUrl: string | null;
  /** last 'exam' / 'exam_student' reminder about this exam (ISO timestamps) */
  lastSent: Partial<Record<ReminderKind, string>>;
  /** Phase 5: per kind (as lastSent), the latest send through the center's WhatsApp Business number; absent = none */
  lastWa?: Partial<Record<ReminderKind, ReminderLastWa>>;
}

/** GET API.exams.sheet(id) (exam:read; teacher scope → 404). */
export interface ExamSheet {
  exam: {
    id: number;
    groupId: number;
    groupName: string;
    /** in the UI language */
    subject: string | null;
    /** always Arabic: the WhatsApp exam messages are written in Arabic whatever the UI language */
    subjectAr: string | null;
    grade: string | null;
    teacher: string | null;
    title: string;
    examDate: string;
    maxScore: number;
    notes: string | null;
    seriesKey: string;
    /** ISO timestamp; null = not published (students and guardians see nothing) */
    publishedAt: string | null;
    publishedBy: string | null;
    /** the group's (not cancelled) session on the exam date, if any */
    sessionId: number | null;
  };
  /** the other copies of the series in the user's scope */
  siblings: { id: number; groupId: number; groupName: string; publishedAt: string | null }[];
  /** members on the exam date, plus students who already have a result; Arabic name order */
  rows: ExamSheetRow[];
}

/**
 * One row of PUT API.exams.results. `absent` rows carry no score. A row with no score, not absent and no note (the one
 * sent, or the stored one when `note` is omitted) deletes the student's result.
 */
export interface ExamResultInput {
  studentId: number;
  score: number | null;
  absent: boolean;
  /**
   * Omitted = keep the stored note (the reception screen sends only the score, so it never wipes a note typed on the
   * exam sheet); null or '' = clear it; a string = the note.
   */
  note?: string | null;
}
/** PUT API.exams.results(id) (exam:mark): up to MARKS_LIMITS.examResultsMax rows, under the exam's row lock. */
export interface SaveExamResultsRequest {
  results: ExamResultInput[];
}
/**
 * Why a result row was not saved (the others are):
 * - `out_of_range`: score < 0, over the exam's maximum or more than 2 decimals;
 * - `absent_with_score`: absent and a score at once;
 * - `not_on_sheet`: neither a member on the exam date nor already holding a result.
 */
export type ExamResultRejectCode = 'out_of_range' | 'absent_with_score' | 'not_on_sheet';
export interface SaveExamResultsResponse {
  saved: number;
  removed: number;
  rejected: { studentId: number; code: ExamResultRejectCode }[];
  /** the exam's maximum when the rows were checked */
  maxScore: number;
}

/** POST / DELETE API.exams.publish(id) (exam:update): publish («نشر النتائج») or unpublish («إلغاء النشر»). */
export interface ExamPublishResponse {
  publishedAt: string | null;
  publishedBy: string | null;
}

/* ------------------------------------------------------------------ error codes */

/** Error codes of the results link (ApiError.code), thrown with tableError(RESULTS_ERRORS, code). */
export const RESULTS_ERRORS = {
  /** a malformed or unknown results token, or an archived student */
  results_link_invalid: {
    status: 404,
    message: { ar: 'رابط النتائج غير صحيح أو لم يعد متاحًا.', en: 'This results link is not valid or no longer available.' },
  },
} as const satisfies Record<string, { status: number; message: L }>;
export type ResultsErrorCode = keyof typeof RESULTS_ERRORS;

/** Error codes of the exams API (ApiError.code), thrown with tableError(EXAM_ERRORS, code[, details]). */
export const EXAM_ERRORS = {
  exam_not_found: { status: 404, message: { ar: 'هذا الاختبار غير موجود.', en: 'Exam not found.' } },
  /** POST create: a group outside the user's scope, closed, or not equivalent (teacher, subject and grade) to the first */
  exam_groups_invalid: {
    status: 422,
    message: {
      ar: 'يجب أن تكون المجموعات للمدرس نفسه والمادة نفسها والصف الدراسي نفسه.',
      en: 'The groups must have the same teacher, subject and grade.',
    },
  },
  /** lowering the maximum below the highest score entered (details.highest) */
  exam_max_below_scores: {
    status: 409,
    message: {
      ar: 'لا يمكن جعل الدرجة العظمى أقل من أعلى درجة مسجلة في هذا الاختبار.',
      en: 'The maximum cannot be lower than the highest score already entered.',
    },
  },
  /** deleting a published exam: unpublish it first */
  exam_published_delete: {
    status: 409,
    message: { ar: 'لا يمكن حذف اختبار منشور. ألغِ النشر أولًا.', en: 'A published exam cannot be deleted. Unpublish it first.' },
  },
  /** a WhatsApp result of an exam that is not published */
  exam_not_published: {
    status: 422,
    message: { ar: 'لم تُنشر نتائج هذا الاختبار بعد.', en: 'The results of this exam are not published yet.' },
  },
  /** a WhatsApp result for a student without a score in the exam */
  exam_no_score: {
    status: 422,
    message: { ar: 'لا توجد درجة لهذا الطالب في هذا الاختبار.', en: 'This student has no score in this exam.' },
  },
} as const satisfies Record<string, { status: number; message: L }>;
export type ExamErrorCode = keyof typeof EXAM_ERRORS;
