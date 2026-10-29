/**
 * The accounting's background work (docs/ACCOUNTING.md §3, §9, §10):
 *   - the sweep: every ACC_SWEEP_MS, the live centers whose pool is open (busy now) drain their queue — what a failed
 *     flush or a write outside runInTx left;
 *   - the daily pass (registerDailyCenterHook: after the monthly billing, every active center, on its short-lived pool):
 *     a live center recognises the charges that fell due today (queueDueStudents + drain) and stores the reconciliation
 *     in acc_settings.reconcile (shown on the reports' page); a center waiting for its go-live (stage `opening`) has its
 *     queue posted as history (bounded); a center whose history is not posted yet is the night job's;
 *   - the night backfill (AccountingBackfillJob): its own loop, never inside the billing's — only between 22:00 and 08:00
 *     Cairo, one center at a time on a short-lived pool, a time budget per center covering its chunks, the queue drain and
 *     the verification; resumed the next tick / night. The CLI (`acc-backfill`) runs it at any hour.
 * Off under tests (specs call them).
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
import { drizzle } from 'drizzle-orm/node-postgres';
import { ACC_LIMITS, cairoToday, type AccReconciliation } from '@ecms/shared';
import { runWithContext, type ReqCtx } from '../core/tenancy/tenant-context.js';
import { baseConn, pg } from '../db/pg.js';
import { guardPoolClients } from '../db/tenant-pools.js';
import * as tenantSchema from '../db/tenant.schema.js';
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

/** Attachments no expense or vendor bill uses, older than ACC_LIMITS.attachmentOrphanHours (a photo uploaded, the form abandoned). */
export async function deleteOrphanAttachments(db: TenantDb | TenantConn): Promise<number> {
  const r = await rows<{ id: number }>(db as TenantConn, sql`
    delete from acc_attachments a
    where a.created_at < now() - make_interval(hours => ${ACC_LIMITS.attachmentOrphanHours})
      and not exists (select 1 from acc_expenses e where e.attachment_id = a.id)
      and not exists (select 1 from acc_vendor_bills b where b.attachment_id = a.id)
    returning a.id`);
  return r.length;
}

/**
 * The daily pass of one center: orphan attachments; a center waiting for its go-live posts its queue as history (what was
 * recorded since its backfill; bounded — the go-live posts the rest); a live one recognises what fell due, drains, and
 * stores the reconciliation. The history itself is never backfilled here (the night job's, outside the billing loop).
 */
export async function accountingDaily(db: TenantDb | TenantConn, asOf: string): Promise<{ queued: number; drained: number; ok: boolean } | null> {
  const conn = db as TenantConn;
  const s = await one<{ live: boolean; backfilledAt: Date | null }>(conn, sql`select live, backfilled_at as "backfilledAt" from acc_settings where id = 1`).catch(() => null);
  if (!s) return null;
  await deleteOrphanAttachments(conn);
  if (!s.live) {
    if (!s.backfilledAt) return null;
    const d = await drainQueue(conn, { force: true, mode: 'backfill', maxRounds: 100, asOf });
    return { queued: 0, drained: d.done, ok: d.failed === 0 };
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

/** The night window of the backfill job: 22:00–08:00 Cairo (the centers' working hours are left alone). */
export function inBackfillWindow(now: Date = new Date()): boolean {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hour12: false }).format(now)) % 24;
  return h >= 22 || h < 8;
}

/** One center's share of a night: its chunks, the queue drain and the verification all within this budget. */
export const ACC_BACKFILL_BUDGET_MS = 4 * 60_000;
const BACKFILL_EVERY_MS = 15 * 60_000;

/**
 * The night backfill (docs/ACCOUNTING.md §10): every BACKFILL_EVERY_MS between 22:00 and 08:00 Cairo, each active
 * center (on the current schema) whose history is not posted yet runs runBackfill with ACC_BACKFILL_BUDGET_MS, one at a
 * time on a short-lived pool of its own (max 2 connections); a center done is not looked at again by this process.
 */
@Injectable()
export class AccountingBackfillJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AccountingBackfill');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  private stopped = false;
  private readonly done = new Set<string>();

  onModuleInit(): void {
    if (!monthlyBillingJobEnabled()) return;
    this.timer = setInterval(() => void this.tick(), BACKFILL_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick(now: Date = new Date()): Promise<number> {
    if (!inBackfillWindow(now)) return Promise.resolve(0);
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<number> {
    let list: TenantRecord[];
    try {
      list = await platformDb().select().from(tenants).where(eq(tenants.status, 'active'));
    } catch (e) {
      this.log.warn(`backfill: ${e instanceof Error ? e.message : String(e)}`);
      return 0;
    }
    const latest = latestSchemaVersion('tenant');
    let n = 0;
    for (const t of list) {
      if (this.stopped || !inBackfillWindow()) break;
      if (t.schemaVersion !== latest || this.done.has(t.dbName)) continue;
      const pool = new pg.Pool({
        ...baseConn(), database: t.dbName, max: 2, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-acc-backfill',
      });
      guardPoolClients(pool, 'acc-backfill', { dbName: t.dbName });
      try {
        const db: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
        const c: ReqCtx = { kind: 'tenant', tenant: t, db, platformDb: platformDb(), lang: 'ar', host: '' };
        await runWithContext(c, async () => {
          const s = await one<{ backfilledAt: Date | null; live: boolean }>(db, sql`select backfilled_at as "backfilledAt", live from acc_settings where id = 1`);
          if (!s || s.backfilledAt || s.live) {
            this.done.add(t.dbName);
            return;
          }
          const r = await runBackfill(db as unknown as TenantConn, { asOf: cairoToday(), maxMs: ACC_BACKFILL_BUDGET_MS });
          n++;
          if (r.status.state === 'done') this.done.add(t.dbName);
        });
      } catch (e) {
        this.log.warn(`backfill ${t.slug}: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        await pool.end().catch(() => undefined);
      }
    }
    return n;
  }
}
