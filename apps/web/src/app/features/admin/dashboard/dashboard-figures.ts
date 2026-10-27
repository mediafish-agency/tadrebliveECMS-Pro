/**
 * Pure figures of the /admin dashboard (no Angular): KPI meta and trends, the 90-day series, the signup funnel and the
 * activation under it, the Web Vitals ratings and the fallback built from engine read_group answers while GET API.platform.dashboard is not
 * served yet. Unit-tested in dashboard-figures.spec.ts.
 */
import {
  LEAD_STATUSES, PLATFORM_FUNNEL_STEPS, PLATFORM_KPI_KEYS, SAAS_BILLING_OP_KINDS, SAAS_ORDER_NUMBER_RE, SAAS_ORDER_RECONCILE_FINDINGS, SAAS_RECONCILE_MISMATCHES,
  type LeadStatus, type OpsAlertSeverityLevel, type PlatformAlertItem, type PlatformDashboardDto, type PlatformFunnelStep,
  type PlatformActivationSummary, type PlatformKpi, type PlatformKpiKey, type PlatformKpiUnit, type PlatformMetricsDay,
} from '@ecms/shared';
import type { DisplayText } from '../../../engine/display/display-text';
import { encodeJson } from '../../../engine/domain/url-state';
import { odooCodeKey } from '../settings/odoo-checklist';

export type KpiTone = 'ok' | 'warn' | 'bad' | 'info' | 'primary';

/** The two KPI rows of the dashboard: money, then centers and conversion. */
export type KpiGroupKey = 'revenue' | 'centers';

interface KpiMeta {
  /** its row; null = shown inside another tile (conversion over 90 days is the 30-day tile's second line) */
  group: KpiGroupKey | null;
  icon: string;
  unit: PlatformKpiUnit;
  /** a rise is good news (MRR) or bad news (churn, outstanding) */
  upIsGood: boolean;
  /** where the tile leads (router link), if anywhere */
  link?: string;
}

/** Display meta of every KPI of PLATFORM_KPI_KEYS (the API sends the unit too; this is the fallback and the icon). */
export const KPI_META: Record<PlatformKpiKey, KpiMeta> = {
  mrr_gross: { group: 'revenue', icon: 'banknote', unit: 'egp', upIsGood: true },
  mrr_net: { group: 'revenue', icon: 'receipt-text', unit: 'egp', upIsGood: true },
  arr: { group: 'revenue', icon: 'trending-up', unit: 'egp', upIsGood: true },
  paying_centers: { group: 'centers', icon: 'building-2', unit: 'count', upIsGood: true, link: '/subscriptions' },
  trials: { group: 'centers', icon: 'hourglass', unit: 'count', upIsGood: true, link: '/subscriptions' },
  trials_ending_7d: { group: 'centers', icon: 'alarm-clock', unit: 'count', upIsGood: false, link: '/subscriptions' },
  conversion_30d: { group: 'centers', icon: 'percent', unit: 'pct', upIsGood: true },
  conversion_90d: { group: null, icon: 'percent', unit: 'pct', upIsGood: true },
  churn_30d: { group: 'centers', icon: 'user-minus', unit: 'pct', upIsGood: false },
  collected_month: { group: 'revenue', icon: 'wallet', unit: 'egp', upIsGood: true },
  outstanding: { group: 'revenue', icon: 'clock-alert', unit: 'egp', upIsGood: false },
};

/**
 * The two KPI rows, five tiles each (equal widths on a desktop): money first, then centers and conversion. The 90-day
 * conversion is the 30-day tile's second line (KPI_SECOND_LINE), so neither row has a lone tile.
 */
export const KPI_GROUPS: readonly { key: KpiGroupKey; keys: readonly PlatformKpiKey[] }[] = [
  { key: 'revenue', keys: ['mrr_gross', 'mrr_net', 'arr', 'collected_month', 'outstanding'] },
  { key: 'centers', keys: ['paying_centers', 'trials', 'trials_ending_7d', 'conversion_30d', 'churn_30d'] },
];

/** A tile whose second line is another KPI instead of the trend (conversion 30 days → 90 days). */
export const KPI_SECOND_LINE: Partial<Record<PlatformKpiKey, PlatformKpiKey>> = { conversion_30d: 'conversion_90d' };

/** The KPIs of each row (orderedKpis: a missing key shows as «—»). */
export function kpiGroups(kpis: readonly PlatformKpi[] | null | undefined): { key: KpiGroupKey; kpis: PlatformKpi[] }[] {
  const byKey = new Map(orderedKpis(kpis).map((k) => [k.key, k]));
  return KPI_GROUPS.map((g) => ({ key: g.key, kpis: g.keys.map((k) => byKey.get(k)!) }));
}

/** Every KPI by key (the second lines read their value here). */
export function kpiByKey(kpis: readonly PlatformKpi[] | null | undefined): ReadonlyMap<PlatformKpiKey, PlatformKpi> {
  return new Map(orderedKpis(kpis).map((k) => [k.key, k]));
}

/** Percentage change against the previous value (null when either is unknown or the base is 0). */
export function kpiDelta(value: number | null, previous: number | null): number | null {
  if (value === null || previous === null || previous === 0) return null;
  return Math.round(((value - previous) / Math.abs(previous)) * 1000) / 10;
}

/**
 * Tile tone: red only for money that is owed or a number that is bad news when it is not zero (DESIGN.md: red is a
 * signal); amber for trials about to end; neutral otherwise.
 */
export function kpiTone(k: Pick<PlatformKpi, 'key' | 'value'>): KpiTone {
  if (k.value === null || k.value === 0) return 'primary';
  if (k.key === 'outstanding') return 'bad';
  if (k.key === 'trials_ending_7d' || k.key === 'churn_30d') return 'warn';
  return 'primary';
}

/** The KPI list in display order, whatever the API sent (a missing key shows as «—»). */
export function orderedKpis(kpis: readonly PlatformKpi[] | null | undefined): PlatformKpi[] {
  const byKey = new Map((kpis ?? []).map((k) => [k.key, k]));
  return PLATFORM_KPI_KEYS.map((key) => byKey.get(key) ?? { key, unit: KPI_META[key].unit, value: null, previous: null });
}

/* ------------------------------------------------------------------ 90-day series */

export type SeriesKey = keyof PlatformMetricsDay['metrics'];

/** The small multiples under the KPIs, one measure each (one axis per chart, never two scales on one). */
export const SERIES_CHARTS: readonly { key: SeriesKey; unit: PlatformKpiUnit }[] = [
  { key: 'mrr_gross', unit: 'egp' },
  { key: 'paying', unit: 'count' },
  { key: 'trialing', unit: 'count' },
  { key: 'signups', unit: 'count' },
  { key: 'conversions', unit: 'count' },
  { key: 'churned', unit: 'count' },
];

export interface SeriesPoint {
  day: string;
  value: number;
}

/** One measure over the days, oldest first; a day without the key counts 0. */
export function seriesPoints(series: readonly PlatformMetricsDay[] | null | undefined, key: SeriesKey): SeriesPoint[] {
  return [...(series ?? [])]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((d) => ({ day: d.day, value: Number(d.metrics[key] ?? 0) || 0 }));
}

/** A clean axis maximum ≥ max: 1, 2, 2.5, 5 × 10^n (0 → 1). */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= max) return m * pow;
  return 10 * pow;
}

export interface PlotGeometry {
  /** the line through every point */
  line: string;
  /** the area under it, closed on the baseline */
  area: string;
  /** x, y of each point (same order as the points) */
  xy: { x: number; y: number }[];
  max: number;
}

/**
 * SVG geometry of a single-series line in a `w` × `h` box (y grows downwards; the baseline is y = h). Time runs left
 * to right in the data; the template mirrors it in RTL with a CSS transform, so a path is computed once.
 */
export function plotGeometry(points: readonly SeriesPoint[], w: number, h: number): PlotGeometry {
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  if (!points.length) return { line: '', area: '', xy: [], max };
  const step = points.length > 1 ? w / (points.length - 1) : 0;
  const xy = points.map((p, i) => ({ x: round1(points.length > 1 ? i * step : w / 2), y: round1(h - (Math.max(0, p.value) / max) * h) }));
  const line = xy.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
  const area = `${line} L${xy[xy.length - 1]!.x} ${h} L${xy[0]!.x} ${h} Z`;
  return { line, area, xy, max };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/* ------------------------------------------------------------------ funnel */

export interface FunnelRow {
  step: PlatformFunnelStep;
  count: number;
  /** bar length, % of the first step (the widest) */
  pct: number;
  /** share of the previous step that got here (null for the first step or after a 0) */
  fromPrevious: number | null;
}

export function funnelRows(funnel: PlatformDashboardDto['funnel'] | null | undefined): FunnelRow[] {
  const byStep = new Map((funnel?.steps ?? []).map((s) => [s.step, s.count]));
  const counts = PLATFORM_FUNNEL_STEPS.map((step) => ({ step, count: byStep.get(step) ?? 0 }));
  const top = Math.max(1, ...counts.map((c) => c.count));
  return counts.map((c, i) => {
    const prev = i ? counts[i - 1]!.count : null;
    return {
      ...c,
      pct: c.count > 0 ? Math.max(1, Math.round((c.count / top) * 1000) / 10) : 0,
      fromPrevious: prev ? Math.round((c.count / prev) * 1000) / 10 : null,
    };
  });
}

/* ------------------------------------------------------------------ activation (sales.ts) */

export interface ActivationFigure extends PlatformActivationSummary {
  /** the bar's length (0–100) */
  pct: number;
}

/**
 * «بدء العمل خلال 3 أيام» under the funnel: the centers created in the last 30 days whose 72 hours are over and how
 * many took their first attendance within them; null when the API sends none (an older API, or a role that does not
 * read the centers).
 */
export function activationFigure(a: PlatformActivationSummary | null | undefined): ActivationFigure | null {
  if (!a) return null;
  return { ...a, pct: a.rate === null ? 0 : Math.min(100, Math.max(a.rate > 0 ? 1 : 0, a.rate)) };
}

/* ------------------------------------------------------------------ leads by status */

export interface LeadStatusRow {
  status: LeadStatus;
  count: number;
  pct: number;
}

export function leadStatusRows(rows: readonly { status: LeadStatus; count: number }[] | null | undefined): LeadStatusRow[] {
  const byStatus = new Map((rows ?? []).map((r) => [r.status, r.count]));
  const top = Math.max(1, ...LEAD_STATUSES.map((s) => byStatus.get(s) ?? 0));
  return LEAD_STATUSES.map((status) => {
    const count = byStatus.get(status) ?? 0;
    return { status, count, pct: count ? Math.max(1, Math.round((count / top) * 1000) / 10) : 0 };
  });
}

/* ------------------------------------------------------------------ Web Vitals */

export type VitalKey = 'lcp' | 'inp' | 'cls';
export type VitalRating = 'good' | 'needs' | 'poor' | 'unknown';

/** Core Web Vitals thresholds at p75 (web.dev): good ≤ first, poor > second. */
export const VITAL_THRESHOLDS: Record<VitalKey, [number, number]> = { lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25] };

export function vitalRating(key: VitalKey, value: number | null | undefined): VitalRating {
  if (value === null || value === undefined) return 'unknown';
  const [good, poor] = VITAL_THRESHOLDS[key];
  return value <= good ? 'good' : value <= poor ? 'needs' : 'poor';
}

/* ------------------------------------------------------------------ alerts */

/**
 * alert kinds with their own text (platform.alerts.kinds.*): every kind the API raises (apps/api/src/platform/ops-alerts.ts
 * OPS_ALERT_KINDS); a later one shows its code until it gets its words
 */
export const KNOWN_ALERT_KINDS: ReadonlySet<string> = new Set([
  'provisioning_failed', 'otp_failure_rate', 'otp_budget', 'reserved_slug_collision', 'purge_failed', 'tenant_without_subscription',
  'shadow_transition', 'cms_publish_failed',
  'billing_paused', 'billing_amount_mismatch', 'billing_overpaid', 'billing_refund_manual', 'billing_callback_forged', 'billing_reconcile',
  'billing_env_switch', 'billing_op_dead', 'billing_invoice_failed', 'billing_card_abuse', 'billing_card_setup',
  'site_payload_full', 'whatsapp_webhook_forged', 'lifecycle_failed', 'learning_storage_overshoot', 'learning_video_stuck', 'billing_renewal_refused',
  // center reset / delete (center-wipe.ts; subject `t:<id>`): a job stopped after the drop, a purge above the off-site
  // mirror's nightly delete cap, a deleted center's billing ops still unfinished
  'tenant_wipe_failed', 'offsite_delete_cap', 'center_delete_billing_pending',
]);
/** kinds whose subject is a center's slug */
const SLUG_SUBJECT_KINDS: ReadonlySet<string> = new Set(['provisioning_failed', 'reserved_slug_collision', 'tenant_without_subscription']);

/** OTP purposes an alert's subject can name (otp_budget, otp_failure_rate). */
const OTP_PURPOSE_SUBJECTS: ReadonlySet<string> = new Set(['signup', 'find_center', 'portal_login', 'password_reset', 'app_find_center', 'center_reset']);
/** billing_paused's own causes (billing-worker.ts: no Phase 2 add-on in the billing system, the lifecycle seam missing) */
const PAUSE_SUBJECTS: ReadonlySet<string> = new Set(['billing_addon', 'payment_sink_missing']);
/** billing_card_setup: the billing system refused the card page as its return URL / answered a plugin URL off the allowlist */
const CARD_SETUP_SUBJECTS: ReadonlySet<string> = new Set(['return_url', 'plugin_url']);
/** the two billing environments (ODOO_ENV) */
const BILLING_ENVS: ReadonlySet<string> = new Set(['test', 'production']);

/** A billing environment in words (platform.alerts.env.*), or null. */
export const billingEnvText = (env: unknown): DisplayText | null =>
  (typeof env === 'string' && BILLING_ENVS.has(env) ? { key: `platform.alerts.env.${env}` } : null);

/** A billing op kind in words (platform.alerts.ops.*: SAAS_BILLING_OP_KINDS), or null. */
export const billingOpText = (op: unknown): DisplayText | null =>
  (typeof op === 'string' && (SAAS_BILLING_OP_KINDS as readonly string[]).includes(op) ? { key: `platform.alerts.ops.${op}` } : null);

/**
 * The words of a billing finding an alert's subject opens with (`billing_reconcile`: `<finding>:<number>`): the
 * reconciliation page's own (platform.billing.reconcile.kinds / orderKinds), so the finding's code never shows. An
 * order's (`order` in the details, or an ORD-… number) reads in the orders' words when they have that finding.
 */
function findingKey(code: string, order: boolean): string | null {
  const orderKind = (SAAS_ORDER_RECONCILE_FINDINGS as readonly string[]).includes(code) || code === 'odoo_open_ecms_void';
  if (order && orderKind) return `platform.billing.reconcile.orderKinds.${code}`;
  if ((SAAS_RECONCILE_MISMATCHES as readonly string[]).includes(code)) return `platform.billing.reconcile.kinds.${code}`;
  if (orderKind) return `platform.billing.reconcile.orderKinds.${code}`;
  // the billing system keeps another open order for the center, one ECMS does not know (billing-worker.ts create_order)
  if (code === 'order_open_unknown') return 'platform.alerts.subjects.orderOpenUnknown';
  return null;
}

/** How an alert's subject reads: words (an i18n key + params, a param may be words itself) and a reference shown as it is. */
export interface AlertSubjectText extends DisplayText {
  key: string;
  params: Record<string, unknown>;
}

const text = (key: string, params: Record<string, unknown> = {}, ref?: string): AlertSubjectText => (ref ? { key, params, ref } : { key, params });

/** An OTP subject (otp_budget / otp_failure_rate): a purpose, a center's portal codes (`portal_login:t<id>`), or one IP's share. */
function otpSubjectText(subject: string): AlertSubjectText | null {
  const share = /^(.+):ip_share$/.exec(subject);
  if (share) {
    const inner = otpSubjectText(share[1]!);
    return inner ? text('platform.alerts.subjects.ipShare', { what: inner }) : null;
  }
  const portal = /^portal_login:t(\d+)$/.exec(subject);
  if (portal) return text('platform.alerts.subjects.portalCenter', { id: portal[1] });
  return OTP_PURPOSE_SUBJECTS.has(subject) ? text(`platform.alerts.purposes.${subject}`) : null;
}

/**
 * How an alert's subject reads: `t:<id>` / `tenant:<id>` → «المركز رقم 9», an OTP purpose → its name (a center's portal
 * codes, one IP's share), the billing system's error (`odoo:<code>`, billing_paused's cause) → what the code means (an
 * unknown code after «خطأ من mediafish»), a billing finding (`<finding>:<number>`) → its words and the number, the card
 * plugin's setup, a forged callback's cause, the environment switch (`test->production`), a billing op given up
 * (`<op>:<ref>`) → its words and the reference, `invoice:<id>` → «الفاتورة رقم 5», a failed purge's `platform` scope →
 * «موقع المنصة», a failed scheduled publish (`page:<id>` / `post:<id>`) → «الصفحة رقم 4»; anything else (a slug, a
 * document number, an unknown code) as it is, left to right (null).
 */
export function alertSubjectText(subject: string, kind?: string, details?: Readonly<Record<string, unknown>> | null): AlertSubjectText | null {
  const t = /^t(?:enant)?:(\d+)$/.exec(subject);
  if (t) return text('platform.alerts.center', { id: t[1] });
  const inv = /^invoice:(\d+)$/.exec(subject);
  if (inv) return text('platform.alerts.subjects.invoiceId', { id: inv[1] });
  const odoo = /^odoo:(.+)$/.exec(subject);
  if (odoo) {
    const key = odooCodeKey(odoo[1]);
    return key ? text(key) : text('platform.alerts.subjects.odoo', {}, odoo[1]);
  }
  switch (kind) {
    case 'billing_reconcile': {
      const f = /^([a-z_]+):(.+)$/.exec(subject);
      const key = f ? findingKey(f[1]!, details?.['order'] === true || SAAS_ORDER_NUMBER_RE.test(f[2]!)) : null;
      return key ? text(key, {}, f![2]) : null;
    }
    case 'billing_paused': {
      if (PAUSE_SUBJECTS.has(subject)) return text(`platform.alerts.subjects.pause.${subject}`);
      const key = odooCodeKey(subject);
      return key ? text(key) : /^[a-z][a-z0-9_]*$/.test(subject) ? text('platform.alerts.subjects.odoo', {}, subject) : null;
    }
    case 'billing_card_setup':
      return CARD_SETUP_SUBJECTS.has(subject) ? text(`platform.alerts.subjects.cardSetup.${subject}`) : null;
    case 'billing_callback_forged':
      return subject === 'invalid_signature' ? text('platform.alerts.subjects.invalidSignature') : null;
    case 'billing_env_switch': {
      const sw = /^([a-z]+)->([a-z]+)$/.exec(subject);
      const from = sw ? billingEnvText(sw[1]) : null;
      const to = sw ? billingEnvText(sw[2]) : null;
      return from && to ? text('platform.alerts.subjects.envSwitch', { from, to }) : null;
    }
    case 'billing_op_dead': {
      const op = /^([a-z_]+):(.*)$/.exec(subject);
      const words = op ? billingOpText(op[1]) : null;
      return words ? text(words.key!, {}, op![2] || undefined) : null;
    }
    case 'purge_failed':
      return subject === 'platform' ? text('platform.alerts.subjects.platform') : null;
    case 'cms_publish_failed': {
      const cms = /^(page|post):(\d+)$/.exec(subject);
      return cms ? text(`platform.alerts.subjects.${cms[1]}`, { id: cms[2] }) : null;
    }
  }
  return otpSubjectText(subject);
}

/**
 * Where an alert's subject leads: `t:<id>` / `tenant:<id>` / a center's portal codes → that center's page; a center slug
 * → the centers list searched for it; anything else (an OTP purpose, a billing error or finding) → nowhere.
 */
export function alertSubjectLink(a: Pick<PlatformAlertItem, 'kind' | 'subject'>): { link: string; query: Record<string, string> | null } | null {
  const t = /^(?:t|tenant):(\d+)$/.exec(a.subject) ?? /^portal_login:t(\d+)(?::ip_share)?$/.exec(a.subject);
  if (t) return { link: `/m/tenant/${t[1]}`, query: null };
  if (!SLUG_SUBJECT_KINDS.has(a.kind) || !a.subject) return null;
  // the list's own URL state (engine/domain/url-state.ts): a «المعرّف = slug» search chip
  return { link: '/m/tenant', query: { q: encodeJson([{ kind: 'field', field: 'slug', values: [{ value: a.subject, label: a.subject, op: '=' }] }]) } };
}


const SEVERITY_RANK: Record<OpsAlertSeverityLevel, number> = { critical: 0, warning: 1, info: 2 };

/** Critical first, then the most recent (the API already sorts; the console keeps the order after an ack). */
export function sortAlerts(alerts: readonly PlatformAlertItem[]): PlatformAlertItem[] {
  return [...alerts].sort((a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3) || b.lastAt.localeCompare(a.lastAt));
}

/** An `ops-alert` engine record (registry/platform.ts) as a dashboard alert item. */
export function alertFromRecord(r: Record<string, unknown> & { id: number }): PlatformAlertItem {
  const sev = String(r['severity'] ?? 'info');
  return {
    id: r.id,
    kind: String(r['kind'] ?? ''),
    severity: (sev === 'critical' || sev === 'warning' ? sev : 'info') as OpsAlertSeverityLevel,
    subject: String(r['subject'] ?? ''),
    firstAt: String(r['firstAt'] ?? r['lastAt'] ?? ''),
    lastAt: String(r['lastAt'] ?? ''),
    count: Number(r['count'] ?? 1) || 1,
    details: r['details'] && typeof r['details'] === 'object' ? (r['details'] as Record<string, unknown>) : {},
  };
}

/* ------------------------------------------------------------------ fallback (no dashboard endpoint yet) */

export interface FallbackInputs {
  /** saas-subscription read_group by state: [{key: [state], count}] */
  subscriptionsByState: readonly { key: unknown[]; count: number }[];
  /** paying = active or past_due with billingMode 'invoice' */
  paying: number;
  /** trialing subscriptions whose trial ends within 7 days */
  trialsEnding7d: number;
  /** lead read_group by status */
  leadsByStatus: readonly { key: unknown[]; count: number }[];
  alerts: PlatformAlertItem[];
  now: string;
}

/**
 * The part of the dashboard the engine can answer while A3's endpoint is missing: trials, paying centers, trials
 * ending within 7 days, leads by status and the open alerts. Money, conversion, churn, the funnel, the series and
 * Web Vitals stay unknown («—»).
 */
export function fallbackDashboard(i: FallbackInputs): PlatformDashboardDto {
  const byState = new Map(i.subscriptionsByState.map((g) => [String(g.key[0]), g.count]));
  const known: Partial<Record<PlatformKpiKey, number>> = {
    trials: byState.get('trialing') ?? 0,
    paying_centers: i.paying,
    trials_ending_7d: i.trialsEnding7d,
  };
  return {
    kpis: PLATFORM_KPI_KEYS.map((key) => ({ key, unit: KPI_META[key].unit, value: known[key] ?? null, previous: null })),
    funnel: { days: 30, steps: [] },
    leadsByStatus: i.leadsByStatus
      .map((g) => ({ status: String(g.key[0]) as LeadStatus, count: g.count }))
      .filter((r) => (LEAD_STATUSES as readonly string[]).includes(r.status)),
    webVitals: { lcpMs: null, inpMs: null, cls: null, samples: 0 },
    series: [],
    alerts: sortAlerts(i.alerts),
    sources: { days: 30, rows: [] },
    computedAt: i.now,
  };
}

/** 'YYYY-MM-DD' of `days` from `today` (both Cairo calendar dates, plain date arithmetic). */
export function addDays(today: string, days: number): string {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
