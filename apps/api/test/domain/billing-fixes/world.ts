/**
 * Fixtures for the billing regression specs (review round 1, findings 9/10/19/21/23/24/26) against the local
 * tenant DB `scripts/dev-tenant-db.sh a4` (same DB as domain-flow.spec.ts; every run creates its own rows).
 * Dates are relative to the current Cairo month so the specs do not depend on the day they run.
 */
import { expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, cairoToday } from '@ecms/shared';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { groups, paymentPlans, students, subjects, teachers } from '../../../src/db/tenant.schema.js';
import type { TenantConn } from '../../../src/db/types.js';
import { addMonths, monthStart } from '../../../src/modules/billing/dates.js';
import { ensureMonthlyCharges } from '../../../src/modules/billing/plans.js';
import { one, pgArray, rows } from '../../../src/modules/billing/sql.js';
import { devTenantDb, withTenant } from '../../helpers/tenant-ctx.js';

export const { db, pool } = devTenantDb(process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4');
export const dbUp = await pool.query('select 1 from center_settings limit 1').then(() => true, () => false);

export const actor = { userId: 1, ip: null };
export const today = cairoToday();
/** first day of the current month */
export const M0 = monthStart(today);
export const month = (n: number): string => addMonths(M0, n);

const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
let seq = 0;
const tag = () => `${run}${++seq}`;

export const inTenant = <T>(fn: () => Promise<T>): Promise<T> => withTenant(db, fn);
export const inTx = <T>(fn: (tx: TenantConn) => Promise<T>): Promise<T> => withTenant(db, () => runInTx(fn));

export interface PlanSpec {
  amount: number;
  registrationFee?: number;
  dueDay?: number;
  type?: 'monthly' | 'per_session' | 'full_course' | 'installments';
}

export async function makePlan(tx: TenantConn, p: PlanSpec): Promise<number> {
  const [r] = await tx.insert(paymentPlans).values({
    nameAr: `خطة ${tag()}`, type: p.type ?? 'monthly', amount: p.amount, registrationFee: p.registrationFee ?? 0, dueDay: p.dueDay ?? 1,
  }).returning({ id: paymentPlans.id });
  return r!.id;
}

export interface World {
  gradeId: number;
  groupId: number;
  planId: number;
}

/** A group (no schedule) running from 2 months ago to the end of month +5, with a monthly default plan. */
export async function makeWorld(opts: { capacity?: number; plan?: PlanSpec; startDate?: string; endDate?: string | null } = {}): Promise<World> {
  return inTx(async (tx) => {
    const t = tag();
    const g = await one<{ id: number }>(tx, sql`select id from grades order by id limit 1`);
    const [s] = await tx.insert(subjects).values({ nameAr: `مادة ${t}`, code: `FXB${t}` }).returning({ id: subjects.id });
    const [te] = await tx.insert(teachers).values({ nameAr: `مدرس ${t}`, code: `FXT${t}` }).returning({ id: teachers.id });
    const planId = await makePlan(tx, opts.plan ?? { amount: 300 });
    const [gr] = await tx.insert(groups).values({
      code: `FXG${t}`, name: `مجموعة ${t}`, subjectId: s!.id, teacherId: te!.id, gradeId: g!.id, capacity: opts.capacity ?? 30,
      schedule: [], startDate: opts.startDate ?? month(-2), endDate: opts.endDate === undefined ? addDays(month(6), -1) : opts.endDate,
      defaultPlanId: planId, state: 'active',
    }).returning({ id: groups.id });
    return { gradeId: g!.id, groupId: gr!.id, planId };
  });
}

export async function makeStudent(gradeId: number): Promise<number> {
  return inTx(async (tx) => {
    const t = tag();
    const [s] = await tx.insert(students).values({ code: `FXS${t}`, nameAr: `طالب ${t}`, gradeId }).returning({ id: students.id });
    return s!.id;
  });
}

export interface Charge {
  id: number;
  kind: string;
  periodMonth: string | null;
  dueDate: string;
  amount: number;
  discountAmount: number;
  paidAmount: number;
  state: string;
  enrollmentId: number | null;
  studentPlanId: number | null;
}

/** Every installment of a student in a group (cancelled included), oldest due first. */
export function charges(studentId: number, groupId: number): Promise<Charge[]> {
  return inTenant(() => rows<Charge>(tdb(), sql`
    select id, kind, period_month as "periodMonth", due_date as "dueDate", amount::float8 as amount, discount_amount::float8 as "discountAmount",
      paid_amount::float8 as "paidAmount", state, enrollment_id as "enrollmentId", student_plan_id as "studentPlanId"
    from installments where student_id = ${studentId} and group_id = ${groupId} order by due_date, id`));
}

export const live = (cs: readonly Charge[]): Charge[] => cs.filter((c) => c.state !== 'cancelled');

/** Live monthly charges per period: { '2026-10-01': 1, ... }. */
export function perPeriod(cs: readonly Charge[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of live(cs)) if (c.kind === 'monthly') out[c.periodMonth!] = (out[c.periodMonth!] ?? 0) + 1;
  return out;
}

/**
 * Monthly charges are billed up to the current month: bill these students' months up to month(n), as the daily
 * job will when they start. Returns the months billed. (Per student: other specs share the database.)
 */
export async function billAhead(studentIds: readonly number[], n: number): Promise<number> {
  let billed = 0;
  for (const studentId of studentIds) billed += await inTx((tx) => ensureMonthlyCharges(tx, { studentId, asOf: month(n) }));
  return billed;
}

export const enrollmentIdOf = (studentId: number, groupId: number, state = 'active'): Promise<number> =>
  inTenant(async () => (await one<{ id: number }>(tdb(), sql`
    select id from enrollments where student_id = ${studentId} and group_id = ${groupId} and state = ${state} order by id desc limit 1`))!.id);

/**
 * The ledger invariants of these students' money:
 *  - a posted payment: amount = Σ allocations + unallocated + refunded, none of them negative;
 *  - refunded_amount = Σ refund_sources of its posted refunds (a void payment has none);
 *  - a charge: paid_amount = Σ allocations;
 *  - a posted refund: amount = Σ its sources.
 */
export async function expectLedgerBalanced(studentIds: readonly number[]): Promise<void> {
  const ids = pgArray(studentIds);
  const broken = await inTenant(() => rows<{ what: string; id: number }>(tdb(), sql`
    select 'payment' as what, p.id from payments p
    where p.student_id = any(${ids}::int[]) and p.state = 'posted'
      and p.amount <> p.unallocated_amount + p.refunded_amount + coalesce((select sum(pa.amount) from payment_allocations pa where pa.payment_id = p.id), 0)
    union all
    select 'negative', p.id from payments p
    where p.student_id = any(${ids}::int[]) and (p.unallocated_amount < 0 or p.refunded_amount < 0)
    union all
    select 'refunded', p.id from payments p
    where p.student_id = any(${ids}::int[]) and p.refunded_amount <> coalesce((
      select sum(s.amount) from refund_sources s join refunds r on r.id = s.refund_id where s.payment_id = p.id and r.state = 'posted'), 0)
    union all
    select 'installment', i.id from installments i
    where i.student_id = any(${ids}::int[]) and i.paid_amount <> coalesce((select sum(pa.amount) from payment_allocations pa where pa.installment_id = i.id), 0)
    union all
    select 'refund', r.id from refunds r
    where r.student_id = any(${ids}::int[]) and r.state = 'posted' and r.amount <> coalesce((select sum(s.amount) from refund_sources s where s.refund_id = r.id), 0)
    order by 1, 2`));
  expect(broken).toEqual([]);
}
