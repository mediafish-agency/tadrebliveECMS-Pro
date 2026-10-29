/**
 * Shifts and the cash documents (docs/ACCOUNTING.md §5–§6, §11 example 10), on the domain test DB (a drawer of its own
 * per run: never a center-wide setting): the shift fixture (open with a float → receipts, an expense under the limit,
 * other income, cash out, an expense over the limit → pending → close with a variance → approve) and its expected cash =
 * the counted one; the approval limit; voids (the reversal; a pending expense paid out: «عُهد وسلف»); the races (two
 * cashiers on one drawer, a close racing a receipt — both orders); manual journals.
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { sql } from 'drizzle-orm';
import { round2 } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import { installments } from '../../src/db/tenant.schema.js';
import type { TenantConn } from '../../src/db/types.js';
import { collectPayment } from '../../src/modules/billing/payments.js';
import { one } from '../../src/modules/billing/sql.js';
import { createAccount } from '../../src/accounting/accounts.js';
import { approveExpense, createExpense, createIncome, createTransfer, voidCashDoc, type CashActor } from '../../src/accounting/cash-docs.js';
import { createJournal, reverseJournal } from '../../src/accounting/journals.js';
import { closeShift, openShift, shiftCash, shiftReport } from '../../src/accounting/shifts.js';
import {
  balance, entriesOf, expectLedgerBalanced, expectStudentReconciled, keys, lines, makeGroup, makeStudent, makeUser, net, shared as w, tag, today,
} from './fixtures.js';

const need = (t: TestContext) => { if (!w.up) t.skip(); };
let world: Awaited<ReturnType<typeof makeGroup>>;
let k: Awaited<ReturnType<typeof keys>>;
let n = 0;
const key = () => `acc-cash-${tag()}-${++n}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  if (!w.up) return;
  world = await makeGroup(w);
  k = await keys(w);
});
afterAll(async () => {
  await w.end();
});

/** A drawer of this run (the shared DB's «صندوق الاستقبال» may hold another run's shift). */
async function newDrawer(): Promise<number> {
  const a = await w.inTx((tx) => createAccount(tx, { code: `1102${String(Date.now() % 100000).padStart(5, '0')}${++n}`.slice(0, 12), nameAr: `صندوق ${tag()}`, parentId: k.drawers, treasuryKind: 'drawer' }, { userId: 1 }));
  return a.id;
}

const cashier = (userId: number, o: Partial<CashActor> = {}): CashActor => ({ userId, ip: null, canApprove: false, canTransfer: false, ...o });

async function studentOwing(amount: number): Promise<number> {
  const s = await makeStudent(w, world.gradeId);
  await w.inTx((tx) => tx.insert(installments).values({ studentId: s, kind: 'monthly', dueDate: today, amount, groupId: world.groupId }));
  return s;
}

async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    if (!ex.getStatus) throw e;
    return { status: ex.getStatus(), code: ex.getResponse?.().code };
  }
  throw new Error('expected a failure');
}

describe('a shift at the reception', () => {
  it('open → receipts → expense → other income → cash out → pending expense → close with a variance → approve: expected = counted', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    const shift = await w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 500 }, { userId: u }, 'ar'));
    expect(shift.state).toBe('open');
    expect(net(await entriesOf(w, 'cash_session', shift.id))).toEqual({ [`${(await w.inTenant(() => one<{ c: string }>(tdb(), sql`select code as c from acc_accounts where id = ${drawer}`)))!.c}`]: 500, cash_main: -500 });
    expect(await balance(w, drawer)).toBe(500);

    // receipts in the shift: 1,200 cash (the drawer), 100 vodafone cash (the wallet: not the drawer)
    const s = await studentOwing(1300);
    const p1 = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 1200, method: 'cash' }, null, { userId: u, ip: null }));
    const p2 = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'vodafone_cash' }, null, { userId: u, ip: null }));
    const sess = await w.inTenant(() => one<{ a: number | null; b: number | null }>(tdb(), sql`
      select (select session_id from payments where id = ${p1.paymentId}) as a, (select session_id from payments where id = ${p2.paymentId}) as b`));
    expect(sess).toEqual({ a: shift.id, b: null });
    expect(await balance(w, drawer)).toBe(1700);

    const me = cashier(u);
    const ex1 = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_utilities, amount: 150, payee: 'شركة الكهرباء' }, key(), me));
    expect(ex1.state).toBe('posted');
    const oi = await w.inTx((tx) => createIncome(tx, { categoryId: k.misc_income_other, amount: 50, payer: 'تصوير مستندات' }, key(), me));
    const out = await w.inTx((tx) => createTransfer(tx, { kind: 'out', amount: 400 }, key(), me));
    const ex2 = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_maintenance, amount: 800, payee: 'فني تكييف' }, key(), me));
    expect(ex2.state).toBe('pending');
    expect(ex2.entryId).toBeNull();
    expect(lines((await entriesOf(w, 'expense', ex1.id))[0]!)).toEqual([{ account: 'exp_utilities', debit: 150, credit: 0 }, { account: expect.any(String), debit: 0, credit: 150 }]);
    expect(net(await entriesOf(w, 'cash_transfer', out.id))).toMatchObject({ cash_main: 400 });
    void oi;

    const cash = await w.inTenant(() => shiftCash(tdb() as TenantConn, shift.id));
    expect(cash).toMatchObject({ openingFloat: 500, receipts: 1200, expenses: 150, otherIncome: 50, cashOut: 400, pendingExpenses: 800, other: 0, expected: 1200 });
    expect(await balance(w, drawer)).toBe(1200); // the drawer's balance = the expected cash (pending not posted)

    // close: counted 390 against 1,200 − 800 pending → short 10; a reason is required
    expect(await failure(w.inTx((tx) => closeShift(tx, shift.id, { counted: 390 }, { userId: u, canCloseOthers: false }, 'ar')))).toEqual({ status: 422, code: 'acc_variance_reason' });
    const rep = await w.inTx((tx) => closeShift(tx, shift.id, { counted: 390, varianceReason: 'عملة ناقصة' }, { userId: u, canCloseOthers: false }, 'ar'));
    expect(rep.shift).toMatchObject({ state: 'closed', counted: 390, expected: 1200, pendingExpenses: 800, variance: -10 });
    expect(rep.lines.map((l) => l.kind).sort()).toEqual(['cash_out', 'expense', 'expense', 'income', 'payment', 'payment']);
    expect(rep.methods.find((m) => m.method === 'vodafone_cash')?.collected).toBe(100);
    expect(await balance(w, 'cash_over_short', { user: u })).toBe(10);
    expect(await balance(w, drawer)).toBe(1190);

    // the approval posts the pending expense on its date: the drawer = what was counted
    const ap = await w.inTx((tx) => approveExpense(tx, ex2.id, cashier(1, { canApprove: true })));
    expect(ap.state).toBe('posted');
    expect(await balance(w, drawer)).toBe(390);
    expect(await failure(w.inTx((tx) => approveExpense(tx, ex2.id, cashier(1, { canApprove: true }))))).toEqual({ status: 409, code: 'acc_not_pending' });
    await expectStudentReconciled(w, s);
    await expectLedgerBalanced(w);
  });

  it('a handover at the close moves cash to the main treasury; the next float adjusts the drawer', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    const sh = await w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 200 }, { userId: u }, 'ar'));
    await w.inTx((tx) => closeShift(tx, sh.id, { counted: 200, handover: 150 }, { userId: u, canCloseOthers: false }, 'ar'));
    expect(await balance(w, drawer)).toBe(50);
    const sh2 = await w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 50 }, { userId: u }, 'ar'));
    expect(await entriesOf(w, 'cash_session', sh2.id)).toEqual([]); // the float = the balance: no entry
    expect(await failure(w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: u }, 'ar')))).toEqual({ status: 409, code: 'acc_shift_open' });
    await w.inTx((tx) => closeShift(tx, sh2.id, { counted: 50 }, { userId: u, canCloseOthers: false }, 'ar'));
  });
});

describe('the expense limit and voids', () => {
  it('under the limit posts at once; over it waits; an approver posts any amount; voids reverse or charge «عُهد وسلف»', async (t) => {
    need(t);
    const limit = (await w.inTenant(() => one<{ v: number }>(tdb(), sql`select expense_limit::float8 as v from acc_settings where id = 1`)))!.v;
    const sec = cashier(await makeUser(w, 'سكرتيرة'));
    const boss = cashier(1, { canApprove: true });
    const under = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: limit, treasuryId: k.cash_main }, key(), sec));
    const over = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: round2(limit + 1), treasuryId: k.cash_main }, key(), sec));
    const big = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: round2(limit * 10 + 1), treasuryId: k.cash_main }, key(), boss));
    expect([under.state, over.state, big.state]).toEqual(['posted', 'pending', 'posted']);
    // the same key replays the recorded document; another body under it is refused
    const k1 = key();
    const a = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 10, treasuryId: k.cash_main }, k1, sec));
    expect(await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 10, treasuryId: k.cash_main }, k1, sec))).toEqual(a);
    expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 11, treasuryId: k.cash_main }, k1, sec)))).toMatchObject({ code: 'acc_idempotency_mismatch' });
    // a category that is not an expense category, a heading, a non-treasury
    expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.rev_books, amount: 10 }, key(), sec)))).toMatchObject({ code: 'acc_not_category' });
    expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 10, treasuryId: k.students_ar }, key(), sec)))).toMatchObject({ code: 'acc_not_treasury' });

    // void a posted one: the reversal
    await w.inTx((tx) => voidCashDoc(tx, 'expense', under.id, { reason: 'سُجّل مرتين' }, boss));
    expect(net(await entriesOf(w, 'expense', under.id))).toEqual({});
    // void a pending one whose money left: the user who paid it owes it
    const before = await balance(w, 'advances', { user: sec.userId });
    await w.inTx((tx) => voidCashDoc(tx, 'expense', over.id, { reason: 'غير معتمد', cashOut: true }, boss));
    expect(round2((await balance(w, 'advances', { user: sec.userId })) - before)).toBe(round2(limit + 1));
    expect(await failure(w.inTx((tx) => voidCashDoc(tx, 'expense', over.id, { reason: 'مرة أخرى' }, boss)))).toMatchObject({ code: 'acc_doc_void' });
    await expectLedgerBalanced(w);
  });
});

describe('races', () => {
  it('two cashiers opening one drawer at once: exactly one gets it', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const [a, b] = [await makeUser(w, 'أ'), await makeUser(w, 'ب')];
    const r = await Promise.allSettled([
      w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: a }, 'ar')),
      w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: b }, 'ar')),
    ]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const lost = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as { getResponse: () => { code: string } }).getResponse().code).toBe('acc_drawer_busy');
    const open = await w.inTenant(() => one<{ id: number; userId: number }>(tdb(), sql`select id, user_id as "userId" from cash_sessions where drawer_id = ${drawer} and state = 'open'`));
    await w.inTx((tx) => closeShift(tx, open!.id, { counted: 0 }, { userId: open!.userId, canCloseOthers: false }, 'ar'));
  });

  it('a close racing a receipt: the receipt that holds the shift first is counted; one after the close is not in it', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    const s = await studentOwing(1000);
    const sh = await w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: u }, 'ar'));
    // 1) the receipt locks the shift (FOR SHARE) and commits late: the close waits for it and counts it
    const pay = w.inTx(async (tx) => {
      const r = await collectPayment(tx, { studentId: s, amount: 100, method: 'cash' }, null, { userId: u, ip: null });
      await sleep(400);
      return r;
    });
    await sleep(100);
    const close = w.inTx((tx) => closeShift(tx, sh.id, { counted: 100 }, { userId: u, canCloseOthers: false }, 'ar'));
    const [p, c] = await Promise.all([pay, close]);
    expect(c.shift).toMatchObject({ expected: 100, variance: 0 });
    expect((await w.inTenant(() => one<{ s: number }>(tdb(), sql`select session_id as s from payments where id = ${p.paymentId}`)))!.s).toBe(sh.id);

    // 2) the close holds the shift and commits late: the receipt waits, then finds it closed (the main treasury)
    const sh2 = await w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 100 }, { userId: u }, 'ar'));
    const close2 = w.inTx(async (tx) => {
      const r = await closeShift(tx, sh2.id, { counted: 100 }, { userId: u, canCloseOthers: false }, 'ar');
      await sleep(400);
      return r;
    });
    await sleep(100);
    const pay2 = w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 50, method: 'cash' }, null, { userId: u, ip: null }));
    const [c2, p2] = await Promise.all([close2, pay2]);
    expect(c2.shift).toMatchObject({ expected: 100, variance: 0 });
    expect((await w.inTenant(() => one<{ s: number | null }>(tdb(), sql`select session_id as s from payments where id = ${p2.paymentId}`)))!.s).toBeNull();
    expect(lines((await entriesOf(w, 'payment', p2.paymentId))[0]!)[0]!.account).toBe('cash_main');
    await expectStudentReconciled(w, s);
  });
});

describe('manual journals', () => {
  it('a balanced journal posts; unbalanced, a heading or a one-sided line is refused; a reversal once', async (t) => {
    need(t);
    const j = await w.inTx((tx) => createJournal(tx, {
      date: today, memo: 'سحب المالك من الخزينة', lines: [{ accountId: k.owner_current, debit: 2000 }, { accountId: k.cash_main, credit: 2000 }],
    }, key(), { userId: 1 }, 'ar'));
    expect(j.kind).toBe('manual');
    expect(j.source.ref).toMatch(/^MJ-/);
    expect(j.lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([[k.owner_current, 2000, 0], [k.cash_main, 0, 2000]]);
    const bad = (lines: { accountId: number; debit?: number; credit?: number }[]) =>
      failure(w.inTx((tx) => createJournal(tx, { date: today, memo: 'خطأ', lines }, key(), { userId: 1 }, 'ar')));
    expect(await bad([{ accountId: k.owner_current, debit: 10 }, { accountId: k.cash_main, credit: 9 }])).toMatchObject({ code: 'acc_journal_unbalanced' });
    expect(await bad([{ accountId: k.revenue, debit: 10 }, { accountId: k.cash_main, credit: 10 }])).toMatchObject({ code: 'acc_account_group' });
    expect(await bad([{ accountId: k.owner_current, debit: 10, credit: 10 }, { accountId: k.cash_main, credit: 0 }])).toMatchObject({ code: 'acc_journal_lines' });
    const rev = await w.inTx((tx) => reverseJournal(tx, j.id, 'قيد خاطئ', { userId: 1 }, 'ar'));
    expect(rev.reversalOf).toBe(j.id);
    expect(rev.lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([[k.cash_main, 2000, 0], [k.owner_current, 0, 2000]]);
    expect(await failure(w.inTx((tx) => reverseJournal(tx, j.id, 'مرة أخرى', { userId: 1 }, 'ar')))).toMatchObject({ code: 'acc_entry_reversed' });
    const auto = (await entriesOf(w, 'cash_session', 0)).length; // none
    void auto;
    await expectLedgerBalanced(w);
  });
});

void shiftReport;
