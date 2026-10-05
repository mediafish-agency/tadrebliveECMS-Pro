/**
 * Center (tenant) database `ecms_t_<slug>`. Single file on purpose (drizzle-kit loads it standalone).
 * TS property names are camelCase and MUST match the registry field keys in @ecms/shared;
 * columns are snake_case via `casing: 'snake_case'`.
 *
 * Bootstrap SQL (pg_trgm, ecms_norm()) and the student_balances view + trigram indexes live in the
 * hand-edited migration drizzle/tenant/0000_*.sql (prepended / appended to generated DDL).
 */
import { sql } from 'drizzle-orm';
import type { NavPrefs, NotifCategory, NotificationPrefs, NotifKind, NotifParams, NotifSeverity } from '@ecms/shared';
import {
  bigint, boolean, check, date, index, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, time, timestamp, uniqueIndex,
} from 'drizzle-orm/pg-core';

const ts = () => timestamp({ withTimezone: true });
const money = () => numeric({ precision: 12, scale: 2, mode: 'number' });
const day = () => date({ mode: 'string' });
const id = () => integer().primaryKey().generatedByDefaultAsIdentity();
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
  receiptPaper: text().$type<'a5' | '80mm'>().notNull().default('a5'),
  paymentMethods: text().array().notNull().default(sql`'{cash,vodafone_cash,instapay}'::text[]`),
  showPiasters: boolean().notNull().default(false),
  defaultPlanId: integer(),
  waAbsenceTemplate: text(),
  waDueTemplate: text(),
  extra: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [check('center_settings_singleton', sql`${t.id} = 1`)]);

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
  active: boolean().notNull().default(true),
  searchText: text().generatedAlwaysAs(sql`ecms_norm(code || ' ' || name_ar || ' ' || coalesce(name_en,'') || ' ' || coalesce(phone,'') || ' ' || coalesce(guardian_phone,'') || ' ' || coalesce(national_id,'') || ' ' || coalesce(guardian_name,''))`),
  ...std,
}, (t) => [
  uniqueIndex('students_national_id_uq').on(t.nationalId).where(sql`${t.nationalId} is not null`),
  index('students_grade_idx').on(t.gradeId),
  index('students_status_idx').on(t.status),
  index('students_phone_idx').on(t.phone),
  index('students_guardian_phone_idx').on(t.guardianPhone),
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
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('attendance_session_student_uq').on(t.sessionId, t.studentId),
  index('attendance_student_date_idx').on(t.studentId, t.sessionDate),
  index('attendance_group_date_idx').on(t.groupId, t.sessionDate),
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
  ...std,
}, (t) => [
  index('payments_student_idx').on(t.studentId),
  index('payments_date_idx').on(t.paymentDate),
  check('payments_amount_chk', sql`${t.amount} > 0`),
]);

export const paymentAllocations = pgTable('payment_allocations', {
  id: id(),
  paymentId: integer().notNull().references(() => payments.id, { onDelete: 'cascade' }),
  installmentId: integer().notNull().references(() => installments.id, { onDelete: 'cascade' }),
  amount: money().notNull(),
}, (t) => [uniqueIndex('payment_allocations_uq').on(t.paymentId, t.installmentId), index('payment_allocations_inst_idx').on(t.installmentId)]);

/* ------------------------------------------------------------------ reminders */
/**
 * Every WhatsApp reminder sent to a guardian (absence / money due), with the exact text. `channel` is how it left:
 * 'wa_link' = a person tapped a wa.me link; a WhatsApp Business API sender would write 'wa_api' rows.
 */
export const reminderLog = pgTable('reminder_log', {
  id: id(),
  kind: text().$type<'absence' | 'due'>().notNull(),
  studentId: integer().notNull().references(() => students.id, { onDelete: 'cascade' }),
  phone: text().notNull(),
  message: text().notNull(),
  /** { sessionId?, date?, installmentIds? } */
  ref: jsonb().$type<{ sessionId?: number; date?: string; installmentIds?: number[] }>().notNull().default({}),
  channel: text().$type<'wa_link' | 'wa_api'>().notNull().default('wa_link'),
  sentBy: integer(),
  sentAt: ts().notNull().defaultNow(),
}, (t) => [index('reminder_log_kind_student_sent_idx').on(t.kind, t.studentId, t.sentAt.desc())]);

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
