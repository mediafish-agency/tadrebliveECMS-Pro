/**
 * ACC-2 on a database of its own (ECMS_ACC2_ISOLATED_DB, default `acc2_iso`: `scripts/dev-tenant-db.sh acc2_iso`;
 * skipped when it is not there) — the specs that change the center's settings (docs/ACCOUNTING.md §8, §18–§20):
 *   - «إقفال الفترة»: forward by acc:close to a day before today; every document the user dates in the locked period is
 *     refused (an expense, a vendor bill, a vendor payment, a manual journal, the opening wizard); automatic postings move to
 *     the first open day (a goods receipt paid from a treasury, a back-dated receipt); a void of an older document posts
 *     today; a posting that read the lock before it moved gets 422, never a 500; moving back / clearing is the owner's,
 *     with a reason; every change audited;
 *   - «الأرصدة الافتتاحية»: vendors become opening bills (3104 / 2101, paid later like any bill), the other accounts one
 *     entry against 3104; the accounts it refuses; the Idempotency-Key's replay;
 *   - «الميزانية» balances, its result rows = the income statement since the fiscal year's start and before it; the
 *     reconciliation's AP check over the whole center.
 */
import '../core/test-env.js';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, cairoToday, round2 } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { registerFreeLinkGuards, registerInventoryHooks } from '../../src/inventory/items.hooks.js';
import { receiveGoods } from '../../src/inventory/stock-ops.js';
import { collectPayment } from '../../src/modules/billing/payments.js';
import { one } from '../../src/modules/billing/sql.js';
import { createAccount } from '../../src/accounting/accounts.js';
import { createExpense, type CashActor } from '../../src/accounting/cash-docs.js';
import { createJournal } from '../../src/accounting/journals.js';
import { openingState, postOpening } from '../../src/accounting/opening.js';
import { periodLockState, queuedThrough, setPeriodLock } from '../../src/accounting/period.js';
import { postEntry, postingContext } from '../../src/accounting/post.js';
import { reconcile } from '../../src/accounting/reconcile.js';
import { incomeStatement } from '../../src/accounting/reports.js';
import { balanceSheet, fiscalYearStart } from '../../src/accounting/reports-acc2.js';
import { createVendorBill, createVendorPayment, voidVendorBill } from '../../src/accounting/vendors.js';
import { actor, drain, entriesOf, expectLedgerBalanced, keys, makeGroup, makeStudent, makeUser, net, openWorld, queued, setSettings, tag } from './fixtures.js';

const w = await openWorld(process.env['ECMS_ACC2_ISOLATED_DB'] ?? 'acc2_iso');
const need = (t: TestContext) => { if (!w.up) t.skip(); };
const engine = new EngineService();
const today = cairoToday();
let k: Awaited<ReturnType<typeof keys>>;
let world: Awaited<ReturnType<typeof makeGroup>>;
let boss: CashActor;
let n = 0;
const key = () => `acc2-iso-${tag()}-${++n}`;

beforeAll(async () => {
  if (!w.up) return;
  registerDomainHooks();
  registerInventoryHooks();
  registerFreeLinkGuards();
  await setSettings(w, { live: true, lockDate: null, requireShift: false });
  k = await keys(w);
  world = await makeGroup(w);
  boss = { userId: await makeUser(w, 'المحاسب'), ip: null, canApprove: true, canTransfer: true };
});
afterAll(async () => {
  if (w.up) await setSettings(w, { lockDate: null });
  await w.end();
});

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

const makeVendor = async () => (await w.inTx((tx) => one<{ id: number }>(tx, sql`insert into inv_suppliers (name) values (${`مورد ${tag()}`}) returning id`)))!.id;
const expenseBill = (vendorId: number, amount: number, date?: string) =>
  w.inTx((tx) => createVendorBill(tx, { vendorId, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount }], date }, key(), boss));

describe('«إقفال الفترة»', () => {
  it('forward by acc:close; dated documents refused, automatic postings moved; back only by the owner with a reason; audited', async (t) => {
    need(t);
    const L = addDays(today, -10);
    const admin = { userId: boss.userId!, ip: null, canLock: true, isOwner: false };
    const owner = { userId: boss.userId!, ip: null, canLock: true, isOwner: true };
    const v = await makeVendor();
    const older = await expenseBill(v, 90, addDays(L, -2)); // before the lock
    expect(await failure(w.inTx((tx) => setPeriodLock(tx, { lockDate: today }, admin)))).toEqual({ status: 422, code: 'acc_lock_future' });
    expect(await failure(w.inTx((tx) => setPeriodLock(tx, { lockDate: L }, { ...admin, canLock: false })))).toMatchObject({ status: 403 });
    expect(await w.inTx((tx) => setPeriodLock(tx, { lockDate: L }, admin))).toBe(L);

    // documents the user dates: refused in the locked period, fine after it
    const locked = { status: 422, code: 'acc_period_locked' };
    expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: 5, date: L }, key(), boss)))).toEqual(locked);
    const ok = await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: 5, date: addDays(L, 1) }, key(), boss));
    expect((await entriesOf(w, 'expense', ok.id))[0]!.date).toBe(addDays(L, 1));
    expect(await failure(expenseBill(v, 10, addDays(L, -5)))).toEqual(locked);
    expect(await failure(w.inTx((tx) => createVendorPayment(tx, { vendorId: v, amount: 1, treasuryId: k.cash_main, date: L }, key(), boss)))).toEqual(locked);
    expect(await failure(w.inTx((tx) => createJournal(tx, { date: L, memo: 'قيد في فترة مغلقة', lines: [{ accountId: k.owner_current, debit: 1 }, { accountId: k.cash_main, credit: 1 }] }, key(), actor, 'ar')))).toEqual(locked);
    expect(await failure(w.inTx((tx) => postOpening(tx, { date: L, lines: [{ accountId: k.capital, credit: 1 }] }, key(), actor)))).toEqual(locked);

    // automatic postings dated in it move to the first open day (L + 1)
    const item = (await w.inTenant(() => engine.create('inv-item', {
      nameAr: `كتاب ${tag()}`, kind: 'book', price: 10, barcode: null, freeForEnrolled: false, groupId: null, subjectId: null, gradeId: null, reorderLevel: 0, allowNegative: false,
    }))).id;
    const g = await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 2, unitCost: 10 }], paidFromId: k.cash_main, receiptDate: addDays(L, -5) }, actor));
    expect((await entriesOf(w, 'inv_receipt', g.receiptId)).find((e) => e.purpose === 'paid')!.date).toBe(addDays(L, 1));
    const s = await makeStudent(w, world.gradeId);
    const p = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 40, method: 'cash', paymentDate: addDays(L, -3) }, null, { userId: boss.userId, ip: null }));
    expect((await entriesOf(w, 'payment', p.paymentId))[0]!.date).toBe(addDays(L, 1));
    // a void of an older document: its reversal today, the original untouched
    await w.inTx((tx) => voidVendorBill(tx, older.id, 'إلغاء بعد الإقفال', boss));
    expect((await entriesOf(w, 'vendor_bill', older.id)).map((e) => [e.purpose, e.date])).toEqual([['post', addDays(L, -2)], ['void', today]]);
    // a posting that read the lock before it moved: 422 (the trigger's refusal mapped), never a raw 500
    const stale = { ...(await w.inTenant(() => postingContext(tdb()))), lockDate: null };
    expect(await failure(w.inTx((tx) => postEntry(tx, stale, {
      date: L, kind: 'manual', source: { type: 'manual', id: 9_000_000 + n, purpose: 'post' }, dating: 'clamp',
      lines: [{ account: k.owner_current, amount: 1 }, { account: k.cash_main, amount: -1 }],
    })))).toEqual(locked);

    // back: the owner only, with a reason
    const back = addDays(L, -3);
    expect(await failure(w.inTx((tx) => setPeriodLock(tx, { lockDate: back }, admin)))).toEqual({ status: 403, code: 'acc_unlock_owner' });
    expect(await failure(w.inTx((tx) => setPeriodLock(tx, { lockDate: back }, owner)))).toEqual({ status: 422, code: 'acc_unlock_reason' });
    expect(await w.inTx((tx) => setPeriodLock(tx, { lockDate: back, reason: 'تصحيح فاتورة مورد' }, owner))).toBe(back);
    expect(await failure(w.inTx((tx) => setPeriodLock(tx, { lockDate: null }, admin)))).toEqual({ status: 403, code: 'acc_unlock_owner' });
    const st = await w.inTenant(() => periodLockState(tdb(), L, { canLock: true, canUnlock: true }));
    expect(st.lockDate).toBe(back);
    expect(st.history.slice(0, 2).map((h) => [h.action, h.from, h.to, h.reason])).toEqual([['unlock', L, back, 'تصحيح فاتورة مورد'], ['lock', null, L, null]]);
    expect(await w.inTx((tx) => setPeriodLock(tx, { lockDate: null, reason: 'نهاية الاختبار' }, owner))).toBeNull();
    await expectLedgerBalanced(w);
  });
});

describe('«إقفال الفترة» and the history (fix round 1)', () => {
  it('a forward lock waits for the history: refused while not live and while postings dated in the period are queued; drained, they keep their own dates', async (t) => {
    need(t);
    const L = addDays(today, -8);
    const admin = { userId: boss.userId!, ip: null, canLock: true, isOwner: false };
    const s = await makeStudent(w, world.gradeId);
    await setSettings(w, { live: false });
    try {
      // a receipt back-dated into the period while the center is not live: queued as history
      const p = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 70, method: 'cash', paymentDate: addDays(L, -3) }, null, { userId: boss.userId, ip: null }));
      expect(await queued(w, 'payment', [p.paymentId])).toBe(1);
      expect(await failure(w.inTx((tx) => setPeriodLock(tx, { lockDate: L }, admin)))).toEqual({ status: 422, code: 'acc_not_live' });
      // live, but the receipt still queued: a lock would push its date past L
      await setSettings(w, { live: true });
      expect(await w.inTenant(() => queuedThrough(tdb(), L))).toBeGreaterThanOrEqual(1);
      expect(await w.inTenant(() => queuedThrough(tdb(), addDays(L, -10)))).toBe(0);
      expect((await w.inTenant(() => periodLockState(tdb(), L, { canLock: true, canUnlock: false }))).checks).toMatchObject({ live: true, queuedInPeriod: 1 });
      expect(await failure(w.inTx((tx) => setPeriodLock(tx, { lockDate: L }, admin)))).toEqual({ status: 409, code: 'acc_lock_queue_pending' });
      // drained: it posts on its own date, then the lock goes through
      await drain(w);
      expect((await entriesOf(w, 'payment', p.paymentId))[0]!.date).toBe(addDays(L, -3));
      expect(await w.inTx((tx) => setPeriodLock(tx, { lockDate: L }, admin))).toBe(L);
    } finally {
      await setSettings(w, { live: true, lockDate: null });
    }
  });
});

describe('«إقفال الفترة» against postings in flight (fix round 4)', () => {
  /** this run's source ids (the journal is append-only: a rerun must not meet the last run's keys) */
  const RUN_ID = Date.now() % 100_000_000;
  /** A raw transaction holding an entry dated `date` (not committed): what a document's transaction is in the middle of. */
  async function entryInFlight(date: string, n: number): Promise<pg.Client> {
    const c = new pg.Client({
      host: process.env['DB_HOST'], port: Number(process.env['DB_PORT']), user: process.env['DB_USER'], password: process.env['DB_PASSWORD'],
      database: `ecms_t_${process.env['ECMS_ACC2_ISOLATED_DB'] ?? 'acc2_iso'}`,
    });
    await c.connect();
    await c.query('begin');
    const e = (await c.query(`insert into acc_entries (entry_date, kind, source_type, source_id, purpose, total) values ($1, 'manual', 'test_inflight', $2, 'post', 1) returning id`,
      [date, RUN_ID * 10 + n])).rows[0] as { id: number };
    await c.query(`insert into acc_lines (entry_id, account_id, entry_date, debit) values ($1, $2, $3, 1)`, [e.id, k.cash_main, date]);
    await c.query(`insert into acc_lines (entry_id, account_id, entry_date, credit) values ($1, $2, $3, 1)`, [e.id, k.owner_current, date]);
    return c;
  }

  it('a forward lock waits for a transaction writing an entry in the period: it commits first; after the lock, the same is refused; a long wait is 409 acc_lock_busy', async (t) => {
    need(t);
    const L = addDays(today, -6);
    const admin = { userId: boss.userId!, ip: null, canLock: true, isOwner: false };
    const a = await entryInFlight(addDays(L, -1), 1);
    try {
      let settled = false;
      const locking = w.inTx((tx) => setPeriodLock(tx, { lockDate: L }, admin)).finally(() => { settled = true; });
      await new Promise((r) => setTimeout(r, 500));
      // the lock waits for the posting's transaction (before the fix it committed at once: the entry then landed inside it)
      expect(settled).toBe(false);
      await a.query('commit');
      expect(await locking).toBe(L);
    } finally {
      await a.end().catch(() => undefined);
    }
    // after the lock, a posting dated in the period is refused by the trigger
    const late = await entryInFlight(addDays(L, -1), 2).then(async (c) => { await c.query('commit'); await c.end(); return 'committed'; },
      (e: { code?: string }) => e.code);
    expect(late).toBe('23514');
    // a posting that holds its transaction open: the lock gives up after its timeout — 409, try again
    const b = await entryInFlight(addDays(L, 2), 3);
    try {
      expect(await failure(w.inTx((tx) => setPeriodLock(tx, { lockDate: addDays(L, 3) }, admin, { lockTimeoutMs: 300 })))).toEqual({ status: 409, code: 'acc_lock_busy' });
    } finally {
      await b.query('rollback').catch(() => undefined);
      await b.end().catch(() => undefined);
      await setSettings(w, { lockDate: null });
    }
  });
});

describe('«الأرصدة الافتتاحية»', () => {
  it('vendors as opening bills, the other accounts one entry against 3104; refusals; the replay', async (t) => {
    need(t);
    const fa = await w.inTx((tx) => createAccount(tx, { code: `12${String(Date.now() % 1e7).padStart(7, '0')}`, nameAr: `أجهزة ${tag()}`, parentId: k.fixed_assets }, { userId: actor.userId }));
    const v1 = await makeVendor();
    const v2 = await makeVendor();
    const date = addDays(today, -1);
    const kk = key();
    const req = {
      date, memo: 'أرصدة بداية الحسابات',
      vendors: [{ vendorId: v1, amount: 1500, dueDate: addDays(today, 15), reference: 'رصيد سابق' }, { vendorId: v2, amount: 700 }],
      lines: [{ accountId: fa.id, debit: 20000 }, { accountId: k.accrued_expenses, credit: 3000 }, { accountId: k.capital, credit: 10000 }],
    };
    const r = await w.inTx((tx) => postOpening(tx, req, kk, actor));
    expect(net(await entriesOf(w, 'opening', r.id))).toEqual({ [fa.code]: 20000, accrued_expenses: -3000, capital: -10000, opening_balances: -7000 });
    expect(r.bills.map((b) => b.amount)).toEqual([1500, 700]);
    for (const b of r.bills) {
      expect(net(await entriesOf(w, 'vendor_bill', b.id))).toEqual({ opening_balances: b.amount, ap_vendors: -b.amount });
    }
    const due = await w.inTenant(() => one<{ kind: string; due: string }>(tdb(), sql`select kind, due_date as due from acc_vendor_bills where id = ${r.bills[0]!.id}`));
    expect(due).toEqual({ kind: 'opening', due: addDays(today, 15) });
    // the replay: the same run, nothing new; another body: 409
    const before = await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from acc_entries`));
    expect(await w.inTx((tx) => postOpening(tx, req, kk, actor))).toEqual(r);
    expect(await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from acc_entries`))).toEqual(before);
    expect(await failure(w.inTx((tx) => postOpening(tx, { ...req, memo: 'أخرى' }, kk, actor)))).toEqual({ status: 409, code: 'acc_idempotency_mismatch' });
    // what it refuses
    const refuse = (accountId: number) => failure(w.inTx((tx) => postOpening(tx, { date, lines: [{ accountId, debit: 5 }] }, key(), actor)));
    for (const a of [k.cash_main, k.students_ar, k.inventory, k.grni, k.ap_vendors, k.opening_balances, k.exp_rent, k.assets]) {
      expect(await refuse(a), String(a)).toEqual({ status: 422, code: 'acc_opening_account' });
    }
    expect(await failure(w.inTx((tx) => postOpening(tx, { date }, key(), actor)))).toEqual({ status: 422, code: 'acc_opening_empty' });
    expect(await failure(w.inTx((tx) => postOpening(tx, { date, lines: [{ accountId: k.capital, debit: 1, credit: 1 }] }, key(), actor)))).toEqual({ status: 422, code: 'acc_journal_lines' });
    // the opening bill is paid like any bill
    await w.inTx((tx) => createVendorPayment(tx, { vendorId: v1, amount: 1500, treasuryId: k.cash_main }, key(), boss));
    expect(await w.inTenant(() => one<{ paid: number }>(tdb(), sql`select paid_amount::float8 as paid from acc_vendor_bills where id = ${r.bills[0]!.id}`))).toEqual({ paid: 1500 });
    const state = await w.inTenant(() => openingState(tdb(), 'ar'));
    expect(state.runs[0]).toMatchObject({ id: r.id, bills: 2, entryId: r.entryId, total: 20000 + 2200 }); // the entry's total (its debits) + the bills
    expect(state.accounts.map((a) => a.id)).toContain(fa.id);
    expect(state.accounts.map((a) => a.id)).not.toContain(k.cash_main);
  });
});

describe('«الأرصدة الافتتاحية» and goods received not billed (fix round 2)', () => {
  it('a vendor with goods receipts on account not billed up to the opening date: its balance is refused (listed) until they are billed — 2101 never owes them twice', async (t) => {
    need(t);
    const v = await makeVendor();
    const item = (await w.inTenant(() => engine.create('inv-item', {
      nameAr: `كتاب ${tag()}`, kind: 'book', price: 80, barcode: null, freeForEnrolled: false, groupId: null, subjectId: null, gradeId: null, reorderLevel: 0, allowNegative: false,
    }))).id;
    const date = addDays(today, -1);
    const g = await w.inTx((tx) => receiveGoods(tx, { supplierId: v, lines: [{ itemId: item, qty: 10, unitCost: 50 }], receiptDate: addDays(date, -2) }, actor));
    // the vendor's statement says 500: entered as an opening balance while the receipt sits in 2105 → refused, listed
    const refused = await w.inTx((tx) => postOpening(tx, { date, vendors: [{ vendorId: v, amount: 500 }] }, key(), actor)).then(() => null, (e) => e as { getStatus: () => number; getResponse: () => { code: string; details: { receipts: { id: number }[] } } });
    expect([refused?.getStatus(), refused?.getResponse().code]).toEqual([422, 'acc_opening_unbilled_receipts']);
    expect(refused?.getResponse().details.receipts.map((r) => r.id)).toEqual([g.receiptId]);
    expect((await w.inTenant(() => openingState(tdb(), 'ar'))).vendors.find((x) => x.id === v)?.unbilled.map((r) => r.id)).toEqual([g.receiptId]);
    // billed first (§16.4), then the statement less the bill: 2101 = the statement, once
    await w.inTx((tx) => createVendorBill(tx, { vendorId: v, kind: 'receipt', receiptIds: [g.receiptId] }, key(), boss));
    await w.inTx((tx) => postOpening(tx, { date, vendors: [{ vendorId: v, amount: 300 }] }, key(), actor));
    const owed = await w.inTenant(() => one<{ v: number }>(tdb(), sql`
      select coalesce(sum(l.credit - l.debit), 0)::float8 as v from acc_lines l join acc_accounts a on a.id = l.account_id
      where a.system_key = 'ap_vendors' and l.party_type = 'vendor' and l.party_id = ${v}`));
    expect(owed!.v).toBe(800);
    // a receipt dated after the opening date does not hold the balance back
    const v2 = await makeVendor();
    await w.inTx((tx) => receiveGoods(tx, { supplierId: v2, lines: [{ itemId: item, qty: 1, unitCost: 50 }] }, actor));
    await w.inTx((tx) => postOpening(tx, { date, vendors: [{ vendorId: v2, amount: 120 }] }, key(), actor));
  });
});

describe('«الميزانية» and the reconciliation', () => {
  it('balances; this year\'s result = the income statement since the fiscal year\'s start; a bill moves liabilities and the result', async (t) => {
    need(t);
    const bs = await w.inTenant(() => balanceSheet(tdb(), today, addDays(today, -60), 'ar'));
    expect(bs.balanced).toBe(true);
    const fy = fiscalYearStart(today);
    expect(bs.fiscalYearStart).toBe(fy);
    const is = await w.inTenant(() => incomeStatement(tdb(), { from: fy, to: today }, 'ar'));
    expect(bs.equity.find((r) => r.key === 'result_year')!.amount).toBe(is.totals.net);
    const v = await makeVendor();
    await expenseBill(v, 100);
    const bs2 = await w.inTenant(() => balanceSheet(tdb(), today, null, 'ar'));
    expect(bs2.balanced).toBe(true);
    expect(round2(bs2.totals.liabilities - bs.totals.liabilities)).toBe(100);
    expect(round2(bs2.equity.find((r) => r.key === 'result_year')!.amount - bs.equity.find((r) => r.key === 'result_year')!.amount)).toBe(-100);
    expect(bs2.totals.assets).toBe(bs.totals.assets);
    const r = await w.inTenant(() => reconcile(tdb()));
    expect(r.checks.find((c) => c.key === 'ap_vendors')).toMatchObject({ ok: true, diff: 0 });
    // 2105 on a database only these specs write: every goods receipt as it should be (fix round 5)
    expect(r.checks.find((c) => c.key === 'grni')).toMatchObject({ ok: true, diff: 0, details: [] });
    await expectLedgerBalanced(w);
  });
});
