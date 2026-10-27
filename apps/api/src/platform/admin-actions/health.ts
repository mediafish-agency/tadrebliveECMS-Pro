/**
 * /admin/health «الحالة» (docs/SAAS-DESIGN.md §5.6): GET API.platform.health (ops-alert:read: support, accounting and
 * the owner). One read-only snapshot, no personal data:
 *  - the provisioning queue: centers being provisioned or failed, or with a migration error;
 *  - today's (Cairo) OTP sends per purpose against platform_settings.otp.budgets, and the failed deliveries (the
 *    portal's budget is per center, so it shows none here);
 *  - OTP_DELIVERY, the Odoo environment and the Odoo host (ODOO_API_URL's host only) of this API;
 *  - the ecms-site renderer: its loopback health with the site key (snapshot epoch, HTML cache), the committed platform
 *    epoch, this process's purges today and the open `purge_failed` alerts; null while the site process is off;
 *  - the platform DB connections of OUR roles only (pg_stat_activity: the production server is shared with other
 *    clients, whose sessions are never read);
 *  - the last run of each job of this process (platform/job-status.ts);
 *  - Phase 7 (P7-B): the ad tracking relay of this process — sent / failed / retried per provider, its queue — and the
 *    tag pages' CSP violation counts (commerce/analytics/stats.ts; counters only, restarting with the process).
 */
import { Controller, Get, Header, Injectable } from '@nestjs/common';
import { OTP_PURPOSES, SITE_SCOPE_PLATFORM, cairoToday, type PlatformHealthDto, type PlatformHealthOtp, type PlatformHealthProvisioning } from '@ecms/shared';
import { and, count, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { fetchSiteHealth, purgeTarget, sitePurgeStats } from '../../cms/site-purge.js';
import { trackingHealth } from '../../commerce/analytics/stats.js';
import { otpDeliveryMode } from '../../commerce/otp/otp-delivery.js';
import { getSetting } from '../../commerce/settings/platform-settings.js';
import { env } from '../../config/env.js';
import { pconn } from '../../core/tenancy/tenant-context.js';
import { opsAlerts, siteState, tenants } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { jobStatuses } from '../job-status.js';

export const HEALTH_PERM = 'ops-alert:read';

/**
 * The host of the Odoo API URL for «التكاملات» / «الحالة»: `host[:port]` only — never the scheme, path, user-info,
 * query or fragment (a misconfigured URL with a key in it shows nothing secret); null when unset or unparsable.
 */
export function odooHostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

const QUEUE_LIMIT = 50;
/** The roles whose sessions the health page counts (never another client's on a shared server). */
const SITE_RO_ROLE = 'ecms_site_ro';

@Injectable()
export class PlatformHealthService {
  async health(now: Date = new Date()): Promise<PlatformHealthDto> {
    const conn = pconn();
    const [provisioning, otp, renderer, db] = await Promise.all([this.queue(conn), this.otp(conn, now), this.renderer(conn, now), this.db(conn)]);
    const e = env();
    return {
      computedAt: now.toISOString(), provisioning, otp, otpDelivery: otpDeliveryMode(), odooEnvironment: e.ODOO_API_URL ? e.ODOO_ENV : null,
      odooHost: odooHostOf(e.ODOO_API_URL),
      renderer, db, jobs: jobStatuses(), tracking: trackingHealth(),
    };
  }

  private async queue(conn: PlatformConn): Promise<PlatformHealthProvisioning[]> {
    const rows = await conn.select({ id: tenants.id, slug: tenants.slug, status: tenants.status, error: tenants.migrationError, createdAt: tenants.createdAt })
      .from(tenants).where(or(inArray(tenants.status, ['provisioning', 'failed']), isNotNull(tenants.migrationError)))
      .orderBy(desc(tenants.id)).limit(QUEUE_LIMIT);
    return rows.map((r) => ({ tenantId: r.id, slug: r.slug, status: r.status, error: r.error?.slice(0, 500) ?? null, since: r.createdAt.toISOString() }));
  }

  private async otp(conn: PlatformConn, now: Date): Promise<PlatformHealthOtp[]> {
    const day = cairoToday(now);
    const [r, settings] = await Promise.all([
      conn.execute(sql`
        select purpose, coalesce(sum(send_count), 0)::int as sent, (count(*) filter (where delivery_status = 'failed'))::int as failed
          from otp_challenges
         where created_at >= (${day}::date)::timestamp at time zone 'Africa/Cairo'
         group by purpose`),
      getSetting('otp', conn),
    ]);
    const rows = r.rows as { purpose: string; sent: number; failed: number }[];
    // Phase 8: the app's find-center shows only on a day it sent codes (the console is unchanged while the app is off); so
    // does the owner's center reset (center-wipe.ts: a rare code)
    const occasional = new Set<string>(['app_find_center', 'center_reset']);
    return OTP_PURPOSES.filter((p) => !occasional.has(p) || rows.some((x) => x.purpose === p)).map((purpose) => {
      const row = rows.find((x) => x.purpose === purpose);
      const budget = purpose === 'signup' ? settings.budgets.signup : purpose === 'find_center' || purpose === 'app_find_center' ? settings.budgets.find_center : null;
      return { purpose, sent: Number(row?.sent ?? 0), budget, failed: Number(row?.failed ?? 0) };
    });
  }

  private async renderer(conn: PlatformConn, now: Date): Promise<PlatformHealthDto['renderer']> {
    if (!purgeTarget()) return null;
    const [site, [state], [alerts]] = await Promise.all([
      fetchSiteHealth(),
      conn.select({ epoch: siteState.epoch }).from(siteState).where(eq(siteState.scopeKey, SITE_SCOPE_PLATFORM)),
      conn.select({ n: count() }).from(opsAlerts).where(and(eq(opsAlerts.kind, 'purge_failed'), isNull(opsAlerts.ackedAt))),
    ]);
    return {
      up: !!site?.ok, epoch: site?.epoch ?? null, committedEpoch: state?.epoch ?? null, cacheEntries: site?.cacheEntries ?? null,
      cacheBytes: site?.cacheBytes ?? null, ...sitePurgeStats(now), openAlerts: Number(alerts?.n ?? 0),
    };
  }

  private async db(conn: PlatformConn): Promise<PlatformHealthDto['db']> {
    try {
      const r = await conn.execute(sql`
        select count(*)::int as total,
               (count(*) filter (where state = 'active'))::int as active,
               (count(*) filter (where state = 'idle'))::int as idle,
               (count(*) filter (where state like 'idle in transaction%'))::int as "idleInTx",
               current_setting('max_connections')::int as max
          from pg_stat_activity
         where usename::text in (current_user::text, ${SITE_RO_ROLE})`);
      const row = r.rows[0] as { total: number; active: number; idle: number; idleInTx: number; max: number | null };
      return { total: Number(row.total), active: Number(row.active), idle: Number(row.idle), idleInTx: Number(row.idleInTx), max: row.max === null ? null : Number(row.max) };
    } catch {
      return null;
    }
  }
}

@PlatformApi()
@Controller('api/platform/health')
export class PlatformHealthController {
  constructor(private readonly svc: PlatformHealthService) {}

  /** GET API.platform.health */
  @Get()
  @Can(HEALTH_PERM)
  @Header('Cache-Control', 'no-store')
  get(): Promise<PlatformHealthDto> {
    return this.svc.health();
  }
}
