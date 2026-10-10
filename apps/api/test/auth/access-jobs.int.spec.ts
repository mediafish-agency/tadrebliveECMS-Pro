/**
 * «اشتراك المركز» and the scheduled work (docs/SAAS-DESIGN.md §4.3 «Jobs»: monthly student billing, LMS, digests are
 * skipped for a `billing_only` center, LMS revocations still run), against a throw-away center database (`ecms_t_b2j…`,
 * migrated and seeded like a new center, dropped afterwards):
 *  - MonthlyBillingJob: a billing_only center is not billed and gets no daily notifications, but the daily hooks
 *    (the LMS pass) still run; the same center in full or read_only is billed as before;
 *  - the session digests sweep leaves billing_only centers out;
 *  - the LMS worker of a billing_only center works only the money-relevant rows (the queue waits for the
 *    reactivation), and its daily pass does not run the safety net or the «mapping missing» notice.
 */
import '../core/test-env.js';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { cairoToday, firstOfMonth, shiftMonth, type AccessMode, type ScheduleSlot } from '@ecms/shared';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { latestSchemaVersion, migrateDb } from '../../src/db/migrator.js';
import { pg } from '../../src/db/pg.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../src/db/types.js';
import { MonthlyBillingJob, type CenterResult } from '../../src/modules/billing/monthly-billing.job.js';
import { enrollStudents } from '../../src/modules/groups/enrollment.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { lmsDaily } from '../../src/modules/lms/lms-daily.js';
import { drainCenter } from '../../src/modules/lms/lms-worker.js';
import { AttendanceSweepJob } from '../../src/modules/notifications/attendance-sweep.job.js';
import { seedTenant } from '../../src/platform/tenant-seed.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { dbReachable } from '../core/test-env.js';
import { withTenant } from '../helpers/tenant-ctx.js';

const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const CENTER_DB = `ecms_t_b2j${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...conn, database: process.env.PLATFORM_DB });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

const up = await dbReachable();
let pool: pg.Pool | null = null;
let db: TenantDb;
if (up) {
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(CENTER_DB)}`));
  await migrateDb(CENTER_DB, 'tenant');
  pool = new pg.Pool({ ...conn, database: CENTER_DB, max: 3 });
  db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
  await seedTenant(db, { nameAr: 'مركز البوابة', nameEn: null, owner: { name: 'المالك', phone: '+201000000888', passwordHash: 'x' } });
  registerDomainHooks();
}

afterAll(async () => {
  await pool?.end();
  if (up) await admin((c) => c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(CENTER_DB)} WITH (FORCE)`));
});

const center = (access: AccessMode): TenantRecord =>
  ({ id: 990_001, slug: `b2j-${access}`, nameAr: 'مركز', dbName: CENTER_DB, status: 'active', schemaVersion: latestSchemaVersion('tenant'), access }) as TenantRecord;

const today = cairoToday();
const M0 = firstOfMonth(today)!;
const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
let student = 0;
let gradeId = 0;

/** The current month's monthly charge of the student, removed (as if the job had not run yet this month). */
const dropThisMonth = () => db.execute(sql`delete from installments where student_id = ${student} and kind = 'monthly' and period_month = ${M0}::date`);
const monthly = async () => ((await db.execute(sql`
  select count(*)::int as n from installments where student_id = ${student} and kind = 'monthly' and state <> 'cancelled'`)).rows[0] as { n: number }).n;

beforeAll(async () => {
  if (!up) return;
  const engine = new EngineService();
  gradeId = ((await db.execute(sql`select id from grades order by sequence limit 1`)).rows[0] as { id: number }).id;
  const planId = ((await db.execute(sql`select id from payment_plans where type = 'monthly' order by id limit 1`)).rows[0] as { id: number }).id;
  const start = shiftMonth(M0, -2);
  const groupId = await withTenant(db, async () => {
    const teacher = await engine.create('teacher', { nameAr: 'مدرس البوابة', title: 'mr' });
    const subject = await engine.create('subject', { nameAr: 'مادة البوابة' });
    const g = await engine.create('group', {
      name: 'مجموعة البوابة', subjectId: subject.id, teacherId: teacher.id, gradeId, capacity: 20, defaultPlanId: planId, state: 'active', startDate: start, schedule: DAILY,
    });
    return g.id;
  }).catch((e: { getResponse?: () => unknown }) => {
    throw new Error(JSON.stringify(e.getResponse?.() ?? e));
  });
  student = await withTenant(db, async () => (await engine.create('student', { nameAr: 'طالب البوابة', gradeId })).id);
  const r = await withTenant(db, () => runInTx((tx) => enrollStudents(tx, groupId, { studentIds: [student], startDate: start }, 1)));
  expect(r.enrolled).toEqual([student]);
});

/** The job with its notifications and hooks recorded instead of run. */
class ProbeJob extends MonthlyBillingJob {
  notified: string[] = [];
  hooked: string[] = [];
  bill(t: TenantRecord): Promise<CenterResult> {
    return this.billCenter(t, today);
  }
  protected override async notifyDaily(_db: TenantDb, t: TenantRecord): Promise<void> {
    this.notified.push(t.slug);
  }
  protected override async runDailyHooks(_db: TenantDb, t: TenantRecord): Promise<void> {
    this.hooked.push(t.slug);
  }
}

describe.skipIf(!up)('jobs skip a billing_only center («اشتراك المركز»)', () => {
  it('monthly student billing: billing_only is not billed and not notified, the daily hooks still run', async () => {
    const months = await monthly();
    expect(months).toBeGreaterThanOrEqual(3); // two months back, then this one
    await dropThisMonth();

    const job = new ProbeJob();
    expect(await job.bill(center('billing_only'))).toEqual({ billed: 0, cancelled: 0, credited: 0 });
    expect(await monthly()).toBe(months - 1);
    expect(job.notified).toEqual([]);
    expect(job.hooked).toEqual(['b2j-billing_only']);

    // read_only and full are billed as before
    for (const access of ['read_only', 'full'] as const) {
      const run = await job.bill(center(access));
      expect(run.billed, access).toBe(1);
      expect(await monthly()).toBe(months);
      expect(job.notified.at(-1)).toBe(`b2j-${access}`);
      expect(job.hooked.at(-1)).toBe(`b2j-${access}`);
      await dropThisMonth();
    }
    await job.bill(center('full'));
  });

  it('the session digests sweep leaves billing_only centers out', async () => {
    const swept: string[] = [];
    class ProbeSweep extends AttendanceSweepJob {
      protected override activeCenters(): TenantRecord[] {
        return [center('full'), center('read_only'), center('billing_only')].map((t, i) => ({ ...t, id: t.id + i }));
      }
      protected override lease(): { db: TenantConn; release: () => void } {
        return { db: db as unknown as TenantConn, release: () => undefined };
      }
      override async sweepCenter(_db: TenantConn, t: TenantRecord): Promise<number> {
        swept.push(t.slug);
        return 0;
      }
    }
    const run = await new ProbeSweep().tick();
    expect(run).toMatchObject({ centers: 2, skipped: 0, failed: 0 });
    expect(swept.sort()).toEqual(['b2j-full', 'b2j-read_only']);
  });

  it('LMS: the worker of a billing_only center leaves the queue for later; its daily pass skips the sync proper', async () => {
    // an enabled integration with a queued (student, month) and no course mapping for the grade
    await db.execute(sql`update lms_settings set enabled = true, environment = 'test', instance_id = 1001, sync_from_month = ${shiftMonth(M0, -1)}::date where id = 1`);
    await db.execute(sql`insert into lms_queue (student_id, period_month, due_at) values (${student}, ${M0}::date, now())
      on conflict (student_id, period_month) do update set due_at = excluded.due_at`);
    const queued = async () => ((await db.execute(sql`select count(*)::int as n from lms_queue where student_id = ${student}`)).rows[0] as { n: number }).n;

    const locked = await withTenant(db, () => drainCenter(db as unknown as TenantConn, center('billing_only')));
    expect(locked).toMatchObject({ reconciled: 0, processed: 0, skipped: 'disabled' });
    expect(await queued()).toBe(1);

    const daily = await withTenant(db, () => lmsDaily(db, center('billing_only'), today));
    expect(daily).toMatchObject({ queued: 0, mappingMissing: 0 });

    // the same center, full: the queue is reconciled and the missing mapping is told
    const open = await withTenant(db, () => drainCenter(db as unknown as TenantConn, center('full')));
    expect(open.reconciled).toBeGreaterThanOrEqual(1);
    expect(await queued()).toBe(0);
    const fullDaily = await withTenant(db, () => lmsDaily(db, center('full'), today));
    expect(fullDaily.mappingMissing).toBeGreaterThanOrEqual(1);
  });
});
