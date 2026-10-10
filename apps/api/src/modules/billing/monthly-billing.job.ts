/**
 * Bills each month as it starts (ensureMonthlyCharges) in every active center — an in-process job, no cron.
 * It runs a few seconds after startup, then checks every 15 minutes whether the Cairo date changed; on a new date it
 * walks the centers two at a time, each through a small connection of its own that is closed right after (never the
 * shared tenant pools: a sweep over every center would fill their LRU, evict the pools live requests use and keep up to
 * 3 idle connections per center open for minutes, on a database server shared with other clients).
 * In each center it first cancels months billed ahead by an older version (cancelFutureMonths), spends credit the
 * migration released while older charges are open (spendReleasedCredit), then bills.
 * A center that fails does not stop the others and is retried at the next check. A center on another schema version
 * (not migrated yet) is skipped: the deploy restarts the API after migrating, and the next run takes it.
 * Off under tests (they call tick()). The screens that show or collect money due bill a missing month themselves
 * (refreshMonthlyCharges), so the job only has to be timely. After billing, the center's daily notifications run on the
 * same pool (notifications/digests.ts, best-effort), then the registered daily hooks (registerDailyCenterHook).
 * «اشتراك المركز» (docs/SAAS-DESIGN.md §4.3): a center whose access is `billing_only` (locked / ended) is neither billed
 * nor sent its daily notifications; only the daily hooks run, and they see the access mode (the LMS daily pass then
 * keeps only its revocation work). The months it missed are billed by the first run after it is reactivated (and by
 * the money screens themselves, refreshMonthlyCharges).
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { cairoToday } from '@ecms/shared';
import { skipsCenterJobs } from '../../auth/subscription-access.js';
import { runWithContext, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import { errorText, latestSchemaVersion } from '../../db/migrator.js';
import { baseConn, pg } from '../../db/pg.js';
import { platformDb } from '../../db/platform-db.js';
import { tenants } from '../../db/platform.schema.js';
import { guardPoolClients } from '../../db/tenant-pools.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import type { TenantDb, TenantRecord } from '../../db/types.js';
import { dailyNotifications } from '../notifications/digests.js';
import { maxDate } from './dates.js';
import { cancelFutureMonths, refreshMonthlyCharges, spendReleasedCredit } from './plans.js';

const START_DELAY_MS = 5_000;
const CHECK_EVERY_MS = 15 * 60_000;
const CONCURRENCY = 2;

export interface CenterFailure {
  id: number;
  slug: string;
  error: string;
}

/** What one center's run did. */
export interface CenterResult {
  /** months billed */
  billed: number;
  /** future months left by an older version, cancelled */
  cancelled: number;
  /** credit allocations made by spendReleasedCredit */
  credited?: number;
}

export interface MonthlyBillingRun extends CenterResult {
  /** Cairo date billed up to */
  date: string;
  centers: number;
  failed: CenterFailure[];
  /** active centers on another schema version, skipped */
  notReady: number;
}

/**
 * Extra per-center daily work run after the daily notifications, on the same short-lived pool, best-effort (an error
 * is logged and never marks the center as failed). Other modules register here (the LMS daily pass); billing knows
 * nothing about them.
 */
export type DailyCenterHook = (db: TenantDb, t: TenantRecord, asOf: string) => Promise<void>;
const dailyHooks: DailyCenterHook[] = [];
export function registerDailyCenterHook(fn: DailyCenterHook): void {
  if (!dailyHooks.includes(fn)) dailyHooks.push(fn);
}

/** The job never runs on its own under tests (vitest sets VITEST, NODE_ENV=test). */
export const monthlyBillingJobEnabled = (): boolean => !process.env['VITEST'] && process.env['NODE_ENV'] !== 'test';

/** Run `fn` for every center, `concurrency` at a time; a failing center is recorded and the others go on. */
export async function billCenters<T extends { id: number; slug: string }>(
  list: readonly T[], fn: (t: T) => Promise<CenterResult>, concurrency = CONCURRENCY, stopped: () => boolean = () => false,
): Promise<Required<CenterResult> & { failed: CenterFailure[] }> {
  let next = 0;
  const total: Required<CenterResult> = { billed: 0, cancelled: 0, credited: 0 };
  const failed: CenterFailure[] = [];
  const worker = async () => {
    while (next < list.length && !stopped()) {
      const t = list[next++]!;
      try {
        const r = await fn(t);
        total.billed += r.billed;
        total.cancelled += r.cancelled;
        total.credited += r.credited ?? 0;
      } catch (e) {
        failed.push({ id: t.id, slug: t.slug, error: errorText(e) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length)) }, worker));
  return { ...total, failed };
}

@Injectable()
export class MonthlyBillingJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('MonthlyBilling');
  private startTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** Cairo date of the last run */
  private lastDate: string | null = null;
  /** centers that failed: run again at the next check */
  private readonly retry = new Set<number>();
  private running: Promise<MonthlyBillingRun | null> | null = null;
  private stopped = false;

  onModuleInit(): void {
    if (!monthlyBillingJobEnabled()) return;
    // deferred: boot (and the first requests) never wait for it
    this.startTimer = setTimeout(() => void this.tick(), START_DELAY_MS);
    this.startTimer.unref();
    this.timer = setInterval(() => void this.tick(), CHECK_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.startTimer) clearTimeout(this.startTimer);
    if (this.timer) clearInterval(this.timer);
    this.startTimer = null;
    this.timer = null;
  }

  /** One check: a run when the Cairo date changed since the last one, or for the centers to retry. Never overlaps. */
  tick(now: Date = new Date()): Promise<MonthlyBillingRun | null> {
    this.running ??= this.check(cairoToday(now)).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Active centers (platform DB). */
  protected centers(): Promise<TenantRecord[]> {
    return platformDb().select().from(tenants).where(eq(tenants.status, 'active'));
  }

  /** One center, through a short-lived pool of its own: drop months billed ahead by an older version, then bill the started ones. */
  protected async billCenter(t: TenantRecord, date: string): Promise<CenterResult> {
    // a run that started before midnight reaches this center after it: never bill as of yesterday (that would cancel
    // the new month's charges as "future")
    const asOf = maxDate([date, cairoToday()]);
    // max 2: a transaction plus one read beside it, at most CONCURRENCY × 2 connections for the whole sweep
    const pool = new pg.Pool({
      ...baseConn(), database: t.dbName, max: 2, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000,
      application_name: 'ecms-billing-job', query_timeout: 60_000,
    });
    guardPoolClients(pool, 'billing-job', { dbName: t.dbName });
    try {
      const db: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
      const c: ReqCtx = { kind: 'tenant', tenant: t, db, platformDb: platformDb(), lang: 'ar', host: '' };
      return await runWithContext(c, async () => {
        if (skipsCenterJobs(t)) {
          // locked / ended: no student billing, no digests — only the hooks (LMS revocations)
          await this.runDailyHooks(db, t, asOf);
          return { cancelled: 0, credited: 0, billed: 0 };
        }
        const cancelled = await cancelFutureMonths(db, asOf);
        const credited = await spendReleasedCredit(db);
        const billed = await refreshMonthlyCharges(db, { asOf });
        await this.notifyDaily(db, t, asOf, billed);
        await this.runDailyHooks(db, t, asOf);
        return { cancelled, credited, billed };
      });
    } finally {
      await pool.end().catch(() => undefined);
    }
  }

  /**
   * The center's daily notifications (billing summary, overdue digest, yesterday's attendance catch-up, retention):
   * best-effort, an error is logged and never marks the center as failed (billing is done).
   */
  protected async notifyDaily(db: TenantDb, t: TenantRecord, asOf: string, billed: number): Promise<void> {
    try {
      await dailyNotifications(db, t, asOf, { billed });
    } catch (e) {
      this.log.warn(`daily notifications ${t.slug}: ${errorText(e)}`);
    }
  }

  /** The registered per-center hooks (registerDailyCenterHook), each best-effort. */
  protected async runDailyHooks(db: TenantDb, t: TenantRecord, asOf: string): Promise<void> {
    for (const hook of dailyHooks) {
      try {
        await hook(db, t, asOf);
      } catch (e) {
        this.log.warn(`daily hook ${t.slug}: ${errorText(e)}`);
      }
    }
  }

  private async check(date: string): Promise<MonthlyBillingRun | null> {
    const newDay = date !== this.lastDate;
    if (this.stopped || (!newDay && !this.retry.size)) return null;
    let list: TenantRecord[];
    try {
      list = await this.centers();
    } catch (e) {
      this.log.warn(`monthly charges ${date}: could not list the centers: ${errorText(e)}`);
      return null; // the next check tries again
    }
    const targets = newDay ? list : list.filter((t) => this.retry.has(t.id));
    this.lastDate = date;
    this.retry.clear();
    // only centers on this code's schema (never one migrated by another version)
    const latest = latestSchemaVersion('tenant');
    const ready = targets.filter((t) => t.schemaVersion === latest);

    const r = await billCenters(ready, (t) => this.billCenter(t, date), CONCURRENCY, () => this.stopped);
    for (const f of r.failed) this.retry.add(f.id);
    const run: MonthlyBillingRun = {
      date, centers: ready.length, billed: r.billed, cancelled: r.cancelled, credited: r.credited, failed: r.failed,
      notReady: targets.length - ready.length,
    };
    const failed = r.failed.length ? ` — failed: ${r.failed.map((f) => `${f.slug} (${f.error})`).join('; ')}` : '';
    const line = `monthly charges ${date}: ${run.centers} center(s), ${run.billed} month(s) billed, ${r.failed.length} failed`
      + `${run.cancelled ? `, ${run.cancelled} month(s) billed ahead cancelled` : ''}`
      + `${r.credited ? `, ${r.credited} credit allocation(s)` : ''}`
      + `${run.notReady ? `, ${run.notReady} skipped (other schema version)` : ''}${failed}`;
    if (r.failed.length) this.log.warn(line);
    else this.log.log(line);
    return run;
  }
}
