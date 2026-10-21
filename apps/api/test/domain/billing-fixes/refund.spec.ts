/**
 * Refunds («استرداد», modules/billing/refunds.ts) against the domain test DB (ECMS_DOMAIN_TEST_DB, see world.ts):
 * credit-only and newest-first draws, the refundable maximum (422, nothing changed), ticked months (not billed again;
 * a later month of a running plan is), released money paying other dues first, «سحب الطالب من جميع المجموعات»
 * (active / waitlist / suspended, as an accountant), the current month ended by the withdrawal, ineligible ticks,
 * the deduction, Idempotency-Key replays, «إلغاء الاسترداد», voiding a refunded payment, the preview (= the commit,
 * no trace), a per-session student, the dashboard totals and the LMS queue. Every case checks the ledger invariant.
 */
import '../../core/test-env.js'; // receiptData builds the receipt's public link from the env (TENANT_BASE_DOMAIN)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { SEEDED_ROLES, addDays, isRefundCandidate, type RefundRequest } from '@ecms/shared';
import { runInTx, tdb, type AuthUser } from '../../../src/core/tenancy/tenant-context.js';
import { installments } from '../../../src/db/tenant.schema.js';
import type { TenantConn } from '../../../src/db/types.js';
import { dashboard } from '../../../src/modules/dashboard/dashboard.service.js';
import { registerDomainHooks } from '../../../src/modules/groups/domain-hooks.js';
import { EngineService } from '../../../src/registry/engine.service.js';
import { enrollStudents, syncEnrollmentBilling, withdrawEndDate } from '../../../src/modules/groups/enrollment.js';
import { receiptData, studentAccount } from '../../../src/modules/billing/account.js';
import { studentBalance } from '../../../src/modules/billing/ledger.js';
import { collectPayment, voidPayment } from '../../../src/modules/billing/payments.js';
import { FUTURE_MONTH_NOTE, addOpeningBalance, createStudentPlan, ensureMonthlyCharges } from '../../../src/modules/billing/plans.js';
import { CREDIT_LINE, DEDUCTION_NOTE, REFUNDED_LINE } from '../../../src/modules/billing/receipt-text.js';
import {
  REFUND_NOTE, REFUND_VOID_NOTE, previewRefund, refundCore, refundFingerprint, refundFingerprintDiff, refundStudent, refundVoucherData, voidRefund,
  voucherLines,
} from '../../../src/modules/billing/refunds.js';
import { one, pgArray, rows } from '../../../src/modules/billing/sql.js';
import { withTenant } from '../../helpers/tenant-ctx.js';
import {
  M0, actor, charges, db, dbUp, enrollmentIdOf, expectLedgerBalanced, inTenant, inTx, live, makePlan, makeStudent, makeWorld, month, pool, today,
} from './world.js';

beforeAll(() => {
  if (dbUp) registerDomainHooks();
});
afterAll(() => pool.end());

const REASON = 'الطالب انتقل إلى مدينة أخرى';

async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string; details?: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string; details?: Record<string, unknown> } };
    if (!ex.getStatus) throw e;
    const body = ex.getResponse?.();
    return { status: ex.getStatus(), code: body?.code, details: body?.details };
  }
  throw new Error('expected a failure');
}

const refund = (req: Partial<RefundRequest> & { studentId: number; amount: number }, key: string | null = null) =>
  inTx((tx) => refundStudent(tx, { method: 'cash', reason: REASON, ...req }, key, actor));
const preview = (studentId: number, o: { chargeIds?: number[]; deactivate?: boolean } = {}) => inTenant(() => previewRefund({ studentId, ...o }, actor));
const pay = (studentId: number, amount: number, o: { enrollmentId?: number; paymentDate?: string } = {}) =>
  inTx((tx) => collectPayment(tx, { studentId, amount, method: 'cash', ...o }, null, actor));
const credit = async (studentId: number) => (await inTenant(() => studentBalance(tdb(), studentId))).credit;
const chargeOf = (studentId: number, groupId: number, period: string) =>
  charges(studentId, groupId).then((cs) => cs.find((c) => c.kind === 'monthly' && c.periodMonth === period && c.state !== 'cancelled') ?? null);
const enroll = (studentId: number, groupId: number, startDate = M0, waitlist = false) =>
  inTx((tx) => enrollStudents(tx, groupId, { studentIds: [studentId], startDate, waitlist }, 1));

interface PaymentState { id: number; unallocated: number; refunded: number; paymentDate: string }
const paymentsOf = (studentId: number) => inTenant(() => rows<PaymentState>(tdb(), sql`
  select id, unallocated_amount::float8 as unallocated, refunded_amount::float8 as refunded, payment_date as "paymentDate"
  from payments where student_id = ${studentId} order by id`));
const sourcesOf = (refundId: number) => inTenant(() => rows<{ paymentId: number; amount: number }>(tdb(), sql`
  select payment_id as "paymentId", amount::float8 as amount from refund_sources where refund_id = ${refundId} order by id`));

/** An installment written straight in SQL (kinds a plan does not make on its own here), then paid by collecting it. */
async function paidCharge(studentId: number, kind: string, dueDate: string, amount: number, extra: Record<string, unknown> = {}): Promise<number> {
  const id = await inTx(async (tx) => {
    const [r] = await tx.insert(installments).values({ studentId, kind: kind as 'extra', seqNo: 1, dueDate, amount, ...extra }).returning({ id: installments.id });
    return r!.id;
  });
  await inTx((tx) => collectPayment(tx, { studentId, amount, method: 'cash', allocations: [{ installmentId: id, amount }] }, null, actor));
  return id;
}

const accountant: AuthUser = {
  id: 1, name: 'Accountant', kind: 'tenant', isOwner: false, roles: ['accountant'],
  perms: new Set(SEEDED_ROLES.find((r) => r.key === 'accountant')!.permissions), teacherId: null, tokenVersion: 0,
};

describe.skipIf(!dbUp)('refunds («استرداد»)', () => {
  it('credit only: the amount comes out of the credit, the rest stays credit; the refund is recorded with its breakdown', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId);
    const paid = await pay(sid, 500); // this month 300, credit 200

    const p = await preview(sid);
    expect(p).toMatchObject({ studentId: sid, creditBefore: 200, released: [], settled: [], refundable: 200, withdrawn: [] });
    const m0 = (await chargeOf(sid, w.groupId, M0))!;
    expect(p.candidates.map((c) => [c.id, c.autoCancelled])).toEqual([[m0.id, false]]);

    const r = await refund({ studentId: sid, amount: 150 });
    expect(r).toMatchObject({ amount: 150, deduction: 0, keptAsCredit: 50, deactivated: false, withdrawn: [] });
    expect(r.refundNo).toMatch(/^RF-\d{4}-\d{6}$/);
    expect(r.balance.credit).toBe(50);
    expect(await sourcesOf(r.refundId)).toEqual([{ paymentId: paid.paymentId, amount: 150 }]);
    expect(await paymentsOf(sid)).toMatchObject([{ id: paid.paymentId, unallocated: 50, refunded: 150 }]);
    const row = await inTenant(() => one<{ state: string; breakdown: unknown; balanceSnapshot: unknown; paidBy: number }>(tdb(), sql`
      select state, breakdown, balance_snapshot as "balanceSnapshot", paid_by as "paidBy" from refunds where id = ${r.refundId}`));
    expect(row).toMatchObject({
      state: 'posted', paidBy: 1,
      breakdown: { creditBefore: 200, released: [], settled: [], refundable: 200, amount: 150, deduction: 0, keptAsCredit: 50 },
      balanceSnapshot: { credit: 50 },
    });
    // the charge it did not touch is still paid
    expect(await chargeOf(sid, w.groupId, M0)).toMatchObject({ state: 'paid', paidAmount: 300 });
    // the payment's receipt (staff and public) gets a «مبلغ مُسترد» line: its lines still add up to the amount
    const receipt = await inTenant(() => receiptData(tdb(), paid.paymentId, 'ar'));
    expect(receipt.lines.map((l) => [l.description, l.amount]).slice(1)).toEqual([[CREDIT_LINE.ar, 50], [REFUNDED_LINE.ar, 150]]);
    expect(receipt.lines.reduce((x, l) => x + l.amount, 0)).toBe(500);
    for (const l of receipt.lines) expect(Object.keys(l).sort()).toEqual(['amount', 'description', 'groupName', 'periodMonth']);
    await expectLedgerBalanced([sid]);
  });

  it('draws newest payment first, across payments', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const older = await pay(sid, 100, { paymentDate: addDays(today, -3) });
    const newer = await pay(sid, 200);
    const r = await refund({ studentId: sid, amount: 250 });
    expect(await sourcesOf(r.refundId)).toEqual([{ paymentId: newer.paymentId, amount: 200 }, { paymentId: older.paymentId, amount: 50 }]);
    expect(await paymentsOf(sid)).toMatchObject([
      { id: older.paymentId, unallocated: 50, refunded: 50 },
      { id: newer.paymentId, unallocated: 0, refunded: 200 },
    ]);
    expect(r.balance.credit).toBe(50);
    await expectLedgerBalanced([sid]);
  });

  it('more than the maximum: 422 refund_exceeds_credit with the maximum, and nothing changes (not even the withdrawal)', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId);
    await pay(sid, 400); // credit 100
    const seq = () => inTenant(() => one<{ n: number }>(tdb(), sql`select next_value as n from sequences where code = 'refund'`));
    const before = { charges: await charges(sid, w.groupId), payments: await paymentsOf(sid), seq: await seq() };

    const max = (await preview(sid, { deactivate: true })).refundable; // 100 (400 on the 1st: the withdrawal ends this month)
    const f = await failure(refund({ studentId: sid, amount: max + 1, deactivate: true }));
    expect(f).toMatchObject({ status: 422, code: 'refund_exceeds_credit', details: { refundable: max } });
    // with a deduction, the sum counts
    expect(await failure(refund({ studentId: sid, amount: 80, deduction: 30 }))).toMatchObject({ status: 422, code: 'refund_exceeds_credit' });

    expect(await charges(sid, w.groupId)).toEqual(before.charges);
    expect(await paymentsOf(sid)).toEqual(before.payments);
    expect((await seq())!.n).toBeGreaterThanOrEqual(before.seq!.n); // other specs may take numbers; ours rolled back
    const st = await inTenant(() => one<{ status: string; state: string }>(tdb(), sql`
      select s.status, e.state from students s join enrollments e on e.student_id = s.id where s.id = ${sid}`));
    expect(st).toEqual({ status: 'active', state: 'active' });
    expect(await inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from refunds where student_id = ${sid}`))).toEqual({ n: 0 });
  });

  it('a ticked current month is cancelled and not billed again; the next month still is', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId);
    await pay(sid, 300);
    const m0 = (await chargeOf(sid, w.groupId, M0))!;

    const p = await preview(sid, { chargeIds: [m0.id] });
    expect(p).toMatchObject({ creditBefore: 0, refundable: 300, settled: [] });
    expect(p.released).toMatchObject([{ installmentId: m0.id, kind: 'monthly', periodMonth: M0, amount: 300 }]);

    const r = await refund({ studentId: sid, amount: 300, chargeIds: [m0.id] });
    expect(r.keptAsCredit).toBe(0);
    const after = (await charges(sid, w.groupId)).find((c) => c.id === m0.id);
    expect(after).toMatchObject({ state: 'cancelled', paidAmount: 0 });
    const note = await inTenant(() => one<{ note: string }>(tdb(), sql`select note from installments where id = ${m0.id}`));
    expect(note).toEqual({ note: REFUND_NOTE });

    // this month is not billed again; next month is, when it starts
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: today }))).toBe(0);
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }))).toBe(1);
    const all = live(await charges(sid, w.groupId));
    expect(all.map((c) => [c.periodMonth, c.state])).toEqual([[month(1), 'open']]);
    await expectLedgerBalanced([sid]);
  });

  it('a ticked later month of a running plan is billed again when its month comes (FUTURE_MONTH_NOTE)', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId);
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) })); // next month billed ahead
    await pay(sid, 600);
    const m1 = (await chargeOf(sid, w.groupId, month(1)))!;
    expect(isRefundCandidate({ ...m1 }, today)).toBe(true);

    await refund({ studentId: sid, amount: 300, chargeIds: [m1.id] });
    expect(await inTenant(() => one<{ note: string; state: string }>(tdb(), sql`select note, state from installments where id = ${m1.id}`)))
      .toEqual({ note: FUTURE_MONTH_NOTE, state: 'cancelled' });
    // its month comes: the same row is billed again
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }))).toBe(1);
    expect(await inTenant(() => one<{ note: string | null; state: string; paidAmount: number }>(tdb(), sql`
      select note, state, paid_amount::float8 as "paidAmount" from installments where id = ${m1.id}`))).toEqual({ note: null, state: 'open', paidAmount: 0 });
    await expectLedgerBalanced([sid]);
  });

  it("released money pays the student's dues in another group first", async () => {
    const a = await makeWorld();
    const b = await makeWorld();
    const sid = await makeStudent(a.gradeId);
    await enroll(sid, a.groupId);
    await enroll(sid, b.groupId);
    const ea = await enrollmentIdOf(sid, a.groupId);
    await pay(sid, 400, { enrollmentId: ea }); // A's month paid, 100 credit; B's month open (300)
    const am0 = (await chargeOf(sid, a.groupId, M0))!;
    const bm0 = (await chargeOf(sid, b.groupId, M0))!;

    // without a tick, the credit pays B's month first: nothing can be refunded
    expect(await preview(sid)).toMatchObject({ creditBefore: 100, refundable: 0, settled: [{ installmentId: bm0.id, amount: 100 }] });

    const p = await preview(sid, { chargeIds: [am0.id] });
    expect(p).toMatchObject({ creditBefore: 100, refundable: 100 });
    expect(p.released).toMatchObject([{ installmentId: am0.id, amount: 300 }]);
    expect(p.settled).toMatchObject([{ installmentId: bm0.id, amount: 300, groupName: expect.any(String) }]);

    const r = await refund({ studentId: sid, amount: 100, chargeIds: [am0.id] });
    expect(r.balance).toMatchObject({ credit: 0, totalOpen: 0 });
    expect(await chargeOf(sid, b.groupId, M0)).toMatchObject({ state: 'paid', paidAmount: 300 });
    await expectLedgerBalanced([sid]);
  });

  it('withdraws the student from active, waitlist and suspended groups (as an accountant): states, dates, reason, audit, closed plans', async () => {
    const act = await makeWorld();
    const full = await makeWorld({ capacity: 1 });
    const sus = await makeWorld();
    const sid = await makeStudent(act.gradeId);
    const other = await makeStudent(act.gradeId);
    await enroll(sid, act.groupId);
    await enroll(other, full.groupId);
    await enroll(sid, full.groupId, M0, true); // full → waitlist
    await enroll(sid, sus.groupId);
    const [ea, ew, es] = [await enrollmentIdOf(sid, act.groupId), await enrollmentIdOf(sid, full.groupId, 'waitlist'), await enrollmentIdOf(sid, sus.groupId)];
    await inTx(async (tx) => {
      await tx.execute(sql`update enrollments set state = 'suspended' where id = ${es}`);
      await syncEnrollmentBilling(tx, es, { state: 'suspended' }, 1);
    });
    await pay(sid, 700); // both months (600) and 100 credit

    const r = await withTenant(db, () => runInTx((tx) => refundStudent(tx, {
      studentId: sid, amount: 100, method: 'cash', reason: REASON, deactivate: true,
    }, null, actor)), accountant);
    expect(r.deactivated).toBe(true);
    expect(r.withdrawn.map((x) => [x.enrollmentId, x.previousState]).sort()).toEqual([[ea, 'active'], [es, 'suspended'], [ew, 'waitlist']].sort());

    const es2 = await inTenant(() => rows<{ id: number; state: string; endDate: string; withdrawReason: string; startDate: string }>(tdb(), sql`
      select id, state, end_date as "endDate", withdraw_reason as "withdrawReason", start_date as "startDate"
      from enrollments where id = any(${pgArray([ea, ew, es])}::int[]) order by id`));
    for (const e of es2) {
      expect(e).toMatchObject({ state: 'withdrawn', withdrawReason: REASON, endDate: withdrawEndDate(e.startDate, null, today) });
    }
    const student = await inTenant(() => one<{ status: string }>(tdb(), sql`select status from students where id = ${sid}`));
    expect(student).toEqual({ status: 'withdrawn' });
    const plans = await inTenant(() => rows<{ state: string }>(tdb(), sql`select state from student_plans where enrollment_id = ${ea}`));
    expect(plans.map((p) => p.state)).toEqual(['closed']);

    // audit: one update per enrollment and one for the student, each with the reason and the RF number
    const audits = await inTenant(() => rows<{ model: string; recordId: number; action: string; changes: Record<string, unknown> }>(tdb(), sql`
      select model, record_id as "recordId", action, changes from audit_log
      where (model = 'enrollment' and record_id = any(${pgArray([ea, ew, es])}::int[]) or model = 'student' and record_id = ${sid})
        and changes ? 'refundNo' order by id`));
    expect(audits).toHaveLength(4);
    for (const a of audits) expect(a.changes).toMatchObject({ reason: [null, REASON], refundNo: [null, r.refundNo] });
    expect(audits.find((a) => a.model === 'student')!.changes).toMatchObject({ status: ['active', 'withdrawn'] });
    expect(audits.find((a) => a.recordId === ea)!.changes).toMatchObject({ state: ['active', 'withdrawn'] });
    const refundAudit = await inTenant(() => one<{ changes: Record<string, unknown> }>(tdb(), sql`
      select changes from audit_log where model = 'refund' and record_id = ${r.refundId} and action = 'create'`));
    expect(refundAudit!.changes).toMatchObject({ refundNo: r.refundNo, deactivated: true, amount: 100 });
    // no month is billed after the withdrawal
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }))).toBe(0);
    await expectLedgerBalanced([sid]);
  });

  it('the withdrawal ends the current month when its due day is today or later (ticked and disabled in the preview)', async () => {
    const day = Number(today.slice(8));
    const dueDay = Math.min(28, day);
    const ends = addDays(M0, dueDay - 1) >= today;
    const w = await makeWorld({ plan: { amount: 300, dueDay } });
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId);
    await pay(sid, 300);
    const m0 = (await chargeOf(sid, w.groupId, M0))!;

    const p = await preview(sid, { deactivate: true });
    expect(p.candidates).toMatchObject([{ id: m0.id, autoCancelled: ends }]);
    expect(p.refundable).toBe(ends ? 300 : 0);
    expect(p.withdrawn).toHaveLength(1);
    if (!ends) return; // the 29th–31st: no due day can be today or later

    const r = await refund({ studentId: sid, amount: 300, deactivate: true });
    expect(r.keptAsCredit).toBe(0);
    expect((await charges(sid, w.groupId)).find((c) => c.id === m0.id)).toMatchObject({ state: 'cancelled' });
    await expectLedgerBalanced([sid]);
  });

  it('a paid registration fee the withdrawal ends (enrolled today) stays charged: never part of a refund', async () => {
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId, today); // the registration fee is due today: the withdrawal's close would cancel it
    await pay(sid, 450); // registration 50 + this month 300 + 100 credit
    const reg = (await charges(sid, w.groupId)).find((c) => c.kind === 'registration')!;
    expect(reg).toMatchObject({ state: 'paid', paidAmount: 50 });

    const p = await preview(sid, { deactivate: true });
    expect(p.released.find((l) => l.kind === 'registration')).toBeUndefined();
    const r = await refund({ studentId: sid, amount: p.refundable, deactivate: true });
    const after = (await charges(sid, w.groupId)).find((c) => c.id === reg.id);
    expect(after).toMatchObject({ state: 'paid', paidAmount: 50 });
    const stored = await inTenant(() => one<{ breakdown: { released: { kind: string }[] } }>(tdb(), sql`select breakdown from refunds where id = ${r.refundId}`));
    expect(stored!.breakdown.released.map((l) => l.kind)).not.toContain('registration');
    expect(r.balance.credit).toBe(0);
    await expectLedgerBalanced([sid]);
  });

  it('an enrollment that ends any other way (PATCH withdrawn / suspended / waitlist / completed) keeps a paid registration fee (P10)', async () => {
    const engine = new EngineService();
    for (const state of ['withdrawn', 'suspended', 'waitlist', 'completed']) {
      const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
      const sid = await makeStudent(w.gradeId);
      await enroll(sid, w.groupId, today); // the fee and this month are due today or later
      await pay(sid, 350);
      const eid = await enrollmentIdOf(sid, w.groupId);
      await inTenant(() => engine.update('enrollment', eid, { state }));
      const cs = await charges(sid, w.groupId);
      expect(cs.find((c) => c.kind === 'registration'), state).toMatchObject({ state: 'paid', paidAmount: 50 });
      const m0 = cs.find((c) => c.kind === 'monthly')!;
      // this month is cancelled only when it is due today or later (the existing rule); never the fee
      const p = await preview(sid);
      expect(p.refundable, state).toBe(m0.state === 'cancelled' ? 300 : 0);
      await expectLedgerBalanced([sid]);
    }
    // an unpaid registration fee is still cancelled when the enrollment ends
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId, today);
    const lone = await enrollmentIdOf(sid, w.groupId);
    await inTenant(() => engine.update('enrollment', lone, { state: 'withdrawn' }));
    expect((await charges(sid, w.groupId)).find((c) => c.kind === 'registration')).toMatchObject({ state: 'cancelled' });
  });

  it('withdrawing closes the general plans too: a monthly one bills nothing more (P13)', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const planId = await inTx((tx) => makePlan(tx, { amount: 300 }));
    const sp = await inTx((tx) => createStudentPlan(tx, { studentId: sid, planId, startDate: M0 }, 1));
    await pay(sid, 500); // this month 300, credit 200
    const p = await preview(sid, { deactivate: true });
    expect(p.closedPlans).toMatchObject([{ studentPlanId: sp.studentPlanId, type: 'monthly', planName: { ar: expect.any(String) } }]);
    expect(p.refundable).toBe(200);
    const r = await refund({ studentId: sid, amount: 100, deactivate: true });
    expect(r.closedPlans).toMatchObject([{ studentPlanId: sp.studentPlanId }]);
    expect(r.balance.credit).toBe(100);
    expect(await inTenant(() => one<{ state: string }>(tdb(), sql`select state from student_plans where id = ${sp.studentPlanId}`))).toEqual({ state: 'closed' });
    // next month comes: nothing is billed, the kept credit stays the student's
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }))).toBe(0);
    expect(await credit(sid)).toBe(100);
    const planAudit = await inTenant(() => one<{ changes: Record<string, unknown> }>(tdb(), sql`
      select changes from audit_log where model = 'student-plan' and record_id = ${sp.studentPlanId} and changes ? 'refundNo'`));
    expect(planAudit!.changes).toMatchObject({ state: ['active', 'closed'], reason: [null, REASON], refundNo: [null, r.refundNo] });
    await expectLedgerBalanced([sid]);
  });

  it('withdrawing closes a general installments plan: a ticked prepaid installment is refundable, not spent on the next (P14)', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const planId = await inTx(async (tx) => {
      const id = await makePlan(tx, { amount: 900, type: 'installments' });
      await tx.execute(sql`update payment_plans set installments_count = 3, interval_months = 1 where id = ${id}`);
      return id;
    });
    await inTx((tx) => createStudentPlan(tx, { studentId: sid, planId, startDate: M0 }, 1));
    await pay(sid, 600); // the first two installments
    const all = await inTenant(() => rows<{ id: number; seqNo: number; dueDate: string; paidAmount: number }>(tdb(), sql`
      select id, seq_no as "seqNo", due_date as "dueDate", paid_amount::float8 as "paidAmount" from installments where student_id = ${sid} order by seq_no`));
    const second = all.find((i) => i.seqNo === 2)!;
    expect(second.paidAmount).toBe(300);
    // without the withdrawal the released money pays the third installment first: nothing to refund
    expect((await preview(sid, { chargeIds: [second.id] })).refundable).toBe(0);
    // with it, the plan closes from today: the second (ticked or not) and the third are cancelled
    const p = await preview(sid, { deactivate: true, chargeIds: [second.id] });
    expect(p.refundable).toBe(all[0]!.dueDate >= today ? 600 : 300);
    expect(p.settled).toEqual([]);
    const r = await refund({ studentId: sid, amount: p.refundable, deactivate: true, chargeIds: [second.id] });
    expect(r.balance).toMatchObject({ credit: 0, totalOpen: 0 });
    await expectLedgerBalanced([sid]);
  });

  it('a refunded current month is not billed again by a plan change in the same month, nor by the monthly run (P7)', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId);
    await pay(sid, 300);
    const eid = await enrollmentIdOf(sid, w.groupId);
    const m0 = (await chargeOf(sid, w.groupId, M0))!;
    await refund({ studentId: sid, amount: 300, chargeIds: [m0.id] });
    const other = await inTx((tx) => makePlan(tx, { amount: 250 }));
    await inTx((tx) => createStudentPlan(tx, { studentId: sid, enrollmentId: eid, planId: other, startDate: M0 }, 1));
    expect(live(await charges(sid, w.groupId)).filter((c) => c.periodMonth === M0)).toEqual([]);
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: today }))).toBe(0);
    // next month is billed by the new plan
    expect(await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }))).toBe(1);
    expect(live(await charges(sid, w.groupId)).map((c) => [c.periodMonth, c.amount])).toEqual([[month(1), 250]]);
    await expectLedgerBalanced([sid]);
  });

  it('a replay whose recorded request is missing is still compared, with the refund row (never another student\'s refund)', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const other = await makeStudent(w.gradeId);
    await pay(sid, 300);
    await pay(other, 300);
    const key = `rf-norequest-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const first = await refund({ studentId: sid, amount: 100 }, key);
    await inTenant(() => tdb().execute(sql`update audit_log set changes = changes - 'request' where model = 'refund' and record_id = ${first.refundId}`));
    expect(await failure(refund({ studentId: other, amount: 100 }, key))).toMatchObject({ status: 409, code: 'idempotency_mismatch', details: { fields: ['studentId'] } });
    expect(await failure(refund({ studentId: sid, amount: 120 }, key))).toMatchObject({ status: 409, details: { fields: ['amount'] } });
    expect((await refund({ studentId: sid, amount: 100 }, key)).refundId).toBe(first.refundId);
  });

  it('the account lists refunds only for those who may read them', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await pay(sid, 200);
    const r = await refund({ studentId: sid, amount: 50 });
    expect((await inTenant(() => studentAccount(tdb(), sid, 'ar'))).refunds.map((x) => x.id)).toEqual([r.refundId]);
    expect((await inTenant(() => studentAccount(tdb(), sid, 'ar', { refunds: false }))).refunds).toEqual([]);
  });

  it('a teacher-limited user may not withdraw students from groups outside their scope', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId);
    await pay(sid, 400);
    const teacherAccountant: AuthUser = { ...accountant, roles: ['accountant', 'teacher'], teacherId: -1 };
    const f = await failure(withTenant(db, () => runInTx((tx) => refundStudent(tx, {
      studentId: sid, amount: 50, method: 'cash', reason: REASON, deactivate: true,
    }, null, actor)), teacherAccountant));
    expect(f).toMatchObject({ status: 403, code: 'record_rule' });
    expect(await inTenant(() => one<{ state: string }>(tdb(), sql`select state from enrollments where student_id = ${sid}`))).toEqual({ state: 'active' });
  });

  it('ineligible ticks are refused (422): session, registration, opening balance, last month, another student', async () => {
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
    const sid = await makeStudent(w.gradeId);
    const other = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId, month(-1));
    await enroll(other, w.groupId);
    await pay(sid, 650); // registration 50 + last month + this month
    await pay(other, 350);
    const mine = await charges(sid, w.groupId);
    const registration = mine.find((c) => c.kind === 'registration')!;
    const last = mine.find((c) => c.periodMonth === month(-1))!;
    const m0 = mine.find((c) => c.periodMonth === M0)!;
    expect([registration.state, last.state, m0.state]).toEqual(['paid', 'paid', 'paid']);
    const session = await paidCharge(sid, 'session', today, 80);
    const opening = await inTx(async (tx) => {
      await addOpeningBalance(tx, sid, 120, today);
      return (await one<{ id: number }>(tx, sql`select id from installments where student_id = ${sid} and kind = 'opening'`))!.id;
    });
    await pay(sid, 120);
    const othersMonth = (await chargeOf(other, w.groupId, M0))!;

    const p = await preview(sid);
    expect(p.candidates.map((c) => c.id)).toEqual([m0.id]);
    for (const id of [session, registration.id, opening, last.id, othersMonth.id]) {
      const f = await failure(refund({ studentId: sid, amount: 10, chargeIds: [m0.id, id] }));
      expect(f, `charge ${id}`).toMatchObject({ status: 422, code: 'refund_charge_not_eligible', details: { installmentIds: [id] } });
    }
    await expectLedgerBalanced([sid, other]);
  });

  it('a deduction is a charge paid from the credit; the rest stays credit; it is not a candidate again', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await pay(sid, 200);
    const r = await refund({ studentId: sid, amount: 120, deduction: 50 });
    expect(r).toMatchObject({ amount: 120, deduction: 50, keptAsCredit: 30 });
    expect(r.balance.credit).toBe(30);
    const d = await inTenant(() => one<{ id: number; kind: string; note: string; state: string; paidAmount: number; studentPlanId: number | null }>(tdb(), sql`
      select i.id, i.kind, i.note, i.state, i.paid_amount::float8 as "paidAmount", i.student_plan_id as "studentPlanId"
      from refunds r join installments i on i.id = r.deduction_installment_id where r.id = ${r.refundId}`));
    expect(d).toMatchObject({ kind: 'extra', note: DEDUCTION_NOTE, state: 'paid', paidAmount: 50, studentPlanId: null });
    expect((await preview(sid)).candidates).toEqual([]);
    const account = await inTenant(() => studentAccount(tdb(), sid, 'ar'));
    expect(account.refunds).toMatchObject([{ id: r.refundId, refundNo: r.refundNo, amount: 120, deduction: 50, state: 'posted', deductionInstallmentId: d!.id }]);
    await expectLedgerBalanced([sid]);
  });

  it('Idempotency-Key: the same request → the same refund; a different one → 409 idempotency_mismatch', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const other = await makeStudent(w.gradeId);
    await pay(sid, 300);
    const key = `rf-idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const first = await refund({ studentId: sid, amount: 100, notes: 'first' }, key);
    const again = await refund({ studentId: sid, amount: 100, notes: 'retry: free text is not compared' }, key);
    expect(again).toMatchObject({ refundId: first.refundId, refundNo: first.refundNo, amount: 100 });
    expect(await credit(sid)).toBe(200);

    expect(await failure(refund({ studentId: sid, amount: 150 }, key)))
      .toMatchObject({ status: 409, code: 'idempotency_mismatch', details: { fields: ['amount'], refundNo: first.refundNo } });
    const otherStudent = await failure(refund({ studentId: other, amount: 100 }, key));
    expect(otherStudent).toMatchObject({ status: 409, code: 'idempotency_mismatch', details: { fields: ['studentId'] } });
    expect(otherStudent.details!['refundNo']).toBeUndefined();
    expect(await inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from refunds where idempotency_key = ${key}`))).toEqual({ n: 1 });

    // the pure fingerprint: normalized, free text left out
    const base = { studentId: 7, amount: 100, method: 'cash', reason: 'سبب ما' };
    expect(refundFingerprint({ ...base, amount: 100.004, chargeIds: [9, 3, 9], reference: ' ' }))
      .toEqual({ studentId: 7, amount: 100, deduction: 0, method: 'cash', refundDate: null, reference: null, chargeIds: [3, 9], deactivate: false });
    expect(refundFingerprintDiff(refundFingerprint(base), refundFingerprint({ ...base, deactivate: true, deduction: 5 }))).toEqual(['deduction', 'deactivate']);
    expect(refundFingerprintDiff(refundFingerprint(base), refundFingerprint({ ...base, reason: 'another reason', notes: 'x' }))).toEqual([]);
    await expectLedgerBalanced([sid, other]);
  });

  it('«إلغاء الاسترداد» gives the money back to the credit and cancels the deduction; groups and months stay as they are', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId);
    await pay(sid, 600); // this month 300, credit 300
    const r = await refund({ studentId: sid, amount: 200, deduction: 40, deactivate: true });
    expect(r.balance.credit).toBe(60);

    const v = await inTx((tx) => voidRefund(tx, r.refundId, 'خطأ في التسجيل', actor));
    expect(v).toMatchObject({ refundId: r.refundId, state: 'void' });
    expect(v.balance.credit).toBe(300);
    const row = await inTenant(() => one<{ state: string; voidReason: string; dState: string; dNote: string }>(tdb(), sql`
      select r.state, r.void_reason as "voidReason", i.state as "dState", i.note as "dNote"
      from refunds r join installments i on i.id = r.deduction_installment_id where r.id = ${r.refundId}`));
    expect(row).toEqual({ state: 'void', voidReason: 'خطأ في التسجيل', dState: 'cancelled', dNote: REFUND_VOID_NOTE });
    expect((await paymentsOf(sid)).every((p) => p.refunded === 0)).toBe(true);
    // still withdrawn
    expect(await inTenant(() => one<{ status: string }>(tdb(), sql`select status from students where id = ${sid}`))).toEqual({ status: 'withdrawn' });
    expect(await failure(inTx((tx) => voidRefund(tx, r.refundId, 'مرة أخرى', actor)))).toMatchObject({ status: 409, code: 'refund_already_void' });
    // the voucher of a void refund still prints, from its stored breakdown
    const voucher = await inTenant(() => refundVoucherData(tdb(), r.refundId, 'ar'));
    expect(voucher.refund).toMatchObject({ state: 'void', amount: 200, deduction: 40, voidReason: 'خطأ في التسجيل', deactivated: true });
    await expectLedgerBalanced([sid]);
  });

  it('a payment a refund drew from cannot be voided (409 payment_refunded) until the refund is', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const p = await pay(sid, 200);
    const r = await refund({ studentId: sid, amount: 80 });
    expect(await failure(inTx((tx) => voidPayment(tx, p.paymentId, 'سبب الإلغاء', actor))))
      .toMatchObject({ status: 409, code: 'payment_refunded', details: { refundNos: [r.refundNo] } });
    await inTx((tx) => voidRefund(tx, r.refundId, 'سبب الإلغاء', actor));
    const v = await inTx((tx) => voidPayment(tx, p.paymentId, 'سبب الإلغاء', actor));
    expect(v.state).toBe('void');
    expect(v.balance.credit).toBe(0);
    await expectLedgerBalanced([sid]);
  });

  it('the preview is the commit, and leaves no trace (charges, enrollments, student, audit, LMS queue, sequence, notifications)', async () => {
    const a = await makeWorld();
    const b = await makeWorld();
    const sid = await makeStudent(a.gradeId);
    await enroll(sid, a.groupId);
    await enroll(sid, b.groupId);
    await pay(sid, 700); // two months and 100 credit
    // the control student: the same groups and payments, never previewed (the LMS queue check below)
    const ctl = await makeStudent(a.gradeId);
    await enroll(ctl, a.groupId);
    await enroll(ctl, b.groupId);
    await pay(ctl, 700);
    const am0 = (await chargeOf(sid, a.groupId, M0))!;
    const enr = [await enrollmentIdOf(sid, a.groupId), await enrollmentIdOf(sid, b.groupId)];

    const snapshot = () => inTenant(async () => ({
      installments: await rows(tdb(), sql`select id, state, paid_amount, note from installments where student_id = ${sid} order by id`),
      enrollments: await rows(tdb(), sql`select id, state, end_date, withdraw_reason, updated_at from enrollments where student_id = ${sid} order by id`),
      plans: await rows(tdb(), sql`select id, state from student_plans where student_id = ${sid} order by id`),
      student: await rows(tdb(), sql`select status, updated_at from students where id = ${sid}`),
      payments: await rows(tdb(), sql`select id, unallocated_amount, refunded_amount from payments where student_id = ${sid} order by id`),
      audit: await rows(tdb(), sql`select id from audit_log where (model = 'student' and record_id = ${sid})
        or (model = 'enrollment' and record_id = any(${pgArray(enr)}::int[])) or (model = 'refund' and changes ->> 'studentId' = ${String(sid)})`),
      notifications: await rows(tdb(), sql`select id from notifications where ref ->> 'studentId' = ${String(sid)}`),
      refunds: await rows(tdb(), sql`select id from refunds where student_id = ${sid}`),
    }));
    // lms_queue is not the student's alone: in the shared domain DB the LMS specs' sweeps (requeueScope when LMS is switched
    // on, the daily safety net) re-date EVERY settled month in one statement, this student's too, at any moment — compared
    // as a value it failed on a due_at moved by milliseconds. Such a sweep writes the control student's row (the same
    // months) in the same transaction; the preview's trace would be a row of the student written without it. So: no month
    // dequeued, and a month that is new or changed was written by a transaction that also wrote a control row (xmin).
    const queueOf = (studentId: number) => inTenant(() => rows<{ month: string; dueAt: string; xmin: string }>(tdb(), sql`
      select period_month::text as month, due_at::text as "dueAt", xmin::text as xmin from lms_queue where student_id = ${studentId} order by period_month`));
    const before = await snapshot();
    const queueBefore = await queueOf(sid);

    // another session holds the refund sequence row: a preview that touched it would wait (and time out)
    const side = await pool.connect();
    let p;
    try {
      await side.query('begin');
      const seqBefore = (await side.query<{ n: number }>("select next_value as n from sequences where code = 'refund' for update")).rows[0]!.n;
      p = await preview(sid, { chargeIds: [am0.id], deactivate: true });
      const seqAfter = (await side.query<{ n: number }>("select next_value as n from sequences where code = 'refund'")).rows[0]!.n;
      expect(seqAfter).toBe(seqBefore);
    } finally {
      await side.query('rollback');
      side.release();
    }
    expect(await snapshot()).toEqual(before);
    const [queueAfter, sweeps] = [await queueOf(sid), new Set((await queueOf(ctl)).map((q) => q.xmin))];
    expect(queueBefore.filter((q) => !queueAfter.some((x) => x.month === q.month))).toEqual([]);
    for (const q of queueAfter) {
      const was = queueBefore.find((x) => x.month === q.month);
      if (was?.xmin === q.xmin) continue; // untouched (the same row version: the same due_at)
      expect(sweeps.has(q.xmin), `${q.month} written alone: ${was ? `${was.dueAt} → ${q.dueAt}` : `new, ${q.dueAt}`}`).toBe(true);
    }
    expect(p.withdrawn).toHaveLength(2);
    expect(p.refundable).toBe(400); // 100 credit + this month of A (300) — B's month due day 1 stays paid

    const r = await refund({ studentId: sid, amount: p.refundable, chargeIds: [am0.id], deactivate: true });
    const stored = await inTenant(() => one<{ breakdown: Record<string, unknown> }>(tdb(), sql`select breakdown from refunds where id = ${r.refundId}`));
    const { candidates: _c, studentId: _s, ...previewed } = p;
    expect(stored!.breakdown).toEqual({ ...previewed, amount: 400, deduction: 0, keptAsCredit: 0 });
    expect(r.withdrawn).toEqual(p.withdrawn);
    await expectLedgerBalanced([sid]);
  });

  it('cancelled months reach the LMS queue in the same transaction; a rolled-back dry run leaves the queue as it was', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await enroll(sid, w.groupId);
    await pay(sid, 300);
    const m0 = (await chargeOf(sid, w.groupId, M0))!;
    const ROLLBACK = new Error('rollback');
    const queue = (tx: TenantConn) => rows<{ periodMonth: string }>(tx, sql`select period_month as "periodMonth" from lms_queue where student_id = ${sid}`);
    // lms_settings is shared with the LMS spec: switched on only inside this transaction, which is rolled back
    await inTx(async (tx) => {
      await tx.execute(sql`update lms_settings set enabled = true where id = 1`);
      await tx.execute(sql`delete from lms_queue where student_id = ${sid}`);
      // the dry run in a savepoint that is rolled back, as previewRefund's transaction is
      await tx.transaction(async (sp) => {
        await refundCore(sp as unknown as TenantConn, { studentId: sid, chargeIds: [m0.id] }, 'preview', null, actor);
        expect((await queue(sp as unknown as TenantConn)).map((q) => q.periodMonth)).toEqual([M0]);
        throw ROLLBACK;
      }).catch((e: unknown) => {
        if (e !== ROLLBACK) throw e;
      });
      expect(await queue(tx)).toEqual([]);
      await refundStudent(tx, { studentId: sid, amount: 300, chargeIds: [m0.id], method: 'cash', reason: REASON }, null, actor);
      expect((await queue(tx)).map((q) => q.periodMonth)).toEqual([M0]);
      throw ROLLBACK;
    }).catch((e: unknown) => {
      if (e !== ROLLBACK) throw e;
    });
  });

  it('a per-session student can be refunded their credit only', async () => {
    const w = await makeWorld();
    const planId = await inTx((tx) => makePlan(tx, { amount: 80, type: 'per_session' }));
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0, planId }, 1));
    const session = await paidCharge(sid, 'session', today, 80, { groupId: w.groupId });
    await pay(sid, 100);
    const p = await preview(sid);
    expect(p).toMatchObject({ candidates: [], creditBefore: 100, refundable: 100 });
    expect(await failure(refund({ studentId: sid, amount: 50, chargeIds: [session] }))).toMatchObject({ code: 'refund_charge_not_eligible' });
    const r = await refund({ studentId: sid, amount: 100 });
    expect(r.balance.credit).toBe(0);
    await expectLedgerBalanced([sid]);
  });

  it('the dashboard: collected stays gross; refunded today / this month / per month count posted refunds by their date', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await pay(sid, 300);
    const board = () => inTenant(() => dashboard(tdb(), { teacherId: null, finance: true }, 'ar'));
    const lastMonth = month(-1).slice(0, 7);
    const before = await board();
    const r1 = await refund({ studentId: sid, amount: 70 });
    const r2 = await refund({ studentId: sid, amount: 40, refundDate: addDays(M0, -1) });
    const after = await board();
    // other specs may refund today at the same time: at least ours
    expect(after.refundedToday - before.refundedToday).toBeGreaterThanOrEqual(70);
    expect(after.refundedThisMonth - before.refundedThisMonth).toBeGreaterThanOrEqual(70);
    expect(after.collectedThisMonth).toBeGreaterThanOrEqual(before.collectedThisMonth);
    const bucket = (d: typeof before) => d.collectionsByMonth.find((m) => m.month === lastMonth)!.refunded;
    expect(bucket(after) - bucket(before)).toBeCloseTo(40, 2);
    expect(after.collectionsByMonth.every((m) => typeof m.refunded === 'number')).toBe(true);

    await inTx((tx) => voidRefund(tx, r2.refundId, 'تاريخ خاطئ', actor));
    expect(bucket(await board())).toBeCloseTo(bucket(before), 2);
    expect(r1.refundNo).not.toBe(r2.refundNo);
    await expectLedgerBalanced([sid]);
  });

  it('the voucher lines add up to the refunded amount', async () => {
    const a = await makeWorld();
    const b = await makeWorld();
    const sid = await makeStudent(a.gradeId);
    await enroll(sid, a.groupId);
    await enroll(sid, b.groupId);
    const ea = await enrollmentIdOf(sid, a.groupId);
    await pay(sid, 450, { enrollmentId: ea }); // A paid, 150 credit, B open 300
    const am0 = (await chargeOf(sid, a.groupId, M0))!;
    // 150 + 300 released − 300 settled = 150: 100 out, 20 deduction, 30 stays
    const r = await refund({ studentId: sid, amount: 100, deduction: 20, chargeIds: [am0.id] });
    const v = await inTenant(() => refundVoucherData(tdb(), r.refundId, 'ar'));
    expect(v.lines.map((l) => [l.kind, l.sign, l.amount])).toEqual([
      ['credit', 1, 150], ['released', 1, 300], ['settled', -1, 300], ['deduction', -1, 20], ['kept', -1, 30],
    ]);
    expect(v.lines.reduce((s, l) => s + l.sign * l.amount, 0)).toBe(100);
    expect(v.lines[1]!.description).toMatch(/^إلغاء: رسوم شهر/);
    expect(v.balanceAfter.credit).toBe(30);
    expect(v.refund).toMatchObject({ refundNo: r.refundNo, amount: 100, deduction: 20, state: 'posted' });
    const en = await inTenant(() => refundVoucherData(tdb(), r.refundId, 'en'));
    expect(en.lines.map((l) => l.description)[0]).toBe("From the student's credit");
    // the pure builder: zero lines are left out
    expect(voucherLines({ creditBefore: 50, released: [], settled: [], refundable: 50, withdrawn: [], amount: 50, deduction: 0, keptAsCredit: 0 }, 'en'))
      .toEqual([{ kind: 'credit', description: "From the student's credit", groupName: null, periodMonth: null, amount: 50, sign: 1 }]);
    await expectLedgerBalanced([sid]);
  });
});
