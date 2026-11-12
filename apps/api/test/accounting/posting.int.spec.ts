/**
 * The posting rules (docs/ACCOUNTING.md §3–§4, §11) through the real money services, each write in runInTx (the
 * before-commit flusher posts as in production), against the domain test DB (ECMS_DOMAIN_TEST_DB):
 *   - a charge due today is revenue at once (Dr 1105 / Cr its revenue, with the group and teacher);
 *   - a receipt: Dr treasury / Cr 2103, its allocations to due charges Dr 2103 / Cr 1105; to a charge not due yet: none
 *     (2103 keeps it as an advance) until its due date, when it is recognised and applied;
 *   - a void: the exact reversal + the release; a charge cancelled after recognition: its reversal;
 *   - a refund with a deduction, and its void; the method → treasury map;
 *   - idempotent replays (the queue drained again, a sync again: nothing new); the journal append-only and balanced
 *     at commit (the lock date, `live` and the backfill: isolated.int.spec.ts, on a database of their own);
 *   - after each step: every entry balanced, the student's 1105 / 2103 equal to the subledgers.
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import { installments } from '../../src/db/tenant.schema.js';
import type { TenantConn } from '../../src/db/types.js';
import { cancelCharges, applyCredit } from '../../src/modules/billing/ledger.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
import { refundStudent, voidRefund } from '../../src/modules/billing/refunds.js';
import { editStudentPlan } from '../../src/modules/billing/plan-edit.js';
import { enrollStudents } from '../../src/modules/groups/enrollment.js';
import { one } from '../../src/modules/billing/sql.js';
import { postingContext } from '../../src/accounting/post.js';
import { syncStudents } from '../../src/accounting/sync-students.js';
import { flushOwn } from '../../src/accounting/queue.js';
import {
  actor, balance, drain, entriesOf, expectLedgerBalanced, expectStudentReconciled, keys, lines, makeGroup, makeStudent as mkStudent, net, queued,
  shared as w, today,
} from './fixtures.js';

const need = (t: TestContext) => { if (!w.up) t.skip(); };
const { inTenant, inTx } = w;
let world: Awaited<ReturnType<typeof makeGroup>>;
let k: Awaited<ReturnType<typeof keys>>;
let teacherId: number;
const makeStudent = (gradeId: number) => mkStudent(w, gradeId);

beforeAll(async () => {
  if (!w.up) return;
  world = await makeGroup(w);
  k = await keys(w);
  teacherId = world.teacherId;
});
afterAll(async () => {
  await w.end();
});

/** A student with charges of 300: one due today, one due in 40 days (inserted directly: the plan engine is not the point). */
async function studentWithCharges(amounts: { due: string; amount: number; kind?: 'monthly' | 'registration' | 'session' | 'extra' | 'opening' }[]) {
  const s = await makeStudent(world.gradeId);
  const ids = await inTx(async (tx) => {
    const r = await tx.insert(installments).values(amounts.map((a) => ({
      studentId: s, kind: a.kind ?? 'monthly', dueDate: a.due, amount: a.amount, groupId: world.groupId,
    }))).returning({ id: installments.id });
    return r.map((x) => x.id);
  });
  return { s, ids };
}

const pay = (studentId: number, amount: number, method = 'cash', paymentDate?: string) =>
  inTx((tx) => collectPayment(tx, { studentId, amount, method, ...(paymentDate ? { paymentDate } : {}) }, null, actor));


describe('posting: charges and receipts', () => {
  it('a charge due today is revenue at once, with its group and teacher', async (t) => {
    need(t);
    const { s, ids } = await studentWithCharges([{ due: today, amount: 300 }]);
    const e = await entriesOf(w, 'student', s);
    expect(e).toHaveLength(1);
    expect(e[0]!.kind).toBe('sync');
    expect(e[0]!.date).toBe(today);
    expect(net(e)).toEqual({ students_ar: 300, rev_tuition: -300 });
    const dims = await inTenant(() => one<{ g: number; t: number }>(tdb(), sql`
      select l.group_id as g, l.teacher_id as t from acc_lines l join acc_entries e on e.id = l.entry_id
      join acc_accounts a on a.id = l.account_id where e.source_type = 'student' and e.source_id = ${s} and a.system_key = 'rev_tuition'`));
    expect(dims).toEqual({ g: world.groupId, t: teacherId });
    expect(await queued(w, 'student', [s])).toBe(0);
    await expectStudentReconciled(w, s);
    // the registration kind earns 4102, a session 4103, the opening debt 3104
    const other = await studentWithCharges([
      { due: today, amount: 50, kind: 'registration' }, { due: today, amount: 80, kind: 'session' }, { due: today, amount: 120, kind: 'opening' },
    ]);
    expect(net(await entriesOf(w, 'student', other.s))).toEqual({ students_ar: 250, rev_registration: -50, rev_sessions: -80, opening_balances: -120 });
    void ids;
  });

  it('a receipt: Dr treasury / Cr 2103, the part on due charges applied; an advance on a charge not due yet stays credit', async (t) => {
    need(t);
    const { s, ids } = await studentWithCharges([{ due: today, amount: 300 }, { due: addDays(today, 40), amount: 300 }]);
    const r = await pay(s, 500);
    expect(r.allocations.map((a) => a.amount)).toEqual([300, 200]); // FIFO: 200 on the future charge
    const collect = await entriesOf(w, 'payment', r.paymentId);
    expect(collect).toHaveLength(1);
    expect(collect[0]!.purpose).toBe('collect');
    expect(collect[0]!.ref).toBe(r.receiptNo);
    expect(lines(collect[0]!)).toEqual([{ account: 'cash_main', debit: 500, credit: 0 }, { account: 'student_credit', debit: 0, credit: 500 }]);
    // the student's entries: the accrual of today's charge and the application of 300 — none for the future charge
    expect(net(await entriesOf(w, 'student', s))).toEqual({ rev_tuition: -300, student_credit: 300 });
    const { ar, credit } = await expectStudentReconciled(w, s);
    expect(ar).toBe(0);
    expect(credit).toBe(200); // unallocated 0 + 200 paid ahead
    await expectLedgerBalanced(w);

    // the due date comes: recognised and applied that day (the daily pass)
    const due = addDays(today, 40);
    await inTx(async (tx) => {
      const pc = await postingContext(tx, due);
      await syncStudents(tx, pc, [s], { asOf: due, mode: 'live' });
    });
    const st = await entriesOf(w, 'student', s);
    expect(st.at(-1)!.date).toBe(due);
    expect(net([st.at(-1)!])).toEqual({ rev_tuition: -300, student_credit: 200, students_ar: 100 });
    await expectStudentReconciled(w, s, due);
    void ids;
  });

  it('the method → treasury map: vodafone_cash goes to the wallet, instapay to the bank', async (t) => {
    need(t);
    const { s } = await studentWithCharges([{ due: today, amount: 300 }]);
    const a = await pay(s, 100, 'vodafone_cash');
    const b = await pay(s, 100, 'instapay');
    expect(lines((await entriesOf(w, 'payment', a.paymentId))[0]!)[0]!.account).toBe('wallet_main');
    expect(lines((await entriesOf(w, 'payment', b.paymentId))[0]!)[0]!.account).toBe('bank_main');
    await expectStudentReconciled(w, s);
  });

  it('a void posts the exact reversal and releases the applied money; a charge cancelled after recognition is reversed', async (t) => {
    need(t);
    const { s, ids } = await studentWithCharges([{ due: today, amount: 300 }, { due: today, amount: 200 }]);
    const r = await pay(s, 300);
    await inTx((tx) => voidPayment(tx, r.paymentId, 'خطأ في التسجيل', actor));
    const pe = await entriesOf(w, 'payment', r.paymentId);
    expect(pe.map((e) => e.purpose)).toEqual(['collect', 'void']);
    expect(pe[1]!.reversalOf).toBe(pe[0]!.id);
    expect(net(pe)).toEqual({});
    let rec = await expectStudentReconciled(w, s);
    expect(rec).toEqual({ ar: 500, credit: 0 });

    const r2 = await pay(s, 500);
    await inTx(async (tx) => {
      await cancelCharges(tx, [ids[1]!], 'test');
      await applyCredit(tx, [s]);
    });
    rec = await expectStudentReconciled(w, s);
    expect(rec).toEqual({ ar: 0, credit: 200 });
    // the cancelled charge's revenue reversed: 4101 = 300 left
    expect(-(await balance(w, 'rev_tuition', { student: s }))).toBe(300);
    await expectLedgerBalanced(w);
    void r2;
  });

  it('«تعديل الخطة» on a month already recognised: the difference is posted on the day of the change', async (t) => {
    need(t);
    const s = await makeStudent(world.gradeId);
    const month0 = `${today.slice(0, 8)}01`;
    await inTx((tx) => enrollStudents(tx, world.groupId, { studentIds: [s], startDate: month0 }, 1));
    expect(-(await balance(w, 'rev_tuition', { student: s }))).toBe(300);
    await pay(s, 300);
    const plan = await inTenant(() => one<{ id: number }>(tdb(), sql`
      select sp.id from student_plans sp join enrollments e on e.id = sp.enrollment_id
      where e.student_id = ${s} and e.group_id = ${world.groupId} and sp.state = 'active'`));
    const r = await inTx((tx) => editStudentPlan(tx, plan!.id, { amount: 300, discountType: 'fixed', discountValue: 100 }, 1, true));
    expect(r.released).toBe(100);
    // revenue 300 → 200; the 100 paid beyond it is credit again (2103)
    expect(-(await balance(w, 'rev_tuition', { student: s }))).toBe(200);
    expect(await expectStudentReconciled(w, s)).toEqual({ ar: 0, credit: 100 });
    await expectLedgerBalanced(w);
  });

  it('«استرداد» with a deduction, then its void', async (t) => {
    need(t);
    const { s } = await studentWithCharges([{ due: today, amount: 100 }]);
    await pay(s, 400); // 300 credit
    const rf = await inTx((tx) => refundStudent(tx, { studentId: s, amount: 250, deduction: 50, method: 'cash', reason: 'سبب الاسترداد' }, null, actor));
    const re = await entriesOf(w, 'refund', rf.refundId);
    expect(lines(re[0]!)).toEqual([{ account: 'student_credit', debit: 250, credit: 0 }, { account: 'cash_main', debit: 0, credit: 250 }]);
    expect(-(await balance(w, 'rev_other', { student: s }))).toBe(50); // the deduction «مبلغ مستقطع» is revenue
    let rec = await expectStudentReconciled(w, s);
    expect(rec).toEqual({ ar: 0, credit: 0 });
    await inTx((tx) => voidRefund(tx, rf.refundId, 'إلغاء للتجربة', actor));
    expect(net(await entriesOf(w, 'refund', rf.refundId))).toEqual({});
    expect(await balance(w, 'rev_other', { student: s })).toBe(0);
    rec = await expectStudentReconciled(w, s);
    expect(rec).toEqual({ ar: 0, credit: 300 });
    await expectLedgerBalanced(w);
  });
});

describe('posting: replays and the lock date', () => {
  it('posting again writes nothing (queue drained twice, a sync of an unchanged student, a document again)', async (t) => {
    need(t);
    const { s } = await studentWithCharges([{ due: today, amount: 300 }]);
    const r = await pay(s, 300);
    await drain(w);
    const mine = async () => (await entriesOf(w, 'student', s)).length + (await entriesOf(w, 'payment', r.paymentId)).length;
    const before = await mine();
    await drain(w);
    await inTx(async (tx) => {
      // re-queue them by hand: a replay of the same rows
      await tx.execute(sql`insert into acc_queue (kind, ref_id) values ('student', ${s}), ('payment', ${r.paymentId}) on conflict (kind, ref_id) do update set tx_id = txid_current()`);
      expect(await flushOwn(tx as TenantConn)).toBe(2);
    });
    await inTx(async (tx) => {
      const pc = await postingContext(tx);
      await syncStudents(tx, pc, [s], { asOf: today, mode: 'live' });
    });
    expect(await mine()).toBe(before);
    await expectStudentReconciled(w, s);
  });

  it('the journal is append-only and balanced at commit', async (t) => {
    need(t);
    const { s } = await studentWithCharges([{ due: today, amount: 300 }]);
    const id = (await entriesOf(w, 'student', s))[0]!.id;
    const upd = await inTx(async (tx) => {
      try {
        await tx.transaction(async (sp) => { await sp.execute(sql`update acc_lines set debit = debit + 1 where entry_id = ${id}`); });
        return 'updated';
      } catch {
        return 'refused';
      }
    });
    expect(upd).toBe('refused');
    // an unbalanced entry never commits (the deferred trigger)
    const k2 = k;
    const unbalanced = await inTenant(async () => {
      try {
        await (tdb() as TenantConn).transaction(async (tx) => {
          const e = await one<{ id: number }>(tx as unknown as TenantConn, sql`
            insert into acc_entries (entry_date, kind, source_type, source_id, purpose, total) values (${today}, 'manual', 'test', ${Date.now() % 1e9}, 'x', 10) returning id`);
          await tx.execute(sql`insert into acc_lines (entry_id, account_id, entry_date, debit) values (${e!.id}, ${k2.cash_main}, ${today}, 10)`);
          await tx.execute(sql`insert into acc_lines (entry_id, account_id, entry_date, credit) values (${e!.id}, ${k2.capital}, ${today}, 9)`);
        });
        return 'committed';
      } catch (err) {
        return String((err as { cause?: { message?: string } }).cause?.message ?? err);
      }
    });
    expect(unbalanced).toMatch(/does not balance/);
  });
});
