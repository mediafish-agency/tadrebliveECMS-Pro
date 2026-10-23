/**
 * The metrics rollup (hourly, commerce/jobs.ts): today's row of `platform_metrics_daily` is recomputed (upsert), and
 * yesterday's is finalized once after midnight (Cairo). Archived centers are left out.
 */
import { Injectable } from '@nestjs/common';
import { addDays, cairoToday, round2 } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { platformDb } from '../../db/platform-db.js';
import { platformMetricsDaily } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { dailyMetrics, type MetricSubscription } from './metrics.js';

const dayStart = (day: string) => sql`(${day}::date)::timestamp at time zone 'Africa/Cairo'`;
const dayEnd = (day: string) => sql`(${addDays(day, 1)}::date)::timestamp at time zone 'Africa/Cairo'`;

@Injectable()
export class MetricsService {
  private finalized: string | null = null;

  /** Recompute `day` (default today) and, once per day, yesterday. Returns today's metrics. */
  async rollup(now: Date = new Date(), conn: PlatformConn = platformDb()): Promise<Record<string, number>> {
    const today = cairoToday(now);
    const yesterday = addDays(today, -1);
    if (this.finalized !== yesterday) {
      await this.computeDay(yesterday, conn);
      this.finalized = yesterday;
    }
    return this.computeDay(today, conn);
  }

  /** The metrics of one Cairo day (state counts as of now: the job runs through the day). */
  async computeDay(day: string, conn: PlatformConn = platformDb()): Promise<Record<string, number>> {
    // Phase 10: the packs in force at the add-on's active price for the subscription's period (one grouped pass)
    const subs = await conn.execute(sql`
      with packs as (
        select sa.subscription_id, sum(sa.quantity)::int as packs, ap.period, sum(sa.quantity * ap.amount_gross)::float8 as gross
          from subscription_addons sa join addon_prices ap on ap.addon_id = sa.addon_id and ap.active
         where sa.quantity > 0
         group by sa.subscription_id, ap.period
      )
      select s.state, s.billing_mode as "billingMode", coalesce(p.period, s.period) as period, p.amount_gross::float8 as "amountGross",
             coalesce(k.gross, 0)::float8 as "addonsGross", coalesce(k.packs, 0)::int as packs
      from subscriptions s join tenants t on t.id = s.tenant_id left join plan_prices p on p.id = s.price_id
      left join packs k on k.subscription_id = s.id and k.period = coalesce(p.period, s.period)
      where t.status <> 'archived'`);
    const act = await conn.execute(sql`
      select
        (select count(*) from signups where created_at >= ${dayStart(day)} and created_at < ${dayEnd(day)})::int as signups,
        (select count(*) from subscription_events where at >= ${dayStart(day)} and at < ${dayEnd(day)} and not shadow
          and from_state = 'trialing' and to_state = 'active')::int as conversions,
        (select count(*) from subscription_events where at >= ${dayStart(day)} and at < ${dayEnd(day)} and not shadow
          and to_state in ('cancelled', 'ended') and from_state is distinct from to_state)::int as churned`);
    const a = act.rows[0] as { signups: number; conversions: number; churned: number };
    const b = await billingDay(conn, day);
    const metrics = dailyMetrics(subs.rows as unknown as MetricSubscription[], {
      signups: Number(a.signups), conversions: Number(a.conversions), churned: Number(a.churned), collected: b.collected, outstanding: b.outstanding,
    });
    await conn.insert(platformMetricsDaily).values({ day, metrics }).onConflictDoUpdate({ target: platformMetricsDaily.day, set: { metrics, computedAt: new Date() } });
    return metrics;
  }
}

/**
 * What is still owed now (current Odoo environment): the open invoices' residual + — cart payments (B4;
 * docs/CART-PAYMENTS-PLAN.md §B.7) — Σ `expected_gross` of the live orders (draft / awaiting payment / pending: no invoice
 * exists in Odoo before the payment). Invoice mode has no orders, so it is the open invoices' residual as before.
 */
const outstandingSql = (environment: string) => sql`(
  (select coalesce(sum(coalesce(amount_residual, expected_gross)), 0) from billing_invoices where environment = ${environment} and state = 'open')
  + (select coalesce(sum(expected_gross), 0) from billing_orders where environment = ${environment} and state in ('draft', 'awaiting_payment', 'pending')))`;

/**
 * The billing KPIs of a Cairo day (Phase 2, B1), current Odoo environment only: the payments dated that day and what
 * the open invoices (and live orders) still owe now. Also what the dashboard's `collected_month` / `outstanding` need
 * (billingKpis).
 */
export async function billingDay(conn: PlatformConn, day: string): Promise<{ collected: number; outstanding: number }> {
  const environment = env().ODOO_ENV;
  const r = await conn.execute(sql`
    select
      (select coalesce(sum(p.amount), 0) from billing_payments p join billing_invoices i on i.id = p.invoice_id
        where i.environment = ${environment} and p.payment_date = ${day}::date)::float8 as collected,
      ${outstandingSql(environment)}::float8 as outstanding`);
  const row = r.rows[0] as { collected: number; outstanding: number };
  return { collected: round2(Number(row.collected)), outstanding: round2(Number(row.outstanding)) };
}

/** The dashboard's billing KPIs (A3's DashboardService may call it): collected this Cairo month, outstanding now. */
export async function billingKpis(conn: PlatformConn, today: string = cairoToday()): Promise<{ collectedMonth: number; outstanding: number }> {
  const environment = env().ODOO_ENV;
  const r = await conn.execute(sql`
    select
      (select coalesce(sum(p.amount), 0) from billing_payments p join billing_invoices i on i.id = p.invoice_id
        where i.environment = ${environment} and p.payment_date >= date_trunc('month', ${today}::date) and p.payment_date <= ${today}::date)::float8 as collected,
      ${outstandingSql(environment)}::float8 as outstanding`);
  const row = r.rows[0] as { collected: number; outstanding: number };
  return { collectedMonth: round2(Number(row.collected)), outstanding: round2(Number(row.outstanding)) };
}
