/**
 * The platform admin console `/admin` (docs/SAAS-DESIGN.md §5.6): the dashboard, the menu badges, the alerts card and
 * platform staff. Shared contracts only (p1-0): A3 implements the endpoints (platform/{dashboard,staff}/**), W1 the
 * pages (features/admin/**). Engine lists (leads, signups, ops-alert…) use API.m / API.search instead.
 */
import type { LeadStatus } from './commerce.js';
import type { PlatformRole } from './platform-perms.js';

/* ------------------------------------------------------------------ dashboard (GET API.platform.dashboard) */

/**
 * The KPI cards, in display order (§5.6 "Dashboard KPIs"). Money is gross EGP unless the key says net (gross ÷ 1.14,
 * yearly prices ÷ 12 — saasMonthlyGross / saasNetOf); MRR counts billable subscriptions that are active or past_due.
 */
export const PLATFORM_KPI_KEYS = [
  'mrr_gross', 'mrr_net', 'arr', 'paying_centers', 'trials', 'trials_ending_7d', 'conversion_30d', 'conversion_90d', 'churn_30d',
  'collected_month', 'outstanding',
] as const;
export type PlatformKpiKey = (typeof PLATFORM_KPI_KEYS)[number];

/** How a KPI value is formatted: EGP amount, a count, a percentage (0–100) or milliseconds. */
export type PlatformKpiUnit = 'egp' | 'count' | 'pct' | 'ms';

export interface PlatformKpi {
  key: PlatformKpiKey;
  unit: PlatformKpiUnit;
  /** null = not available yet (e.g. collected / outstanding before billing is live in Phase 2) */
  value: number | null;
  /** the same KPI 30 days earlier (from platform_metrics_daily) for the trend arrow; null when unknown */
  previous: number | null;
}

/** The signup funnel over the last 30 days: started → verified → provisioned → first login → paid. */
export const PLATFORM_FUNNEL_STEPS = ['started', 'verified', 'provisioned', 'first_login', 'paid'] as const;
export type PlatformFunnelStep = (typeof PLATFORM_FUNNEL_STEPS)[number];

/** Core Web Vitals p75 of the public sites over the last 28 days (web_vitals_daily); null without beacons. */
export interface PlatformWebVitals {
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
  /** beacons counted */
  samples: number;
}

/** One day of platform_metrics_daily for the charts (the keys the daily job writes; missing = 0). */
export interface PlatformMetricsDay {
  /** 'YYYY-MM-DD' (Africa/Cairo) */
  day: string;
  metrics: Partial<Record<'mrr_gross' | 'mrr_net' | 'paying' | 'trialing' | 'past_due' | 'read_only' | 'locked' | 'signups' | 'conversions' | 'churned' | 'collected', number>>;
}

export type OpsAlertSeverityLevel = 'info' | 'warning' | 'critical';

/** An open ops_alerts row («تحتاج متابعة»; acknowledged with ops-alert:ack through the engine model `ops-alert`). */
export interface PlatformAlertItem {
  id: number;
  kind: string;
  severity: OpsAlertSeverityLevel;
  /** a center slug, an OTP purpose… ('' when nothing more specific) */
  subject: string;
  /** ISO timestamps */
  firstAt: string;
  lastAt: string;
  count: number;
  /** no personal data */
  details: Record<string, unknown>;
}

/** GET API.platform.dashboard (`dashboard:read`). */
export interface PlatformDashboardDto {
  kpis: PlatformKpi[];
  funnel: { days: number; steps: { step: PlatformFunnelStep; count: number }[] };
  leadsByStatus: { status: LeadStatus; count: number }[];
  webVitals: PlatformWebVitals;
  /** the last 90 days, oldest first */
  series: PlatformMetricsDay[];
  /** open alerts, critical first, then the most recent (at most 20) */
  alerts: PlatformAlertItem[];
  /** ISO timestamp of the live part of the answer */
  computedAt: string;
}

/** POST API.platform.opsAlertAck(id) (ops-alert:ack): the alert, closed; one already closed is answered unchanged. */
export interface PlatformAlertAckResponse extends PlatformAlertItem {
  /** ISO timestamp */
  ackedAt: string;
  ackedBy: number | null;
}

/** GET API.platform.badges: the menu counters (polled; each is 0 for a role that may not read the model). */
export interface PlatformBadges {
  /** leads with status `new` */
  leadsNew: number;
  /** signups with status `awaiting_approval` */
  signupsAwaiting: number;
  /** open ops alerts (acked_at is null) */
  alertsOpen: number;
}

/* ------------------------------------------------------------------ staff «فريق المنصة» (staff:manage, owner only) */

/**
 * POST API.platform.staff.create. The engine model `platform-admin` lists and edits staff (name, role, phone,
 * archive) but never creates them: only this endpoint does, because it answers the one-time password.
 */
export interface PlatformStaffCreateRequest {
  name: string;
  email: string;
  role: PlatformRole;
  /** Egyptian mobile in any accepted spelling, or null */
  phone?: string | null;
}

/** The generated password is shown ONCE (as users.service.ts does for center staff) and never stored in clear. */
export interface PlatformStaffCreateResponse {
  id: number;
  oneTimePassword: string;
}

/** POST API.platform.staff.resetPassword(id): a new one-time password; the member's sessions are revoked. */
export interface PlatformStaffResetPasswordResponse {
  oneTimePassword: string;
}

/* ------------------------------------------------------------------ errors */

/** `ApiError.code` values of the console endpoints (staff, settings, secrets, alerts); the API also sends {ar, en}. */
export const PLATFORM_CONSOLE_ERROR_CODES = [
  'staff_not_found', 'email_taken', 'invalid_mobile', 'last_owner',
  'setting_not_found', 'setting_read_only', 'setting_stale',
  'secret_not_found', 'secret_cli_only', 'secret_server_key_missing',
  'alert_not_found',
] as const;
export type PlatformConsoleErrorCode = (typeof PLATFORM_CONSOLE_ERROR_CODES)[number];
