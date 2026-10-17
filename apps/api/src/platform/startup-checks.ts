/**
 * Boot-time self-checks of the platform database (docs/SAAS-DESIGN.md §2.1 "Startup check", §2.6). They only REPORT:
 *  - reserved_slug_collision: a live center whose slug is in RESERVED_SLUGS (tls-ask would refuse its certificate:
 *    take the slug out of the list, never rename a live center);
 *  - tenant_without_subscription: a center (not archived) with no `subscriptions` row — e.g. one created by an older
 *    release after a rollback. The check never creates a subscription: an admin decides (founding or a trial).
 *  - the console host (Phase 7, CONSOLE_HOST): a live center whose slug is CONSOLE_HOST's label, or whose verified domain
 *    is CONSOLE_HOST — the console wins that host (core/tenancy/host.ts matches it first), so the center would lose it;
 *    raised as a reserved_slug_collision (the label is a reserved slug by the env's own rule).
 * Findings are logged (the centers without a subscription in one summary line) and raised as ops_alerts (one open
 * alert per center). Deferred after boot; skipped under tests (specs call runStartupChecks() themselves); a database
 * without migration 0002 yet is reported, not fatal.
 */
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { RESERVED_SLUGS } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { platformDb } from '../db/platform-db.js';
import type { PlatformConn } from '../db/types.js';
import { raiseOpsAlert } from './ops-alerts.js';

export interface StartupFindings {
  reservedSlugs: string[];
  withoutSubscription: string[];
  /** live centers that hold CONSOLE_HOST (its label as their slug, or as a verified domain) */
  consoleHost: string[];
}

/** The console host's settings the check needs (config/env.ts). */
export interface ConsoleHostCheck {
  consoleHost: string | null | undefined;
  baseDomain: string;
}

const rowsOf = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;
/** slugs named in the boot log's summary line */
const SUMMARY_MAX = 10;

/** Live (not archived) centers whose slug is reserved. */
export async function reservedSlugCollisions(db: PlatformConn = platformDb()): Promise<string[]> {
  const reserved = sql.join(RESERVED_SLUGS.map((s) => sql`${s}`), sql`, `);
  const r = await db.execute(sql`select slug from tenants where status <> 'archived' and slug in (${reserved}) order by slug`);
  return rowsOf<{ slug: string }>(r).map((x) => x.slug);
}

/** Centers (not archived) without a subscription row. */
export async function tenantsWithoutSubscription(db: PlatformConn = platformDb()): Promise<string[]> {
  const r = await db.execute(sql`select t.slug from tenants t
    where t.status <> 'archived' and not exists (select 1 from subscriptions s where s.tenant_id = t.id) order by t.slug`);
  return rowsOf<{ slug: string }>(r).map((x) => x.slug);
}

/**
 * Live (not archived) centers that hold CONSOLE_HOST: its label under the base domain as their slug, or the host as a
 * verified domain. Empty while CONSOLE_HOST is unset.
 */
export async function consoleHostCollisions(c: ConsoleHostCheck, db: PlatformConn = platformDb()): Promise<string[]> {
  const host = c.consoleHost?.toLowerCase();
  if (!host) return [];
  const base = c.baseDomain.toLowerCase();
  const label = host.endsWith(`.${base}`) ? host.slice(0, -(base.length + 1)) : null;
  const r = await db.execute(sql`select distinct t.slug from tenants t
    where t.status <> 'archived' and (t.slug = ${label ?? ''} or exists (
      select 1 from tenant_domains d where d.tenant_id = t.id and d.domain = ${host} and d.verified_at is not null))
    order by t.slug`);
  return rowsOf<{ slug: string }>(r).map((x) => x.slug);
}

const envConsoleCheck = (): ConsoleHostCheck => ({ consoleHost: env().CONSOLE_HOST, baseDomain: env().TENANT_BASE_DOMAIN });

/** Run the checks, log and raise an alert per finding. Throws only when the database cannot be read at all. */
export async function runStartupChecks(
  db: PlatformConn = platformDb(), log: Pick<Logger, 'warn'> = new Logger('StartupChecks'), consoleCheck: ConsoleHostCheck = envConsoleCheck(),
): Promise<StartupFindings> {
  const reservedSlugs = await reservedSlugCollisions(db);
  for (const slug of reservedSlugs) {
    log.warn(`live center '${slug}' has a reserved slug: remove it from RESERVED_SLUGS (tls-ask refuses reserved slugs)`);
    await raiseOpsAlert({ kind: 'reserved_slug_collision', severity: 'critical', subject: slug, details: { slug } }, db);
  }
  const withoutSubscription = await tenantsWithoutSubscription(db);
  if (withoutSubscription.length) {
    // one line per boot (a dev database can hold hundreds of such centers); the alerts stay per center
    const shown = withoutSubscription.slice(0, SUMMARY_MAX).join(', ');
    const more = withoutSubscription.length > SUMMARY_MAX ? ` … (+${withoutSubscription.length - SUMMARY_MAX})` : '';
    log.warn(`${withoutSubscription.length} center(s) without a subscription (none is created automatically): ${shown}${more}`);
  }
  for (const slug of withoutSubscription) {
    await raiseOpsAlert({ kind: 'tenant_without_subscription', severity: 'warning', subject: slug, details: { slug } }, db);
  }
  const consoleHost = await consoleHostCollisions(consoleCheck, db);
  for (const slug of consoleHost) {
    log.warn(`live center '${slug}' holds the console host ${consoleCheck.consoleHost} (its slug or a verified domain): the console answers there, the center does not`);
    await raiseOpsAlert({ kind: 'reserved_slug_collision', severity: 'critical', subject: slug, details: { slug, consoleHost: consoleCheck.consoleHost } }, db);
  }
  return { reservedSlugs, withoutSubscription, consoleHost };
}

export const startupChecksEnabled = (): boolean => !process.env['VITEST'] && process.env['NODE_ENV'] !== 'test';

@Injectable()
export class StartupChecks implements OnApplicationBootstrap {
  private readonly log = new Logger('StartupChecks');

  onApplicationBootstrap(): void {
    if (!startupChecksEnabled()) return;
    // deferred: boot and the first requests never wait for it
    const t = setTimeout(() => {
      runStartupChecks(platformDb(), this.log).catch((e: unknown) => this.log.warn(`startup checks skipped: ${e instanceof Error ? e.message : String(e)}`));
    }, 5_000);
    t.unref();
  }
}
