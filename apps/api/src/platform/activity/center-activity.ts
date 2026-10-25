/**
 * A center's activity (@ecms/shared sales.ts; platform table `tenant_activity`, platform migration 0019): whether it
 * really started using ECMS Pro in its first days. Read from the center's OWN database in one read-only transaction (a
 * few COUNT / MIN, statement_timeout 5 s) — counts and timestamps only, nothing personal leaves it — and stored on the
 * platform: `metrics` replaced, each first_* kept at its earliest (`least`: a later read never moves it, a deleted row
 * never erases it). The center's pool is borrowed when it is open, else a one-connection pool of its own is used and
 * closed (an idle center's pool is never kept warm: owner-notify.ts's rule).
 *
 * Who reads: hourly every ACTIVE center, one at a time (commerce/jobs.ts `tenant-activity`; a failing center is logged
 * and skipped), and one center right after it is created (TenantsService.create, after its provisioning). The console
 * reads the rows: the centers list (registry `tenant.activity` / `tenant.activation`), the center's «النشاط» card
 * (GET API.platform.tenantActivity(id): tenantActivityDto), the dashboard (DashboardService) and the media buyer's
 * funnel (scripts/campaign/media-buyer/funnel.mjs).
 */
import { Logger } from '@nestjs/common';
import { ACTIVATION_WINDOW_HOURS, activationState, type TenantActivityDto, type TenantActivityMetrics } from '@ecms/shared';
import { asc, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { baseConn, pg } from '../../db/pg.js';
import { platformDb } from '../../db/platform-db.js';
import { tenantActivity, tenants } from '../../db/platform.schema.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import { guardPoolClients, tenantPools } from '../../db/tenant-pools.js';
import type { PlatformConn, TenantConn, TenantDb, TenantRecord } from '../../db/types.js';

const log = new Logger('TenantActivity');

/** Each read of a center's database stops after this (the hourly job never waits on one center). */
export const ACTIVITY_STATEMENT_TIMEOUT_MS = 5_000;

/** What one read of a center's database answers. */
export interface ActivityFacts {
  metrics: TenantActivityMetrics;
  firstStudentAt: Date | null;
  firstGroupAt: Date | null;
  firstAttendanceAt: Date | null;
  firstPaymentAt: Date | null;
}

interface FactsRow {
  students: number;
  groups: number;
  sessions_taken: number;
  attendance_marks: number;
  payments: number;
  first_student_at: Date | string | null;
  first_group_at: Date | string | null;
  first_attendance_at: Date | string | null;
  first_payment_at: Date | string | null;
}

const date = (v: Date | string | null): Date | null => (v === null ? null : v instanceof Date ? v : new Date(v));

/**
 * The counts and the first timestamps of a center, in one READ ONLY transaction (set first: it never writes there). The first attendance is the earliest
 * moment attendance was recorded: a sheet saved (class_sessions.attendance_taken_at), a mark written or a check-in
 * (attendance.updated_at / check_in_at) — each is at or after the first mark, so the earliest of them is the closest the
 * data keeps (and the stored value never moves later).
 */
export async function readActivity(db: TenantConn): Promise<ActivityFacts> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw('set transaction read only'));
    await tx.execute(sql.raw(`set local statement_timeout = ${ACTIVITY_STATEMENT_TIMEOUT_MS}`));
    const r = await tx.execute(sql`
      select
        (select count(*) from students)::int as students,
        (select min(created_at) from students) as first_student_at,
        (select count(*) from groups)::int as groups,
        (select min(created_at) from groups) as first_group_at,
        (select count(*) from class_sessions where attendance_taken_at is not null)::int as sessions_taken,
        (select count(*) from attendance)::int as attendance_marks,
        least((select min(attendance_taken_at) from class_sessions), (select min(least(check_in_at, updated_at)) from attendance)) as first_attendance_at,
        (select count(*) from payments)::int as payments,
        (select min(created_at) from payments) as first_payment_at`);
    const f = r.rows[0] as unknown as FactsRow;
    return {
      metrics: {
        students: Number(f.students), groups: Number(f.groups), sessionsTaken: Number(f.sessions_taken),
        attendanceMarks: Number(f.attendance_marks), payments: Number(f.payments),
      },
      firstStudentAt: date(f.first_student_at),
      firstGroupAt: date(f.first_group_at),
      firstAttendanceAt: date(f.first_attendance_at),
      firstPaymentAt: date(f.first_payment_at),
    };
  }, { accessMode: 'read only' });
}

/** Store one read: the metrics replaced, each first_* kept at its earliest (least() ignores a null). */
export async function storeActivity(conn: PlatformConn, tenantId: number, f: ActivityFacts, now: Date = new Date()): Promise<void> {
  const earliest = (col: string) => sql.raw(`least(tenant_activity.${col}, excluded.${col})`);
  await conn.insert(tenantActivity).values({
    tenantId, metrics: f.metrics, firstStudentAt: f.firstStudentAt, firstGroupAt: f.firstGroupAt, firstAttendanceAt: f.firstAttendanceAt,
    firstPaymentAt: f.firstPaymentAt, computedAt: now,
  }).onConflictDoUpdate({
    target: tenantActivity.tenantId,
    set: {
      metrics: f.metrics, computedAt: now, firstStudentAt: earliest('first_student_at'), firstGroupAt: earliest('first_group_at'),
      firstAttendanceAt: earliest('first_attendance_at'), firstPaymentAt: earliest('first_payment_at'),
    },
  });
}

/** Run `fn` on the center's database: its open pool, or a short-lived one-connection pool closed after. */
async function withCenterDb<T>(t: Pick<TenantRecord, 'dbName'>, fn: (db: TenantConn) => Promise<T>): Promise<T> {
  const lease = tenantPools().leaseIfOpen(t.dbName);
  if (lease) {
    try {
      return await fn(lease.db as unknown as TenantConn);
    } finally {
      lease.release();
    }
  }
  const pool = new pg.Pool({
    ...baseConn(), database: t.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000,
    application_name: 'ecms-activity', query_timeout: ACTIVITY_STATEMENT_TIMEOUT_MS * 2,
  });
  guardPoolClients(pool, 'activity', { dbName: t.dbName });
  try {
    const db: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
    return await fn(db as unknown as TenantConn);
  } finally {
    await pool.end().catch(() => undefined);
  }
}

/** Read one ACTIVE center and store it; false for a center that is not active (never read). Throws on a read failure. */
export async function refreshTenantActivity(t: Pick<TenantRecord, 'id' | 'dbName' | 'status'>, conn: PlatformConn = platformDb(), now: Date = new Date()): Promise<boolean> {
  if (t.status !== 'active') return false;
  const facts = await withCenterDb(t, readActivity);
  await storeActivity(conn, t.id, facts, now);
  return true;
}

export interface ActivityRun {
  checked: number;
  updated: number;
  failed: number;
}

/** Every active center, one after the other (the hourly job): one that fails is logged and the others go on. */
export async function refreshAllActivity(conn: PlatformConn = platformDb(), now: Date = new Date()): Promise<ActivityRun> {
  const out: ActivityRun = { checked: 0, updated: 0, failed: 0 };
  const list = await conn.select({ id: tenants.id, slug: tenants.slug, dbName: tenants.dbName, status: tenants.status })
    .from(tenants).where(eq(tenants.status, 'active')).orderBy(asc(tenants.id));
  for (const t of list) {
    out.checked++;
    try {
      if (await refreshTenantActivity(t, conn, now)) out.updated++;
    } catch (e) {
      out.failed++;
      log.warn({ msg: 'center activity not read', tenant: t.slug, err: e instanceof Error ? loggableError(e).msg : String(e) });
    }
  }
  return out;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** The «النشاط» card of a center (null when the center does not exist). */
export async function tenantActivityDto(tenantId: number, conn: PlatformConn = platformDb(), now: Date = new Date()): Promise<TenantActivityDto | null> {
  const [t] = await conn.select({ id: tenants.id, createdAt: tenants.createdAt }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!t) return null;
  const [a] = await conn.select().from(tenantActivity).where(eq(tenantActivity.tenantId, tenantId)).limit(1);
  const activation = a ? activationState(t.createdAt, a.firstAttendanceAt, now) : null;
  return {
    tenantId, createdAt: t.createdAt.toISOString(), windowHours: ACTIVATION_WINDOW_HOURS,
    computedAt: iso(a?.computedAt ?? null), metrics: a?.metrics ?? null,
    firstStudentAt: iso(a?.firstStudentAt ?? null), firstGroupAt: iso(a?.firstGroupAt ?? null),
    firstAttendanceAt: iso(a?.firstAttendanceAt ?? null), firstPaymentAt: iso(a?.firstPaymentAt ?? null),
    activation, activated: activation === 'activated', hasStudents: (a?.metrics.students ?? 0) > 0,
  };
}
