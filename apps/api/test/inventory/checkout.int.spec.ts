/**
 * The money of a book sale at the reception (docs/INVENTORY.md D1/D2/D6; sales.ts checkout) against the domain test DB:
 * - a paid checkout: one `extra` charge per paid line «اسم الصنف × n», paid at once by one receipt whose allocations are
 *   exactly those charges; the student's dues and credit unchanged; the receipt prints the lines;
 * - with old dues, credit and a month not billed yet: the month is billed (and paid by the credit) BEFORE the books,
 *   the book money never pays old dues and the credit never pays the books;
 * - the Idempotency-Key: a replay gives the same order and receipt, another body is 409, another total 409 price_changed;
 * - voiding the receipt reopens the book charges (the order stays delivered);
 * - free copies: eligible only through an active enrollment matching the item's links (422), one per student (409);
 * - permissions through the controller: book:sell without payment:collect hands over free copies only; a
 *   teacher-limited user never.
 * Every case checks both ledgers (money: world.ts expectLedgerBalanced; stock: Σ moves = on hand).
 */
import '../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { currentTenant, tdb } from '../../src/core/tenancy/tenant-context.js';
import { receiptData } from '../../src/modules/billing/account.js';
import { studentBalance } from '../../src/modules/billing/ledger.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
import { one, rows } from '../../src/modules/billing/sql.js';
import { InventoryController } from '../../src/inventory/inventory.controller.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { expectLedgerBalanced, makeStudent, makeWorld, month, pool } from '../domain/billing-fixes/world.js';
import {
  actor, bookCharges, db, dbUp, enroll, expectStockBalanced, failure, inTenant, inTx, line, makeItem, newKey, receive, registerHooks, roleUser, sell,
} from './fixtures.js';

beforeAll(() => registerHooks());
afterAll(() => pool.end());

const balance = (studentId: number) => inTenant(() => studentBalance(tdb(), studentId));
const ctl = new InventoryController();

describe.skipIf(!dbUp)('checkout: the money of a book sale (D1/D2)', () => {
  it('a paid checkout: one charge per line, one receipt allocated exactly to them, the balance unchanged, the lines on the receipt', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const a = await makeItem({ nameAr: 'كتاب الجبر', price: 60 });
    const b = await makeItem({ nameAr: 'مذكرة الهندسة', price: 35.5 });
    await receive(a.id, 10);
    await receive(b.id, 10);
    const before = await balance(s);

    const r = await sell({ studentId: s, lines: [line(a.id, 2), line(b.id, 1)], method: 'cash', expectedTotal: 155.5 });
    expect(r).toMatchObject({ total: 155.5, cashSaleId: null, handedOver: 0 });
    expect(r.receiptNo).toMatch(/^RC-\d{4}-\d{6}$/);
    expect(r.orderNo).toMatch(/^BO-\d{4}-\d{6}$/);

    const charges = await bookCharges(r.orderId);
    expect(charges.map((c) => [c.amount, c.paidAmount, c.state, c.note])).toEqual([[120, 120, 'paid', 'كتاب الجبر × 2'], [35.5, 35.5, 'paid', 'مذكرة الهندسة × 1']]);
    for (const c of charges) expect(c.payments).toEqual({ [String(r.paymentId)]: c.amount });
    const pay = await inTenant(() => one<{ amount: number; unallocated: number; method: string }>(tdb(), sql`
      select amount::float8 as amount, unallocated_amount::float8 as unallocated, method from payments where id = ${r.paymentId}`));
    expect(pay).toEqual({ amount: 155.5, unallocated: 0, method: 'cash' });
    const allocs = await inTenant(() => rows<{ installmentId: number }>(tdb(), sql`select installment_id as "installmentId" from payment_allocations where payment_id = ${r.paymentId} order by 1`));
    expect(allocs.map((x) => x.installmentId)).toEqual(charges.map((c) => c.installmentId).sort((x, y) => x - y));
    // what the student owes and holds did not move
    expect(r.balance).toEqual(before);

    const receipt = await inTenant(() => receiptData(tdb(), r.paymentId!, 'ar', currentTenant()));
    expect(receipt.lines.map((l) => l.description)).toEqual(expect.arrayContaining([expect.stringContaining('كتاب الجبر × 2'), expect.stringContaining('مذكرة الهندسة × 1')]));
    await expectLedgerBalanced([s]);
    await expectStockBalanced([a.id, b.id]);
  });

  it('old dues + credit + a month not billed yet: the month is billed first and paid by the credit; the book money touches nothing else', async () => {
    const w = await makeWorld({ plan: { amount: 300 } });
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    // old dues: last month (300) and this one; credit: 100 paid with only 50 allocated to last month
    const last = await inTenant(() => one<{ id: number }>(tdb(), sql`select id from installments where student_id = ${s} and kind = 'monthly' and period_month = ${month(-1)}::date`));
    if (!last) {
      await inTx((tx) => tx.execute(sql`
        insert into installments (student_plan_id, student_id, enrollment_id, group_id, kind, seq_no, period_month, due_date, amount)
        select student_plan_id, student_id, enrollment_id, group_id, 'monthly', seq_no, ${month(-1)}::date, ${month(-1)}::date, 300
        from installments where student_id = ${s} and kind = 'monthly' limit 1`));
    }
    const lastId = (await inTenant(() => one<{ id: number }>(tdb(), sql`select id from installments where student_id = ${s} and kind = 'monthly' and period_month = ${month(-1)}::date`)))!.id;
    await inTx((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'cash', allocations: [{ installmentId: lastId, amount: 50 }] }, null, actor));
    // this month is not billed yet (the daily job has not run): checkout bills it first
    await inTx((tx) => tx.execute(sql`delete from installments where student_id = ${s} and kind = 'monthly' and period_month = ${month(0)}::date and paid_amount = 0`));
    const before = await balance(s);
    expect(before.credit).toBe(50);

    const item = await makeItem({ price: 80 });
    await receive(item.id, 5);
    const r = await sell({ studentId: s, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 80 });

    // the book receipt pays only the book charge
    const allocs = await inTenant(() => rows<{ installmentId: number; amount: number }>(tdb(), sql`
      select installment_id as "installmentId", amount::float8 as amount from payment_allocations where payment_id = ${r.paymentId}`));
    const [book] = await bookCharges(r.orderId);
    expect(allocs).toEqual([{ installmentId: book!.installmentId, amount: 80 }]);
    expect(book!.payments).toEqual({ [String(r.paymentId)]: 80 });
    // the month was billed and the credit (50) paid the oldest dues, never the books
    const monthly = await inTenant(() => rows<{ periodMonth: string; paidAmount: number; payments: number[] }>(tdb(), sql`
      select period_month as "periodMonth", paid_amount::float8 as "paidAmount",
        array(select pa.payment_id from payment_allocations pa where pa.installment_id = i.id order by 1) as payments
      from installments i where student_id = ${s} and kind = 'monthly' and state <> 'cancelled' order by period_month`));
    expect(monthly.find((m) => m.periodMonth === month(0))).toBeTruthy();
    for (const m of monthly) expect(m.payments).not.toContain(r.paymentId);
    expect(monthly.find((m) => m.periodMonth === month(-1))!.paidAmount).toBe(100);
    const after = await balance(s);
    expect(after.credit).toBe(0);
    // dues: before + the new month − the credit it took; the books changed nothing
    expect(after.totalOpen).toBe(before.totalOpen + 300 - 50);
    await expectLedgerBalanced([s]);
    await expectStockBalanced([item.id]);
  });

  it('the Idempotency-Key: a replay answers the same order; another body is 409; another total is 409 inv_price_changed', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const item = await makeItem({ price: 40 });
    await receive(item.id, 10);
    const key = newKey();
    const req = { studentId: s, lines: [line(item.id, 2)], method: 'cash', expectedTotal: 80 };
    const first = await sell(req, key);
    const again = await sell(req, key);
    expect(again).toMatchObject({ orderId: first.orderId, orderNo: first.orderNo, paymentId: first.paymentId, receiptNo: first.receiptNo });
    expect(await failure(sell({ ...req, lines: [line(item.id, 3)], expectedTotal: 120 }, key))).toMatchObject({
      status: 409, code: 'inv_idempotency_mismatch', details: { fields: ['lines', 'expectedTotal'], orderNo: first.orderNo },
    });
    const orders = await inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from inv_orders where student_id = ${s}`));
    expect(orders!.n).toBe(1);
    expect((await (await import('./fixtures.js')).stockOf(item.id)).onHand).toBe(8);

    const changed = await failure(sell({ ...req, expectedTotal: 70 }));
    expect(changed).toMatchObject({ status: 409, code: 'inv_price_changed', details: { total: 80 } });
    await expectLedgerBalanced([s]);
    await expectStockBalanced([item.id]);
  });

  it('voiding the receipt reopens the book charges; the order stays delivered', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const item = await makeItem({ price: 45 });
    await receive(item.id, 4);
    const r = await sell({ studentId: s, lines: [line(item.id, 2)], method: 'cash', expectedTotal: 90 });
    await inTx((tx) => voidPayment(tx, r.paymentId!, 'إيصال خاطئ', actor));
    const [c] = await bookCharges(r.orderId);
    expect(c).toMatchObject({ amount: 90, paidAmount: 0, state: 'open', payments: null });
    const o = await inTenant(() => one<{ status: string }>(tdb(), sql`select status from inv_orders where id = ${r.orderId}`));
    expect(o!.status).toBe('delivered');
    expect((await balance(s)).totalOpen).toBeGreaterThanOrEqual(90);
    await expectLedgerBalanced([s]);
  });
});

describe.skipIf(!dbUp)('free copies (D6)', () => {
  it('only through an active enrollment matching the item\'s links; one per student; a hand-over takes no money', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    const outsider = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const item = await makeItem({ price: 30, freeForEnrolled: true, groupId: w.groupId });
    await receive(item.id, 5);
    const before = await balance(s);

    const r = await sell({ studentId: s, lines: [line(item.id, 1, true)], expectedTotal: 0 }, newKey(), { collect: false });
    expect(r).toMatchObject({ total: 0, paymentId: null, receiptNo: null, handedOver: 1 });
    expect(await balance(s)).toEqual(before);
    const grants = await inTenant(() => rows<{ state: string; groupId: number }>(tdb(), sql`select state, group_id as "groupId" from inv_free_grants where student_id = ${s} and item_id = ${item.id}`));
    expect(grants).toEqual([{ state: 'given', groupId: w.groupId }]);

    expect(await failure(sell({ studentId: s, lines: [line(item.id, 1, true)], expectedTotal: 0 }))).toMatchObject({ status: 409, code: 'inv_free_given' });
    expect(await failure(sell({ studentId: outsider, lines: [line(item.id, 1, true)], expectedTotal: 0 }))).toMatchObject({ status: 422, code: 'inv_free_not_eligible' });
    expect(await failure(sell({ studentId: s, lines: [line(item.id, 2, true)], expectedTotal: 0 }))).toMatchObject({ status: 422, code: 'inv_free_qty' });
    // a second copy is sold at the price
    const paid = await sell({ studentId: s, lines: [line(item.id, 1)], method: 'cash', expectedTotal: 30 });
    expect(paid.receiptNo).toBeTruthy();
    await expectStockBalanced([item.id]);
    await expectLedgerBalanced([s]);
  });

  it('two hand-overs of the same free copy at once: exactly one is given', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const item = await makeItem({ freeForEnrolled: true, groupId: w.groupId });
    await receive(item.id, 5);
    const results = await Promise.allSettled([1, 2].map(() => sell({ studentId: s, lines: [line(item.id, 1, true)], expectedTotal: 0 })));
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const given = await inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from inv_free_grants where student_id = ${s} and item_id = ${item.id} and state = 'given'`));
    expect(given!.n).toBe(1);
    await expectStockBalanced([item.id]);
  });
});

describe.skipIf(!dbUp)('permissions (controller)', () => {
  it('book:sell without payment:collect hands over free copies only; a teacher-limited user never; the key is required', async () => {
    const w = await makeWorld();
    const s = await makeStudent(w.gradeId);
    await enroll(w.groupId, s);
    const free = await makeItem({ freeForEnrolled: true, groupId: w.groupId });
    const paid = await makeItem({ price: 25 });
    await receive(free.id, 3);
    await receive(paid.id, 3);
    const assistant = roleUser('assistant', 801);
    const asAssistant = <T>(fn: () => Promise<T>) => withTenant(db, async () => fn(), assistant);

    expect(await failure(asAssistant(() => ctl.checkout({ studentId: s, lines: [line(paid.id, 1)], method: 'cash', expectedTotal: 25 }, newKey()))))
      .toMatchObject({ status: 403, code: 'inv_paid_needs_collect' });
    expect(await failure(asAssistant(() => ctl.checkout({ walkIn: { name: null, phone: null }, lines: [line(paid.id, 1)], method: 'cash', expectedTotal: 25 }, newKey()))))
      .toMatchObject({ status: 403, code: 'inv_paid_needs_collect' });
    const ok = await asAssistant(() => ctl.checkout({ studentId: s, lines: [line(free.id, 1, true)], expectedTotal: 0 }, newKey()));
    expect(ok).toMatchObject({ handedOver: 1, paymentId: null });

    expect(await failure(asAssistant(() => ctl.checkout({ studentId: s, lines: [line(free.id, 1, true)], expectedTotal: 0 }, undefined))))
      .toMatchObject({ status: 400, code: 'inv_idempotency_key_required' });

    const teacher = roleUser('teacher', 802, ['book:sell', 'payment:collect']);
    expect(await failure(withTenant(db, async () => ctl.checkout({ studentId: s, lines: [line(paid.id, 1)], method: 'cash', expectedTotal: 25 }, newKey()), teacher)))
      .toMatchObject({ status: 403 });
    expect(await failure(withTenant(db, async () => ctl.posStudent(s), teacher))).toMatchObject({ status: 403 });
    expect(await failure(withTenant(db, async () => ctl.order(ok.orderId), teacher))).toMatchObject({ status: 403 });
    // the secretary sells paid lines; the accountant does not sell
    const sec = await withTenant(db, async () => ctl.checkout({ studentId: s, lines: [line(paid.id, 1)], method: 'cash', expectedTotal: 25 }, newKey()), roleUser('secretary', 803));
    expect(sec.receiptNo).toBeTruthy();
    expect(await failure(withTenant(db, async () => ctl.posStudent(s), roleUser('accountant', 804)))).toMatchObject({ status: 403 });
    await expectStockBalanced([free.id, paid.id]);
  });
});
