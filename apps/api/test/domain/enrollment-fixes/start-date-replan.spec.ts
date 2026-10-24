/**
 * «تعديل جماعي» / a new start date («من») of an enrollment (owner decision 2026-10-24): an ACTIVE enrollment's dues are
 * re-planned from the new start with the same plan and discount (billing/replan.ts) — an earlier date adds the missing
 * months, a later date removes the months before it (paid parts → credit, re-applied oldest due first), paid money is
 * never lost — and the bulk 'update' accepts only the registry's `bulkEdit` fields. Exercised through the generic
 * engine (PATCH and POST bulk), the paths the web app uses. Against the local tenant DB a4 (billing-fixes/world.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import { EngineService } from '../../../src/registry/engine.service.js';
import { BULK_PER_RECORD_MAX } from '../../../src/registry/dto.js';
import { registerDomainHooks } from '../../../src/modules/groups/domain-hooks.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { createStudentPlan } from '../../../src/modules/billing/plans.js';
import { prorateFirstMonth } from '../../../src/modules/billing/billing.logic.js';
import { START_MOVED_NOTE } from '../../../src/modules/billing/replan.js';
import { lockStudents, studentBalance } from '../../../src/modules/billing/ledger.js';
import { one, rows } from '../../../src/modules/billing/sql.js';
import {
  M0, actor, charges, dbUp, enrollmentIdOf, expectLedgerBalanced, inTenant, inTx, live, makePlan, makeStudent, makeWorld, month, perPeriod, pool,
  type Charge,
} from '../billing-fixes/world.js';

const engine = new EngineService();

beforeAll(() => registerDomainHooks());
afterAll(() => pool.end());

async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string; message?: unknown; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string; message?: unknown; details?: unknown } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code, message: ex.getResponse?.()?.message, details: ex.getResponse?.()?.details };
  }
  throw new Error('expected a failure');
}

/** Enroll a new student (monthly 300 by default) from `start`; returns [studentId, enrollmentId]. */
async function enrolled(w: { gradeId: number; groupId: number }, start: string, opts: { discount?: number; waitlist?: boolean } = {}): Promise<[number, number]> {
  const sid = await makeStudent(w.gradeId);
  await inTx((tx) => enrollStudents(tx, w.groupId, {
    studentIds: [sid], startDate: start, waitlist: opts.waitlist,
    ...(opts.discount ? { discountType: 'percent' as const, discountValue: opts.discount } : {}),
  }, 1));
  return [sid, await enrollmentIdOf(sid, w.groupId, opts.waitlist ? 'waitlist' : 'active')];
}

const monthly = (cs: readonly Charge[]) => live(cs).filter((c) => c.kind === 'monthly')
  .map((c) => ({ period: c.periodMonth, amount: c.amount, discount: c.discountAmount, paid: c.paidAmount, due: c.dueDate, state: c.state }));
const balance = (sid: number) => inTenant(() => studentBalance(tdb(), sid));
const planOf = (eid: number) => inTenant(() => one<{ id: number; startDate: string; endDate: string | null }>(tdb(), sql`
  select id, start_date as "startDate", end_date as "endDate" from student_plans where enrollment_id = ${eid} and state = 'active'`));
const planAudits = (planId: number) => inTenant(() => rows<{ changes: Record<string, unknown> }>(tdb(), sql`
  select changes from audit_log where model = 'student-plan' and record_id = ${planId} order by id`));
const enrollmentStart = (eid: number) => inTenant(async () => (await one<{ d: string }>(tdb(), sql`select start_date as d from enrollments where id = ${eid}`))!.d);

describe.skipIf(!dbUp)('a new start date re-plans an active enrollment (owner decision 2026-10-24)', () => {
  it('an earlier date adds the missing months with the plan amount and the same discount', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const [sid, eid] = await enrolled(w, M0, { discount: 10 });
    expect(monthly(await charges(sid, w.groupId)).map((c) => c.period)).toEqual([M0]);

    await inTenant(() => engine.update('enrollment', eid, { startDate: month(-2) }));

    expect(monthly(await charges(sid, w.groupId))).toEqual([month(-2), month(-1), M0].map((p) => ({
      period: p, amount: 300, discount: 30, paid: 0, due: p, state: 'open',
    })));
    const plan = (await planOf(eid))!;
    expect(plan.startDate).toBe(month(-2));
    expect((await balance(sid)).totalOpen).toBe(810);
    const trail = await planAudits(plan.id);
    expect(trail.at(-1)!.changes).toMatchObject({
      reason: [null, 'enrollment start date changed'], startDate: [M0, month(-2)], addedMonths: [null, [month(-2), month(-1)]],
    });
    await expectLedgerBalanced([sid]);
  });

  it('a later date removes the unpaid months before it', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const [sid, eid] = await enrolled(w, month(-2));
    expect(perPeriod(await charges(sid, w.groupId))).toEqual({ [month(-2)]: 1, [month(-1)]: 1, [M0]: 1 });

    await inTenant(() => engine.update('enrollment', eid, { startDate: M0 }));

    const all = await charges(sid, w.groupId);
    expect(perPeriod(all)).toEqual({ [M0]: 1 });
    expect(all.filter((c) => c.state === 'cancelled').map((c) => c.periodMonth)).toEqual([month(-2), month(-1)]);
    const notes = await inTenant(() => rows<{ note: string }>(tdb(), sql`
      select note from installments where enrollment_id = ${eid} and state = 'cancelled' order by id`));
    expect(notes.map((n) => n.note)).toEqual([START_MOVED_NOTE, START_MOVED_NOTE]);
    expect(await balance(sid)).toMatchObject({ totalOpen: 300, credit: 0 });
    expect((await planOf(eid))!.startDate).toBe(M0);
  });

  it('a partly paid plan: paid money stays (the surplus becomes credit and pays the remaining months), the balance is exact', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const [sid, eid] = await enrolled(w, month(-2));
    // 450 = month -2 (300) + 150 towards month -1; month 0 (300) open → owes 450
    const pay = await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 450, method: 'cash' }, null, actor));
    expect(await balance(sid)).toMatchObject({ totalOpen: 450, credit: 0 });

    await inTenant(() => engine.update('enrollment', eid, { startDate: M0 }));

    // months -2 and -1 are not owed: their 450 → credit → pays month 0 (300), 150 stays credit
    expect(monthly(await charges(sid, w.groupId))).toEqual([{ period: M0, amount: 300, discount: 0, paid: 300, due: M0, state: 'paid' }]);
    expect(await balance(sid)).toMatchObject({ totalOpen: 0, credit: 150 });
    const p = await inTenant(() => one<{ amount: number; unallocated: number; state: string }>(tdb(), sql`
      select amount::float8 as amount, unallocated_amount::float8 as unallocated, state from payments where id = ${pay.paymentId}`));
    expect(p).toEqual({ amount: 450, unallocated: 150, state: 'posted' }); // the receipt is untouched
    await expectLedgerBalanced([sid]);

    // and back: the months come back (restored, not duplicated); the credit pays them, oldest first
    await inTenant(() => engine.update('enrollment', eid, { startDate: month(-2) }));
    expect(perPeriod(await charges(sid, w.groupId))).toEqual({ [month(-2)]: 1, [month(-1)]: 1, [M0]: 1 });
    expect(await balance(sid)).toMatchObject({ totalOpen: 450, credit: 0 });
    await expectLedgerBalanced([sid]);
  });

  it('the first month follows the start: prorated from a later day, paid beyond it → credit; back to full when moved back', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const [sid, eid] = await enrolled(w, M0);
    const planId = (await planOf(eid))!.id;
    await inTenant(() => tdb().execute(sql`update payment_plans set prorate_first_month = true where id = (select plan_id from student_plans where id = ${planId})`));
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 300, method: 'cash' }, null, actor));

    const mid = addDays(M0, 14);
    await inTenant(() => engine.update('enrollment', eid, { startDate: mid }));
    const part = prorateFirstMonth(300, mid, []);
    expect(part).toBeLessThan(300);
    expect(monthly(await charges(sid, w.groupId))).toEqual([{ period: M0, amount: part, discount: 0, paid: part, due: mid, state: 'paid' }]);
    expect(await balance(sid)).toMatchObject({ totalOpen: 0, credit: 300 - part });
    await expectLedgerBalanced([sid]);

    await inTenant(() => engine.update('enrollment', eid, { startDate: M0 }));
    expect(monthly(await charges(sid, w.groupId))).toEqual([{ period: M0, amount: 300, discount: 0, paid: 300, due: M0, state: 'paid' }]);
    expect(await balance(sid)).toMatchObject({ totalOpen: 0, credit: 0 });
    await expectLedgerBalanced([sid]);
  });

  it('the registration fee moves with the start; a paid one stays paid', async () => {
    const plan = { amount: 300, registrationFee: 50 };
    const w = await makeWorld({ startDate: month(-3), plan });
    const [sid, eid] = await enrolled(w, M0);
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 50, method: 'cash' }, null, actor)); // registration (due first)

    await inTenant(() => engine.update('enrollment', eid, { startDate: month(-1) }));

    const reg = live(await charges(sid, w.groupId)).filter((c) => c.kind === 'registration');
    expect(reg.map((c) => [c.dueDate, c.amount, c.paidAmount, c.state])).toEqual([[month(-1), 50, 50, 'paid']]);
    expect(perPeriod(await charges(sid, w.groupId))).toEqual({ [month(-1)]: 1, [M0]: 1 });
    await expectLedgerBalanced([sid]);
  });

  it('an enrollment that is not active: the date only', async () => {
    const w = await makeWorld({ startDate: month(-3), capacity: 1 });
    await enrolled(w, M0);
    const [sid, eid] = await enrolled(w, M0, { waitlist: true });
    await inTenant(() => engine.update('enrollment', eid, { startDate: month(-2) }));
    expect(await enrollmentStart(eid)).toBe(month(-2));
    expect(await charges(sid, w.groupId)).toEqual([]);
  });

  it('refuses a start after the end date (enrollment or group) and changes nothing', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const [sid, eid] = await enrolled(w, month(-1));
    await inTenant(() => tdb().execute(sql`update enrollments set end_date = ${addDays(M0, 9)}::date where id = ${eid}`));
    const before = await charges(sid, w.groupId);

    expect(await failure(inTenant(() => engine.update('enrollment', eid, { startDate: addDays(M0, 10) })))).toMatchObject({
      status: 422, code: 'start_after_end',
      message: { ar: 'لا يمكن أن يكون تاريخ البداية بعد تاريخ نهاية الاشتراك', en: "The start date can't be after the enrollment's end date" },
    });
    expect(await failure(inTenant(() => engine.update('enrollment', eid, { startDate: M0, endDate: month(-1) })))).toMatchObject({ status: 422, code: 'start_after_end' });
    await inTenant(() => tdb().execute(sql`update enrollments set end_date = null where id = ${eid}`));
    expect(await failure(inTenant(() => engine.bulk('enrollment', { action: 'update', ids: [eid], values: { startDate: month(7) } })))).toMatchObject({
      status: 422, code: 'start_after_group_end',
    });
    expect(await enrollmentStart(eid)).toBe(month(-1));
    expect(await charges(sid, w.groupId)).toEqual(before);
  });

  it('the same date again changes nothing (idempotent)', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const [sid, eid] = await enrolled(w, M0);
    await inTenant(() => engine.update('enrollment', eid, { startDate: month(-1) }));
    const once = await charges(sid, w.groupId);
    const planId = (await planOf(eid))!.id;
    const trail = (await planAudits(planId)).length;

    await inTenant(() => engine.update('enrollment', eid, { startDate: month(-1) }));
    expect(await inTenant(() => engine.bulk('enrollment', { action: 'update', ids: [eid], values: { startDate: month(-1) } }))).toEqual({ affected: 0 });

    expect(await charges(sid, w.groupId)).toEqual(once);
    expect((await planAudits(planId)).length).toBe(trail);
  });

  it('a single PATCH and the bulk update give the same dues', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const [a, ea] = await enrolled(w, M0, { discount: 10 });
    const [b, eb] = await enrolled(w, M0, { discount: 10 });
    await inTx((tx) => collectPayment(tx, { studentId: a, amount: 100, method: 'cash' }, null, actor));
    await inTx((tx) => collectPayment(tx, { studentId: b, amount: 100, method: 'cash' }, null, actor));

    await inTenant(() => engine.update('enrollment', ea, { startDate: month(-1) }));
    expect(await inTenant(() => engine.bulk('enrollment', { action: 'update', ids: [eb], values: { startDate: month(-1) } }))).toEqual({ affected: 1 });

    const shape = (cs: Charge[]) => cs.map(({ kind, periodMonth, dueDate, amount, discountAmount, paidAmount, state }) => ({ kind, periodMonth, dueDate, amount, discountAmount, paidAmount, state }));
    expect(shape(await charges(b, w.groupId))).toEqual(shape(await charges(a, w.groupId)));
    expect(await balance(b)).toEqual(await balance(a));
    await expectLedgerBalanced([a, b]);
  });

  it('bulk by domain («اختيار الكل»): every matching enrollment is re-planned in one request', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const [a] = await enrolled(w, M0);
    const [b] = await enrolled(w, M0);
    const r = await inTenant(() => engine.bulk('enrollment', { action: 'update', domain: ['groupId', '=', w.groupId], values: { startDate: month(-2) } }));
    expect(r).toEqual({ affected: 2 });
    for (const sid of [a, b]) expect(perPeriod(await charges(sid, w.groupId))).toEqual({ [month(-2)]: 1, [month(-1)]: 1, [M0]: 1 });
  });

  it('plan history (a plan change): earlier months are added to the first plan, later months follow their own plans', async () => {
    const w = await makeWorld({ startDate: month(-4) });
    const [sid, eid] = await enrolled(w, month(-2));
    const cheaper = await inTx((tx) => makePlan(tx, { amount: 200 }));
    // plan change from this month: month 0 billed by the new plan (200), -2 and -1 stay on the first plan (300)
    await inTx(async (tx) => {
      await lockStudents(tx, [sid]);
      await createStudentPlan(tx, { studentId: sid, enrollmentId: eid, planId: cheaper, startDate: M0 }, 1);
    });
    const was = monthly(await charges(sid, w.groupId)).map((c) => [c.period, c.amount]);
    expect(was).toEqual([[month(-2), 300], [month(-1), 300], [M0, 200]]);

    await inTenant(() => engine.update('enrollment', eid, { startDate: month(-3) }));
    expect(monthly(await charges(sid, w.groupId)).map((c) => [c.period, c.amount])).toEqual([[month(-3), 300], ...was]);
    expect((await planOf(eid))!.startDate).toBe(M0); // the active plan keeps its start: no month after it is billed again

    await inTenant(() => engine.update('enrollment', eid, { startDate: month(-1) }));
    expect(monthly(await charges(sid, w.groupId)).map((c) => [c.period, c.amount])).toEqual([[month(-1), 300], [M0, 200]]);
    await expectLedgerBalanced([sid]);
  });
});

describe.skipIf(!dbUp)('bulk update is opt-in per field (bulkEdit)', () => {
  it('refuses any field without bulkEdit (422 bulk_field_not_allowed) and writes nothing', async () => {
    const w = await makeWorld({ startDate: month(-3) });
    const [, eid] = await enrolled(w, M0);
    const refused = await failure(inTenant(() => engine.bulk('enrollment', { action: 'update', ids: [eid], values: { notes: 'x' } })));
    expect(refused).toMatchObject({
      status: 422, code: 'bulk_field_not_allowed', details: { fields: ['notes'], allowed: ['startDate'] },
      message: { ar: 'لا يمكن تعديل هذا الحقل تعديلًا جماعيًا', en: 'This field cannot be changed for many records at once' },
    });
    expect(await failure(inTenant(() => engine.bulk('enrollment', { action: 'update', ids: [eid], values: { startDate: month(-1), state: 'withdrawn' } }))))
      .toMatchObject({ status: 422, code: 'bulk_field_not_allowed', details: { fields: ['state'] } });
    expect(await failure(inTenant(() => engine.bulk('room', { action: 'update', ids: [1], values: { notes: 'x' } })))).toMatchObject({ status: 422, code: 'bulk_field_not_allowed' });
    expect(await enrollmentStart(eid)).toBe(M0);
  });

  it(`refuses more than ${BULK_PER_RECORD_MAX} records at once (422 bulk_too_large)`, async () => {
    const w = await makeWorld({ startDate: month(-3), capacity: 1000 });
    const ids = await inTenant(async () => (await rows<{ id: number }>(tdb(), sql`
      with s as (insert into students (code, name_ar, grade_id)
        select 'BX' || ${w.groupId} || '-' || g, 'طالب ' || g, ${w.gradeId} from generate_series(1, ${BULK_PER_RECORD_MAX + 1}) g returning id)
      insert into enrollments (student_id, group_id, state, start_date) select id, ${w.groupId}, 'waitlist', ${M0}::date from s returning id`)).map((r) => r.id));
    expect(await failure(inTenant(() => engine.bulk('enrollment', { action: 'update', ids, values: { startDate: month(-1) } })))).toMatchObject({
      status: 422, code: 'bulk_too_large', details: { total: BULK_PER_RECORD_MAX + 1, max: BULK_PER_RECORD_MAX },
    });
    expect(await failure(inTenant(() => engine.bulk('enrollment', { action: 'update', domain: ['groupId', '=', w.groupId], values: { startDate: month(-1) } }))))
      .toMatchObject({ status: 422, code: 'bulk_too_large' });
    const moved = await inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from enrollments where group_id = ${w.groupId} and start_date <> ${M0}::date`));
    expect(moved!.n).toBe(0);
  });
});
