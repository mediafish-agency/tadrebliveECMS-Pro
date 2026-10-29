/**
 * ACC-2 «الموردون وفواتيرهم» / «سداد الموردين» / «أعمار الديون» (docs/ACCOUNTING.md §16–§20) through the real services
 * (runInTx: the flusher posts), on the domain test DB (ECMS_DOMAIN_TEST_DB; vendors, drawers and users of their own):
 *   - a bill from goods receipts clears 2105 against 2101 — several receipts, a line received without a cost (the moving
 *     average), the price variance either way to 5104; a receipt billed twice / paid at receipt / another vendor's refused;
 *     the void reverses it and the receipts can be billed again; the Idempotency-Key replays it (another body: 409);
 *   - a bill on credit: Dr its lines' accounts / Cr 2101; the accounts and dates a bill refuses;
 *   - payments: oldest first by due date, partial, manual, the over-payment as the vendor's advance applied to the next
 *     bill, «تسوية الدفعات المقدمة», a payment's void reopens its bills, a bill's void returns its payments' parts;
 *     2101 per vendor = its open bills − its advances (the reconciliation's `ap_vendors` check);
 *   - a cashier pays from her open shift's drawer (today only, her own drawer, never «جاري المالك»): the shift's expected
 *     cash counts it, its void in the open shift brings it back, the close balances;
 *   - two payments on one bill at once: one after the other, never more than the bill; the same key at once: one payment;
 *   - aging on fixed dates (the buckets, AP and AR with the group / teacher / grade filters), the vendor's statement.
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, agingBucket, isDue, isOverdue, round2 } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import { installments } from '../../src/db/tenant.schema.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { registerFreeLinkGuards, registerInventoryHooks } from '../../src/inventory/items.hooks.js';
import { receiveGoods } from '../../src/inventory/stock-ops.js';
import { collectPayment } from '../../src/modules/billing/payments.js';
import { one, rows } from '../../src/modules/billing/sql.js';
import { createAccount } from '../../src/accounting/accounts.js';
import { createTransfer, type CashActor } from '../../src/accounting/cash-docs.js';
import { reconcile } from '../../src/accounting/reconcile.js';
import { apAging, arAging, balanceSheet } from '../../src/accounting/reports-acc2.js';
import { closeShift, openShift, shiftCash } from '../../src/accounting/shifts.js';
import {
  allocateVendor, createVendorBill, createVendorPayment, unbilledReceipts, vendorOpen, vendorPaymentDto, vendorStatement, vendorSummaries, voidVendorBill,
  voidVendorPayment,
} from '../../src/accounting/vendors.js';
import { actor, balance, entriesOf, expectLedgerBalanced, keys, makeGroup, makeStudent, makeUser, net, shared as w, tag, today } from './fixtures.js';

const need = (t: TestContext) => { if (!w.up) t.skip(); };
const engine = new EngineService();
let world: Awaited<ReturnType<typeof makeGroup>>;
let k: Awaited<ReturnType<typeof keys>>;
let n = 0;
const key = () => `acc2-v-${tag()}-${++n}`;
/** the accountant of these specs: chooses any treasury and date */
let boss: CashActor;

beforeAll(async () => {
  if (!w.up) return;
  registerDomainHooks();
  registerInventoryHooks();
  registerFreeLinkGuards();
  world = await makeGroup(w);
  k = await keys(w);
  boss = { userId: await makeUser(w, 'المحاسب'), ip: null, canApprove: true, canTransfer: true };
});
afterAll(async () => {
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

async function makeVendor(name = `مورد ${tag()}`, active = true): Promise<number> {
  return (await w.inTx((tx) => one<{ id: number }>(tx, sql`insert into inv_suppliers (name, active) values (${name}, ${active}) returning id`)))!.id;
}

async function makeItem(price = 60): Promise<number> {
  const r = await w.inTenant(() => engine.create('inv-item', {
    nameAr: `كتاب ${tag()}`, kind: 'book', price, barcode: null, freeForEnrolled: false, groupId: null, subjectId: null, gradeId: null, reorderLevel: 0, allowNegative: false,
  }));
  return r.id;
}

const receive = (supplierId: number | null, lines: { itemId: number; qty: number; unitCost?: number }[], o: { paidFromId?: number; date?: string } = {}) =>
  w.inTx((tx) => receiveGoods(tx, { supplierId, lines, paidFromId: o.paidFromId, receiptDate: o.date }, actor)).then((r) => r.receiptId);

const bill = (req: Parameters<typeof createVendorBill>[1], who: CashActor = boss, k2: string = key()) => w.inTx((tx) => createVendorBill(tx, req, k2, who));
const pay = (req: Parameters<typeof createVendorPayment>[1], who: CashActor = boss, k2: string = key()) => w.inTx((tx) => createVendorPayment(tx, req, k2, who));
const billState = (id: number) => w.inTenant(() => one<{ paid: number; state: string; amount: number }>(tdb(), sql`
  select paid_amount::float8 as paid, state, amount::float8 as amount from acc_vendor_bills where id = ${id}`));
const payState = (id: number) => w.inTenant(() => one<{ left: number; state: string }>(tdb(), sql`
  select unallocated_amount::float8 as left, state from acc_vendor_payments where id = ${id}`));
/** 2101 for one vendor, credit-normal (what the center owes) */
const owed = async (vendorId: number) => round2(-(await w.inTenant(() => one<{ v: number }>(tdb(), sql`
  select coalesce(sum(l.debit - l.credit), 0)::float8 as v from acc_lines l join acc_accounts a on a.id = l.account_id
  where a.system_key = 'ap_vendors' and l.party_type = 'vendor' and l.party_id = ${vendorId}`)))!.v);
/** the vendor's subledger: Σ open bills − Σ unallocated payments */
const subledger = async (vendorId: number) => round2((await w.inTenant(() => one<{ v: number }>(tdb(), sql`
  select (coalesce((select sum(amount - paid_amount) from acc_vendor_bills where vendor_id = ${vendorId} and state = 'posted'), 0)
    - coalesce((select sum(unallocated_amount) from acc_vendor_payments where vendor_id = ${vendorId} and state = 'posted'), 0))::float8 as v`)))!.v);
const expectVendorReconciled = async (vendorId: number) => {
  const o = await owed(vendorId);
  expect(o).toBe(await subledger(vendorId));
  return o;
};

describe('vendor bills', () => {
  it('from goods receipts: 2105 cleared against 2101, the difference to 5104; twice / paid / another vendor refused; void; billed again', async (t) => {
    need(t);
    const v = await makeVendor();
    const other = await makeVendor();
    const item = await makeItem();
    const g1 = await receive(v, [{ itemId: item, qty: 10, unitCost: 30 }]);
    const g2 = await receive(null, [{ itemId: item, qty: 5, unitCost: 20 }]); // received without a vendor: any vendor's bill may cover it
    expect(net(await entriesOf(w, 'inv_receipt', g1))).toEqual({ inventory: 300, grni: -300 });
    // the receipts this vendor may bill: its own and those without one (with their received value)
    const open = await w.inTenant(() => unbilledReceipts(tdb(), v));
    expect(open.filter((r) => [g1, g2].includes(r.id)).map((r) => [r.id, r.grni])).toEqual([[g1, 300], [g2, 100]]);

    const b1 = await bill({ vendorId: v, kind: 'receipt', receiptIds: [g1, g2], amount: 410, reference: 'INV-77' });
    const e1 = await entriesOf(w, 'vendor_bill', b1.id);
    expect(e1).toHaveLength(1);
    expect(net(e1)).toEqual({ grni: 400, price_variance: 10, ap_vendors: -410 });
    expect(e1[0]!.ref).toBe(b1.no);
    expect(b1.no).toMatch(/^VB-\d{4}-\d{6}$/);
    // 2105 of those receipts is cleared: their entries + the bill's net to zero
    const grniOf = async (ids: number[]) => round2((await Promise.all(ids.map((id) => entriesOf(w, 'inv_receipt', id)))).flat().reduce((s, e) => s + (net([e])['grni'] ?? 0), 0));
    expect(round2((await grniOf([g1, g2])) + (net(e1)['grni'] ?? 0))).toBe(0);
    expect(await expectVendorReconciled(v)).toBe(410);

    // a line received without a cost carries the moving average (here 300 + 100 over 15 = 26.67): no variance by default
    const g3 = await receive(v, [{ itemId: item, qty: 3 }]);
    const avg = (await w.inTenant(() => one<{ c: number }>(tdb(), sql`select unit_cost::float8 as c from inv_moves where receipt_id = ${g3}`)))!.c;
    const b2 = await bill({ vendorId: v, kind: 'receipt', receiptIds: [g3] });
    expect(net(await entriesOf(w, 'vendor_bill', b2.id))).toEqual({ grni: round2(3 * avg), ap_vendors: -round2(3 * avg) });
    // cheaper than received: the variance is a credit
    const g4 = await receive(v, [{ itemId: item, qty: 4, unitCost: 25 }]);
    const b4 = await bill({ vendorId: v, kind: 'receipt', receiptIds: [g4], amount: 95 });
    expect(net(await entriesOf(w, 'vendor_bill', b4.id))).toEqual({ grni: 100, price_variance: -5, ap_vendors: -95 });

    // refusals: billed already, paid when received, another vendor's, none chosen
    expect(await failure(bill({ vendorId: v, kind: 'receipt', receiptIds: [g1] }))).toEqual({ status: 409, code: 'acc_receipt_billed' });
    const paid = await receive(v, [{ itemId: item, qty: 1, unitCost: 30 }], { paidFromId: k.cash_main });
    expect(await failure(bill({ vendorId: v, kind: 'receipt', receiptIds: [paid] }))).toEqual({ status: 409, code: 'acc_receipt_paid' });
    const theirs = await receive(other, [{ itemId: item, qty: 1, unitCost: 30 }]);
    expect(await failure(bill({ vendorId: v, kind: 'receipt', receiptIds: [theirs] }))).toEqual({ status: 422, code: 'acc_receipt_vendor' });
    expect(await failure(bill({ vendorId: v, kind: 'receipt', receiptIds: [] }))).toEqual({ status: 422, code: 'acc_bill_receipts' });

    // the void: reversed today, the receipts billable again
    const vd = await w.inTx((tx) => voidVendorBill(tx, b1.id, 'فاتورة مكررة من المورد', boss));
    const after = await entriesOf(w, 'vendor_bill', b1.id);
    expect(after.map((e) => [e.purpose, e.date])).toEqual([['post', today], ['void', today]]);
    expect(after[1]!.reversalOf).toBe(after[0]!.id);
    expect(net(after)).toEqual({});
    expect(vd.state).toBe('void');
    expect(await failure(w.inTx((tx) => voidVendorBill(tx, b1.id, 'مرة أخرى', boss)))).toEqual({ status: 409, code: 'acc_doc_void' });
    const again = await bill({ vendorId: v, kind: 'receipt', receiptIds: [g1] });
    expect(net(await entriesOf(w, 'vendor_bill', again.id))).toEqual({ grni: 300, ap_vendors: -300 });
    await expectVendorReconciled(v);
    await expectLedgerBalanced(w);
  });

  it('a goods receipt paid at once with a line without a cost: 2105 cleared at its received value, the difference to 5104; the grni check holds (fix round 5)', async (t) => {
    need(t);
    const item = await makeItem();
    await receive(null, [{ itemId: item, qty: 10, unitCost: 30 }]);
    const g = await receive(null, [{ itemId: item, qty: 2 }, { itemId: item, qty: 1, unitCost: 33 }], { paidFromId: k.cash_main });
    const moves = await w.inTenant(() => rows<{ qty: number; c: number }>(tdb(), sql`select qty, unit_cost::float8 as c from inv_moves where receipt_id = ${g}`));
    const received = round2(moves.reduce((s, m) => s + round2(m.qty * m.c), 0));
    expect(received).toBeGreaterThan(33);
    // before the fix the payment cleared only the written cost (33): the no-cost line's value stayed in 2105 for good
    expect(net(await entriesOf(w, 'inv_receipt', g))).toEqual({ inventory: received, cash_main: -33, price_variance: round2(33 - received) });
    // the grni check finds nothing wrong with this receipt (center-wide it may list other suites' receipts: the shared DB)
    const r = await w.inTenant(() => reconcile(tdb()));
    expect(r.checks.find((c) => c.key === 'grni')!.details.map((d) => d.id)).not.toContain(g);
  });

  it('one live bill per vendor invoice number: a second is refused (whatever its case or spaces), another vendor\'s or after a void is fine (fix 8)', async (t) => {
    need(t);
    const v = await makeVendor();
    const other = await makeVendor();
    const line = [{ accountId: k.exp_supplies, amount: 40 }];
    const first = await bill({ vendorId: v, kind: 'expense', lines: line, reference: 'INV-900a' });
    expect(await failure(bill({ vendorId: v, kind: 'expense', lines: line, reference: '  inv-900A ' }))).toEqual({ status: 422, code: 'acc_vendor_ref_duplicate' });
    await bill({ vendorId: other, kind: 'expense', lines: line, reference: 'INV-900a' });
    await w.inTx((tx) => voidVendorBill(tx, first.id, 'سُجّلت بالخطأ', boss));
    await bill({ vendorId: v, kind: 'expense', lines: line, reference: 'INV-900a' });
  });

  it('the Idempotency-Key replays the bill (one number); another body under it is 409', async (t) => {
    need(t);
    const v = await makeVendor();
    const kk = key();
    const req = { vendorId: v, kind: 'expense' as const, lines: [{ accountId: k.exp_supplies, amount: 80 }] };
    const [a, b] = await Promise.all([bill(req, boss, kk), bill(req, boss, kk)]);
    expect(b.id).toBe(a.id);
    expect(b.no).toBe(a.no);
    expect(await failure(bill({ ...req, lines: [{ accountId: k.exp_supplies, amount: 81 }] }, boss, kk))).toEqual({ status: 409, code: 'acc_idempotency_mismatch' });
    expect(await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from acc_vendor_bills where vendor_id = ${v}`))).toEqual({ n: 1 });
  });

  it('on credit: Dr the lines\' accounts / Cr 2101; the accounts, vendors and dates a bill refuses', async (t) => {
    need(t);
    const v = await makeVendor();
    const asset = await w.inTx((tx) => createAccount(tx, { code: `12${String(Date.now() % 1e8).padStart(8, '0')}`.slice(0, 10), nameAr: `أجهزة ${tag()}`, parentId: k.fixed_assets }, { userId: boss.userId }));
    const b = await bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_rent, amount: 1000 }, { accountId: k.exp_utilities, amount: 250.5, memo: 'كهرباء أكتوبر' }, { accountId: asset.id, amount: 4000 }], dueDate: addDays(today, 30) });
    expect(net(await entriesOf(w, 'vendor_bill', b.id))).toEqual({ exp_rent: 1000, exp_utilities: 250.5, [asset.code]: 4000, ap_vendors: -5250.5 });
    expect(b.amount).toBe(5250.5);
    const refuse = (accountId: number) => failure(bill({ vendorId: v, kind: 'expense', lines: [{ accountId, amount: 10 }] }));
    expect(await refuse(k.cash_main)).toEqual({ status: 422, code: 'acc_bill_account' });
    expect(await refuse(k.misc_income_other)).toEqual({ status: 422, code: 'acc_bill_account' });
    expect(await refuse(k.students_ar)).toEqual({ status: 422, code: 'acc_bill_account' });
    expect(await refuse(k.expenses)).toEqual({ status: 422, code: 'acc_account_group' });
    expect(await failure(bill({ vendorId: v, kind: 'expense', lines: [] }))).toEqual({ status: 422, code: 'acc_bill_lines' });
    expect(await failure(bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_rent, amount: 5 }], date: addDays(today, 1) }))).toEqual({ status: 422, code: 'acc_date_future' });
    expect(await failure(bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_rent, amount: 5 }], dueDate: addDays(today, -1) }))).toEqual({ status: 422, code: 'acc_due_before_date' });
    const archived = await makeVendor(`مورد مؤرشف ${tag()}`, false);
    expect(await failure(bill({ vendorId: archived, kind: 'expense', lines: [{ accountId: k.exp_rent, amount: 5 }] }))).toEqual({ status: 422, code: 'acc_vendor_inactive' });
    expect(await failure(bill({ vendorId: 99_999_999, kind: 'expense', lines: [{ accountId: k.exp_rent, amount: 5 }] }))).toEqual({ status: 404, code: 'acc_vendor_not_found' });
    expect(await expectVendorReconciled(v)).toBe(5250.5);
  });
});

describe('vendor payments', () => {
  it('oldest first, partial, manual; the over-payment is an advance applied to the next bill; voids reopen; 2101 = bills − advances', async (t) => {
    need(t);
    const v = await makeVendor();
    const other = await makeVendor();
    const exp = (amount: number, date: string, dueDate = date) => bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount }], date, dueDate });
    const b1 = await exp(300, addDays(today, -20));
    const b2 = await exp(200, addDays(today, -5));
    const b3 = await exp(500, today, addDays(today, 10));
    const p1 = await pay({ vendorId: v, amount: 400, treasuryId: k.cash_main });
    expect(net(await entriesOf(w, 'vendor_payment', p1.id))).toEqual({ ap_vendors: 400, cash_main: -400 });
    expect(p1.no).toMatch(/^VP-\d{4}-\d{6}$/);
    expect([(await billState(b1.id))!.paid, (await billState(b2.id))!.paid, (await billState(b3.id))!.paid]).toEqual([300, 100, 0]);
    // manual: exactly as given
    const p2 = await pay({ vendorId: v, amount: 150, treasuryId: k.bank_main, allocations: [{ billId: b3.id, amount: 150 }] });
    expect((await billState(b3.id))!.paid).toBe(150);
    expect(net(await entriesOf(w, 'vendor_payment', p2.id))).toEqual({ ap_vendors: 150, bank_main: -150 });
    // more than every open bill: the rest is the vendor's advance
    const p3 = await pay({ vendorId: v, amount: 600, treasuryId: k.cash_main });
    expect((await payState(p3.id))!.left).toBe(150);
    expect(await expectVendorReconciled(v)).toBe(-150);
    const o = await w.inTenant(() => vendorOpen(tdb(), v));
    expect([o.balance, o.bills.length, o.advances.map((a) => a.unallocated)]).toEqual([-150, 0, [150]]);
    // the next bill takes the advance (default applyAdvances)
    const b4 = await exp(100, today);
    expect((await billState(b4.id))!.paid).toBe(100);
    expect((await payState(p3.id))!.left).toBe(50);
    // refusals of a manual allocation
    expect(await failure(pay({ vendorId: v, amount: 50, treasuryId: k.cash_main, allocations: [{ billId: b4.id, amount: 1 }] }))).toEqual({ status: 422, code: 'acc_allocation_bill' });
    const ob = await bill({ vendorId: other, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount: 70 }] });
    expect(await failure(pay({ vendorId: v, amount: 50, treasuryId: k.cash_main, allocations: [{ billId: ob.id, amount: 10 }] }))).toEqual({ status: 422, code: 'acc_allocation_bill' });
    expect(await failure(pay({ vendorId: other, amount: 50, treasuryId: k.cash_main, allocations: [{ billId: ob.id, amount: 71 }] }))).toEqual({ status: 422, code: 'acc_allocation_exceeds' });
    expect(await failure(pay({ vendorId: other, amount: 50, treasuryId: k.cash_main, allocations: [{ billId: ob.id, amount: 60 }] }))).toEqual({ status: 422, code: 'acc_allocation_total' });
    // a payment's void: its bills reopen, the reversal
    await w.inTx((tx) => voidVendorPayment(tx, p1.id, 'سداد مسجل بالخطأ', boss));
    expect([(await billState(b1.id))!.paid, (await billState(b2.id))!.paid]).toEqual([0, 100]);
    expect(net(await entriesOf(w, 'vendor_payment', p1.id))).toEqual({});
    expect(await expectVendorReconciled(v)).toBe(350); // bills 1,100 − payments 750
    // «تسوية الدفعات المقدمة»: p3's 50 to the oldest open bill
    expect(await w.inTx((tx) => allocateVendor(tx, v, boss))).toBe(50);
    expect((await billState(b1.id))!.paid).toBe(50);
    // a bill's void: what payments had paid of it goes to the other open bills, oldest payment and bill first (fix 7):
    // p2's 150 and 100 of p3's to b1 (open 250), 100 to b2; the rest (150) stays p3's advance
    await w.inTx((tx) => voidVendorBill(tx, b3.id, 'فاتورة خاطئة', boss));
    expect([(await payState(p2.id))!.left, (await payState(p3.id))!.left]).toEqual([0, 150]);
    expect([(await billState(b1.id))!.paid, (await billState(b2.id))!.paid]).toEqual([300, 200]);
    expect(await expectVendorReconciled(v)).toBe(-150); // bills 600 − payments 750: an advance of 150
    // the reconciliation's AP check holds center-wide
    const r = await w.inTenant(() => reconcile(tdb()));
    expect(r.checks.find((c) => c.key === 'ap_vendors')).toMatchObject({ ok: true, diff: 0, details: [] });
    await expectLedgerBalanced(w);
  });

  it('a cashier pays from her open shift\'s drawer: today only, her drawer, never «جاري المالك»; the shift counts it; its void brings it back', async (t) => {
    need(t);
    const v = await makeVendor();
    const drawer = (await w.inTx((tx) => createAccount(tx, { code: `1102${String(Date.now() % 100000).padStart(5, '0')}${++n}`.slice(0, 12), nameAr: `صندوق ${tag()}`, parentId: k.drawers, treasuryKind: 'drawer' }, { userId: actor.userId }))).id;
    const u = await makeUser(w, 'كاشير');
    const me: CashActor = { userId: u, ip: null, canApprove: false, canTransfer: false, atPos: true };
    const shift = await w.atPos((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: u }, 'ar'));
    await w.atPos((tx) => createTransfer(tx, { kind: 'in', amount: 500 }, key(), me));
    const b = await bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount: 300 }] });
    const p = await pay({ vendorId: v, amount: 120 }, me);
    const e = await entriesOf(w, 'vendor_payment', p.id);
    expect(e[0]!.lines.map((l) => l.account).sort()).toEqual(['ap_vendors', expect.stringMatching(/^1102/)].sort());
    expect(await w.inTenant(() => one<{ s: number }>(tdb(), sql`select session_id as s from acc_vendor_payments where id = ${p.id}`))).toEqual({ s: shift.id });
    let cash = await w.inTenant(() => shiftCash(tdb(), shift.id));
    expect([cash.vendorPayments, cash.expected]).toEqual([120, 380]);
    expect(await balance(w, drawer)).toBe(380);
    expect((await billState(b.id))!.paid).toBe(120);
    // the cashier's rules
    expect(await failure(pay({ vendorId: v, amount: 1, date: addDays(today, -1) }, me))).toEqual({ status: 422, code: 'acc_today_only' });
    expect(await failure(pay({ vendorId: v, amount: 1, treasuryId: k.cash_main }, me))).toEqual({ status: 403, code: 'acc_own_drawer_only' });
    expect(await failure(pay({ vendorId: v, amount: 1, treasuryId: k.owner_current }, me))).toEqual({ status: 403, code: 'acc_owner_side' });
    // the owner paid it himself: «جاري المالك» for an approver
    const byOwner = await pay({ vendorId: v, amount: 30, treasuryId: k.owner_current });
    expect(net(await entriesOf(w, 'vendor_payment', byOwner.id))).toEqual({ ap_vendors: 30, owner_current: -30 });
    // its void gives the money back to «جاري المالك»: the page says so (fix 8)
    expect((await w.inTenant(() => vendorPaymentDto(tdb(), byOwner.id, 'ar'))).ownerSide).toBe(true);
    expect((await w.inTenant(() => vendorPaymentDto(tdb(), p.id, 'ar'))).ownerSide).toBe(false);
    // the void while the shift is open: the cash back into the same drawer and shift
    await w.inTx((tx) => voidVendorPayment(tx, p.id, 'سُدّد مرتين', boss));
    cash = await w.inTenant(() => shiftCash(tdb(), shift.id));
    expect([cash.vendorPayments, cash.expected]).toEqual([0, 500]);
    const report = await w.atPos((tx) => closeShift(tx, shift.id, { counted: 500 }, { userId: u, canCloseOthers: false }, 'ar'));
    expect(report.shift.variance).toBe(0);
    expect(report.lines.filter((l) => l.kind === 'vendor_payment').map((l) => l.state)).toEqual(['void']);
    expect(await expectVendorReconciled(v)).toBe(270);
  });

  it('a void frees what payments had paid of a bill — at once to the vendor\'s other open bills, oldest first (fix 7)', async (t) => {
    need(t);
    const v = await makeVendor();
    const exp = (amount: number, date: string) => bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount }], date, dueDate: date });
    const b1 = await exp(100, addDays(today, -9));
    const p = await pay({ vendorId: v, amount: 100, treasuryId: k.cash_main });
    const b2 = await exp(60, addDays(today, -4));
    const b3 = await exp(80, addDays(today, -2));
    expect((await billState(b1.id))!.paid).toBe(100);
    await w.inTx((tx) => voidVendorBill(tx, b1.id, 'فاتورة مكررة', boss));
    // before: the 100 stayed an advance while b2 and b3 were open
    expect([(await billState(b2.id))!.paid, (await billState(b3.id))!.paid, (await payState(p.id))!.left]).toEqual([60, 40, 0]);
    expect(await expectVendorReconciled(v)).toBe(40);
  });

  it('due and overdue, one definition: due = due date ≤ today, overdue = due date < today (fix 7)', async (t) => {
    need(t);
    expect([isDue(today, today), isOverdue(today, today), isOverdue(addDays(today, -1), today), isDue(addDays(today, 1), today)]).toEqual([true, false, true, false]);
    const v = await makeVendor();
    await bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount: 50 }] });
    await bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount: 30 }], date: addDays(today, -1), dueDate: addDays(today, -1) });
    await bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount: 20 }], dueDate: addDays(today, 5) });
    const row = (await w.inTenant(() => vendorSummaries(tdb(), today))).find((x) => x.id === v)!;
    expect([row.openAmount, row.due, row.overdue]).toEqual([100, 80, 30]);
  });

  it('two payments on one bill at once: one after the other, never more than the bill; the same key at once: one payment', async (t) => {
    need(t);
    const v = await makeVendor();
    const b = await bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount: 100 }] });
    const [p1, p2] = await Promise.all([pay({ vendorId: v, amount: 70, treasuryId: k.cash_main }), pay({ vendorId: v, amount: 70, treasuryId: k.cash_main })]);
    expect((await billState(b.id))!.paid).toBe(100);
    const left = round2((await payState(p1.id))!.left + (await payState(p2.id))!.left);
    expect(left).toBe(40);
    const alloc = await w.inTenant(() => rows<{ a: number }>(tdb(), sql`select amount::float8 as a from acc_vendor_allocations where bill_id = ${b.id}`));
    expect(round2(alloc.reduce((s, x) => s + x.a, 0))).toBe(100);
    const kk = key();
    const [r1, r2] = await Promise.all([pay({ vendorId: v, amount: 5, treasuryId: k.cash_main }, boss, kk), pay({ vendorId: v, amount: 5, treasuryId: k.cash_main }, boss, kk)]);
    expect(r2.id).toBe(r1.id);
    expect(await expectVendorReconciled(v)).toBe(-45);
  });
});

describe('aging, statements, the balance sheet', () => {
  it('the buckets: not due, 0–30, 31–60, 61–90, over 90 days past due (fixed dates)', () => {
    expect(agingBucket('2026-03-10', '2026-03-01')).toBe('current');
    expect(agingBucket('2026-03-01', '2026-03-01')).toBe('d0_30');
    expect(agingBucket('2026-01-30', '2026-03-01')).toBe('d0_30'); // 30 days
    expect(agingBucket('2026-01-29', '2026-03-01')).toBe('d31_60'); // 31
    expect(agingBucket('2025-12-31', '2026-03-01')).toBe('d31_60'); // 60
    expect(agingBucket('2025-12-30', '2026-03-01')).toBe('d61_90'); // 61
    expect(agingBucket('2025-12-01', '2026-03-01')).toBe('d61_90'); // 90
    expect(agingBucket('2025-11-30', '2026-03-01')).toBe('d90'); // 91
  });

  it('AP aging: a vendor\'s open bills by days past due, its advance beside, Σ = 2101', async (t) => {
    need(t);
    const v = await makeVendor();
    const exp = (amount: number, due: string) => bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount }], date: due <= today ? due : today, dueDate: due });
    await exp(10, addDays(today, 5));
    await exp(20, addDays(today, -10));
    await exp(30, addDays(today, -45));
    await exp(40, addDays(today, -75));
    await exp(50, addDays(today, -120));
    const ap = await w.inTenant(() => apAging(tdb(), today));
    const row = ap.rows.find((r) => r.id === v)!;
    expect(row.buckets).toEqual({ current: 10, d0_30: 20, d31_60: 30, d61_90: 40, d90: 50 });
    expect([row.total, row.credit, row.net]).toEqual([150, 0, 150]);
    // a payment oldest first: the over-90 bill and 15 of the next
    await pay({ vendorId: v, amount: 65, treasuryId: k.cash_main });
    const ap2 = await w.inTenant(() => apAging(tdb(), today));
    expect(ap2.rows.find((r) => r.id === v)!.buckets).toEqual({ current: 10, d0_30: 20, d31_60: 30, d61_90: 25, d90: 0 });
    // the totals of the report = 2101 (no other writer of vendor documents on this database)
    expect(ap2.totals.net).toBe(ap2.ledger);
  });

  it('AR aging: a student\'s due charges by days past due, oldest paid first; the group / teacher / grade filters', async (t) => {
    need(t);
    const s = await makeStudent(w, world.gradeId);
    const charge = (amount: number, due: string, groupId: number | null = world.groupId) =>
      w.inTx((tx) => tx.insert(installments).values({ studentId: s, kind: 'monthly', dueDate: due, amount, groupId }));
    await charge(100, addDays(today, -3));
    await charge(200, addDays(today, -40));
    await charge(300, addDays(today, -70));
    await charge(400, addDays(today, -200));
    await charge(999, addDays(today, 20)); // not due: not a receivable yet
    // FIFO by due date: 400 + 50 of the 61–90 charge
    await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 450, method: 'cash' }, null, { userId: boss.userId, ip: null }));
    const ar = await w.inTenant(() => arAging(tdb(), today, {}, 'ar'));
    const row = ar.rows.find((r) => r.id === s)!;
    expect(ar.buckets).toEqual(['d0_30', 'd31_60', 'd61_90', 'd90']);
    expect(row.buckets).toEqual({ current: 0, d0_30: 100, d31_60: 200, d61_90: 250, d90: 0 });
    expect([row.total, row.credit, row.net]).toEqual([550, 0, 550]);
    // AR's own: 1105 for the student = its due
    expect(await balance(w, 'students_ar', { student: s })).toBe(550);
    // filters: the charge's group / the group's teacher include it; another grade excludes it
    expect((await w.inTenant(() => arAging(tdb(), today, { groupId: world.groupId }, 'ar'))).rows.find((r) => r.id === s)?.total).toBe(550);
    expect((await w.inTenant(() => arAging(tdb(), today, { teacherId: world.teacherId }, 'ar'))).rows.find((r) => r.id === s)?.total).toBe(550);
    const otherGrade = (await w.inTenant(() => one<{ id: number }>(tdb(), sql`select id from grades where id <> ${world.gradeId} order by id limit 1`)))!.id;
    expect((await w.inTenant(() => arAging(tdb(), today, { gradeId: otherGrade }, 'ar'))).rows.find((r) => r.id === s)).toBeUndefined();
    expect((await w.inTenant(() => arAging(tdb(), today, { gradeId: world.gradeId }, 'ar'))).rows.find((r) => r.id === s)?.total).toBe(550);
    // a charge of no group is left out by a group filter
    await charge(70, addDays(today, -1), null);
    expect((await w.inTenant(() => arAging(tdb(), today, { groupId: world.groupId }, 'ar'))).rows.find((r) => r.id === s)?.total).toBe(550);
    expect((await w.inTenant(() => arAging(tdb(), today, {}, 'ar'))).rows.find((r) => r.id === s)?.total).toBe(620);
  });

  it('the vendor\'s statement: opening, running, closing (credit-normal); the balance sheet balances', async (t) => {
    need(t);
    const v = await makeVendor();
    await bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount: 500 }], date: addDays(today, -40), dueDate: addDays(today, -40) });
    await bill({ vendorId: v, kind: 'expense', lines: [{ accountId: k.exp_supplies, amount: 300 }], date: addDays(today, -3) });
    await pay({ vendorId: v, amount: 200, treasuryId: k.cash_main, date: addDays(today, -2) });
    const st = await w.inTenant(() => vendorStatement(tdb(), v, { from: addDays(today, -10), to: today }));
    expect([st.opening, st.rows.map((r) => r.balance), st.closing, st.totalDebit, st.totalCredit]).toEqual([500, [800, 600], 600, 200, 300]);
    expect(st.bills.map((b) => b.open)).toEqual([300, 300]);
    expect(st.rows[0]!.source.link).toMatch(/^\/m\/vendor-bill\/\d+$/);
    const bs = await w.inTenant(() => balanceSheet(tdb(), today, addDays(today, -30), 'ar'));
    expect(bs.balanced).toBe(true);
    expect(bs.totals.assets).toBe(bs.totals.liabilitiesAndEquity);
    expect(bs.totals.compareAssets).toBe(bs.totals.compareLiabilitiesAndEquity);
  });
});
