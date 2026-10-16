/**
 * Center (tenant) database `ecms_t_<slug>`. Single file on purpose (drizzle-kit loads it standalone).
 * TS property names are camelCase and MUST match the registry field keys in @ecms/shared;
 * columns are snake_case via `casing: 'snake_case'`.
 *
 * Bootstrap SQL (pg_trgm, ecms_norm()) and the student_balances view + trigram indexes live in the
 * hand-edited migration drizzle/tenant/0000_*.sql (prepended / appended to generated DDL).
 */
import { sql } from 'drizzle-orm';
import {
  DEFAULT_CENTER_SITE_SETTINGS, DEFAULT_PORTAL_SETTINGS, type PortalSections, type PortalStudentStatus,
  type CenterPageDoc, type CenterPageKind, type CenterSiteContact, type CenterSiteFooter, type CenterSiteHeader, type CenterSiteSeoDefaults,
  type CenterSiteSocial, type CmsMediaMime, type CmsMediaSource, type CmsMediaVariant, type CmsPageNav, type L, type Lang, type LmsAccountSource,
  type LmsCourseMeta, type LmsEnvironment, type LmsOp, type LmsSubscriptionType, type LmsSyncStatus, type LogoMime, type NavPrefs, type NotifCategory,
  type NotificationPrefs, type NotifKind, type NotifParams, type NotifSeverity, type ReceiptPaper, type ReminderKind, type ReminderRef,
  type SiteInquiryKind, type SiteInquiryStatus, type SiteThemeChoice, type SiteThemeKey, type StoredRefundBreakdown, type StudentBalance,
  WA_LIMITS, type WaMediaStatus, type WaMessageKind, type WaMessageSource, type WaMessageStatus, type WaOutboxStatus, type WaPauseReason,
  type WaQuality, type WaTemplateCategory, type WaTemplateKind, type WaTemplateStatus,
} from '@ecms/shared';
import {
  bigint, boolean, check, customType, date, index, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, time, timestamp, uniqueIndex, uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

const ts = () => timestamp({ withTimezone: true });
const money = () => numeric({ precision: 12, scale: 2, mode: 'number' });
const day = () => date({ mode: 'string' });
/** A mark's score or maximum (marks.ts): at most 2 decimals, ≤ 1000 for maximums. */
const score = () => numeric({ precision: 6, scale: 2, mode: 'number' });
/**
 * A UUID v4's 16 bytes as 22 base64url characters: 122 random bits (the version and variant bits are fixed). Volatile, so an
 * ALTER gives every existing row its own. Tokens set by the app (receipts, a regenerated results link) have 128.
 */
const randomToken = sql`rtrim(translate(encode(decode(replace(gen_random_uuid()::text,'-',''),'hex'),'base64'),'+/','-_'),'=')`;
const id = () => integer().primaryKey().generatedByDefaultAsIdentity();
/** Raw bytes (node-pg reads and writes a Buffer). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
const std = {
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  createdBy: integer(),
  updatedBy: integer(),
};

/* ------------------------------------------------------------------ access */
export const users = pgTable('users', {
  id: id(),
  name: text().notNull(),
  login: text().notNull().unique(),
  email: text(),
  phone: text(),
  passwordHash: text().notNull(),
  teacherId: integer(),
  isOwner: boolean().notNull().default(false),
  tokenVersion: integer().notNull().default(0),
  failedLogins: integer().notNull().default(0),
  lockedUntil: ts(),
  lastLoginAt: ts(),
  active: boolean().notNull().default(true),
  ...std,
}, (t) => [uniqueIndex('users_phone_uq').on(t.phone).where(sql`${t.phone} is not null`)]);

export const roles = pgTable('roles', {
  id: id(),
  key: text().notNull().unique(),
  nameAr: text().notNull(),
  nameEn: text(),
  permissions: text().array().notNull().default(sql`'{}'::text[]`),
  isSystem: boolean().notNull().default(false),
});

export const userRoles = pgTable('user_roles', {
  userId: integer().notNull().references(() => users.id, { onDelete: 'cascade' }),
  roleId: integer().notNull().references(() => roles.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.userId, t.roleId] })]);

export const userSessions = pgTable('user_sessions', {
  id: id(),
  userId: integer().notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text().notNull().unique(),
  familyId: text().notNull(),
  expiresAt: ts().notNull(),
  revokedAt: ts(),
  userAgent: text(),
  ip: text(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [index('user_sessions_family_idx').on(t.familyId)]);

export const userSettings = pgTable('user_settings', {
  userId: integer().primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  lang: text().$type<'ar' | 'en'>().notNull().default('ar'),
  numerals: text().$type<'latn' | 'arab'>().notNull().default('latn'),
  theme: text().$type<'light' | 'dark' | 'system'>().notNull().default('light'),
  density: text().$type<'comfortable' | 'compact'>().notNull().default('comfortable'),
  pageSize: integer().notNull().default(80),
  home: text().notNull().default('/'),
  sidebarCollapsed: boolean().notNull().default(false),
  listPrefs: jsonb().$type<Record<string, { columns?: string[]; order?: string }>>().notNull().default({}),
  notificationPrefs: jsonb().$type<NotificationPrefs>().notNull().default({ muted: [], desktop: false }),
  /** side menu { open, pins }; '{}' = defaults (normalizeUserSettings) */
  nav: jsonb().$type<Partial<NavPrefs>>().notNull().default({}),
  updatedAt: ts().notNull().defaultNow(),
});

export const savedFilters = pgTable('saved_filters', {
  id: id(),
  model: text().notNull(),
  name: text().notNull(),
  userId: integer().references(() => users.id, { onDelete: 'cascade' }),
  domain: jsonb(),
  facets: jsonb(),
  groupBy: text().array(),
  orderBy: text(),
  columns: text().array(),
  isDefault: boolean().notNull().default(false),
  ...std,
}, (t) => [index('saved_filters_model_user_idx').on(t.model, t.userId)]);

export const centerSettings = pgTable('center_settings', {
  id: smallint().primaryKey().default(1),
  nameAr: text().notNull(),
  nameEn: text(),
  logoUrl: text(),
  brand: text(),
  phone: text(),
  whatsapp: text(),
  address: text(),
  governorate: text(),
  currency: text().notNull().default('EGP'),
  timezone: text().notNull().default('Africa/Cairo'),
  weekStart: smallint().notNull().default(6),
  workingDays: smallint().array().notNull().default(sql`'{6,0,1,2,3,4}'::smallint[]`),
  holidays: date({ mode: 'string' }).array().notNull().default(sql`'{}'::date[]`),
  academicYearStart: day(),
  academicYearEnd: day(),
  defaultSessionMinutes: smallint().notNull().default(120),
  lateAfterMin: smallint().notNull().default(15),
  sessionHorizonDays: smallint().notNull().default(28),
  graceDays: smallint().notNull().default(3),
  studentCodePrefix: text().notNull().default('ST'),
  receiptPrefix: text().notNull().default('RC'),
  receiptFooter: text(),
  receiptPaper: text().$type<ReceiptPaper>().notNull().default('a5'),
  paymentMethods: text().array().notNull().default(sql`'{cash,vodafone_cash,instapay}'::text[]`),
  showPiasters: boolean().notNull().default(false),
  defaultPlanId: integer(),
  waAbsenceTemplate: text(),
  waDueTemplate: text(),
  /** WhatsApp texts of the marks messages (reminders.ts REMINDER_TEMPLATE_FIELD); null = the default */
  waResultTemplate: text(),
  waResultStudentTemplate: text(),
  waExamTemplate: text(),
  waExamStudentTemplate: text(),
  /** «الدرجات»: the attendance sheet's recitation / homework boxes, and the maximum copied onto a new mark */
  marksRecitationEnabled: boolean().notNull().default(true),
  marksHomeworkEnabled: boolean().notNull().default(true),
  marksRecitationMax: score().notNull().default(10),
  marksHomeworkMax: score().notNull().default(10),
  /** «الحضور الذاتي» (pos.ts): the kiosk takes check-ins from this many minutes before a session starts (0–180) */
  selfCheckinBeforeMin: smallint().notNull().default(30),
  extra: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('center_settings_singleton', sql`${t.id} = 1`),
  check('center_settings_marks_max_chk', sql`${t.marksRecitationMax} > 0 and ${t.marksRecitationMax} <= 1000 and ${t.marksHomeworkMax} > 0 and ${t.marksHomeworkMax} <= 1000`),
  check('center_settings_self_checkin_chk', sql`${t.selfCheckinBeforeMin} >= 0 and ${t.selfCheckinBeforeMin} <= 180`),
]);

/**
 * The center's uploaded logo (singleton): PNG / JPEG / WebP bytes checked by their magic numbers, at most
 * LOGO_LIMITS.maxBytes and LOGO_LIMITS.maxSide px. Served at GET /api/public/center-logo; center_settings.logo_url
 * holds `/api/public/center-logo?v=<etag>` while a row exists.
 */
export const centerLogo = pgTable('center_logo', {
  id: smallint().primaryKey().default(1),
  data: bytea().notNull(),
  mime: text().$type<LogoMime>().notNull(),
  etag: text().notNull(),
  width: integer().notNull(),
  height: integer().notNull(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [
  check('center_logo_singleton', sql`${t.id} = 1`),
  check('center_logo_mime_chk', sql`${t.mime} in ('image/png', 'image/jpeg', 'image/webp')`),
]);

/** Gapless counters: UPDATE sequences SET next_value = next_value + $n WHERE code = $1 RETURNING ... */
export const sequences = pgTable('sequences', {
  code: text().primaryKey(),
  prefix: text().notNull().default(''),
  padding: smallint().notNull().default(5),
  nextValue: integer().notNull().default(1),
  reset: text().$type<'never' | 'yearly'>().notNull().default('never'),
  year: smallint(),
});

/* ------------------------------------------------------------------ master data */
export const grades = pgTable('grades', {
  id: id(),
  stage: text().notNull(),
  level: smallint(),
  nameAr: text().notNull(),
  shortAr: text(),
  nameEn: text(),
  sequence: integer().notNull().default(10),
  active: boolean().notNull().default(true),
});

export const subjects = pgTable('subjects', {
  id: id(),
  code: text().unique(),
  nameAr: text().notNull(),
  nameEn: text(),
  color: text(),
  active: boolean().notNull().default(true),
});

export const teachers = pgTable('teachers', {
  id: id(),
  code: text().unique(),
  title: text().default('mr'),
  nameAr: text().notNull(),
  nameEn: text(),
  phone: text(),
  whatsapp: text(),
  shareType: text().default('none'),
  shareValue: numeric({ precision: 10, scale: 2, mode: 'number' }),
  notes: text(),
  active: boolean().notNull().default(true),
  searchText: text().generatedAlwaysAs(sql`ecms_norm(coalesce(code,'') || ' ' || name_ar || ' ' || coalesce(name_en,'') || ' ' || coalesce(phone,''))`),
  ...std,
});

export const rooms = pgTable('rooms', {
  id: id(),
  name: text().notNull().unique(),
  capacity: smallint(),
  notes: text(),
  active: boolean().notNull().default(true),
});

/* ------------------------------------------------------------------ students */
export const students = pgTable('students', {
  id: id(),
  code: text().notNull().unique(),
  nameAr: text().notNull(),
  nameEn: text(),
  gender: text(),
  birthdate: day(),
  nationalId: text(),
  phone: text(),
  whatsapp: text(),
  guardianName: text(),
  guardianPhone: text(),
  guardianRelation: text(),
  gradeId: integer().references(() => grades.id, { onDelete: 'restrict' }),
  track: text(),
  schoolName: text(),
  schoolType: text(),
  governorate: text(),
  area: text(),
  address: text(),
  status: text().notNull().default('active'),
  joinDate: day().notNull().default(sql`current_date`),
  source: text(),
  tags: text().array().notNull().default(sql`'{}'::text[]`),
  notes: text(),
  photoUrl: text(),
  /**
   * The student's private results link (`/s/<token>`, marks «الدرجات»): 22 base64url characters. The volatile default
   * gives every new student (engine create, import) and every row that existed before migration 0010 its own;
   * «إنشاء رابط جديد» replaces it (the old link stops working). Not a registry field: the engine never exposes it.
   */
  resultsToken: text().notNull().unique().default(randomToken),
  active: boolean().notNull().default(true),
  searchText: text().generatedAlwaysAs(sql`ecms_norm(code || ' ' || name_ar || ' ' || coalesce(name_en,'') || ' ' || coalesce(phone,'') || ' ' || coalesce(guardian_phone,'') || ' ' || coalesce(national_id,'') || ' ' || coalesce(guardian_name,''))`),
  ...std,
}, (t) => [
  uniqueIndex('students_national_id_uq').on(t.nationalId).where(sql`${t.nationalId} is not null`),
  index('students_grade_idx').on(t.gradeId),
  index('students_status_idx').on(t.status),
  index('students_phone_idx').on(t.phone),
  index('students_guardian_phone_idx').on(t.guardianPhone),
  /** Phase 5 (0015): the inbox matches a number against guardian_phone ∪ phone ∪ whatsapp ∪ portal contacts */
  index('students_whatsapp_idx').on(t.whatsapp),
  /** the reception's scan lookup and the kiosk: codes match case-insensitively («st00012» for ST00012) */
  index('students_code_lower_idx').on(sql`lower(${t.code})`),
]);

/* ------------------------------------------------------------------ groups & scheduling */
export const paymentPlans = pgTable('payment_plans', {
  id: id(),
  nameAr: text().notNull(),
  nameEn: text(),
  type: text().$type<'monthly' | 'per_session' | 'full_course' | 'installments'>().notNull(),
  amount: money().notNull(),
  installmentsCount: smallint().notNull().default(1),
  intervalMonths: smallint().notNull().default(1),
  registrationFee: money().notNull().default(0),
  dueDay: smallint().notNull().default(1),
  graceDays: smallint(),
  chargeableStatuses: text().array().notNull().default(sql`'{present,late}'::text[]`),
  prorateFirstMonth: boolean().notNull().default(false),
  active: boolean().notNull().default(true),
}, (t) => [check('payment_plans_amount_chk', sql`${t.amount} >= 0`)]);

export const groups = pgTable('groups', {
  id: id(),
  code: text().notNull().unique(),
  name: text().notNull(),
  subjectId: integer().notNull().references(() => subjects.id, { onDelete: 'restrict' }),
  teacherId: integer().notNull().references(() => teachers.id, { onDelete: 'restrict' }),
  gradeId: integer().notNull().references(() => grades.id, { onDelete: 'restrict' }),
  roomId: integer().references(() => rooms.id, { onDelete: 'set null' }),
  capacity: smallint().notNull().default(30),
  audience: text().notNull().default('mixed'),
  /** [{ day: 0..6 (JS getDay), start: 'HH:mm', end: 'HH:mm', roomId? }] */
  schedule: jsonb().$type<{ day: number; start: string; end: string; roomId?: number | null }[]>().notNull().default([]),
  startDate: day().notNull(),
  endDate: day(),
  defaultPlanId: integer().notNull().references(() => paymentPlans.id, { onDelete: 'restrict' }),
  state: text().$type<'draft' | 'active' | 'closed'>().notNull().default('active'),
  color: text(),
  notes: text(),
  active: boolean().notNull().default(true),
  searchText: text().generatedAlwaysAs(sql`ecms_norm(code || ' ' || name)`),
  ...std,
}, (t) => [index('groups_teacher_idx').on(t.teacherId), index('groups_grade_subject_idx').on(t.gradeId, t.subjectId)]);

export const enrollments = pgTable('enrollments', {
  id: id(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  groupId: integer().notNull().references(() => groups.id, { onDelete: 'restrict' }),
  state: text().$type<'active' | 'waitlist' | 'suspended' | 'withdrawn' | 'completed'>().notNull().default('active'),
  startDate: day().notNull().default(sql`current_date`),
  endDate: day(),
  withdrawReason: text(),
  notes: text(),
  ...std,
}, (t) => [
  uniqueIndex('enrollments_open_uq').on(t.studentId, t.groupId).where(sql`${t.state} in ('active','waitlist','suspended')`),
  index('enrollments_group_state_idx').on(t.groupId, t.state),
  index('enrollments_student_idx').on(t.studentId),
]);

export const classSessions = pgTable('class_sessions', {
  id: id(),
  groupId: integer().notNull().references(() => groups.id, { onDelete: 'cascade' }),
  date: day().notNull(),
  startTime: time().notNull(),
  endTime: time().notNull(),
  startsAt: ts(),
  roomId: integer().references(() => rooms.id, { onDelete: 'set null' }),
  teacherId: integer().references(() => teachers.id, { onDelete: 'set null' }),
  kind: text().$type<'regular' | 'makeup' | 'exam' | 'review'>().notNull().default('regular'),
  state: text().$type<'scheduled' | 'done' | 'cancelled'>().notNull().default('scheduled'),
  topic: text(),
  /**
   * Lesson number the teacher enters («رقم الحصة»). Sessions with the same number in equivalent groups (same group
   * teacher + subject + grade) are the same lesson: attending it in another group covers the student's own session
   * (SQL function ecms_covered_by, migration 0004).
   */
  lessonNo: smallint(),
  notes: text(),
  attendanceTakenAt: ts(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('class_sessions_group_date_time_uq').on(t.groupId, t.date, t.startTime),
  index('class_sessions_date_idx').on(t.date),
  index('class_sessions_teacher_date_idx').on(t.teacherId, t.date),
  index('class_sessions_group_lesson_idx').on(t.groupId, t.lessonNo),
  check('class_sessions_lesson_no_chk', sql`${t.lessonNo} > 0`),
]);

export const attendance = pgTable('attendance', {
  id: id(),
  sessionId: integer().notNull().references(() => classSessions.id, { onDelete: 'cascade' }),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  enrollmentId: integer().references(() => enrollments.id, { onDelete: 'set null' }),
  groupId: integer().notNull(),
  sessionDate: day().notNull(),
  status: text().$type<'present' | 'absent' | 'late' | 'excused'>().notNull(),
  checkInAt: ts(),
  markedBy: integer(),
  note: text(),
  chargeId: integer(),
  /**
   * Session marks «التسميع» / «الواجب» (marks.ts): a score and the maximum copied onto it when first written (the
   * center default may change later). Only on present / late rows; a guest's marks live on this (the host session's) row.
   */
  recitationScore: score(),
  recitationMax: score(),
  homeworkScore: score(),
  homeworkMax: score(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('attendance_session_student_uq').on(t.sessionId, t.studentId),
  index('attendance_student_date_idx').on(t.studentId, t.sessionDate),
  index('attendance_group_date_idx').on(t.groupId, t.sessionDate),
  // a score and its maximum are both set or both null, 0 ≤ score ≤ maximum, 0 < maximum ≤ 1000
  check('attendance_marks_chk', sql`(${t.recitationScore} is null) = (${t.recitationMax} is null)
    and (${t.homeworkScore} is null) = (${t.homeworkMax} is null)
    and (${t.recitationScore} is null or (${t.recitationMax} > 0 and ${t.recitationMax} <= 1000 and ${t.recitationScore} >= 0 and ${t.recitationScore} <= ${t.recitationMax}))
    and (${t.homeworkScore} is null or (${t.homeworkMax} > 0 and ${t.homeworkMax} <= 1000 and ${t.homeworkScore} >= 0 and ${t.homeworkScore} <= ${t.homeworkMax}))`),
  // marks only on a present / late row
  check('attendance_marks_status_chk', sql`(${t.recitationScore} is null and ${t.homeworkScore} is null) or ${t.status} in ('present', 'late')`),
]);

/**
 * Exams «الاختبارات» (marks.ts, modules/marks/exams.*): one per group. The same exam created in several equivalent groups
 * at once shares `series_key`. No session id: future sessions are regenerated, so the session is (group, exam_date).
 * Students and guardians see an exam only once `published_at` is set.
 */
export const exams = pgTable('exams', {
  id: id(),
  groupId: integer().notNull().references(() => groups.id, { onDelete: 'cascade' }),
  title: text().notNull(),
  examDate: day().notNull(),
  maxScore: score().notNull(),
  seriesKey: uuid().notNull().defaultRandom(),
  publishedAt: ts(),
  publishedBy: integer(),
  notes: text(),
  ...std,
}, (t) => [
  index('exams_group_date_idx').on(t.groupId, t.examDate),
  index('exams_series_idx').on(t.seriesKey),
  check('exams_max_chk', sql`${t.maxScore} > 0 and ${t.maxScore} <= 1000`),
]);

/**
 * A student's result in an exam: a score (≤ the exam's maximum: checked by the app under the exam's row lock) or
 * «غائب» (absent rows have no score), and an optional note. One per (exam, student).
 */
export const examResults = pgTable('exam_results', {
  id: id(),
  examId: integer().notNull().references(() => exams.id, { onDelete: 'cascade' }),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  score: score(),
  absent: boolean().notNull().default(false),
  note: text(),
  markedBy: integer(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('exam_results_exam_student_uq').on(t.examId, t.studentId),
  index('exam_results_student_idx').on(t.studentId),
  check('exam_results_score_chk', sql`${t.score} is null or ${t.score} >= 0`),
  check('exam_results_absent_chk', sql`not ${t.absent} or ${t.score} is null`),
]);

/* ------------------------------------------------------------------ money */
export const studentPlans = pgTable('student_plans', {
  id: id(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  enrollmentId: integer().references(() => enrollments.id, { onDelete: 'set null' }),
  planId: integer().references(() => paymentPlans.id, { onDelete: 'set null' }),
  type: text().$type<'monthly' | 'per_session' | 'full_course' | 'installments'>().notNull(),
  amount: money().notNull(),
  installmentsCount: smallint().notNull().default(1),
  intervalMonths: smallint().notNull().default(1),
  dueDay: smallint().notNull().default(1),
  registrationFee: money().notNull().default(0),
  chargeableStatuses: text().array().notNull().default(sql`'{present,late}'::text[]`),
  startDate: day().notNull(),
  endDate: day(),
  discountType: text().$type<'none' | 'percent' | 'fixed'>().notNull().default('none'),
  discountValue: numeric({ precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  discountReason: text(),
  discountNote: text(),
  state: text().$type<'active' | 'paused' | 'closed' | 'cancelled'>().notNull().default('active'),
  ...std,
}, (t) => [
  uniqueIndex('student_plans_active_enrollment_uq').on(t.enrollmentId).where(sql`${t.state} = 'active' and ${t.enrollmentId} is not null`),
  index('student_plans_student_idx').on(t.studentId),
]);

export const installments = pgTable('installments', {
  id: id(),
  studentPlanId: integer().references(() => studentPlans.id, { onDelete: 'cascade' }),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  enrollmentId: integer(),
  groupId: integer(),
  kind: text().$type<'registration' | 'monthly' | 'session' | 'installment' | 'full' | 'extra' | 'opening'>().notNull(),
  seqNo: smallint().notNull().default(1),
  periodMonth: day(),
  sessionId: integer(),
  dueDate: day().notNull(),
  amount: money().notNull(),
  discountAmount: money().notNull().default(0),
  paidAmount: money().notNull().default(0),
  residual: money().generatedAlwaysAs(sql`amount - discount_amount - paid_amount`),
  state: text().$type<'open' | 'paid' | 'waived' | 'cancelled'>().notNull().default('open'),
  note: text(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('installments_plan_month_uq').on(t.studentPlanId, t.periodMonth).where(sql`${t.kind} = 'monthly'`),
  uniqueIndex('installments_plan_session_uq').on(t.studentPlanId, t.sessionId).where(sql`${t.sessionId} is not null`),
  uniqueIndex('installments_plan_seq_uq').on(t.studentPlanId, t.seqNo).where(sql`${t.kind} = 'installment'`),
  index('installments_student_state_due_idx').on(t.studentId, t.state, t.dueDate),
  /** LMS reconcile: the monthly installments of (student, month) */
  index('installments_month_student_idx').on(t.periodMonth, t.studentId).where(sql`${t.kind} = 'monthly'`),
  check('installments_amount_chk', sql`${t.amount} >= 0`),
]);

export const payments = pgTable('payments', {
  id: id(),
  receiptNo: text().notNull().unique(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  paymentDate: day().notNull().default(sql`current_date`),
  amount: money().notNull(),
  method: text().notNull().default('cash'),
  reference: text(),
  receivedBy: integer(),
  unallocatedAmount: money().notNull().default(0),
  state: text().$type<'posted' | 'void'>().notNull().default('posted'),
  voidReason: text(),
  voidedBy: integer(),
  voidedAt: ts(),
  notes: text(),
  idempotencyKey: text().unique(),
  /**
   * The receipt's public link (`/r/<token>`, the QR on the paper): 22 base64url characters. collectPayment sets 128
   * random bits; the volatile default (a UUID v4's bytes) gave every row that existed before migration 0008 its own.
   */
  publicToken: text().notNull().unique().default(randomToken),
  /** the student's balance right after this payment (receipts show it; null = recorded before 0008: live balance) */
  balanceSnapshot: jsonb().$type<StudentBalance>(),
  /**
   * What refunds drew from this payment's credit (refund_sources). A posted payment always has
   * amount = Σ allocations + unallocated_amount + refunded_amount; voiding it is refused while this is > 0.
   */
  refundedAmount: money().notNull().default(0),
  ...std,
}, (t) => [
  index('payments_student_idx').on(t.studentId),
  index('payments_date_idx').on(t.paymentDate),
  /** «ملخص اليوم»: a cashier's payments of a day */
  index('payments_received_by_created_idx').on(t.receivedBy, t.createdAt),
  check('payments_amount_chk', sql`${t.amount} > 0`),
  check('payments_refunded_chk', sql`${t.refundedAmount} >= 0`),
]);

export const paymentAllocations = pgTable('payment_allocations', {
  id: id(),
  paymentId: integer().notNull().references(() => payments.id, { onDelete: 'cascade' }),
  installmentId: integer().notNull().references(() => installments.id, { onDelete: 'cascade' }),
  amount: money().notNull(),
}, (t) => [uniqueIndex('payment_allocations_uq').on(t.paymentId, t.installmentId), index('payment_allocations_inst_idx').on(t.installmentId)]);

/**
 * Refunds («استرداد», modules/billing/refunds.ts): money paid back to a student, drawn newest first from their posted
 * payments' credit (refund_sources), after optional ticked charges were cancelled and the student optionally withdrawn
 * from all groups. `breakdown` keeps how the maximum came about (the voucher is built from it, so reprints never
 * change); `deduction_installment_id` is the «مبلغ مستقطع» charge the center kept (paid from the credit). Voiding
 * («إلغاء الاسترداد») returns the drawn money to those payments and cancels the deduction charge.
 */
export const refunds = pgTable('refunds', {
  id: id(),
  refundNo: text().notNull().unique(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  refundDate: day().notNull().default(sql`current_date`),
  amount: money().notNull(),
  deductionAmount: money().notNull().default(0),
  method: text().notNull().default('cash'),
  reference: text(),
  reason: text().notNull(),
  notes: text(),
  /** the user who paid the money out */
  paidBy: integer(),
  state: text().$type<'posted' | 'void'>().notNull().default('posted'),
  voidReason: text(),
  voidedBy: integer(),
  voidedAt: ts(),
  /** «سحب الطالب من جميع المجموعات» was chosen */
  deactivated: boolean().notNull().default(false),
  withdrawnEnrollmentIds: integer().array().notNull().default(sql`'{}'::int[]`),
  deductionInstallmentId: integer().references(() => installments.id, { onDelete: 'set null' }),
  breakdown: jsonb().$type<StoredRefundBreakdown>().notNull(),
  /** the student's balance right after the refund */
  balanceSnapshot: jsonb().$type<StudentBalance>(),
  idempotencyKey: text().unique(),
  ...std,
}, (t) => [
  index('refunds_student_idx').on(t.studentId),
  index('refunds_date_idx').on(t.refundDate),
  /** «ملخص اليوم»: the refunds a cashier paid out on a day */
  index('refunds_paid_by_created_idx').on(t.paidBy, t.createdAt),
  check('refunds_amount_chk', sql`${t.amount} > 0`),
  check('refunds_deduction_chk', sql`${t.deductionAmount} >= 0`),
]);

/** Which payments a refund drew its money from (newest first), and how much from each. */
export const refundSources = pgTable('refund_sources', {
  id: id(),
  refundId: integer().notNull().references(() => refunds.id, { onDelete: 'cascade' }),
  paymentId: integer().notNull().references(() => payments.id, { onDelete: 'restrict' }),
  amount: money().notNull(),
}, (t) => [
  uniqueIndex('refund_sources_uq').on(t.refundId, t.paymentId),
  index('refund_sources_payment_idx').on(t.paymentId),
  check('refund_sources_amount_chk', sql`${t.amount} > 0`),
]);

/* ------------------------------------------------------------------ reminders */
/**
 * Every WhatsApp message sent to a guardian or a student (absence, money due, session marks, exam result), with the
 * exact text. `channel` is how it left: 'wa_link' = a person tapped a wa.me link; a WhatsApp Business API sender would
 * write 'wa_api' rows.
 */
export const reminderLog = pgTable('reminder_log', {
  id: id(),
  kind: text().$type<ReminderKind>().notNull(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'cascade' }),
  phone: text().notNull(),
  message: text().notNull(),
  /** { sessionId?, date?, installmentIds?, examId? } */
  ref: jsonb().$type<ReminderRef>().notNull().default({}),
  channel: text().$type<'wa_link' | 'wa_api'>().notNull().default('wa_link'),
  sentBy: integer(),
  sentAt: ts().notNull().defaultNow(),
  /** Phase 5 (0015): a `wa_api` row's message (its status); null for wa.me rows and once the conversation was purged */
  waMessageId: integer().references((): AnyPgColumn => waMessages.id, { onDelete: 'set null' }),
  /**
   * Phase 5 (0016, Q5-R4): the message's status copied when its row goes («حذف المحادثة», retention R25) — a send Meta
   * refused stays «not sent» (sentOk) once wa_message_id is null; null while the message row exists, and for wa.me rows.
   */
  waStatus: text().$type<WaMessageStatus>(),
}, (t) => [
  index('reminder_log_kind_student_sent_idx').on(t.kind, t.studentId, t.sentAt.desc()),
  index('reminder_log_wa_message_idx').on(t.waMessageId).where(sql`${t.waMessageId} is not null`),
]);

/* ------------------------------------------------------------------ notifications */
/**
 * One event (kind + params; announcements also title + body). Who got it lives in notification_receipts.
 * `ref` = ids of what it is about (for producers' lookups / cleanup), `dedupe_key` makes scheduled producers
 * idempotent (INSERT … ON CONFLICT DO NOTHING). Rows older than NOTIF_LIMITS.retentionDays are deleted.
 */
export const notifications = pgTable('notifications', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  kind: text().$type<NotifKind>().notNull(),
  category: text().$type<NotifCategory>().notNull(),
  severity: text().$type<NotifSeverity>().notNull().default('info'),
  params: jsonb().$type<NotifParams>().notNull().default({}),
  title: text(),
  body: text(),
  link: text(),
  ref: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  actorId: integer(),
  dedupeKey: text(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('notifications_dedupe_uq').on(t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
  index('notifications_created_idx').on(t.createdAt),
]);

/** Per-recipient state; `category` is copied from the notification so unread counts per category need no join. */
export const notificationReceipts = pgTable('notification_receipts', {
  userId: integer().notNull().references(() => users.id, { onDelete: 'cascade' }),
  notificationId: bigint({ mode: 'number' }).notNull().references(() => notifications.id, { onDelete: 'cascade' }),
  category: text().$type<NotifCategory>().notNull(),
  readAt: ts(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.notificationId] }),
  index('notification_receipts_unread_idx').on(t.userId, t.notificationId).where(sql`${t.readAt} is null`),
  index('notification_receipts_notification_idx').on(t.notificationId),
]);

/* ------------------------------------------------------------------ LMS integration (docs/LMS.md, @ecms/shared lms.ts) */
/**
 * The center's LMS connection (singleton, row id 1 inserted by migration 0006). Its own table, never center_settings:
 * GET /api/settings/center has no permission check. `secret_enc` = secret-box `v1.{kid}.{iv}.{tag}.{ct}` (AES-256-GCM,
 * AAD bound to the tenant DB name); the plain secret is never stored, logged or returned. `paused_reason` = an
 * LmsPausedReason while the center's LMS calls are paused (401 / 403).
 */
export const lmsSettings = pgTable('lms_settings', {
  id: smallint().primaryKey().default(1),
  enabled: boolean().notNull().default(false),
  environment: text().$type<LmsEnvironment>().notNull().default('test'),
  publicKey: text(),
  secretEnc: text(),
  secretUpdatedAt: ts(),
  instanceId: integer(),
  instanceName: text(),
  /** first month that syncs ('YYYY-MM-01') */
  syncFromMonth: day(),
  pausedReason: text(),
  pausedAt: ts(),
  lastTestAt: ts(),
  lastTestOk: boolean(),
  /** 'ok' or an LmsErrorCode */
  lastTestCode: text(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [
  check('lms_settings_singleton', sql`${t.id} = 1`),
  check('lms_settings_environment_chk', sql`${t.environment} in ('test', 'production')`),
  check('lms_settings_sync_from_chk', sql`extract(day from ${t.syncFromMonth}) = 1`),
]);

/**
 * (grade, month[, subject]) → LMS course + group, per (environment, instance) so test fixture ids never apply in
 * production. `lms_course_id` null = «بدون دورة» (explicitly no course). A subject row wins over the grade-wide row
 * (subject_id null). Names / meta are snapshots taken when saved.
 */
export const lmsCourseMap = pgTable('lms_course_map', {
  id: id(),
  gradeId: integer().notNull().references(() => grades.id, { onDelete: 'cascade' }),
  periodMonth: day().notNull(),
  subjectId: integer().references(() => subjects.id, { onDelete: 'cascade' }),
  environment: text().$type<LmsEnvironment>().notNull(),
  instanceId: integer().notNull(),
  lmsCourseId: integer(),
  lmsGroupId: integer(),
  courseName: text(),
  groupName: text(),
  courseMeta: jsonb().$type<LmsCourseMeta>(),
  ...std,
}, (t) => [
  uniqueIndex('lms_course_map_slot_uq').on(t.gradeId, t.periodMonth, t.environment, t.instanceId, sql`coalesce(${t.subjectId}, 0)`),
  check('lms_course_map_month_chk', sql`extract(day from ${t.periodMonth}) = 1`),
  check('lms_course_map_environment_chk', sql`${t.environment} in ('test', 'production')`),
  check('lms_course_map_group_chk', sql`${t.lmsGroupId} is null or ${t.lmsCourseId} is not null`),
]);

/**
 * A student's LMS account: the manual «رقم حساب المنصة» (always wins, never filled automatically) and the cached auto
 * match (valid only while auto_identifier / auto_environment / auto_instance_id still match). Outside `students` on
 * purpose: the engine exposes every students column and teachers can read students.
 */
export const lmsStudentAccounts = pgTable('lms_student_accounts', {
  studentId: integer().primaryKey().references(() => students.id, { onDelete: 'cascade' }),
  manualAccountNumber: text(),
  autoAccountNumber: text(),
  autoSource: text().$type<Exclude<LmsAccountSource, 'manual'>>(),
  autoIdentifier: text(),
  autoEnvironment: text().$type<LmsEnvironment>(),
  autoInstanceId: integer(),
  checkedAt: ts(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [
  check('lms_student_accounts_manual_chk', sql`${t.manualAccountNumber} ~ '^[0-9]{6,20}$'`),
  check('lms_student_accounts_source_chk', sql`${t.autoSource} in ('phone', 'guardian', 'nid')`),
]);

/**
 * One row per (student, month, environment, instance, slot_key) — the uniqueness that prevents double subscriptions
 * (slot_key = lmsSlotKey(): the mapping slot, never an installment / payment / plan / group / course id).
 * Reconcile owns `desired` and the sources; the worker owns the API columns (status, subscription, op_*, retry, lease)
 * and writes them only `WHERE lock_token = $token`. Write protocol: the intent (op, op_key, op_params, in_doubt) is
 * saved before every LMS call; an in-doubt row is resent with the same key (`ecms-{tenant}-{row}-{op_seq}`).
 */
export const lmsSubscriptions = pgTable('lms_subscriptions', {
  id: id(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  periodMonth: day().notNull(),
  environment: text().$type<LmsEnvironment>().notNull(),
  instanceId: integer().notNull(),
  slotKey: text().notNull(),
  gradeId: integer(),
  subjectId: integer(),
  /** lms_course_map.id the course was taken from (no FK: a cleared mapping leaves the row as it is) */
  mappingId: integer(),
  lmsCourseId: integer(),
  lmsGroupId: integer(),
  courseName: text(),
  lmsGroupName: text(),
  /** the month is settled: the row should be subscribed */
  desired: boolean().notNull().default(true),
  status: text().$type<LmsSyncStatus>().notNull().default('pending'),
  statusReason: text(),
  accountNumber: text(),
  accountSource: text().$type<LmsAccountSource>(),
  subscriptionId: bigint({ mode: 'number' }),
  subscriptionType: text().$type<LmsSubscriptionType>(),
  startDate: day(),
  endDate: day(),
  subscribedAt: ts(),
  /** a 409 named our own subscription and the row took it over */
  adopted: boolean().notNull().default(false),
  /**
   * fingerprint of the public key the subscription was created / adopted with (lmsKeyFingerprint, migration 0007):
   * remove / suspend / unsuspend never run with another developer account's keys (it could not manage it)
   */
  keyFp: text(),
  /* write protocol */
  opSeq: integer().notNull().default(0),
  op: text().$type<LmsOp>(),
  opKey: text(),
  opParams: jsonb().$type<Record<string, unknown>>(),
  inDoubt: boolean().notNull().default(false),
  doubtSince: ts(),
  /* retry */
  attempts: integer().notNull().default(0),
  nextAttemptAt: ts(),
  lastAttemptAt: ts(),
  /** last LMS result code ('200', '409', …) or a transport failure kind */
  lastCode: text(),
  lastError: text(),
  /* lease (a claimed row; no transaction is held during HTTP) */
  lockedUntil: ts(),
  lockToken: text(),
  /* sources (reconcile) */
  sourceGroupIds: integer().array().notNull().default(sql`'{}'::integer[]`),
  sourceInstallmentIds: integer().array().notNull().default(sql`'{}'::integer[]`),
  notifiedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  // also serves the student_id lookups and the students FK check (leading column)
  uniqueIndex('lms_subscriptions_slot_uq').on(t.studentId, t.periodMonth, t.environment, t.instanceId, t.slotKey),
  index('lms_subscriptions_due_idx').on(t.nextAttemptAt).where(sql`${t.nextAttemptAt} is not null`),
  index('lms_subscriptions_status_month_idx').on(t.status, t.periodMonth),
  index('lms_subscriptions_subscription_idx').on(t.subscriptionId).where(sql`${t.subscriptionId} is not null`),
  check('lms_subscriptions_month_chk', sql`extract(day from ${t.periodMonth}) = 1`),
  check('lms_subscriptions_environment_chk', sql`${t.environment} in ('test', 'production')`),
  check('lms_subscriptions_status_chk', sql`${t.status} in ('pending', 'no_mapping', 'no_account', 'ambiguous', 'active', 'removing', 'removed', 'suspended', 'conflict', 'failed', 'disabled')`),
  check('lms_subscriptions_op_chk', sql`${t.op} in ('create', 'suspend', 'unsuspend', 'remove')`),
  check('lms_subscriptions_account_source_chk', sql`${t.accountSource} in ('manual', 'phone', 'guardian', 'nid')`),
  check('lms_subscriptions_subscription_type_chk', sql`${t.subscriptionType} in ('fixed_duration', 'subscribe_duration')`),
]);

/**
 * Dirty set of (student, month) to reconcile. Filled by the installments triggers (migration 0006,
 * ecms_lms_enqueue()) on every money path, by mapping / account edits and by the daily safety pass. No FKs.
 */
export const lmsQueue = pgTable('lms_queue', {
  studentId: integer().notNull(),
  periodMonth: day().notNull(),
  dueAt: ts().notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.studentId, t.periodMonth] })]);

/** One row per LMS API call: no personal data (no identifiers, names or account payloads). Purged after 180 days. */
export const lmsEvents = pgTable('lms_events', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  /** lms_subscriptions.id (null for get_instances / get_catalog / lookups) */
  rowId: integer(),
  /** the LMS callname */
  op: text().notNull(),
  opKey: text(),
  /** LMS result.code; null on a transport failure */
  code: integer(),
  /** 'ok' | 'error' | 'transport' */
  outcome: text().notNull(),
  message: text(),
  ms: integer(),
  replayed: boolean().notNull().default(false),
  at: ts().notNull().defaultNow(),
}, (t) => [
  index('lms_events_at_idx').on(t.at),
  index('lms_events_row_idx').on(t.rowId).where(sql`${t.rowId} is not null`),
]);

/* ------------------------------------------------------------------ import & audit */
export const importTemplates = pgTable('import_templates', {
  id: id(),
  model: text().notNull(),
  name: text().notNull(),
  userId: integer(),
  headerSignature: text(),
  mapping: jsonb().notNull(),
  options: jsonb(),
  ...std,
}, (t) => [uniqueIndex('import_templates_model_name_uq').on(t.model, t.name)]);

export const importJobs = pgTable('import_jobs', {
  id: id(),
  model: text().notNull(),
  fileName: text(),
  rows: integer().notNull().default(0),
  created: integer().notNull().default(0),
  updated: integer().notNull().default(0),
  failed: integer().notNull().default(0),
  status: text().notNull().default('done'),
  userId: integer(),
  createdAt: ts().notNull().defaultNow(),
});

export const auditLog = pgTable('audit_log', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  at: ts().notNull().defaultNow(),
  userId: integer(),
  model: text().notNull(),
  recordId: integer(),
  action: text().notNull(),
  changes: jsonb(),
  importJobId: integer(),
  ip: text(),
}, (t) => [index('audit_log_model_record_idx').on(t.model, t.recordId), index('audit_log_at_idx').on(sql`${t.at} desc`)]);

/* ------------------------------------------------------------------ center website (Phase 3, tenant migration 0013) */
/*
 * docs/SAAS-DESIGN.md §2.4 / §6; contracts in @ecms/shared site/center-dto.ts and site/center-blocks.ts (p3-0). New
 * tables only. A5 (apps/api/src/cms/center/**) reads and writes them; ecms-site never does (it renders the platform
 * site_publications snapshot A5 builds from them).
 */
/** A JSON value as a SQL default (the shared defaults are the one source; single quotes doubled). */
const jsonDefault = (v: unknown) => sql.raw(`'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`);
const lJson = () => jsonb().$type<L>();
const emptyLJson = sql`'{"ar":"","en":""}'::jsonb`;
const SITE = DEFAULT_CENTER_SITE_SETTINGS;

/** The website's settings (singleton, inserted by 0013 with these defaults: the site OFF, fees hidden, English off). */
export const siteSettings = pgTable('site_settings', {
  id: smallint().primaryKey().default(1),
  enabled: boolean().notNull().default(false),
  themeKey: text().$type<SiteThemeKey>().notNull().default('signal'),
  /** the center's choice over the theme (primary, accent, radius, fontPair): checkCenterTheme passes */
  tokens: jsonb().$type<SiteThemeChoice>().notNull().default(jsonDefault(SITE.tokens)),
  langs: text().array().$type<Lang[]>().notNull().default(sql`'{ar}'::text[]`),
  header: jsonb().$type<CenterSiteHeader>().notNull().default(jsonDefault(SITE.header)),
  footer: jsonb().$type<CenterSiteFooter>().notNull().default(jsonDefault(SITE.footer)),
  contact: jsonb().$type<CenterSiteContact>().notNull().default(jsonDefault(SITE.contact)),
  social: jsonb().$type<CenterSiteSocial>().notNull().default(jsonDefault(SITE.social)),
  seoDefaults: jsonb().$type<CenterSiteSeoDefaults>().notNull().default(jsonDefault(SITE.seoDefaults)),
  /** a VERIFIED custom domain of this center, the only source of the canonical (tenant_domains.is_primary is never changed) */
  canonicalDomain: text(),
  /** the 404 / 503 pages' texts */
  notFoundText: lJson().notNull().default(jsonDefault(SITE.notFoundText)),
  unavailableText: lJson().notNull().default(jsonDefault(SITE.unavailableText)),
  showFees: boolean().notNull().default(false),
  showSeats: boolean().notNull().default(true),
  autoPublishGroups: boolean().notNull().default(false),
  poweredBy: boolean().notNull().default(true),
  draftRev: integer().notNull().default(1),
  /** the last site publish (settings + snapshot) */
  publishedAt: ts(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [
  check('site_settings_singleton', sql`${t.id} = 1`),
  check('site_settings_theme_chk', sql`${t.themeKey} in ('signal','academic','fresh','minimal')`),
  check('site_settings_langs_chk', sql`${t.langs} <@ array['ar','en']::text[] and 'ar' = any(${t.langs})`),
]);

/** The website's media library «مكتبة الوسائط» (files under FILES_DIR/t<tenantId>/…, served at /files/t<id>/…). */
export const siteMedia = pgTable('site_media', {
  id: id(),
  sha256: text().notNull().unique(),
  mime: text().$type<CmsMediaMime>().notNull(),
  width: integer().notNull(),
  height: integer().notNull(),
  /** the original's bytes */
  bytes: integer().notNull(),
  /** every stored file of the item (original, variants, OG crop): what counts against the quota (SUM over live rows) */
  totalBytes: integer().notNull().default(0),
  variants: jsonb().$type<CmsMediaVariant[]>().notNull().default(sql`'[]'::jsonb`),
  ogVariant: jsonb().$type<CmsMediaVariant>(),
  alt: lJson().notNull().default(emptyLJson),
  focal: jsonb().$type<{ x: number; y: number }>(),
  source: text().$type<CmsMediaSource>().notNull().default('upload'),
  createdBy: integer(),
  createdAt: ts().notNull().defaultNow(),
  deletedAt: ts(),
}, (t) => [
  check('site_media_mime_chk', sql`${t.mime} in ('image/png','image/jpeg','image/webp')`),
  check('site_media_source_chk', sql`${t.source} in ('upload','youtube_poster')`),
  check('site_media_bytes_chk', sql`${t.bytes} > 0 and ${t.totalBytes} >= 0`),
]);

/** The website's pages: fixed kinds (one live page each) and up to 20 custom pages under /p/<slug>. */
export const sitePages = pgTable('site_pages', {
  id: id(),
  kind: text().$type<CenterPageKind>().notNull(),
  /** '' for a fixed page; the /p/<slug> of a custom page (CENTER_SLUG_RE, ≤ 60) */
  slug: text().notNull().default(''),
  title: lJson().notNull(),
  nav: jsonb().$type<CmsPageNav>().notNull().default(sql`'{"header":false,"footer":false,"order":0}'::jsonb`),
  langs: text().array().$type<Lang[]>().notNull().default(sql`'{ar}'::text[]`),
  draft: jsonb().$type<CenterPageDoc>().notNull().default(sql`'{"sections":[],"seo":{"title":{"ar":"","en":""},"description":{"ar":"","en":""},"ogImageMediaId":null,"noindex":false}}'::jsonb`),
  draftRev: integer().notNull().default(1),
  draftUpdatedAt: ts().notNull().defaultNow(),
  draftUpdatedBy: integer(),
  publishedVersionId: integer(),
  status: text().$type<'draft' | 'published' | 'archived'>().notNull().default('draft'),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('site_pages_kind_chk', sql`${t.kind} in ('home','courses','teachers','schedule','about','contact','register','gallery','results','news','custom')`),
  check('site_pages_status_chk', sql`${t.status} in ('draft','published','archived')`),
  check('site_pages_slug_chk', sql`case when ${t.kind} = 'custom' then ${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(${t.slug}) <= 60 else ${t.slug} = '' end`),
  check('site_pages_draft_size_chk', sql`octet_length(${t.draft}::text) <= 262144`),
  /** one live page per fixed kind; custom slugs unique among live pages */
  uniqueIndex('site_pages_kind_uq').on(t.kind).where(sql`${t.kind} <> 'custom' and ${t.status} <> 'archived'`),
  uniqueIndex('site_pages_custom_slug_uq').on(t.slug).where(sql`${t.kind} = 'custom' and ${t.status} <> 'archived'`),
]);

/** Immutable published versions of a page (an UPDATE raises); the last 30 per page are kept. */
export const sitePageVersions = pgTable('site_page_versions', {
  id: id(),
  pageId: integer().notNull().references(() => sitePages.id, { onDelete: 'cascade' }),
  versionNo: integer().notNull(),
  /** the published {sections, seo} (+ the title at the time) */
  doc: jsonb().$type<CenterPageDoc & { title?: L }>().notNull(),
  publishedAt: ts().notNull().defaultNow(),
  publishedBy: integer(),
  note: text(),
}, (t) => [
  uniqueIndex('site_page_versions_page_no_uq').on(t.pageId, t.versionNo),
  check('site_page_versions_doc_size_chk', sql`octet_length(${t.doc}::text) <= 262144`),
]);

/** A teacher's public profile (/teachers/<slug>): never a phone, WhatsApp, share or note. */
export const teacherProfiles = pgTable('teacher_profiles', {
  teacherId: integer().primaryKey().references(() => teachers.id, { onDelete: 'cascade' }),
  visible: boolean().notNull().default(false),
  slug: text().notNull().unique(),
  displayName: lJson().notNull(),
  headline: lJson().notNull().default(emptyLJson),
  bioMd: lJson().notNull().default(emptyLJson),
  photoMediaId: integer().references(() => siteMedia.id, { onDelete: 'set null' }),
  /** the teacher agreed to the photo being published (stamped by the server) */
  photoConsentAt: ts(),
  photoConsentBy: integer(),
  qualifications: jsonb().$type<L[]>().notNull().default(sql`'[]'::jsonb`),
  yearsExperience: smallint(),
  sort: integer().notNull().default(0),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [
  check('teacher_profiles_slug_chk', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(${t.slug}) <= 60`),
  check('teacher_profiles_years_chk', sql`${t.yearsExperience} is null or (${t.yearsExperience} >= 0 and ${t.yearsExperience} <= 80)`),
]);

/** How a group shows as a public course (/courses/<slug>). */
export const groupPublic = pgTable('group_public', {
  groupId: integer().primaryKey().references(() => groups.id, { onDelete: 'cascade' }),
  visible: boolean().notNull().default(false),
  slug: text().notNull().unique(),
  title: lJson().notNull().default(emptyLJson),
  description: lJson().notNull().default(emptyLJson),
  coverMediaId: integer().references(() => siteMedia.id, { onDelete: 'set null' }),
  /** null = inherit site_settings.show_fees */
  showFee: boolean(),
  sort: integer().notNull().default(0),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [check('group_public_slug_chk', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(${t.slug}) <= 60`)]);

/**
 * «طلبات الالتحاق»: the website's inquiry / registration requests (engine model `site-inquiry`). grade / subject /
 * group / student / assignee are plain ids (no foreign keys: the hot students / groups tables are never locked by this
 * migration, and a request outlives a deleted group). Limits are counted here (ip_hash, phone). Purged 12 months after
 * closing (A5).
 */
export const siteInquiries = pgTable('site_inquiries', {
  id: id(),
  kind: text().$type<SiteInquiryKind>().notNull(),
  status: text().$type<SiteInquiryStatus>().notNull().default('new'),
  studentName: text().notNull(),
  guardianName: text(),
  phoneE164: text('phone_e164').notNull(),
  guardianPhoneE164: text('guardian_phone_e164'),
  gradeId: integer(),
  subjectId: integer(),
  groupId: integer(),
  message: text(),
  sourcePath: text(),
  utm: jsonb(),
  /** what the visitor agreed to, with the time and the text version */
  consent: jsonb().notNull(),
  /** HMAC of the client address with the day's salt (the hourly limit; never the address) */
  ipHash: text(),
  lang: text().$type<Lang>(),
  assignedTo: integer(),
  notes: text(),
  studentId: integer(),
  closedAt: ts(),
  searchText: text().generatedAlwaysAs(sql`ecms_norm(student_name || ' ' || coalesce(guardian_name,'') || ' ' || phone_e164 || ' ' || coalesce(guardian_phone_e164,''))`),
  ...std,
}, (t) => [
  check('site_inquiries_kind_chk', sql`${t.kind} in ('inquiry','registration')`),
  check('site_inquiries_status_chk', sql`${t.status} in ('new','contacted','enrolled','closed','spam')`),
  index('site_inquiries_status_idx').on(t.status, sql`${t.createdAt} desc`),
  index('site_inquiries_ip_idx').on(t.ipHash, sql`${t.createdAt} desc`),
  index('site_inquiries_phone_idx').on(t.phoneE164, sql`${t.createdAt} desc`),
]);

/* ------------------------------------------------------------------ the student and guardian portal (Phase 4, 0014_portal) */
/*
 * «بوابة الطلاب وأولياء الأمور» (docs/SAAS-DESIGN.md §7; contracts @ecms/shared portal.ts, p4-0). NEW TABLES ONLY. The
 * portal's OTP challenges are the PLATFORM's otp_challenges (purpose `portal_login`, this center's tenant_id): one code
 * path, the per-center daily budget counted there. Phones are E.164 Egyptian mobiles (PORTAL_PHONE_RE); a log never
 * holds one (portal_access_log: ids only; portal_auth_attempts: phone_hash / ip_hash HMACs).
 */
const PORTAL = DEFAULT_PORTAL_SETTINGS;
const PORTAL_PHONE_CHECK = "~ '^\\+201[0125][0-9]{8}$'";

/** The center's portal settings (singleton id = 1, inserted by the migration: the portal OFF). */
export const portalSettings = pgTable('portal_settings', {
  id: smallint().primaryKey().default(1),
  /** «تفعيل البوابة»: needs the processor notice accepted (portal_settings_notice_chk); the platform's availability comes first */
  enabled: boolean().notNull().default(PORTAL.enabled),
  /** students.guardian_phone signs in */
  allowGuardians: boolean().notNull().default(PORTAL.allowGuardians),
  /** students.phone (the student's own) signs in */
  allowStudents: boolean().notNull().default(PORTAL.allowStudents),
  allowedStatuses: text().array().$type<PortalStudentStatus[]>().notNull().default(sql`'{active}'::text[]`),
  /** the switchable sections (PORTAL_SECTIONS), all on */
  sections: jsonb().$type<PortalSections>().notNull().default(jsonDefault(PORTAL.sections)),
  /** «إظهار المستحقات والإيصالات»: the balance and the receipt links */
  showMoney: boolean().notNull().default(PORTAL.showMoney),
  /** SMS when WhatsApp cannot deliver (Odoo send_otp prefer whatsapp_first; off = whatsapp_only) */
  smsFallback: boolean().notNull().default(PORTAL.smsFallback),
  dailyOtpCap: integer().notNull().default(PORTAL.dailyOtpCap),
  /** the processor notice «إشعار معالجة البيانات» (PORTAL_PROCESSOR_NOTICE.version) the owner accepted, when, who */
  processorNoticeVersion: integer(),
  processorNoticeAcceptedAt: ts(),
  processorNoticeAcceptedBy: integer(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [
  check('portal_settings_singleton', sql`${t.id} = 1`),
  check('portal_settings_statuses_chk', sql`${t.allowedStatuses} <@ array['active','suspended','graduated','withdrawn']::text[] and cardinality(${t.allowedStatuses}) >= 1`),
  check('portal_settings_cap_chk', sql`${t.dailyOtpCap} between 0 and 5000`),
  check('portal_settings_notice_chk', sql`not ${t.enabled} or ${t.processorNoticeVersion} is not null`),
]);

/** A verified phone that signed in (created at its first successful login). `token_version` + 1 ends every session. */
export const portalIdentities = pgTable('portal_identities', {
  id: id(),
  phoneE164: text('phone_e164').notNull().unique(),
  status: text().$type<'active' | 'disabled'>().notNull().default('active'),
  tokenVersion: integer().notNull().default(0),
  /** PORTAL_PRIVACY_NOTICE.version accepted at login, and when */
  acceptedNoticeVersion: integer(),
  acceptedAt: ts(),
  lang: text().$type<Lang>(),
  lastLoginAt: ts(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('portal_identities_phone_chk', sql.raw(`"portal_identities"."phone_e164" ${PORTAL_PHONE_CHECK}`)),
  check('portal_identities_status_chk', sql`${t.status} in ('active','disabled')`),
  check('portal_identities_lang_chk', sql`${t.lang} is null or ${t.lang} in ('ar','en')`),
]);

/** Refresh tokens of the portal (the user_sessions shape + the device): one family per device, 60 days sliding. */
export const portalSessions = pgTable('portal_sessions', {
  id: id(),
  identityId: integer().notNull().references(() => portalIdentities.id, { onDelete: 'cascade' }),
  tokenHash: text().notNull().unique(),
  familyId: text().notNull(),
  expiresAt: ts().notNull(),
  revokedAt: ts(),
  /** «Chrome على Android» (from the user agent at login; ≤ 120 characters) */
  deviceLabel: text(),
  uaHash: text(),
  ipHash: text(),
  lastUsedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index('portal_sessions_family_idx').on(t.familyId),
  index('portal_sessions_identity_idx').on(t.identityId, t.revokedAt),
]);

/** Second guardians «رقم محمول إضافي» of a student (they see that student like its guardian phone). */
export const portalContacts = pgTable('portal_contacts', {
  id: id(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'cascade' }),
  phoneE164: text('phone_e164').notNull(),
  relation: text(),
  addedBy: integer(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('portal_contacts_student_phone_uq').on(t.studentId, t.phoneE164),
  index('portal_contacts_phone_idx').on(t.phoneE164),
  check('portal_contacts_phone_chk', sql.raw(`"portal_contacts"."phone_e164" ${PORTAL_PHONE_CHECK}`)),
]);

/** «منع الوصول»: this phone never sees this student, whatever links them. */
export const portalBlocks = pgTable('portal_blocks', {
  id: id(),
  phoneE164: text('phone_e164').notNull(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'cascade' }),
  reason: text(),
  blockedBy: integer(),
  blockedAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('portal_blocks_phone_student_uq').on(t.phoneE164, t.studentId),
  index('portal_blocks_student_idx').on(t.studentId),
]);

/** Staff-issued one-time login links (24 h; only the token's sha256). `student_id` = the page it was issued from (no FK). */
export const portalLoginLinks = pgTable('portal_login_links', {
  id: id(),
  tokenHash: text().notNull().unique(),
  phoneE164: text('phone_e164').notNull(),
  studentId: integer(),
  createdBy: integer(),
  createdAt: ts().notNull().defaultNow(),
  expiresAt: ts().notNull(),
  usedAt: ts(),
}, (t) => [
  index('portal_login_links_phone_idx').on(t.phoneE164, sql`${t.createdAt} desc`),
  check('portal_login_links_expiry_chk', sql`${t.expiresAt} > ${t.createdAt}`),
]);

/** Who viewed what (A7, one row per data call; never a phone or a query). Purged after 180 days (P1). */
export const portalAccessLog = pgTable('portal_access_log', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  identityId: integer().notNull().references(() => portalIdentities.id, { onDelete: 'cascade' }),
  studentId: integer(),
  routeKey: text().notNull(),
  at: ts().notNull().defaultNow(),
}, (t) => [
  index('portal_access_log_at_idx').on(t.at),
  index('portal_access_log_identity_idx').on(t.identityId, sql`${t.at} desc`),
  index('portal_access_log_student_idx').on(t.studentId, sql`${t.at} desc`),
]);

/**
 * Sign-in attempts counted in the DB (A6): failed OTP verifications and link redemptions per phone hash / ip hash —
 * the 10-failures-an-hour lock and the per-IP link limit survive restarts. HMACs only. Purged after 2 days (P1).
 */
export const portalAuthAttempts = pgTable('portal_auth_attempts', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  kind: text().$type<'otp_request' | 'otp_verify' | 'link'>().notNull(),
  phoneHash: text(),
  ipHash: text(),
  success: boolean().notNull(),
  at: ts().notNull().defaultNow(),
}, (t) => [
  check('portal_auth_attempts_kind_chk', sql`${t.kind} in ('otp_request','otp_verify','link')`),
  index('portal_auth_attempts_phone_idx').on(t.phoneHash, sql`${t.at} desc`),
  index('portal_auth_attempts_ip_idx').on(t.ipHash, sql`${t.at} desc`),
]);

/* ------------------------------------------------------------------ WhatsApp Business + the inbox (Phase 5, 0015_whatsapp) */
/*
 * «واتساب للأعمال» and «المحادثات» (docs/PHASE5-PLAN.md; contracts @ecms/shared whatsapp.ts / chat.ts, wa-0). NEW TABLES
 * plus reminder_log.wa_message_id and students_whatsapp_idx. The center's App Secret and the webhook route are the
 * PLATFORM's wa_routes (webhooks are authenticated before any center DB is touched); the token is sealed here
 * (secret-box, AAD `ecms:wa-token:<db>`). Phones are E.164 (any country: a guardian abroad may write in).
 */
const WA_PHONE_CHECK = "~ '^\\+[1-9][0-9]{6,14}$'";
const waIn = (col: string, values: readonly string[]) => sql.raw(`${col} in (${values.map((v) => `'${v}'`).join(',')})`);

/** The center's connection (singleton id = 1, inserted by the migration: OFF). */
export const waSettings = pgTable('wa_settings', {
  id: smallint().primaryKey().default(1),
  /** «تفعيل»: needs the processor notice, a sealed token and the phone (wa_settings_enabled_chk); the platform's availability comes first */
  enabled: boolean().notNull().default(false),
  phoneNumberId: text(),
  wabaId: text(),
  appId: text(),
  /** the System User token, sealed (secret-box v1.*, AAD `ecms:wa-token:<db>`); write-only */
  tokenEnc: text(),
  /** its last WA_LIMITS.tokenHintChars characters (WaSettingsDto.tokenHint) */
  tokenHint: text(),
  /** debug_token's expiry (null = never) */
  tokenExpiresAt: ts(),
  tokenUpdatedAt: ts(),
  /** the last successful test: display number, verified name, quality, messaging tier, Cloud API registration */
  displayPhone: text(),
  verifiedName: text(),
  quality: text().$type<WaQuality>(),
  tier: text(),
  registered: boolean(),
  otpEnabled: boolean().notNull().default(false),
  autoAbsence: boolean().notNull().default(false),
  autoAbsenceDelayMin: smallint().notNull().default(WA_LIMITS.autoDelayMin.absence),
  autoResults: boolean().notNull().default(false),
  autoResultsDelayMin: smallint().notNull().default(WA_LIMITS.autoDelayMin.results),
  autoExams: boolean().notNull().default(false),
  autoToStudents: boolean().notNull().default(false),
  chatEnabled: boolean().notNull().default(false),
  readReceipts: boolean().notNull().default(false),
  dailyCap: integer().notNull().default(WA_LIMITS.dailyCapDefault),
  /** WHATSAPP_PROCESSOR_NOTICE.version the OWNER accepted, when, who */
  noticeVersion: integer(),
  noticeAcceptedAt: ts(),
  noticeAcceptedBy: integer(),
  /** Meta refused the token / the account: every kind falls back to wa.me / the central OTP until a save or a passing test */
  pausedReason: text().$type<WaPauseReason>(),
  pausedAt: ts(),
  lastTestAt: ts(),
  lastTestOk: boolean(),
  /** 'ok' or a WaErrorCode */
  lastTestCode: text(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [
  check('wa_settings_singleton', sql`${t.id} = 1`),
  check('wa_settings_enabled_chk', sql`not ${t.enabled} or (${t.noticeVersion} is not null and ${t.tokenEnc} is not null and ${t.phoneNumberId} is not null)`),
  check('wa_settings_delays_chk', sql`${t.autoAbsenceDelayMin} between 0 and ${sql.raw(String(WA_LIMITS.autoDelayMaxMin))} and ${t.autoResultsDelayMin} between 0 and ${sql.raw(String(WA_LIMITS.autoDelayMaxMin))}`),
  check('wa_settings_cap_chk', sql`${t.dailyCap} between 0 and ${sql.raw(String(WA_LIMITS.dailyCapMax))}`),
  check('wa_settings_paused_chk', sql`${t.pausedReason} is null or ${waIn('"wa_settings"."paused_reason"', ['token_invalid', 'account_locked'])}`),
  check('wa_settings_quality_chk', sql`${t.quality} is null or ${waIn('"wa_settings"."quality"', ['GREEN', 'YELLOW', 'RED', 'UNKNOWN'])}`),
]);

/** The center's templates: one row per (name, language) submitted or to submit (the set's kinds × languages). */
export const waTemplates = pgTable('wa_templates', {
  id: id(),
  kind: text().$type<WaTemplateKind>().notNull(),
  language: text().$type<'ar' | 'en'>().notNull(),
  name: text().notNull(),
  setVersion: smallint().notNull(),
  category: text().$type<WaTemplateCategory>().notNull(),
  /** Meta's template id once submitted */
  metaId: text(),
  status: text().$type<WaTemplateStatus>().notNull().default('draft'),
  /** Meta's rejection reason */
  reason: text(),
  /** Meta moved it to another category (MARKETING is flagged) */
  categoryChangedTo: text().$type<WaTemplateCategory>(),
  /** the named parameters submitted (in order) */
  params: jsonb().$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  submittedAt: ts(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('wa_templates_name_lang_uq').on(t.name, t.language),
  index('wa_templates_kind_idx').on(t.kind, t.language, t.status),
  check('wa_templates_kind_chk', waIn('"wa_templates"."kind"', ['absence', 'due', 'result', 'result_student', 'exam', 'exam_student', 'portal_link', 'contact', 'otp'])),
  check('wa_templates_language_chk', sql`${t.language} in ('ar','en')`),
  check('wa_templates_status_chk', waIn('"wa_templates"."status"', ['draft', 'pending', 'approved', 'rejected', 'paused', 'disabled'])),
  check('wa_templates_category_chk', sql`${t.category} in ('UTILITY','AUTHENTICATION','MARKETING') and (${t.categoryChangedTo} is null or ${t.categoryChangedTo} in ('UTILITY','AUTHENTICATION','MARKETING'))`),
]);

/** One conversation per contact phone; every message with that number lives in it. Deleted 12 months after its last message. */
export const waConversations = pgTable('wa_conversations', {
  id: id(),
  phoneE164: text('phone_e164').notNull().unique(),
  /** Meta's wa_id of the contact (digits) */
  waId: text(),
  /** the contact's WhatsApp profile name, as Meta last sent it */
  profileName: text(),
  status: text().$type<'open' | 'closed'>().notNull().default('open'),
  /** a chat:reply holder (a plain users.id: no lock on users; C1 checks the assignee) */
  assignedTo: integer(),
  unread: integer().notNull().default(0),
  lastMessageAt: ts().notNull().defaultNow(),
  /** the 24-hour window runs from here */
  lastInboundAt: ts(),
  lastPreview: text(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index('wa_conversations_last_idx').on(sql`${t.lastMessageAt} desc`, sql`${t.id} desc`),
  index('wa_conversations_assigned_idx').on(t.assignedTo, sql`${t.lastMessageAt} desc`),
  index('wa_conversations_unread_idx').on(sql`${t.lastMessageAt} desc`).where(sql`${t.unread} > 0`),
  check('wa_conversations_phone_chk', sql.raw(`"wa_conversations"."phone_e164" ${WA_PHONE_CHECK}`)),
  check('wa_conversations_status_chk', sql`${t.status} in ('open','closed')`),
  check('wa_conversations_unread_chk', sql`${t.unread} >= 0`),
]);

/** A media object of a message (inbound: fetched from Meta into PRIVATE storage; outbound: uploaded by staff). */
export const waMedia = pgTable('wa_media', {
  id: id(),
  conversationId: integer().notNull().references(() => waConversations.id, { onDelete: 'cascade' }),
  direction: text().$type<'in' | 'out'>().notNull(),
  /** Meta's media id */
  metaMediaId: text(),
  /** the PRIVATE object key (core/storage privateMedia(): `t<tenantId>/wa/…`); null until stored */
  storageKey: text(),
  mime: text(),
  bytes: integer(),
  sha256: text(),
  filename: text(),
  status: text().$type<WaMediaStatus>().notNull().default('pending'),
  attempts: smallint().notNull().default(0),
  nextAttemptAt: ts(),
  error: text(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index('wa_media_conversation_idx').on(t.conversationId),
  index('wa_media_pending_idx').on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
  check('wa_media_direction_chk', sql`${t.direction} in ('in','out')`),
  check('wa_media_status_chk', waIn('"wa_media"."status"', ['pending', 'stored', 'failed', 'too_large', 'blocked'])),
  check('wa_media_bytes_chk', sql`${t.bytes} is null or ${t.bytes} >= 0`),
]);

/** Every message with a number: reminders, automatic sends, login links, chat replies and inbound. */
export const waMessages = pgTable('wa_messages', {
  id: id(),
  conversationId: integer().notNull().references(() => waConversations.id, { onDelete: 'cascade' }),
  /** Meta's message id (null until Meta accepted an outbound one) */
  wamid: text().unique(),
  direction: text().$type<'in' | 'out'>().notNull(),
  kind: text().$type<WaMessageKind>().notNull(),
  /** the text (text, caption, the rendered template) */
  body: text(),
  templateKind: text().$type<WaTemplateKind>(),
  templateName: text(),
  templateLanguage: text(),
  mediaId: integer().references(() => waMedia.id, { onDelete: 'set null' }),
  /** Meta's context.id: the message this one replies to */
  contextWamid: text(),
  /** location {lat, lng, name, address} / reaction {emoji, targetWamid} / an unsupported type's name */
  extra: jsonb().$type<Record<string, unknown>>(),
  status: text().$type<WaMessageStatus>().notNull().default('pending'),
  /** WA_STATUS_RANK[status]: a status only moves up (greatest()) */
  statusRank: smallint().notNull().default(0),
  statusAt: ts(),
  errorCode: integer(),
  errorTitle: text(),
  source: text().$type<WaMessageSource>().notNull(),
  /** the student it is about (a plain id: no lock on students) */
  studentId: integer(),
  /** ReminderRef / the automatic send's reference */
  ref: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  /** the wa_outbox row that sends it */
  outboxId: integer(),
  /** a chat send's per-click key (a retry never sends twice) */
  clientKey: text(),
  sentBy: integer(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index('wa_messages_conversation_idx').on(t.conversationId, sql`${t.id} desc`),
  uniqueIndex('wa_messages_client_key_uq').on(t.clientKey).where(sql`${t.clientKey} is not null`),
  index('wa_messages_outbox_idx').on(t.outboxId).where(sql`${t.outboxId} is not null`),
  /** 0016: deleting a wa_media row (retention, ON DELETE SET NULL) finds its messages without a scan */
  index('wa_messages_media_idx').on(t.mediaId).where(sql`${t.mediaId} is not null`),
  check('wa_messages_direction_chk', sql`${t.direction} in ('in','out')`),
  check('wa_messages_kind_chk', waIn('"wa_messages"."kind"', ['text', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'reaction', 'template', 'unsupported'])),
  check('wa_messages_status_chk', waIn('"wa_messages"."status"', ['received', 'pending', 'accepted', 'sent', 'delivered', 'read', 'failed'])),
  check('wa_messages_source_chk', waIn('"wa_messages"."source"', ['inbound', 'chat', 'reminder', 'auto', 'portal_link', 'system'])),
]);

/**
 * The send queue (the lms-worker pattern): the intent is written BEFORE the Meta call; SKIP LOCKED claims with a lease
 * and a lock token; an ambiguous answer → in_doubt (no blind retry; the status webhook's `o:<id>` resolves it, else
 * failed_unknown after WA_LIMITS.inDoubtResolveMin). Automatic sends are queued `ON CONFLICT (idem_key) DO NOTHING`.
 */
export const waOutbox = pgTable('wa_outbox', {
  id: id(),
  idemKey: text().notNull().unique(),
  /** what is sent: a template kind, or 'text' / 'media' / 'read' (a read receipt) */
  kind: text().notNull(),
  source: text().$type<WaMessageSource>().notNull(),
  phoneE164: text('phone_e164').notNull(),
  conversationId: integer().references(() => waConversations.id, { onDelete: 'cascade' }),
  /** the wa_messages row it fills */
  messageId: integer(),
  studentId: integer(),
  /** the Graph body; alt_payload = the template variant (window closed / 131047) */
  payload: jsonb().$type<Record<string, unknown>>().notNull(),
  altPayload: jsonb().$type<Record<string, unknown>>(),
  dueAt: ts().notNull().defaultNow(),
  status: text().$type<WaOutboxStatus>().notNull().default('queued'),
  attempts: smallint().notNull().default(0),
  leaseUntil: ts(),
  lockToken: text(),
  inDoubtAt: ts(),
  lastError: text(),
  sentAt: ts(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  index('wa_outbox_due_idx').on(t.dueAt).where(sql`${t.status} in ('queued','sending','in_doubt')`),
  index('wa_outbox_terminal_idx').on(t.updatedAt).where(sql`${t.status} in ('sent','failed','failed_unknown','cancelled','expired')`),
  /** 0016: deleting a conversation (retention, ON DELETE CASCADE) finds its outbox rows without a scan */
  index('wa_outbox_conversation_idx').on(t.conversationId).where(sql`${t.conversationId} is not null`),
  check('wa_outbox_status_chk', waIn('"wa_outbox"."status"', ['queued', 'sending', 'in_doubt', 'sent', 'failed', 'failed_unknown', 'cancelled', 'expired'])),
  check('wa_outbox_source_chk', waIn('"wa_outbox"."source"', ['inbound', 'chat', 'reminder', 'auto', 'portal_link', 'system'])),
  check('wa_outbox_attempts_chk', sql`${t.attempts} >= 0`),
]);

/** Raw webhook events, stored deduplicated before processing (the API answers 200 fast); deleted 7 days after processing. */
export const waWebhookEvents = pgTable('wa_webhook_events', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  bodySha256: text().notNull().unique(),
  payload: jsonb().notNull(),
  receivedAt: ts().notNull().defaultNow(),
  processedAt: ts(),
  attempts: smallint().notNull().default(0),
  error: text(),
}, (t) => [
  index('wa_webhook_events_pending_idx').on(t.receivedAt).where(sql`${t.processedAt} is null`),
  index('wa_webhook_events_processed_idx').on(t.processedAt).where(sql`${t.processedAt} is not null`),
]);

/** OTP sends through the center's number: the idempotency record written before the Meta call. NO code, NO phone. Kept 7 days. */
export const waOtpSends = pgTable('wa_otp_sends', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  /** `otp:<challengeId>:<send_count>` */
  idemKey: text().notNull().unique(),
  language: text().$type<'ar' | 'en'>().notNull(),
  wamid: text(),
  /** pending → accepted | refused (fell back to central with the same code) | failed */
  status: text().$type<'pending' | 'accepted' | 'refused' | 'failed'>().notNull().default('pending'),
  errorCode: integer(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index('wa_otp_sends_created_idx').on(t.createdAt),
  check('wa_otp_sends_status_chk', sql`${t.status} in ('pending','accepted','refused','failed')`),
  check('wa_otp_sends_language_chk', sql`${t.language} in ('ar','en')`),
]);

/** Numbers that stopped messages («إيقاف الرسائل لهذا الرقم», or the exact keywords «إيقاف» / STOP): reminders and automatic sends skip them. */
export const waOptouts = pgTable('wa_optouts', {
  phoneE164: text('phone_e164').primaryKey(),
  /** 'keyword' (the contact wrote it) or 'staff' */
  source: text().$type<'keyword' | 'staff'>().notNull(),
  optedOutBy: integer(),
  at: ts().notNull().defaultNow(),
}, (t) => [
  check('wa_optouts_phone_chk', sql.raw(`"wa_optouts"."phone_e164" ${WA_PHONE_CHECK}`)),
  check('wa_optouts_source_chk', sql`${t.source} in ('keyword','staff')`),
]);
