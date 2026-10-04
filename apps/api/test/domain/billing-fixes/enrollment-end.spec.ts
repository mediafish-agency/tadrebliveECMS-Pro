/**
 * Review #21: withdrawal / suspension / end of an enrollment cancels its future charges — partly or fully
 * prepaid ones included. Their money becomes credit (رصيد) and is re-applied to the student's other open charges.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { addDays } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import { enrollStudents, syncEnrollmentBilling } from '../../../src/modules/groups/enrollment.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { activePlanId, closeEnrollmentPlans, ensureMonthlyCharges } from '../../../src/modules/billing/plans.js';
import { studentBalance } from '../../../src/modules/billing/ledger.js';
import { M0, actor, charges, dbUp, enrollmentIdOf, inTenant, inTx, live, makeStudent, makeWorld, month, perPeriod, pool } from './world.js';

afterAll(() => pool.end());

describe.skipIf(!dbUp)('ending an enrollment cancels its future charges (#21)', () => {
  it('withdrawal: a partly paid future month is cancelled and its paid part becomes credit', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const eid = await enrollmentIdOf(sid, w.groupId);
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) })); // next month is billed (it has started)
    // 400 = this month (300) + 100 towards next month
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 400, method: 'cash' }, null, actor));

    await inTx(async (tx) => {
      await tx.execute(sql`update enrollments set state = 'withdrawn' where id = ${eid}`);
      await closeEnrollmentPlans(tx, eid, addDays(M0, 2));
    });

    const all = await charges(sid, w.groupId);
    expect(live(all).map((c) => [c.periodMonth, c.state, c.paidAmount])).toEqual([[M0, 'paid', 300]]);
    expect(all.find((c) => c.periodMonth === month(1))).toMatchObject({ state: 'cancelled', paidAmount: 0 });
    const bal = await inTenant(() => studentBalance(tdb(), sid));
    expect(bal).toMatchObject({ totalOpen: 0, overdue: 0, credit: 100 });
  });

  it("the released money pays the student's other open charges (oldest due first)", async () => {
    const a = await makeWorld();
    const b = await makeWorld();
    const sid = await makeStudent(a.gradeId);
    await inTx((tx) => enrollStudents(tx, a.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const ea = await enrollmentIdOf(sid, a.groupId);
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }));
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 400, method: 'cash', enrollmentId: ea }, null, actor));
    await inTx((tx) => enrollStudents(tx, b.groupId, { studentIds: [sid], startDate: M0 }, 1));

    await inTx((tx) => closeEnrollmentPlans(tx, ea, addDays(M0, 2)));

    const inB = live(await charges(sid, b.groupId));
    expect(inB.find((c) => c.periodMonth === M0)).toMatchObject({ paidAmount: 100, state: 'open' });
    expect((await inTenant(() => studentBalance(tdb(), sid))).credit).toBe(0);
  });

  it("an end date earlier than the withdrawal day stops billing the day after it (late withdrawal, prepaid month refunded)", async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: month(-1) }, 1));
    const eid = await enrollmentIdOf(sid, w.groupId);
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 600, method: 'cash' }, null, actor));

    await inTx(async (tx) => {
      await tx.execute(sql`update enrollments set state = 'withdrawn', end_date = ${addDays(M0, -1)}::date where id = ${eid}`);
      await closeEnrollmentPlans(tx, eid, addDays(M0, 2));
    });

    const all = await charges(sid, w.groupId);
    expect(live(all).map((c) => c.periodMonth)).toEqual([month(-1)]);
    expect((await inTenant(() => studentBalance(tdb(), sid))).credit).toBe(300);
  });

  it('suspension stops billing; reactivation bills again from the activation day without duplicates', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: month(-1) }, 1));
    const eid = await enrollmentIdOf(sid, w.groupId);
    // M-1 and M0 are billed (up to the current month); the other 300 stays credit
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 900, method: 'cash' }, null, actor));

    await inTx(async (tx) => {
      await tx.execute(sql`update enrollments set state = 'suspended' where id = ${eid}`);
      await syncEnrollmentBilling(tx, eid, { state: 'suspended' }, 1);
    });
    expect(await inTenant(() => activePlanId(tdb(), eid))).toBeNull();
    const suspended = await charges(sid, w.groupId);
    expect(live(suspended).every((c) => c.periodMonth! <= M0)).toBe(true);
    expect(live(suspended).some((c) => c.periodMonth === month(1))).toBe(false);
    expect((await inTenant(() => studentBalance(tdb(), sid))).credit).toBeGreaterThanOrEqual(300);
    // a suspended enrollment bills no further month
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }))).toBe(0);

    await inTx(async (tx) => {
      await tx.execute(sql`update enrollments set state = 'active' where id = ${eid}`);
      await syncEnrollmentBilling(tx, eid, { state: 'active' }, 1);
    });
    expect(await inTenant(() => activePlanId(tdb(), eid))).not.toBeNull();
    // next month starts: billed once, by the new plan
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }))).toBe(1);
    const after = await charges(sid, w.groupId);
    const counts = perPeriod(after);
    expect(Object.values(counts).every((n) => n === 1), JSON.stringify(counts)).toBe(true);
    expect(counts[month(1)]).toBe(1);
    // the credit pays the re-billed months: nothing is lost, nothing billed twice
    const bal = await inTenant(() => studentBalance(tdb(), sid));
    expect(bal.credit).toBe(0);
  });
});
