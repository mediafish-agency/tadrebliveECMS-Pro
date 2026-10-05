/**
 * Review #9: changing a plan or re-enrolling must not bill a month (or the registration fee) a second time.
 * The new plan starts from the first period nobody billed yet for that student and group. Monthly charges are
 * billed up to the current month, so the specs bill next month with ensureMonthlyCharges({ asOf: month(1) }).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { addDays } from '@ecms/shared';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { closeEnrollmentPlans, createStudentPlan, ensureMonthlyCharges, previewPlan, withoutBilled } from '../../../src/modules/billing/plans.js';
import { lockStudents, studentBalance } from '../../../src/modules/billing/ledger.js';
import type { PlannedInstallment } from '../../../src/modules/billing/billing.logic.js';
import { sql } from 'drizzle-orm';
import {
  M0, actor, charges, dbUp, enrollmentIdOf, inTenant, inTx, live, makePlan, makeStudent, makeWorld, month, perPeriod, pool,
} from './world.js';

afterAll(() => pool.end());

describe('withoutBilled (pure)', () => {
  const p = (kind: PlannedInstallment['kind'], periodMonth: string | null): PlannedInstallment =>
    ({ kind, seqNo: 1, periodMonth, dueDate: periodMonth ?? '2026-10-03', amount: 100, discountAmount: 0 });

  it('drops billed periods and one-off kinds, keeps the rest', () => {
    const planned = [p('registration', null), p('monthly', '2026-10-01'), p('monthly', '2026-11-01'), p('installment', null)];
    const out = withoutBilled(planned, { months: new Set(['2026-10-01']), once: new Set(['registration']) });
    expect(out.map((x) => [x.kind, x.periodMonth])).toEqual([['monthly', '2026-11-01'], ['installment', null]]);
  });

  it('keeps everything when nothing is billed', () => {
    const planned = [p('registration', null), p('monthly', '2026-10-01'), p('full', null)];
    expect(withoutBilled(planned, { months: new Set(), once: new Set() })).toEqual(planned);
  });
});

describe.skipIf(!dbUp)('plan change / re-enrollment never bills twice (#9)', () => {
  it('plan change mid-month: the paid current month stays, the new plan starts next month, no second registration fee', async () => {
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: month(-1) }, 1));
    const enrollmentId = await enrollmentIdOf(sid, w.groupId);
    // registration 50 + previous month 300 + this month 300, all paid
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 650, method: 'cash', enrollmentId }, null, actor));
    const cheaper = await inTx((tx) => makePlan(tx, { amount: 250, registrationFee: 50 }));

    const changeOn = addDays(M0, 2); // the dialog's default start: "today", mid-month
    await inTx(async (tx) => {
      await lockStudents(tx, [sid]);
      return createStudentPlan(tx, { studentId: sid, enrollmentId, planId: cheaper, startDate: changeOn }, 1);
    });

    // next month starts: billed once, by the new plan
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }));
    const all = await charges(sid, w.groupId);
    const counts = perPeriod(all);
    expect(Object.values(counts).every((n) => n === 1), JSON.stringify(counts)).toBe(true);
    const current = live(all).filter((c) => c.periodMonth === M0);
    expect(current).toMatchObject([{ amount: 300, paidAmount: 300, state: 'paid' }]);
    expect(live(all).find((c) => c.periodMonth === month(1))).toMatchObject({ amount: 250, state: 'open' });
    expect(live(all).filter((c) => c.kind === 'registration')).toHaveLength(1);
    const bal = await inTenant(() => studentBalance(tdb(), sid));
    expect(bal.credit).toBe(0);
  });

  it('a backdated plan change re-prices the months it covers once (paid money moves to the new rows)', async () => {
    const w = await makeWorld({ plan: { amount: 300 } });
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const enrollmentId = await enrollmentIdOf(sid, w.groupId);
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 300, method: 'cash' }, null, actor));
    const cheaper = await inTx((tx) => makePlan(tx, { amount: 250 }));
    await inTx((tx) => createStudentPlan(tx, { studentId: sid, enrollmentId, planId: cheaper, startDate: M0 }, 1));
    let all = await charges(sid, w.groupId);
    expect(live(all).find((c) => c.periodMonth === M0)).toMatchObject({ amount: 250, paidAmount: 250, state: 'paid' });
    expect((await inTenant(() => studentBalance(tdb(), sid))).credit).toBe(50); // the rest waits for next month

    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }));
    all = await charges(sid, w.groupId);
    expect(Object.values(perPeriod(all)).every((n) => n === 1)).toBe(true);
    expect(live(all).find((c) => c.periodMonth === month(1))).toMatchObject({ amount: 250, paidAmount: 50, state: 'open' });
    expect((await inTenant(() => studentBalance(tdb(), sid))).credit).toBe(0);
  });

  it('withdraw then re-enroll in the same month: the month and the registration fee are billed once', async () => {
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: month(-1) }, 1));
    const first = await enrollmentIdOf(sid, w.groupId);
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 650, method: 'cash' }, null, actor));
    await inTx(async (tx) => {
      await tx.execute(sql`update enrollments set state = 'withdrawn' where id = ${first}`);
      await closeEnrollmentPlans(tx, first, addDays(M0, 9));
    });

    const again = await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: addDays(M0, 19) }, 1));
    expect(again.enrolled).toEqual([sid]);
    const second = await enrollmentIdOf(sid, w.groupId);
    expect(second).not.toBe(first);
    expect(perPeriod(await charges(sid, w.groupId))[M0]).toBe(1);

    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }));
    const all = await charges(sid, w.groupId);
    const counts = perPeriod(all);
    expect(Object.values(counts).every((n) => n === 1), JSON.stringify(counts)).toBe(true);
    expect(live(all).filter((c) => c.kind === 'registration')).toHaveLength(1);
    expect(live(all).find((c) => c.periodMonth === M0)).toMatchObject({ enrollmentId: first, state: 'paid' });
    expect(live(all).find((c) => c.periodMonth === month(1))).toMatchObject({ enrollmentId: second, state: 'open' });
  });

  it('the assign-plan preview shows the same skips (no current month, no registration fee, no month not started yet)', async () => {
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const enrollmentId = await enrollmentIdOf(sid, w.groupId);
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 350, method: 'cash' }, null, actor));
    const cheaper = await inTx((tx) => makePlan(tx, { amount: 250, registrationFee: 50 }));

    const preview = await inTenant(() => previewPlan(tdb(), { studentId: sid, enrollmentId, planId: cheaper, startDate: addDays(M0, 2) }));
    expect(preview).toEqual([]); // this month is billed and paid; next month is billed when it starts
    // the same request really creates exactly that
    const created = await inTx((tx) => createStudentPlan(tx, { studentId: sid, enrollmentId, planId: cheaper, startDate: addDays(M0, 2) }, 1));
    expect(created.installments).toBe(preview.length);
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }));
    expect(live(await charges(sid, w.groupId)).filter((c) => c.kind === 'monthly').map((c) => [c.periodMonth, c.amount])).toEqual([
      [M0, 300], [month(1), 250],
    ]);
  });
});
