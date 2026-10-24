/**
 * The /admin dashboard (GET API.platform.dashboard, PlatformDashboardDto) and the menu badges (GET API.platform.badges,
 * PlatformBadges), docs/SAAS-DESIGN.md §5.6. Live KPIs come from the subscriptions; the trend arrows and the 90-day
 * charts from platform_metrics_daily (written by A1's daily rollup). Dates are Cairo dates.
 *
 * Pool friendly: the dashboard runs its five statements one after the other on ONE connection, in a read-only
 * repeatable-read transaction (one consistent snapshot); the badges are one statement.
 *
 * What a role sees (dashboard:read is every role's): KPIs and the series need `saas-subscription:read` (otherwise the
 * values are null and the series empty), the funnel `signup:read`, the leads `lead:read` and the alerts
 * `ops-alert:read` (otherwise empty lists); the Web Vitals are public figures and always shown. A badge is 0 for a role
 * that may not read its model.
 *
 * KPI definitions:
 *  - paying = subscriptions of a billable plan with a price, billing_mode `invoice`, state active or past_due;
 *  - mrr_gross = Σ their current price per month (yearly ÷ 12, saasMonthlyGross) — Phase 10: with the packs in force at
 *    the add-on's active price for the period, as the daily rollup (commerce/metrics) —, mrr_net = saasNetOf(mrr_gross),
 *    arr = mrr_gross × 12;
 *  - trials = state trialing; trials_ending_7d = of those, trial_ends_at within the next 7 days (today included);
 *  - conversion_Nd = trials that paid in the last N days ÷ (those + trials that ended in the last N days unpaid) × 100;
 *  - churn_30d = paying subscriptions that left for read_only / locked / cancelled / ended in the last 30 days (shadow
 *    transitions excluded) ÷ the paying count 30 days ago (platform_metrics_daily; without that row, paying now +
 *    churned) × 100;
 *  - collected_month / outstanding: commerce/metrics billingKpis() — the payments dated this Cairo month and what the
 *    open invoices still owe plus the live orders' expected_gross (cart payments), current Odoo environment — once
 *    billing was used (enabled, or an invoice or an order exists); null before (Phase 1, billing off: as live);
 *  - `previous` = the platform_metrics_daily row of 30 days ago (mrr_gross, mrr_net, arr, paying, trialing), else null.
 * Funnel (signups created in the last 30 days): started → verified (phone verified) → provisioned (status done) →
 * first_login (the signup's handoff was used; an assisted-mode owner's first sign-in is not visible to the platform DB
 * in Phase 1) → paid (a `paid` subscription event of the new center).
 * Sources «حسب المصدر — آخر 30 يومًا» (Phase 7, P7-B): per channel (ecms_utm_channel of the row's utm, migration
 * 0011_tracking) the form leads (demo / contact / pricing; signup-made leads are counted as signups) created in the
 * last 30 days, and the signups created in them → their centers created (done) → those that paid (a `paid` event).
 * Activation «بدء العمل خلال 3 أيام» (sales.ts; `tenant:read`): the centers (active or suspended) created in the last 30
 * days whose 72-hour window is over, and how many of them took their first attendance inside it (tenant_activity); the
 * younger ones are `waiting`, outside the rate.
 */
import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import {
  ACTIVATION_WINDOW_HOURS, LEAD_STATUSES, PLATFORM_FUNNEL_STEPS, PLATFORM_KPI_KEYS, UTM_CHANNELS, addDays, cairoToday, saasNetOf,
  type LeadStatus, type PlatformActivationSummary, type OpsAlertSeverityLevel, type PlatformAlertItem, type PlatformBadges, type PlatformDashboardDto, type PlatformKpi,
  type PlatformKpiKey, type PlatformKpiUnit, type PlatformMetricsDay, type PlatformSourceRow, type PlatformWebVitals, type UtmChannel,
} from '@ecms/shared';
import { billingKpis } from '../../commerce/metrics/metrics.service.js';
import { getSetting } from '../../commerce/settings/platform-settings.js';
import { can, pdb } from '../../core/tenancy/tenant-context.js';
import type { PlatformConn } from '../../db/types.js';

const FUNNEL_DAYS = 30;
const ACTIVATION_DAYS = 30;
const SOURCES_DAYS = 30;
const VITALS_DAYS = 28;
const SERIES_DAYS = 90;
const TREND_DAYS = 30;
const ALERTS_MAX = 20;

const KPI_UNITS: Record<PlatformKpiKey, PlatformKpiUnit> = {
  mrr_gross: 'egp', mrr_net: 'egp', arr: 'egp', paying_centers: 'count', trials: 'count', trials_ending_7d: 'count',
  conversion_30d: 'pct', conversion_90d: 'pct', churn_30d: 'pct', collected_month: 'egp', outstanding: 'egp',
};

/** platform_metrics_daily key of a KPI's 30-day-ago value (none = no trend). */
const KPI_TREND_KEY: Partial<Record<PlatformKpiKey, string>> = {
  mrr_gross: 'mrr_gross', mrr_net: 'mrr_net', arr: 'arr', paying_centers: 'paying', trials: 'trialing',
};

/** The metric keys the charts may carry (PlatformMetricsDay.metrics); anything else in the jsonb is ignored. */
const SERIES_KEYS = ['mrr_gross', 'mrr_net', 'paying', 'trialing', 'past_due', 'read_only', 'locked', 'signups', 'conversions', 'churned', 'collected'] as const;

const PAYING_STATES = sql`('active','past_due')`;
const LEFT_STATES = sql`('read_only','locked','cancelled','ended')`;

async function rows<T>(conn: PlatformConn, query: SQL): Promise<T[]> {
  return (await conn.execute(query)).rows as T[];
}

const num = (v: unknown): number => (v == null ? 0 : Number(v));
const pct = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const round2 = (v: number): number => Math.round(v * 100) / 100;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

interface KpiRow {
  mrr_gross: number | null;
  paying: number;
  trials: number;
  trials_ending_7d: number;
  converted_30: number;
  lapsed_30: number;
  converted_90: number;
  lapsed_90: number;
  churned_30: number;
  trend: Record<string, unknown> | null;
}

interface FunnelRow {
  started: number;
  verified: number;
  provisioned: number;
  first_login: number;
  paid: number;
}

/**
 * The live KPI figures in one statement. The trial conversions read each subscription's first `paid` event from ONE
 * grouped pass over the paid events (`first_paid`), shared by the 30- and 90-day figures: a correlated lookup per
 * subscription cost ~0.1 s per window at 5 000 centers (measured), this stays a few milliseconds.
 */
function kpiQuery(today: string): SQL {
  const in7 = addDays(today, 7);
  const trendDay = addDays(today, -TREND_DAYS);
  const trial = (days: number) => sql`
    (select count(*) from trials where paid_at >= now() - make_interval(days => ${days}))::int as ${sql.raw(`converted_${days}`)},
    (select count(*) from trials
      where paid_at is null and trial_ends_at >= ${addDays(today, -days)}::date and trial_ends_at < ${today}::date)::int as ${sql.raw(`lapsed_${days}`)}`;
  return sql`
    with paying as (
      select pp.amount_gross + coalesce(k.gross, 0) as amount_gross, pp.period
        from subscriptions s
        join plans p on p.id = s.plan_id and p.billable
        join plan_prices pp on pp.id = s.price_id
        left join lateral (
          select sum(sa.quantity * ap.amount_gross) as gross
            from subscription_addons sa join addon_prices ap on ap.addon_id = sa.addon_id and ap.active and ap.period = pp.period
           where sa.subscription_id = s.id and sa.quantity > 0
        ) k on true
       where s.billing_mode = 'invoice' and s.state in ${PAYING_STATES}
    ),
    first_paid as (
      select subscription_id, min(at) as at from subscription_events where kind = 'paid' group by subscription_id
    ),
    trials as materialized (
      select s.trial_ends_at, fp.at as paid_at
        from subscriptions s left join first_paid fp on fp.subscription_id = s.id
       where s.trial_ends_at is not null
    )
    select
      (select sum(case when period = 'year' then amount_gross / 12 else amount_gross end) from paying)::float8 as mrr_gross,
      (select count(*) from paying)::int as paying,
      (select count(*) from subscriptions where state = 'trialing')::int as trials,
      (select count(*) from subscriptions where state = 'trialing' and trial_ends_at >= ${today}::date and trial_ends_at <= ${in7}::date)::int as trials_ending_7d,
      ${trial(30)},
      ${trial(90)},
      (select count(distinct e.subscription_id)
         from subscription_events e
         join subscriptions s on s.id = e.subscription_id and s.billing_mode = 'invoice'
        where e.kind in ('state_changed', 'admin_override') and not e.shadow
          and e.from_state in ${PAYING_STATES} and e.to_state in ${LEFT_STATES}
          and e.at >= now() - make_interval(days => ${TREND_DAYS}))::int as churned_30,
      (select metrics from platform_metrics_daily where day = ${trendDay}::date) as trend`;
}

function funnelQuery(): SQL {
  return sql`
    select count(*)::int as started,
      count(*) filter (where s.verified_at is not null or s.status in ('awaiting_approval', 'provisioning', 'done'))::int as verified,
      count(*) filter (where s.status = 'done')::int as provisioned,
      count(*) filter (where s.status = 'done'
        and exists (select 1 from auth_handoffs h where h.signup_id = s.id and h.used_at is not null))::int as first_login,
      count(*) filter (where s.tenant_id is not null
        and exists (select 1 from subscription_events e where e.tenant_id = s.tenant_id and e.kind = 'paid'))::int as paid
    from signups s
    where s.created_at >= now() - make_interval(days => ${FUNNEL_DAYS})`;
}

const SEVERITY_ORDER = sql`case severity when 'critical' then 0 when 'warning' then 1 else 2 end`;

@Injectable()
export class DashboardService {
  async dashboard(now: Date = new Date()): Promise<PlatformDashboardDto> {
    const today = cairoToday(now);
    const money = can('saas-subscription:read');
    const showFunnel = can('signup:read');
    const showLeads = can('lead:read');
    const showAlerts = can('ops-alert:read');
    const showActivation = can('tenant:read');

    return pdb().transaction(async (tx) => {
      const conn = tx as unknown as PlatformConn;
      const kpis = money
        ? this.kpis((await rows<KpiRow>(conn, kpiQuery(today)))[0]!, await this.billingFigures(conn, today))
        : PLATFORM_KPI_KEYS.map((key) => kpi(key, null, null));
      const funnel = showFunnel ? (await rows<FunnelRow>(conn, funnelQuery()))[0]! : null;
      const leads = showLeads ? await rows<{ status: LeadStatus; n: number }>(conn, sql`select status, count(*)::int as n from leads group by status`) : null;
      const webVitals = await this.webVitals(conn, today);
      const series = money ? await this.series(conn, today) : [];
      const alerts = showAlerts ? await this.alerts(conn) : [];
      const sources = await this.sources(conn, showLeads, showFunnel);
      const activation = showActivation ? await this.activation(conn) : null;
      const counts = new Map((leads ?? []).map((r) => [r.status, r.n]));
      return {
        kpis,
        funnel: { days: FUNNEL_DAYS, steps: funnel ? PLATFORM_FUNNEL_STEPS.map((step) => ({ step, count: num(funnel[step]) })) : [] },
        leadsByStatus: leads ? LEAD_STATUSES.map((status) => ({ status, count: counts.get(status) ?? 0 })) : [],
        webVitals,
        series,
        alerts,
        sources: { days: SOURCES_DAYS, rows: sources },
        activation,
        computedAt: now.toISOString(),
      };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  /** The menu counters: one statement, a subquery per model the role may read (0 otherwise). */
  async badges(): Promise<PlatformBadges> {
    const zero = sql`0`;
    const q = sql`select
      ${can('lead:read') ? sql`(select count(*) from leads where status = 'new')` : zero}::int as leads_new,
      ${can('signup:read') ? sql`(select count(*) from signups where status = 'awaiting_approval')` : zero}::int as signups_awaiting,
      ${can('ops-alert:read') ? sql`(select count(*) from ops_alerts where acked_at is null)` : zero}::int as alerts_open`;
    const [r] = await rows<{ leads_new: number; signups_awaiting: number; alerts_open: number }>(pdb() as unknown as PlatformConn, q);
    return { leadsNew: num(r?.leads_new), signupsAwaiting: num(r?.signups_awaiting), alertsOpen: num(r?.alerts_open) };
  }

  /** collected this month / outstanding (billingKpis), or null while billing was never used (see the file comment). */
  private async billingFigures(conn: PlatformConn, today: string): Promise<{ collectedMonth: number; outstanding: number } | null> {
    if (!(await getSetting('billing', conn)).enabled) {
      const any = await rows(conn, sql`select 1 from billing_invoices union all select 1 from billing_orders limit 1`);
      if (!any.length) return null;
    }
    return billingKpis(conn, today);
  }

  private kpis(r: KpiRow, billing: { collectedMonth: number; outstanding: number } | null): PlatformKpi[] {
    const mrrGross = round2(num(r.mrr_gross));
    const paying = num(r.paying);
    const churned = num(r.churned_30);
    const trend = r.trend ?? null;
    const prev = (key: PlatformKpiKey): number | null => {
      const k = KPI_TREND_KEY[key];
      const v = k && trend ? trend[k] : undefined;
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    };
    const payingBefore = prev('paying_centers') ?? paying + churned;
    const values: Record<PlatformKpiKey, number | null> = {
      mrr_gross: mrrGross,
      mrr_net: saasNetOf(mrrGross),
      arr: round2(mrrGross * 12),
      paying_centers: paying,
      trials: num(r.trials),
      trials_ending_7d: num(r.trials_ending_7d),
      conversion_30d: pct(num(r.converted_30), num(r.converted_30) + num(r.lapsed_30)),
      conversion_90d: pct(num(r.converted_90), num(r.converted_90) + num(r.lapsed_90)),
      churn_30d: pct(churned, payingBefore),
      collected_month: billing?.collectedMonth ?? null,
      outstanding: billing?.outstanding ?? null,
    };
    return PLATFORM_KPI_KEYS.map((key) => kpi(key, values[key], prev(key)));
  }

  private async webVitals(conn: PlatformConn, today: string): Promise<PlatformWebVitals> {
    // the p75 of each day, weighted by its beacon count (the days' raw samples are not kept)
    const r = await rows<{ metric: 'LCP' | 'CLS' | 'INP'; p75: number | null; n: number }>(conn, sql`
      select metric, (sum(p75 * count) / nullif(sum(count), 0))::float8 as p75, sum(count)::int as n
        from web_vitals_daily
       where host_kind = 'platform' and day > ${addDays(today, -VITALS_DAYS)}::date and day <= ${today}::date
       group by metric`);
    const of = (m: 'LCP' | 'CLS' | 'INP') => r.find((x) => x.metric === m);
    const ms = (m: 'LCP' | 'INP') => (of(m)?.p75 == null ? null : Math.round(of(m)!.p75!));
    const cls = of('CLS')?.p75;
    return { lcpMs: ms('LCP'), inpMs: ms('INP'), cls: cls == null ? null : Math.round(cls * 1000) / 1000, samples: Math.max(0, ...r.map((x) => num(x.n))) };
  }

  private async series(conn: PlatformConn, today: string): Promise<PlatformMetricsDay[]> {
    const r = await rows<{ day: string; metrics: Record<string, unknown> }>(conn, sql`
      select day::text as day, metrics from platform_metrics_daily
       where day > ${addDays(today, -SERIES_DAYS)}::date and day <= ${today}::date order by day`);
    return r.map(({ day, metrics }) => {
      const out: PlatformMetricsDay['metrics'] = {};
      for (const k of SERIES_KEYS) {
        const v = metrics?.[k];
        if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
      }
      return { day, metrics: out };
    });
  }

  /** «حسب المصدر»: every channel, in UTM_CHANNELS order (see the file comment); [] when the role reads neither model. */
  private async sources(conn: PlatformConn, leadsToo: boolean, signupsToo: boolean): Promise<PlatformSourceRow[]> {
    if (!leadsToo && !signupsToo) return [];
    const leadRows = leadsToo ? await rows<{ ch: UtmChannel; n: number }>(conn, sql`
      select ecms_utm_channel(utm) as ch, count(*)::int as n from leads
       where created_at >= now() - make_interval(days => ${SOURCES_DAYS}) and kind in ('demo', 'contact', 'pricing')
       group by 1`) : [];
    const signupRows = signupsToo ? await rows<{ ch: UtmChannel; signups: number; centers: number; paying: number }>(conn, sql`
      select ecms_utm_channel(s.utm) as ch, count(*)::int as signups,
             (count(*) filter (where s.status = 'done'))::int as centers,
             (count(*) filter (where s.tenant_id is not null
               and exists (select 1 from subscription_events e where e.tenant_id = s.tenant_id and e.kind = 'paid')))::int as paying
        from signups s
       where s.created_at >= now() - make_interval(days => ${SOURCES_DAYS})
       group by 1`) : [];
    return UTM_CHANNELS.map((channel) => {
      const l = leadRows.find((r) => r.ch === channel);
      const s = signupRows.find((r) => r.ch === channel);
      return {
        channel, leads: leadsToo ? num(l?.n) : null, signups: signupsToo ? num(s?.signups) : null,
        centers: signupsToo ? num(s?.centers) : null, paying: signupsToo ? num(s?.paying) : null,
      };
    });
  }

  /** «بدء العمل خلال 3 أيام» of the centers created in the last 30 days (see the file comment). */
  private async activation(conn: PlatformConn): Promise<PlatformActivationSummary> {
    const window = sql.raw(`interval '${ACTIVATION_WINDOW_HOURS} hours'`);
    const [r] = await rows<{ centers: number; activated: number; waiting: number }>(conn, sql`
      select count(*) filter (where t.created_at <= now() - ${window})::int as centers,
             count(*) filter (where t.created_at <= now() - ${window} and a.first_attendance_at <= t.created_at + ${window})::int as activated,
             count(*) filter (where t.created_at > now() - ${window})::int as waiting
        from tenants t left join tenant_activity a on a.tenant_id = t.id
       where t.status in ('active', 'suspended') and t.created_at >= now() - make_interval(days => ${ACTIVATION_DAYS})`);
    const centers = num(r?.centers);
    const activated = num(r?.activated);
    return { days: ACTIVATION_DAYS, windowHours: ACTIVATION_WINDOW_HOURS, centers, activated, waiting: num(r?.waiting), rate: pct(activated, centers) };
  }

  private async alerts(conn: PlatformConn): Promise<PlatformAlertItem[]> {
    const r = await rows<{ id: number; kind: string; severity: OpsAlertSeverityLevel; subject: string; first_at: unknown; last_at: unknown; count: number; details: Record<string, unknown> | null }>(conn, sql`
      select id, kind, severity, subject, first_at, last_at, count, details from ops_alerts
       where acked_at is null order by ${SEVERITY_ORDER}, last_at desc, id desc limit ${ALERTS_MAX}`);
    return r.map((a) => ({
      id: a.id, kind: a.kind, severity: a.severity, subject: a.subject, firstAt: iso(a.first_at), lastAt: iso(a.last_at), count: num(a.count), details: a.details ?? {},
    }));
  }
}

function kpi(key: PlatformKpiKey, value: number | null, previous: number | null): PlatformKpi {
  return { key, unit: KPI_UNITS[key], value, previous };
}
