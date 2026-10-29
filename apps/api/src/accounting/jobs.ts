/**
 * The accounting's background work (docs/ACCOUNTING.md §3, §9):
 *   - the sweep: every ACC_SWEEP_MS, the live centers whose pool is open (busy now) drain their queue — what a failed
 *     flush or a write outside runInTx left;
 *   - the daily pass (registerDailyCenterHook: after the monthly billing, every active center, on its short-lived pool):
 *     the charges that fell due today are recognised (queueDueStudents + drain), then the reconciliation is stored in
 *     acc_settings.reconcile (shown on the reports' page).
 * A center that is not live yet (history not backfilled) is skipped by both. Off under tests (specs call them).
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { latestSchemaVersion } from '../db/migrator.js';
import { platformDb } from '../db/platform-db.js';
import { tenants } from '../db/platform.schema.js';
import { tenantPools } from '../db/tenant-pools.js';
import type { TenantConn, TenantDb, TenantRecord } from '../db/types.js';
import { monthlyBillingJobEnabled } from '../modules/billing/monthly-billing.job.js';
import { one, rows } from '../modules/billing/sql.js';
import { ACC_LIMITS, type AccReconciliation } from '@ecms/shared';
import { runBackfill } from './backfill.js';
import { drainQueue, queueDueStudents } from './queue.js';
import { reconcile } from './reconcile.js';

export const ACC_SWEEP_MS = 60_000;

/**
 * Run the reconciliation now and store it (POST API.acc.reconcile, the daily pass): what fell due today is recognised
 * first when the center is live; the checks themselves run in one transaction under a statement timeout.
 */
export async function runReconcile(db: TenantDb | TenantConn, asOf: string): Promise<AccReconciliation> {
  const conn = db as TenantConn;
  const s = await one<{ live: boolean }>(conn, sql`select live from acc_settings where id = 1`);
  if (s?.live) {
    await queueDueStudents(conn, asOf);
    await drainQueue(conn, { asOf, maxRounds: 200 });
  }
  return conn.transaction(async (t) => {
    const tx = t as unknown as TenantConn;
    await tx.execute(sql.raw(`set local statement_timeout = ${ACC_LIMITS.reconcileTimeoutMs}`));
    const r = await reconcile(tx, asOf);
    await tx.execute(sql`update acc_settings set reconcile = ${JSON.stringify(r)}::jsonb, reconcile_at = now() where id = 1`);
    return r;
  });
}

/** Attachments no expense uses, older than ACC_LIMITS.attachmentOrphanHours (a photo uploaded, the form abandoned). */
export async function deleteOrphanAttachments(db: TenantDb | TenantConn): Promise<number> {
  const r = await rows<{ id: number }>(db as TenantConn, sql`
    delete from acc_attachments a
    where a.created_at < now() - make_interval(hours => ${ACC_LIMITS.attachmentOrphanHours})
      and not exists (select 1 from acc_expenses e where e.attachment_id = a.id)
    returning a.id`);
  return r.length;
}

/**
 * The daily pass of one center: orphan attachments; a center not live yet backfills its history (a time budget, resumed
 * the next day; the CLI does it at once); a live one recognises what fell due, drains, and stores the reconciliation.
 */
export async function accountingDaily(db: TenantDb | TenantConn, asOf: string, opts: { backfillMs?: number } = {}): Promise<{ queued: number; drained: number; ok: boolean } | null> {
  const conn = db as TenantConn;
  const s = await one<{ live: boolean; backfilledAt: Date | null }>(conn, sql`select live, backfilled_at as "backfilledAt" from acc_settings where id = 1`).catch(() => null);
  if (!s) return null;
  await deleteOrphanAttachments(conn);
  if (!s.live) {
    if (!s.backfilledAt) await runBackfill(conn, { asOf, maxMs: opts.backfillMs ?? 5 * 60_000 });
    return null;
  }
  const queued = await queueDueStudents(conn, asOf);
  const d = await drainQueue(conn, { asOf, maxRounds: 500 });
  const r = await runReconcile(conn, asOf);
  await conn.execute(sql`update acc_settings set last_accrual_on = ${asOf} where id = 1`);
  return { queued, drained: d.done, ok: r.ok };
}

@Injectable()
export class AccountingSweepJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AccountingSweep');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  private stopped = false;

  onModuleInit(): void {
    if (!monthlyBillingJobEnabled()) return;
    this.timer = setInterval(() => void this.tick(), ACC_SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick(): Promise<number> {
    this.running ??= this.sweep().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async sweep(): Promise<number> {
    let list: TenantRecord[];
    try {
      list = await platformDb().select().from(tenants).where(eq(tenants.status, 'active'));
    } catch (e) {
      this.log.warn(`sweep: ${e instanceof Error ? e.message : String(e)}`);
      return 0;
    }
    const latest = latestSchemaVersion('tenant');
    const pools = tenantPools();
    let n = 0;
    for (const t of list) {
      if (this.stopped) break;
      if (t.schemaVersion !== latest) continue;
      // only centers in use now (their pool is open): the daily pass covers the idle ones
      const lease = pools.leaseIfOpen(t.dbName);
      if (!lease) continue;
      try {
        const db = lease.db as TenantDb;
        const waiting = await one<{ n: boolean }>(db, sql`select exists (select 1 from acc_queue) and (select live from acc_settings where id = 1) as n`);
        if (waiting?.n) {
          await drainQueue(db, { maxRounds: 20 });
          n++;
        }
      } catch (e) {
        this.log.warn(`sweep ${t.slug}: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        lease.release();
      }
    }
    return n;
  }
}
