/**
 * Books in the ledger (docs/ACCOUNTING.md §7, §11 examples 7–9) through the real inventory services (runInTx: the
 * flusher posts), on the domain test DB (ECMS_DOMAIN_TEST_DB):
 *   - a goods receipt: Dr 1106 / Cr 2105 at the stock's value; paid from a treasury: Dr 2105 / Cr treasury as well;
 *   - a student's paid book: 4104 revenue (its charge), the receipt, COGS at the moving average (Dr 5101 / Cr 1106);
 *   - a free copy: Dr 5102 / Cr 1106; a walk-in sale: treasury / 4104 and its COGS; its return (restocked): the opposite;
 *   - a write-off: Dr 5103; after each step the item's 1106 = round2(on hand × average cost) (the revaluation included).
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { sql } from 'drizzle-orm';
import { round2 } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { registerFreeLinkGuards, registerInventoryHooks } from '../../src/inventory/items.hooks.js';
import { checkout, returnOrder } from '../../src/inventory/sales.js';
import { adjust, receiveGoods } from '../../src/inventory/stock-ops.js';
import { one } from '../../src/modules/billing/sql.js';
import {
  actor, balance, entriesOf, expectLedgerBalanced, expectStudentReconciled, keys, lines, makeGroup, makeStudent, net, shared as w, tag,
} from './fixtures.js';

const need = (t: TestContext) => { if (!w.up) t.skip(); };
const engine = new EngineService();
let world: Awaited<ReturnType<typeof makeGroup>>;
let k: Awaited<ReturnType<typeof keys>>;
let keyN = 0;
const newKey = () => `acc-stock-${tag()}-${++keyN}`;

beforeAll(async () => {
  if (!w.up) return;
  registerDomainHooks();
  registerInventoryHooks();
  registerFreeLinkGuards();
  world = await makeGroup(w);
  k = await keys(w);
});
afterAll(async () => {
  await w.end();
});

async function makeItem(price = 60, free = false): Promise<number> {
  const r = await w.inTenant(() => engine.create('inv-item', {
    nameAr: `مذكرة ${tag()}`, kind: 'handout', price, barcode: null, freeForEnrolled: free, groupId: free ? world.groupId : null,
    subjectId: null, gradeId: null, reorderLevel: 0, allowNegative: false,
  }));
  return r.id;
}

/** The item's ledger value = round2(on hand × average cost). */
async function expectItemReconciled(itemId: number): Promise<number> {
  const s = await w.inTenant(() => one<{ v: number }>(tdb(), sql`select coalesce(sum(round(on_hand * avg_cost, 2)), 0)::float8 as v from inv_stock where item_id = ${itemId}`));
  const ledger = await balance(w, 'inventory', { item: itemId });
  expect(ledger).toBe(round2(s!.v));
  return ledger;
}

describe('books in the ledger', () => {
  it('a goods receipt on account, then one paid from the main treasury', async (t) => {
    need(t);
    const item = await makeItem();
    const g = await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 10, unitCost: 30 }] }, actor));
    expect(net(await entriesOf(w, 'inv_receipt', g.receiptId))).toEqual({ inventory: 300, grni: -300 });
    const paid = await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 10, unitCost: 33 }], paidFromId: k.cash_main }, actor));
    const e = await entriesOf(w, 'inv_receipt', paid.receiptId);
    expect(e.map((x) => x.purpose.replace(/:\d+$/, '')).sort()).toEqual(['paid', 'stock']);
    expect(net(e)).toEqual({ inventory: 330, cash_main: -330 });
    expect(await expectItemReconciled(item)).toBe(630);
    // without cash:transfer a receipt is paid from the main treasury only (never a drawer or the bank)
    const refused = await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 1, unitCost: 30 }], paidFromId: k.bank_main }, actor, { anyTreasury: false }))
      .then(() => null, (e: { getResponse?: () => { code?: string } }) => e.getResponse?.().code);
    expect(refused).toBe('acc_own_drawer_only');
    await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 1, unitCost: 30 }], paidFromId: k.cash_main }, actor, { anyTreasury: false }));
    await expectLedgerBalanced(w);
  });

  it('a student buys a book: revenue 4104, the receipt, COGS at the average; a free copy: 5102', async (t) => {
    need(t);
    const item = await makeItem(60);
    await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 4, unitCost: 35 }] }, actor));
    const s = await makeStudent(w, world.gradeId);
    const r = await w.inTx((tx) => checkout(tx, { studentId: s, lines: [{ itemId: item, qty: 1, free: false }], method: 'cash', expectedTotal: 60 }, newKey(), actor, { collect: true }));
    expect(-(await balance(w, 'rev_books', { student: s }))).toBe(60);
    expect(net(await entriesOf(w, 'payment', r.paymentId!))).toEqual({ cash_main: 60, student_credit: -60 });
    expect(net(await entriesOf(w, 'inv_order', r.orderId))).toEqual({ cogs: 35, inventory: -35 });
    await expectStudentReconciled(w, s);
    expect(await expectItemReconciled(item)).toBe(105);

    const freeItem = await makeItem(40, true);
    await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: freeItem, qty: 2, unitCost: 20 }] }, actor));
    await w.inTx((tx) => tx.execute(sql`insert into enrollments (student_id, group_id, state, start_date) values (${s}, ${world.groupId}, 'active', current_date)`));
    const f = await w.inTx((tx) => checkout(tx, { studentId: s, lines: [{ itemId: freeItem, qty: 1, free: true }], expectedTotal: 0 }, newKey(), actor, { collect: true }));
    expect(net(await entriesOf(w, 'inv_order', f.orderId))).toEqual({ free_copies: 20, inventory: -20 });
    await expectItemReconciled(freeItem);
  });

  it('a walk-in sale and its return (restocked); a write-off', async (t) => {
    need(t);
    const item = await makeItem(50);
    await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 3, unitCost: 10 }] }, actor));
    const sale = await w.inTx((tx) => checkout(tx, { walkIn: { name: 'مشترٍ' }, lines: [{ itemId: item, qty: 2, free: false }], method: 'cash', expectedTotal: 100 }, newKey(), actor, { collect: true }));
    const se = await entriesOf(w, 'cash_sale', sale.cashSaleId!);
    expect(lines(se[0]!)).toEqual([{ account: 'cash_main', debit: 100, credit: 0 }, { account: 'rev_books', debit: 0, credit: 100 }]);
    expect(net(await entriesOf(w, 'inv_order', sale.orderId))).toEqual({ cogs: 20, inventory: -20 });
    const lineId = (await w.inTenant(() => one<{ id: number }>(tdb(), sql`select id from inv_order_lines where order_id = ${sale.orderId}`)))!.id;
    const ret = await w.inTx((tx) => returnOrder(tx, sale.orderId, { lines: [{ lineId, qty: 1 }], restock: true, reason: 'مرتجع سليم', method: 'cash' }, newKey(), actor, { collect: false, refund: true }));
    expect(net(await entriesOf(w, 'cash_sale', ret.cashSaleId!))).toEqual({ cash_main: -50, rev_books: 50 });
    const returnId = (await w.inTenant(() => one<{ id: number }>(tdb(), sql`select id from inv_returns where order_id = ${sale.orderId} order by id desc limit 1`)))!.id;
    expect(net(await entriesOf(w, 'inv_return', returnId))).toEqual({ inventory: 10, cogs: -10 });
    await w.inTx((tx) => adjust(tx, { itemId: item, qty: -1, kind: 'write_off', reason: 'تالف' }, actor));
    expect(await balance(w, 'shrinkage', { item })).toBe(10);
    expect(await expectItemReconciled(item)).toBe(10);
    await expectLedgerBalanced(w);
  });

  it('the moving average\'s rounding is brought back to on hand × average (1106 = Σ stock value)', async (t) => {
    need(t);
    const item = await makeItem(10);
    await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 3, unitCost: 10 }] }, actor));
    await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 3, unitCost: 10.01 }] }, actor));
    for (let i = 0; i < 4; i++) {
      await w.inTx((tx) => checkout(tx, { walkIn: {}, lines: [{ itemId: item, qty: 1, free: false }], method: 'cash', expectedTotal: 10 }, newKey(), actor, { collect: true }));
      await expectItemReconciled(item);
    }
  });
});
