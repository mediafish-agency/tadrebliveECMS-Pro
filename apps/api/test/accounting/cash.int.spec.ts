/**
 * Shifts and the cash documents (docs/ACCOUNTING.md §5–§6, §11 example 10), on the domain test DB (a drawer of its own
 * per test: never a center-wide setting):
 *   - the shift fixture at the reception: open with the drawer's float, «إيداع نقدية», receipts, an expense under the
 *     limit, other income, «سحب نقدية», an expense over the limit (pending: its cash leaves at once as the recorder's advance
 *     1107), the close with a variance; then the NEXT shift opens on the same drawer and the pending expense is approved —
 *     the variance, 1101, 5209, 1107 and the drawer all right; a second pending expense rejected after the next shift opened
 *     stays the recorder's advance, and one whose cash came back is reversed into the shift open now;
 *   - a pending expense rejected while its shift is open: its cash stays out of the drawer (the ledger's lines of the
 *     shift's expenses), so the close at the physical count has no variance and the cashier owes it in 1107;
 *   - the opening float's gap is an over / short with its reason, never a main-treasury transfer;
 *   - a void after the shift closed goes into the voider's open shift or the method's treasury — never the old drawer
 *     and shift; cash taken by a user with an open shift is that shift's on any screen;
 *   - the cashier's rules: their own open drawer and today only, «حد المصروفات اليومي لكل كاشير» (a running total per
 *     cashier per Cairo day, pending included, across a reopened shift, one at a time), no self-approval, POS in / out to
 *     the main treasury («جاري المالك» for the owner or an approver only), a back-office document never on another
 *     user's open drawer;
 *   - the races (two cashiers / one drawer; a close vs a receipt, both orders), a concurrent same-key replay;
 *   - manual journals (never a control account or an open drawer; the same key at once → one journal, both answered it;
 *     another body under the key → 409).
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, round2 } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import { installments } from '../../src/db/tenant.schema.js';
import type { TenantConn } from '../../src/db/types.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
import { one } from '../../src/modules/billing/sql.js';
import { accOptions, createAccount } from '../../src/accounting/accounts.js';
import { approveExpense, createExpense, createIncome, createTransfer, voidCashDoc, type CashActor } from '../../src/accounting/cash-docs.js';
import { createJournal, reverseJournal } from '../../src/accounting/journals.js';
import { closeShift, openShift, shiftCash } from '../../src/accounting/shifts.js';
import {
  actor, balance, entriesOf, expectLedgerBalanced, expectStudentReconciled, keys, lines, makeGroup, makeStudent, makeUser, net, shared as w, tag, today,
} from './fixtures.js';

const need = (t: TestContext) => { if (!w.up) t.skip(); };
let world: Awaited<ReturnType<typeof makeGroup>>;
let k: Awaited<ReturnType<typeof keys>>;
let n = 0;
const key = () => `acc-cash-${tag()}-${++n}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** the accountant / approver of these specs (never the recorder) */
let boss: CashActor;

beforeAll(async () => {
  if (!w.up) return;
  world = await makeGroup(w);
  k = await keys(w);
  boss = { userId: await makeUser(w, 'المحاسب'), ip: null, canApprove: true, canTransfer: true };
});
afterAll(async () => {
  await w.end();
});

/** A drawer of this test (the shared DB's «صندوق الاستقبال» may hold another run's shift). */
async function newDrawer(): Promise<number> {
  const a = await w.inTx((tx) => createAccount(tx, { code: `1102${String(Date.now() % 100000).padStart(5, '0')}${++n}`.slice(0, 12), nameAr: `صندوق ${tag()}`, parentId: k.drawers, treasuryKind: 'drawer' }, { userId: actor.userId }));
  return a.id;
}

const cashier = (userId: number, o: Partial<CashActor> = {}): CashActor => ({ userId, ip: null, canApprove: false, canTransfer: false, atPos: true, ...o });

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

const open = (u: number, drawer: number, float = 0, floatReason?: string) =>
  w.atPos((tx) => openShift(tx, { drawerId: drawer, openingFloat: float, floatReason }, { userId: u }, 'ar'));
const close = (u: number, id: number, counted: number, o: { reason?: string; handover?: number } = {}) =>
  w.atPos((tx) => closeShift(tx, id, { counted, varianceReason: o.reason, handover: o.handover }, { userId: u, canCloseOthers: false }, 'ar'));
const limitNow = async (): Promise<number> => (await w.inTenant(() => one<{ v: number }>(tdb(), sql`select expense_limit::float8 as v from acc_settings where id = 1`)))!.v;
const sessionOf = async (paymentId: number): Promise<number | null> =>
  (await w.inTenant(() => one<{ s: number | null }>(tdb(), sql`select session_id as s from payments where id = ${paymentId}`)))!.s;

describe('a shift at the reception', () => {
  it('the fixture: expected = counted; the next shift opens; the pending expense approved / rejected / returned — every account right', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    const me = cashier(u);
    const sh = await open(u, drawer, 0);
    expect(await entriesOf(w, 'cash_session', sh.id)).toEqual([]); // the float = the drawer's balance: nothing to post
    await w.atPos((tx) => createTransfer(tx, { kind: 'in', amount: 500 }, key(), me)); // the top-up is a document

    // receipts at the reception: 1,200 cash (the drawer), 100 vodafone cash (the wallet)
    const s = await studentOwing(1300);
    const p1 = await w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 1200, method: 'cash' }, null, { userId: u, ip: null }));
    const p2 = await w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'vodafone_cash' }, null, { userId: u, ip: null }));
    const sess = await w.inTenant(() => one<{ a: number | null; b: number | null }>(tdb(), sql`
      select (select session_id from payments where id = ${p1.paymentId}) as a, (select session_id from payments where id = ${p2.paymentId}) as b`));
    expect(sess).toEqual({ a: sh.id, b: null });

    const ex1 = await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_utilities, amount: 150, payee: 'شركة الكهرباء' }, key(), me));
    expect(ex1.state).toBe('posted');
    await w.atPos((tx) => createIncome(tx, { categoryId: k.misc_income_other, amount: 50, payer: 'تصوير مستندات' }, key(), me));
    await w.atPos((tx) => createTransfer(tx, { kind: 'out', amount: 400 }, key(), me));
    // over the limit (1,000 by default; 150 already auto-approved this shift): pending — its cash leaves now as an advance
    const limit = (await w.inTenant(() => one<{ v: number }>(tdb(), sql`select expense_limit::float8 as v from acc_settings where id = 1`)))!.v;
    const ex2 = await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_maintenance, amount: round2(limit - 100), payee: 'فني تكييف' }, key(), me));
    expect(ex2.state).toBe('pending');
    expect(lines((await entriesOf(w, 'expense', ex2.id))[0]!)).toEqual([
      { account: 'advances', debit: round2(limit - 100), credit: 0 }, { account: expect.any(String), debit: 0, credit: round2(limit - 100) },
    ]);
    expect(await balance(w, 'advances', { user: u })).toBe(round2(limit - 100));

    const cash = await w.inTenant(() => shiftCash(tdb() as TenantConn, sh.id));
    const expected = round2(500 + 1200 - 150 + 50 - 400 - (limit - 100));
    expect(cash).toMatchObject({ openingFloat: 0, cashIn: 500, receipts: 1200, expenses: 150, otherIncome: 50, cashOut: 400, pendingExpenses: round2(limit - 100), rejectedExpenses: 0, other: 0, expected });
    expect(await balance(w, drawer)).toBe(expected); // the drawer's ledger = the expected cash (pending included)

    // close short by 10 (a reason required)
    expect(await failure(close(u, sh.id, expected - 10))).toEqual({ status: 422, code: 'acc_variance_reason' });
    const rep = await close(u, sh.id, expected - 10, { reason: 'عملة ناقصة' });
    expect(rep.shift).toMatchObject({ state: 'closed', counted: expected - 10, expected, variance: -10 });
    expect(await balance(w, drawer)).toBe(expected - 10);

    // the NEXT shift on the same drawer opens with what it holds (no gap), then the approval: nothing moves in the drawer
    const sh2 = await open(u, drawer, expected - 10);
    expect(await entriesOf(w, 'cash_session', sh2.id)).toEqual([]);
    expect(await failure(w.inTx((tx) => approveExpense(tx, ex2.id, cashier(u, { canApprove: true }))))).toEqual({ status: 403, code: 'acc_self_approval' });
    await w.inTx((tx) => approveExpense(tx, ex2.id, boss));
    expect(net(await entriesOf(w, 'expense', ex2.id))).toEqual({ exp_maintenance: round2(limit - 100), [`${(await w.inTenant(() => one<{ c: string }>(tdb(), sql`select code as c from acc_accounts where id = ${drawer}`)))!.c}`]: -round2(limit - 100) });
    expect(await balance(w, drawer)).toBe(expected - 10);
    expect(await balance(w, 'advances', { user: u })).toBe(0);
    expect(await balance(w, 'cash_over_short', { user: u })).toBe(10);
    expect(await balance(w, 'cash_main', { session: sh.id })).toBe(-100); // 500 in, 400 out

    // shift 2: cash in, two more pending expenses; shift 3 opens; one rejected (stays an advance), one whose cash came back
    await w.atPos((tx) => createTransfer(tx, { kind: 'in', amount: 3000 }, key(), me));
    const ex3 = await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: round2(limit + 1) }, key(), me));
    const ex4 = await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: round2(limit + 2) }, key(), me));
    expect([ex3.state, ex4.state]).toEqual(['pending', 'pending']);
    const held = round2(expected - 10 + 3000 - (limit + 1) - (limit + 2));
    await close(u, sh2.id, held);
    const sh3 = await open(u, drawer, held);
    await w.inTx((tx) => voidCashDoc(tx, 'expense', ex3.id, { reason: 'غير معتمد' }, boss));
    // rejected: it stays the cashier's advance (with ex4, still pending)
    expect(await balance(w, 'advances', { user: u })).toBe(round2(limit + 1 + limit + 2));
    expect(await balance(w, drawer)).toBe(held);
    // the cash of ex4 came back to the desk: reversed into the shift open now (the voider is at the reception there)
    await w.atPos((tx) => voidCashDoc(tx, 'expense', ex4.id, { reason: 'رجعت النقدية', cashReturned: true }, cashier(u, { canApprove: true, atPos: true })));
    expect(await balance(w, drawer, { session: sh3.id })).toBe(round2(limit + 2));
    expect(await balance(w, drawer, { session: sh2.id })).toBe(round2(3000 - (limit + 1) - (limit + 2)));
    expect(await balance(w, 'advances', { user: u })).toBe(round2(limit + 1));
    await close(u, sh3.id, round2(held + limit + 2));
    await expectStudentReconciled(w, s);
    await expectLedgerBalanced(w);
  });

  it('a pending expense rejected while its shift is open: its cash stays out — closed at the count, variance 0, the cashier owes it (1107)', async (t) => {
    need(t);
    const limit = await limitNow();
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    const me = cashier(u);
    const sh = await open(u, drawer, 0);
    const top = round2(limit * 3);
    await w.atPos((tx) => createTransfer(tx, { kind: 'in', amount: top }, key(), me));
    const A = round2(limit + 5);
    const ex = await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: A, payee: 'سباك' }, key(), me));
    expect(ex.state).toBe('pending');
    // rejected in the same shift, the cash not back: it stays the cashier's advance and out of the drawer
    await w.inTx((tx) => voidCashDoc(tx, 'expense', ex.id, { reason: 'غير معتمد' }, boss));
    // one approved in the same shift: an expense like any other
    const B = 40;
    const ex2 = await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: B }, key(), me));
    if (ex2.state === 'pending') await w.inTx((tx) => approveExpense(tx, ex2.id, boss));
    // a posted one voided in the same shift: its cash came back
    const ex3 = await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: 7 }, key(), cashier(u, { canApprove: true })));
    await w.inTx((tx) => voidCashDoc(tx, 'expense', ex3.id, { reason: 'خطأ' }, boss));
    const counted = round2(top - A - B); // what the drawer physically holds
    expect(await w.inTenant(() => shiftCash(tdb() as TenantConn, sh.id))).toMatchObject({ expenses: B, pendingExpenses: 0, rejectedExpenses: A, expected: counted });
    const rep = await close(u, sh.id, counted);
    expect(rep.shift).toMatchObject({ expected: counted, variance: 0, pendingExpenses: 0 });
    expect(rep.cash).toMatchObject({ pendingExpenses: 0, rejectedExpenses: A });
    expect(await balance(w, 'advances', { user: u })).toBe(A);
    expect(await balance(w, 'cash_over_short', { user: u })).toBe(0);
    expect(net(await entriesOf(w, 'cash_session', sh.id))['cash_over_short']).toBeUndefined();
    expect(await balance(w, drawer)).toBe(counted);
  });

  it('the opening float: a gap is an over / short with its reason (5209), never a main-treasury transfer', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    expect(await failure(open(u, drawer, 200))).toEqual({ status: 422, code: 'acc_float_reason' });
    const sh = await open(u, drawer, 200, 'وُجد في الدرج');
    const e = net(await entriesOf(w, 'cash_session', sh.id));
    expect(e).toMatchObject({ cash_over_short: -200 });
    expect(e['cash_main']).toBeUndefined(); // never a main-treasury transfer
    await close(u, sh.id, 200, { handover: 150 });
    expect(await balance(w, drawer)).toBe(50);
    expect(await failure(open(u, drawer, 40))).toEqual({ status: 422, code: 'acc_float_reason' }); // 50 expected
    const sh2 = await open(u, drawer, 50);
    expect(await failure(open(u, drawer, 0))).toEqual({ status: 409, code: 'acc_shift_open' });
    await close(u, sh2.id, 50);
  });

  it('a receipt voided after its shift closed goes into the voider\'s open shift at the reception, else the main treasury', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    const s = await studentOwing(1000);
    const sh1 = await open(u, drawer, 0);
    const pa = await w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'cash' }, null, { userId: u, ip: null }));
    const pb = await w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 70, method: 'cash' }, null, { userId: u, ip: null }));
    await close(u, sh1.id, 170);
    const sh2 = await open(u, drawer, 170);
    // at the reception, the voider's open shift
    await w.atPos((tx) => voidPayment(tx, pa.paymentId, 'خطأ', { userId: u, ip: null }));
    const va = (await entriesOf(w, 'payment', pa.paymentId)).find((e) => e.purpose === 'void')!;
    const vaLines = await w.inTenant(() => one<{ s: number | null; a: number }>(tdb(), sql`
      select l.session_id as s, l.account_id as a from acc_lines l where l.entry_id = ${va.id} and l.credit > 0`));
    expect(vaLines).toEqual({ s: sh2.id, a: drawer });
    // in the back office, the method's treasury (the main one for cash): never the closed shift 1
    await w.inTx((tx) => voidPayment(tx, pb.paymentId, 'خطأ', { userId: boss.userId, ip: null }));
    const vb = (await entriesOf(w, 'payment', pb.paymentId)).find((e) => e.purpose === 'void')!;
    expect(lines(vb).find((l) => l.credit > 0)!.account).toBe('cash_main');
    expect(await balance(w, drawer, { session: sh1.id })).toBe(170);
    expect(await balance(w, drawer)).toBe(70);
    await close(u, sh2.id, 70);
    await expectStudentReconciled(w, s);
  });

  it('cash taken by a user with an open shift is that shift\'s on any screen; without one, the method\'s treasury (no 409 off the reception)', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const u = await makeUser(w, 'سكرتيرة');
    const s = await studentOwing(500);
    // no shift, back office: the main treasury
    const p0 = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 20, method: 'cash' }, null, { userId: u, ip: null }));
    expect(await sessionOf(p0.paymentId)).toBeNull();
    const sh = await open(u, drawer, 0);
    // the back office (no station header) while her shift is open: the cash is in her drawer
    const p1 = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 80, method: 'cash' }, null, { userId: u, ip: null }));
    expect(await sessionOf(p1.paymentId)).toBe(sh.id);
    expect(await balance(w, drawer, { session: sh.id })).toBe(80);
    // an approver with an open shift: a back-office expense without a treasury comes from their drawer
    const ap = await makeUser(w, 'محاسب');
    const d2 = await newDrawer();
    const sh2 = await open(ap, d2, 0);
    await w.atPos((tx) => createTransfer(tx, { kind: 'in', amount: 100 }, key(), cashier(ap)));
    const e = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 30 }, key(), { userId: ap, ip: null, canApprove: true, canTransfer: true }));
    const where = await w.inTenant(() => one<{ t: number; s: number | null }>(tdb(), sql`select treasury_id as t, session_id as s from acc_expenses where id = ${e.id}`));
    expect(where).toEqual({ t: d2, s: sh2.id });
    // her void in the back office of a receipt of her closed shift goes into her new shift
    await close(u, sh.id, 80);
    const sh3 = await open(u, drawer, 80);
    await w.inTx((tx) => voidPayment(tx, p1.paymentId, 'خطأ', { userId: u, ip: null }));
    expect(await balance(w, drawer, { session: sh3.id })).toBe(-80);
    await close(u, sh3.id, 0);
    await close(ap, sh2.id, 70);
    await expectStudentReconciled(w, s);
  });
});

describe('the cashier\'s rules', () => {
  it('own open drawer and today only; the daily cap; POS in / out sides; back office never on another user\'s open drawer', async (t) => {
    need(t);
    const limit = (await w.inTenant(() => one<{ v: number }>(tdb(), sql`select expense_limit::float8 as v from acc_settings where id = 1`)))!.v;
    const u = await makeUser(w, 'سكرتيرة');
    const me = cashier(u, { atPos: false });
    expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 10 }, key(), me)))).toMatchObject({ code: 'acc_no_shift' });
    const drawer = await newDrawer();
    const sh = await open(u, drawer, 0);
    await w.atPos((tx) => createTransfer(tx, { kind: 'in', amount: 2000 }, key(), cashier(u)));
    expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 10, treasuryId: k.cash_main }, key(), me)))).toMatchObject({ code: 'acc_own_drawer_only' });
    expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 10, date: addDays(today, -1) }, key(), me)))).toMatchObject({ code: 'acc_today_only' });
    // the daily cap: 0.6 × limit twice → the second one waits
    const a = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: round2(limit * 0.6) }, key(), me));
    const b = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: round2(limit * 0.6) }, key(), me));
    expect([a.state, b.state]).toEqual(['posted', 'pending']);
    // POS in / out: the main treasury; «جاري المالك» only for the owner or an approver
    expect(await failure(w.atPos((tx) => createTransfer(tx, { kind: 'out', amount: 1, toId: k.bank_main }, key(), cashier(u))))).toMatchObject({ code: 'acc_pos_side' });
    expect(await failure(w.atPos((tx) => createTransfer(tx, { kind: 'out', amount: 1, toId: k.owner_current }, key(), cashier(u))))).toEqual({ status: 403, code: 'acc_pos_owner_side' });
    await w.atPos((tx) => createTransfer(tx, { kind: 'out', amount: 1 }, key(), cashier(u)));
    await w.atPos((tx) => createTransfer(tx, { kind: 'out', amount: 1, toId: k.owner_current }, key(), cashier(u, { canApprove: true })));
    // the back office never touches a drawer another user's shift is counting
    expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 5, treasuryId: drawer }, key(), boss)))).toMatchObject({ code: 'acc_drawer_in_shift' });
    expect(await failure(w.inTx((tx) => createTransfer(tx, { kind: 'transfer', amount: 5, fromId: drawer, toId: k.cash_main }, key(), boss)))).toMatchObject({ code: 'acc_drawer_in_shift' });
    // an approver records any amount at once, back office, any treasury and date
    const big = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: round2(limit * 10), treasuryId: k.cash_main, date: addDays(today, -1) }, key(), boss));
    expect(big.state).toBe('posted');
    await w.inTx((tx) => voidCashDoc(tx, 'expense', b.id, { reason: 'إلغاء', cashReturned: true }, boss));
    const held = await balance(w, drawer);
    await close(u, sh.id, held);
  });

  it('«حد المصروفات اليومي لكل كاشير»: a running total per cashier per Cairo day — pending counted, across a reopened shift, one at a time', async (t) => {
    need(t);
    const limit = await limitNow();
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    const me = cashier(u);
    const sh = await open(u, drawer, 0);
    await w.atPos((tx) => createTransfer(tx, { kind: 'in', amount: round2(limit * 5) }, key(), me));
    expect((await w.inTenant(() => accOptions(tdb() as TenantConn, 'ar', { userId: u, canApprove: false }))).spentToday).toBe(0);
    // two at once, each under the limit, together over it: exactly one posts (the user's lock: the second waits for the
    // first to commit, then counts it — the first holds its transaction open a moment)
    const sixty = { categoryId: k.exp_supplies, amount: round2(limit * 0.6) };
    const first = w.atPos(async (tx) => {
      const r = await createExpense(tx, sixty, key(), me);
      await sleep(300);
      return r;
    });
    await sleep(80);
    const pair = await Promise.all([first, w.atPos((tx) => createExpense(tx, sixty, key(), me))]);
    expect(pair.map((x) => x.state).sort()).toEqual(['pending', 'posted']);
    expect((await w.inTenant(() => accOptions(tdb() as TenantConn, 'ar', { userId: u, canApprove: false }))).spentToday).toBe(round2(limit * 1.2));
    // the pending one counts: even a small one now waits
    expect((await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 1 }, key(), me))).state).toBe('pending');
    // a reopened shift the same day changes nothing
    const held = await balance(w, drawer);
    await close(u, sh.id, held);
    const sh2 = await open(u, drawer, held);
    expect((await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: 1 }, key(), me))).state).toBe('pending');
    // the posted one voided (its cash back) and the pending ones rejected with the cash back: the day starts over
    const posted = pair.find((x) => x.state === 'posted')!;
    await w.inTx((tx) => voidCashDoc(tx, 'expense', posted.id, { reason: 'خطأ' }, boss));
    const pend = await w.inTenant(() => one<{ ids: number[] }>(tdb(), sql`select array_agg(id) as ids from acc_expenses where created_by = ${u} and state = 'pending'`));
    for (const id of pend!.ids) await w.atPos((tx) => voidCashDoc(tx, 'expense', id, { reason: 'رجعت النقدية', cashReturned: true }, boss));
    expect((await w.inTenant(() => accOptions(tdb() as TenantConn, 'ar', { userId: u, canApprove: false }))).spentToday).toBe(0);
    expect((await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: round2(limit * 0.9) }, key(), me))).state).toBe('posted');
    // rejected with the cash kept: it still counts
    const kept = await w.atPos((tx) => createExpense(tx, { categoryId: k.exp_supplies, amount: round2(limit * 0.2) }, key(), me));
    expect(kept.state).toBe('pending');
    await w.inTx((tx) => voidCashDoc(tx, 'expense', kept.id, { reason: 'غير معتمد' }, boss));
    expect((await w.inTenant(() => accOptions(tdb() as TenantConn, 'ar', { userId: u, canApprove: false }))).spentToday).toBe(round2(limit * 1.1));
    // an approver has no limit
    expect((await w.inTenant(() => accOptions(tdb() as TenantConn, 'ar', { userId: boss.userId, canApprove: true }))).spentToday).toBe(0);
    await close(u, sh2.id, await balance(w, drawer));
  });

  it('the same key at once: one document, the other a replay; another body under it: 409', async (t) => {
    need(t);
    const k1 = key();
    const req = { categoryId: k.exp_supplies, amount: 7, treasuryId: k.cash_main };
    const [r1, r2] = await Promise.all([
      w.inTx((tx) => createExpense(tx, req, k1, boss)),
      w.inTx((tx) => createExpense(tx, req, k1, boss)),
    ]);
    expect(r1.id).toBe(r2.id);
    expect(await failure(w.inTx((tx) => createExpense(tx, { ...req, amount: 8 }, k1, boss)))).toMatchObject({ code: 'acc_idempotency_mismatch' });
  });
});

describe('races', () => {
  it('two cashiers opening one drawer at once: exactly one gets it', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const [a, b] = [await makeUser(w, 'أ'), await makeUser(w, 'ب')];
    const r = await Promise.allSettled([open(a, drawer, 0), open(b, drawer, 0)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const lost = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as { getResponse: () => { code: string } }).getResponse().code).toBe('acc_drawer_busy');
    const o = await w.inTenant(() => one<{ id: number; userId: number }>(tdb(), sql`select id, user_id as "userId" from cash_sessions where drawer_id = ${drawer} and state = 'open'`));
    await close(o!.userId, o!.id, 0);
  });

  it('a close racing a receipt: the receipt that holds the shift first is counted; one after the close is not in it', async (t) => {
    need(t);
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    const s = await studentOwing(1000);
    const sh = await open(u, drawer, 0);
    const pay = w.atPos(async (tx) => {
      const r = await collectPayment(tx, { studentId: s, amount: 100, method: 'cash' }, null, { userId: u, ip: null });
      await sleep(400);
      return r;
    });
    await sleep(100);
    const [p, c] = await Promise.all([pay, close(u, sh.id, 100)]);
    expect(c.shift).toMatchObject({ expected: 100, variance: 0 });
    expect((await w.inTenant(() => one<{ s: number }>(tdb(), sql`select session_id as s from payments where id = ${p.paymentId}`)))!.s).toBe(sh.id);

    const sh2 = await open(u, drawer, 100);
    const close2 = w.atPos(async (tx) => {
      const r = await closeShift(tx, sh2.id, { counted: 100 }, { userId: u, canCloseOthers: false }, 'ar');
      await sleep(400);
      return r;
    });
    await sleep(100);
    const pay2 = w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 50, method: 'cash' }, null, { userId: u, ip: null }));
    const [c2, p2] = await Promise.all([close2, pay2]);
    expect(c2.shift).toMatchObject({ expected: 100, variance: 0 });
    expect((await w.inTenant(() => one<{ s: number | null }>(tdb(), sql`select session_id as s from payments where id = ${p2.paymentId}`)))!.s).toBeNull();
    expect(lines((await entriesOf(w, 'payment', p2.paymentId))[0]!)[0]!.account).toBe('cash_main');
    await expectStudentReconciled(w, s);
  });
});

describe('manual journals', () => {
  it('balanced posts; unbalanced, a heading, a one-sided line, a control account or an open drawer refused; a reversal once', async (t) => {
    need(t);
    const j = await w.inTx((tx) => createJournal(tx, {
      date: today, memo: 'سحب المالك من الخزينة', lines: [{ accountId: k.owner_current, debit: 2000 }, { accountId: k.cash_main, credit: 2000 }],
    }, key(), { userId: actor.userId }, 'ar'));
    expect(j.kind).toBe('manual');
    expect(j.source.ref).toMatch(/^MJ-/);
    const bad = (ls: { accountId: number; debit?: number; credit?: number }[]) =>
      failure(w.inTx((tx) => createJournal(tx, { date: today, memo: 'خطأ', lines: ls }, key(), { userId: actor.userId }, 'ar')));
    expect(await bad([{ accountId: k.owner_current, debit: 10 }, { accountId: k.cash_main, credit: 9 }])).toMatchObject({ code: 'acc_journal_unbalanced' });
    expect(await bad([{ accountId: k.revenue, debit: 10 }, { accountId: k.cash_main, credit: 10 }])).toMatchObject({ code: 'acc_account_group' });
    expect(await bad([{ accountId: k.owner_current, debit: 10, credit: 10 }, { accountId: k.cash_main, credit: 0 }])).toMatchObject({ code: 'acc_journal_lines' });
    for (const c of [k.students_ar, k.student_credit, k.inventory, k.grni, k.ap_vendors, k.ap_teachers]) {
      expect(await bad([{ accountId: c, debit: 10 }, { accountId: k.cash_main, credit: 10 }])).toMatchObject({ code: 'acc_control_account' });
    }
    const drawer = await newDrawer();
    const u = await makeUser(w, 'كاشير');
    const sh = await open(u, drawer, 0);
    expect(await bad([{ accountId: drawer, debit: 10 }, { accountId: k.cash_main, credit: 10 }])).toMatchObject({ code: 'acc_control_account' });
    await close(u, sh.id, 0);
    const rev = await w.inTx((tx) => reverseJournal(tx, j.id, 'قيد خاطئ', { userId: actor.userId }, 'ar'));
    expect(rev.reversalOf).toBe(j.id);
    expect(await failure(w.inTx((tx) => reverseJournal(tx, j.id, 'مرة أخرى', { userId: actor.userId }, 'ar')))).toMatchObject({ code: 'acc_entry_reversed' });
    // the same key at once: one journal, both requests answer it
    const k2 = key();
    const body = { date: today, memo: 'قيد مكرر', lines: [{ accountId: k.owner_current, debit: 3 }, { accountId: k.cash_main, credit: 3 }] };
    const r = await Promise.all([0, 1].map(() => w.inTx((tx) => createJournal(tx, body, k2, { userId: actor.userId }, 'ar'))));
    expect(r[0]!.id).toBe(r[1]!.id);
    expect((await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from acc_journal_keys where key = ${k2}`)))!.n).toBe(1);
    // the key again with another body: 409, nothing posted
    expect(await failure(w.inTx((tx) => createJournal(tx, { ...body, lines: [{ accountId: k.owner_current, debit: 4 }, { accountId: k.cash_main, credit: 4 }] }, k2, { userId: actor.userId }, 'ar'))))
      .toEqual({ status: 409, code: 'acc_idempotency_mismatch' });
    expect((await w.inTx((tx) => createJournal(tx, body, k2, { userId: actor.userId }, 'ar'))).id).toBe(r[0]!.id);
    await expectLedgerBalanced(w);
  });
});
