/**
 * The accounting specs that change center-wide settings, on a database of their own (ECMS_ACC_ISOLATED_DB, default
 * `acc_iso`: `scripts/dev-tenant-db.sh acc_iso`; skipped when it is not there):
 *   - a center with history before the go-live step (docs/ACCOUNTING.md §10): shifts and cash documents refused
 *     (acc_not_live), receipts working without a shift; the backfill's dry run (chunked, nothing written, the subledger
 *     identities), --apply on the real dates (backfilled, NOT live), the go-live step (each treasury's real balance, the
 *     difference against 3102), a second backfill posts nothing, a second go-live refused;
 *   - the lock date; «تتطلب التحصيل النقدي وردية مفتوحة» at the reception only (`other` included);
 *   - the flusher: a fault in its probe never loses the business write (the close drains the shift's queued receipt), a
 *     failing flusher without a savepoint fails the request loudly; the sweep retries row by row; a receipt's void racing
 *     its collect still posts (postOrFind); a method mapped to an archived account falls back to the main treasury with an
 *     alert; orphan attachments are cleaned.
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, round2 } from '@ecms/shared';
import { tdb, registerBeforeCommit, unregisterBeforeCommit } from '../../src/core/tenancy/tenant-context.js';
import type { TenantConn } from '../../src/db/types.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { registerFreeLinkGuards, registerInventoryHooks } from '../../src/inventory/items.hooks.js';
import { checkout } from '../../src/inventory/sales.js';
import { adjust, receiveGoods } from '../../src/inventory/stock-ops.js';
import { cancelCharges } from '../../src/modules/billing/ledger.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
import { refundStudent } from '../../src/modules/billing/refunds.js';
import { one } from '../../src/modules/billing/sql.js';
import { runBackfill } from '../../src/accounting/backfill.js';
import { createExpense } from '../../src/accounting/cash-docs.js';
import { goLive, goLiveState } from '../../src/accounting/golive.js';
import { deleteOrphanAttachments } from '../../src/accounting/jobs.js';
import { createJournal } from '../../src/accounting/journals.js';
import { postPayment } from '../../src/accounting/documents.js';
import { postingContext } from '../../src/accounting/post.js';
import { accFlushTestHooks, drainQueue } from '../../src/accounting/queue.js';
import { reconcile } from '../../src/accounting/reconcile.js';
import { closeShift, openShift } from '../../src/accounting/shifts.js';
import { archiveAccount, createAccount, saveSettings } from '../../src/accounting/accounts.js';
import {
  actor, balance, entriesOf, entryCount, expectLedgerBalanced, expectStudentReconciled, keys, lines, makeGroup, makeStudent, makeUser, openWorld, setSettings, tag, today,
} from './fixtures.js';

const w = await openWorld(process.env['ECMS_ACC_ISOLATED_DB'] ?? 'acc_iso');
const need = (t: TestContext) => { if (!w.up) t.skip(); };
const engine = new EngineService();
let world: Awaited<ReturnType<typeof makeGroup>>;
let k: Awaited<ReturnType<typeof keys>>;
const d = (n: number) => addDays(today, n);
const boss = () => ({ userId: actor.userId, ip: null, canApprove: true, canTransfer: true });
let n = 0;
const key = () => `acc-iso-${tag()}-${++n}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  accFlushTestHooks.probeFault = null;
  accFlushTestHooks.rowFault = null;
  if (w.up) await setSettings(w, { live: true, lockDate: null, requireShift: false });
  await w.end();
});

async function charge(studentId: number, kind: string, due: string, amount: number, created: string): Promise<number> {
  const r = await w.inTx((tx) => one<{ id: number }>(tx, sql`
    insert into installments (student_id, kind, due_date, amount, group_id, created_at)
    values (${studentId}, ${kind}, ${due}, ${amount}, ${world.groupId}, (${created}::date + time '10:00') at time zone 'Africa/Cairo') returning id`));
  return r!.id;
}

const failure = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
  } catch (e) {
    const ex = e as { getResponse?: () => { code?: string } };
    if (ex.getResponse) return ex.getResponse().code;
    throw e;
  }
  throw new Error('expected a failure');
};

async function newDrawer(): Promise<number> {
  return (await w.inTx((tx) => createAccount(tx, { code: `11029${Date.now() % 1_000_000}${++n}`.slice(0, 12), nameAr: `صندوق ${tag()}`, parentId: k.drawers, treasuryKind: 'drawer' }, { userId: actor.userId }))).id;
}

describe('a center with history: backfill, then the go-live step', () => {
  it('not live: no shifts nor cash documents, receipts work; dry run, apply, go-live with the real balances, reruns', async (t) => {
    need(t);
    await w.inTx((tx) => tx.execute(sql`update acc_settings set live = false, backfilled_at = null, went_live_at = null, backfill_cursor = '{}'::jsonb, require_shift = true where id = 1`));
    try {
      const u = await makeUser(w, 'كاشير');
      const drawer = await newDrawer();
      expect(await failure(w.atPos((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: u }, 'ar')))).toBe('acc_not_live');
      expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: 5, treasuryId: k.cash_main }, key(), boss())))).toBe('acc_not_live');
      // ---- history (nothing posts: the center is not live); a receipt at the reception works without a shift
      const a = await makeStudent(w, world.gradeId);
      await charge(a, 'registration', d(-70), 100, d(-70));
      await charge(a, 'monthly', d(-60), 300, d(-70));
      await charge(a, 'monthly', d(-30), 300, d(-40));
      await charge(a, 'monthly', d(20), 300, today);
      const gone = await charge(a, 'extra', d(-50), 80, d(-55));
      await w.inTx((tx) => cancelCharges(tx, [gone], 'test'));
      const p1 = await w.inTx((tx) => collectPayment(tx, { studentId: a, amount: 400, method: 'cash', paymentDate: d(-65) }, null, actor));
      const p2 = await w.inTx((tx) => collectPayment(tx, { studentId: a, amount: 500, method: 'vodafone_cash', paymentDate: d(-25) }, null, actor));
      const p3 = await w.atPos((tx) => collectPayment(tx, { studentId: a, amount: 50, method: 'cash', paymentDate: d(-10) }, null, { userId: u, ip: null }));
      await w.inTx((tx) => voidPayment(tx, p3.paymentId, 'خطأ', actor));
      const b = await makeStudent(w, world.gradeId);
      await charge(b, 'opening', d(-90), 500, d(-90));
      await w.inTx((tx) => collectPayment(tx, { studentId: b, amount: 700, method: 'cash', paymentDate: d(-80) }, null, actor));
      const rf = await w.inTx((tx) => refundStudent(tx, { studentId: b, amount: 150, deduction: 20, method: 'cash', refundDate: d(-5), reason: 'سبب الاسترداد' }, null, actor));
      const item = (await w.inTenant(() => engine.create('inv-item', { nameAr: `كتاب ${tag()}`, kind: 'book', price: 60, barcode: null, freeForEnrolled: false, reorderLevel: 0, allowNegative: false }))).id;
      await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 10, unitCost: 30 }], receiptDate: d(-50) }, actor));
      await w.inTx((tx) => receiveGoods(tx, { lines: [{ itemId: item, qty: 5, unitCost: 33 }], paidFromId: k.cash_main }, actor));
      await w.inTx((tx) => checkout(tx, { studentId: b, lines: [{ itemId: item, qty: 1, free: false }], method: 'cash', expectedTotal: 60 }, key(), actor, { collect: true }));
      await w.inTx((tx) => checkout(tx, { walkIn: {}, lines: [{ itemId: item, qty: 2, free: false }], method: 'cash', expectedTotal: 120 }, key(), actor, { collect: true }));
      await w.inTx((tx) => adjust(tx, { itemId: item, qty: -1, kind: 'write_off', reason: 'تالف' }, actor));
      // a refund row written around the money services: no sources (a broken identity), voided below
      const broken = (await w.inTx((tx) => one<{ id: number }>(tx, sql`
        insert into refunds (refund_no, student_id, amount, method, reason, breakdown) values (${`RF-T-${tag()}`}, ${b}, 5, 'cash', 'fixture', '{}'::jsonb) returning id`)))!.id;
      expect(await entriesOf(w, 'student', a)).toEqual([]);

      // ---- dry run: chunked, nothing written, the broken identity reported
      const n0 = await entryCount(w);
      const dry = await w.inTenant(() => runBackfill(tdb() as TenantConn, { dryRun: true, chunk: 3 }));
      expect(dry.entries).toBeGreaterThan(10);
      expect(dry.errors).toEqual([]);
      expect(dry.invariants.map((x) => [x.kind, x.id])).toContainEqual(['refund', broken]);
      expect(dry.ok).toBe(false);
      expect(await entryCount(w)).toBe(n0);
      await w.inTx((tx) => tx.execute(sql`update refunds set state = 'void', voided_at = now(), void_reason = 'fixture' where id = ${broken}`));
      expect((await w.inTenant(() => runBackfill(tdb() as TenantConn, { dryRun: true }))).invariants.filter((x) => x.id === broken)).toEqual([]);

      // ---- apply: on the real dates, backfilled but not live
      const r = await w.inTenant(() => runBackfill(tdb() as TenantConn, { chunk: 7 }));
      expect(r.status.state).toBe('done');
      expect(r.reconciliation!.checks.filter((c) => c.key !== 'queue' && !c.ok)).toEqual([]);
      expect(r.ok).toBe(true);
      const st = await w.inTenant(() => goLiveState(tdb() as TenantConn));
      expect(st.stage).toBe('opening');
      expect((await entriesOf(w, 'payment', p1.paymentId))[0]!.date).toBe(d(-65));
      expect((await entriesOf(w, 'payment', p3.paymentId)).map((e) => [e.purpose, e.date])).toEqual([['collect', d(-10)], ['void', today]]);
      expect((await entriesOf(w, 'refund', rf.refundId))[0]!.date).toBe(d(-5));
      expect(lines((await entriesOf(w, 'payment', p2.paymentId))[0]!)[0]!.account).toBe('wallet_main');
      expect(lines((await entriesOf(w, 'payment', p3.paymentId))[0]!)[0]!.account).toBe('cash_main'); // not live: no shift
      expect(await expectStudentReconciled(w, a)).toEqual({ ar: 0, credit: 200 });
      await expectStudentReconciled(w, b);

      // ---- the go-live step: the owner counts 300 less cash than the books say and 50 more in the bank
      expect(await failure(w.atPos((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: u }, 'ar')))).toBe('acc_not_live');
      const cash = st.treasuries.find((x) => x.id === k.cash_main)!.ledger;
      const bank = st.treasuries.find((x) => x.id === k.bank_main)!.ledger;
      const owner0 = await balance(w, 'owner_current');
      const entry = await w.inTx((tx) => goLive(tx, { balances: [{ accountId: k.cash_main, amount: round2(cash - 300) }, { accountId: k.bank_main, amount: round2(bank + 50) }] }, { userId: actor.userId }));
      expect(entry).toBeTruthy();
      expect(await balance(w, 'cash_main')).toBe(round2(cash - 300));
      expect(await balance(w, 'bank_main')).toBe(round2(bank + 50));
      expect(round2((await balance(w, 'owner_current')) - owner0)).toBe(250);
      expect((await w.inTenant(() => goLiveState(tdb() as TenantConn))).stage).toBe('live');
      expect(await failure(w.inTx((tx) => goLive(tx, { balances: [] }, { userId: actor.userId })))).toBe('acc_already_live');

      // ---- again: nothing new; the whole center reconciles
      const n1 = await entryCount(w);
      const again = await w.inTenant(() => runBackfill(tdb() as TenantConn, {}));
      expect(again.entries).toBe(0);
      expect(await entryCount(w)).toBe(n1);
      expect(again.ok).toBe(true);
      await expectLedgerBalanced(w);
    } finally {
      await w.inTx((tx) => tx.execute(sql`update acc_settings set live = true, require_shift = false where id = 1`));
    }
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
      expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: 10, date: lock, treasuryId: k.cash_main }, key(), boss())))).toBe('acc_period_locked');
      expect(await failure(w.inTx((tx) => createJournal(tx, { date: lock, memo: 'قيد في فترة مغلقة', lines: [{ accountId: k.owner_current, debit: 5 }, { accountId: k.cash_main, credit: 5 }] }, key(), { userId: actor.userId }, 'ar')))).toBe('acc_period_locked');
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

describe('«تتطلب التحصيل النقدي وردية مفتوحة»: at the reception only', () => {
  it('at the reception cash and `other` need a shift, a wallet does not; the back office takes cash without one', async (t) => {
    need(t);
    await setSettings(w, { requireShift: true });
    try {
      const u = await makeUser(w, 'كاشير');
      const s = await makeStudent(w, world.gradeId);
      await charge(s, 'monthly', today, 900, today);
      const who = { userId: u, ip: null };
      expect(await failure(w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'cash' }, null, who)))).toBe('acc_shift_required');
      expect(await failure(w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'other' }, null, who)))).toBe('acc_shift_required');
      await w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 50, method: 'vodafone_cash' }, null, who));
      const back = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 60, method: 'cash' }, null, who));
      expect(lines((await entriesOf(w, 'payment', back.paymentId))[0]!)[0]!.account).toBe('cash_main');
      const drawer = await newDrawer();
      const sh = await w.atPos((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: u }, 'ar'));
      const p = await w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'cash' }, null, who));
      const q = await w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 40, method: 'other' }, null, who));
      const sess = await w.inTenant(() => one<{ a: number; b: number }>(tdb(), sql`
        select (select session_id from payments where id = ${p.paymentId}) as a, (select session_id from payments where id = ${q.paymentId}) as b`));
      expect(sess).toEqual({ a: sh.id, b: sh.id });
      await w.atPos((tx) => closeShift(tx, sh.id, { counted: 140 }, { userId: u, canCloseOthers: false }, 'ar'));
      await expectStudentReconciled(w, s);
    } finally {
      await setSettings(w, { requireShift: false });
    }
  });
});

describe('the outbox under faults', () => {
  it('a fault in the flusher keeps the receipt (queued); the close drains it; a failing flusher without a savepoint fails the request', async (t) => {
    need(t);
    const u = await makeUser(w, 'كاشير');
    const s = await makeStudent(w, world.gradeId);
    await charge(s, 'monthly', today, 500, today);
    const drawer = await newDrawer();
    const sh = await w.atPos((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: u }, 'ar'));
    accFlushTestHooks.probeFault = () => {
      throw new Error('injected probe fault');
    };
    let pid = 0;
    try {
      pid = (await w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 120, method: 'cash' }, null, { userId: u, ip: null }))).paymentId;
    } finally {
      accFlushTestHooks.probeFault = null;
    }
    expect(await w.inTenant(() => one<{ s: number }>(tdb(), sql`select session_id as s from payments where id = ${pid}`))).toEqual({ s: sh.id });
    expect(await entriesOf(w, 'payment', pid)).toEqual([]);
    expect((await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from acc_queue where kind = 'payment' and ref_id = ${pid}`)))!.n).toBe(1);
    const rep = await w.atPos((tx) => closeShift(tx, sh.id, { counted: 120 }, { userId: u, canCloseOthers: false }, 'ar'));
    expect(rep.shift).toMatchObject({ expected: 120, variance: 0 });
    expect(await balance(w, drawer)).toBe(120);
    expect((await entriesOf(w, 'payment', pid)).length).toBe(1);
    await w.inTenant(() => drainQueue(tdb() as TenantConn));
    await expectStudentReconciled(w, s);

    // a flusher without a savepoint that throws: the request fails, nothing commits
    const bad = { always: true, hasDbWork: () => false, flush: async () => { throw new Error('flusher broke'); } };
    registerBeforeCommit(bad);
    try {
      const before = (await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from payments where student_id = ${s}`)))!.n;
      await expect(w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 10, method: 'cash' }, null, actor))).rejects.toThrow(/flusher broke/);
      expect((await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from payments where student_id = ${s}`)))!.n).toBe(before);
    } finally {
      unregisterBeforeCommit(bad);
    }
  });

  it('the sweep retries row by row: one failing row never holds back the others', async (t) => {
    need(t);
    const ids = [await makeStudent(w, world.gradeId), await makeStudent(w, world.gradeId), await makeStudent(w, world.gradeId)];
    await w.inTx(async (tx) => {
      for (const id of ids) await tx.execute(sql`insert into acc_queue (kind, ref_id, tx_id) values ('student', ${id}, 0) on conflict do nothing`);
    });
    accFlushTestHooks.rowFault = (rows) => {
      if (rows.some((r) => r.kind === 'student' && r.refId === ids[1])) throw new Error('injected row fault');
    };
    try {
      await w.inTenant(() => drainQueue(tdb() as TenantConn));
    } finally {
      accFlushTestHooks.rowFault = null;
    }
    const left = await w.inTenant(() => one<{ ids: number[]; err: string | null; tries: number }>(tdb(), sql`
      select array_agg(ref_id::int order by ref_id) as ids, max(last_error) as err, max(tries)::int as tries from acc_queue where kind = 'student' and ref_id = any(${`{${ids.join(',')}}`}::bigint[])`));
    expect(left).toEqual({ ids: [ids[1]], err: 'injected row fault', tries: 1 });
    await w.inTenant(() => drainQueue(tdb() as TenantConn));
  });

  it('a void racing its receipt\'s first posting still posts the void (the collect re-read, never skipped)', async (t) => {
    need(t);
    const s = await makeStudent(w, world.gradeId);
    await charge(s, 'monthly', today, 300, today);
    await setSettings(w, { live: false });
    const p = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'cash' }, null, actor));
    await setSettings(w, { live: true });
    // A posts the collect and holds its transaction open; meanwhile the void commits and its flush meets A's collect
    const a = w.inTx(async (tx) => {
      await postPayment(tx, await postingContext(tx), p.paymentId);
      await sleep(400);
    });
    await sleep(100);
    await w.inTx((tx) => voidPayment(tx, p.paymentId, 'سباق', actor));
    await a;
    expect((await entriesOf(w, 'payment', p.paymentId)).map((e) => e.purpose)).toEqual(['collect', 'void']);
    await w.inTenant(() => drainQueue(tdb() as TenantConn));
    await expectStudentReconciled(w, s);
  });

  it('a method mapped to an archived account falls back to the main treasury with an alert; the map guards its accounts', async (t) => {
    need(t);
    const acc = (await w.inTx((tx) => createAccount(tx, { code: `11039${Date.now() % 1_000_000}`.slice(0, 12), nameAr: `بنك ${tag()}`, parentId: k.banks, treasuryKind: 'bank' }, { userId: actor.userId }))).id;
    await w.inTx((tx) => saveSettings(tx, { methodAccounts: { card: acc } }, { userId: actor.userId }));
    expect(await failure(w.inTx((tx) => archiveAccount(tx, acc, false, { userId: actor.userId })))).toBe('acc_method_account');
    await w.inTx((tx) => tx.execute(sql`update acc_accounts set active = false where id = ${acc}`)); // around the guard
    try {
      const s = await makeStudent(w, world.gradeId);
      await charge(s, 'monthly', today, 300, today);
      const p = await w.inTx((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'card' }, null, actor));
      expect(lines((await entriesOf(w, 'payment', p.paymentId))[0]!)[0]!.account).toBe('cash_main');
      const alert = await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from audit_log where model = 'acc-alert' and action = 'method_fallback' and record_id = ${acc}`));
      expect(alert!.n).toBeGreaterThan(0);
    } finally {
      await w.inTx((tx) => tx.execute(sql`update acc_accounts set active = true where id = ${acc}`));
      await w.inTx((tx) => saveSettings(tx, { methodAccounts: { card: k.bank_main } }, { userId: actor.userId }));
    }
  });

  it('orphan attachments are deleted by the daily pass; one an expense holds stays', async (t) => {
    need(t);
    const ids = await w.inTx(async (tx) => {
      const old = (await one<{ id: number }>(tx, sql`insert into acc_attachments (mime, size, data, created_by, created_at) values ('image/png', 1, '\\x00'::bytea, ${actor.userId}, now() - interval '2 days') returning id`))!.id;
      const held = (await one<{ id: number }>(tx, sql`insert into acc_attachments (mime, size, data, created_by, created_at) values ('image/png', 1, '\\x00'::bytea, ${actor.userId}, now() - interval '2 days') returning id`))!.id;
      const fresh = (await one<{ id: number }>(tx, sql`insert into acc_attachments (mime, size, data, created_by) values ('image/png', 1, '\\x00'::bytea, ${actor.userId}) returning id`))!.id;
      return { old, held, fresh };
    });
    await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: 3, treasuryId: k.cash_main, attachmentId: ids.held }, key(), boss()));
    const other = await makeUser(w, 'غيره');
    expect(await failure(w.inTx((tx) => createExpense(tx, { categoryId: k.exp_misc, amount: 3, treasuryId: k.cash_main, attachmentId: ids.fresh }, key(), { ...boss(), userId: other })))).toBe('acc_attachment_not_yours');
    await w.inTenant(() => deleteOrphanAttachments(tdb() as TenantConn));
    const left = await w.inTenant(() => one<{ ids: number[] }>(tdb(), sql`select array_agg(id order by id) as ids from acc_attachments where id = any(${`{${Object.values(ids).join(',')}}`}::int[])`));
    expect(left!.ids).toEqual([ids.held, ids.fresh].sort((x, y) => x - y));
  });

  it('the whole center reconciles after everything above', async (t) => {
    need(t);
    await w.inTenant(() => drainQueue(tdb() as TenantConn));
    const r = await w.inTenant(() => reconcile(tdb() as TenantConn));
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
});
