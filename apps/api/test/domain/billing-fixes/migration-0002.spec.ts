/**
 * Tenant migration 0002_current_month_billing on seeded data. Monthly charges for months after the current one — as
 * the previous version billed them up front — are cancelled and what was paid on them goes back to the paying
 * payments as credit: for every payment, amount = its allocations + unallocated before and after. The current and
 * past months, course installments and void payments are not touched, a second run changes nothing, and each
 * cancelled month is billed again (the same row, reopened) when it starts, paid by the credit. A closed plan's later
 * months stay, and an active plan without an end gets the end of the run it was billed for.
 * The statement covers the whole database, so it runs in a transaction that is rolled back.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { TenantConn } from '../../../src/db/types.js';
import { studentAccount } from '../../../src/modules/billing/account.js';
import { postAllocations } from '../../../src/modules/billing/ledger.js';
import { collectPayment, voidPayment } from '../../../src/modules/billing/payments.js';
import {
  FUTURE_MONTH_NOTE, cancelFutureMonths, createStudentPlan, ensureMonthlyCharges, missingMonths, spendReleasedCredit, studentsToBill,
} from '../../../src/modules/billing/plans.js';
import { pgArray, rows } from '../../../src/modules/billing/sql.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { addDays } from '@ecms/shared';
import { M0, actor, billAhead, charges, dbUp, enrollmentIdOf, inTx, makeStudent, makeWorld, month, pool, today, type World } from './world.js';

afterAll(() => pool.end());

const MIGRATION = readFileSync(fileURLToPath(new URL('../../../drizzle/tenant/0002_current_month_billing.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

async function migrate(tx: TenantConn): Promise<void> {
  for (const statement of MIGRATION) await tx.execute(sql.raw(statement));
}

/** Run `fn` in a transaction that is always rolled back. */
async function rolledBack(fn: (tx: TenantConn) => Promise<void>): Promise<void> {
  const ROLLBACK = new Error('rollback');
  await inTx(async (tx) => {
    await fn(tx);
    throw ROLLBACK;
  }).catch((e: unknown) => {
    if (e !== ROLLBACK) throw e;
  });
}

interface PaymentRow { id: number; studentId: number; state: string; amount: number; unallocated: number; refunded: number; allocated: number }
interface InstRow { id: number; studentId: number; kind: string; periodMonth: string | null; state: string; amount: number; paidAmount: number; allocated: number; note: string | null }

const paymentsOf = (tx: TenantConn, ids: readonly number[]) => rows<PaymentRow>(tx, sql`
  select p.id, p.student_id as "studentId", p.state, p.amount::float8 as amount, p.unallocated_amount::float8 as unallocated,
    p.refunded_amount::float8 as refunded,
    coalesce((select sum(pa.amount) from payment_allocations pa where pa.payment_id = p.id), 0)::float8 as allocated
  from payments p where p.student_id = any(${pgArray(ids)}::int[]) order by p.id`);

const installmentsOf = (tx: TenantConn, ids: readonly number[]) => rows<InstRow>(tx, sql`
  select i.id, i.student_id as "studentId", i.kind, i.period_month as "periodMonth", i.state, i.amount::float8 as amount,
    i.paid_amount::float8 as "paidAmount", i.note,
    coalesce((select sum(pa.amount) from payment_allocations pa where pa.installment_id = i.id), 0)::float8 as allocated
  from installments i where i.student_id = any(${pgArray(ids)}::int[]) order by i.id`);

/** amount = allocations + unallocated + refunded for every posted payment; paid_amount = allocations for every charge. */
function expectBalanced(pays: PaymentRow[], insts: InstRow[]): void {
  for (const p of pays.filter((x) => x.state === 'posted')) expect(p.amount, `payment ${p.id}`).toBeCloseTo(p.allocated + p.unallocated + p.refunded, 2);
  for (const i of insts) expect(i.paidAmount, `installment ${i.id}`).toBeCloseTo(i.allocated, 2);
}

const credit = (pays: PaymentRow[], sid: number) => pays.filter((p) => p.studentId === sid && p.state === 'posted').reduce((s, p) => s + p.unallocated, 0);

describe.skipIf(!dbUp)('tenant migration 0002: monthly charges up to the current month', () => {
  let w: World;
  let inst: World;
  /**
   * fully prepaid ahead (a plan without an end, as the previous version assigned them), partly prepaid, manual
   * allocation to future months, course installments, a void payment, a plan closed from a later date
   */
  let A: number, B: number, C: number, D: number, E: number, F: number;
  /**
   * Plans as the previous version left them, billed up to an end that is earlier than what the settings say now:
   * an explicit end later than the months it generated (L1), no monthly row at all after a plan change (L2),
   * no end and an academic year that now ends later (L3), no end and a group that now runs longer (L4).
   */
  let L1: number, L2: number, L3: number, L4: number;
  let legacy: number[];
  let all: number[];
  let manual: number;
  let voided: number;

  beforeAll(async () => {
    w = await makeWorld();
    inst = await makeWorld({ plan: { amount: 2700, type: 'installments' } });
    await inTx((tx) => tx.execute(sql`update payment_plans set installments_count = 3 where id = ${inst.planId}`));
    [A, B, C, D, E, F] = [
      await makeStudent(w.gradeId), await makeStudent(w.gradeId), await makeStudent(w.gradeId), await makeStudent(w.gradeId), await makeStudent(w.gradeId),
      await makeStudent(w.gradeId),
    ];
    all = [A, B, C, D, E, F];
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [A, B, E, F], startDate: M0 }, 1));
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [C], startDate: month(-1) }, 1));
    await inTx((tx) => enrollStudents(tx, inst.groupId, { studentIds: [D], startDate: M0 }, 1));
    // what the previous version billed up front: the next months already exist
    await billAhead([A, B, F], 3);
    await billAhead([C], 2);
    await billAhead([E], 1);
    await inTx((tx) => tx.execute(sql`update student_plans set end_date = null where student_id = ${A}`));

    const pay = (studentId: number, amount: number, allocations?: { installmentId: number; amount: number }[]) =>
      inTx((tx) => collectPayment(tx, { studentId, amount, method: 'cash', ...(allocations ? { allocations } : {}) }, null, actor));
    await pay(A, 1200); // M0..M+3, all paid
    await pay(B, 450); // M0 + 150 of M+1
    const c = await charges(C, w.groupId);
    const cm = (m: string) => c.find((x) => x.periodMonth === m)!.id;
    manual = (await pay(C, 500, [{ installmentId: cm(month(2)), amount: 300 }, { installmentId: cm(month(1)), amount: 200 }])).paymentId;
    await pay(C, 100); // FIFO: last month
    await pay(D, 1000); // installment 1 + 100 of installment 2 (due next month)
    voided = (await pay(E, 300)).paymentId; // M0
    await pay(E, 300); // M+1
    await inTx((tx) => voidPayment(tx, voided, 'test', actor)); // M0 open again
    await pay(F, 900); // M0..M+2; then the plan is closed from a later date (its later months stay billed)
    await inTx((tx) => tx.execute(sql`update student_plans set state = 'closed' where student_id = ${F}`));

    const old = await makeWorld({ startDate: month(-6), endDate: addDays(month(9), -1) });
    [L1, L2, L3, L4] = [await makeStudent(old.gradeId), await makeStudent(old.gradeId), await makeStudent(old.gradeId), await makeStudent(old.gradeId)];
    legacy = [L1, L2, L3, L4];
    await inTx((tx) => enrollStudents(tx, old.groupId, { studentIds: [L1], startDate: month(-4) }, 1));
    await inTx((tx) => enrollStudents(tx, old.groupId, { studentIds: [L2], startDate: month(-3) }, 1));
    await inTx((tx) => enrollStudents(tx, old.groupId, { studentIds: [L3, L4], startDate: month(-2) }, 1));
    // L2: the plan changed on the 20th of its first month — that month stays on the closed plan
    const e2 = await enrollmentIdOf(L2, old.groupId);
    await inTx((tx) => createStudentPlan(tx, { studentId: L2, enrollmentId: e2, planId: old.planId, startDate: addDays(month(-3), 19) }, 1));
    await inTx(async (tx) => {
      const onlyUpTo = (sid: number, last: string) => tx.execute(sql`
        delete from installments i using student_plans sp
        where sp.id = i.student_plan_id and sp.state = 'active' and i.student_id = ${sid} and i.kind = 'monthly' and i.period_month > ${last}::date`);
      await onlyUpTo(L1, month(-2)); // cut at the academic-year end of the time
      await tx.execute(sql`update student_plans set end_date = ${addDays(month(3), -1)}::date where student_id = ${L1} and state = 'active'`);
      await onlyUpTo(L2, month(-4)); // every month of the new plan was billed by the old one
      await onlyUpTo(L3, month(-1));
      await onlyUpTo(L4, month(-1));
      await tx.execute(sql`update student_plans set end_date = null where student_id = any(${pgArray([L2, L3, L4])}::int[]) and state = 'active'`);
    });
    all = [...all, ...legacy];
  });

  it('cancels the future months, returns what was paid on them as credit, keeps every payment balanced', async () => {
    await rolledBack(async (tx) => {
      const [pays0, insts0] = [await paymentsOf(tx, all), await installmentsOf(tx, all)];
      expectBalanced(pays0, insts0);
      expect(insts0.filter((i) => i.kind === 'monthly' && i.periodMonth! > M0 && i.paidAmount > 0).length).toBeGreaterThanOrEqual(5);

      await migrate(tx);
      const [pays, insts] = [await paymentsOf(tx, all), await installmentsOf(tx, all)];
      expectBalanced(pays, insts);

      const future = insts.filter((i) => i.kind === 'monthly' && i.periodMonth! > M0 && i.studentId !== F);
      expect(future.length).toBe(3 + 3 + 2 + 1);
      expect(future.every((i) => i.state === 'cancelled' && i.paidAmount === 0 && i.allocated === 0 && i.note === FUTURE_MONTH_NOTE)).toBe(true);
      // the current and past months, and the course installments, are untouched
      const kept = (list: InstRow[]) => list.filter((i) => !(i.kind === 'monthly' && i.periodMonth! > M0 && i.studentId !== F));
      expect(kept(insts)).toEqual(kept(insts0));
      expect(insts.filter((i) => i.studentId === F && i.periodMonth! > M0).map((i) => [i.state, i.paidAmount])).toEqual([
        ['paid', 300], ['paid', 300], ['open', 0],
      ]);
      expect(insts.filter((i) => i.studentId === D)).toEqual(insts0.filter((i) => i.studentId === D));
      expect(insts.filter((i) => i.studentId === D).map((i) => [i.kind, i.paidAmount])).toEqual([['installment', 900], ['installment', 100], ['installment', 0]]);

      // money: every pound paid is either on a charge that is still live or credit, per student
      for (const sid of all) {
        const paid = pays.filter((p) => p.studentId === sid && p.state === 'posted').reduce((s, p) => s + p.amount, 0);
        const onCharges = insts.filter((i) => i.studentId === sid).reduce((s, i) => s + i.paidAmount, 0);
        expect(onCharges + credit(pays, sid), `student ${sid}`).toBeCloseTo(paid, 2);
      }
      expect([A, B, C, D, E, F].map((sid) => credit(pays, sid))).toEqual([900, 150, 500, 0, 300, 0]);
      // A (no end) and B (assigned with the group's end) now end with the run they were billed for
      const ends = await rows<{ studentId: number; endDate: string | null }>(tx, sql`
        select student_id as "studentId", end_date as "endDate" from student_plans where student_id = any(${pgArray([A, B])}::int[]) order by student_id`);
      expect(ends.map((e) => e.endDate)).toEqual([addDays(month(4), -1), addDays(month(4), -1)]);
      expect(pays.find((p) => p.id === manual)).toMatchObject({ allocated: 0, unallocated: 500 });
      // the void payment is left as it was
      expect(pays.find((p) => p.id === voided)).toEqual(pays0.find((p) => p.id === voided));

      // idempotent: a second run changes nothing
      await migrate(tx);
      expect(await paymentsOf(tx, all)).toEqual(pays);
      expect(await installmentsOf(tx, all)).toEqual(insts);
    });
  });

  it('legacy plans never bill a month the previous version did not (explicit end, no row, later academic year, longer group)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`update center_settings set academic_year_end = ${addDays(month(9), -1)}::date where id = 1`);
      // before: the explicit end alone would bill L1's last month and this month at once
      expect((await missingMonths(tx, today, [L1])).map((m) => m.periodMonth)).toEqual([month(-1), M0]);

      await migrate(tx);
      const ends = await rows<{ studentId: number; endDate: string }>(tx, sql`
        select student_id as "studentId", end_date as "endDate" from student_plans
        where student_id = any(${pgArray(legacy)}::int[]) and state = 'active' order by student_id`);
      expect(ends.map((e) => e.endDate)).toEqual([month(-1), month(-2), M0, M0].map((m) => addDays(m, -1)));
      // nothing before the current month is missing for any plan of this spec — and nothing at all for the legacy ones
      expect((await missingMonths(tx, today, all)).filter((m) => m.periodMonth < M0)).toEqual([]);
      expect(await missingMonths(tx, today, legacy)).toEqual([]);
      expect(await missingMonths(tx, month(6), legacy)).toEqual([]);
      expect(await studentsToBill(tx, month(6))).not.toEqual(expect.arrayContaining([L1]));
      // a plan the old process assigns during the deploy (no end) follows the same rule without the migration
      await tx.execute(sql`update student_plans set end_date = null where student_id = ${L4} and state = 'active'`);
      expect(await missingMonths(tx, month(6), [L4])).toEqual([]);
    });
  });

  it('a cancelled month is billed again when it starts — the same row, paid by the credit', async () => {
    await rolledBack(async (tx) => {
      await migrate(tx);
      const before = await installmentsOf(tx, all);
      const row = (list: InstRow[], sid: number, m: string) => list.find((i) => i.studentId === sid && i.periodMonth === m)!;
      // the account does not list the cancelled future months (noise); money never goes on a charge that is not open
      expect((await studentAccount(tx, A, 'ar')).installments.map((i) => i.periodMonth)).toEqual([M0]);
      await expect(postAllocations(tx, [{ paymentId: manual, installmentId: row(before, C, month(1)).id, amount: 1 }], true)).rejects.toThrow(/not open/);
      // something else cancelled B's M+2: that month is not billed again
      await tx.execute(sql`update installments set note = 'group ended' where id = ${row(before, B, month(2)).id}`);

      expect(await ensureMonthlyCharges(tx, { studentId: A, asOf: M0 })).toBe(0);
      expect(await ensureMonthlyCharges(tx, { studentId: A, asOf: month(1) })).toBe(1);
      expect(await ensureMonthlyCharges(tx, { studentId: B, asOf: month(2) })).toBe(1);
      expect(await ensureMonthlyCharges(tx, { studentId: C, asOf: month(1) })).toBe(1);
      expect(await ensureMonthlyCharges(tx, { studentId: A, asOf: month(1) })).toBe(0);

      const [pays, insts] = [await paymentsOf(tx, all), await installmentsOf(tx, all)];
      expectBalanced(pays, insts);
      expect(row(insts, A, month(1))).toMatchObject({ id: row(before, A, month(1)).id, state: 'paid', paidAmount: 300, note: null });
      expect(credit(pays, A)).toBe(600);
      expect(row(insts, B, month(1))).toMatchObject({ state: 'open', paidAmount: 150 }); // B's 150 credit
      expect(credit(pays, B)).toBe(0);
      expect(row(insts, B, month(2))).toMatchObject({ state: 'cancelled', note: 'group ended' });
      expect(insts.filter((i) => i.studentId === B && i.periodMonth === month(2))).toHaveLength(1);
      // C's 500 credit pays the oldest open months first: last month's rest (200) and this month (300)
      expect([month(-1), M0, month(1)].map((m) => row(insts, C, m).paidAmount)).toEqual([300, 300, 0]);
      expect(credit(pays, C)).toBe(0);
    });
  });

  it('the daily job spends released credit on charges still open (oldest first) — once', async () => {
    await rolledBack(async (tx) => {
      await migrate(tx);
      expect(await spendReleasedCredit(tx)).toBeGreaterThanOrEqual(3);
      const [pays, insts] = [await paymentsOf(tx, all), await installmentsOf(tx, all)];
      expectBalanced(pays, insts);
      // C: last month's rest + this month; E: this month (open again after the void); A and B have nothing open
      expect([A, B, C, D, E, F].map((sid) => credit(pays, sid))).toEqual([900, 150, 0, 0, 0, 0]);
      expect(insts.filter((i) => [C, E].includes(i.studentId) && i.kind === 'monthly' && i.periodMonth! <= M0).every((i) => i.state === 'paid')).toBe(true);
      await spendReleasedCredit(tx);
      expect(await paymentsOf(tx, all)).toEqual(pays);
    });
  });

  it("the daily job's cancelFutureMonths does the same for months billed ahead by an older version (and spends the credit)", async () => {
    await rolledBack(async (tx) => {
      expect(await cancelFutureMonths(tx, today)).toBeGreaterThanOrEqual(9);
      const [pays, insts] = [await paymentsOf(tx, all), await installmentsOf(tx, all)];
      expectBalanced(pays, insts);
      const future = insts.filter((i) => i.kind === 'monthly' && i.periodMonth! > M0);
      expect(future.filter((i) => i.studentId !== F).every((i) => i.state === 'cancelled' && i.note === FUTURE_MONTH_NOTE)).toBe(true);
      expect(future.filter((i) => i.studentId === F).every((i) => i.state !== 'cancelled')).toBe(true); // closed plan
      // the released money pays what is open now (C: last month's rest + this month; E: this month, open again
      // after the void); what nothing needs stays credit (A, B)
      expect([A, B, C, D, E, F].map((sid) => credit(pays, sid))).toEqual([900, 150, 0, 0, 0, 0]);
      // a second run changes nothing (for these students: other specs may be billing ahead right now)
      await cancelFutureMonths(tx, today);
      expect(await paymentsOf(tx, all)).toEqual(pays);
      expect(await installmentsOf(tx, all)).toEqual(insts);
    });
  });
});
