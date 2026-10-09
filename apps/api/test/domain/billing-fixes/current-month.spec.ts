/**
 * Round 4: a monthly plan bills from the student's start month up to the current month only. Each later month is
 * billed when it starts (ensureMonthlyCharges — the daily job, and lazily before money due is shown or collected),
 * and money paid ahead waits as credit (رصيد) until then. Dates are relative to the current Cairo month; time passing
 * is ensureMonthlyCharges({ asOf: month(n) }) (billAhead), always per student: other specs share the database.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import type { TenantConn } from '../../../src/db/types.js';
import { DEFAULT_MONTHS, MAX_MONTHS } from '../../../src/modules/billing/billing.logic.js';
import { studentAccount } from '../../../src/modules/billing/account.js';
import { studentBalance } from '../../../src/modules/billing/ledger.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import {
  INSERT_CHUNK, createStudentPlan, ensureMonthlyCharges, missingMonths, previewPlan, refreshMonthlyCharges, studentsToBill,
} from '../../../src/modules/billing/plans.js';
import { one, pgArray } from '../../../src/modules/billing/sql.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import {
  M0, actor, billAhead, charges, dbUp, enrollmentIdOf, inTenant, inTx, live, makeStudent, makeWorld, month, pool, today,
} from './world.js';

afterAll(() => pool.end());

const monthly = async (sid: number, groupId: number) => live(await charges(sid, groupId)).filter((c) => c.kind === 'monthly');

/** Run `fn` in a transaction that is rolled back (center settings changed only for this test). */
async function rolledBack(fn: (tx: TenantConn) => Promise<void>): Promise<void> {
  const ROLLBACK = new Error('rollback');
  await inTx(async (tx) => {
    await fn(tx);
    throw ROLLBACK;
  }).catch((e: unknown) => {
    if (e !== ROLLBACK) throw e;
  });
}

describe.skipIf(!dbUp)('monthly charges up to the current month', () => {
  it('a new plan bills the registration fee and its months up to the current one — nothing ahead', async () => {
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50, dueDay: 5 } });
    const sid = await makeStudent(w.gradeId);
    const start = addDays(month(-2), 9);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: start }, 1));
    expect((await charges(sid, w.groupId)).map((c) => [c.kind, c.periodMonth, c.dueDate])).toEqual([
      ['registration', null, start], ['monthly', month(-2), start], ['monthly', month(-1), addDays(month(-1), 4)], ['monthly', M0, addDays(M0, 4)],
    ]);
    expect(await inTenant(() => missingMonths(tdb(), today, [sid]))).toEqual([]);
    expect(await inTenant(() => refreshMonthlyCharges(tdb(), { studentId: sid }))).toBe(0);
  });

  it('a plan starting next month bills no month until it starts, then its first month', async () => {
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
    const sid = await makeStudent(w.gradeId);
    const start = addDays(month(1), 9);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: start }, 1));
    expect((await charges(sid, w.groupId)).map((c) => [c.kind, c.dueDate])).toEqual([['registration', start]]);
    expect(await billAhead([sid], 0)).toBe(0);
    expect(await billAhead([sid], 1)).toBe(1);
    expect(await monthly(sid, w.groupId)).toMatchObject([{ periodMonth: month(1), dueDate: start, amount: 300 }]);
  });

  it('across a month boundary: the new month once (repeatable, concurrent-safe), with the discount and due day', async () => {
    const w = await makeWorld({ plan: { amount: 300, dueDay: 5 } });
    const [sid, other] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid, other], startDate: M0, discountType: 'fixed', discountValue: 50 }, 1));
    expect(await billAhead([sid], 1)).toBe(1);
    expect(await billAhead([sid], 1)).toBe(0); // a second run inserts nothing
    const both = await Promise.all([billAhead([sid], 2), billAhead([sid], 2)]);
    expect(both[0] + both[1]).toBe(1); // two runs at once: one bills the month, the other finds it billed
    expect((await monthly(sid, w.groupId)).map((c) => [c.periodMonth, c.dueDate, c.amount, c.discountAmount])).toEqual([
      [M0, addDays(M0, 4), 300, 50], [month(1), addDays(month(1), 4), 300, 50], [month(2), addDays(month(2), 4), 300, 50],
    ]);
    // per student: the other student's months were not billed ahead
    expect((await monthly(other, w.groupId)).map((c) => c.periodMonth)).toEqual([M0]);
  });

  it('pay ahead: what is not billed yet is credit, and it pays each month as it is billed', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const paid = await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 750, method: 'cash' }, null, actor));
    expect(paid.allocations.map((a) => a.amount)).toEqual([300]);
    expect(paid.unallocated).toBe(450);
    expect(paid.balance).toMatchObject({ dueNow: 0, totalOpen: 0, credit: 450 });

    await billAhead([sid], 1);
    expect((await monthly(sid, w.groupId)).find((c) => c.periodMonth === month(1))).toMatchObject({ paidAmount: 300, state: 'paid' });
    expect((await inTenant(() => studentBalance(tdb(), sid))).credit).toBe(150);
    await billAhead([sid], 2);
    expect((await monthly(sid, w.groupId)).find((c) => c.periodMonth === month(2))).toMatchObject({ paidAmount: 150, state: 'open' });
    expect(await inTenant(() => studentBalance(tdb(), sid))).toMatchObject({ credit: 0, totalOpen: 150 });
    // every pound of the payment is accounted for
    expect(await inTenant(() => one(tdb(), sql`
      select p.amount::float8 as amount, p.unallocated_amount::float8 as unallocated,
        (select sum(pa.amount)::float8 from payment_allocations pa where pa.payment_id = p.id) as allocated
      from payments p where p.id = ${paid.paymentId}`))).toEqual({ amount: 750, unallocated: 0, allocated: 750 });
  });

  it('a whole-center run finds the students whose month started (one cheap check) and bills what is missing', async () => {
    const w = await makeWorld();
    const [a, b] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [a, b], startDate: M0 }, 1));
    expect(await inTenant(() => studentsToBill(tdb(), today))).not.toContain(a);
    expect(await inTenant(() => studentsToBill(tdb(), month(1)))).toEqual(expect.arrayContaining([a, b]));
    await billAhead([a], 1);
    const flagged = await inTenant(() => studentsToBill(tdb(), month(1)));
    expect(flagged).toContain(b);
    expect(flagged).not.toContain(a);
    // rolled back: a whole-center run also bills the other specs' students
    await rolledBack(async (tx) => {
      expect(await ensureMonthlyCharges(tx, { asOf: month(1) })).toBeGreaterThanOrEqual(1);
      expect(await missingMonths(tx, month(1), [a, b])).toEqual([]);
      expect(await studentsToBill(tx, month(1))).not.toContain(b);
    });
  });

  it('a whole-center run billing more months than one statement can bind (65 535 parameters) bills them all, in chunks', async () => {
    // 700 students × 10 missing months = 7000 charges × 10 parameters: one INSERT used to fail with
    // "bind message has 4464 parameter formats but 0 parameters" (the 16-bit count wrapped)
    const N = 700;
    const MONTHS = 10;
    expect(N * MONTHS * 10).toBeGreaterThan(65_535);
    expect(N * MONTHS).toBeGreaterThan(INSERT_CHUNK);
    const w = await makeWorld({ capacity: N, endDate: null, startDate: month(-MONTHS) });
    const start = month(-(MONTHS - 1));
    // (center_settings is left alone: a row lock on it taken before the run's student locks deadlocks with the specs
    // that lock students first and then change a setting; the test DBs have no academic year end)
    await rolledBack(async (tx) => {
      const tag = `FXBULK${Date.now().toString(36)}`;
      // the students, enrollments and active monthly plans without any charge yet (as if every month were missing)
      const ours = (await tx.execute(sql`
        with s as (
          insert into students (code, name_ar, grade_id)
          select ${tag} || '-' || g, 'طالب ' || g, ${w.gradeId} from generate_series(1, ${N}) g returning id
        ), e as (
          insert into enrollments (student_id, group_id, state, start_date) select id, ${w.groupId}, 'active', ${start}::date from s returning id, student_id
        )
        insert into student_plans (student_id, enrollment_id, plan_id, type, amount, due_day, start_date, end_date)
        select e.student_id, e.id, ${w.planId}, 'monthly', 300, 5, ${start}::date, ${addDays(month(1), -1)}::date from e
        returning id, student_id as "studentId"`)).rows as { id: number; studentId: number }[];
      expect(ours).toHaveLength(N);
      expect(await missingMonths(tx, today, ours.map((o) => o.studentId))).toHaveLength(N * MONTHS);
      expect(await ensureMonthlyCharges(tx, { asOf: today })).toBeGreaterThanOrEqual(N * MONTHS);
      const per = (await tx.execute(sql`
        select student_plan_id as "planId", count(*)::int as n, min(period_month)::text as first, max(period_month)::text as last
        from installments where student_plan_id = any(${pgArray(ours.map((o) => o.id))}::int[]) and kind = 'monthly' and state <> 'cancelled'
        group by student_plan_id`)).rows as { planId: number; n: number; first: string; last: string }[];
      expect(per).toHaveLength(N);
      expect(per.every((p) => p.n === MONTHS && p.first === start && p.last === M0)).toBe(true);
      expect(await missingMonths(tx, today, ours.map((o) => o.studentId))).toEqual([]);
    });
  });

  it('collecting and reading the account bill a month that started before the daily job ran', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: month(-1) }, 1));
    const eid = await enrollmentIdOf(sid, w.groupId);
    // as if the job had not billed this month yet: only last month exists
    await inTx((tx) => tx.execute(sql`delete from installments where enrollment_id = ${eid} and period_month = ${M0}::date`));
    const account = await inTenant(() => studentAccount(tdb(), sid, 'ar'));
    expect(account.installments.map((i) => i.periodMonth)).toEqual([month(-1), M0]);

    await inTx((tx) => tx.execute(sql`delete from installments where enrollment_id = ${eid} and period_month = ${M0}::date`));
    const paid = await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 600, method: 'cash' }, null, actor));
    expect(paid.allocations).toHaveLength(2);
    expect(paid).toMatchObject({ unallocated: 0, balance: { totalOpen: 0, credit: 0 } });
  });

  it('the plan, enrollment and group ends stop it; a closed group or plan bills no further month', async () => {
    const w = await makeWorld();
    const [byPlan, byEnrollment, closedPlan] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [byPlan, byEnrollment, closedPlan], startDate: M0 }, 1));
    // a plan (re)assigned with an end date in the middle of next month
    const ea = await enrollmentIdOf(byPlan, w.groupId);
    await inTx((tx) => createStudentPlan(tx, { studentId: byPlan, enrollmentId: ea, planId: w.planId, startDate: M0, endDate: addDays(month(1), 14) }, 1));
    const eb = await enrollmentIdOf(byEnrollment, w.groupId);
    await inTx((tx) => tx.execute(sql`update enrollments set end_date = ${addDays(month(1), 4)}::date where id = ${eb}`));
    const ec = await enrollmentIdOf(closedPlan, w.groupId);
    await inTx((tx) => tx.execute(sql`update student_plans set state = 'paused' where enrollment_id = ${ec} and state = 'active'`));

    const ending = await makeWorld({ endDate: addDays(month(2), -1) }); // the group's last month is next month
    const closing = await makeWorld();
    const [byGroup, inClosed] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    await inTx((tx) => enrollStudents(tx, ending.groupId, { studentIds: [byGroup], startDate: M0 }, 1));
    await inTx((tx) => enrollStudents(tx, closing.groupId, { studentIds: [inClosed], startDate: M0 }, 1));
    await inTx((tx) => tx.execute(sql`update groups set state = 'closed' where id = ${closing.groupId}`));

    expect(await billAhead([byPlan, byEnrollment, byGroup], 4)).toBe(3);
    for (const [sid, g] of [[byPlan, w.groupId], [byEnrollment, w.groupId], [byGroup, ending.groupId]] as const) {
      expect((await monthly(sid, g)).map((c) => c.periodMonth)).toEqual([M0, month(1)]);
    }
    expect(await billAhead([closedPlan, inClosed], 4)).toBe(0);
    const ours = [byPlan, byEnrollment, byGroup, closedPlan, inClosed];
    expect(await inTenant(() => missingMonths(tdb(), month(4), ours))).toEqual([]);
    expect((await inTenant(() => studentsToBill(tdb(), month(4)))).filter((s) => ours.includes(s))).toEqual([]);
  });

  it('a new plan keeps the end of its run: a group extended later does not bill past it (an earlier end still stops it)', async () => {
    const w = await makeWorld({ endDate: addDays(month(2), -1) }); // last month: next month
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const plan = await inTenant(() => one<{ endDate: string }>(tdb(), sql`select end_date as "endDate" from student_plans where student_id = ${sid}`));
    expect(plan!.endDate).toBe(addDays(month(2), -1));
    await inTx((tx) => tx.execute(sql`update groups set end_date = ${addDays(month(8), -1)}::date where id = ${w.groupId}`));
    expect(await billAhead([sid], 4)).toBe(1); // next month only
    expect((await monthly(sid, w.groupId)).map((c) => c.periodMonth)).toEqual([M0, month(1)]);

    const open = await makeWorld({ endDate: null });
    const other = await makeStudent(open.gradeId);
    await inTx((tx) => enrollStudents(tx, open.groupId, { studentIds: [other], startDate: M0 }, 1));
    const run = await inTenant(() => one<{ endDate: string }>(tdb(), sql`select end_date as "endDate" from student_plans where student_id = ${other}`));
    expect(run!.endDate).toBe(addDays(month(DEFAULT_MONTHS), -1)); // no end anywhere: DEFAULT_MONTHS months
  });

  it('an end given with the plan is kept only if it is earlier than the run (group end here)', async () => {
    const w = await makeWorld({ endDate: addDays(month(2), -1) });
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const enrollmentId = await enrollmentIdOf(sid, w.groupId);
    await inTx((tx) => createStudentPlan(tx, { studentId: sid, enrollmentId, planId: w.planId, startDate: M0, endDate: addDays(month(8), -1) }, 1));
    const plan = await inTenant(() => one<{ endDate: string }>(tdb(), sql`
      select end_date as "endDate" from student_plans where student_id = ${sid} and state = 'active'`));
    expect(plan!.endDate).toBe(addDays(month(2), -1));
  });

  it('pause / resume: a paused plan bills nothing; resuming bills its months up to now within its run (as the old version had them)', async () => {
    const w = await makeWorld({ endDate: addDays(month(3), -1) });
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const enrollmentId = await enrollmentIdOf(sid, w.groupId);
    const setState = (state: string) => inTx((tx) => tx.execute(sql`update student_plans set state = ${state} where enrollment_id = ${enrollmentId}`));
    await setState('paused');
    expect(await billAhead([sid], 2)).toBe(0);
    await setState('active');
    // the previous version generated every month at assignment and pausing changed nothing: M+1 and M+2 were billed
    expect(await billAhead([sid], 2)).toBe(2);
    expect(await billAhead([sid], 6)).toBe(0); // never past the plan's end (the group's last month)
    expect((await monthly(sid, w.groupId)).map((c) => c.periodMonth)).toEqual([M0, month(1), month(2)]);
  });

  it("the cheap check does not keep flagging a student whose month is billed by another plan (mid-month plan change)", async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const enrollmentId = await enrollmentIdOf(sid, w.groupId);
    await inTx((tx) => createStudentPlan(tx, { studentId: sid, enrollmentId, planId: w.planId, startDate: addDays(M0, 1) }, 1));
    expect((await monthly(sid, w.groupId)).map((c) => c.periodMonth)).toEqual([M0]); // on the old plan
    expect(await inTenant(() => studentsToBill(tdb(), today))).not.toContain(sid);
    expect(await billAhead([sid], 1)).toBe(1); // next month: the new plan
  });

  it('a monthly plan cannot be changed from a later month (its months in between would not be billed)', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const enrollmentId = await enrollmentIdOf(sid, w.groupId);
    const later = { studentId: sid, enrollmentId, planId: w.planId, startDate: addDays(month(1), 4) };
    const refused = (p: Promise<unknown>) => p.then(() => null, (e: { getResponse?: () => { code?: string } }) => e.getResponse?.()?.code);
    expect(await refused(inTenant(() => previewPlan(tdb(), later)))).toBe('plan_change_later_month');
    expect(await refused(inTx((tx) => createStudentPlan(tx, later, 1)))).toBe('plan_change_later_month');
    // from this month it is a plain plan change
    expect(await refused(inTx((tx) => createStudentPlan(tx, { ...later, startDate: addDays(M0, 1) }, 1)))).toBeNull();
  });

  it('no end: the plan runs DEFAULT_MONTHS months; a far end: at most MAX_MONTHS; the academic year ends it too', async () => {
    const open = await makeWorld({ endDate: null });
    const far = await makeWorld({ endDate: addDays(month(40), -1) });
    const [a, b, c] = [await makeStudent(open.gradeId), await makeStudent(open.gradeId), await makeStudent(open.gradeId)];
    await inTx((tx) => enrollStudents(tx, open.groupId, { studentIds: [a, c], startDate: M0 }, 1));
    await inTx((tx) => enrollStudents(tx, far.groupId, { studentIds: [b], startDate: M0 }, 1));
    await rolledBack(async (tx) => {
      await tx.execute(sql`update center_settings set academic_year_end = null where id = 1`);
      expect(await ensureMonthlyCharges(tx, { studentId: a, asOf: month(30) })).toBe(DEFAULT_MONTHS - 1);
      expect(await ensureMonthlyCharges(tx, { studentId: b, asOf: month(40) })).toBe(MAX_MONTHS - 1);
      // the lookups and the generator agree: nothing is left "missing" (which would cost every later call)
      expect(await missingMonths(tx, month(40), [a, b])).toEqual([]);
      expect(await studentsToBill(tx, month(40))).not.toContain(a);
      expect(await studentsToBill(tx, month(40))).not.toContain(b);

      await tx.execute(sql`update center_settings set academic_year_end = ${addDays(month(3), -1)}::date where id = 1`);
      expect(await ensureMonthlyCharges(tx, { studentId: c, asOf: month(6) })).toBe(2); // M+1, M+2
      expect(await missingMonths(tx, month(6), [c])).toEqual([]);
      expect(await studentsToBill(tx, month(6))).not.toContain(c);
    });
  });
});
