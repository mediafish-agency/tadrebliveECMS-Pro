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
  ATTEMPT_STATUSES, LRN_ACCESS_KINDS, LRN_MEDIA_FAILURES, LRN_MEDIA_KINDS, LRN_MEDIA_STATUSES, LRN_PLAY_CLIENTS, LRN_PLAY_END_REASONS,
  LRN_SECURITY_EVENT_KINDS, ALL_QUESTION_TYPES, LRN_ALL_LESSON_KINDS, type AttemptLayoutItem, type AttemptStatus, type LrnAccessKind, type LrnAccessScope, type LrnCourseSettings,
  type LrnCourseStatus, type LrnDoc, type LrnLessonKind, type LrnLessonStatus, type LrnMediaFailure, type LrnMediaKind, type LrnMediaStatus,
  type LrnPlayClient, type LrnPlayEndReason, type LrnProtection, type LrnQuestionChoice, type LrnQuizPool, type LrnRelease, type LrnSecurityEventKind,
  type LrnStudentSignIn, type LrnStudentStatus, type LrnVideoManifest, type LrnVisibility, type LrnWatermarkSettings, type AnyQuestionAnswer,
  type AnyQuestionResponse, type AnyQuestionType, type QuestionScoring, type LrnEmbed, type LrnQuestionPrompt, type QuestionStatus, type QuizSettings, type QuizStatus,
  DEVICE_REVOKE_REASONS, PORTAL_PUSH_KIND_LIST, type DeviceMode, type DeviceRevokeReason, type MobilePlatform, type PortalNotifParams,
  type PortalPushKind, type PortalPushPrefs, type TourState,
  INV_BARCODE_TYPES, INV_CASH_SALE_KINDS, INV_COUNT_STATES, INV_GRANT_STATES, INV_ITEM_KINDS, INV_MOVE_KINDS, INV_ORDER_CHANNELS, INV_ORDER_STATUSES,
  INV_PAY_MODES, type InvBarcodeType, type InvCashSaleKind, type InvCountState, type InvGrantState, type InvItemKind, type InvMoveKind,
  type InvOrderChannel, type InvOrderStatus, type InvPayMode,
  type CenterItemSeo,
  ACC_TYPES, TREASURY_KINDS, ACC_CATEGORIES, type AccBackfillStatus, type AccReconciliation, type AccCategory, type AccEntryKind, type AccKey, type AccPartyType, type AccType,
  type CashDocState, type ShiftState, type TreasuryKind, type VendorBillKind, type VendorDocState,
} from '@ecms/shared';
import { PC_LIMITS, PC_PROFILES, type OfflineOpState, type OfflineReason, type PcProfile } from '@ecms/shared';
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
  /**
   * «الصورة الشخصية» (0021; @ecms/shared people.ts, modules/users/avatar.service.ts): the 256 px WebP's public path
   * `/files/t<id>/u/<aa>/<hex64>-256.webp` (its 64 px twin beside it, `-64.webp`), a random name per upload; null = initials
   */
  avatarPath: text(),
  /**
   * The photo may show in the student / guardian portal (only while the user is linked to a teacher): given by the user,
   * or attested by an admin «بموافقة المدرس»; stamped by the server, cleared with the photo or an admin's new photo
   */
  avatarPortalConsentAt: ts(),
  avatarPortalConsentBy: integer(),
  ...std,
}, (t) => [
  uniqueIndex('users_phone_uq').on(t.phone).where(sql`${t.phone} is not null`),
  check('users_avatar_path_chk', sql`${t.avatarPath} is null or ${t.avatarPath} ~ '^/files/t[1-9][0-9]{0,9}/u/[0-9a-f]{2}/[0-9a-f]{64}-256\\.webp$'`),
  check('users_avatar_consent_chk', sql`${t.avatarPortalConsentAt} is null or ${t.avatarPath} is not null`),
]);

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
  /** Phase 8 (0018): `app` = a family of the «ECMS Pro» app (its device in staff_devices.family_id); every row before is `web` */
  client: text().$type<'web' | 'app'>().notNull().default('web'),
}, (t) => [index('user_sessions_family_idx').on(t.familyId), check('user_sessions_client_chk', sql`${t.client} in ('web','app')`)]);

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
  /**
   * «الجولة الإرشادية» (tenant migration 0025 user_tours; @ecms/shared tours.ts TourState): `{}` = the defaults (automatic
   * tours on). The migration gave accounts older than 30 days `{auto: false, invite: 'pending'}` (a row inserted for those
   * without one). Bounded by normalizeTourState (known ids only, at most 300).
   */
  tours: jsonb().$type<Partial<TourState>>().notNull().default({}),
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
  /** an offline receipt: what its paper said (`OFF-<device>-<seq>`) and its PC (docs/DESKTOP-OFFLINE-PLAN.md) */
  offlineNo: text(),
  deviceId: integer(),
  /** an offline receipt with no shift: the drawer its cash physically sits in, read when it posts (accounting/documents.ts); null = the shift's, or the method's treasury */
  drawerId: integer(),
  /** «الحسابات»: the cash shift a cash receipt was taken in (docs/ACCOUNTING.md §5); null = none (or not cash) */
  sessionId: integer().references((): AnyPgColumn => cashSessions.id, { onDelete: 'restrict' }),
  /** «الحسابات»: where a void's cash went, fixed at the void (the shift then open, its drawer; else the method's treasury) */
  voidSessionId: integer(),
  voidAccountId: integer(),
  ...std,
}, (t) => [
  index('payments_student_idx').on(t.studentId),
  index('payments_session_idx').on(t.sessionId).where(sql`${t.sessionId} is not null`),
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
  /** «الحسابات»: the cash shift a cash refund was paid out of */
  sessionId: integer().references((): AnyPgColumn => cashSessions.id, { onDelete: 'restrict' }),
  /** «الحسابات»: where a void's cash came back, fixed at the void */
  voidSessionId: integer(),
  voidAccountId: integer(),
  ...std,
}, (t) => [
  index('refunds_student_idx').on(t.studentId),
  index('refunds_session_idx').on(t.sessionId).where(sql`${t.sessionId} is not null`),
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
  /** the PC of an offline operation (docs/DESKTOP-OFFLINE-PLAN.md): filled by the operation's transaction (set_config), whoever writes the row */
  deviceId: integer().default(sql`nullif(current_setting('ecms.device_id', true), '')::integer`),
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
  /** SEO-B (0024): the teacher page's SEO title / description / noindex (@ecms/shared CenterItemSeo); null = none */
  seo: jsonb().$type<CenterItemSeo>(),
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
  /** SEO-B (0024): the course page's SEO title / description / noindex (@ecms/shared CenterItemSeo); null = none */
  seo: jsonb().$type<CenterItemSeo>(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [check('group_public_slug_chk', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(${t.slug}) <= 60`)]);

/**
 * SEO-B (0024) «تحويل الروابط القديمة»: a page, course or teacher whose public slug changed keeps its old address — the
 * API writes `from → to` (Arabic-site paths, `/p/<slug>`, `/courses/<slug>`, `/teachers/<slug>`) on the change,
 * collapsing chains (every `x → from` becomes `x → to`) and dropping a row whose old path is live again; the snapshot
 * publishes the newest CENTER_SEO_LIMITS.redirectsMax and ecms-site answers them with a 301 before its 404.
 */
export const siteRedirects = pgTable('site_redirects', {
  id: id(),
  fromPath: text().notNull().unique(),
  toPath: text().notNull(),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [
  check('site_redirects_path_chk', sql`${t.fromPath} ~ '^/(p|courses|teachers)/[a-z0-9]+(-[a-z0-9]+)*$' and ${t.toPath} ~ '^/(p|courses|teachers)/[a-z0-9]+(-[a-z0-9]+)*$' and length(${t.fromPath}) <= 80 and length(${t.toPath}) <= 80`),
  check('site_redirects_kind_chk', sql`split_part(${t.fromPath}, '/', 2) = split_part(${t.toPath}, '/', 2)`),
  check('site_redirects_loop_chk', sql`${t.fromPath} <> ${t.toPath}`),
]);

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

/**
 * A verified phone that signed in (created at its first successful login). `token_version` + 1 ends every session.
 * Phase 9 (0017, D4): or a center-issued student CODE (`kind = 'code'`: `phone_e164` null, `student_id` its student,
 * the PIN in lrn_student_pins) — the previous release resolves a null phone to no student (401 portal_no_access).
 */
export const portalIdentities = pgTable('portal_identities', {
  id: id(),
  phoneE164: text('phone_e164').unique(),
  /** Phase 9: `phone` (every row before 0017) or `code` */
  kind: text().$type<'phone' | 'code'>().notNull().default('phone'),
  /** Phase 9: a code identity's own student (null for phones); deleted with the student */
  studentId: integer().references(() => students.id, { onDelete: 'cascade' }),
  /** Phase 9: LEARNING_PRIVACY_NOTICE.version accepted, and when (§10.1) */
  learningNoticeVersion: integer(),
  learningNoticeAt: ts(),
  status: text().$type<'active' | 'disabled'>().notNull().default('active'),
  tokenVersion: integer().notNull().default(0),
  /** PORTAL_PRIVACY_NOTICE.version accepted at login, and when */
  acceptedNoticeVersion: integer(),
  acceptedAt: ts(),
  lang: text().$type<Lang>(),
  lastLoginAt: ts(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  /** Phase 8 (0018): the app's push preferences (PortalPushPrefs; `{}` = the defaults: @ecms/shared portalPushPrefs) */
  pushPrefs: jsonb().$type<Partial<PortalPushPrefs>>().notNull().default({}),
  /** «الجولة الإرشادية» (0023 user_tours): the portal tours' state (TourState; `{}` = automatic tours on) */
  tours: jsonb().$type<Partial<TourState>>().notNull().default({}),
}, (t) => [
  check('portal_identities_phone_chk', sql.raw(`"portal_identities"."phone_e164" is null or "portal_identities"."phone_e164" ${PORTAL_PHONE_CHECK}`)),
  check('portal_identities_kind_chk', sql`(${t.kind} = 'phone' and ${t.phoneE164} is not null and ${t.studentId} is null) or (${t.kind} = 'code' and ${t.phoneE164} is null and ${t.studentId} is not null)`),
  uniqueIndex('portal_identities_code_student_uq').on(t.studentId).where(sql`${t.kind} = 'code'`),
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
  /** Phase 9: `code_verify` = a student code + PIN sign-in (the code's HMAC in phone_hash, domain "code:") */
  kind: text().$type<'otp_request' | 'otp_verify' | 'link' | 'code_verify'>().notNull(),
  phoneHash: text(),
  ipHash: text(),
  success: boolean().notNull(),
  at: ts().notNull().defaultNow(),
  /** Phase 8 (0018): an app request's X-ECMS-Device HMAC (the per-device locks, §2.11); null for the web */
  deviceHash: text(),
}, (t) => [
  check('portal_auth_attempts_kind_chk', sql`${t.kind} in ('otp_request','otp_verify','link','code_verify')`),
  index('portal_auth_attempts_phone_idx').on(t.phoneHash, sql`${t.at} desc`),
  index('portal_auth_attempts_ip_idx').on(t.ipHash, sql`${t.at} desc`),
  index('portal_auth_attempts_device_idx').on(t.deviceHash, sql`${t.at} desc`).where(sql`${t.deviceHash} is not null`),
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

/* ------------------------------------------------------------------ «التعلّم», the native LMS (Phase 9, 0017_learning) */
/*
 * docs/PHASE9-LMS-PLAN.md §2.1–§2.2 (contracts @ecms/shared learning/**, p9-0). NEW TABLES `lrn_*` (the namespace
 * `learning`: `lms_*` is the external tadreb.live integration) plus the portal identity's code kind. Texts are `L` jsonb,
 * content documents LrnDoc jsonb (validated by the API, never HTML). `created_by` / `updated_by` / `*_by` are plain user
 * ids (the `std` convention: no foreign key to users). The access functions `ecms_course_access(student, on)` and
 * `ecms_course_learners(course, on)`, the immutability triggers and the trigram index on lrn_questions.search_text are in
 * the migration only (SQL; not modelled here). The previous release never reads a `lrn_*` table.
 */
const lrnIn = (col: string, values: readonly string[]) => sql.raw(`${col} in (${values.map((v) => `'${v}'`).join(',')})`);
/** int4multirange (PostgreSQL 14+): the seconds watched, as ranges; node-pg reads it as its text form `{[0,30),[60,90)}` */
const int4multirange = customType<{ data: string; driverData: string }>({ dataType: () => 'int4multirange' });
const lrnNow = sql`(now() at time zone 'Africa/Cairo')::date`;

/** The center's learning settings (singleton id = 1, inserted by the migration: OFF). */
export const lrnSettings = pgTable('lrn_settings', {
  id: smallint().primaryKey().default(1),
  /** «تفعيل التعلّم»: needs the owner's processor addendum (lrn_settings_notice_chk); the platform's availability and the open portal come first */
  enabled: boolean().notNull().default(false),
  studentSignIn: text().$type<LrnStudentSignIn>().notNull().default('phone_code'),
  guardiansCanStudy: boolean().notNull().default(false),
  allowedStatuses: text().array().$type<LrnStudentStatus[]>().notNull().default(sql`'{active}'::text[]`),
  deviceLimit: smallint().notNull().default(2),
  concurrentStreams: smallint().notNull().default(1),
  watermark: jsonb().$type<LrnWatermarkSettings>().notNull().default(jsonDefault({ fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18 })),
  keepSourceDays: smallint().notNull().default(30),
  nativeHls: boolean().notNull().default(true),
  resultsToExams: boolean().notNull().default(true),
  completionPct: smallint().notNull().default(90),
  /** Phase 9b (tenant 0019): «جودة 1080p» — the ladder adds 1080p (boards, handwriting); the owner's default is off (720p max) */
  video1080p: boolean('video_1080p').notNull().default(false),
  /** LEARNING_PROCESSOR_NOTICE.version the OWNER accepted, when, who */
  processorNoticeVersion: integer(),
  processorNoticeAcceptedAt: ts(),
  processorNoticeAcceptedBy: integer(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [
  check('lrn_settings_singleton', sql`${t.id} = 1`),
  check('lrn_settings_sign_in_chk', lrnIn('"lrn_settings"."student_sign_in"', ['off', 'phone', 'code', 'phone_code'])),
  check('lrn_settings_statuses_chk', sql`${t.allowedStatuses} <@ array['active','suspended','graduated','withdrawn']::text[] and cardinality(${t.allowedStatuses}) >= 1`),
  check('lrn_settings_devices_chk', sql`${t.deviceLimit} between 1 and 5`),
  check('lrn_settings_streams_chk', sql`${t.concurrentStreams} between 1 and 2`),
  check('lrn_settings_keep_chk', sql`${t.keepSourceDays} between 0 and 365`),
  check('lrn_settings_completion_chk', sql`${t.completionPct} between 50 and 100`),
  check('lrn_settings_notice_chk', sql`not ${t.enabled} or ${t.processorNoticeVersion} is not null`),
]);

/** «ملفات التعلّم»: videos (P2), PDFs and images. Quota: reserved at upload start, stored at completion (D10). */
export const lrnMedia = pgTable('lrn_media', {
  id: id(),
  kind: text().$type<LrnMediaKind>().notNull(),
  status: text().$type<LrnMediaStatus>().notNull().default('uploading'),
  title: text().notNull().default(''),
  mime: text(),
  ownerTeacherId: integer().references(() => teachers.id, { onDelete: 'set null' }),
  /** the source in the learning bucket (src/… or doc/…); never in a DTO */
  srcKey: text(),
  srcBytes: bigint({ mode: 'number' }),
  srcSha256: text(),
  /** the S3 multipart upload id while uploading */
  uploadId: text(),
  uploadExpiresAt: ts(),
  /** video sources: deleted by the daily pass after keep_source_days (R44) */
  srcDeleteAfter: ts(),
  reservedBytes: bigint({ mode: 'number' }).notNull().default(0),
  storedBytes: bigint({ mode: 'number' }).notNull().default(0),
  durationMs: integer(),
  width: integer(),
  height: integer(),
  /** video (P2): `lrn/v/<32 hex>/a<attempt>` (public-read, encrypted, unguessable) */
  cdnPrefix: text(),
  manifest: jsonb().$type<LrnVideoManifest>(),
  keyGroups: integer(),
  attempt: smallint().notNull().default(0),
  posterPath: text(),
  failure: text().$type<LrnMediaFailure>(),
  /** image: the original's sha256 (content-addressed like site_media) and its public variants */
  sha256: text(),
  variants: jsonb().$type<{ w: number; h?: number; path: string; bytes: number; sha256: string }[]>(),
  readyAt: ts(),
  deletedAt: ts(),
  ...std,
}, (t) => [
  check('lrn_media_kind_chk', lrnIn('"lrn_media"."kind"', LRN_MEDIA_KINDS)),
  check('lrn_media_status_chk', lrnIn('"lrn_media"."status"', LRN_MEDIA_STATUSES)),
  check('lrn_media_failure_chk', sql`${t.failure} is null or ${lrnIn('"lrn_media"."failure"', LRN_MEDIA_FAILURES)}`),
  check('lrn_media_bytes_chk', sql`${t.storedBytes} >= 0 and ${t.reservedBytes} >= 0`),
  uniqueIndex('lrn_media_cdn_prefix_uq').on(t.cdnPrefix),
  uniqueIndex('lrn_media_image_sha_uq').on(t.sha256).where(sql`${t.kind} = 'image' and ${t.deletedAt} is null`),
  index('lrn_media_status_idx').on(t.status),
  index('lrn_media_kind_idx').on(t.kind, t.deletedAt),
]);

/**
 * Phase 9b (tenant 0019): a video attempt's AES-128 content keys, one per 60-s group, SEALED (SecretBox, AAD
 * `ecms:lrn-key:{db}:{media}:{attempt}:{group}`); written by the worker's PUT /jobs/:id/keys BEFORE any segment upload;
 * never in a DTO, a log or an export (forbiddenLearnKeys bans `keySealed`).
 */
export const lrnMediaKeys = pgTable('lrn_media_keys', {
  mediaId: integer().notNull().references(() => lrnMedia.id, { onDelete: 'cascade' }),
  attempt: smallint().notNull(),
  groupNo: integer().notNull(),
  keySealed: text().notNull(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.mediaId, t.attempt, t.groupNo] }),
  check('lrn_media_keys_chk', sql`${t.attempt} >= 0 and ${t.groupNo} >= 0 and char_length(${t.keySealed}) <= 512`),
]);

/** «المقرر»: a course. teacher_id null = a center-wide course (learning:manage only). */
export const lrnCourses = pgTable('lrn_courses', {
  id: id(),
  slug: text().notNull().unique(),
  title: lJson().notNull(),
  summary: lJson().notNull().default(emptyLJson),
  description: jsonb().$type<LrnDoc>(),
  coverMediaId: integer().references(() => lrnMedia.id, { onDelete: 'set null' }),
  teacherId: integer().references(() => teachers.id, { onDelete: 'restrict' }),
  subjectId: integer().references(() => subjects.id, { onDelete: 'set null' }),
  gradeId: integer().references(() => grades.id, { onDelete: 'set null' }),
  status: text().$type<LrnCourseStatus>().notNull().default('draft'),
  visibility: text().$type<LrnVisibility>().notNull().default('portal'),
  settings: jsonb().$type<LrnCourseSettings>().notNull().default(jsonDefault({ sequential: false, completionPct: null, priceText: null })),
  sort: integer().notNull().default(0),
  publishedAt: ts(),
  rowVersion: integer().notNull().default(1),
  ...std,
}, (t) => [
  check('lrn_courses_slug_chk', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${t.slug}) <= 60`),
  check('lrn_courses_status_chk', lrnIn('"lrn_courses"."status"', ['draft', 'published', 'archived'])),
  check('lrn_courses_visibility_chk', lrnIn('"lrn_courses"."visibility"', ['public', 'portal', 'hidden'])),
  check('lrn_courses_texts_chk', sql`char_length(${t.title}->>'ar') <= 200 and char_length(coalesce(${t.title}->>'en','')) <= 200 and char_length(coalesce(${t.summary}->>'ar','')) <= 300 and char_length(coalesce(${t.summary}->>'en','')) <= 300`),
  index('lrn_courses_teacher_idx').on(t.teacherId),
  index('lrn_courses_status_idx').on(t.status, t.sort),
]);

/** «الوحدة» */
export const lrnUnits = pgTable('lrn_units', {
  id: id(),
  courseId: integer().notNull().references(() => lrnCourses.id, { onDelete: 'cascade' }),
  title: lJson().notNull(),
  sort: integer().notNull().default(0),
  release: jsonb().$type<LrnRelease>().notNull().default(jsonDefault({ type: 'now' })),
  ...std,
}, (t) => [index('lrn_units_course_idx').on(t.courseId, t.sort)]);

/** «بنك الأسئلة»: a teacher's bank (`shared`: other teachers may draw from it). */
export const lrnBanks = pgTable('lrn_banks', {
  id: id(),
  title: lJson().notNull(),
  teacherId: integer().references(() => teachers.id, { onDelete: 'set null' }),
  subjectId: integer().references(() => subjects.id, { onDelete: 'set null' }),
  gradeId: integer().references(() => grades.id, { onDelete: 'set null' }),
  shared: boolean().notNull().default(false),
  archivedAt: ts(),
  ...std,
}, (t) => [index('lrn_banks_teacher_idx').on(t.teacherId)]);

/** A question: a stable id; every edit is a new immutable version (current_version_id → the latest, deferred FK). */
export const lrnQuestions = pgTable('lrn_questions', {
  id: id(),
  bankId: integer().notNull().references(() => lrnBanks.id, { onDelete: 'restrict' }),
  currentVersionId: integer(),
  /** every AnyQuestionType (tenant 0019 widened the check; L-T switched the type) */
  type: text().$type<AnyQuestionType>().notNull(),
  gradeId: integer().references(() => grades.id, { onDelete: 'set null' }),
  subjectId: integer().references(() => subjects.id, { onDelete: 'set null' }),
  unitLabel: text(),
  lessonLabel: text(),
  tags: text().array().notNull().default(sql`'{}'::text[]`),
  difficulty: smallint(),
  status: text().$type<QuestionStatus>().notNull().default('draft'),
  /** the normalized Arabic of the stem and choices (eg/arabic.ts), formulas' LaTeX kept */
  searchText: text().notNull().default(''),
  /** the bank's teacher (the record rule) */
  teacherId: integer(),
  ...std,
}, (t) => [
  check('lrn_questions_type_chk', lrnIn('"lrn_questions"."type"', ALL_QUESTION_TYPES)),
  check('lrn_questions_status_chk', lrnIn('"lrn_questions"."status"', ['draft', 'active', 'retired'])),
  check('lrn_questions_difficulty_chk', sql`${t.difficulty} is null or ${t.difficulty} between 1 and 5`),
  check('lrn_questions_labels_chk', sql`char_length(coalesce(${t.unitLabel},'')) <= 120 and char_length(coalesce(${t.lessonLabel},'')) <= 120 and cardinality(${t.tags}) <= 20`),
  index('lrn_questions_bank_idx').on(t.bankId, t.status),
  index('lrn_questions_tags_idx').using('gin', t.tags),
]);

/** One immutable version of a question (trigger lrn_qv_immutable). Choice ids are stable across versions (regrade). */
export const lrnQuestionVersions = pgTable('lrn_question_versions', {
  id: id(),
  questionId: integer().notNull().references(() => lrnQuestions.id, { onDelete: 'cascade' }),
  versionNo: integer().notNull(),
  stem: jsonb().$type<LrnDoc>().notNull(),
  choices: jsonb().$type<LrnQuestionChoice[]>().notNull().default(sql`'[]'::jsonb`),
  /** Phase 9b (tenant 0019): matching's prompts `[{id: 'p1', doc}]` (≤ 10); null for every other type */
  prompts: jsonb().$type<LrnQuestionPrompt[]>(),
  answer: jsonb().$type<AnyQuestionAnswer>().notNull(),
  explanation: jsonb().$type<LrnDoc>(),
  points: numeric({ precision: 6, scale: 2, mode: 'number' }).notNull().default(1),
  scoring: jsonb().$type<QuestionScoring>().notNull().default(jsonDefault({ mode: 'all_or_nothing' })),
  /** sha256 of the canonical JSON (duplicates, «لم يتغير شيء») */
  hash: text().notNull(),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [
  uniqueIndex('lrn_question_versions_no_uq').on(t.questionId, t.versionNo),
  check('lrn_question_versions_points_chk', sql`${t.points} > 0 and ${t.points} <= 100`),
  check('lrn_question_versions_prompts_chk', sql`${t.prompts} is null or (jsonb_typeof(${t.prompts}) = 'array' and jsonb_array_length(${t.prompts}) <= 10)`),
]);

/**
 * Phase 9b (tenant 0019; L-D): an annotated diagram — a stable id; every save is a new IMMUTABLE version (trigger
 * lrn_dv_immutable) holding the spec (@ecms/shared learning/diagram.ts) and its server-rendered SVG (an lrn_media
 * image, mime image/svg+xml) + the browser's PNG copy. Documents reference (diagramId, version).
 */
export const lrnDiagrams = pgTable('lrn_diagrams', {
  id: id(),
  title: text().notNull().default(''),
  ownerTeacherId: integer().references(() => teachers.id, { onDelete: 'set null' }),
  currentVersion: integer().notNull().default(1),
  archivedAt: ts(),
  ...std,
}, (t) => [
  check('lrn_diagrams_title_chk', sql`char_length(${t.title}) <= 200`),
  index('lrn_diagrams_owner_idx').on(t.ownerTeacherId),
]);

export const lrnDiagramVersions = pgTable('lrn_diagram_versions', {
  id: id(),
  diagramId: integer().notNull().references(() => lrnDiagrams.id, { onDelete: 'cascade' }),
  versionNo: integer().notNull(),
  spec: jsonb().notNull(),
  svgMediaId: integer().notNull().references(() => lrnMedia.id, { onDelete: 'restrict' }),
  pngMediaId: integer().references(() => lrnMedia.id, { onDelete: 'restrict' }),
  /** sha256 of the canonical spec */
  hash: text().notNull(),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [
  uniqueIndex('lrn_diagram_versions_no_uq').on(t.diagramId, t.versionNo),
  check('lrn_diagram_versions_spec_chk', sql`jsonb_typeof(${t.spec}) = 'object' and octet_length(${t.spec}::text) <= 65536`),
  index('lrn_diagram_versions_svg_idx').on(t.svgMediaId),
  index('lrn_diagram_versions_png_idx').on(t.pngMediaId),
]);

/** «الاختبار الإلكتروني». teacher_id null = center-wide (learning:manage). publication_id = the live publication. */
export const lrnQuizzes = pgTable('lrn_quizzes', {
  id: id(),
  courseId: integer().references(() => lrnCourses.id, { onDelete: 'set null' }),
  teacherId: integer().references(() => teachers.id, { onDelete: 'set null' }),
  title: lJson().notNull(),
  instructions: jsonb().$type<LrnDoc>(),
  status: text().$type<QuizStatus>().notNull().default('draft'),
  settings: jsonb().$type<Partial<QuizSettings>>().notNull().default(sql`'{}'::jsonb`),
  publicationId: integer().references((): AnyPgColumn => lrnQuizPublications.id, { onDelete: 'set null' }),
  rowVersion: integer().notNull().default(1),
  ...std,
}, (t) => [
  check('lrn_quizzes_status_chk', lrnIn('"lrn_quizzes"."status"', ['draft', 'published', 'closed', 'archived'])),
  index('lrn_quizzes_course_idx').on(t.courseId),
  index('lrn_quizzes_teacher_idx').on(t.teacherId),
]);

/** A quiz's items: a fixed question (pinned to its current version at publish) or a pool. */
export const lrnQuizItems = pgTable('lrn_quiz_items', {
  id: id(),
  quizId: integer().notNull().references(() => lrnQuizzes.id, { onDelete: 'cascade' }),
  sort: integer().notNull().default(0),
  kind: text().$type<'question' | 'pool'>().notNull(),
  questionId: integer().references(() => lrnQuestions.id, { onDelete: 'restrict' }),
  pool: jsonb().$type<LrnQuizPool>(),
  /** the item's points (null = the version's) */
  points: numeric({ precision: 6, scale: 2, mode: 'number' }),
}, (t) => [
  check('lrn_quiz_items_kind_chk', sql`(${t.kind} = 'question' and ${t.questionId} is not null and ${t.pool} is null) or (${t.kind} = 'pool' and ${t.questionId} is null and ${t.pool} is not null and jsonb_typeof(${t.pool}->'count') = 'number' and (${t.pool}->>'count')::numeric between 1 and 100)`),
  check('lrn_quiz_items_points_chk', sql`${t.points} is null or (${t.points} > 0 and ${t.points} <= 100)`),
  index('lrn_quiz_items_quiz_idx').on(t.quizId, t.sort),
]);

/** A frozen publication of a quiz (immutable, trigger lrn_qp_immutable): items → version ids, pools → candidate version ids. */
export const lrnQuizPublications = pgTable('lrn_quiz_publications', {
  id: id(),
  quizId: integer().notNull().references(() => lrnQuizzes.id, { onDelete: 'cascade' }),
  versionNo: integer().notNull(),
  items: jsonb().$type<({ kind: 'question'; qv: number; points: number } | { kind: 'pool'; candidates: number[]; count: number; points: number | null })[]>().notNull(),
  totalPoints: numeric({ precision: 7, scale: 2, mode: 'number' }).notNull(),
  settings: jsonb().$type<QuizSettings>().notNull(),
  publishedAt: ts().notNull().defaultNow(),
  publishedBy: integer(),
}, (t) => [uniqueIndex('lrn_quiz_publications_no_uq').on(t.quizId, t.versionNo)]);

/** «الدرس». Kind-specific columns; the presence checks hold once published (a draft video lesson waits for its upload). */
export const lrnLessons = pgTable('lrn_lessons', {
  id: id(),
  /** denormalized for the scope checks */
  courseId: integer().notNull().references(() => lrnCourses.id, { onDelete: 'cascade' }),
  unitId: integer().notNull().references(() => lrnUnits.id, { onDelete: 'cascade' }),
  kind: text().$type<LrnLessonKind>().notNull(),
  title: lJson().notNull(),
  /** a text lesson's body, or another kind's notes (LrnDoc ≤ 64 KB) */
  body: jsonb().$type<LrnDoc>(),
  mediaId: integer().references(() => lrnMedia.id, { onDelete: 'restrict' }),
  youtubeId: text(),
  /**
   * Phase 9b (tenant 0019): the frame of an `embed` lesson (any platform but YouTube) or a `youtube` lesson's start /
   * title — ONLY parseLrnEmbed()'s output (@ecms/shared learning/embed.ts), never HTML; null for the other kinds
   */
  embed: jsonb().$type<LrnEmbed>(),
  quizId: integer().references(() => lrnQuizzes.id, { onDelete: 'restrict' }),
  durationSec: integer(),
  freePreview: boolean().notNull().default(false),
  protection: text().$type<LrnProtection>().notNull().default('standard'),
  allowDownload: boolean().notNull().default(false),
  maxViews: smallint(),
  release: jsonb().$type<LrnRelease>().notNull().default(jsonDefault({ type: 'now' })),
  lessonNo: smallint(),
  status: text().$type<LrnLessonStatus>().notNull().default('draft'),
  sort: integer().notNull().default(0),
  rowVersion: integer().notNull().default(1),
  ...std,
}, (t) => [
  check('lrn_lessons_kind_chk', lrnIn('"lrn_lessons"."kind"', LRN_ALL_LESSON_KINDS)),
  check('lrn_lessons_status_chk', lrnIn('"lrn_lessons"."status"', ['draft', 'published'])),
  check('lrn_lessons_youtube_chk', sql`${t.youtubeId} is null or ${t.youtubeId} ~ '^[A-Za-z0-9_-]{11}$'`),
  check('lrn_lessons_published_chk', sql`${t.status} <> 'published' or ((${t.kind} not in ('video','pdf') or ${t.mediaId} is not null) and (${t.kind} <> 'youtube' or ${t.youtubeId} is not null) and (${t.kind} <> 'quiz' or ${t.quizId} is not null) and (${t.kind} <> 'embed' or ${t.embed} is not null))`),
  check('lrn_lessons_embed_chk', sql`${t.embed} is null or (${t.kind} in ('youtube','embed') and jsonb_typeof(${t.embed}) = 'object' and octet_length(${t.embed}::text) <= 4096 and coalesce(${t.embed}->>'src', '') ~ '^https://[^[:space:]"<>]+$' and coalesce(${t.embed}->>'provider', '') ~ '^[a-z]{2,20}$' and (${t.kind} <> 'youtube' or ${t.embed}->>'provider' = 'youtube') and (${t.kind} <> 'embed' or ${t.embed}->>'provider' <> 'youtube'))`),
  check('lrn_lessons_protection_chk', lrnIn('"lrn_lessons"."protection"', ['standard', 'app_only'])),
  check('lrn_lessons_preview_chk', sql`not ${t.freePreview} or ${t.kind} in ('youtube','embed','text')`),
  check('lrn_lessons_views_chk', sql`${t.maxViews} is null or ${t.maxViews} between 1 and 50`),
  check('lrn_lessons_no_chk', sql`${t.lessonNo} is null or ${t.lessonNo} > 0`),
  index('lrn_lessons_unit_idx').on(t.unitId, t.sort),
  index('lrn_lessons_course_idx').on(t.courseId),
  index('lrn_lessons_media_idx').on(t.mediaId),
]);

/** Access rules of a course (or one unit): §3.1. Per-kind column checks; money kinds are canSeeBalances only (the API). */
export const lrnAccessRules = pgTable('lrn_access_rules', {
  id: id(),
  courseId: integer().notNull().references(() => lrnCourses.id, { onDelete: 'cascade' }),
  /** null = the whole course */
  unitId: integer().references(() => lrnUnits.id, { onDelete: 'cascade' }),
  kind: text().$type<LrnAccessKind>().notNull(),
  scope: text().$type<LrnAccessScope>(),
  groupId: integer().references(() => groups.id, { onDelete: 'cascade' }),
  teacherId: integer().references(() => teachers.id, { onDelete: 'cascade' }),
  subjectId: integer().references(() => subjects.id, { onDelete: 'cascade' }),
  gradeId: integer().references(() => grades.id, { onDelete: 'cascade' }),
  periodMonth: day(),
  startsOn: day(),
  endsOn: day(),
  active: boolean().notNull().default(true),
  ...std,
}, (t) => [
  check('lrn_access_rules_kind_chk', lrnIn('"lrn_access_rules"."kind"', LRN_ACCESS_KINDS)),
  check('lrn_access_rules_scope_chk', sql`(${t.kind} in ('paid_month','paid_full')) = (${t.scope} is not null) and (${t.scope} is null or ${lrnIn('"lrn_access_rules"."scope"', ['group', 'family', 'grade'])})`),
  check('lrn_access_rules_columns_chk', sql`case
    when ${t.kind} = 'group' or ${t.scope} = 'group' then ${t.groupId} is not null
    when ${t.kind} = 'group_family' or ${t.scope} = 'family' then ${t.teacherId} is not null and ${t.subjectId} is not null and ${t.gradeId} is not null
    when ${t.kind} = 'grade' or ${t.scope} = 'grade' then ${t.gradeId} is not null
    else true end`),
  check('lrn_access_rules_month_chk', sql`(${t.kind} = 'paid_month') = (${t.periodMonth} is not null) and (${t.periodMonth} is null or ${t.periodMonth} = date_trunc('month', ${t.periodMonth})::date)`),
  check('lrn_access_rules_dates_chk', sql`${t.endsOn} is null or ${t.startsOn} is null or ${t.endsOn} >= ${t.startsOn}`),
  index('lrn_access_rules_course_idx').on(t.courseId),
  index('lrn_access_rules_group_idx').on(t.groupId),
  index('lrn_access_rules_kind_idx').on(t.kind),
]);

/** «إتاحة يدوية»: one student, one course (or unit), inside its dates, until revoked. */
export const lrnGrants = pgTable('lrn_grants', {
  id: id(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'cascade' }),
  courseId: integer().notNull().references(() => lrnCourses.id, { onDelete: 'cascade' }),
  unitId: integer().references(() => lrnUnits.id, { onDelete: 'cascade' }),
  startsOn: day().notNull().default(lrnNow),
  endsOn: day(),
  reason: text(),
  grantedBy: integer(),
  grantedAt: ts().notNull().defaultNow(),
  revokedAt: ts(),
  revokedBy: integer(),
}, (t) => [
  check('lrn_grants_reason_chk', sql`char_length(coalesce(${t.reason},'')) <= 200`),
  check('lrn_grants_dates_chk', sql`${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn}`),
  index('lrn_grants_student_idx').on(t.studentId).where(sql`${t.revokedAt} is null`),
  index('lrn_grants_course_idx').on(t.courseId),
]);

/** A student's progress in a lesson (coalesced writes; `watched` merged with multirange union). */
export const lrnProgress = pgTable('lrn_progress', {
  studentId: integer().notNull().references(() => students.id, { onDelete: 'cascade' }),
  lessonId: integer().notNull().references(() => lrnLessons.id, { onDelete: 'cascade' }),
  courseId: integer().notNull().references(() => lrnCourses.id, { onDelete: 'cascade' }),
  status: text().$type<'started' | 'completed'>().notNull().default('started'),
  positionSec: integer().notNull().default(0),
  watched: int4multirange().notNull().default(sql`'{}'::int4multirange`),
  watchedSec: integer().notNull().default(0),
  views: numeric({ precision: 5, scale: 2, mode: 'number' }).notNull().default(0),
  firstAt: ts().notNull().defaultNow(),
  lastAt: ts().notNull().defaultNow(),
  completedAt: ts(),
}, (t) => [
  primaryKey({ columns: [t.studentId, t.lessonId] }),
  check('lrn_progress_status_chk', sql`${t.status} in ('started','completed')`),
  index('lrn_progress_course_idx').on(t.courseId, t.studentId),
]);

/** A learning device (P2): web = a portal refresh family, app = Phase 8's portal_devices row (only their sha256). */
export const lrnDevices = pgTable('lrn_devices', {
  id: id(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'cascade' }),
  kind: text().$type<'web' | 'app'>().notNull(),
  refHash: text().notNull(),
  label: text(),
  firstSeen: ts().notNull().defaultNow(),
  lastSeen: ts().notNull().defaultNow(),
  releasedAt: ts(),
  releasedBy: integer(),
}, (t) => [
  check('lrn_devices_kind_chk', sql`${t.kind} in ('web','app')`),
  uniqueIndex('lrn_devices_ref_uq').on(t.studentId, t.kind, t.refHash),
  index('lrn_devices_live_idx').on(t.studentId).where(sql`${t.releasedAt} is null`),
]);

/** Playback sessions (P2; mirrored from memory at start, end and every 60 s). Purged after 90 days (R40). */
export const lrnPlaySessions = pgTable('lrn_play_sessions', {
  id: uuid().primaryKey(),
  /** null = a staff preview */
  studentId: integer().references(() => students.id, { onDelete: 'cascade' }),
  identityId: integer().references(() => portalIdentities.id, { onDelete: 'set null' }),
  staffUserId: integer(),
  lessonId: integer(),
  mediaId: integer(),
  deviceId: integer().references(() => lrnDevices.id, { onDelete: 'set null' }),
  client: text().$type<LrnPlayClient>().notNull(),
  startedAt: ts().notNull().defaultNow(),
  lastBeatAt: ts(),
  endedAt: ts(),
  endReason: text().$type<LrnPlayEndReason>(),
  ipHash: text(),
  uaHash: text(),
  keyGroupsFetched: integer().notNull().default(0),
  flags: jsonb().$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
  /** the 6-character code the watermark shows (staff search a leaked recording by it) */
  wmCode: text(),
  /** Phase 9b (tenant 0019): the player's reported bytes and the highest rendition bandwidth served (bits/s) — the egress estimate (§12.4) */
  bytes: bigint({ mode: 'number' }).notNull().default(0),
  maxBandwidth: integer(),
}, (t) => [
  check('lrn_play_sessions_client_chk', lrnIn('"lrn_play_sessions"."client"', LRN_PLAY_CLIENTS)),
  check('lrn_play_sessions_end_chk', sql`${t.endReason} is null or ${lrnIn('"lrn_play_sessions"."end_reason"', LRN_PLAY_END_REASONS)}`),
  index('lrn_play_sessions_student_idx').on(t.studentId, sql`${t.startedAt} desc`),
  index('lrn_play_sessions_started_idx').on(t.startedAt),
  index('lrn_play_sessions_wm_idx').on(t.wmCode),
]);

/** Protection events (P2): ids and counts only (≤ 1 KB). Purged after 180 days (R41). */
export const lrnSecurityEvents = pgTable('lrn_security_events', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  studentId: integer().references(() => students.id, { onDelete: 'cascade' }),
  sessionId: uuid(),
  kind: text().$type<LrnSecurityEventKind>().notNull(),
  detail: jsonb().$type<Record<string, number | string | boolean>>().notNull().default(sql`'{}'::jsonb`),
  at: ts().notNull().defaultNow(),
}, (t) => [
  check('lrn_security_events_kind_chk', lrnIn('"lrn_security_events"."kind"', LRN_SECURITY_EVENT_KINDS)),
  check('lrn_security_events_detail_chk', sql`octet_length(${t.detail}::text) <= 1024`),
  index('lrn_security_events_at_idx').on(sql`${t.at} desc`),
  index('lrn_security_events_student_idx').on(t.studentId, sql`${t.at} desc`),
]);

/** A code identity's PIN (scrypt, auth/password.ts): «بيانات الدخول إلى التعلّم». */
export const lrnStudentPins = pgTable('lrn_student_pins', {
  studentId: integer().primaryKey().references(() => students.id, { onDelete: 'cascade' }),
  pinHash: text().notNull(),
  status: text().$type<'active' | 'disabled'>().notNull().default('active'),
  issuedBy: integer(),
  issuedAt: ts().notNull().defaultNow(),
  lastUsedAt: ts(),
  failedCount: smallint().notNull().default(0),
  lockedUntil: ts(),
}, (t) => [check('lrn_student_pins_status_chk', sql`${t.status} in ('active','disabled')`)]);

/** «المحاولة»: one student's attempt at a publication (its layout stored at start). */
export const lrnAttempts = pgTable('lrn_attempts', {
  id: id(),
  quizId: integer().notNull().references(() => lrnQuizzes.id, { onDelete: 'restrict' }),
  publicationId: integer().notNull().references(() => lrnQuizPublications.id, { onDelete: 'restrict' }),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  identityId: integer().references(() => portalIdentities.id, { onDelete: 'set null' }),
  attemptNo: smallint().notNull(),
  seed: integer().notNull(),
  layout: jsonb().$type<AttemptLayoutItem[]>().notNull(),
  /** one-per-page: the current item (0-based) */
  cursor: smallint().notNull().default(0),
  startedAt: ts().notNull().defaultNow(),
  deadlineAt: ts(),
  submittedAt: ts(),
  status: text().$type<AttemptStatus>().notNull().default('in_progress'),
  score: numeric({ precision: 7, scale: 2, mode: 'number' }),
  maxScore: numeric({ precision: 7, scale: 2, mode: 'number' }),
  needsGrading: boolean().notNull().default(false),
  flags: jsonb().$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
  gradedBy: integer(),
  gradedAt: ts(),
  regradedAt: ts(),
  voidReason: text(),
}, (t) => [
  check('lrn_attempts_status_chk', lrnIn('"lrn_attempts"."status"', ATTEMPT_STATUSES)),
  uniqueIndex('lrn_attempts_no_uq').on(t.quizId, t.studentId, t.attemptNo),
  uniqueIndex('lrn_attempts_open_uq').on(t.quizId, t.studentId).where(sql`${t.status} = 'in_progress'`),
  index('lrn_attempts_deadline_idx').on(t.status, t.deadlineAt).where(sql`${t.status} = 'in_progress'`),
  index('lrn_attempts_student_idx').on(t.studentId),
]);

/** One saved answer of an attempt (≤ 4 KB), scored at submit. */
export const lrnAttemptAnswers = pgTable('lrn_attempt_answers', {
  attemptId: integer().notNull().references(() => lrnAttempts.id, { onDelete: 'cascade' }),
  itemNo: smallint().notNull(),
  qvId: integer().notNull(),
  response: jsonb().$type<AnyQuestionResponse>(),
  savedAt: ts().notNull().defaultNow(),
  correct: boolean(),
  score: numeric({ precision: 6, scale: 2, mode: 'number' }),
  manualScore: numeric({ precision: 6, scale: 2, mode: 'number' }),
  feedback: text(),
  /** Phase 9b (tenant 0019, P3 manual grading): who graded this item, when */
  gradedBy: integer(),
  gradedAt: ts(),
}, (t) => [
  primaryKey({ columns: [t.attemptId, t.itemNo] }),
  /** ≤ 16 KB since tenant 0019 (an essay's document ≤ 12 KB; every other type stays ≤ 4 KB: QUIZ_LIMITS, the API) */
  check('lrn_attempt_answers_size_chk', sql`${t.response} is null or octet_length(${t.response}::text) <= 16384`),
]);

/** Item analysis cache (P2). */
export const lrnItemStats = pgTable('lrn_item_stats', {
  quizId: integer().notNull().references(() => lrnQuizzes.id, { onDelete: 'cascade' }),
  qvId: integer().notNull(),
  n: integer().notNull().default(0),
  p: numeric({ mode: 'number' }),
  d: numeric({ mode: 'number' }),
  rpb: numeric({ mode: 'number' }),
  distractors: jsonb(),
  computedAt: ts().notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.quizId, t.qvId] })]);

/** The ONLY bridge to «الاختبارات» (D20): one exam per (quiz, group); results are upserted into exam_results. */
export const lrnExamLinks = pgTable('lrn_exam_links', {
  id: id(),
  quizId: integer().notNull().references(() => lrnQuizzes.id, { onDelete: 'cascade' }),
  examId: integer().notNull().unique().references(() => exams.id, { onDelete: 'cascade' }),
  groupId: integer().notNull().references(() => groups.id, { onDelete: 'cascade' }),
  /** the exam's max_score; null = the quiz total */
  scaleTo: numeric({ precision: 6, scale: 2, mode: 'number' }),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [index('lrn_exam_links_quiz_idx').on(t.quizId)]);

/* ------------------------------------------------------------------ «ECMS Pro» app (Phase 8, 0018_mobile_apps) */
/*
 * docs/PHASE8-APPS-PLAN.md §2.1–§2.5, §2.9 (contracts @ecms/shared mobile.ts, p8-0). App DEVICES bound to refresh
 * families (staff: user_sessions; portal: portal_sessions — `family_id` is the family's id, one device per family), the
 * kiosk pairing codes, the push outbox and the portal's notifications. `device_hash` = sha256 hex of the slot's
 * X-ECMS-Device (never the raw id); `public_id` is what the API and the app name (JWT `dev`, «الأجهزة»). The guards
 * check a device LIVE on every app request (revoked_at null, hard_expires_at in the future, its family live). Only the
 * Phase 8 code reads these tables: the previous release never does.
 */
const appIn = (col: string, values: readonly string[]) => sql.raw(`${col} in (${values.map((v) => `'${v}'`).join(',')})`);
const SEMVER_CHECK = "~ '^(0|[1-9][0-9]{0,2})[.](0|[1-9][0-9]{0,2})[.](0|[1-9][0-9]{0,3})$'";

/** A staff app device (a phone, or a paired kiosk tablet: `mode = 'kiosk'`). */
export const staffDevices = pgTable('staff_devices', {
  id: id(),
  publicId: uuid().notNull().unique().defaultRandom(),
  userId: integer().notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** the user_sessions family this device signs in with (one device per family) */
  familyId: text().notNull().unique(),
  deviceHash: text().notNull(),
  mode: text().$type<DeviceMode>().notNull().default('staff'),
  platform: text().$type<MobilePlatform>().notNull(),
  appVersion: text().notNull(),
  build: integer(),
  osVersion: text(),
  /** manufacturer and model (≤ 60) */
  label: text(),
  /** the install's FCM token (cleared on sign-out / revoke / UNREGISTERED); never returned by any API */
  pushToken: text(),
  pushEnabled: boolean().notNull().default(true),
  pushLang: text().$type<Lang>().notNull().default('ar'),
  pushTokenAt: ts(),
  /** the absolute cap (MOBILE_LIMITS: 180 days, a kiosk 365) */
  hardExpiresAt: ts().notNull(),
  createdAt: ts().notNull().defaultNow(),
  lastSeenAt: ts().notNull().defaultNow(),
  revokedAt: ts(),
  revokeReason: text().$type<DeviceRevokeReason>(),
}, (t) => [
  /** one live row per (user, device): a new sign-in of the same device revokes the older row first (`replaced`); also the user's live-device list */
  uniqueIndex('staff_devices_user_device_live_uq').on(t.userId, t.deviceHash).where(sql`${t.revokedAt} is null`),
  /** a token re-registered on a new row is first cleared from the older rows */
  uniqueIndex('staff_devices_push_token_uq').on(t.pushToken).where(sql`${t.pushToken} is not null and ${t.revokedAt} is null`),
  index('staff_devices_revoked_idx').on(t.revokedAt).where(sql`${t.revokedAt} is not null`),
  check('staff_devices_mode_chk', sql`${t.mode} in ('staff','kiosk')`),
  check('staff_devices_platform_chk', sql`${t.platform} in ('ios','android')`),
  check('staff_devices_push_lang_chk', sql`${t.pushLang} in ('ar','en')`),
  check('staff_devices_version_chk', sql.raw(`"staff_devices"."app_version" ${SEMVER_CHECK}`)),
  check('staff_devices_label_chk', sql`${t.label} is null or char_length(${t.label}) <= 60`),
  check('staff_devices_os_chk', sql`${t.osVersion} is null or char_length(${t.osVersion}) <= 32`),
  check('staff_devices_revoke_chk', sql`(${t.revokedAt} is null) = (${t.revokeReason} is null) and (${t.revokeReason} is null or ${appIn('"staff_devices"."revoke_reason"', DEVICE_REVOKE_REASONS)})`),
]);

/** A portal app device (a guardian's or a student's phone): the staff_devices shape without `mode`. */
export const portalDevices = pgTable('portal_devices', {
  id: id(),
  publicId: uuid().notNull().unique().defaultRandom(),
  identityId: integer().notNull().references(() => portalIdentities.id, { onDelete: 'cascade' }),
  /** the portal_sessions family (the 5 families per identity count web + app together) */
  familyId: text().notNull().unique(),
  deviceHash: text().notNull(),
  platform: text().$type<MobilePlatform>().notNull(),
  appVersion: text().notNull(),
  build: integer(),
  osVersion: text(),
  label: text(),
  pushToken: text(),
  pushEnabled: boolean().notNull().default(true),
  pushLang: text().$type<Lang>().notNull().default('ar'),
  pushTokenAt: ts(),
  hardExpiresAt: ts().notNull(),
  createdAt: ts().notNull().defaultNow(),
  lastSeenAt: ts().notNull().defaultNow(),
  revokedAt: ts(),
  revokeReason: text().$type<DeviceRevokeReason>(),
}, (t) => [
  uniqueIndex('portal_devices_identity_device_live_uq').on(t.identityId, t.deviceHash).where(sql`${t.revokedAt} is null`),
  uniqueIndex('portal_devices_push_token_uq').on(t.pushToken).where(sql`${t.pushToken} is not null and ${t.revokedAt} is null`),
  index('portal_devices_revoked_idx').on(t.revokedAt).where(sql`${t.revokedAt} is not null`),
  check('portal_devices_platform_chk', sql`${t.platform} in ('ios','android')`),
  check('portal_devices_push_lang_chk', sql`${t.pushLang} in ('ar','en')`),
  check('portal_devices_version_chk', sql.raw(`"portal_devices"."app_version" ${SEMVER_CHECK}`)),
  check('portal_devices_label_chk', sql`${t.label} is null or char_length(${t.label}) <= 60`),
  check('portal_devices_os_chk', sql`${t.osVersion} is null or char_length(${t.osVersion}) <= 32`),
  check('portal_devices_revoke_chk', sql`(${t.revokedAt} is null) = (${t.revokeReason} is null) and (${t.revokeReason} is null or ${appIn('"portal_devices"."revoke_reason"', DEVICE_REVOKE_REASONS)})`),
]);

/** «ربط جهاز حضور ذاتي»: a one-time kiosk pairing code (only its sha256), 10 minutes, for a kiosk-only user. */
export const devicePairings = pgTable('device_pairings', {
  id: id(),
  userId: integer().notNull().references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text().notNull().unique(),
  createdBy: integer().references(() => users.id, { onDelete: 'set null' }),
  expiresAt: ts().notNull(),
  usedAt: ts(),
  /** failed checks of this pairing (its user no longer an active kiosk-only account…): 5 end it */
  failures: smallint().notNull().default(0),
  /** the tablet it paired */
  deviceId: integer().references(() => staffDevices.id, { onDelete: 'set null' }),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index('device_pairings_user_idx').on(t.userId, sql`${t.createdAt} desc`),
  index('device_pairings_expires_idx').on(t.expiresAt),
  check('device_pairings_expiry_chk', sql`${t.expiresAt} > ${t.createdAt}`),
  check('device_pairings_failures_chk', sql`${t.failures} >= 0`),
]);

/**
 * «أجهزة الكمبيوتر» (D1, @ecms/shared desktop.ts): a PC approved for the desktop app. Not `staff_devices` (one user, one
 * refresh family): this is the machine, whoever sits at it. `device_no` comes from an identity and rows are never deleted
 * (revoke only), so a number is never reused; the later offline releases build per-PC receipt series on it. Only the
 * token's sha256 is stored. In D1 this row gates nothing online. A center reset rebuilds the database, so it ends every
 * token with the rest; the offline releases add the center's epoch.
 */
export const pcDevices = pgTable('pc_devices', {
  id: id(),
  deviceNo: integer().notNull().unique().generatedAlwaysAsIdentity(),
  name: text().notNull(),
  profile: text().$type<PcProfile>().notNull(),
  tokenHash: text().notNull().unique(),
  appVersion: text(),
  lastSeenAt: ts(),
  approvedBy: integer().references(() => users.id, { onDelete: 'set null' }),
  createdAt: ts().notNull().defaultNow(),
  revokedAt: ts(),
  revokedBy: integer().references(() => users.id, { onDelete: 'set null' }),
}, (t) => [
  check('pc_devices_profile_chk', appIn('"pc_devices"."profile"', PC_PROFILES)),
  check('pc_devices_name_chk', sql`char_length(${t.name}) between 1 and ${sql.raw(String(PC_LIMITS.nameMax))}`),
  check('pc_devices_version_chk', sql.raw(`"pc_devices"."app_version" is null or "pc_devices"."app_version" ${SEMVER_CHECK}`)),
]);

/** A one-time PC approval code (only its sha256), 30 minutes, for a named PC with a profile. The redeemed row stays, as the record of who approved it. */
export const pcApprovals = pgTable('pc_approvals', {
  id: id(),
  codeHash: text().notNull().unique(),
  name: text().notNull(),
  profile: text().$type<PcProfile>().notNull(),
  createdBy: integer().references(() => users.id, { onDelete: 'set null' }),
  expiresAt: ts().notNull(),
  usedAt: ts(),
  deviceId: integer().references(() => pcDevices.id, { onDelete: 'set null' }),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index('pc_approvals_open_idx').on(t.expiresAt).where(sql`${t.usedAt} is null`),
  check('pc_approvals_profile_chk', appIn('"pc_approvals"."profile"', PC_PROFILES)),
  check('pc_approvals_name_chk', sql`char_length(${t.name}) between 1 and ${sql.raw(String(PC_LIMITS.nameMax))}`),
  check('pc_approvals_expiry_chk', sql`${t.expiresAt} > ${t.createdAt}`),
]);

/**
 * The push queue (the wa_outbox pattern): producers insert rows IN their transaction, pushWake(tenant) after the commit;
 * SKIP LOCKED claims with a lease and a token; the drain re-checks the device, the mute, the user / identity and the
 * student before sending (a failed check → `dropped`). `device_id` is a staff_devices or portal_devices id by `target`
 * (a plain id: two tables). `data` = PushData without `s` (the drain adds the device's public id). Terminal rows: 7 days.
 */
export const pushOutbox = pgTable('push_outbox', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  target: text().$type<'staff' | 'portal'>().notNull(),
  deviceId: integer().notNull(),
  kind: text().notNull(),
  data: jsonb().$type<Record<string, string>>().notNull(),
  collapseKey: text(),
  /** e.g. `n:<notificationId>:<deviceId>` — a producer that runs twice queues one row */
  dedupeKey: text().unique(),
  ttlSec: integer().notNull(),
  dueAt: ts().notNull().defaultNow(),
  status: text().$type<'queued' | 'sending' | 'sent' | 'failed' | 'dropped' | 'expired'>().notNull().default('queued'),
  attempts: smallint().notNull().default(0),
  leaseUntil: ts(),
  lockToken: text(),
  lastError: text(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  sentAt: ts(),
}, (t) => [
  index('push_outbox_due_idx').on(t.dueAt).where(sql`${t.status} in ('queued','sending')`),
  index('push_outbox_terminal_idx').on(t.updatedAt).where(sql`${t.status} in ('sent','failed','dropped','expired')`),
  index('push_outbox_device_idx').on(t.target, t.deviceId).where(sql`${t.status} in ('queued','sending')`),
  check('push_outbox_target_chk', sql`${t.target} in ('staff','portal')`),
  check('push_outbox_status_chk', sql`${t.status} in ('queued','sending','sent','failed','dropped','expired')`),
  check('push_outbox_ttl_chk', sql`${t.ttlSec} between 60 and 2419200`),
  check('push_outbox_attempts_chk', sql`${t.attempts} >= 0`),
  check('push_outbox_data_chk', sql`octet_length(${t.data}::text) <= 2048`),
]);

/** The portal's notifications (the app's «الإشعارات»; ids and dates only). Shown only for students the identity follows NOW; 90 days. */
export const portalNotifications = pgTable('portal_notifications', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  identityId: integer().notNull().references(() => portalIdentities.id, { onDelete: 'cascade' }),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'cascade' }),
  kind: text().$type<PortalPushKind>().notNull(),
  params: jsonb().$type<PortalNotifParams>().notNull().default({}),
  /** e.g. `attendance.absent:<sessionId>:<studentId>` — one row per identity and event */
  dedupeKey: text(),
  createdAt: ts().notNull().defaultNow(),
  readAt: ts(),
}, (t) => [
  index('portal_notifications_identity_idx').on(t.identityId, sql`${t.id} desc`),
  index('portal_notifications_student_idx').on(t.studentId),
  index('portal_notifications_created_idx').on(t.createdAt),
  uniqueIndex('portal_notifications_dedupe_uq').on(t.identityId, t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
  check('portal_notifications_kind_chk', appIn('"portal_notifications"."kind"', PORTAL_PUSH_KIND_LIST)),
  check('portal_notifications_params_chk', sql`octet_length(${t.params}::text) <= 1024`),
]);

/* ------------------------------------------------------------------ «الكتب والمذكرات» (0022_inventory) */
/*
 * docs/INVENTORY.md (contracts @ecms/shared inventory.ts). One stock location now (branch-ready: every stock row and move
 * names its location). The money rules: a paid line is an `extra` installment paid at once by a receipt
 * (inv_order_lines.installment_id), a free copy an inv_free_grants row, a walk-in sale an inv_cash_sales row. Stock
 * changes are guarded UPDATEs of inv_stock in item-id order, each with its append-only inv_moves row: on_hand = Σ moves.
 */
const qty = () => integer();
/** a moving-average / received unit cost (4 decimals: an average of whole-pound costs stays exact enough) */
const unitCost = () => numeric({ precision: 14, scale: 4, mode: 'number' });

export const invLocations = pgTable('inv_locations', {
  id: id(),
  nameAr: text().notNull(),
  nameEn: text(),
  isDefault: boolean().notNull().default(false),
  active: boolean().notNull().default(true),
}, (t) => [uniqueIndex('inv_locations_default_uq').on(t.isDefault).where(sql`${t.isDefault}`)]);

/** «الموردون»: book suppliers that grew into general vendors (ACC-2: the tax id; their balance is 2101 by party). */
export const invSuppliers = pgTable('inv_suppliers', {
  id: id(),
  name: text().notNull(),
  contactName: text(),
  phone: text(),
  /** ACC-2 (tenant migration 0026): «رقم التسجيل الضريبي», optional */
  taxId: text(),
  notes: text(),
  active: boolean().notNull().default(true),
  ...std,
});

/** «الأصناف»: the barcode is unique (an ISBN / EAN as printed, an internal `29…` EAN-13, or another printed code). */
export const invItems = pgTable('inv_items', {
  id: id(),
  code: text().notNull().unique(),
  nameAr: text().notNull(),
  nameEn: text(),
  kind: text().$type<InvItemKind>().notNull().default('book'),
  /**
   * Nullable for the engine's validator only (a blank barcode is valid input: the create / update hook gives an internal
   * one); inv_items_barcode_chk keeps every stored row's barcode set.
   */
  barcode: text().unique(),
  barcodeType: text().$type<InvBarcodeType>().notNull(),
  teacherId: integer().references(() => teachers.id, { onDelete: 'set null' }),
  subjectId: integer().references(() => subjects.id, { onDelete: 'set null' }),
  gradeId: integer().references(() => grades.id, { onDelete: 'set null' }),
  groupId: integer().references(() => groups.id, { onDelete: 'set null' }),
  price: money().notNull().default(0),
  /** one free copy per student actively enrolled in a group matching every link (at least one link) */
  freeForEnrolled: boolean().notNull().default(false),
  reorderLevel: integer().notNull().default(0),
  allowNegative: boolean().notNull().default(false),
  notes: text(),
  active: boolean().notNull().default(true),
  searchText: text().generatedAlwaysAs(sql`ecms_norm(code || ' ' || name_ar || ' ' || coalesce(name_en,'') || ' ' || barcode)`),
  ...std,
}, (t) => [
  index('inv_items_group_idx').on(t.groupId),
  index('inv_items_subject_grade_idx').on(t.subjectId, t.gradeId),
  check('inv_items_barcode_chk', sql`${t.barcode} is not null and ${t.barcode} <> ''`),
  check('inv_items_kind_chk', appIn('"inv_items"."kind"', INV_ITEM_KINDS)),
  check('inv_items_barcode_type_chk', appIn('"inv_items"."barcode_type"', INV_BARCODE_TYPES)),
  check('inv_items_price_chk', sql`${t.price} >= 0`),
  check('inv_items_reorder_chk', sql`${t.reorderLevel} >= 0`),
  check('inv_items_free_link_chk', sql`not ${t.freeForEnrolled} or coalesce(${t.groupId}, ${t.subjectId}, ${t.gradeId}, ${t.teacherId}) is not null`),
]);

/** The stock of an item at a location: on_hand = Σ its moves; reserved = what ready pre-orders hold. */
export const invStock = pgTable('inv_stock', {
  itemId: integer().notNull().references(() => invItems.id, { onDelete: 'restrict' }),
  locationId: integer().notNull().references(() => invLocations.id, { onDelete: 'restrict' }),
  onHand: qty().notNull().default(0),
  reserved: qty().notNull().default(0),
  /** the moving-average unit cost of what is on hand */
  avgCost: unitCost().notNull().default(0),
  /** `stock.low` was sent (cleared when the available stock is above the reorder level again) */
  lowNotifiedAt: ts(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.itemId, t.locationId] }),
  check('inv_stock_reserved_chk', sql`${t.reserved} >= 0`),
  check('inv_stock_cost_chk', sql`${t.avgCost} >= 0`),
]);

/** «أذون الاستلام» (GR-YYYY-NNNNNN); its lines are its `receive` moves. */
export const invReceipts = pgTable('inv_receipts', {
  id: id(),
  receiptNo: text().notNull().unique(),
  supplierId: integer().references(() => invSuppliers.id, { onDelete: 'restrict' }),
  receiptDate: day().notNull().default(sql`current_date`),
  reference: text(),
  note: text(),
  totalQty: integer().notNull().default(0),
  totalCost: money().notNull().default(0),
  /** «الحسابات» (docs/ACCOUNTING.md §7): paid at once from this treasury (null = on account: «حساب وسيط استلام بضاعة») */
  paidAccountId: integer().references((): AnyPgColumn => accAccounts.id, { onDelete: 'restrict' }),
  ...std,
}, (t) => [index('inv_receipts_date_idx').on(t.receiptDate)]);

/** «الجرد»: opened with the expected quantities, counted, posted as `count` moves. */
export const invCounts = pgTable('inv_counts', {
  id: id(),
  state: text().$type<InvCountState>().notNull().default('draft'),
  note: text(),
  postedAt: ts(),
  postedBy: integer(),
  ...std,
}, (t) => [check('inv_counts_state_chk', appIn('"inv_counts"."state"', INV_COUNT_STATES))]);

export const invCountLines = pgTable('inv_count_lines', {
  id: id(),
  countId: integer().notNull().references(() => invCounts.id, { onDelete: 'cascade' }),
  itemId: integer().notNull().references(() => invItems.id, { onDelete: 'restrict' }),
  expected: qty().notNull(),
  counted: qty(),
  /** posted: counted − on hand at posting */
  delta: qty(),
}, (t) => [
  uniqueIndex('inv_count_lines_uq').on(t.countId, t.itemId),
  check('inv_count_lines_counted_chk', sql`${t.counted} is null or ${t.counted} >= 0`),
]);

/**
 * «الطلبات» (BO-YYYY-NNNNNN): a sale / hand-over at the reception, a pre-order, or a walk-in sale (no student: its money
 * is inv_cash_sales). The checks allow phase 2's channel `shipping`, pay mode `cod` and statuses from day one; the API
 * refuses them until then. A walk-in buys at the desk only (pickup, paid).
 */
export const invOrders = pgTable('inv_orders', {
  id: id(),
  orderNo: text().notNull().unique(),
  studentId: integer().references(() => students.id, { onDelete: 'restrict' }),
  walkInName: text(),
  walkInPhone: text(),
  channel: text().$type<InvOrderChannel>().notNull().default('pickup'),
  payMode: text().$type<InvPayMode>().notNull(),
  status: text().$type<InvOrderStatus>().notNull(),
  total: money().notNull().default(0),
  /** the student's receipt that paid the order's charges */
  paymentId: integer().references(() => payments.id, { onDelete: 'restrict' }),
  note: text(),
  idempotencyKey: text().unique(),
  /** «تسليم» of a pre-order (its own Idempotency-Key) */
  deliverKey: text().unique(),
  readyAt: ts(),
  deliveredAt: ts(),
  deliveredBy: integer(),
  cancelledAt: ts(),
  cancelledBy: integer(),
  cancelReason: text(),
  ...std,
}, (t) => [
  index('inv_orders_student_idx').on(t.studentId),
  index('inv_orders_created_idx').on(t.createdAt),
  index('inv_orders_open_idx').on(t.status, t.id).where(sql`${t.status} in ('awaiting_stock', 'ready')`),
  check('inv_orders_channel_chk', appIn('"inv_orders"."channel"', INV_ORDER_CHANNELS)),
  check('inv_orders_pay_mode_chk', appIn('"inv_orders"."pay_mode"', INV_PAY_MODES)),
  check('inv_orders_status_chk', appIn('"inv_orders"."status"', INV_ORDER_STATUSES)),
  check('inv_orders_total_chk', sql`${t.total} >= 0`),
  check('inv_orders_walk_in_chk', sql`${t.studentId} is not null or (${t.channel} = 'pickup' and ${t.payMode} = 'prepaid')`),
]);

/** One given free copy per (item, student): the partial unique index makes a second hand-over impossible. */
export const invFreeGrants = pgTable('inv_free_grants', {
  id: id(),
  itemId: integer().notNull().references(() => invItems.id, { onDelete: 'restrict' }),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'restrict' }),
  /** the active group that made the student eligible (the «free copies per group» report) */
  groupId: integer().references(() => groups.id, { onDelete: 'set null' }),
  orderId: integer().references(() => invOrders.id, { onDelete: 'restrict' }),
  state: text().$type<InvGrantState>().notNull().default('given'),
  givenAt: ts().notNull().defaultNow(),
  givenBy: integer(),
  voidedAt: ts(),
  voidedBy: integer(),
  voidReason: text(),
}, (t) => [
  uniqueIndex('inv_free_grants_given_uq').on(t.itemId, t.studentId).where(sql`${t.state} = 'given'`),
  index('inv_free_grants_student_idx').on(t.studentId),
  index('inv_free_grants_group_idx').on(t.groupId),
  check('inv_free_grants_state_chk', appIn('"inv_free_grants"."state"', INV_GRANT_STATES)),
  check('inv_free_grants_void_chk', sql`(${t.state} = 'void') = (${t.voidedAt} is not null)`),
]);

export const invOrderLines = pgTable('inv_order_lines', {
  id: id(),
  orderId: integer().notNull().references(() => invOrders.id, { onDelete: 'cascade' }),
  itemId: integer().notNull().references(() => invItems.id, { onDelete: 'restrict' }),
  qty: qty().notNull(),
  unitPrice: money().notNull().default(0),
  free: boolean().notNull().default(false),
  /** the moving-average cost when it was issued (null until then) */
  unitCost: unitCost(),
  /** the paid line's `extra` charge «اسم الصنف × n» */
  installmentId: integer().unique().references(() => installments.id, { onDelete: 'restrict' }),
  grantId: integer().references(() => invFreeGrants.id, { onDelete: 'restrict' }),
  returnedQty: qty().notNull().default(0),
}, (t) => [
  index('inv_order_lines_order_idx').on(t.orderId),
  index('inv_order_lines_item_idx').on(t.itemId),
  check('inv_order_lines_qty_chk', sql`${t.qty} > 0`),
  check('inv_order_lines_returned_chk', sql`${t.returnedQty} >= 0 and ${t.returnedQty} <= ${t.qty}`),
  check('inv_order_lines_free_chk', sql`not ${t.free} or (${t.qty} = 1 and ${t.unitPrice} = 0 and ${t.installmentId} is null)`),
  check('inv_order_lines_price_chk', sql`${t.unitPrice} >= 0`),
]);

/**
 * Walk-in sales «بيع سريع» (WS-YYYY-NNNNNN): no student, so outside every student balance; in the cashier's «ملخص اليوم».
 * A return is its own negative row (`kind = 'return'`, return_of = the sale) with its own number.
 */
export const invCashSales = pgTable('inv_cash_sales', {
  id: id(),
  saleNo: text().notNull().unique(),
  orderId: integer().notNull().references(() => invOrders.id, { onDelete: 'restrict' }),
  kind: text().$type<InvCashSaleKind>().notNull().default('sale'),
  amount: money().notNull(),
  method: text().notNull().default('cash'),
  reference: text(),
  buyerName: text(),
  buyerPhone: text(),
  returnOf: integer().references((): AnyPgColumn => invCashSales.id, { onDelete: 'restrict' }),
  receivedBy: integer(),
  idempotencyKey: text().unique(),
  /** «الحسابات»: the cash shift a cash walk-in sale / return went through */
  sessionId: integer().references((): AnyPgColumn => cashSessions.id, { onDelete: 'restrict' }),
  /** an offline sale with no shift: the drawer its cash physically sits in, as payments.drawer_id */
  drawerId: integer(),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [
  index('inv_cash_sales_order_idx').on(t.orderId),
  index('inv_cash_sales_session_idx').on(t.sessionId).where(sql`${t.sessionId} is not null`),
  /** «ملخص اليوم»: a cashier's walk-in sales of a day */
  index('inv_cash_sales_received_by_created_idx').on(t.receivedBy, t.createdAt),
  check('inv_cash_sales_kind_chk', appIn('"inv_cash_sales"."kind"', INV_CASH_SALE_KINDS)),
  check('inv_cash_sales_amount_chk', sql`(${t.kind} = 'sale' and ${t.amount} > 0 and ${t.returnOf} is null) or (${t.kind} = 'return' and ${t.amount} < 0 and ${t.returnOf} is not null)`),
]);

/** «إرجاع»: delivered lines coming back (restocked or written off) and what that gave back. */
export const invReturns = pgTable('inv_returns', {
  id: id(),
  orderId: integer().notNull().references(() => invOrders.id, { onDelete: 'restrict' }),
  restock: boolean().notNull(),
  reason: text().notNull(),
  /** [{lineId, qty}] */
  lines: jsonb().$type<{ lineId: number; qty: number }[]>().notNull(),
  /** a student's paid lines: the money that became their credit */
  released: money().notNull().default(0),
  cashSaleId: integer().references(() => invCashSales.id, { onDelete: 'restrict' }),
  idempotencyKey: text().unique(),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [index('inv_returns_order_idx').on(t.orderId), check('inv_returns_released_chk', sql`${t.released} >= 0`)]);

/** Every stock change (append-only: a trigger refuses UPDATE and DELETE). on_hand of an item at a location = Σ qty. */
export const invMoves = pgTable('inv_moves', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  itemId: integer().notNull().references(() => invItems.id, { onDelete: 'restrict' }),
  locationId: integer().notNull().references(() => invLocations.id, { onDelete: 'restrict' }),
  kind: text().$type<InvMoveKind>().notNull(),
  qty: qty().notNull(),
  unitCost: unitCost(),
  orderId: integer().references(() => invOrders.id, { onDelete: 'restrict' }),
  receiptId: integer().references(() => invReceipts.id, { onDelete: 'restrict' }),
  countId: integer().references(() => invCounts.id, { onDelete: 'restrict' }),
  returnId: integer().references(() => invReturns.id, { onDelete: 'restrict' }),
  note: text(),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [
  index('inv_moves_item_created_idx').on(t.itemId, t.createdAt),
  index('inv_moves_order_idx').on(t.orderId).where(sql`${t.orderId} is not null`),
  index('inv_moves_created_idx').on(t.createdAt),
  check('inv_moves_kind_chk', appIn('"inv_moves"."kind"', INV_MOVE_KINDS)),
  check('inv_moves_qty_chk', sql`${t.qty} <> 0`),
]);

/* ------------------------------------------------------------------ «الحسابات» (docs/ACCOUNTING.md; tenant migration 0025) */

/** «شجرة الحسابات»: the chart (seeded from ACC_CHART; `system_key` accounts are the posting service's). */
export const accAccounts = pgTable('acc_accounts', {
  id: id(),
  code: text().notNull().unique(),
  nameAr: text().notNull(),
  nameEn: text(),
  type: text().$type<AccType>().notNull(),
  parentId: integer().references((): AnyPgColumn => accAccounts.id, { onDelete: 'restrict' }),
  /** a heading: never posted to */
  isGroup: boolean().notNull().default(false),
  systemKey: text().$type<AccKey>().unique(),
  treasuryKind: text().$type<TreasuryKind>(),
  category: text().$type<AccCategory>(),
  posVisible: boolean().notNull().default(false),
  active: boolean().notNull().default(true),
  ...std,
}, (t) => [
  index('acc_accounts_parent_idx').on(t.parentId),
  check('acc_accounts_type_chk', appIn('"acc_accounts"."type"', ACC_TYPES)),
  check('acc_accounts_treasury_chk', sql`${t.treasuryKind} is null or (${appIn('"acc_accounts"."treasury_kind"', TREASURY_KINDS)} and ${t.type} = 'asset' and not ${t.isGroup})`),
  check('acc_accounts_category_chk', sql`${t.category} is null or (${appIn('"acc_accounts"."category"', ACC_CATEGORIES)} and not ${t.isGroup})`),
]);

/** A journal entry «قيد» (append-only; balanced at commit: docs/ACCOUNTING.md §1). */
export const accEntries = pgTable('acc_entries', {
  id: id(),
  entryDate: day().notNull(),
  kind: text().$type<AccEntryKind>().notNull(),
  sourceType: text().notNull(),
  sourceId: bigint({ mode: 'number' }).notNull(),
  purpose: text().notNull(),
  /** the document's number (RC-…, EX-…) */
  sourceRef: text(),
  memo: text(),
  reversalOf: integer().references((): AnyPgColumn => accEntries.id, { onDelete: 'restrict' }),
  total: money().notNull(),
  /** the transaction that created it: only it may add lines */
  txId: bigint({ mode: 'number' }).notNull().default(sql`txid_current()`),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [
  uniqueIndex('acc_entries_source_uq').on(t.sourceType, t.sourceId, t.purpose).where(sql`${t.kind} <> 'sync'`),
  index('acc_entries_source_idx').on(t.sourceType, t.sourceId),
  index('acc_entries_date_idx').on(t.entryDate),
  uniqueIndex('acc_entries_reversal_uq').on(t.reversalOf).where(sql`${t.reversalOf} is not null`),
  check('acc_entries_kind_chk', sql`${t.kind} in ('auto','sync','manual','reversal')`),
  check('acc_entries_total_chk', sql`${t.total} >= 0`),
]);

export const accLines = pgTable('acc_lines', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  entryId: integer().notNull().references(() => accEntries.id, { onDelete: 'restrict' }),
  accountId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  /** the entry's date (copied: the ledgers read lines only) */
  entryDate: day().notNull(),
  debit: money().notNull().default(0),
  credit: money().notNull().default(0),
  partyType: text().$type<AccPartyType>(),
  partyId: integer(),
  groupId: integer(),
  teacherId: integer(),
  sessionId: integer(),
  itemId: integer(),
  memo: text(),
}, (t) => [
  index('acc_lines_entry_idx').on(t.entryId),
  index('acc_lines_account_date_idx').on(t.accountId, t.entryDate),
  index('acc_lines_party_idx').on(t.partyType, t.partyId).where(sql`${t.partyId} is not null`),
  index('acc_lines_session_idx').on(t.sessionId).where(sql`${t.sessionId} is not null`),
  check('acc_lines_amount_chk', sql`${t.debit} >= 0 and ${t.credit} >= 0 and (${t.debit} = 0) <> (${t.credit} = 0)`),
]);

/** Per charge: the revenue recognised and the part settled from the student's money (syncStudents' state). */
export const accChargeState = pgTable('acc_charge_state', {
  installmentId: integer().primaryKey(),
  studentId: integer().notNull(),
  accrued: money().notNull().default(0),
  applied: money().notNull().default(0),
  revenueAccountId: integer().notNull(),
  groupId: integer(),
  teacherId: integer(),
  accruedOn: day(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [index('acc_charge_state_student_idx').on(t.studentId)]);

/** Per item × location: the inventory value in the ledger and the last move posted (syncItems' state). */
export const accStockState = pgTable('acc_stock_state', {
  itemId: integer().notNull(),
  locationId: integer().notNull(),
  value: money().notNull().default(0),
  lastMoveId: bigint({ mode: 'number' }).notNull().default(0),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.itemId, t.locationId] })]);

/** The posting outbox: filled by triggers in the business transaction, drained by the flusher / sweep. */
export const accQueue = pgTable('acc_queue', {
  kind: text().notNull(),
  refId: bigint({ mode: 'number' }).notNull(),
  txId: bigint({ mode: 'number' }).notNull().default(sql`txid_current()`),
  queuedAt: ts().notNull().defaultNow(),
  tries: integer().notNull().default(0),
  lastError: text(),
}, (t) => [primaryKey({ columns: [t.kind, t.refId] }), index('acc_queue_tx_idx').on(t.txId), index('acc_queue_queued_idx').on(t.queuedAt)]);

/** The accounting settings (singleton). */
export const accSettings = pgTable('acc_settings', {
  id: smallint().primaryKey().default(1),
  requireShift: boolean().notNull().default(false),
  expenseLimit: money().notNull().default(1000),
  /** payment method → treasury account id */
  methodAccounts: jsonb().$type<Record<string, number>>().notNull().default({}),
  lockDate: day(),
  /** the history is posted: the flusher and the sweep post */
  live: boolean().notNull().default(true),
  backfill: jsonb().$type<AccBackfillStatus>(),
  /** the backfill's resumable cursor per step */
  backfillCursor: jsonb().$type<Record<string, number>>().notNull().default({}),
  lastAccrualOn: day(),
  /** the history is posted (the backfill finished): the go-live step may run */
  backfilledAt: ts(),
  /** the go-live step: the treasuries' real balances entered, the center live */
  wentLiveAt: ts(),
  wentLiveBy: integer(),
  /** the last stored reconciliation (AccReconciliation: the daily pass or POST API.acc.reconcile) and when */
  reconcile: jsonb().$type<AccReconciliation>(),
  reconcileAt: ts(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [check('acc_settings_singleton', sql`${t.id} = 1`), check('acc_settings_limit_chk', sql`${t.expenseLimit} >= 0`)]);

/** «وردية الصندوق» SH-…: one open shift per drawer and per user. */
export const cashSessions = pgTable('cash_sessions', {
  id: id(),
  shiftNo: text().notNull().unique(),
  drawerId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  userId: integer().notNull(),
  state: text().$type<ShiftState>().notNull().default('open'),
  openedAt: ts().notNull().defaultNow(),
  openingFloat: money().notNull().default(0),
  openNote: text(),
  closedAt: ts(),
  closedBy: integer(),
  counted: money(),
  expected: money(),
  pendingExpenses: money(),
  variance: money(),
  varianceReason: text(),
  handover: money(),
  /** the cash figures at the close (ShiftCash) */
  closeSnapshot: jsonb().$type<Record<string, number>>(),
}, (t) => [
  uniqueIndex('cash_sessions_open_drawer_uq').on(t.drawerId).where(sql`${t.state} = 'open'`),
  uniqueIndex('cash_sessions_open_user_uq').on(t.userId).where(sql`${t.state} = 'open'`),
  index('cash_sessions_opened_idx').on(t.openedAt),
  check('cash_sessions_state_chk', sql`${t.state} in ('open','closed')`),
  check('cash_sessions_float_chk', sql`${t.openingFloat} >= 0`),
  check('cash_sessions_closed_chk', sql`(${t.state} = 'closed') = (${t.closedAt} is not null and ${t.counted} is not null)`),
]);

const cashDoc = () => ({
  date: day().notNull(),
  amount: money().notNull(),
  state: text().$type<CashDocState>().notNull().default('posted'),
  note: text(),
  sessionId: integer().references(() => cashSessions.id, { onDelete: 'restrict' }),
  idempotencyKey: text().unique(),
  voidReason: text(),
  voidedBy: integer(),
  voidedAt: ts(),
  ...std,
});

/** «مصروف» EX-YYYY-NNNNNN. */
export const accExpenses = pgTable('acc_expenses', {
  id: id(),
  expenseNo: text().notNull().unique(),
  categoryId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  treasuryId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  payee: text(),
  attachmentId: integer().references((): AnyPgColumn => accAttachments.id, { onDelete: 'restrict' }),
  approvedBy: integer(),
  approvedAt: ts(),
  ...cashDoc(),
}, (t) => [
  index('acc_expenses_date_idx').on(t.date),
  index('acc_expenses_pending_idx').on(t.state).where(sql`${t.state} = 'pending'`),
  uniqueIndex('acc_expenses_attachment_uq').on(t.attachmentId).where(sql`${t.attachmentId} is not null`),
  index('acc_expenses_user_day_idx').on(t.createdBy, t.createdAt),
  check('acc_expenses_amount_chk', sql`${t.amount} > 0`),
  check('acc_expenses_state_chk', sql`${t.state} in ('pending','posted','void')`),
]);

/** «إيراد متنوع» OI-YYYY-NNNNNN. */
export const accOtherIncome = pgTable('acc_other_income', {
  id: id(),
  incomeNo: text().notNull().unique(),
  categoryId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  treasuryId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  payer: text(),
  ...cashDoc(),
}, (t) => [
  index('acc_other_income_date_idx').on(t.date),
  check('acc_other_income_amount_chk', sql`${t.amount} > 0`),
  check('acc_other_income_state_chk', sql`${t.state} in ('posted','void')`),
]);

/** «إيداع نقدية» / «سحب نقدية» / «تحويل» CT-YYYY-NNNNNN. */
export const accCashTransfers = pgTable('acc_cash_transfers', {
  id: id(),
  transferNo: text().notNull().unique(),
  kind: text().$type<'in' | 'out' | 'transfer'>().notNull(),
  fromId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  toId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  ...cashDoc(),
}, (t) => [
  index('acc_cash_transfers_date_idx').on(t.date),
  check('acc_cash_transfers_amount_chk', sql`${t.amount} > 0`),
  check('acc_cash_transfers_kind_chk', sql`${t.kind} in ('in','out','transfer')`),
  check('acc_cash_transfers_state_chk', sql`${t.state} in ('posted','void')`),
  check('acc_cash_transfers_diff_chk', sql`${t.fromId} <> ${t.toId}`),
]);

/** A manual journal's Idempotency-Key (a concurrent replay finds the winner's entry; acc_entries is append-only). */
export const accJournalKeys = pgTable('acc_journal_keys', {
  key: text().primaryKey(),
  entryId: integer().notNull().references(() => accEntries.id, { onDelete: 'restrict' }),
  /** the request's body (a replay with another body under the key is 409) */
  fingerprint: jsonb().$type<Record<string, unknown>>(),
  createdAt: ts().notNull().defaultNow(),
});

/** An expense's photo or receipt (bytes checked by their magic numbers; ACC_LIMITS). */
export const accAttachments = pgTable('acc_attachments', {
  id: id(),
  mime: text().notNull(),
  size: integer().notNull(),
  data: bytea().notNull(),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [check('acc_attachments_mime_chk', sql`${t.mime} in ('image/png','image/jpeg','image/webp','application/pdf')`)]);

/* ------------------------------------------------------------------ ACC-2 (docs/ACCOUNTING.md §16–§20; tenant migration 0026) */

/** «الأرصدة الافتتاحية»: one run of the wizard (its entry against 3104, its vendors' opening bills), keyed by Idempotency-Key. */
export const accOpenings = pgTable('acc_openings', {
  id: id(),
  date: day().notNull(),
  memo: text(),
  entryId: integer().references(() => accEntries.id, { onDelete: 'restrict' }),
  idempotencyKey: text().unique(),
  /** the request's body (a replay with another body under the key is 409) */
  fingerprint: jsonb().$type<Record<string, unknown>>(),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
});

/**
 * «فاتورة مورد» VB-YYYY-NNNNNN: `receipt` (clears goods receipts' 2105 against 2101, the difference to 5104), `expense`
 * (on credit: its lines' accounts against 2101) or `opening` (a vendor's opening balance: 3104 against 2101). `paid_amount`
 * = Σ its allocations (kept under the vendor's lock).
 */
export const accVendorBills = pgTable('acc_vendor_bills', {
  id: id(),
  billNo: text().notNull().unique(),
  vendorId: integer().notNull().references(() => invSuppliers.id, { onDelete: 'restrict' }),
  kind: text().$type<VendorBillKind>().notNull(),
  date: day().notNull(),
  dueDate: day().notNull(),
  reference: text(),
  note: text(),
  amount: money().notNull(),
  /** receipt: the received value cleared from 2105 */
  grni: money().notNull().default(0),
  paidAmount: money().notNull().default(0),
  state: text().$type<VendorDocState>().notNull().default('posted'),
  attachmentId: integer().references((): AnyPgColumn => accAttachments.id, { onDelete: 'restrict' }),
  openingId: integer().references(() => accOpenings.id, { onDelete: 'restrict' }),
  idempotencyKey: text().unique(),
  voidReason: text(),
  voidedBy: integer(),
  voidedAt: ts(),
  ...std,
}, (t) => [
  index('acc_vendor_bills_vendor_idx').on(t.vendorId, t.dueDate),
  index('acc_vendor_bills_date_idx').on(t.date),
  uniqueIndex('acc_vendor_bills_attachment_uq').on(t.attachmentId).where(sql`${t.attachmentId} is not null`),
  check('acc_vendor_bills_amount_chk', sql`${t.amount} > 0`),
  check('acc_vendor_bills_paid_chk', sql`${t.paidAmount} >= 0 and ${t.paidAmount} <= ${t.amount}`),
  check('acc_vendor_bills_kind_chk', sql`${t.kind} in ('receipt','expense','opening')`),
  check('acc_vendor_bills_state_chk', sql`${t.state} in ('posted','void')`),
  check('acc_vendor_bills_due_chk', sql`${t.dueDate} >= ${t.date}`),
]);

/** An `expense` bill's lines: what was bought on credit, per account. */
export const accVendorBillLines = pgTable('acc_vendor_bill_lines', {
  id: id(),
  billId: integer().notNull().references(() => accVendorBills.id, { onDelete: 'restrict' }),
  accountId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  amount: money().notNull(),
  memo: text(),
}, (t) => [index('acc_vendor_bill_lines_bill_idx').on(t.billId), check('acc_vendor_bill_lines_amount_chk', sql`${t.amount} > 0`)]);

/** The goods receipts a `receipt` bill covers: one live bill per receipt (`active` false once the bill is void). */
export const accVendorBillReceipts = pgTable('acc_vendor_bill_receipts', {
  id: id(),
  billId: integer().notNull().references(() => accVendorBills.id, { onDelete: 'restrict' }),
  receiptId: integer().notNull().references(() => invReceipts.id, { onDelete: 'restrict' }),
  /** the receipt's received value (Σ round2(qty × unit cost) of its moves) when it was billed */
  grni: money().notNull(),
  active: boolean().notNull().default(true),
}, (t) => [
  uniqueIndex('acc_vendor_bill_receipts_active_uq').on(t.receiptId).where(sql`${t.active}`),
  index('acc_vendor_bill_receipts_bill_idx').on(t.billId),
]);

/** «سداد مورد» VP-YYYY-NNNNNN: Dr 2101 / Cr the treasury; `unallocated_amount` = what no bill holds (the vendor's advance). */
export const accVendorPayments = pgTable('acc_vendor_payments', {
  id: id(),
  paymentNo: text().notNull().unique(),
  vendorId: integer().notNull().references(() => invSuppliers.id, { onDelete: 'restrict' }),
  treasuryId: integer().notNull().references(() => accAccounts.id, { onDelete: 'restrict' }),
  sessionId: integer().references(() => cashSessions.id, { onDelete: 'restrict' }),
  date: day().notNull(),
  amount: money().notNull(),
  unallocatedAmount: money().notNull().default(0),
  reference: text(),
  note: text(),
  state: text().$type<VendorDocState>().notNull().default('posted'),
  idempotencyKey: text().unique(),
  voidReason: text(),
  voidedBy: integer(),
  voidedAt: ts(),
  ...std,
}, (t) => [
  index('acc_vendor_payments_vendor_idx').on(t.vendorId),
  index('acc_vendor_payments_date_idx').on(t.date),
  index('acc_vendor_payments_session_idx').on(t.sessionId).where(sql`${t.sessionId} is not null`),
  check('acc_vendor_payments_amount_chk', sql`${t.amount} > 0`),
  check('acc_vendor_payments_unallocated_chk', sql`${t.unallocatedAmount} >= 0 and ${t.unallocatedAmount} <= ${t.amount}`),
  check('acc_vendor_payments_state_chk', sql`${t.state} in ('posted','void')`),
]);

/** A payment's part on a bill (deleted when either is voided: the payment's part then returns to it / the bill reopens). */
export const accVendorAllocations = pgTable('acc_vendor_allocations', {
  id: id(),
  paymentId: integer().notNull().references(() => accVendorPayments.id, { onDelete: 'restrict' }),
  billId: integer().notNull().references(() => accVendorBills.id, { onDelete: 'restrict' }),
  amount: money().notNull(),
  createdAt: ts().notNull().defaultNow(),
  createdBy: integer(),
}, (t) => [
  uniqueIndex('acc_vendor_allocations_uq').on(t.paymentId, t.billId),
  index('acc_vendor_allocations_bill_idx').on(t.billId),
  check('acc_vendor_allocations_amount_chk', sql`${t.amount} > 0`),
]);

/* ------------------------------------------------------------------ the desktop's offline work (docs/DESKTOP-OFFLINE-PLAN.md) */

/**
 * One row, made by the migration: its `epoch` is new whenever the database is (a center reset rebuilds it, platform/wipe), so a PC's
 * snapshot and operations from before a reset are recognized without anything having to remember to change it.
 */
export const offlineState = pgTable('offline_state', {
  id: smallint().primaryKey().default(1),
  epoch: uuid().notNull().defaultRandom(),
  createdAt: ts().notNull().defaultNow(),
}, () => [check('offline_state_one_chk', sql`"offline_state"."id" = 1`)]);

/** A staff member's offline PIN, as a scrypt verifier (offline/pins.ts): it travels to the center's approved PCs inside their encrypted snapshot. */
export const staffPins = pgTable('staff_pins', {
  userId: integer().primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  verifier: text().notNull(),
  setBy: integer().references(() => users.id, { onDelete: 'set null' }),
  setAt: ts().notNull().defaultNow(),
});

/**
 * Every operation a PC sent (offline/ops.ts). `op_uuid` is the key: a replay answers from this row. The same UUID with another body is a
 * row of its own (`conflict_of`), for review, and never runs. Nothing here is deleted.
 */
export const offlineOps = pgTable('offline_ops', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  opUuid: uuid().notNull(),
  bodyHash: text().notNull(),
  conflictOf: bigint({ mode: 'number' }).references((): AnyPgColumn => offlineOps.id, { onDelete: 'restrict' }),
  deviceId: integer().notNull().references(() => pcDevices.id, { onDelete: 'restrict' }),
  v: integer().notNull(),
  kind: text().notNull(),
  epoch: uuid().notNull(),
  staffId: integer().notNull(),
  /** the PC's clock, the offset it sent, and the time they give (or the server's, within the skew allowed) */
  clientAt: ts().notNull(),
  offsetMs: bigint({ mode: 'number' }).notNull(),
  occurredAt: ts().notNull(),
  offlineNo: text(),
  body: jsonb().$type<Record<string, unknown>>().notNull(),
  /** what a manager applied in place of `body`, which stays as the PC sent it */
  correctedBody: jsonb().$type<Record<string, unknown>>(),
  /** why it has no valid proof of who worked, whatever `reason` says; null = it has one */
  attribution: text(),
  state: text().$type<OfflineOpState>().notNull(),
  /** took effect on the books */
  applied: boolean().notNull().default(false),
  /** still waits for a manager (a review, or an applied operation that asks to be looked at) */
  open: boolean().notNull().default(false),
  reason: text().$type<OfflineReason>(),
  code: text(),
  message: text(),
  result: jsonb().$type<Record<string, unknown>>(),
  /** what it made */
  recordModel: text(),
  recordId: integer(),
  receivedAt: ts().notNull().defaultNow(),
  resolution: text().$type<'applied' | 'dismissed' | 'acknowledged'>(),
  resolutionNote: text(),
  resolvedBy: integer(),
  resolvedAt: ts(),
}, (t) => [
  uniqueIndex('offline_ops_uuid_uq').on(t.opUuid).where(sql`${t.conflictOf} is null`),
  uniqueIndex('offline_ops_uuid_body_uq').on(t.opUuid, t.bodyHash),
  index('offline_ops_open_idx').on(t.id).where(sql`${t.open}`),
  index('offline_ops_held_idx').on(t.id).where(sql`${t.state} = 'held'`),
  index('offline_ops_record_idx').on(t.recordModel, t.recordId),
  index('offline_ops_device_idx').on(t.deviceId, t.id).where(sql`${t.conflictOf} is null`),
  check('offline_ops_state_chk', sql`${t.state} in ('applied','review','held','resolved')`),
  check('offline_ops_resolution_chk', sql`${t.resolution} is null or ${t.resolution} in ('applied','dismissed','acknowledged')`),
]);
