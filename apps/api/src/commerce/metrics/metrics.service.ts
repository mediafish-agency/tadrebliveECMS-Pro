/**
 * The metrics rollup (hourly, commerce/jobs.ts): today's row of `platform_metrics_daily` is recomputed (upsert), and
 * yesterday's is finalized once after midnight (Cairo). Archived centers are left out.
 */
import { Injectable } from '@nestjs/common';
import { addDays, cairoToday } from '@ecms/shared';
import { sql } from 'drizzle-orm';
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
    const subs = await conn.execute(sql`
      select s.state, s.billing_mode as "billingMode", coalesce(p.period, s.period) as period, p.amount_gross::float8 as "amountGross"
      from subscriptions s join tenants t on t.id = s.tenant_id left join plan_prices p on p.id = s.price_id
      where t.status <> 'archived'`);
    const act = await conn.execute(sql`
      select
        (select count(*) from signups where created_at >= ${dayStart(day)} and created_at < ${dayEnd(day)})::int as signups,
        (select count(*) from subscription_events where at >= ${dayStart(day)} and at < ${dayEnd(day)} and not shadow
          and from_state = 'trialing' and to_state = 'active')::int as conversions,
        (select count(*) from subscription_events where at >= ${dayStart(day)} and at < ${dayEnd(day)} and not shadow
          and to_state in ('cancelled', 'ended') and from_state is distinct from to_state)::int as churned`);
    const a = act.rows[0] as { signups: number; conversions: number; churned: number };
    const metrics = dailyMetrics(subs.rows as unknown as MetricSubscription[], {
      signups: Number(a.signups), conversions: Number(a.conversions), churned: Number(a.churned), collected: 0,
    });
    await conn.insert(platformMetricsDaily).values({ day, metrics }).onConflictDoUpdate({ target: platformMetricsDaily.day, set: { metrics, computedAt: new Date() } });
    return metrics;
  }
}
