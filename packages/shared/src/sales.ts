/**
 * Sales signals of the self-serve trials (owner decisions 2026-10-24; docs/CONTRACTS.md «Sales — the new-trial alert
 * and activation tracking»):
 *  - the new-trial alert: when a signup reaches `done`, ONE WhatsApp-or-SMS message to the sales phone through
 *    mediafish's send_notification (the «ECMS Notification Template» `sales_new_trial`, module mf_ecms_billing_otp
 *    19.0.1.6.0), so sales can call the new center within 24 h — off by default (platform setting `sales`);
 *  - activation: whether a center really started using ECMS Pro in its first days — counts and first timestamps read
 *    hourly from the center's own database (platform table `tenant_activity`, platform migration 0019). `activated` =
 *    its first attendance within ACTIVATION_WINDOW_HOURS of the center's creation;
 *  - the getting-started messages (owner decision 2026-10-30): at most two WhatsApp-or-SMS messages to the owner of a
 *    self-serve trial who ticked the marketing consent, while the center has not started (commerce/lifecycle/
 *    activation-nudges.ts) — off by default (platform setting `sales`).
 */
import type { L } from './i18n.js';

/* ------------------------------------------------------------------ the new-trial alert */

/** The template code mediafish renders (mf_ecms_billing_otp notification_template_defaults.py). */
export const SALES_NEW_TRIAL_TEMPLATE = 'sales_new_trial';

/**
 * The params ECMS always sends, short strings (the template's `param_names`): the center's Arabic name, the owner's
 * name and mobile (local 01xxxxxxxxx), the governorate's and the chosen plan's Arabic names, the signup's campaign
 * source («مباشر» without one).
 */
export const SALES_NEW_TRIAL_PARAMS = ['center', 'owner_name', 'owner_phone', 'governorate', 'plan', 'source'] as const;
export type SalesNewTrialParams = Record<(typeof SALES_NEW_TRIAL_PARAMS)[number], string>;

/** The sales phone the setting starts with (the owner's). */
export const SALES_ALERT_DEFAULT_PHONE = '+201125353363';

/** An E.164 number; one of Egypt (+20) must be an Egyptian mobile (010 / 011 / 012 / 015). */
export const SALES_PHONE_RE = /^\+[1-9]\d{7,14}$/;
const EG_E164_MOBILE_RE = /^\+201[0125]\d{8}$/;

/** Whether a sales phone is a mobile the alert can go to (the setting's schema uses the same check). */
export function isSalesPhone(phone: string): boolean {
  return SALES_PHONE_RE.test(phone) && (!phone.startsWith('+20') || EG_E164_MOBILE_RE.test(phone));
}

/* ------------------------------------------------------------------ the getting-started messages */

/** The template codes mediafish renders (mf_ecms_billing_otp 19.0.1.7.0): no students yet; students but no attendance. */
export const ACTIVATION_NUDGE_TEMPLATES = ['activation_students', 'activation_attendance'] as const;
export type ActivationNudgeTemplate = (typeof ACTIVATION_NUDGE_TEMPLATES)[number];
/** The params ECMS always sends: the center's name in the owner's language, the center's sign-in link. */
export const ACTIVATION_NUDGE_PARAMS = ['center', 'link'] as const;

/* ------------------------------------------------------------------ activation */

/** A center is activated when its first attendance is at most this long after its creation. */
export const ACTIVATION_WINDOW_HOURS = 72;

/** What tenant_activity.metrics holds: counts only (no personal data leaves the center's database). */
export interface TenantActivityMetrics {
  students: number;
  groups: number;
  /** class sessions whose attendance was taken */
  sessionsTaken: number;
  /** attendance rows (one per student and session) */
  attendanceMarks: number;
  /** payments (receipts) recorded */
  payments: number;
}

export const TENANT_ACTIVITY_METRICS = ['students', 'groups', 'sessionsTaken', 'attendanceMarks', 'payments'] as const satisfies readonly (keyof TenantActivityMetrics)[];

/**
 * A center's activation:
 *  - `activated`  its first attendance within the window (ACTIVATION_WINDOW_HOURS after its creation);
 *  - `late`       its first attendance after the window;
 *  - `waiting`    no attendance yet, still inside the window;
 *  - `inactive`   no attendance, the window is over.
 */
export const TENANT_ACTIVATION_STATES = ['activated', 'late', 'waiting', 'inactive'] as const;
export type TenantActivationState = (typeof TENANT_ACTIVATION_STATES)[number];

const ms = (v: Date | string): number => (v instanceof Date ? v.getTime() : Date.parse(v));

/** The activation of a center created at `createdAt` (the registry's `activation` field computes the same in SQL). */
export function activationState(createdAt: Date | string, firstAttendanceAt: Date | string | null, now: Date = new Date()): TenantActivationState {
  const end = ms(createdAt) + ACTIVATION_WINDOW_HOURS * 3_600_000;
  if (firstAttendanceAt !== null) return ms(firstAttendanceAt) <= end ? 'activated' : 'late';
  return now.getTime() < end ? 'waiting' : 'inactive';
}

/** The badge words of each state (the centers list's `activation` column, the center's «النشاط» card). */
export const TENANT_ACTIVATION_LABELS: Record<TenantActivationState, L> = {
  activated: { ar: 'بدأ العمل خلال 3 أيام', en: 'Started within 3 days' },
  late: { ar: 'بدأ العمل بعد 3 أيام', en: 'Started after 3 days' },
  waiting: { ar: 'في أيامه الأولى', en: 'In its first days' },
  inactive: { ar: 'لم يبدأ العمل بعد', en: 'Not started yet' },
};

/** GET API.platform.tenantActivity(id) (`tenant:read`): the center's «النشاط» card. */
export interface TenantActivityDto {
  tenantId: number;
  /** ISO: the center's creation (the window starts here) */
  createdAt: string;
  windowHours: number;
  /** ISO: the last read of the center's database; null = never read yet (a center that is not active is never read) */
  computedAt: string | null;
  /** null until the first read */
  metrics: TenantActivityMetrics | null;
  /** ISO timestamps of the first student, group, attendance and payment ever seen (null = none yet) */
  firstStudentAt: string | null;
  firstGroupAt: string | null;
  firstAttendanceAt: string | null;
  firstPaymentAt: string | null;
  /** null until the first read */
  activation: TenantActivationState | null;
  activated: boolean;
  hasStudents: boolean;
}

/**
 * The dashboard's activation figure (PlatformDashboardDto.activation): the centers created in the last `days` days
 * whose window is over, how many of them were activated, and those still inside their window.
 */
export interface PlatformActivationSummary {
  days: number;
  windowHours: number;
  /** created in the last `days` days, the window over (active or suspended centers) */
  centers: number;
  /** of `centers`: activated */
  activated: number;
  /** created less than `windowHours` ago (not counted in the rate) */
  waiting: number;
  /** activated ÷ centers × 100 (one decimal); null without centers */
  rate: number | null;
}
