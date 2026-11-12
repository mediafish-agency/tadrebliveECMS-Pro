/**
 * 2026-11-12 (ibrahiemel-tatawy, ST01117): an enrollment moved to another group kept its charges on the old group, so a
 * mid-month «تعيين خطة» did not see the month as billed and billed it again. Billing now knows a month by its
 * enrollment as well as by (student, group); a group move takes the current month's charges along; ending a group
 * cancels its own enrollments' months only. And «تعديل الخطة» (plan-edit.ts) changes an active monthly plan's price and
 * discount in place from the current month: the dues, the credit, the LMS and the accounting follow.
 * Against the local tenant DB of world.ts (ECMS_DOMAIN_TEST_DB).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, type RefundRequest } from '@ecms/shared';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import { EngineService } from '../../../src/registry/engine.service.js';
import { registerDomainHooks } from '../../../src/modules/groups/domain-hooks.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { closeBillingAfter, createStudentPlan, ensureMonthlyCharges } from '../../../src/modules/billing/plans.js';
import { editStudentPlan, previewPlanEdit, repricedAmount } from '../../../src/modules/billing/plan-edit.js';
import { refundStudent } from '../../../src/modules/billing/refunds.js';
import { lockStudents, studentBalance } from '../../../src/modules/billing/ledger.js';
import { prorateFirstMonth } from '../../../src/modules/billing/billing.logic.js';
import { one, rows } from '../../../src/modules/billing/sql.js';
import {
  M0, actor, dbUp, enrollmentIdOf, expectLedgerBalanced, inTenant, inTx, makePlan, makeStudent, makeWorld, month, pool, today,
} from './world.js';

const engine = new EngineService();

beforeAll(() => {
  if (dbUp) registerDomainHooks();
});
afterAll(() => pool.end());

async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    if (!ex.getStatus) throw e;
    return { status: ex.getStatus(), code: ex.getResponse?.()?.code };
  }
  throw new Error('expected a failure');
}

interface Row {
  id: number;
  kind: string;
  periodMonth: string | null;
  groupId: number | null;
  studentPlanId: number | null;
  amount: number;
  discountAmount: number;
  paidAmount: number;
  residual: number;
  state: string;
  note: string | null;
}

/** Every charge of the student, all groups. */
const chargesOf = (studentId: number) => inTenant(() => rows<Row>(tdb(), sql`
  select id, kind, period_month as "periodMonth", group_id as "groupId", student_plan_id as "studentPlanId", amount::float8 as amount,
    discount_amount::float8 as "discountAmount", paid_amount::float8 as "paidAmount", residual::float8 as residual, state, note
  from installments where student_id = ${studentId} order by due_date, id`));
const liveMonths = async (studentId: number) => (await chargesOf(studentId)).filter((c) => c.kind === 'monthly' && c.state !== 'cancelled');
const ofMonth = async (studentId: number, period: string) => (await liveMonths(studentId)).filter((c) => c.periodMonth === period);
const balance = (sid: number) => inTenant(() => studentBalance(tdb(), sid));
const activePlan = (eid: number) => inTenant(async () => (await one<{ id: number; amount: number; discountType: string; discountValue: number }>(tdb(), sql`
  select id, amount::float8 as amount, discount_type as "discountType", discount_value::float8 as "discountValue"
  from student_plans where enrollment_id = ${eid} and state = 'active'`))!);
const auditOf = (model: string, id: number) => inTenant(() => rows<{ changes: Record<string, unknown> }>(tdb(), sql`
  select changes from audit_log where model = ${model} and record_id = ${id} order by id`));

const enroll = async (w: { groupId: number }, sid: number, startDate = M0, discount?: { type: 'percent' | 'fixed'; value: number }) => {
  await inTx((tx) => enrollStudents(tx, w.groupId, {
    studentIds: [sid], startDate, ...(discount ? { discountType: discount.type, discountValue: discount.value } : {}),
  }, 1));
  return enrollmentIdOf(sid, w.groupId);
};
const pay = (studentId: number, amount: number) => inTx((tx) => collectPayment(tx, { studentId, amount, method: 'cash' }, null, actor));
const edit = (planId: number, body: Parameters<typeof editStudentPlan>[2], canChangePrice = true) =>
  inTx((tx) => editStudentPlan(tx, planId, body, 1, canChangePrice));
/** Two groups of the same grade (a move between them). */
async function twoGroups() {
  const a = await makeWorld({ startDate: month(-3) });
  const b = await makeWorld({ startDate: month(-3) });
  await inTx((tx) => tx.execute(sql`update groups set grade_id = ${a.gradeId} where id = ${b.groupId}`));
  return { a, b };
}
/** The state the 2026-11-06..08 moves left: the enrollment in `toGroup`, its charges still on the old group (no hook). */
const legacyMove = (eid: number, toGroup: number) => inTx((tx) => tx.execute(sql`update enrollments set group_id = ${toGroup} where id = ${eid}`));

describe.skipIf(!dbUp)('a moved enrollment is billed once a month (2026-11-12)', () => {
  it('a group move takes the charges of this month and later along; earlier months keep their group', async () => {
    const { a, b } = await twoGroups();
    const sid = await makeStudent(a.gradeId);
    const eid = await enroll(a, sid, month(-1));
    await pay(sid, 300);
    await inTenant(() => engine.update('enrollment', eid, { groupId: b.groupId }));

    const ms = await liveMonths(sid);
    expect(ms.map((c) => [c.periodMonth, c.groupId])).toEqual([[month(-1), a.groupId], [M0, b.groupId]]);
    const trail = await auditOf('enrollment', eid);
    expect(trail.some((t) => (t.changes['chargesMovedToGroup'] as unknown[] | undefined)?.[1] === b.groupId)).toBe(true);
    expect(await balance(sid)).toMatchObject({ totalOpen: 300, credit: 0 });
    await expectLedgerBalanced([sid]);
  });

  it('ST01117: moved with the charges left behind, then a mid-month plan change — the month is billed once', async () => {
    const { a, b } = await twoGroups();
    const sid = await makeStudent(a.gradeId);
    const eid = await enroll(a, sid, M0);
    await legacyMove(eid, b.groupId);
    const sibling = await inTx((tx) => makePlan(tx, { amount: 300, registrationFee: 50 }));

    await inTx(async (tx) => {
      await lockStudents(tx, [sid]);
      return createStudentPlan(tx, {
        studentId: sid, enrollmentId: eid, planId: sibling, startDate: addDays(M0, 11), discountType: 'fixed', discountValue: 150,
      }, 1);
    });
    expect(await ofMonth(sid, M0)).toHaveLength(1); // was 2 (550 and 550 − 150)
    // the run this month and the next month: once each, the next one with the new plan's terms
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: today }))).toBe(0);
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }));
    expect((await ofMonth(sid, month(1))).map((c) => [c.amount, c.discountAmount, c.groupId])).toEqual([[300, 150, b.groupId]]);
    expect(await ofMonth(sid, M0)).toHaveLength(1);
    await expectLedgerBalanced([sid]);
  });

  it('a month a refund took back stays locked after a group move', async () => {
    const { a, b } = await twoGroups();
    const sid = await makeStudent(a.gradeId);
    const eid = await enroll(a, sid, M0);
    await pay(sid, 300);
    const m0 = (await ofMonth(sid, M0))[0]!;
    await inTx((tx) => refundStudent(tx, { studentId: sid, amount: 300, method: 'cash', reason: 'تعديل السعر', chargeIds: [m0.id] } as RefundRequest, null, actor));
    await inTenant(() => engine.update('enrollment', eid, { groupId: b.groupId }));
    const other = await inTx((tx) => makePlan(tx, { amount: 250 }));
    await inTx((tx) => createStudentPlan(tx, { studentId: sid, enrollmentId: eid, planId: other, startDate: M0 }, 1));
    expect(await ofMonth(sid, M0)).toEqual([]);
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: today }))).toBe(0);
    await expectLedgerBalanced([sid]);
  });

  it('ending the old group cancels its own months, not those of a student who moved out (they moved with them)', async () => {
    const { a, b } = await twoGroups();
    const moved = await makeStudent(a.gradeId);
    const stays = await makeStudent(a.gradeId);
    const eMoved = await enroll(a, moved, M0);
    await enroll(a, stays, M0);
    await inTenant(() => engine.update('enrollment', eMoved, { groupId: b.groupId }));
    await inTx((tx) => closeBillingAfter(tx, { groupId: a.groupId, after: addDays(M0, -1) }));
    expect(await ofMonth(moved, M0)).toHaveLength(1);
    expect(await ofMonth(stays, M0)).toEqual([]);
  });
});

describe('repricedAmount (pure)', () => {
  it('the new price; prorated (as the generator does) only for the first month of a plan whose template prorates', () => {
    const first = { periodMonth: '2026-11-01', planStart: '2026-11-16', prorate: true, schedule: [] };
    expect(repricedAmount(first, 600)).toBe(prorateFirstMonth(600, '2026-11-16', []));
    expect(repricedAmount({ ...first, prorate: false }, 600)).toBe(600);
    expect(repricedAmount({ ...first, periodMonth: '2026-12-01' }, 600)).toBe(600);
    expect(repricedAmount({ periodMonth: '2026-11-01', planStart: null, prorate: null }, 0)).toBe(0);
  });
});

describe.skipIf(!dbUp)('«تعديل الخطة»: new price / discount from the current month', () => {
  it('an unpaid month takes the new terms, and so do the later months', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid);
    const plan = await activePlan(eid);
    const r = await edit(plan.id, { amount: 300, discountType: 'fixed', discountValue: 150, discountReason: 'siblings' });

    expect(r.charges).toHaveLength(1);
    expect(r.charges[0]).toMatchObject({ periodMonth: M0, before: { amount: 300, discountAmount: 0 }, after: { amount: 300, discountAmount: 150, residual: 150, state: 'open' } });
    expect(await activePlan(eid)).toMatchObject({ id: plan.id, discountType: 'fixed', discountValue: 150 });
    expect(r.balance.totalOpen).toBe(150);
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }));
    expect((await ofMonth(sid, month(1))).map((c) => [c.amount, c.discountAmount])).toEqual([[300, 150]]);
    const trail = await auditOf('student-plan', plan.id);
    expect(trail.at(-1)!.changes).toMatchObject({ reason: [null, 'plan edited'], discountType: ['none', 'fixed'], discountValue: [0, 150] });
    await expectLedgerBalanced([sid]);
  });

  it('a paid month now worth less: the difference becomes credit; worth more: it reopens', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid);
    await pay(sid, 300);
    const plan = await activePlan(eid);

    const down = await edit(plan.id, { amount: 300, discountType: 'percent', discountValue: 50 });
    expect(down).toMatchObject({ released: 150, creditBefore: 0, creditAfter: 150, lms: { settled: [], unsettled: [] } });
    expect(down.charges[0]!.after).toMatchObject({ amount: 300, discountAmount: 150, paidAmount: 150, residual: 0, state: 'paid' });

    // back to the full price: the credit pays it again (released, then applied)
    const up = await edit(plan.id, { amount: 300, discountType: 'none', discountValue: 0 });
    expect(up.charges[0]!.after).toMatchObject({ amount: 300, discountAmount: 0, paidAmount: 300, residual: 0, state: 'paid' });
    expect(up.creditAfter).toBe(0);

    // a higher price than what was paid: the month reopens and is no longer settled
    const more = await edit(plan.id, { amount: 400, discountType: 'none', discountValue: 0 });
    expect(more.charges[0]!.after).toMatchObject({ amount: 400, paidAmount: 300, residual: 100, state: 'open' });
    expect(more.lms).toEqual({ settled: [], unsettled: [M0] });
    expect((await balance(sid)).totalOpen).toBe(100);
    await expectLedgerBalanced([sid]);
  });

  it('a 100% discount settles an unpaid month', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid);
    const r = await edit((await activePlan(eid)).id, { amount: 300, discountType: 'percent', discountValue: 100, discountReason: 'orphan' });
    expect(r.charges[0]!.after).toMatchObject({ residual: 0, state: 'paid' });
    expect(r.lms).toEqual({ settled: [M0], unsettled: [] });
  });

  it('the month a mid-month «تعيين خطة» kept on the closed plan is re-priced too', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid);
    const same = await inTx((tx) => makePlan(tx, { amount: 300 }));
    await inTx((tx) => createStudentPlan(tx, { studentId: sid, enrollmentId: eid, planId: same, startDate: addDays(M0, 11) }, 1));
    const kept = await ofMonth(sid, M0);
    expect(kept).toHaveLength(1);
    const plan = await activePlan(eid);
    expect(kept[0]!.studentPlanId).not.toBe(plan.id);

    await edit(plan.id, { amount: 300, discountType: 'fixed', discountValue: 100 });
    expect((await ofMonth(sid, M0)).map((c) => [c.id, c.amount, c.discountAmount])).toEqual([[kept[0]!.id, 300, 100]]);
    // editing again never compounds (review #1): a new price, then the discount alone
    await edit(plan.id, { amount: 400, discountType: 'fixed', discountValue: 100 });
    await edit(plan.id, { amount: 400, discountType: 'fixed', discountValue: 50 });
    expect((await ofMonth(sid, M0)).map((c) => [c.amount, c.discountAmount])).toEqual([[400, 50]]);
  });

  it('the price needs student-plan:update; the discount does not', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid);
    const plan = await activePlan(eid);
    expect(await failure(edit(plan.id, { amount: 0, discountType: 'none', discountValue: 0 }, false))).toEqual({ status: 403, code: 'plan_edit_price_forbidden' });
    const r = await edit(plan.id, { amount: 300, discountType: 'fixed', discountValue: 100 }, false);
    expect(r.charges[0]!.after).toMatchObject({ amount: 300, discountAmount: 100 });
  });

  it('a later start-date change keeps the months billed before the edit (review #2)', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid, month(-2));
    await pay(sid, 900);
    const plan = await activePlan(eid);
    await edit(plan.id, { amount: 400, discountType: 'none', discountValue: 0 });
    await inTenant(() => engine.update('enrollment', eid, { startDate: addDays(month(-2), 2) }));
    const ms = await liveMonths(sid);
    expect(ms.map((c) => [c.periodMonth, c.amount])).toEqual([[month(-2), 300], [month(-1), 300], [M0, 400]]);
    await expectLedgerBalanced([sid]);
  });

  it('a reactivation keeps the price «تعديل الخطة» set (review #4)', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid, month(-1));
    await edit((await activePlan(eid)).id, { amount: 250, discountType: 'none', discountValue: 0 });
    await inTenant(() => engine.update('enrollment', eid, { state: 'suspended' }));
    await inTenant(() => engine.update('enrollment', eid, { state: 'active' }));
    expect(await activePlan(eid)).toMatchObject({ amount: 250 });
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }));
    expect((await ofMonth(sid, month(1))).map((c) => c.amount)).toEqual([250]);
  });

  it('a prorated first month stays prorated under a new price', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const prorated = await inTx(async (tx) => {
      const id = await makePlan(tx, { amount: 300 });
      await tx.execute(sql`update payment_plans set prorate_first_month = true where id = ${id}`);
      return id;
    });
    await inTx((tx) => tx.execute(sql`update groups set default_plan_id = ${prorated} where id = ${w.groupId}`));
    const start = addDays(M0, 10);
    const eid = await enroll(w, sid, start);
    const first = (await ofMonth(sid, M0))[0]!;
    expect(first.amount).toBe(prorateFirstMonth(300, start, []));
    await edit((await activePlan(eid)).id, { amount: 600, discountType: 'none', discountValue: 0 });
    expect((await ofMonth(sid, M0))[0]!.amount).toBe(prorateFirstMonth(600, start, []));
  });

  it('the preview is the edit, and leaves nothing behind', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid);
    await pay(sid, 300);
    const plan = await activePlan(eid);
    const body = { amount: 300, discountType: 'fixed' as const, discountValue: 120, discountReason: 'staff' };
    const before = await chargesOf(sid);
    const audits = (await auditOf('student-plan', plan.id)).length;

    const p = await inTenant(() => previewPlanEdit(plan.id, body, 1, true));
    expect(await chargesOf(sid)).toEqual(before);
    expect(await activePlan(eid)).toMatchObject({ discountType: 'none', discountValue: 0 });
    expect((await auditOf('student-plan', plan.id)).length).toBe(audits);

    const r = await edit(plan.id, body);
    expect(r).toEqual(p);
    await expectLedgerBalanced([sid]);
  });

  it('refusals: a closed plan, a plan that is not monthly, a fixed discount above the price', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid);
    const old = await activePlan(eid);
    expect(await failure(edit(old.id, { amount: 300, discountType: 'fixed', discountValue: 301 }))).toEqual({ status: 422, code: 'plan_edit_discount' });
    const perSession = await inTx((tx) => makePlan(tx, { amount: 80, type: 'per_session' }));
    await inTx((tx) => createStudentPlan(tx, { studentId: sid, enrollmentId: eid, planId: perSession, startDate: M0 }, 1));
    expect(await failure(edit(old.id, { amount: 300, discountType: 'none', discountValue: 0 }))).toEqual({ status: 422, code: 'plan_edit_not_active' });
    const current = await activePlan(eid);
    expect(await failure(edit(current.id, { amount: 80, discountType: 'none', discountValue: 0 }))).toEqual({ status: 422, code: 'plan_edit_not_monthly' });
  });

  it('a month left billed twice (the pre-fix state) is refused, not re-priced twice', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid);
    const plan = await activePlan(eid);
    // what a plan change did before the fix: the month on the old (here: no) plan, a second one on the active plan
    await inTx(async (tx) => {
      await tx.execute(sql`update installments set student_plan_id = null where student_id = ${sid} and kind = 'monthly' and period_month = ${M0}::date`);
      await tx.execute(sql`
        insert into installments (student_plan_id, student_id, enrollment_id, group_id, kind, seq_no, period_month, due_date, amount, discount_amount)
        values (${plan.id}, ${sid}, ${eid}, ${w.groupId}, 'monthly', 1, ${M0}::date, ${M0}::date, 300, 150)`);
    });
    expect(await failure(edit(plan.id, { amount: 300, discountType: 'fixed', discountValue: 100 }))).toEqual({ status: 409, code: 'plan_edit_double_month' });
  });

  it('the generic engine no longer changes a plan’s discount (only «تعديل الخطة» does)', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const eid = await enroll(w, sid);
    const plan = await activePlan(eid);
    await inTenant(() => engine.update('student-plan', plan.id, { discountType: 'fixed', discountValue: 100 })).catch(() => undefined);
    expect(await activePlan(eid)).toMatchObject({ discountType: 'none', discountValue: 0 });
    expect((await ofMonth(sid, M0))[0]).toMatchObject({ discountAmount: 0 });
  });
});
