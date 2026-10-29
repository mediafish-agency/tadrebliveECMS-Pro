/**
 * The accounting specs that change center-wide settings, on a database of their own (ECMS_ACC_ISOLATED_DB, default
 * `acc_iso`: `scripts/dev-tenant-db.sh acc_iso`; skipped when it is not there):
 *   - the backfill on a seeded center (docs/ACCOUNTING.md §10): history recorded while the center is not live (charges
 *     due in the past and created then, back-dated receipts, a void, a refund with a deduction, the imported opening
 *     debt, a cancelled charge, books: a receipt, a sale, a walk-in, a write-off) → the dry run writes nothing and
 *     predicts the counts; --apply posts it on the real dates, makes the center live, drains the queue and reconciles
 *     (balanced; 1105 = Σ accrued residuals; 2103 = Σ unallocated + prepaid; 1106 = Σ stock value); a second run posts
 *     nothing;
 *   - the lock date (§8): automatic postings move to the first open day; user documents and manual journals are refused;
 *   - «تتطلب التحصيل النقدي وردية مفتوحة» (§5): cash without an open shift is refused, other methods are not.
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import type { TenantConn } from '../../src/db/types.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { registerFreeLinkGuards, registerInventoryHooks } from '../../src/inventory/items.hooks.js';
import { checkout } from '../../src/inventory/sales.js';
import { adjust, receiveGoods } from '../../src/inventory/stock-ops.js';
import { cancelCharges } from '../../src/modules/billing/ledger.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
import { refundStudent } from '../../src/modules/billing/refunds.js';
import { one, rows } from '../../src/modules/billing/sql.js';
import { runBackfill } from '../../src/accounting/backfill.js';
import { createExpense } from '../../src/accounting/cash-docs.js';
import { createJournal } from '../../src/accounting/journals.js';
import { reconcile } from '../../src/accounting/reconcile.js';
import { closeShift, openShift } from '../../src/accounting/shifts.js';
import { createAccount } from '../../src/accounting/accounts.js';
import {
  actor, entriesOf, entryCount, expectLedgerBalanced, expectStudentReconciled, keys, lines, makeGroup, makeStudent, makeUser, openWorld, setSettings, tag, today,
} from './fixtures.js';

const w = await openWorld(process.env['ECMS_ACC_ISOLATED_DB'] ?? 'acc_iso');
const need = (t: TestContext) => { if (!w.up) t.skip(); };
const engine = new EngineService();
let world: Awaited<ReturnType<typeof makeGroup>>;
let k: Awaited<ReturnType<typeof keys>>;
const d = (n: number) => addDays(today, n);

beforeAll(async () => {
  if (!w.up) return;
  registerDomainHooks();
  registerInventoryHooks();
  registerFreeLinkGuards();
  await setSettings(w, { live: true, lockDate: null, requireShift: false });
  world = await makeGroup(w);
  k = await keys(w);
});
afterAll(async () => {
  if (w.up) await setSettings(w, { live: true, lockDate: null, requireShift: false });
  await w.end();
});

async function charge(studentId: number, kind: string, due: string, amount: number, created: string): Promise<number> {
  const r = await w.inTx((tx) => one<{ id: number }>(tx, sql`
    insert into installments (student_id, kind, due_date, amount, group_id, created_at)
    values (${studentId}, ${kind}, ${due}, ${amount}, ${world.groupId}, (${created}::date + time '10:00') at time zone 'Africa/Cairo') returning id`));
  return r!.id;
}

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const ex = e as { getResponse?: () => { code?: string } };
    if (ex.getResponse) return ex.getResponse().code;
    throw e;
  }
  throw new Error('expected a failure');
};

describe('the backfill of a seeded center', () => {
  it('dry run, apply on the real dates, reconciled, a second run posts nothing', async (t) => {
    need(t);
    await setSettings(w, { live: false });
    // ---- history (nothing posts: the center is not live)
    const a = await makeStudent(w, world.gradeId);
    const reg = await charge(a, 'registration', d(-70), 100, d(-70));
    const m1 = await charge(a, 'monthly', d(-60), 300, d(-70));
    const m2 = await charge(a, 'monthly', d(-30), 300, d(-40));
    const m3 = await charge(a, 'monthly', d(20), 300, today);
    const gone = await charge(a, 'extra', d(-50), 80, d(-55));
    await w.inTx((tx) => cancelCharges(tx, [gone], 'test'));
    const p1 = await w.inTx((tx) => collectPayment(tx, { studentId: a, amount: 400, method: 'cash', paymentDate: d(-65) }, null, actor));
    const p2 = await w.inTx((tx) => collectPayment(tx, { studentId: a, amount: 500, method: 'vodafone_cash', paymentDate: d(-25) }, null, actor));
    const p3 = await w.inTx((tx) => collectPayment(tx, { studentId: a, amount: 50, method: 'cash', paymentDate: d(-10) }, null, actor));
    await w.inTx((tx) => voidPayment(tx, p3.paymentId, 'خطأ', actor));
    const b = await makeStudent(w, world.gradeId);
    await charge(b, 'opening', d(-90), 500, d(-90));
    await w.inTx((tx) => collectPayment(tx, { studentId: b, amount: 700, method: 'cash', paymentDate: d(-80) }, null, actor));
    const rf = await w.inTx((tx) => refundStudent(tx, { studentId: b, amount: 150, deduction: 20, method: 'cash', refundDate: d(-5), reason: 'سبب الاسترداد' }, null, actor));
    const item = (await w.inTenant(() => engine.create('inv-item', { nameAr: `كتاب ${tag()}`, kind: 'book', price: 60, barcode: null, freeForEnrolled: false, reorderLevel: 0, allowNegative: false }))).id;
    await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 10, unitCost: 30 }], receiptDate: d(-50) }, actor));
    await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 5, unitCost: 33 }], paidFromId: k.cash_main }, actor));
    const sale = await w.inTx((tx) => checkout(tx, { studentId: b, lines: [{ itemId: item, qty: 1, free: false }], method: 'cash', expectedTotal: 60 }, `acc-iso-${tag()}`, actor, { collect: true }));
    await w.inTx((tx) => checkout(tx, { walkIn: {}, lines: [{ itemId: item, qty: 2, free: false }], method: 'cash', expectedTotal: 120 }, `acc-iso-${tag()}`, actor, { collect: true }));
    await w.inTx((tx) => adjust(tx, { itemId: item, qty: -1, kind: 'write_off', reason: 'تالف' }, actor));
    expect(await entriesOf(w, 'student', a)).toEqual([]);
    expect(await entriesOf(w, 'payment', p1.paymentId)).toEqual([]);

    // ---- dry run: nothing written, the counts and the reconciliation predicted
    const n0 = await entryCount(w);
    const dry = await w.inTenant(() => runBackfill(tdb() as TenantConn, { dryRun: true }));
    expect(dry.entries).toBeGreaterThan(10);
    expect(dry.reconciliation.checks.filter((c) => c.key !== 'queue' && !c.ok)).toEqual([]);
    expect(await entryCount(w)).toBe(n0);
    expect((await w.inTenant(() => one<{ live: boolean }>(tdb(), sql`select live from acc_settings where id = 1`)))!.live).toBe(false);

    // ---- apply
    const r = await w.inTenant(() => runBackfill(tdb() as TenantConn, { chunk: 7 }));
    expect(r.status.state).toBe('done');
    expect(r.reconciliation.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.reconciliation.ok).toBe(true);
    expect((await w.inTenant(() => one<{ live: boolean; q: number }>(tdb(), sql`select live, (select count(*)::int from acc_queue) as q from acc_settings where id = 1`)))).toEqual({ live: true, q: 0 });

    // the real dates: each charge on its due date (the later of due and created), the receipts on their dates, the void today
    const st = await entriesOf(w, 'student', a);
    const accrualDates = st.filter((e) => e.lines.some((l) => l.account === 'rev_tuition' || l.account === 'rev_registration')).map((e) => e.date);
    expect(accrualDates).toEqual(expect.arrayContaining([d(-70), d(-60), d(-30)]));
    expect(st.every((e) => e.date <= today)).toBe(true);
    expect((await entriesOf(w, 'payment', p1.paymentId))[0]!.date).toBe(d(-65));
    expect((await entriesOf(w, 'payment', p3.paymentId)).map((e) => [e.purpose, e.date])).toEqual([['collect', d(-10)], ['void', today]]);
    expect((await entriesOf(w, 'refund', rf.refundId))[0]!.date).toBe(d(-5));
    expect(lines((await entriesOf(w, 'payment', p2.paymentId))[0]!)[0]!.account).toBe('wallet_main');
    // the prepaid part of p2 (on November's charge m3, not due) stays in 2103; the cancelled charge was never revenue
    expect(await expectStudentReconciled(w, a)).toEqual({ ar: 0, credit: 200 });
    await expectStudentReconciled(w, b);
    expect((await entriesOf(w, 'inv_order', sale.orderId)).length).toBe(1);
    await expectLedgerBalanced(w);
    void reg; void m1; void m2; void m3;

    // ---- again: nothing new
    const n1 = await entryCount(w);
    const again = await w.inTenant(() => runBackfill(tdb() as TenantConn, {}));
    expect(again.entries).toBe(0);
    expect(await entryCount(w)).toBe(n1);
    expect(again.reconciliation.ok).toBe(true);
  });
});

describe('the lock date', () => {
  it('automatic postings move past it; dated documents and manual journals are refused; the database refuses the rest', async (t) => {
    need(t);
    const lock = d(-2);
    await setSettings(w, { lockDate: lock });
    try {
      const s = await makeStudent(w, world.gradeId);
      await charge(s, 'monthly', d(-5), 300, d(-5));
      const p = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'cash', paymentDate: d(-3) }, null, actor));
      expect((await entriesOf(w, 'payment', p.paymentId))[0]!.date).toBe(d(-1));
      for (const e of await entriesOf(w, 'student', s)) expect(e.date > lock).toBe(true);
      await expectStudentReconciled(w, s);
      expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: 10, date: lock, treasuryId: k.cash_main }, `acc-iso-${tag()}`, { userId: 1, canApprove: true, canTransfer: true })))).toBe('acc_period_locked');
      expect(await failure(w.inTx((tx) => createJournal(tx, { date: lock, memo: 'قيد في فترة مغلقة', lines: [{ accountId: k.owner_current, debit: 5 }, { accountId: k.cash_main, credit: 5 }] }, `acc-iso-${tag()}`, { userId: 1 }, 'ar')))).toBe('acc_period_locked');
      const refused = await w.inTx(async (tx) => {
        try {
          await tx.transaction(async (sp) => {
            await sp.execute(sql`insert into acc_entries (entry_date, kind, source_type, source_id, purpose, total) values (${lock}, 'manual', 'test', 1, 'x', 1)`);
          });
          return null;
        } catch (err) {
          return String((err as { cause?: { message?: string } }).cause?.message ?? err);
        }
      });
      expect(refused).toMatch(/locked period/);
    } finally {
      await setSettings(w, { lockDate: null });
    }
  });
});

describe('«تتطلب التحصيل النقدي وردية مفتوحة»', () => {
  it('cash without an open shift is refused (receipts, expenses at the desk); other methods pass; with a shift it attaches', async (t) => {
    need(t);
    await setSettings(w, { requireShift: true });
    try {
      const u = await makeUser(w, 'كاشير');
      const s = await makeStudent(w, world.gradeId);
      await charge(s, 'monthly', today, 300, today);
      const who = { userId: u, ip: null };
      expect(await failure(w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'cash' }, null, who)))).toBe('acc_shift_required');
      expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: 10 }, `acc-iso-${tag()}`, { userId: u, canApprove: false, canTransfer: false })))).toBe('acc_shift_required');
      await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 50, method: 'instapay' }, null, who));
      const drawer = (await w.inTx((tx) => createAccount(tx, { code: `11029${Date.now() % 100000}`.slice(0, 12), nameAr: `صندوق ${tag()}`, parentId: k.drawers, treasuryKind: 'drawer' }, { userId: 1 }))).id;
      const sh = await w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: u }, 'ar'));
      const p = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'cash' }, null, who));
      expect((await w.inTenant(() => one<{ s: number }>(tdb(), sql`select session_id as s from payments where id = ${p.paymentId}`)))!.s).toBe(sh.id);
      await w.inTx((tx) => closeShift(tx, sh.id, { counted: 100 }, { userId: u, canCloseOthers: false }, 'ar'));
      await expectStudentReconciled(w, s);
    } finally {
      await setSettings(w, { requireShift: false });
    }
  });

  it('the whole center reconciles after everything above', async (t) => {
    need(t);
    const r = await w.inTenant(() => reconcile(tdb() as TenantConn));
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    void rows;
  });
});
