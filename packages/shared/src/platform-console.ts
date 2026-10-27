/**
 * The platform admin console `/admin` (docs/SAAS-DESIGN.md §5.6): the dashboard, the menu badges, the alerts card and
 * platform staff. Shared contracts only (p1-0): A3 implements the endpoints (platform/{dashboard,staff}/**), W1 the
 * pages (features/admin/**). Engine lists (leads, signups, ops-alert…) use API.m / API.search instead.
 */
import type { LeadStatus } from './commerce.js';
import type { PlatformRole } from './platform-perms.js';
import type { PlatformActivationSummary } from './sales.js';
import type { UtmChannel } from './tracking.js';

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

/**
 * «حسب المصدر — آخر 30 يومًا» (Phase 7, P7-B): one row per channel (tracking.ts UTM_CHANNELS, the platform DB's
 * ecms_utm_channel of the row's `utm`): the form leads (demo / contact / pricing) created in the window, and the
 * signups created in it — of those, the ones whose center was created (`done`) and the ones that paid at least once.
 * A column is null for a role that may not read its model (leads: lead:read; the rest: signup:read).
 */
export interface PlatformSourceRow {
  channel: UtmChannel;
  leads: number | null;
  signups: number | null;
  centers: number | null;
  paying: number | null;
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
  /** Phase 7: the leads and signups by channel over the last `days` days (every channel listed; [] for a role that reads neither) */
  sources: { days: number; rows: PlatformSourceRow[] };
  /**
   * The activation of the centers created in the last 30 days (sales.ts; tenant_activity): «بدء العمل خلال 3 أيام».
   * null for a role that does not read the centers (`tenant:read`). Optional on the wire: an older API sends none.
   */
  activation?: PlatformActivationSummary | null;
  /** ISO timestamp of the live part of the answer */
  computedAt: string;
}

/** POST API.platform.opsAlertAck(id) (ops-alert:ack): the alert, closed; one already closed is answered unchanged. */
export interface PlatformAlertAckResponse extends PlatformAlertItem {
  /** ISO timestamp */
  ackedAt: string;
  ackedBy: number | null;
}

/* ------------------------------------------------------------------ health «الحالة» */

/** A center whose provisioning runs or failed (status `provisioning` / `failed`, or a migration error). */
export interface PlatformHealthProvisioning {
  tenantId: number;
  slug: string;
  status: string;
  /** the provisioning / migration error (no personal data) */
  error: string | null;
  /** ISO timestamp: when the center was created */
  since: string | null;
}

/** Today's (Africa/Cairo) OTP sends of one purpose against its daily budget (platform_settings.otp.budgets). */
export interface PlatformHealthOtp {
  purpose: string;
  /** codes handed to the provider today */
  sent: number;
  /** the purpose's daily budget; null = none */
  budget: number | null;
  /** sends the provider refused today */
  failed: number;
}

/** The ecms-site renderer as the API sees it (its loopback health with the site key, and the API's own purges). */
export interface PlatformHealthRenderer {
  /** ecms-site answered its health check with a loaded snapshot */
  up: boolean;
  /** the snapshot's epoch, and the platform scope's committed epoch (`site_state`): equal once a purge went through */
  epoch: number | null;
  committedEpoch: number | null;
  cacheEntries: number | null;
  cacheBytes: number | null;
  /** ISO timestamp of the last purge this API process sent */
  lastPurgeAt: string | null;
  /** purges sent / failed by this API process today (Cairo; counters restart with the process) */
  purgesToday: number | null;
  purgeFailuresToday: number | null;
  /** open `purge_failed` alerts */
  openAlerts: number;
}

/** pg_stat_activity of this API's own database roles only (never another client's sessions on a shared server). */
export interface PlatformHealthDb {
  total: number;
  active: number;
  idle: number;
  idleInTx: number;
  /** the server's max_connections; null when it cannot be read */
  max: number | null;
}

/** A periodic job of this API process (lifecycle tick, signup sweep, metrics rollup, scheduled publishing…). */
export interface PlatformHealthJob {
  name: string;
  /** ISO timestamp of the last finished run; null = not run since the process started */
  lastRunAt: string | null;
  ok: boolean;
  error: string | null;
}

/** One server-relay provider of this API process (Phase 7, P7-B): what it sent since the process started. */
export interface PlatformHealthRelayProvider {
  provider: 'ga4' | 'meta' | 'tiktok';
  /** accepted by the provider (GA4: any 2xx; TikTok: `code: 0`) */
  sent: number;
  /** refused or unreachable (each try of a retried event counts) */
  failed: number;
  /** retries scheduled (signup and purchase events: 30 s, then 5 min) */
  retried: number;
  /** the HTTP status of the last answer (null: none yet, or no answer) */
  lastStatus: number | null;
  /** ISO timestamp */
  lastAt: string | null;
}

/**
 * The ad tracking of this API process (Phase 7, P7-B; counters restart with the process): the relay's providers, its
 * queue, and the CSP violations the tag pages reported (`POST /api/public/csp-report`: directive + blocked origin only).
 */
export interface PlatformHealthTracking {
  /** ISO timestamp: since when the counters run */
  since: string;
  /** events waiting in the relay's queue */
  pending: number;
  /** events dropped because the queue was full */
  dropped: number;
  providers: PlatformHealthRelayProvider[];
  csp: {
    reports: number;
    /** the most frequent `<directive> <blocked origin>` keys */
    top: { key: string; count: number }[];
    /** reports beyond the kept keys */
    other: number;
  };
}

/** GET API.platform.health (ops-alert:read): /admin/health «الحالة». No personal data. */
export interface PlatformHealthDto {
  /** ISO timestamp */
  computedAt: string;
  provisioning: PlatformHealthProvisioning[];
  otp: PlatformHealthOtp[];
  /** OTP_DELIVERY of this API (off | log | odoo) and the Odoo environment (read-only, from env) */
  otpDelivery: string;
  odooEnvironment: string | null;
  /**
   * The host of ODOO_API_URL (`erp.example.com` or `host:port`): never the scheme, the path, a user-info part, a query
   * or a key; null when Odoo is not configured on this server.
   */
  odooHost: string | null;
  /** null = the site process is off on this server (SITE_DATABASE_URL unset) */
  renderer: PlatformHealthRenderer | null;
  /** null = pg_stat_activity could not be read */
  db: PlatformHealthDb | null;
  jobs: PlatformHealthJob[];
  /** Phase 7 (P7-B): the ad tracking relay and the tag pages' CSP reports; absent from an older API */
  tracking?: PlatformHealthTracking;
  /** «إعادة تهيئة المركز وحذفه» (center-wipe.ts): the live and failed wipe jobs, the safety dumps kept; absent from an older API */
  wipes?: PlatformHealthWipes;
}

/** /admin/health «إعادة تهيئة المراكز وحذفها»: no personal data. */
export interface PlatformHealthWipes {
  jobs: {
    id: number;
    tenantId: number;
    slug: string;
    kind: string;
    state: string;
    step: string | null;
    /** ISO timestamp of the job's last change */
    updatedAt: string;
    /** running (or queued) for more than WIPE_STUCK_MINUTES */
    stuck: boolean;
  }[];
  /** safety dumps not deleted yet: how many, their bytes, the next expiry (ISO) */
  dumps: { count: number; bytes: number; nextExpiry: string | null };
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

/* ------------------------------------------------------------------ two-step verification (A4, Phase 2) */

/**
 * «التحقق بخطوتين» of a platform staff member (RFC 6238 TOTP: SHA-1, 6 digits, 30 s, ±1 step; `auth/totp.ts` over
 * node:crypto). The secret is sealed in `platform_admins.totp_sealed` (secret-box `v1.*`), recovery codes are stored as
 * hashes only (`recovery_hashes`). TOTP_REQUIRED_ROLES (owner, accounting) must enrol before billing goes live: the
 * readiness item `totp_enrolled` (saas-billing.ts) lists who has not.
 * Sign-in: `LoginRequest.totp` carries the code (or a recovery code) once the password is right; without it a TOTP
 * user gets 401 `totp_required` (nothing else is said), a wrong one 401 `totp_invalid` (counts as a failed login).
 */
export interface PlatformTotpStatus {
  enabled: boolean;
  /** the member's role is in TOTP_REQUIRED_ROLES */
  required: boolean;
  /** unused recovery codes left */
  recoveryCodesLeft: number;
}

/** POST API.auth.totp.setup: a new PENDING secret (replaces an unconfirmed one); confirm turns it on. */
export interface PlatformTotpSetupResponse {
  /** base32, for typing by hand (shown once) */
  secret: string;
  /** `otpauth://totp/ECMS%20Pro:<email>?secret=…&issuer=ECMS%20Pro` (the QR is drawn by the browser; no third party) */
  otpauthUrl: string;
}

/** POST API.auth.totp.confirm / recoveryCodes: a current 6-digit code. */
export interface PlatformTotpConfirmRequest {
  code: string;
}

/** The recovery codes, shown ONCE (10 codes `xxxx-xxxx`); only their hashes are kept. */
export interface PlatformTotpRecoveryCodes {
  recoveryCodes: string[];
}

/**
 * POST API.auth.totp.disable: the password and a current code (or a recovery code). Refused (403 `totp_mandatory`) for a
 * required role while billing is live. Also the body of POST API.platform.staff.resetTotp(id) when the owner resets
 * their OWN account (another member's reset has no body).
 */
export interface PlatformTotpDisableRequest {
  password: string;
  code: string;
}

/**
 * Error codes of the TOTP endpoints and the TOTP sign-in step: `totp_required` / `totp_invalid` 401 at sign-in;
 * `totp_not_pending` 409 — no pending secret to confirm, or (disable / recovery codes) TOTP is not on; 409
 * `totp_already_enabled`; 403 `totp_platform_only`; 403 `totp_mandatory` — a required role (owner, accounting) cannot
 * turn it off while billing is live.
 */
export const PLATFORM_TOTP_ERROR_CODES = ['totp_required', 'totp_invalid', 'totp_not_pending', 'totp_already_enabled', 'totp_platform_only', 'totp_mandatory'] as const;
export type PlatformTotpErrorCode = (typeof PLATFORM_TOTP_ERROR_CODES)[number];

/* ------------------------------------------------------------------ errors */

/**
 * `ApiError.code` values of the console endpoints (staff, settings, secrets, alerts, a center created from a lead); the
 * API also sends {ar, en}.
 */
export const PLATFORM_CONSOLE_ERROR_CODES = [
  'staff_not_found', 'email_taken', 'invalid_mobile', 'last_owner',
  'setting_not_found', 'setting_read_only', 'setting_stale',
  'secret_not_found', 'secret_cli_only', 'secret_server_key_missing',
  'alert_not_found',
  'lead_not_found', 'lead_converted',
] as const;
export type PlatformConsoleErrorCode = (typeof PLATFORM_CONSOLE_ERROR_CODES)[number];
