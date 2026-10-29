/**
 * The review fixes of «الكتب والمذكرات» (docs/INVENTORY.md) against the domain test DB:
 * - M1 a goods receipt locks every stock row it may touch — its items and the waiting orders' items — at once, in
 *   item-id order, after the waiting orders: a sale holding one of them never deadlocks with it;
 * - M2 reserved never exceeds on hand: «تسوية» / «إعدام تالف» below what ready orders hold is 409 inv_stock_reserved; a
 *   count below it sends the newest ready orders that no longer fit back to «في انتظار المخزون» (reported); «تسليم»
 *   needs the copies on hand; a damaged return's write-off never fails over other orders' reservations;
 * - L1 a return / «تسليم» Idempotency-Key belongs to one order and one body (409 inv_idempotency_mismatch otherwise);
 * - L2 one date for the whole sale (the receipt's month billing included): a sale at 23:59 on the last day whose receipt
 *   is written after midnight never bills the next month nor lets the credit pay the books;
 * - L3 the sales report needs money rights; a walk-in buyer's phone is masked on the order (whole on the slip); a
 *   receipt's total cost only with report:finance;
 * - L5 waiting orders are filled by a positive adjustment, a count that raises the stock and a restocked return;
 * - L6 deleting the last link of a free item is refused, naming the item;
 * - L7 a checkout replay whose audit row is gone still compares the buyer;
 * - L8 the portal's «كتبي» amount is net of returns.
 */
import '../core/test-env.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { tdb, type AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { pg } from '../../src/db/pg.js';
import { InventoryController } from '../../src/inventory/inventory.controller.js';
import { bookSlip, orderDto, portalBooks } from '../../src/inventory/reads.js';
import { checkout, createPreOrder, deliverOrder, returnOrder } from '../../src/inventory/sales.js';
import { adjust, countDto, createCount, postCount, saveCountLines } from '../../src/inventory/stock-ops.js';
import { adjustStock, defaultLocation } from '../../src/inventory/stock.js';
import { studentBalance } from '../../src/modules/billing/ledger.js';
import { collectPayment } from '../../src/modules/billing/payments.js';
import { one, rows } from '../../src/modules/billing/sql.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { expectLedgerBalanced, makeStudent, makeWorld, month, pool } from '../domain/billing-fixes/world.js';
import {
  actor, bookCharges, db, dbUp, engine, enroll, expectStockBalanced, failure, inTenant, inTx, line, makeItem, newKey, receive, registerHooks,
  roleUser, sell, stockOf,
} from './fixtures.js';

beforeAll(() => registerHooks());
afterAll(() => pool.end());

const ctl = new InventoryController();
const as = <T>(user: AuthUser, fn: () => Promise<T>) => withTenant(db, async () => fn(), user);
const orderStatus = async (id: number) => (await inTenant(() => one<{ status: string }>(tdb(), sql`select status from inv_orders where id = ${id}`)))!.status;
const orderNo = async (id: number) => (await inTenant(() => one<{ orderNo: string }>(tdb(), sql`select order_no as "orderNo" from inv_orders where id = ${id}`)))!.orderNo;
const lineIds = (orderId: number) => inTenant(() => rows<{ id: number; itemId: number }>(tdb(), sql`
  select id, item_id as "itemId" from inv_order_lines where order_id = ${orderId} order by id`));
const preOrder = (studentId: number, lines: ReturnType<typeof line>[]) => inTx((tx) => createPreOrder(tx, { studentId, lines }, actor));
/** A count of these items with these counted quantities, posted; resolves postCount's answer. */
async function countTo(itemId: number, counted: number) {
  const countId = await inTx((tx) => createCount(tx, { itemIds: [itemId] }, actor));
  const dto = await inTenant(() => countDto(tdb(), countId, 'ar'));
  await inTx((tx) => saveCountLines(tx, countId, { lines: [{ lineId: dto.lines[0]!.id, counted }] }, actor));
  return inTx((tx) => postCount(tx, countId, actor));
}
/** A `count` move straight to the stock (no requeue): the state an older count left behind. */
const rawCount = (itemId: number, delta: number) => inTx(async (tx) => adjustStock(tx, itemId, delta, 'count', { actorId: actor.userId }, await defaultLocation(tx)));

/** A database error's SQLSTATE (40P01 = deadlock), through drizzle's wrapper. */
const pgCode = (e: unknown): string => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x.cause?.code ?? x.code ?? String(e);
};

afterEach(() => {
  vi.useRealTimers();
});

describe.skipIf(!dbUp)('M1: a goods receipt never deadlocks with a sale', () => {
  it('a receipt for I3 with a waiting order {I2, I3}, while a sale holds I2 and then takes I3: both finish', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const i2 = await makeItem({ price: 10 });
    const i3 = await makeItem({ price: 10 });
    expect(i2.id).toBeLessThan(i3.id);
    await receive(i2.id, 1);
    const waiting = await preOrder(s, [line(i2.id, 1), line(i3.id, 1)]);
    expect(await orderStatus(waiting)).toBe('awaiting_stock');

    const name = process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
    const holder = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${name}`, max: 2 });
    const h = await holder.connect();
    let sale: 'ok' | string = 'ok';
    let receipt: Promise<'ok' | string>;
    try {
      // the sale: its first row (I2), item-id order
      await h.query('begin');
      await h.query("set local lock_timeout = '10s'");
      await h.query('select 1 from inv_stock where item_id = $1 for update', [i2.id]);
      receipt = receive(i3.id, 1).then(() => 'ok', pgCode);
      // the receipt is waiting for a stock row
      const blocked = async () => (await holder.query<{ n: number }>(`
        select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid
        where not l.granted and a.datname = current_database()`)).rows[0]!.n;
      for (let i = 0; i < 100 && !(await blocked()); i++) await new Promise((r) => setTimeout(r, 50));
      // the sale's second row (I3): before the fix the receipt held it (deadlock: one side aborted)
      try {
        await h.query('select 1 from inv_stock where item_id = $1 for update', [i3.id]);
        await h.query('commit');
      } catch (e) {
        sale = pgCode(e);
        await h.query('rollback');
      }
    } finally {
      h.release();
    }
    const receiptResult = await receipt!;
    await holder.end();
    expect({ sale, receipt: receiptResult }).toEqual({ sale: 'ok', receipt: 'ok' });
    expect(await orderStatus(waiting)).toBe('ready');
    expect(await stockOf(i2.id)).toMatchObject({ onHand: 1, reserved: 1 });
    expect(await stockOf(i3.id)).toMatchObject({ onHand: 1, reserved: 1 });
    await expectStockBalanced([i2.id, i3.id]);
  });
});

describe.skipIf(!dbUp)('M2: reserved never exceeds on hand', () => {
  it('«تسوية» and «إعدام تالف» below what ready orders hold: 409 inv_stock_reserved; down to it is fine', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const item = await makeItem({ price: 10 });
    await receive(item.id, 3);
    await preOrder(s, [line(item.id, 2)]);
    for (const kind of ['adjust', 'write_off'] as const) {
      expect(await failure(inTx((tx) => adjust(tx, { itemId: item.id, qty: -2, kind, reason: 'تصحيح' }, actor))), kind).toMatchObject({
        status: 409, code: 'inv_stock_reserved', details: { itemId: item.id, onHand: 3, reserved: 2 },
      });
    }
    await inTx((tx) => adjust(tx, { itemId: item.id, qty: -1, kind: 'write_off', reason: 'نسخة تالفة' }, actor));
    expect(await stockOf(item.id)).toMatchObject({ onHand: 2, reserved: 2, available: 0 });
    await expectStockBalanced([item.id]);
  });

  it('a count below the reservations: the newest ready orders that no longer fit wait again (reported); the older keep theirs', async () => {
    const w = await makeWorld();
    const [a, b] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    const item = await makeItem({ price: 10 });
    const other = await makeItem({ price: 5 });
    await receive(item.id, 3);
    await receive(other.id, 1);
    const older = await preOrder(a, [line(item.id, 1)]);
    const newer = await preOrder(b, [line(item.id, 2), line(other.id, 1)]);
    expect(await stockOf(item.id)).toMatchObject({ onHand: 3, reserved: 3 });

    const posted = await countTo(item.id, 1);
    expect(posted).toMatchObject({ requeuedOrders: [await orderNo(newer)] });
    expect(await orderStatus(newer)).toBe('awaiting_stock');
    expect(await orderStatus(older)).toBe('ready');
    expect(await stockOf(item.id)).toMatchObject({ onHand: 1, reserved: 1 });
    // the requeued order let go of every line (all or none)
    expect(await stockOf(other.id)).toMatchObject({ onHand: 1, reserved: 0 });
    await expectStockBalanced([item.id, other.id]);
  });

  it('«تسليم» needs the copies on hand, not only the reservation', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const item = await makeItem({ price: 10 });
    await receive(item.id, 2);
    const o = await preOrder(s, [line(item.id, 2)]);
    await rawCount(item.id, -2);
    expect(await failure(inTx((tx) => deliverOrder(tx, o, { method: 'cash', expectedTotal: 20 }, newKey(), actor, { collect: true })))).toMatchObject({
      status: 409, code: 'inv_insufficient_stock', details: { itemId: item.id },
    });
    expect(await stockOf(item.id)).toMatchObject({ onHand: 0, reserved: 2 });
    await expectStockBalanced([item.id]);
  });

  it('a damaged return is written off even when other orders hold more than is on hand', async () => {
    const w = await makeWorld();
    const [s, t] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    const item = await makeItem({ price: 10 });
    await receive(item.id, 3);
    const sold = await sell({ studentId: s, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 10 });
    await preOrder(t, [line(item.id, 2)]);
    await rawCount(item.id, -2);
    expect(await stockOf(item.id)).toMatchObject({ onHand: 0, reserved: 2 });
    const [l] = await lineIds(sold.orderId);
    const r = await inTx((tx) => returnOrder(tx, sold.orderId, { lines: [{ lineId: l!.id, qty: 1 }], restock: false, reason: 'نسخة تالفة' }, newKey(), actor, { collect: false, refund: true }));
    expect(r).toMatchObject({ status: 'returned', released: 10 });
    expect(await stockOf(item.id)).toMatchObject({ onHand: 0, reserved: 2 });
    await expectStockBalanced([item.id]);
    await expectLedgerBalanced([s]);
  });
});

describe.skipIf(!dbUp)('L1: a return / «تسليم» key belongs to one order and one body', () => {
  it('a return key replayed on another order, or with other lines or restock: 409; the same request replays', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const item = await makeItem({ price: 10 });
    await receive(item.id, 5);
    const a = await sell({ studentId: s, lines: [line(item.id, 2)], method: 'cash', expectedTotal: 20 });
    const b = await sell({ studentId: s, lines: [line(item.id, 2)], method: 'cash', expectedTotal: 20 });
    const [la] = await lineIds(a.orderId);
    const [lb] = await lineIds(b.orderId);
    const key = newKey();
    const back = (orderId: number, lineId: number, qty = 1, restock = true) =>
      inTx((tx) => returnOrder(tx, orderId, { lines: [{ lineId, qty }], restock, reason: 'إرجاع' }, key, actor, { collect: false, refund: true }));
    const first = await back(a.orderId, la!.id);
    expect(await back(a.orderId, la!.id)).toEqual(first);
    expect(await failure(back(b.orderId, lb!.id))).toMatchObject({ status: 409, code: 'inv_idempotency_mismatch', details: { fields: ['orderId'] } });
    expect(await failure(back(a.orderId, la!.id, 2))).toMatchObject({ status: 409, code: 'inv_idempotency_mismatch', details: { fields: ['lines'] } });
    expect(await failure(back(a.orderId, la!.id, 1, false))).toMatchObject({ status: 409, code: 'inv_idempotency_mismatch', details: { fields: ['restock'] } });
    // nothing more came back
    expect(await stockOf(item.id)).toMatchObject({ onHand: 2 });
    await expectStockBalanced([item.id]);
  });

  it('a «تسليم» key replayed on another order, or with another method: 409 before anything moves; the same request replays', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const item = await makeItem({ price: 10 });
    await receive(item.id, 4);
    const a = await preOrder(s, [line(item.id, 1)]);
    const b = await preOrder(s, [line(item.id, 1)]);
    const key = newKey();
    const give = (orderId: number, method = 'cash') => inTx((tx) => deliverOrder(tx, orderId, { method, expectedTotal: 10 }, key, actor, { collect: true }));
    const first = await give(a);
    expect((await give(a)).paymentId).toBe(first.paymentId);
    expect(await failure(give(b))).toMatchObject({ status: 409, code: 'inv_idempotency_mismatch', details: { fields: ['orderId'] } });
    // checked first: an order that is not ready yet answers the same (not inv_order_state)
    const waiting = await preOrder(s, [line(item.id, 5)]);
    expect(await orderStatus(waiting)).toBe('awaiting_stock');
    expect(await failure(give(waiting))).toMatchObject({ status: 409, code: 'inv_idempotency_mismatch', details: { fields: ['orderId'] } });
    expect(await failure(give(a, 'instapay'))).toMatchObject({ status: 409, code: 'inv_idempotency_mismatch', details: { fields: ['method'] } });
    expect(await orderStatus(b)).toBe('ready');
    await expectStockBalanced([item.id]);
  });
});

describe.skipIf(!dbUp)('L2: one date for the whole sale', () => {
  it('a sale dated the last day whose receipt is written after midnight: the next month is not billed, the credit never pays the books', async () => {
    const w = await makeWorld({ plan: { amount: 300 } });
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const open = (await inTenant(() => studentBalance(tdb(), s))).totalOpen;
    // everything paid and 500 more: credit
    await inTx((tx) => collectPayment(tx, { studentId: s, amount: open + 500, method: 'cash' }, null, actor));
    const before = await inTenant(() => studentBalance(tdb(), s));
    expect(before.credit).toBe(500);
    const item = await makeItem({ price: 80 });
    await receive(item.id, 5);
    const lastDay = addDays(month(1), -1);
    const nextMonth = () => inTenant(() => rows<{ id: number }>(tdb(), sql`
      select id from installments where student_id = ${s} and kind = 'monthly' and period_month >= ${month(1)}::date and state <> 'cancelled'`));

    // the clock already says the 1st (Cairo), the sale was started on the last day
    vi.setSystemTime(new Date(`${month(1)}T00:00:30+02:00`));
    const r = await inTx((tx) => (checkout as (...a: unknown[]) => ReturnType<typeof checkout>)(
      tx, { studentId: s, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 80 }, newKey(), actor, { collect: true }, { today: lastDay }));
    const [book] = await bookCharges(r.orderId);
    expect(book).toMatchObject({ amount: 80, paidAmount: 80, state: 'paid', payments: { [String(r.paymentId)]: 80 } });
    const pay = await inTenant(() => one<{ paymentDate: string }>(tdb(), sql`select payment_date::text as "paymentDate" from payments where id = ${r.paymentId}`));
    expect(pay!.paymentDate).toBe(lastDay);
    expect(await nextMonth()).toEqual([]);

    // «تسليم» the same way
    const o = await preOrder(s, [line(item.id, 1)]);
    const d = await inTx((tx) => (deliverOrder as (...a: unknown[]) => ReturnType<typeof deliverOrder>)(
      tx, o, { method: 'cash', expectedTotal: 80 }, newKey(), actor, { collect: true }, { today: lastDay }));
    const [dBook] = await bookCharges(o);
    expect(dBook).toMatchObject({ paidAmount: 80, payments: { [String(d.paymentId)]: 80 } });
    expect(await nextMonth()).toEqual([]);
    vi.useRealTimers();

    expect((await inTenant(() => studentBalance(tdb(), s))).credit).toBe(500);
    await expectLedgerBalanced([s]);
  });
});

describe.skipIf(!dbUp)('L3: who sees the money', () => {
  const assistant = roleUser('assistant', 9811);
  const secretary = roleUser('secretary', 9812);
  const accountant = roleUser('accountant', 9813);
  const keeper = roleUser('secretary', 9814, ['stock:manage', 'inv-receipt:read']);

  it('the sales report: 403 for the assistant; the secretary (balances) and the accountant (report:finance) read it', async () => {
    expect(await failure(as(assistant, () => ctl.report('sales', {})))).toMatchObject({ status: 403 });
    expect((await as(secretary, () => ctl.report('sales', {}))).kind).toBe('sales');
    expect((await as(accountant, () => ctl.report('sales', {}))).kind).toBe('sales');
    // the other reports stay open to the assistant
    expect((await as(assistant, () => ctl.report('low', {}))).kind).toBe('low');
  });

  it('a walk-in buyer\'s phone: masked on the order, whole on the slip', async () => {
    const item = await makeItem({ price: 15 });
    await receive(item.id, 2);
    const r = await sell({ walkIn: { name: 'مشتري', phone: '01012345678' }, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 15 });
    const dto = await inTenant(() => orderDto(tdb(), r.orderId, 'ar'));
    expect(dto.walkIn).toEqual({ name: 'مشتري', phone: '010****5678' });
    const slip = await inTenant(() => bookSlip(tdb(), r.orderId, null, 'ar'));
    expect(slip.buyer).toEqual({ name: 'مشتري', phone: '01012345678' });
  });

  it('a goods receipt\'s total cost: only with report:finance (left out of the record, 403 in a filter)', async () => {
    const item = await makeItem({ price: 15 });
    const g = await receive(item.id, 4, 7.5);
    const ask = { fields: ['receiptNo', 'totalCost'], domain: ['id', '=', g.receiptId], limit: 1 } as const;
    const hidden = await as(keeper, () => engine.search('inv-receipt', ask as never));
    expect(hidden.records).toEqual([{ id: g.receiptId, receiptNo: g.receiptNo }]);
    expect(await failure(as(keeper, () => engine.search('inv-receipt', { domain: ['totalCost', '>', 0], limit: 1 } as never)))).toMatchObject({ status: 403, code: 'field_forbidden' });
    const shown = await as(accountant, () => engine.search('inv-receipt', ask as never));
    expect(shown.records).toEqual([{ id: g.receiptId, receiptNo: g.receiptNo, totalCost: 30 }]);
  });
});

describe.skipIf(!dbUp)('L5: waiting orders are filled whenever the stock rises', () => {
  it('by a positive «تسوية»', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const item = await makeItem({ price: 10 });
    const o = await preOrder(s, [line(item.id, 1)]);
    expect(await orderStatus(o)).toBe('awaiting_stock');
    await inTx((tx) => adjust(tx, { itemId: item.id, qty: 1, kind: 'adjust', reason: 'نسخة وجدت' }, actor));
    expect(await orderStatus(o)).toBe('ready');
    expect(await stockOf(item.id)).toMatchObject({ onHand: 1, reserved: 1 });
  });

  it('by a count that raises the stock', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const item = await makeItem({ price: 10 });
    const o = await preOrder(s, [line(item.id, 2)]);
    await countTo(item.id, 2);
    expect(await orderStatus(o)).toBe('ready');
    expect(await stockOf(item.id)).toMatchObject({ onHand: 2, reserved: 2 });
    await expectStockBalanced([item.id]);
  });

  it('by a restocked return', async () => {
    const w = await makeWorld();
    const [s, t] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    const item = await makeItem({ price: 10 });
    await receive(item.id, 1);
    const sold = await sell({ studentId: s, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 10 });
    const o = await preOrder(t, [line(item.id, 1)]);
    expect(await orderStatus(o)).toBe('awaiting_stock');
    const [l] = await lineIds(sold.orderId);
    await inTx((tx) => returnOrder(tx, sold.orderId, { lines: [{ lineId: l!.id, qty: 1 }], restock: true, reason: 'إرجاع' }, newKey(), actor, { collect: false, refund: true }));
    expect(await orderStatus(o)).toBe('ready');
    expect(await stockOf(item.id)).toMatchObject({ onHand: 1, reserved: 1 });
  });
});

describe.skipIf(!dbUp)('L6: the last link of a free item', () => {
  it('deleting it is refused, naming the item; with another link left it goes', async () => {
    const w = await makeWorld();
    const only = await makeItem({ nameAr: 'مذكرة المجموعة فقط', freeForEnrolled: true, groupId: w.groupId });
    expect(await failure(withTenant(db, () => engine.bulk('group', { action: 'delete', ids: [w.groupId] })))).toMatchObject({
      status: 409, code: 'inv_free_item_link', details: { items: [{ id: only.id, name: 'مذكرة المجموعة فقط' }] },
    });
    // a free item of a subject only
    const subj = await inTx((tx) => one<{ id: number }>(tx, sql`insert into subjects (name_ar, code) values ('مادة الحذف', ${`DEL${Date.now() % 1e9}`}) returning id`));
    const bySubject = await makeItem({ nameAr: 'مذكرة المادة', freeForEnrolled: true, subjectId: subj!.id });
    expect(await failure(withTenant(db, () => engine.bulk('subject', { action: 'delete', ids: [subj!.id] })))).toMatchObject({
      status: 409, code: 'inv_free_item_link', details: { items: [{ id: bySubject.id, name: 'مذكرة المادة' }] },
    });
    // another link left: the delete goes, the item keeps the other link
    await withTenant(db, () => engine.update('inv-item', only.id, { gradeId: w.gradeId }));
    const g2 = await makeWorld();
    await withTenant(db, () => engine.update('inv-item', only.id, { groupId: g2.groupId }));
    await withTenant(db, () => engine.bulk('group', { action: 'delete', ids: [g2.groupId] }));
    const after = await inTenant(() => one<{ groupId: number | null; gradeId: number | null }>(tdb(), sql`
      select group_id as "groupId", grade_id as "gradeId" from inv_items where id = ${only.id}`));
    expect(after).toEqual({ groupId: null, gradeId: w.gradeId });
  });
});

describe.skipIf(!dbUp)('L7: a checkout replay without its audit row', () => {
  it('still compares the buyer: another student under the same key is 409', async () => {
    const w = await makeWorld();
    const [s, t] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    const item = await makeItem({ price: 10 });
    await receive(item.id, 3);
    const key = newKey();
    const r = await sell({ studentId: s, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 10 }, key);
    await inTx((tx) => tx.execute(sql`delete from audit_log where model = 'inv-order' and record_id = ${r.orderId} and action = 'create'`));
    expect(await failure(sell({ studentId: t, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 10 }, key))).toMatchObject({
      status: 409, code: 'inv_idempotency_mismatch', details: { fields: ['studentId'] },
    });
    // the same buyer still replays
    expect((await sell({ studentId: s, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 10 }, key)).orderId).toBe(r.orderId);
  });
});

describe.skipIf(!dbUp)('L8: the portal «كتبي» amount', () => {
  it('is net of returns', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const paid = await makeItem({ nameAr: 'كتاب الكيمياء', price: 30 });
    const free = await makeItem({ nameAr: 'مذكرة مجانية', freeForEnrolled: true, groupId: w.groupId });
    await receive(paid.id, 3);
    await receive(free.id, 1);
    const r = await sell({ studentId: s, lines: [line(paid.id, 2), line(free.id, 1, true)], method: 'cash', expectedTotal: 60 });
    const [l] = await lineIds(r.orderId);
    await inTx((tx) => returnOrder(tx, r.orderId, { lines: [{ lineId: l!.id, qty: 1 }], restock: true, reason: 'إرجاع' }, newKey(), actor, { collect: false, refund: true }));
    const on = await inTenant(() => portalBooks(tdb(), s, 'ar', true));
    expect(on.orders[0]).toMatchObject({ orderNo: r.orderNo, amount: 30, lines: [{ name: 'كتاب الكيمياء', qty: 1, price: 30 }, { name: 'مذكرة مجانية', qty: 1, price: 0 }] });
  });
});
