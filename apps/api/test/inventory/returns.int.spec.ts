/**
 * Returns, walk-in sales and the cashier's day (docs/INVENTORY.md D5 / D9; sales.ts returnOrder, summary.ts):
 * - a student's return restocks, cancels / reduces the book charge (its money becomes credit), voids a free copy's
 *   grant; «استرداد» then pays the credit out; the book charges are never «استرداد» candidates (D5);
 * - a damaged copy: recorded back and written off (on hand unchanged, both moves kept);
 * - a walk-in sale WS-… and its return (a negative WS row, payment:refund) — outside every student balance;
 * - «ملخص اليوم» counts the walk-in sales and the cash paid back, and the free copies handed over;
 * - the portal «كتبي»: names, quantities, the status; prices only with showMoney; nothing forbidden (the leak check).
 */
import '../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { forbiddenPortalKeys } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import { studentBalance } from '../../src/modules/billing/ledger.js';
import { previewRefund, refundStudent } from '../../src/modules/billing/refunds.js';
import { one, rows } from '../../src/modules/billing/sql.js';
import { cashierSummary } from '../../src/modules/pos/summary.js';
import { portalBooks } from '../../src/inventory/reads.js';
import { checkout, returnOrder } from '../../src/inventory/sales.js';
import { expectLedgerBalanced, makeStudent, makeWorld, pool } from '../domain/billing-fixes/world.js';
import {
  actor, bookCharges, dbUp, enroll, expectStockBalanced, failure, inTenant, inTx, line, makeItem, newKey, receive, registerHooks, sell, stockOf,
} from './fixtures.js';

beforeAll(() => registerHooks());
afterAll(() => pool.end());

const REASON = 'الطالب أعاد الكتاب';
const credit = async (s: number) => (await inTenant(() => studentBalance(tdb(), s))).credit;
const lineIds = (orderId: number) => inTenant(() => rows<{ id: number; itemId: number; free: boolean }>(tdb(), sql`
  select id, item_id as "itemId", free from inv_order_lines where order_id = ${orderId} order by id`));
const giveBack = (orderId: number, lines: { lineId: number; qty: number }[], o: { restock?: boolean; refund?: boolean } = {}) =>
  inTx((tx) => returnOrder(tx, orderId, { lines, restock: o.restock ?? true, reason: REASON }, newKey(), actor, { collect: false, refund: o.refund ?? true }));

describe.skipIf(!dbUp)('a student\'s return (D5)', () => {
  it('return → credit → «استرداد»; partial then full; the book charge is never a refund candidate', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const item = await makeItem({ price: 60 });
    await receive(item.id, 5);
    const r = await sell({ studentId: s, lines: [line(item.id, 3)], method: 'cash', expectedTotal: 180 });
    const [c] = await bookCharges(r.orderId);
    const creditBefore = await credit(s);

    // D5: «استرداد» never offers the book charge
    const preview = await inTenant(() => previewRefund({ studentId: s }, actor));
    expect(preview.candidates.map((x) => x.id)).not.toContain(c!.installmentId);
    expect(await failure(inTx((tx) => refundStudent(tx, { studentId: s, chargeIds: [c!.installmentId], amount: 60, method: 'cash', reason: REASON }, null, actor))))
      .toMatchObject({ status: 422, code: 'refund_charge_not_eligible' });

    const [l] = await lineIds(r.orderId);
    const part = await giveBack(r.orderId, [{ lineId: l!.id, qty: 1 }]);
    expect(part).toMatchObject({ status: 'delivered', released: 60 });
    expect(await credit(s)).toBe(creditBefore + 60);
    expect((await bookCharges(r.orderId))[0]).toMatchObject({ amount: 120, paidAmount: 120, state: 'paid' });
    expect((await stockOf(item.id)).onHand).toBe(3);

    // the credit is paid out by «استرداد»
    const rf = await inTx((tx) => refundStudent(tx, { studentId: s, amount: 60, method: 'cash', reason: REASON }, newKey(), actor));
    expect(rf.amount).toBe(60);
    expect(await credit(s)).toBe(creditBefore);

    const full = await giveBack(r.orderId, [{ lineId: l!.id, qty: 2 }]);
    expect(full).toMatchObject({ status: 'returned', released: 120 });
    expect((await bookCharges(r.orderId))[0]).toMatchObject({ paidAmount: 0, state: 'cancelled', note: 'book return' });
    expect(await failure(giveBack(r.orderId, [{ lineId: l!.id, qty: 1 }]))).toMatchObject({ status: 409, code: 'inv_order_state' });
    expect((await stockOf(item.id)).onHand).toBe(5);
    await expectLedgerBalanced([s]);
    await expectStockBalanced([item.id]);
  });

  it('a free copy\'s return voids its grant (a new one can be given); a damaged copy is written off; more than delivered is 422', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const free = await makeItem({ freeForEnrolled: true, groupId: w.groupId });
    await receive(free.id, 3);
    const r = await sell({ studentId: s, lines: [line(free.id, 1, true)], expectedTotal: 0 });
    const [l] = await lineIds(r.orderId);
    expect(await failure(giveBack(r.orderId, [{ lineId: l!.id, qty: 2 }]))).toMatchObject({ status: 422, code: 'inv_return_qty' });
    const back = await giveBack(r.orderId, [{ lineId: l!.id, qty: 1 }], { restock: false });
    expect(back).toMatchObject({ status: 'returned', released: 0 });
    // written off: the copy came back and left again
    expect((await stockOf(free.id)).onHand).toBe(2);
    const kinds = await inTenant(() => rows<{ kind: string; qty: number }>(tdb(), sql`select kind, qty from inv_moves where order_id = ${r.orderId} order by id`));
    expect(kinds).toEqual([{ kind: 'handover', qty: -1 }, { kind: 'return', qty: 1 }, { kind: 'write_off', qty: -1 }]);
    const grant = await inTenant(() => one<{ state: string }>(tdb(), sql`select state from inv_free_grants where order_id = ${r.orderId}`));
    expect(grant!.state).toBe('void');
    // the student may take a free copy again
    expect((await sell({ studentId: s, lines: [line(free.id, 1, true)], expectedTotal: 0 })).handedOver).toBe(1);
    await expectStockBalanced([free.id]);
  });
});

describe.skipIf(!dbUp)('walk-in sales (D9) and «ملخص اليوم»', () => {
  it('a walk-in sale WS-… and its return (cash back), no student balance; the cashier\'s summary counts them and the hand-overs', async () => {
    const cashier = 900_000 + Math.floor(Math.random() * 90_000);
    const me = { userId: cashier, ip: null };
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const item = await makeItem({ price: 40 });
    const free = await makeItem({ freeForEnrolled: true, groupId: w.groupId });
    await receive(item.id, 5);
    await receive(free.id, 5);

    const sale = await inTx((tx) => checkout(tx, {
      walkIn: { name: 'ولي أمر', phone: '01012345678' }, lines: [line(item.id, 2)], method: 'cash', expectedTotal: 80,
    }, newKey(), me, { collect: true }));
    expect(sale).toMatchObject({ total: 80, paymentId: null, balance: null });
    expect(sale.saleNo).toMatch(/^WS-\d{4}-\d{6}$/);
    expect(await failure(inTx((tx) => checkout(tx, {
      walkIn: { name: null, phone: null }, lines: [line(free.id, 1, true)], expectedTotal: 0,
    }, newKey(), me, { collect: true })))).toMatchObject({ status: 422, code: 'inv_walk_in_free' });
    await inTx((tx) => checkout(tx, {
      studentId: s, lines: [line(free.id, 1, true)], expectedTotal: 0,
    }, newKey(), me, { collect: false }));

    const [l] = await lineIds(sale.orderId);
    expect(await failure(inTx((tx) => returnOrder(tx, sale.orderId, { lines: [{ lineId: l!.id, qty: 1 }], restock: true, reason: REASON }, newKey(), me, { collect: false, refund: false }))))
      .toMatchObject({ status: 403, code: 'inv_return_needs_refund' });
    const back = await inTx((tx) => returnOrder(tx, sale.orderId, { lines: [{ lineId: l!.id, qty: 1 }], restock: true, reason: REASON }, newKey(), me, { collect: false, refund: true }));
    expect(back).toMatchObject({ status: 'delivered', refunded: 40, released: 0, balance: null });
    expect(back.saleNo).toMatch(/^WS-/);
    const rows2 = await inTenant(() => rows<{ kind: string; amount: number }>(tdb(), sql`select kind, amount::float8 as amount from inv_cash_sales where order_id = ${sale.orderId} order by id`));
    expect(rows2).toEqual([{ kind: 'sale', amount: 80 }, { kind: 'return', amount: -40 }]);

    const day = await inTenant(() => cashierSummary(tdb(), { id: cashier, name: 'الكاشير' }, new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()), 'ar'));
    expect(day.lines.map((x) => [x.kind, x.no])).toEqual([['walk_in', sale.saleNo], ['walk_in_return', back.saleNo]]);
    expect(day.lines[0]).toMatchObject({ studentId: null, studentName: 'ولي أمر', amount: 80, orderId: sale.orderId, counted: true });
    expect(day).toMatchObject({ collected: 80, refunded: 40, net: 40, walkIns: 1, walkInNet: 40, handovers: 1, payments: 1, refunds: 1 });
    expect(day.methods).toEqual([{ method: 'cash', collected: 80, refunded: 40, net: 40, payments: 1, refunds: 1 }]);
    await expectStockBalanced([item.id, free.id]);
    await expectLedgerBalanced([s]);
  });
});

describe.skipIf(!dbUp)('portal «كتبي»', () => {
  it('names, quantities, free or not, the status; prices only with showMoney; never a forbidden key', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const paid = await makeItem({ nameAr: 'كتاب الفيزياء', price: 70 });
    const free = await makeItem({ nameAr: 'مذكرة المراجعة', freeForEnrolled: true, groupId: w.groupId });
    await receive(paid.id, 3);
    await receive(free.id, 3);
    const r = await sell({ studentId: s, lines: [line(paid.id, 1), line(free.id, 1, true)], method: 'cash', expectedTotal: 70 });

    const off = await inTenant(() => portalBooks(tdb(), s, 'ar', false));
    expect(off.orders).toEqual([{ orderNo: r.orderNo, date: expect.any(String), status: 'delivered', lines: [
      { name: 'كتاب الفيزياء', qty: 1, free: false }, { name: 'مذكرة المراجعة', qty: 1, free: true },
    ] }]);
    expect(off.given).toEqual([{ name: 'مذكرة المراجعة', date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
    expect(forbiddenPortalKeys(off, { money: false })).toEqual([]);

    const on = await inTenant(() => portalBooks(tdb(), s, 'ar', true));
    expect(on.orders[0]).toMatchObject({ amount: 70, lines: [{ price: 70 }, { price: 0 }] });
    expect(forbiddenPortalKeys(on, { money: true })).toEqual([]);
    // the money keys are exactly what showMoney opens
    expect(forbiddenPortalKeys(on, { money: false })).toEqual(['orders[0].lines[0].price', 'orders[0].lines[1].price', 'orders[0].amount']);
  });
});
