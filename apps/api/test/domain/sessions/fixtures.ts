/**
 * Shared setup for the session / attendance / group integration specs: a local tenant DB
 * (`scripts/dev-tenant-db.sh a4`, override with ECMS_DOMAIN_TEST_DB=<name>), the generic engine with
 * the domain hooks registered, users of the seeded roles, and small builders. Every spec skips itself
 * when the database is not reachable.
 */
import { inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { SEEDED_ROLES, cairoToday, type ScheduleSlot } from '@ecms/shared';
import { devTenantDb, testOwner, withTenant } from '../../helpers/tenant-ctx.js';
import type { AuthUser } from '../../../src/core/tenancy/tenant-context.js';
import { runInTx } from '../../../src/core/tenancy/tenant-context.js';
import { pg } from '../../../src/db/pg.js';
import * as tenantSchema from '../../../src/db/tenant.schema.js';
import { grades, paymentPlans, subjects } from '../../../src/db/tenant.schema.js';
import type { TenantDb } from '../../../src/db/types.js';
import { EngineService } from '../../../src/registry/engine.service.js';
import { registerDomainHooks } from '../../../src/modules/groups/domain-hooks.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';

export const DB_NAME = process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
export const engine = new EngineService();
export const today = cairoToday();
export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

/** Every weekday 16:00–18:00, so any date has a slot. */
export const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));

export function roleUser(role: string, id: number, teacherId: number | null = null): AuthUser {
  const perms = SEEDED_ROLES.find((r) => r.key === role)!.permissions;
  return { id, name: role, kind: 'tenant', isOwner: false, roles: [role], perms: new Set(perms), teacherId, tokenVersion: 0 };
}

export async function openDomainDb(): Promise<{ db: TenantDb; end: () => Promise<void>; up: boolean }> {
  const { db, pool } = devTenantDb(DB_NAME);
  const up = await pool.query('select 1 from center_settings limit 1').then(() => true, () => false);
  if (up) registerDomainHooks();
  return { db, end: () => pool.end(), up };
}

/** Status + API error code of a rejected call. */
export async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code };
  }
  throw new Error('expected a failure');
}

export interface Basics {
  gradeId: number;
  subjectId: number;
  monthlyPlanId: number;
  perSessionPlanId: number;
}

export function basics(db: TenantDb): Promise<Basics> {
  return withTenant(db, () => runInTx(async (tx) => {
    // the seeded «الثالث الثانوي» (named «تالتة ثانوي» in a dev DB created before tenant migration 0003)
    const [g] = await tx.select({ id: grades.id }).from(grades).where(inArray(grades.shortAr, ['الثالث الثانوي', 'تالتة ثانوي'])).limit(1);
    const [s] = await tx.insert(subjects).values({ nameAr: `مادة ${RUN}`, code: `S${RUN}` }).returning({ id: subjects.id });
    const [m] = await tx.insert(paymentPlans).values({ nameAr: `شهري ${RUN}`, type: 'monthly', amount: 300, dueDay: 1 }).returning({ id: paymentPlans.id });
    const [p] = await tx.insert(paymentPlans).values({ nameAr: `حصة ${RUN}`, type: 'per_session', amount: 80 }).returning({ id: paymentPlans.id });
    return { gradeId: g!.id, subjectId: s!.id, monthlyPlanId: m!.id, perSessionPlanId: p!.id };
  }));
}

export const owner = testOwner;

export async function createTeacher(db: TenantDb, nameAr: string): Promise<number> {
  const t = await withTenant(db, () => engine.create('teacher', { nameAr: `${nameAr} ${RUN}`, title: 'mr' }));
  return t.id;
}

export async function createGroup(db: TenantDb, b: Basics, v: Record<string, unknown>): Promise<number> {
  const g = await withTenant(db, () => engine.create('group', {
    name: `مجموعة ${RUN} ${Math.random().toString(36).slice(2, 7)}`, subjectId: b.subjectId, gradeId: b.gradeId, capacity: 20,
    defaultPlanId: b.monthlyPlanId, state: 'active', startDate: today, schedule: DAILY, ...v,
  }));
  return g.id;
}

export async function createStudents(db: TenantDb, b: Basics, n: number): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = await withTenant(db, () => engine.create('student', { nameAr: `طالب ${RUN} ${i}`, gradeId: b.gradeId }));
    ids.push(s.id);
  }
  return ids;
}

export async function enroll(db: TenantDb, groupId: number, studentIds: number[]): Promise<void> {
  const r = await withTenant(db, () => runInTx((tx) => enrollStudents(tx, groupId, { studentIds }, 1)));
  if (r.enrolled.length !== studentIds.length) throw new Error(`enroll failed: ${JSON.stringify(r.errors)}`);
}

export async function sessionOn(db: TenantDb, groupId: number, date: string, start = '16:00'): Promise<{ id: number; state: string; teacherId: number | null } | undefined> {
  const r = await db.execute(sql`
    select id, state, teacher_id as "teacherId" from class_sessions where group_id = ${groupId} and date = ${date}::date and start_time = ${start}::time`);
  return r.rows[0] as { id: number; state: string; teacherId: number | null } | undefined;
}

export interface Charge {
  id: number;
  state: string;
  paidAmount: number;
  residual: number;
  dueDate: string;
}

export async function sessionCharges(db: TenantDb, sessionId: number, studentId: number): Promise<Charge[]> {
  const r = await db.execute(sql`
    select id, state, paid_amount::float8 as "paidAmount", residual::float8 as residual, due_date as "dueDate"
    from installments where session_id = ${sessionId} and student_id = ${studentId} order by id`);
  return r.rows as unknown as Charge[];
}

/** Allocations still pointing at cancelled installments of a student: money that vanished. */
export async function lostAllocations(db: TenantDb, studentId: number): Promise<number> {
  const r = await db.execute(sql`
    select count(*)::int as n from payment_allocations pa join installments i on i.id = pa.installment_id
    where i.student_id = ${studentId} and i.state = 'cancelled'`);
  return (r.rows[0] as { n: number }).n;
}

/**
 * A second connection (own pool, own application_name) for race tests, plus a wait that returns once
 * that connection is blocked on a lock — or once `work` settled without ever blocking.
 */
export function sidePool(): { db: TenantDb; blockedOrDone: (work: Promise<unknown>) => Promise<boolean>; end: () => Promise<void> } {
  const appName = `fxs-race-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${DB_NAME}`, max: 1, application_name: appName });
  const side: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
  const probe = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${DB_NAME}`, max: 1 });
  async function blockedOrDone(work: Promise<unknown>): Promise<boolean> {
    let done = false;
    void work.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 100 && !done; i++) {
      const w = await probe.query(`select 1 from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'`, [appName]);
      if (w.rows.length) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  }
  return { db: side, blockedOrDone, end: async () => { await pool.end(); await probe.end(); } };
}

/** A promise you resolve from outside (hold a transaction open until the test says so). */
export function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void;
  const wait = new Promise<void>((r) => { open = r; });
  return { wait, open };
}
