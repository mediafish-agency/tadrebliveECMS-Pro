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
 *    tag pages' CSP violation counts (commerce/analytics/stats.ts; counters only, restarting with the process);
 *  - «إعادة تهيئة المراكز وحذفها» (center-wipe.ts): the queued, running and failed wipe jobs — a running one older than
 *    WIPE_STUCK_MINUTES flagged `stuck` — and the safety dumps not deleted yet (count, bytes, the next expiry). A center
 *    being reset is in the provisioning queue too (status `resetting`).
 */
import { Controller, Get, Header, Injectable } from '@nestjs/common';
import {
  OTP_PURPOSES, SITE_SCOPE_PLATFORM, WIPE_STUCK_MINUTES, cairoToday, type PlatformHealthDto, type PlatformHealthOtp, type PlatformHealthProvisioning,
  type PlatformHealthWipes,
} from '@ecms/shared';
import { and, count, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { fetchSiteHealth, purgeTarget, sitePurgeStats } from '../../cms/site-purge.js';
import { trackingHealth } from '../../commerce/analytics/stats.js';
import { otpDeliveryMode } from '../../commerce/otp/otp-delivery.js';
import { getSetting } from '../../commerce/settings/platform-settings.js';
import { env } from '../../config/env.js';
import { pconn } from '../../core/tenancy/tenant-context.js';
import { opsAlerts, siteState, tenants, tenantWipes } from '../../db/platform.schema.js';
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
    const [provisioning, otp, renderer, db, wipes] = await Promise.all([this.queue(conn), this.otp(conn, now), this.renderer(conn, now), this.db(conn), this.wipes(conn, now)]);
    const e = env();
    return {
      computedAt: now.toISOString(), provisioning, otp, otpDelivery: otpDeliveryMode(), odooEnvironment: e.ODOO_API_URL ? e.ODOO_ENV : null,
      odooHost: odooHostOf(e.ODOO_API_URL),
      renderer, db, jobs: jobStatuses(), tracking: trackingHealth(), wipes,
    };
  }

  private async queue(conn: PlatformConn): Promise<PlatformHealthProvisioning[]> {
    const rows = await conn.select({ id: tenants.id, slug: tenants.slug, status: tenants.status, error: tenants.migrationError, createdAt: tenants.createdAt })
      .from(tenants).where(or(inArray(tenants.status, ['provisioning', 'failed', 'resetting']), isNotNull(tenants.migrationError)))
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

  private async wipes(conn: PlatformConn, now: Date): Promise<PlatformHealthWipes> {
    const [jobs, dumps] = await Promise.all([
      conn.select({ id: tenantWipes.id, tenantId: tenantWipes.tenantId, slug: tenants.slug, kind: tenantWipes.kind, state: tenantWipes.state, step: tenantWipes.step, updatedAt: tenantWipes.updatedAt, createdAt: tenantWipes.createdAt })
        .from(tenantWipes).innerJoin(tenants, eq(tenants.id, tenantWipes.tenantId))
        // the live jobs, and a failed one while its center is still being reset (it waits for «استكمال»)
        .where(or(inArray(tenantWipes.state, ['queued', 'running']), and(eq(tenantWipes.state, 'failed'), eq(tenants.status, 'resetting'))))
        .orderBy(desc(tenantWipes.id)).limit(QUEUE_LIMIT),
      conn.execute(sql`select count(*)::int as n, coalesce(sum(dump_bytes), 0)::bigint as bytes, min(dump_expires_at) as next
        from tenant_wipes where dump_file is not null and dump_deleted_at is null`),
    ]);
    const stuckBefore = now.getTime() - WIPE_STUCK_MINUTES * 60_000;
    const d = dumps.rows[0] as { n: number; bytes: string | number; next: Date | string | null };
    return {
      jobs: jobs.map((j) => ({
        id: j.id, tenantId: j.tenantId, slug: j.slug, kind: j.kind, state: j.state, step: j.step ?? null, updatedAt: j.updatedAt.toISOString(),
        stuck: (j.state === 'running' || j.state === 'queued') && j.createdAt.getTime() < stuckBefore,
      })),
      dumps: { count: Number(d.n), bytes: Number(d.bytes), nextExpiry: d.next ? new Date(d.next).toISOString() : null },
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
