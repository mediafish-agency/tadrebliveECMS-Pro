import type { L, Lang } from './i18n.js';
import type { M2O } from './model.js';
import type { ScheduleSlot } from './eg/calendar.js';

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
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  lang: 'ar', numerals: 'latn', theme: 'light', density: 'comfortable', pageSize: 80, home: '/', sidebarCollapsed: false, listPrefs: {},
};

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
  receiptPaper: 'a5' | '80mm';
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
}

export interface AttendanceSheet {
  session: SessionCard & { topic: string | null; startsAt: string; lateAfterMin: number };
  rows: AttendanceSheetRow[];
}

export interface AttendanceMark {
  studentId: number;
  status: AttendanceStatus;
  note?: string | null;
}
export interface SaveAttendanceRequest {
  marks: AttendanceMark[];
}
export interface SaveAttendanceResponse {
  saved: number;
  charged: number;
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

export interface ReceiptData {
  center: Pick<CenterSettings, 'nameAr' | 'nameEn' | 'logoUrl' | 'phone' | 'address' | 'receiptFooter' | 'receiptPaper'>;
  payment: { id: number; receiptNo: string; paymentDate: string; createdAt: string; amount: number; method: string; reference: string | null; state: string; notes: string | null };
  student: { id: number; code: string; name: string; phone: string | null };
  receivedBy: string | null;
  lines: { description: string; groupName: string | null; periodMonth: string | null; amount: number }[];
  balanceAfter: StudentBalance;
}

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
