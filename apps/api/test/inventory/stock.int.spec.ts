/**
 * Stock (docs/INVENTORY.md D7; stock.ts, sales.ts, stock-ops.ts) against the domain test DB:
 * - 20 checkouts at once for 5 units: exactly 5 succeed (the guarded update, rows locked in item-id order);
 * - a pre-order reserves (ready) or waits (awaiting_stock); a goods receipt fills the waiting ones oldest first;
 *   «تسليم» issues from the reservation, «إلغاء الطلب» releases it;
 * - the moving-average cost (receipts re-weight it; a sale's line keeps the cost it left at);
 * - adjustments (never below zero unless the item allows it), write-offs, a stock count posted as `count` moves;
 * - the item hooks: the code, an ISBN-10 → ISBN-13, an internal EAN-13 for a blank barcode, a wrong check digit 422,
 *   a taken barcode 409, a free item needs a link;
 * - the moves are append-only (UPDATE / DELETE refused by the trigger); Σ moves = on hand after every test.
 */
import '../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { eanValid, isbn10to13 } from '@ecms/shared';
import { runInTx, tdb } from '../../src/core/tenancy/tenant-context.js';
import { pg } from '../../src/db/pg.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantDb } from '../../src/db/types.js';
import { checkout, cancelOrder, createPreOrder, deliverOrder } from '../../src/inventory/sales.js';
import { adjust, createCount, countDto, itemCard, postCount, saveCountLines } from '../../src/inventory/stock-ops.js';
import { one } from '../../src/modules/billing/sql.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { expectLedgerBalanced, makeStudent, makeWorld, pool } from '../domain/billing-fixes/world.js';
import {
  actor, db, dbUp, engine, enroll, expectStockBalanced, failure, inTenant, inTx, line, makeItem, newKey, receive, registerHooks, sell, stockOf,
} from './fixtures.js';

beforeAll(() => registerHooks());
afterAll(() => pool.end());

/** A valid ISBN-10 no other run used (a random body + its mod-11 check). */
function randomIsbn10(): string {
  const body = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  const sum = [...body].reduce((s, d, i) => s + Number(d) * (10 - i), 0);
  const check = (11 - (sum % 11)) % 11;
  return `${body}${check === 10 ? 'X' : check}`;
}

const orderStatus = async (id: number) => (await inTenant(() => one<{ status: string }>(tdb(), sql`select status from inv_orders where id = ${id}`)))!.status;

describe.skipIf(!dbUp)('concurrency', () => {
  it('20 checkouts at once for 5 units: exactly 5 succeed, the stock ends at 0, Σ moves = on hand', async () => {
    const item = await makeItem({ price: 10 });
    await receive(item.id, 5);
    const name = process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
    const wide = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${name}`, max: 20 });
    const wideDb: TenantDb = drizzle({ client: wide, schema: tenantSchema, casing: 'snake_case' });
    try {
      const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => withTenant(wideDb, () => runInTx((tx) => checkout(tx, {
        walkIn: { name: `مشتري ${i}`, phone: null }, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 10,
      }, newKey(), actor, { collect: true })))));
      const ok = results.filter((r) => r.status === 'fulfilled');
      const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(ok).toHaveLength(5);
      for (const r of refused) expect((r.reason as { getResponse(): { code: string } }).getResponse().code).toBe('inv_insufficient_stock');
    } finally {
      await wide.end();
    }
    expect(await stockOf(item.id)).toMatchObject({ onHand: 0, reserved: 0 });
    await expectStockBalanced([item.id]);
  });
});

describe.skipIf(!dbUp)('pre-orders: reserve, wait, fill, deliver, cancel', () => {
  it('ready when there is stock (reserved), awaiting otherwise; a receipt fills the waiting ones oldest first; deliver and cancel', async () => {
    const w = await makeWorld();
    const [a, b, c] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    const item = await makeItem({ price: 20 });
    await receive(item.id, 3);

    const ready = await inTx((tx) => createPreOrder(tx, { studentId: a, lines: [line(item.id, 2)] }, actor));
    expect(await orderStatus(ready)).toBe('ready');
    expect(await stockOf(item.id)).toMatchObject({ onHand: 3, reserved: 2, available: 1 });
    // the reservation holds: a checkout of 2 finds only 1 available
    expect(await failure(sell({ studentId: c, lines: [line(item.id, 2)], method: 'cash', expectedTotal: 40 }))).toMatchObject({
      status: 409, code: 'inv_insufficient_stock', details: { itemId: item.id, available: 1 },
    });

    const waitB = await inTx((tx) => createPreOrder(tx, { studentId: b, lines: [line(item.id, 4)] }, actor));
    const waitC = await inTx((tx) => createPreOrder(tx, { studentId: c, lines: [line(item.id, 1)] }, actor));
    expect([await orderStatus(waitB), await orderStatus(waitC)]).toEqual(['awaiting_stock', 'ready']);
    expect(await stockOf(item.id)).toMatchObject({ reserved: 3, available: 0 });

    // 3 more: B (4) cannot be filled with 3; nothing else waits
    expect((await receive(item.id, 3)).readyOrders).toEqual([]);
    const r = await receive(item.id, 1);
    expect(r.readyOrders).toHaveLength(1);
    expect(await orderStatus(waitB)).toBe('ready');
    expect(await stockOf(item.id)).toMatchObject({ onHand: 7, reserved: 7 });

    // «تسليم»: from the reservation, money at the order's price
    const d = await inTx((tx) => deliverOrder(tx, ready, { method: 'cash', expectedTotal: 40 }, newKey(), actor, { collect: true }));
    expect(d).toMatchObject({ total: 40 });
    expect(d.receiptNo).toBeTruthy();
    expect(await orderStatus(ready)).toBe('delivered');
    expect(await stockOf(item.id)).toMatchObject({ onHand: 5, reserved: 5 });
    expect(await failure(inTx((tx) => deliverOrder(tx, ready, { method: 'cash', expectedTotal: 40 }, newKey(), actor, { collect: true }))))
      .toMatchObject({ status: 409, code: 'inv_order_state' });

    // «إلغاء الطلب» releases the reservation; a delivered order is not cancelled
    await inTx((tx) => cancelOrder(tx, waitB, 'غيّر رأيه', actor));
    expect(await orderStatus(waitB)).toBe('cancelled');
    expect(await stockOf(item.id)).toMatchObject({ onHand: 5, reserved: 1 });
    expect(await failure(inTx((tx) => cancelOrder(tx, ready, 'خطأ', actor)))).toMatchObject({ status: 409, code: 'inv_order_state' });
    // shipping is phase 2
    expect(await failure(inTx((tx) => createPreOrder(tx, { studentId: a, lines: [line(item.id, 1)], channel: 'shipping' }, actor))))
      .toMatchObject({ status: 422, code: 'inv_shipping_unavailable' });
    await expectStockBalanced([item.id]);
    await expectLedgerBalanced([a, b, c]);
  });

  it('a free copy in a pre-order is granted at «تسليم»; another free line for it while it waits is refused', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const item = await makeItem({ freeForEnrolled: true, groupId: w.groupId });
    const id = await inTx((tx) => createPreOrder(tx, { studentId: s, lines: [line(item.id, 1, true)] }, actor));
    expect(await orderStatus(id)).toBe('awaiting_stock');
    expect(await failure(sell({ studentId: s, lines: [line(item.id, 1, true)], expectedTotal: 0 }))).toMatchObject({ status: 409, code: 'inv_free_given' });
    await receive(item.id, 2);
    expect(await orderStatus(id)).toBe('ready');
    const d = await inTx((tx) => deliverOrder(tx, id, { expectedTotal: 0 }, newKey(), actor, { collect: false }));
    expect(d).toMatchObject({ total: 0, paymentId: null, handedOver: 1 });
    const g = await inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from inv_free_grants where student_id = ${s} and state = 'given'`));
    expect(g!.n).toBe(1);
    await expectStockBalanced([item.id]);
  });
});

describe.skipIf(!dbUp)('cost, adjustments, counts', () => {
  it('the moving average: 10 at 20 then 10 at 30 → 25; a sale keeps 25 on its line; a receipt without a cost keeps the average', async () => {
    const item = await makeItem({ price: 60 });
    await receive(item.id, 10, 20);
    await receive(item.id, 10, 30);
    expect((await stockOf(item.id)).avgCost).toBe(25);
    const r = await sell({ walkIn: { name: null, phone: null }, lines: [line(item.id, 4)], method: 'cash', expectedTotal: 240 });
    const l = await inTenant(() => one<{ unitCost: number }>(tdb(), sql`select unit_cost::float8 as "unitCost" from inv_order_lines where order_id = ${r.orderId}`));
    expect(l!.unitCost).toBe(25);
    await receive(item.id, 4, null);
    expect(await stockOf(item.id)).toMatchObject({ onHand: 20, avgCost: 25 });
    const card = await inTenant(() => itemCard(tdb(), item.id, { lang: 'ar', costs: true }));
    expect(card).toMatchObject({ onHand: 20, available: 20, avgCost: 25, value: 500, balanced: true });
    expect((await inTenant(() => itemCard(tdb(), item.id, { lang: 'ar', costs: false }))).avgCost).toBeNull();
    await expectStockBalanced([item.id]);
  });

  it('adjust, write off (never below zero unless allowed), and a count posted as `count` moves', async () => {
    const item = await makeItem();
    await receive(item.id, 5);
    await inTx((tx) => adjust(tx, { itemId: item.id, qty: 2, kind: 'adjust', reason: 'نسخ وجدت في المخزن' }, actor));
    await inTx((tx) => adjust(tx, { itemId: item.id, qty: -1, kind: 'write_off', reason: 'نسخة تالفة' }, actor));
    expect((await stockOf(item.id)).onHand).toBe(6);
    expect(await failure(inTx((tx) => adjust(tx, { itemId: item.id, qty: -7, kind: 'adjust', reason: 'تصحيح' }, actor))))
      .toMatchObject({ status: 409, code: 'inv_negative_stock' });

    const countId = await inTx((tx) => createCount(tx, { itemIds: [item.id], note: 'جرد آخر الشهر' }, actor));
    const dto = await inTenant(() => countDto(tdb(), countId, 'ar'));
    expect(dto.lines).toEqual([expect.objectContaining({ itemId: item.id, expected: 6, counted: null })]);
    // a sale after the count opened: the shelf is the truth when posting (counted − on hand NOW)
    await sell({ walkIn: { name: null, phone: null }, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 50 });
    await inTx((tx) => saveCountLines(tx, countId, { lines: [{ lineId: dto.lines[0]!.id, counted: 3 }] }, actor));
    await inTx((tx) => postCount(tx, countId, actor));
    const posted = await inTenant(() => countDto(tdb(), countId, 'ar'));
    expect(posted.state).toBe('posted');
    expect(posted.lines[0]).toMatchObject({ counted: 3, delta: -2 });
    expect((await stockOf(item.id)).onHand).toBe(3);
    expect(await failure(inTx((tx) => postCount(tx, countId, actor)))).toMatchObject({ status: 409, code: 'inv_count_closed' });
    await expectStockBalanced([item.id]);
  });

  it('the moves are append-only: UPDATE and DELETE are refused', async () => {
    const item = await makeItem();
    await receive(item.id, 1);
    await expect(inTx((tx) => tx.execute(sql`update inv_moves set qty = 5 where item_id = ${item.id}`))).rejects.toThrow();
    await expect(inTx((tx) => tx.execute(sql`delete from inv_moves where item_id = ${item.id}`))).rejects.toThrow();
    await expectStockBalanced([item.id]);
  });
});

describe.skipIf(!dbUp)('the item hooks', () => {
  it('the code; ISBN-10 → ISBN-13; a blank barcode → internal 29…; a wrong check digit 422; a taken one 409; a free item needs a link', async () => {
    const isbn10 = randomIsbn10();
    const isbn13 = isbn10to13(isbn10)!;
    const isbn = await makeItem({ barcode: `${isbn10.slice(0, 1)}-${isbn10.slice(1, 4)}-${isbn10.slice(4, 9)}-${isbn10.slice(9)}` });
    expect(isbn.code).toMatch(/^IT\d{5}$/);
    expect(isbn.barcode).toBe(isbn13);
    const internal = await makeItem({ barcode: null });
    expect(internal.barcode).toMatch(/^29\d{11}$/);
    expect(eanValid(internal.barcode)).toBe(true);
    const wrong = `${isbn13.slice(0, 12)}${(Number(isbn13.at(-1)) + 1) % 10}`;
    expect(await failure(makeItem({ barcode: wrong }))).toMatchObject({ status: 422, code: 'inv_barcode_invalid' });
    expect(await failure(makeItem({ barcode: isbn13 }))).toMatchObject({ status: 409, code: 'inv_barcode_taken' });
    expect(await failure(makeItem({ freeForEnrolled: true }))).toMatchObject({ status: 422, code: 'inv_free_needs_link' });
    // an update that blanks the barcode gets a new internal one; the code is the system's
    const upd = await withTenant(db, () => engine.update('inv-item', isbn.id, { barcode: null, code: 'X1' }));
    expect(upd['barcode']).toMatch(/^29\d{11}$/);
    expect(upd['code']).toBe(isbn.code);
    expect((await stockOf(isbn.id)).onHand).toBe(0);
  });
});
