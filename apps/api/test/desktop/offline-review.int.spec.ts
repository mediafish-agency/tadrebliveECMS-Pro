/**
 * What the independent review of the offline server found (docs/DESKTOP-OFFLINE-PLAN.md §9), each as the scenario it described, over HTTP with the
 * real guards (mobile/staff-world.ts): late numbers, revenue that must not go backwards, a shift's order, held operations, a sale's date, passing
 * failures, a shift's numbers next to an online one; who an operation names, money going out, a PC's profile, a PIN's owner, a revoked PC; and what
 * could never apply. The second review: one box of cash, cash that was refused, a transfer counted once, forged authors, how much a PC can leave, a
 * shift's report. Where these use real counts, they set the drawer's balance against what is physically in it, and 5209 against nothing.
 */
import { listing, openWorld, sql, freshIp, type Center, type World } from '../mobile/staff-world.js';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addDays, cairoToday, DESKTOP_PATHS, OFFLINE_LIMITS, OFFLINE_OP_VERSION, OFFLINE_PATHS as P,
  type OfflineBatchResponse, type OfflineOp, type OfflineOpResult, type OfflineReviewPage, type OfflineReviewRow, type OfflineSnapshot, type PcApprovalCreateResponse, type PcRedeemResponse,
} from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { ctx, runInTx } from '../../src/core/tenancy/tenant-context.js';
import { SEED_GRADES, SEED_PLANS, SEED_SEQUENCES } from '../../src/db/seed-data.js';
import { nextSequence } from '../../src/db/sequences.js';
import { platformDb } from '../../src/db/platform-db.js';
import { tenants } from '../../src/db/platform.schema.js';
import { grades, offlineOps, paymentPlans, sequences } from '../../src/db/tenant.schema.js';
import { createIncome, spentToday } from '../../src/accounting/cash-docs.js';
import { postingContext } from '../../src/accounting/post.js';
import { closeShift, openShift, shiftCash, shiftReport } from '../../src/accounting/shifts.js';
import { syncStudents } from '../../src/accounting/sync-students.js';
import { collectPayment } from '../../src/modules/billing/payments.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { applyByManager, isTransient, opHash } from '../../src/modules/offline/ops.js';
import { opProof, pinKey, pinVerifier, snapshotVerifier } from '../../src/modules/offline/pins.js';
import { gzipSnapshot } from '../../src/modules/offline/snapshot.js';
import { testOwner, withTenant } from '../helpers/tenant-ctx.js';
import { basics, createGroup, createStudents, createTeacher, enroll, type Basics } from '../domain/sessions/fixtures.js';

const w: World = await openWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const today = cairoToday();
const year = Number(today.slice(0, 4));
const lastYear = year - 1;
const row = <T>(r: { rows: unknown[] }): T => r.rows[0] as T;

let b: Basics;
let pc: string;
let epoch: string;
let secretary: number;
let admin: string;

async function approve(name: string, c: Center = w.c1, profile = 'reception'): Promise<string> {
  const a = await w.webToken(c, 'admin');
  const made = await w.call<PcApprovalCreateResponse & { code: string }>('POST', DESKTOP_PATHS.pcApprovals, { center: c, token: a, body: { name, profile } });
  const r = await w.call<PcRedeemResponse>('POST', DESKTOP_PATHS.redeem, { center: c, ip: freshIp(), body: { code: made.body.code, appVersion: '0.3.0' } });
  return r.body.token;
}

/** Everyone in the world has a PIN, and what they send carries its proof, as the app does once they have signed in. */
const pinKeys = new Map<number, Buffer>();
const signed = (o: OfflineOp): OfflineOp => {
  const key = o.proof === undefined ? pinKeys.get(o.staffId) : undefined;
  return key ? { ...o, proof: opProof(key, o.id, opHash(o)) } : o;
};
async function givePins(c: Center): Promise<void> {
  for (const u of [c.users.owner, c.users.admin, c.users.secretary, c.users.teacher, c.users.accountant]) {
    const verifier = await pinVerifier('1234');
    await c.db.execute(sql`insert into staff_pins (user_id, verifier) values (${u}, ${verifier}) on conflict (user_id) do update set verifier = excluded.verifier`);
    pinKeys.set(u, (await pinKey('1234', verifier))!);
  }
}

function op(kind: string, body: Record<string, unknown>, o: Partial<OfflineOp> = {}): OfflineOp {
  return { id: randomUUID(), v: OFFLINE_OP_VERSION, kind, staffId: secretary, at: new Date().toISOString(), offsetMs: 0, no: null, body, ...o };
}

async function send(ops: OfflineOp[], token = pc): Promise<OfflineOpResult[]> {
  const r = await w.call<OfflineBatchResponse>('POST', P.ops, { center: w.c1, ip: freshIp(), headers: { authorization: `Bearer ${token}` }, body: { epoch, ops: ops.map(signed) } });
  expect(r.status, r.text.slice(0, 300)).toBe(200);
  return r.body.results;
}
const one = async (o: OfflineOp, token = pc): Promise<OfflineOpResult> => (await send([o], token))[0]!;

/** The raw bytes: the world's own call reads text. */
const snapshotOf = (token: string): Promise<OfflineSnapshot> => new Promise((done, fail) => {
  const req = httpRequest({ host: '127.0.0.1', port: w.port, method: 'GET', path: P.snapshot, headers: { host: w.c1.host, 'x-forwarded-for': freshIp(), authorization: `Bearer ${token}` } }, (res) => {
    const parts: Buffer[] = [];
    res.on('data', (d: Buffer) => parts.push(d));
    res.on('end', () => {
      try {
        expect(res.statusCode).toBe(200);
        done(JSON.parse(gunzipSync(Buffer.concat(parts)).toString('utf8')) as OfflineSnapshot);
      } catch (e) {
        fail(e);
      }
    });
  });
  req.on('error', fail);
  req.end();
});

const owing = async (amount: number, date = addDays(today, -1)): Promise<number> => {
  const [s] = await createStudents(w.c1.db, b, 1);
  await w.c1.db.execute(sql`insert into installments (student_id, kind, seq_no, due_date, amount) values (${s!}, 'extra', 1, ${date}::date, ${amount})`);
  return s!;
};

const drawer = async (): Promise<number> => row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where system_key = 'drawer_main'`)).id;
const balanceOf = async (key: string): Promise<number> => row<{ b: number }>(await w.c1.db.execute(sql`
  select coalesce(sum(l.debit - l.credit), 0)::float8 as b from acc_lines l join acc_accounts a on a.id = l.account_id where a.system_key = ${key}`)).b;
const drawerBalance = (): Promise<number> => balanceOf('drawer_main');

async function setAccess(access: string, status = 'active'): Promise<void> {
  await platformDb().update(tenants).set({ access: access as 'full', status: status as 'active' }).where(eq(tenants.id, w.c1.tenant.id));
  w.app.get(TenantResolver).clear();
}

const opRow = async (id: string) => row<{ id: number; state: string; applied: boolean; open: boolean; reason: string | null; code: string | null; result: Record<string, unknown> | null }>(
  await w.c1.db.execute(sql`select id, state, applied, open, reason, code, result from offline_ops where op_uuid = ${id} and conflict_of is null`));
const resolve = (id: number, body: Record<string, unknown>) => w.call<OfflineReviewRow & { code?: string }>('POST', P.reviewResolve(id), { center: w.c1, token: admin, body });
const review = async () => (await w.call<OfflineReviewPage>('GET', `${P.review}?open=true`, { center: w.c1, token: admin })).body;

const ago = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();
const firstCategory = async (category: 'expense' | 'income'): Promise<number> =>
  row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where category = ${category} and not is_group and active order by id limit 1`)).id;

const newItem = async (price: number, onHand: number, cost = 0): Promise<number> => {
  const code = `IT${Math.random().toString(36).slice(2, 9)}`;
  const it = row<{ id: number }>(await w.c1.db.execute(sql`
    insert into inv_items (code, name_ar, barcode, barcode_type, price) values (${code}, 'كتاب', ${code}, 'internal', ${price}) returning id`)).id;
  const loc = row<{ id: number }>(await w.c1.db.execute(sql`select id from inv_locations order by id limit 1`)).id;
  await w.c1.db.execute(sql`insert into inv_stock (item_id, location_id, on_hand, avg_cost) values (${it}, ${loc}, ${onHand}, ${cost})`);
  return it;
};

/** An online «إيراد متنوع»: this world has no online accounting routes, and a request's context is all the service needs. */
const onlineIncome = async (amount: number, treasuryId?: number) => {
  const categoryId = await firstCategory('income');
  return withTenant(w.c1.db, () => runInTx((tx) => createIncome(tx, { categoryId, amount, treasuryId }, `k-${randomUUID()}`, { userId: w.c1.users.owner, canApprove: true, canTransfer: true })));
};

const accountOf = async (key: string): Promise<number> => row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where system_key = ${key}`)).id;
/** What the books say: the drawer, 5209 and the main treasury, to set against what is physically there. */
const books = async () => ({ drawer: await drawerBalance(), overShort: await balanceOf('cash_over_short'), main: await balanceOf('cash_main') });

/** The online side of a drawer, through the services: this world has no online accounting routes, and a request's context is all they need. */
const as = (id: number) => ({ ...testOwner, id });
const onlineOpen = async (userId: number, openingFloat: number, floatReason?: string) => {
  const drawerId = await drawer();
  return withTenant(w.c1.db, () => runInTx((tx) => openShift(tx, { drawerId, openingFloat, floatReason }, { userId }, 'ar')), as(userId));
};
const onlineClose = (id: number, counted: number, by: number = w.c1.users.owner, varianceReason?: string) =>
  withTenant(w.c1.db, () => runInTx((tx) => closeShift(tx, id, { counted, varianceReason }, { userId: by, canCloseOthers: true }, 'ar')), as(by));
/** A cash receipt at the desk: its student. */
const onlineTake = async (userId: number, amount: number): Promise<number> => {
  const studentId = await owing(amount);
  await withTenant(w.c1.db, () => runInTx((tx) => collectPayment(tx, { studentId, amount, method: 'cash' }, `k-${randomUUID()}`, { userId })), as(userId));
  return studentId;
};

/** A whole shift of `at`: every yearly number a PC can take in one. The cash is whatever the drawer holds, so it closes level. */
async function wholeShift(at: string, token = pc): Promise<{ shiftNo: string; income: string; expense: string; transfer: string; results: OfflineOpResult[] }> {
  const float = await drawerBalance();
  const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { at });
  const docs = [
    op('income.create', { categoryId: await firstCategory('income'), amount: 30, shiftOp: opened.id }, { at }),
    op('expense.create', { categoryId: await firstCategory('expense'), amount: 10, shiftOp: opened.id }, { at }),
    op('transfer.create', { kind: 'out', amount: 5, shiftOp: opened.id }, { at }),
  ];
  const close = op('shift.close', { shiftOp: opened.id, counted: float + 15 }, { at });
  const results = await send([opened, ...docs, close], token);
  for (const r of results) expect(r, JSON.stringify(r)).toMatchObject({ applied: true });
  return {
    shiftNo: results[0]!.result!['shiftNo'] as string, income: results[1]!.result!['no'] as string, expense: results[2]!.result!['no'] as string,
    transfer: results[3]!.result!['no'] as string, results,
  };
}

describe.skipIf(!w.up)('offline: what the review found', () => {
  beforeAll(async () => {
    registerDomainHooks();
    await w.setApps(listing([]));
    await w.c1.db.insert(grades).values(SEED_GRADES).onConflictDoNothing();
    await w.c1.db.insert(paymentPlans).values(SEED_PLANS).onConflictDoNothing();
    await w.c1.db.insert(sequences).values(SEED_SEQUENCES).onConflictDoNothing();
    await w.c1.db.execute(sql`update sequences set next_value = 100 where code = 'student'`);
    await w.c1.db.execute(sql`update acc_settings set live = true, lock_date = null, expense_limit = 100000 where id = 1`);
    b = await basics(w.c1.db);
    pc = await approve('Reception 1');
    epoch = row<{ epoch: string }>(await w.c1.db.execute(sql`select epoch from offline_state`)).epoch;
    secretary = w.c1.users.secretary;
    admin = await w.webToken(w.c1, 'admin');
    await givePins(w.c1);
    await w.c1.db.execute(sql`update roles set permissions = permissions || ARRAY['cash:shift','expense:create','income:create','book:sell','exam:mark']::text[] where key = 'secretary'`);
  });

  beforeEach(async () => {
    await setAccess('full');
    // every test's drawer starts free, and nothing is waiting: what earlier tests left is history, with no window a later `at` can fall into
    await w.c1.db.execute(sql`update offline_ops set state = 'resolved', open = false where not applied and state in ('review', 'held')`);
    await w.c1.db.execute(sql`update cash_sessions set state = 'closed', closed_at = opened_at, counted = coalesce(counted, 0) where state <> 'closed'`);
    await w.c1.db.execute(sql`update cash_sessions set closed_at = opened_at where closed_at > opened_at`);
  });

  describe('1. numbers', () => {
    it('a whole late shift takes numbers of its own year, the counters do not move, and today\'s documents go on after it', async () => {
      const first = await wholeShift(ago(30));
      const counters = async () => (await w.c1.db.execute(sql`select code, year, next_value from sequences where code in ('acc_shift', 'acc_income', 'acc_expense', 'acc_transfer') order by code`)).rows;
      const before = await counters();
      const late = await wholeShift(`${lastYear}-12-31T15:00:00+02:00`);
      expect(late.shiftNo).toBe(`SH-${lastYear}-000001`);
      expect(late.income).toBe(`OI-${lastYear}-000001`);
      expect(late.expense).toBe(`EX-${lastYear}-000001`);
      expect(late.transfer).toBe(`CT-${lastYear}-000001`);
      expect(await counters()).toEqual(before);
      const second = await wholeShift(`${lastYear}-12-31T16:00:00+02:00`);
      expect(second.income).toBe(`OI-${lastYear}-000002`);
      const now = await wholeShift(new Date().toISOString());
      const next = (no: string) => `${no.slice(0, -6)}${String(Number(no.slice(-6)) + 1).padStart(6, '0')}`;
      expect(now.shiftNo).toBe(next(first.shiftNo));
      expect(now.income).toBe(next(first.income));
      expect(now.expense).toBe(next(first.expense));
      expect(now.transfer).toBe(next(first.transfer));
    });

    it('an online document after a late offline one still gets its number', async () => {
      await onlineIncome(2);
      const late = await one(op('income.create', { categoryId: await firstCategory('income'), amount: 3 }, { at: `${lastYear - 1}-06-01T12:00:00+03:00`, staffId: w.c1.users.admin }));
      expect(late, JSON.stringify(late)).toMatchObject({ state: 'applied' });
      expect(late.result!['no']).toBe(`OI-${lastYear - 1}-000001`);
      expect((await onlineIncome(2)).no).toMatch(new RegExp(`^OI-${year}-`));
    });

    it('a yearly counter with no table to read from fails and never rewinds', async () => {
      await w.c1.db.execute(sql`update sequences set year = ${year}, next_value = 7 where code = 'refund'`);
      await expect(withTenant(w.c1.db, async () => {
        ctx().offline = { deviceId: 1, at: new Date(`${lastYear}-12-31T12:00:00Z`), date: `${lastYear}-12-31`, no: null, sessionId: null, flags: [] };
        return runInTx((tx) => nextSequence(tx, 'refund'));
      })).rejects.toThrow();
      expect(row<{ year: number; next_value: number }>(await w.c1.db.execute(sql`select year, next_value from sequences where code = 'refund'`))).toEqual({ year, next_value: 7 });
    });
  });

  describe('2. revenue', () => {
    it('a 500 charge accrued on 1 January: cash of 31 December sent later does not reverse it, in either year', async () => {
      const due = `${year}-01-01`;
      const [s] = await createStudents(w.c1.db, b, 1);
      await w.c1.db.execute(sql`insert into installments (student_id, kind, seq_no, due_date, amount, created_at) values (${s!}, 'extra', 1, ${due}::date, 500, ${`${lastYear}-12-01`}::date)`);
      await withTenant(w.c1.db, () => runInTx(async (tx) => syncStudents(tx, await postingContext(tx), [s!], { asOf: due, mode: 'live' })));
      const revenue = async () => (await w.c1.db.execute(sql`
        select e.entry_date::text as date, sum(l.credit - l.debit)::float8 as amount from acc_entries e join acc_lines l on l.entry_id = e.id join acc_accounts a on a.id = l.account_id
        where e.source_type = 'student' and e.source_id = ${s!} and a.type = 'revenue' group by 1 order by 1`)).rows;
      expect(await revenue()).toEqual([{ date: due, amount: 500 }]);

      const r = await one(op('payment.collect', { studentId: s, amount: 100, method: 'cash' }, { at: `${lastYear}-12-31T15:00:00+02:00` }));
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied' });
      expect(await revenue()).toEqual([{ date: due, amount: 500 }]);
      const st = row<{ accrued: number; applied: number; on: string }>(await w.c1.db.execute(sql`select accrued::float8 as accrued, applied::float8 as applied, accrued_on::text as on from acc_charge_state where student_id = ${s!}`));
      expect(st).toEqual({ accrued: 500, applied: 100, on: due });
      const collect = row<{ date: string }>(await w.c1.db.execute(sql`select e.entry_date::text as date from acc_entries e where e.source_type = 'payment' and e.purpose = 'collect' and e.source_id = ${r.result!['paymentId'] as number}`));
      expect(collect.date).toBe(`${lastYear}-12-31`);
    });

    it("the operation's own charge keeps the operation's date: a book sold on 31 December is December's revenue", async () => {
      const [s] = await createStudents(w.c1.db, b, 1);
      const item = await newItem(40, 5);
      const r = await one(op('book.sale', { studentId: s, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 40 }, { at: `${lastYear}-12-31T15:00:00+02:00`, no: 'OFF-1-31' }));
      expect(r, JSON.stringify(r)).toMatchObject({ applied: true });
      const revenue = (await w.c1.db.execute(sql`
        select e.entry_date::text as date, sum(l.credit - l.debit)::float8 as amount from acc_entries e join acc_lines l on l.entry_id = e.id join acc_accounts a on a.id = l.account_id
        where e.source_type = 'student' and e.source_id = ${s!} and a.type = 'revenue' group by 1`)).rows;
      expect(revenue).toEqual([{ date: `${lastYear}-12-31`, amount: 40 }]);
    });
  });

  describe('3. a shift\'s order', () => {
    it('the double count: a close waits for its shift\'s payment, whose «تطبيق» lets it through; the drawer is what was counted', async () => {
      const token = await approve('Order 1');
      const d = await drawer();
      const float = await drawerBalance();
      const opened = op('shift.open', { drawerId: d, openingFloat: float }, { at: ago(60) });
      expect(await one(opened, token)).toMatchObject({ state: 'applied' });
      const s = await owing(70);
      await w.c1.db.execute(sql`update users set active = false where id = ${w.c1.users.accountant}`);
      try {
        const pay = op('payment.collect', { studentId: s, amount: 70, method: 'cash', shiftOp: opened.id }, { at: ago(50), staffId: w.c1.users.accountant, no: 'OFF-5-1' });
        const paid = await one(pay, token);
        expect(paid).toMatchObject({ state: 'review', reason: 'staff_removed' });
        const close = op('shift.close', { shiftOp: opened.id, counted: float + 70 }, { at: ago(40) });
        const closed = await one(close, token);
        expect(closed, JSON.stringify(closed)).toMatchObject({ state: 'review', applied: false, reason: 'shift_unsettled' });
        expect(await drawerBalance()).toBe(float);

        const closeRow = await opRow(close.id);
        const early = await resolve(closeRow.id, { action: 'apply' });
        expect(early.status).toBe(409);
        expect(early.body.code).toBe('offline_out_of_order');

        const { id } = await opRow(pay.id);
        expect((await resolve(id, { action: 'apply', note: 'الإيصال معنا' })).body).toMatchObject({ applied: true });
        // the close that waited for it went through by itself
        const settled = await opRow(close.id);
        expect(settled, JSON.stringify(settled)).toMatchObject({ state: 'applied', applied: true });
        expect(settled.result).toMatchObject({ expected: float + 70, counted: float + 70, variance: 0 });
        expect(await drawerBalance()).toBe(float + 70);
        const p = row<{ session_id: number }>(await w.c1.db.execute(sql`select session_id from payments where student_id = ${s}`));
        expect(p.session_id).toBe((await opRow(opened.id)).result!['shiftId']);
      } finally {
        await w.c1.db.execute(sql`update users set active = true where id = ${w.c1.users.accountant}`);
      }
    });

    it('the treasury variant: cash waits with its shift, and neither counts it twice once the shift is applied', async () => {
      const token = await approve('Order 2');
      const float = await drawerBalance();
      const main = await balanceOf('cash_main');
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { at: ago(60), staffId: w.c1.users.teacher });
      expect(await one(opened, token)).toMatchObject({ state: 'review', reason: 'no_permission' });
      const s = await owing(40);
      const pay = op('payment.collect', { studentId: s, amount: 40, method: 'cash', shiftOp: opened.id }, { at: ago(50), no: 'OFF-6-1' });
      expect(await one(pay, token)).toMatchObject({ state: 'review', applied: false, reason: 'shift_pending' });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(0);
      const close = op('shift.close', { shiftOp: opened.id, counted: float + 40 }, { at: ago(40), staffId: w.c1.users.teacher });
      expect(await one(close, token)).toMatchObject({ state: 'review', applied: false });

      const { id } = await opRow(opened.id);
      expect((await resolve(id, { action: 'apply' })).body).toMatchObject({ applied: true });
      expect(await opRow(pay.id)).toMatchObject({ applied: true, state: 'applied', open: false });
      // the close named a teacher with no permission: that stays a manager's, and the order lets it through now
      const closeRow = await opRow(close.id);
      expect(closeRow.applied).toBe(false);
      expect((await resolve(closeRow.id, { action: 'apply' })).body).toMatchObject({ applied: true });
      expect((await opRow(close.id)).result).toMatchObject({ variance: 0 });
      expect(await drawerBalance()).toBe(float + 40);
      expect(await balanceOf('cash_main')).toBe(main);
    });

    it('a shift dismissed: the cash that waited goes to the treasury, flagged, by itself', async () => {
      const token = await approve('Order 3');
      const float = await drawerBalance();
      const main = await balanceOf('cash_main');
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { staffId: w.c1.users.teacher, at: ago(30) });
      await one(opened, token);
      const s = await owing(25);
      const pay = op('payment.collect', { studentId: s, amount: 25, method: 'cash', shiftOp: opened.id }, { at: ago(20) });
      expect(await one(pay, token)).toMatchObject({ state: 'review', reason: 'shift_pending' });
      const { id } = await opRow(opened.id);
      expect((await resolve(id, { action: 'dismiss', note: 'لم تُفتح وردية فعلًا' })).body).toMatchObject({ resolution: 'dismissed' });
      expect(await opRow(pay.id)).toMatchObject({ applied: true, open: true, reason: 'shift_missing' });
      expect(row<{ session_id: number | null }>(await w.c1.db.execute(sql`select session_id from payments where student_id = ${s}`)).session_id).toBeNull();
      expect(await balanceOf('cash_main')).toBe(main + 25);
      expect(await drawerBalance()).toBe(float);
    });

    it('a closed shift never receives cash: review, and a manager\'s «تطبيق» puts it in the treasury, flagged, the shift untouched', async () => {
      const token = await approve('Order 4');
      const float = await drawerBalance();
      const main = await balanceOf('cash_main');
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { at: ago(60) });
      await one(opened, token);
      await one(op('shift.close', { shiftOp: opened.id, counted: float }, { at: ago(50) }), token);
      const shiftId = (await opRow(opened.id)).result!['shiftId'] as number;
      const snapshot = row<{ s: unknown }>(await w.c1.db.execute(sql`select close_snapshot as s from cash_sessions where id = ${shiftId}`)).s;
      const s = await owing(15);
      const late = op('payment.collect', { studentId: s, amount: 15, method: 'cash', shiftOp: opened.id }, { at: ago(55) });
      expect(await one(late, token)).toMatchObject({ state: 'review', applied: false, reason: 'shift_closed' });
      const { id } = await opRow(late.id);
      expect((await resolve(id, { action: 'apply' })).body).toMatchObject({ applied: true, open: true, reason: 'shift_missing' });
      expect(row<{ session_id: number | null }>(await w.c1.db.execute(sql`select session_id from payments where student_id = ${s}`)).session_id).toBeNull();
      expect(await drawerBalance()).toBe(float);
      expect(await balanceOf('cash_main')).toBe(main + 15);
      expect(row<{ s: unknown }>(await w.c1.db.execute(sql`select close_snapshot as s from cash_sessions where id = ${shiftId}`)).s).toEqual(snapshot);
    });

    it('a shift no one knows: the cash waits for a manager, and is not guessed into the treasury', async () => {
      const token = await approve('Order 5');
      const s = await owing(9);
      const r = await one(op('payment.collect', { studentId: s, amount: 9, method: 'cash', shiftOp: randomUUID() }), token);
      expect(r).toMatchObject({ state: 'review', applied: false, reason: 'shift_pending', code: 'shift_unknown' });
    });

    it('«تطبيق» out of a PC\'s order is refused with a clear message, the list says what it waits for, and it goes through once that is settled', async () => {
      const token = await approve('Order 6');
      const bad = op('payment.collect', { studentId: 88_888_801, amount: 5, method: 'cash' });
      expect(await one(bad, token)).toMatchObject({ state: 'review', code: 'student_not_found' });
      const s = await owing(11);
      const next = op('payment.collect', { studentId: s, amount: 11, method: 'cash' }, { staffId: w.c1.users.teacher });
      expect(await one(next, token)).toMatchObject({ state: 'review', reason: 'no_permission' });
      const first = await opRow(bad.id);
      const second = await opRow(next.id);
      const refused = await resolve(second.id, { action: 'apply' });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('offline_out_of_order');
      const page = await review();
      expect(page.rows.find((x) => x.id === second.id)?.blockedBy).toBe(first.id);
      expect(page.rows.find((x) => x.id === first.id)?.blockedBy).toBeNull();
      expect((await resolve(first.id, { action: 'dismiss', note: 'لا يوجد طالب بهذا الرقم' })).body).toMatchObject({ resolution: 'dismissed' });
      expect((await resolve(second.id, { action: 'apply' })).body).toMatchObject({ applied: true });
    });

    it("the manager's path keeps every flag: a doubled payment stays open for them to look at", async () => {
      const token = await approve('Flags 1');
      const other = await approve('Flags 2');
      const s = await owing(200);
      expect(await one(op('payment.collect', { studentId: s, amount: 200, method: 'cash' }), other)).toMatchObject({ state: 'applied' });
      const again = op('payment.collect', { studentId: s, amount: 120, method: 'cash' }, { staffId: w.c1.users.teacher });
      expect(await one(again, token)).toMatchObject({ state: 'review', reason: 'no_permission' });
      const { id } = await opRow(again.id);
      expect((await resolve(id, { action: 'apply' })).body).toMatchObject({ applied: true, open: true, reason: 'possible_duplicate', resolution: 'applied' });
      expect((await resolve(id, { action: 'acknowledge' })).body).toMatchObject({ applied: true, open: false, resolution: 'applied' });
    });
  });

  describe('4. held operations', () => {
    it('more held than one call drains: the new work waits its turn, so a shift held before it is on record first', async () => {
      const token = await approve('Held 1');
      const float = await drawerBalance();
      await setAccess('full', 'suspended');
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { at: ago(240) });
      const [s] = await createStudents(w.c1.db, b, 1);
      const held = Array.from({ length: OFFLINE_LIMITS.heldPerCall + 4 }, (_, i) => op('payment.collect', { studentId: s, amount: 1, method: 'cash', shiftOp: opened.id }, { at: ago(230 - i) }));
      for (const list of [[opened, ...held.slice(0, 49)], held.slice(49, 99), held.slice(99)]) {
        for (const r of await send(list, token)) expect(r.state).toBe('held');
      }
      await setAccess('full');
      const fresh = op('payment.collect', { studentId: s, amount: 1, method: 'cash', shiftOp: opened.id }, { at: ago(10) });
      const stopped = await send([fresh], token);
      expect(stopped).toEqual([expect.objectContaining({ id: fresh.id, state: 'retry', applied: false })]);
      expect((await w.c1.db.execute(sql`select 1 from offline_ops where op_uuid = ${fresh.id}`)).rows).toHaveLength(0);
      const after = await send([fresh], token);
      // the student's other payments of that amount are looked at, as any would be; the shift is what this test is about
      expect(after[0], JSON.stringify(after[0])).toMatchObject({ state: 'applied', applied: true });
      const shiftId = (await opRow(opened.id)).result!['shiftId'] as number;
      const count = row<{ n: number }>(await w.c1.db.execute(sql`select count(*)::int as n from payments where student_id = ${s} and session_id = ${shiftId}`)).n;
      expect(count).toBe(held.length + 1);
      expect(await one(op('shift.close', { shiftOp: opened.id, counted: float + held.length + 1 }), token)).toMatchObject({ applied: true });
      expect(await drawerBalance()).toBe(float + held.length + 1);
    }, 180_000);

    it('a passing failure on a held row: nothing new applies, the row stays held, and the next call settles both', async () => {
      const token = await approve('Held 2');
      await setAccess('full', 'suspended');
      const [s] = await createStudents(w.c1.db, b, 1);
      const heldOp = op('payment.collect', { studentId: s, amount: 2, method: 'cash' }, { at: ago(30) });
      expect(await one(heldOp, token)).toMatchObject({ state: 'held' });
      await setAccess('full');
      const fresh = op('payment.collect', { studentId: s, amount: 3, method: 'cash' }, { at: ago(20) });
      // a real deadlock: this transaction holds the student and then asks for the lock the operation holds
      const blocked = await w.c1.db.transaction(async (tx) => {
        await tx.execute(sql`select 1 from students where id = ${s!} for update`);
        const answer = send([fresh], token);
        await new Promise((done) => setTimeout(done, 400));
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('offline-op'), hashtext(${heldOp.id}))`);
        return answer;
      });
      expect(blocked).toEqual([expect.objectContaining({ id: fresh.id, state: 'retry' })]);
      expect(await opRow(heldOp.id)).toMatchObject({ state: 'held', applied: false });
      expect((await w.c1.db.execute(sql`select 1 from offline_ops where op_uuid = ${fresh.id}`)).rows).toHaveLength(0);
      expect(await send([fresh], token)).toEqual([expect.objectContaining({ state: 'applied' })]);
      expect(await opRow(heldOp.id)).toMatchObject({ state: 'applied', applied: true });
    });
  });

  describe('5. a sale\'s date', () => {
    it('a walk-in sale of 31 December: its entry and its cost of goods both on that day, its number of that year', async () => {
      const item = await newItem(60, 4, 25);
      const r = await one(op('book.sale', { walkIn: { name: 'زائر' }, lines: [{ itemId: item, qty: 2 }], method: 'cash', expectedTotal: 120 }, { at: `${lastYear}-12-31T15:00:00+02:00`, no: 'OFF-1-77' }));
      expect(r, JSON.stringify(r)).toMatchObject({ applied: true });
      expect(r.result!['saleNo']).toMatch(new RegExp(`^WS-${lastYear}-`));
      const dates = (await w.c1.db.execute(sql`
        select e.source_type as source, e.entry_date::text as date from acc_entries e
        where (e.source_type = 'cash_sale' and e.source_id = (select id from inv_cash_sales where sale_no = ${r.result!['saleNo'] as string}))
           or (e.source_type = 'inv_order' and e.source_id = ${r.result!['orderId'] as number}) order by 1`)).rows;
      expect(dates).toEqual([{ source: 'cash_sale', date: `${lastYear}-12-31` }, { source: 'inv_order', date: `${lastYear}-12-31` }]);
    });
  });

  describe('6. passing failures', () => {
    it("pg's connection errors have no code: they are passing, however the driver wraps them", () => {
      for (const message of ['Connection terminated unexpectedly', 'timeout exceeded when trying to connect', 'Connection terminated due to connection timeout', 'Client has encountered a connection error and is not queryable', 'terminating connection due to administrator command']) {
        expect(isTransient(new Error(message)), message).toBe(true);
        expect(isTransient(Object.assign(new Error('Failed query: insert into x'), { cause: new Error(message) })), `wrapped: ${message}`).toBe(true);
      }
      expect(isTransient(new Error('duplicate key value violates unique constraint'))).toBe(false);
      expect(isTransient(new Error('Failed query: select 1'))).toBe(false);
    });

    it('a real deadlock answers retry with nothing recorded, and the operation applies once when sent again', async () => {
      const token = await approve('Deadlock');
      const [s] = await createStudents(w.c1.db, b, 1);
      const o = op('payment.collect', { studentId: s, amount: 4, method: 'cash' });
      const first = await w.c1.db.transaction(async (tx) => {
        await tx.execute(sql`select 1 from students where id = ${s!} for update`);
        const answer = one(o, token);
        await new Promise((done) => setTimeout(done, 400));
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('offline-op'), hashtext(${o.id}))`);
        return answer;
      });
      expect(first).toMatchObject({ state: 'retry', applied: false });
      expect((await w.c1.db.execute(sql`select 1 from offline_ops where op_uuid = ${o.id}`)).rows).toHaveLength(0);
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(0);
      expect(await one(o, token)).toMatchObject({ state: 'applied' });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(1);
    });
  });

  describe('7. a shift\'s numbers', () => {
    it("an online shift's expected cash is what its drawer holds: an offline shift that took its money away leaves it level", async () => {
      const token = await approve('Numbers 1');
      const d = await drawer();
      const m = await books();
      const float = m.drawer;
      const owner = w.c1.users.owner;
      const opening = await withTenant(w.c1.db, () => runInTx((tx) => openShift(tx, { drawerId: d, openingFloat: float }, { userId: owner }, 'ar')));
      const expected = () => withTenant(w.c1.db, () => runInTx((tx) => shiftCash(tx, opening.id)));
      expect((await expected()).expected).toBe(float);
      // yesterday's shift on this drawer, arriving now: it handed its 80 over, so the box holds what this shift counted
      const yesterday = addDays(today, -1);
      const opened = op('shift.open', { drawerId: d, openingFloat: float }, { at: `${yesterday}T10:00:00+03:00` });
      expect(await one(opened, token)).toMatchObject({ applied: true, reason: 'shift_overlap' });
      const s = await owing(80, yesterday);
      expect(await one(op('payment.collect', { studentId: s, amount: 80, method: 'cash', shiftOp: opened.id }, { at: `${yesterday}T11:00:00+03:00` }), token)).toMatchObject({ applied: true });
      await one(op('shift.close', { shiftOp: opened.id, counted: float + 80, handover: 80 }, { at: `${yesterday}T12:00:00+03:00` }), token);
      expect(await expected()).toMatchObject({ expected: float, other: 0 });
      const closed = await withTenant(w.c1.db, () => runInTx((tx) => closeShift(tx, opening.id, { counted: float }, { userId: owner, canCloseOthers: true }, 'ar')));
      expect(closed.shift.variance).toBe(0);
      expect(await books()).toEqual({ ...m, main: m.main + 80 });
    });

    it('a float that differs at sync posts no shortage: it is recorded and flagged, with the amount for the manager', async () => {
      const token = await approve('Numbers 2');
      const d = await drawer();
      const float = await drawerBalance();
      const overShort = await balanceOf('cash_over_short');
      const opened = op('shift.open', { drawerId: d, openingFloat: float + 3000 }, { at: ago(60) });
      const r = await one(opened, token);
      expect(r, JSON.stringify(r)).toMatchObject({ applied: true, reason: 'shift_float_gap' });
      expect(r.result).toMatchObject({ declaredFloat: float + 3000, drawerAtSync: float, gap: 3000 });
      expect(await balanceOf('cash_over_short')).toBe(overShort);
      expect(await drawerBalance()).toBe(float);
      // as counted, by the balance it declared
      const c = await one(op('shift.close', { shiftOp: opened.id, counted: float + 3000 }, { at: ago(30) }), token);
      expect(c.result).toMatchObject({ expected: float + 3000, variance: 0 });
      expect(await balanceOf('cash_over_short')).toBe(overShort);
    });

    it('an online deposit inside the offline shift: one difference, once, and the drawer is what was counted', async () => {
      const token = await approve('Numbers 3');
      const d = await drawer();
      const float = await drawerBalance();
      const overShort = await balanceOf('cash_over_short');
      const startedAt = ago(30);
      // online, while the PC had no connection: into this drawer, no shift
      await onlineIncome(3000, d);
      const opened = op('shift.open', { drawerId: d, openingFloat: float }, { at: startedAt });
      expect(await one(opened, token)).toMatchObject({ applied: true, reason: 'shift_float_gap' });
      expect(await balanceOf('cash_over_short')).toBe(overShort);
      const s = await owing(100);
      expect(await one(op('payment.collect', { studentId: s, amount: 100, method: 'cash', shiftOp: opened.id }, { at: ago(20) }), token)).toMatchObject({ applied: true });
      const counted = float + 100;
      const c = await one(op('shift.close', { shiftOp: opened.id, counted }, { at: new Date().toISOString() }), token);
      expect(c.result, JSON.stringify(c)).toMatchObject({ expected: float + 3100, counted, variance: -3000 });
      expect(await drawerBalance()).toBe(counted);
      expect(await balanceOf('cash_over_short')).toBe(overShort + 3000);
    });
  });

  describe('8. who an operation names', () => {
    const paid = async (s: number) => (await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows.length;

    it('no proof, a wrong one, or one for another body: kept for a manager, nothing on the books; the right one applies', async () => {
      const token = await approve('Proof 1');
      const s = await owing(30);
      expect(await one(op('payment.collect', { studentId: s, amount: 30, method: 'cash' }, { proof: null }), token)).toMatchObject({ state: 'review', applied: false, reason: 'attribution_failed', code: 'pin_proof_missing' });
      const wrong = Buffer.alloc(32, 7).toString('base64');
      expect(await one(op('payment.collect', { studentId: s, amount: 30, method: 'cash' }, { proof: wrong }), token)).toMatchObject({ state: 'review', code: 'pin_proof_invalid' });
      const honest = signed(op('payment.collect', { studentId: s, amount: 30, method: 'cash' }));
      expect(await one({ ...honest, body: { studentId: s, amount: 3000, method: 'cash' } }, token)).toMatchObject({ state: 'review', code: 'pin_proof_invalid' });
      expect(await one(op('payment.collect', { studentId: s, amount: 30, method: 'cash' }, { staffId: w.c1.users.owner, proof: signed(op('payment.collect', {})).proof }), token)).toMatchObject({ state: 'review', code: 'pin_proof_invalid' });
      expect(await paid(s)).toBe(0);
      expect(await one({ ...honest, id: randomUUID(), proof: undefined }, token)).toMatchObject({ state: 'applied', applied: true });
      expect(await paid(s)).toBe(1);
    });

    it('a stolen token naming the owner, with no PIN known, moves nothing out; someone with no PIN cannot be named', async () => {
      const token = await approve('Proof 2');
      const owner = w.c1.users.owner;
      const main = await balanceOf('cash_main');
      const out = op('transfer.create', { kind: 'transfer', amount: 500, fromId: await drawer(), toId: row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where system_key = 'owner_current'`)).id }, { staffId: owner, proof: Buffer.alloc(32, 1).toString('base64') });
      expect(await one(out, token)).toMatchObject({ state: 'review', applied: false, reason: 'attribution_failed' });
      expect(await balanceOf('cash_main')).toBe(main);
      const s = await owing(5);
      await w.c1.db.execute(sql`delete from staff_pins where user_id = ${w.c1.users.accountant}`);
      try {
        expect(await one(op('payment.collect', { studentId: s, amount: 5, method: 'cash' }, { staffId: w.c1.users.accountant, proof: null }), token)).toMatchObject({ state: 'review', reason: 'attribution_failed', code: 'pin_missing' });
      } finally {
        await givePins(w.c1);
      }
    });

    it('the snapshot holds a check, not the key: the PIN gives the key, and only the right PIN', async () => {
      const verifier = await pinVerifier('4821');
      const onPc = snapshotVerifier(verifier);
      const storedKey = verifier.split('$')[5]!;
      expect(onPc).not.toContain(storedKey);
      expect(onPc.split('$').slice(0, 5)).toEqual(verifier.split('$').slice(0, 5));
      expect((await pinKey('4821', onPc))!.toString('base64')).toBe(storedKey);
      expect(await pinKey('4822', onPc)).toBeNull();
      const s = await snapshotOf(pc);
      const stored = (await w.c1.db.execute(sql`select verifier from staff_pins`)).rows as { verifier: string }[];
      for (const v of stored) expect(JSON.stringify(s.staff)).not.toContain(v.verifier.split('$')[5]!);
    });
  });

  describe('9. money going out', () => {
    it('an offline expense never approves itself, whoever recorded it: its cash is out, as the recorder\'s advance, until someone approves it', async () => {
      for (const [staffId, min] of [[secretary, 120], [w.c1.users.owner, 60]] as const) {
        const token = await approve(`Expense ${staffId}`);
        const float = await drawerBalance();
        const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { staffId, at: ago(min) });
        expect(await one(opened, token)).toMatchObject({ applied: true });
        const e = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 12, shiftOp: opened.id }, { staffId, at: ago(min - 10) }), token);
        expect(e, JSON.stringify(e)).toMatchObject({ state: 'applied', applied: true });
        expect(e.result).toMatchObject({ state: 'pending' });
        const doc = row<{ state: string; approved_by: number | null }>(await w.c1.db.execute(sql`select state, approved_by from acc_expenses where id = ${e.result!['id'] as number}`));
        expect(doc).toEqual({ state: 'pending', approved_by: null });
        expect(await one(op('shift.close', { shiftOp: opened.id, counted: float - 12 }, { staffId, at: ago(min - 20) }), token)).toMatchObject({ applied: true });
        expect(await drawerBalance()).toBe(float - 12);
      }
    });

    it('a transfer and a withdrawal to the owner go to review before posting; a hand-over to the main treasury applies; a manager\'s «تطبيق» posts them', async () => {
      const token = await approve('Money out');
      const main = await balanceOf('cash_main');
      const owner = row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where system_key = 'owner_current'`)).id;
      const staffId = w.c1.users.owner;
      const float = await drawerBalance();
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { staffId, at: ago(60) });
      await one(opened, token);
      const toMain = await one(op('transfer.create', { kind: 'out', amount: 4, shiftOp: opened.id }, { staffId, at: ago(55) }), token);
      expect(toMain, JSON.stringify(toMain)).toMatchObject({ state: 'applied', applied: true });
      const toOwner = op('transfer.create', { kind: 'out', amount: 6, toId: owner, shiftOp: opened.id }, { staffId, at: ago(50) });
      expect(await one(toOwner, token)).toMatchObject({ state: 'review', applied: false, reason: 'money_out' });
      const between = op('transfer.create', { kind: 'transfer', amount: 7, fromId: await drawer(), toId: row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where system_key = 'cash_main'`)).id }, { staffId, at: ago(45) });
      expect(await one(between, token)).toMatchObject({ state: 'review', applied: false, reason: 'money_out' });
      expect(await balanceOf('cash_main')).toBe(main + 4);
      expect(await drawerBalance()).toBe(float - 4);
      const close = op('shift.close', { shiftOp: opened.id, counted: float - 10 }, { staffId, at: ago(40) });
      expect(await one(close, token)).toMatchObject({ state: 'review', reason: 'shift_unsettled' });
      expect((await resolve((await opRow(toOwner.id)).id, { action: 'apply', note: 'سحبها المالك' })).body).toMatchObject({ applied: true });
      // the transfer names no shift, and it left this shift's drawer inside its window: the close still waits for it
      expect(await opRow(close.id)).toMatchObject({ applied: false, reason: 'shift_unsettled' });
      expect((await resolve((await opRow(between.id)).id, { action: 'dismiss', note: 'لم يحدث' })).body).toMatchObject({ applied: false });
      expect(await opRow(close.id)).toMatchObject({ applied: true, state: 'applied' });
      expect((await opRow(close.id)).result).toMatchObject({ variance: 0 });
    });

    it('the manager who applies an expense is its approver, and the staff member stays its recorder', async () => {
      const token = await approve('Approver');
      const float = await drawerBalance();
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { at: ago(60) });
      await one(opened, token);
      const e = op('expense.create', { categoryId: await firstCategory('expense'), amount: 8, shiftOp: opened.id }, { staffId: w.c1.users.teacher, at: ago(50) });
      expect(await one(e, token)).toMatchObject({ state: 'review', reason: 'no_permission' });
      const done = await resolve((await opRow(e.id)).id, { action: 'apply' });
      expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true });
      const doc = row<{ state: string; approved_by: number; created_by: number }>(await w.c1.db.execute(sql`select state, approved_by, created_by from acc_expenses where id = ${done.body.result!['id'] as number}`));
      expect(doc).toEqual({ state: 'posted', approved_by: w.c1.users.admin, created_by: w.c1.users.teacher });
      await one(op('shift.close', { shiftOp: opened.id, counted: float - 8 }, { at: ago(40) }), token);
    });
  });

  describe('10. a PC\'s profile', () => {
    it('an attendance PC: attendance data only, and it may send only attendance', async () => {
      const token = await approve('Door', w.c1, 'attendance');
      const s = await snapshotOf(token);
      expect(s.students.length).toBeGreaterThan(0);
      expect(s.students.every((x) => x.phone === null && x.guardianPhone === null && x.guardianName === null)).toBe(true);
      for (const list of [s.balances, s.installments, s.lastPayments, s.items, s.freeGiven, s.readyOrders, s.exams, s.examResults, s.accounting.drawers, s.accounting.treasuries, s.accounting.categories]) expect(list).toEqual([]);
      expect(s.staff.every((x) => x.perms.every((p) => p === '*' || p === 'attendance:mark' || p === 'student:read'))).toBe(true);

      const student2 = await owing(10);
      const pay = await one(op('payment.collect', { studentId: student2, amount: 10, method: 'cash' }), token);
      expect(pay).toMatchObject({ state: 'review', applied: false, reason: 'pc_profile' });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${student2}`)).rows).toHaveLength(0);
      const groupId = await createGroup(w.c1.db, b, { teacherId: await createTeacher(w.c1.db, 'مدرس الباب'), startDate: addDays(today, -30) });
      await enroll(w.c1.db, groupId, [student2]);
      const ok = await one(op('attendance.check_in', { groupId, date: today, startTime: '16:00', studentId: student2 }, { at: ago(5) }), token);
      expect(ok, JSON.stringify(ok)).toMatchObject({ state: 'applied', applied: true });
    });
  });

  describe('11. a PIN\'s owner', () => {
    it('a manager never sets or clears the owner\'s PIN; the owner sets a manager\'s; a manager still sets a secretary\'s', async () => {
      const owner = w.c1.users.owner;
      expect((await w.call('PUT', P.staffPin(owner), { center: w.c1, token: admin, body: { pin: '9999' } })).status).toBe(403);
      expect((await w.call('DELETE', P.staffPin(owner), { center: w.c1, token: admin })).status).toBe(403);
      expect((await w.call('PUT', P.staffPin(secretary), { center: w.c1, token: admin, body: { pin: '1234' } })).status).toBe(204);
      const ownerToken = await w.webToken(w.c1, 'owner');
      expect((await w.call('PUT', P.staffPin(w.c1.users.admin), { center: w.c1, token: ownerToken, body: { pin: '1234' } })).status).toBe(204);
      await givePins(w.c1);
    });

    it('guessing at a password through PUT /api/pcs/pin is rate-limited', async () => {
      const token = await w.webToken(w.c1, 'secretary');
      const ip = freshIp();
      const statuses: number[] = [];
      for (let i = 0; i <= OFFLINE_LIMITS.pinPerMin; i++) statuses.push((await w.call('PUT', P.myPin, { center: w.c1, token, ip, body: { pin: '1234', currentPassword: 'wrong' } })).status);
      expect(statuses.slice(0, OFFLINE_LIMITS.pinPerMin).every((x) => x === 403)).toBe(true);
      expect(statuses.at(-1)).toBe(429);
    });
  });

  describe('12. a revoked PC', () => {
    it('keeps a bounded number of rows, then gets an error and nothing more is kept', async () => {
      const token = await approve('Stolen');
      const list = (await w.call<{ devices: { id: number; name: string }[] }>('GET', DESKTOP_PATHS.pcs, { center: w.c1, token: admin })).body;
      const dev = list.devices.find((d) => d.name === 'Stolen')!;
      await w.call('POST', DESKTOP_PATHS.pcRevoke(dev.id), { center: w.c1, token: admin });
      expect(await one(op('payment.collect', { studentId: 1, amount: 1, method: 'cash' }), token)).toMatchObject({ state: 'review', reason: 'pc_revoked' });
      await w.c1.db.execute(sql`
        insert into offline_ops (op_uuid, body_hash, device_id, v, kind, epoch, staff_id, client_at, offset_ms, occurred_at, body, state, reason, open)
        select gen_random_uuid(), 'x', ${dev.id}, 1, 'payment.collect', ${epoch}::uuid, ${secretary}, now(), 0, now(), '{}'::jsonb, 'review', 'pc_revoked', true
        from generate_series(1, ${OFFLINE_LIMITS.revokedKeepMax})`);
      const over = op('payment.collect', { studentId: 1, amount: 1, method: 'cash' });
      const r = await w.call<{ code: string }>('POST', P.ops, { center: w.c1, ip: freshIp(), headers: { authorization: `Bearer ${token}` }, body: { epoch, ops: [signed(over)] } });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('offline_revoked_full');
      expect((await w.c1.db.execute(sql`select 1 from offline_ops where op_uuid = ${over.id}`)).rows).toHaveLength(0);
      await w.c1.db.execute(sql`delete from offline_ops where device_id = ${dev.id}`);
    });
  });

  describe('13. what could never apply', () => {
    it('a book sale at a changed price applies at the paper\'s price, flagged; with no price on the operation it stays a manager\'s', async () => {
      const item = await newItem(100, 5);
      const [s] = await createStudents(w.c1.db, b, 1);
      await w.c1.db.execute(sql`update inv_items set price = 130 where id = ${item}`);
      const r = await one(op('book.sale', { studentId: s, lines: [{ itemId: item, qty: 2 }], method: 'cash', expectedTotal: 200, prices: [{ itemId: item, price: 100 }] }, { no: 'OFF-1-500' }));
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true, reason: 'price_changed' });
      expect(r.result!['total']).toBe(200);
      expect(row<{ unit_price: number }>(await w.c1.db.execute(sql`select unit_price::float8 as unit_price from inv_order_lines where order_id = ${r.result!['orderId'] as number}`)).unit_price).toBe(100);
      expect(row<{ amount: number }>(await w.c1.db.execute(sql`select amount::float8 as amount from payments where receipt_no = ${r.result!['receiptNo'] as string}`)).amount).toBe(200);
      expect(await one(op('book.sale', { studentId: s, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 100 }))).toMatchObject({ state: 'review', code: 'inv_price_changed' });
      const wrong = await one(op('book.sale', { studentId: s, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 90, prices: [{ itemId: item, price: 100 }] }));
      expect(wrong).toMatchObject({ state: 'review', code: 'inv_price_changed' });
    });

    it('an allocation the server can no longer honour falls back to FIFO, flagged: the money was taken', async () => {
      const s = await owing(50);
      const r = await one(op('payment.collect', { studentId: s, amount: 50, method: 'cash', allocations: [{ installmentId: 99_999_901, amount: 50 }] }));
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true, reason: 'allocation_changed' });
      expect(row<{ residual: number }>(await w.c1.db.execute(sql`select residual::float8 as residual from installments where student_id = ${s}`)).residual).toBe(0);
    });

    it('a locked period: an expense and income keep their date, their entry on the first open day, flagged', async () => {
      const token = await approve('Locked');
      const lock = addDays(today, -3);
      const inLock = addDays(today, -5);
      await w.c1.db.execute(sql`update acc_settings set lock_date = ${lock}::date where id = 1`);
      try {
        const float = await drawerBalance();
        const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { at: `${inLock}T10:00:00+03:00` });
        await one(opened, token);
        const e = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 15, shiftOp: opened.id }, { at: `${inLock}T11:00:00+03:00` }), token);
        expect(e, JSON.stringify(e)).toMatchObject({ state: 'applied', applied: true, reason: 'period_locked' });
        const i = await one(op('income.create', { categoryId: await firstCategory('income'), amount: 9, shiftOp: opened.id }, { at: `${inLock}T11:30:00+03:00` }), token);
        expect(i, JSON.stringify(i)).toMatchObject({ state: 'applied', applied: true, reason: 'period_locked' });
        expect(row<{ d: string }>(await w.c1.db.execute(sql`select date::text as d from acc_expenses where id = ${e.result!['id'] as number}`)).d).toBe(inLock);
        const dated = row<{ d: string }>(await w.c1.db.execute(sql`select entry_date::text as d from acc_entries where source_type = 'other_income' and source_id = ${i.result!['id'] as number}`));
        expect(dated.d).toBe(addDays(lock, 1));
        await one(op('shift.close', { shiftOp: opened.id, counted: float - 6 }, { at: `${inLock}T12:00:00+03:00` }), token);
        expect(await drawerBalance()).toBe(float - 6);
      } finally {
        await w.c1.db.execute(sql`update acc_settings set lock_date = null where id = 1`);
      }
    });
  });

  describe('14. one box of cash: offline work continues the shift that is open', () => {
    // real counts from here on: a box with enough in it for any test to take money out
    beforeAll(async () => {
      await onlineIncome(5000, await drawer());
    });

    const shiftsOnDrawer = async () => row<{ n: number }>(await w.c1.db.execute(sql`select count(*)::int as n from cash_sessions`)).n;
    const sessionOf = async (receiptNo: unknown) => row<{ session_id: number | null }>(await w.c1.db.execute(sql`select session_id from payments where receipt_no = ${receiptNo as string}`)).session_id;
    const shiftRow = async (id: number) => row<{ state: string; closed_at: Date | null; counted: number | null; variance: number | null; close_snapshot: unknown }>(await w.c1.db.execute(sql`
      select state, closed_at, counted::float8 as counted, variance::float8 as variance, close_snapshot from cash_sessions where id = ${id}`));
    const pay = async (amount: number, o: Record<string, unknown>, at: Partial<OfflineOp> = {}) => op('payment.collect', { studentId: await owing(amount), amount, method: 'cash', ...o }, at);

    it("the review's case: a cash payment in the shift it names, closed online by what is really there; the drawer is the count and 5209 has nothing", async () => {
      const token = await approve('Box 1');
      const m = await books();
      const A = await onlineOpen(secretary, m.drawer);
      const n = await shiftsOnDrawer();
      await onlineTake(secretary, 50);
      expect(await drawerBalance()).toBe(m.drawer + 50);
      const r = await one(await pay(200, { shiftId: A.id }), token);
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true });
      expect(await sessionOf(r.result!['receiptNo'])).toBe(A.id);
      expect(await shiftsOnDrawer()).toBe(n);
      const counted = m.drawer + 250;
      const closed = await onlineClose(A.id, counted, secretary);
      expect(closed.shift).toMatchObject({ expected: counted, counted, variance: 0, state: 'closed' });
      expect(await books()).toEqual({ ...m, drawer: counted });
    });

    it('the same shift closed offline: at the operation\'s time, by the normal close, with the cash in it', async () => {
      const token = await approve('Box 2');
      const m = await books();
      const A = await onlineOpen(secretary, m.drawer);
      await onlineTake(secretary, 50);
      const paid = await one(await pay(200, { shiftId: A.id }), token);
      expect(paid, JSON.stringify(paid)).toMatchObject({ applied: true });
      const counted = m.drawer + 250;
      const close = op('shift.close', { shiftId: A.id, counted });
      const c = await one(close, token);
      expect(c, JSON.stringify(c)).toMatchObject({ state: 'applied', applied: true, reason: null });
      expect(c.result).toMatchObject({ shiftId: A.id, expected: counted, counted, variance: 0 });
      const ended = await shiftRow(A.id);
      expect(ended.state).toBe('closed');
      expect(new Date(ended.closed_at!).toISOString()).toBe(close.at);
      expect(await books()).toEqual({ ...m, drawer: counted });
      // the drawer is free again: the online rules are back
      const next = await onlineOpen(secretary, counted);
      await onlineClose(next.id, counted, secretary);
    });

    it("no shift named: the user's open shift takes it, as online; a card payment stays out, and cash from before it opened goes to the treasury", async () => {
      const token = await approve('Box 3');
      const m = await books();
      const before = ago(30);
      const A = await onlineOpen(secretary, m.drawer);
      await onlineTake(secretary, 50);
      const r = await one(await pay(200, {}), token);
      expect(r, JSON.stringify(r)).toMatchObject({ applied: true });
      expect(await sessionOf(r.result!['receiptNo'])).toBe(A.id);
      expect(await balanceOf('cash_main')).toBe(m.main);
      const card = await one(await pay(30, { method: 'card' }), token);
      expect(await sessionOf(card.result!['receiptNo'])).toBeNull();
      const early = await one(await pay(11, {}, { at: before }), token);
      expect(early, JSON.stringify(early)).toMatchObject({ applied: true, reason: null });
      expect(await sessionOf(early.result!['receiptNo'])).toBeNull();
      expect(await balanceOf('cash_main')).toBe(m.main + 11);
      const counted = m.drawer + 250;
      const closed = await onlineClose(A.id, counted, secretary);
      expect(closed.shift).toMatchObject({ expected: counted, variance: 0 });
      expect(await books()).toEqual({ ...m, drawer: counted, main: m.main + 11 });
    });

    it('a shift already closed never receives cash: named, or by its window; a manager\'s «تطبيق» goes to the treasury, flagged, the shift untouched', async () => {
      const token = await approve('Box 4');
      const m = await books();
      const A = await onlineOpen(secretary, m.drawer);
      const inside = new Date().toISOString();
      await onlineClose(A.id, m.drawer, secretary);
      const snap = (await shiftRow(A.id)).close_snapshot;
      const after = new Date().toISOString();

      const named = await pay(40, { shiftId: A.id });
      expect(await one(named, token)).toMatchObject({ state: 'review', applied: false, reason: 'shift_closed' });
      const byWindow = await pay(15, {}, { at: inside });
      expect(await one(byWindow, token)).toMatchObject({ state: 'review', applied: false, reason: 'shift_closed' });
      const late = await one(op('shift.close', { shiftId: A.id, counted: m.drawer }), token);
      expect(late).toMatchObject({ state: 'review', applied: false, reason: 'shift_closed' });
      expect(await books()).toEqual(m);
      expect((await resolve((await opRow(named.id)).id, { action: 'apply' })).body).toMatchObject({ applied: true, open: true, reason: 'shift_missing' });
      expect((await resolve((await opRow(byWindow.id)).id, { action: 'apply' })).body).toMatchObject({ applied: true, open: true, reason: 'shift_missing' });
      expect(await books()).toEqual({ ...m, main: m.main + 55 });
      // its count stays what it was; the paper's close has nothing to apply to
      const refused = await resolve((await opRow(late.id)).id, { action: 'apply' });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('offline_server_refused');
      expect((await resolve((await opRow(late.id)).id, { action: 'dismiss', note: 'أُغلقت من الموقع' })).body).toMatchObject({ resolution: 'dismissed' });
      expect((await shiftRow(A.id)).close_snapshot).toEqual(snap);

      // after it closed, and not in cash: today's rule
      const later = await one(await pay(9, {}, { at: after }), token);
      expect(later, JSON.stringify(later)).toMatchObject({ state: 'applied', reason: null });
      const card = await one(await pay(6, { method: 'card' }, { at: inside }), token);
      expect(card, JSON.stringify(card)).toMatchObject({ state: 'applied' });
    });

    it('a stale snapshot: its shift.open makes no shift, the declared float is kept for the manager, and what names it goes to the shift that is open', async () => {
      const token = await approve('Box 5');
      const m = await books();
      const A = await onlineOpen(secretary, m.drawer);
      await onlineTake(secretary, 50);
      const n = await shiftsOnDrawer();
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer + 30 });
      const r = await one(opened, token);
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true, reason: 'shift_overlap' });
      expect(r.result).toMatchObject({ shiftId: A.id, declaredFloat: m.drawer + 30, drawerAtSync: m.drawer + 50, gap: -20 });
      expect(await shiftsOnDrawer()).toBe(n);
      expect(row<{ record_id: number; record_model: string }>(await w.c1.db.execute(sql`select record_id, record_model from offline_ops where op_uuid = ${opened.id}`))).toEqual({ record_id: A.id, record_model: 'cash_session' });
      expect(await drawerBalance()).toBe(m.drawer + 50);

      const paid = await one(await pay(120, { shiftOp: opened.id }), token);
      expect(paid, JSON.stringify(paid)).toMatchObject({ applied: true });
      expect(await sessionOf(paid.result!['receiptNo'])).toBe(A.id);
      const counted = m.drawer + 170;
      const c = await one(op('shift.close', { shiftOp: opened.id, counted }), token);
      expect(c, JSON.stringify(c)).toMatchObject({ applied: true, reason: 'shift_overlap' });
      expect(c.result).toMatchObject({ shiftId: A.id, expected: counted, variance: 0 });
      expect((await shiftRow(A.id)).state).toBe('closed');
      expect(await books()).toEqual({ ...m, drawer: counted });
    });

    it('a stale snapshot, closed online after the sync: one count, nothing twice', async () => {
      const token = await approve('Box 6');
      const m = await books();
      const A = await onlineOpen(secretary, m.drawer);
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer });
      await one(opened, token);
      await one(await pay(70, { shiftOp: opened.id }), token);
      const closed = await onlineClose(A.id, m.drawer + 70, secretary);
      expect(closed.shift).toMatchObject({ expected: m.drawer + 70, variance: 0 });
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 70 });
      // what still names it finds it closed
      expect(await one(op('shift.close', { shiftOp: opened.id, counted: m.drawer + 70 }), token)).toMatchObject({ state: 'review', reason: 'shift_closed' });
      expect(await one(await pay(5, { shiftOp: opened.id }), token)).toMatchObject({ state: 'review', reason: 'shift_closed' });
    });

    it("another user's shift on the drawer: the same box. The stale open joins it, its cash goes in it, and its close closes it, flagged", async () => {
      const token = await approve('Box 7');
      const m = await books();
      const other = w.c1.users.admin;
      const A = await onlineOpen(other, m.drawer);
      await onlineTake(other, 25);
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer + 25 });
      expect((await one(opened, token)).result).toMatchObject({ shiftId: A.id, gap: 0 });
      const paid = await one(await pay(60, { shiftOp: opened.id }), token);
      expect(await sessionOf(paid.result!['receiptNo'])).toBe(A.id);
      const counted = m.drawer + 85;
      const c = await one(op('shift.close', { shiftOp: opened.id, counted }), token);
      expect(c, JSON.stringify(c)).toMatchObject({ applied: true, reason: 'shift_overlap' });
      expect(c.result).toMatchObject({ shiftId: A.id, variance: 0 });
      expect(await books()).toEqual({ ...m, drawer: counted });
    });

    it("by id, a shift must be the user's own and known: anything else waits for a manager", async () => {
      const token = await approve('Box 8');
      const m = await books();
      const A = await onlineOpen(w.c1.users.admin, m.drawer);
      const theirs = await pay(10, { shiftId: A.id });
      expect(await one(theirs, token)).toMatchObject({ state: 'review', applied: false, reason: 'refused', code: 'shift_not_yours' });
      const unknown = await pay(10, { shiftId: 99_999_901 });
      expect(await one(unknown, token)).toMatchObject({ state: 'review', applied: false, reason: 'shift_pending', code: 'shift_unknown' });
      expect(await one(op('shift.close', { shiftId: A.id, counted: m.drawer }), token)).toMatchObject({ state: 'review', applied: false, reason: 'refused', code: 'shift_not_yours' });
      expect(await one(await pay(10, { shiftId: A.id, shiftOp: randomUUID() }), token)).toMatchObject({ state: 'review', code: 'shift_ref_both' });
      expect(await one(op('shift.close', { counted: m.drawer }), token)).toMatchObject({ state: 'review', reason: 'invalid_body' });
      expect(await books()).toEqual(m);
      await onlineClose(A.id, m.drawer);
    });

    it('a shift.open inside a shift since closed does not apply: its cash may be in that count; a manager\'s «تطبيق» is flagged, and what waited goes on', async () => {
      const token = await approve('Box 9');
      const m = await books();
      const A = await onlineOpen(w.c1.users.admin, m.drawer);
      const inside = new Date().toISOString();
      // the PC's 40 is in the box when A counts it
      await onlineClose(A.id, m.drawer + 40, w.c1.users.admin, 'زيادة');
      const afterClose = await books();
      expect(afterClose).toEqual({ ...m, drawer: m.drawer + 40, overShort: m.overShort - 40 });
      const n = await shiftsOnDrawer();
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: inside });
      expect(await one(opened, token)).toMatchObject({ state: 'review', applied: false, reason: 'shift_closed', code: 'shift_overlap' });
      const cash = await pay(40, { shiftOp: opened.id }, { at: inside });
      expect(await one(cash, token)).toMatchObject({ state: 'review', applied: false, reason: 'shift_pending' });
      expect(await shiftsOnDrawer()).toBe(n);
      expect(await books()).toEqual(afterClose);

      const applied = await resolve((await opRow(opened.id)).id, { action: 'apply' });
      expect(applied.body).toMatchObject({ applied: true, open: true });
      expect(applied.body.result!['flags']).toContain('shift_overlap');
      expect(await shiftsOnDrawer()).toBe(n + 1);
      expect(await opRow(cash.id)).toMatchObject({ applied: true, state: 'applied' });
      const c = await one(op('shift.close', { shiftOp: opened.id, counted: m.drawer + 40 }, { at: new Date().toISOString() }), token);
      expect(c, JSON.stringify(c)).toMatchObject({ applied: true });
      // the shift it overlapped is counted in its window, so its count puts the box right, and the variance A posted comes back
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 40 });
    });

    it('a free drawer with no overlap behaves as before: a shift of its own, no flag', async () => {
      const token = await approve('Box 10');
      const m = await books();
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: ago(30) });
      const r = await one(opened, token);
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', reason: null });
      expect((await shiftRow(r.result!['shiftId'] as number)).state).toBe('offline');
      await one(await pay(35, { shiftOp: opened.id }, { at: ago(20) }), token);
      const c = await one(op('shift.close', { shiftOp: opened.id, counted: m.drawer + 35 }, { at: ago(10) }), token);
      expect(c, JSON.stringify(c)).toMatchObject({ applied: true, reason: null });
      expect(c.result).toMatchObject({ variance: 0 });
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 35 });
    });

    it('why an open shift counts what a PC posts to its drawer: yesterday\'s cash reaches a shift that counted it at opening, and nothing stays twice', async () => {
      const token = await approve('Box 11');
      const m = await books();
      const yesterday = addDays(today, -1);
      // the PC took 80 yesterday and has not sent it; today's cashier opens online and finds it in the box
      const A = await onlineOpen(w.c1.users.admin, m.drawer + 80, 'زيادة من أمس');
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 80, overShort: m.overShort - 80 });
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: `${yesterday}T10:00:00+03:00` });
      const r = await one(opened, token);
      expect(r, JSON.stringify(r)).toMatchObject({ applied: true });
      expect(r.result!['flags']).toEqual(['shift_float_gap', 'shift_overlap']);
      await one(op('payment.collect', { studentId: await owing(80, yesterday), amount: 80, method: 'cash', shiftOp: opened.id }, { at: `${yesterday}T11:00:00+03:00` }), token);
      await one(op('shift.close', { shiftOp: opened.id, counted: m.drawer + 80 }, { at: `${yesterday}T12:00:00+03:00` }), token);
      expect(await drawerBalance()).toBe(m.drawer + 160);
      // the box still holds what was counted this morning
      const closed = await onlineClose(A.id, m.drawer + 80, w.c1.users.admin, 'تصحيح');
      expect(closed.shift).toMatchObject({ counted: m.drawer + 80, variance: -80 });
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 80 });
    });

    it('why an offline shift does not: its float was counted by hand, so an earlier shift sent while it runs is already in it', async () => {
      const token = await approve('Box 12');
      const m = await books();
      const started = new Date().toISOString();
      const first = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: ago(120) });
      await one(first, token);
      await one(await pay(90, { shiftOp: first.id }, { at: ago(110) }), token);
      await one(op('shift.close', { shiftOp: first.id, counted: m.drawer + 90 }, { at: ago(100) }), token);
      const second = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer + 90 }, { at: started });
      expect(await one(second, token)).toMatchObject({ applied: true, reason: null });
      await one(await pay(10, { shiftOp: second.id }), token);
      // the first shift's entries were written inside this one's window
      const c = await one(op('shift.close', { shiftOp: second.id, counted: m.drawer + 100 }, { at: new Date().toISOString() }), token);
      expect(c.result).toMatchObject({ expected: m.drawer + 100, variance: 0 });
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 100 });
    });

    it('a close by id waits for what names that id, and for the cash of its user with no shift named; a settled row lets it through by itself', async () => {
      const token = await approve('Box 13');
      const m = await books();
      const A = await onlineOpen(secretary, m.drawer);
      const named = op('payment.collect', { studentId: 88_888_802, amount: 30, method: 'cash', shiftId: A.id });
      expect(await one(named, token)).toMatchObject({ state: 'review', code: 'student_not_found' });
      const plain = op('payment.collect', { studentId: 88_888_803, amount: 20, method: 'cash' });
      expect(await one(plain, token)).toMatchObject({ state: 'review', code: 'student_not_found' });
      const close = op('shift.close', { shiftId: A.id, counted: m.drawer + 50 });
      expect(await one(close, token)).toMatchObject({ state: 'review', applied: false, reason: 'shift_unsettled' });
      expect((await shiftRow(A.id)).state).toBe('open');
      await resolve((await opRow(named.id)).id, { action: 'dismiss', note: 'لا يوجد طالب' });
      expect(await opRow(close.id)).toMatchObject({ applied: false, reason: 'shift_unsettled' });
      await resolve((await opRow(plain.id)).id, { action: 'dismiss', note: 'لا يوجد طالب' });
      const done = await opRow(close.id);
      expect(done, JSON.stringify(done)).toMatchObject({ applied: true, state: 'applied' });
      expect((await shiftRow(A.id)).state).toBe('closed');
      expect(await drawerBalance()).toBe(m.drawer + 50);
    });

    it('the snapshot says which shifts are open, for a reception PC only', async () => {
      const m = await books();
      const A = await onlineOpen(secretary, m.drawer);
      await onlineTake(secretary, 50);
      const offlineOnly = await approve('Box 14');
      const s = await snapshotOf(offlineOnly);
      expect(s.openShifts).toEqual([{ id: A.id, shiftNo: A.shiftNo, drawerId: await drawer(), userId: secretary, openedAt: expect.any(String), openingFloat: m.drawer, expected: m.drawer + 50 }]);
      expect(new Date(s.openShifts[0]!.openedAt).getTime()).toBe(new Date(A.openedAt).getTime());
      expect((await snapshotOf(await approve('Box 15', w.c1, 'attendance'))).openShifts).toEqual([]);
      await onlineClose(A.id, m.drawer + 50, secretary);
      expect((await snapshotOf(offlineOnly)).openShifts).toEqual([]);
    });
  });

  describe('15. cash that was refused has a correct way in', () => {
    const payRow = async (s: number) => row<{ session_id: number | null; amount: number; payment_date: string; device_id: number }>(await w.c1.db.execute(sql`
      select session_id, amount::float8 as amount, payment_date::text as payment_date, device_id from payments where student_id = ${s}`));
    const reviewRow = (id: number) => w.call<OfflineReviewRow>('GET', P.reviewOne(id), { center: w.c1, token: admin });

    it('a student who is gone: a corrected body goes in through the same shift, date and device; the close then counts it once and 5209 has nothing', async () => {
      const token = await approve('Fix 1');
      const m = await books();
      const yesterday = addDays(today, -1);
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: `${yesterday}T09:00:00+03:00` });
      const shiftId = (await one(opened, token)).result!['shiftId'] as number;
      const taken = op('payment.collect', { studentId: 88_888_804, amount: 70, method: 'cash', shiftOp: opened.id }, { at: `${yesterday}T10:00:00+03:00`, no: 'OFF-9-1' });
      expect(await one(taken, token)).toMatchObject({ state: 'review', code: 'student_not_found' });
      const close = op('shift.close', { shiftOp: opened.id, counted: m.drawer + 70 }, { at: `${yesterday}T11:00:00+03:00` });
      expect(await one(close, token)).toMatchObject({ state: 'review', reason: 'shift_unsettled' });

      const s = await owing(70, yesterday);
      const { id } = await opRow(taken.id);
      const corrected = { studentId: s, amount: 70, method: 'cash' };
      const done = await resolve(id, { action: 'apply', note: 'الطالب الصحيح', body: corrected });
      expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true, state: 'resolved', resolution: 'applied', reason: 'manager_edited', open: false });
      // the original stays on the row, and what was applied beside it
      expect(done.body.body).toMatchObject({ studentId: 88_888_804 });
      expect(done.body.correctedBody).toEqual(corrected);
      const p = await payRow(s);
      expect(p).toMatchObject({ session_id: shiftId, amount: 70, payment_date: yesterday, device_id: row<{ device_id: number }>(await w.c1.db.execute(sql`select device_id from offline_ops where id = ${id}`)).device_id });
      const log = row<{ changes: { correctedBody: unknown } }>(await w.c1.db.execute(sql`select changes from audit_log where model = 'offline-op' and record_id = ${id} and action = 'apply'`));
      expect(log.changes.correctedBody).toEqual(corrected);

      const c = await opRow(close.id);
      expect(c, JSON.stringify(c)).toMatchObject({ applied: true, state: 'applied' });
      expect(c.result).toMatchObject({ expected: m.drawer + 70, variance: 0 });
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 70 });
    });

    it('a corrected body is checked by its kind\'s own schema, keeps its shift, and only comes with «تطبيق»', async () => {
      const token = await approve('Fix 2');
      const taken = op('payment.collect', { studentId: 88_888_805, amount: 5, method: 'cash', shiftOp: randomUUID() });
      await one(taken, token);
      const { id } = await opRow(taken.id);
      const s = await owing(5);
      const bad = await resolve(id, { action: 'apply', body: { studentId: s, amount: -5, method: 'cash' } });
      expect(bad.status).toBe(422);
      expect(bad.body.code).toBe('offline_body_invalid');
      const moved = await resolve(id, { action: 'apply', body: { studentId: s, amount: 5, method: 'cash', shiftOp: randomUUID() } });
      expect(moved.status).toBe(422);
      expect(moved.body.code).toBe('offline_body_shift');
      const onDismiss = await resolve(id, { action: 'dismiss', note: 'x', body: { studentId: s, amount: 5, method: 'cash' } });
      expect(onDismiss.status).toBe(422);
      expect(onDismiss.body.code).toBe('offline_body_invalid');
      const refused = await resolve(id, { action: 'apply', body: { studentId: 88_888_806, amount: 5, method: 'cash' } });
      expect(refused.status).toBe(404);
      const still = (await reviewRow(id)).body;
      expect(still).toMatchObject({ applied: false, open: true, correctedBody: null });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(0);
    });

    it('a proof that failed does not stop a corrected body: the manager\'s approval is the authority, and the row still says it failed', async () => {
      const token = await approve('Fix 3');
      const s = await owing(12);
      const bad = op('payment.collect', { studentId: s, amount: 99, method: 'cash' }, { proof: Buffer.alloc(32, 3).toString('base64') });
      expect(await one(bad, token)).toMatchObject({ state: 'review', reason: 'attribution_failed', code: 'pin_proof_invalid' });
      const done = await resolve((await opRow(bad.id)).id, { action: 'apply', body: { studentId: s, amount: 12, method: 'cash' } });
      expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true, attribution: 'pin_proof_invalid', reason: 'attribution_failed', open: false });
      expect(done.body.result!['flags']).toEqual(['attribution_failed', 'manager_edited']);
      expect((await payRow(s)).amount).toBe(12);
    });

    it('dismissing a money row: the cash has no document, the close posts the difference to 5209 once, and that stands', async () => {
      const token = await approve('Fix 4');
      const m = await books();
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: ago(60) });
      await one(opened, token);
      const taken = op('payment.collect', { studentId: 88_888_807, amount: 70, method: 'cash', shiftOp: opened.id }, { at: ago(50) });
      await one(taken, token);
      const close = op('shift.close', { shiftOp: opened.id, counted: m.drawer + 70 }, { at: ago(40) });
      expect(await one(close, token)).toMatchObject({ state: 'review', reason: 'shift_unsettled' });
      expect((await resolve((await opRow(taken.id)).id, { action: 'dismiss', note: 'لا مستند لهذا المبلغ' })).body).toMatchObject({ resolution: 'dismissed', applied: false });
      const c = await opRow(close.id);
      expect(c, JSON.stringify(c)).toMatchObject({ applied: true, reason: 'shift_float_gap' });
      expect(c.result).toMatchObject({ expected: m.drawer, counted: m.drawer + 70, variance: 70 });
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 70, overShort: m.overShort - 70 });
    });

    it('a manager\'s fallback: an expense, income or hand-over with no shift to bind goes to the treasury, flagged, with a shift required or not', async () => {
      const token = await approve('Fix 5');
      await w.c1.db.execute(sql`update acc_settings set require_shift = true where id = 1`);
      try {
        const m = await books();
        const expense = op('expense.create', { categoryId: await firstCategory('expense'), amount: 8 });
        expect(await one(expense, token)).toMatchObject({ state: 'review', code: 'acc_no_shift' });
        const income = op('income.create', { categoryId: await firstCategory('income'), amount: 21 });
        expect(await one(income, token)).toMatchObject({ state: 'review', code: 'acc_no_shift' });
        const named = op('expense.create', { categoryId: await firstCategory('expense'), amount: 3, treasuryId: await accountOf('bank_main') }, { staffId: w.c1.users.teacher });
        expect(await one(named, token)).toMatchObject({ state: 'review', reason: 'no_permission' });
        for (const o of [expense, income]) expect((await resolve((await opRow(o.id)).id, { action: 'apply' })).body).toMatchObject({ applied: true, open: true, reason: 'shift_missing' });
        expect((await resolve((await opRow(named.id)).id, { action: 'apply' })).body).toMatchObject({ applied: true, open: true, reason: 'shift_missing' });
        expect(await books()).toEqual({ ...m, main: m.main + 13 });
      } finally {
        await w.c1.db.execute(sql`update acc_settings set require_shift = false where id = 1`);
      }
    });

    it('a hand-over with no shift and no treasury stays in review with a clear code, and the corrected body names one', async () => {
      const token = await approve('Fix 6');
      const m = await books();
      const out = op('transfer.create', { kind: 'out', amount: 16 });
      expect(await one(out, token)).toMatchObject({ state: 'review', code: 'acc_no_shift' });
      const { id } = await opRow(out.id);
      const refused = await resolve(id, { action: 'apply' });
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe('offline_treasury_required');
      expect(await opRow(out.id)).toMatchObject({ applied: false });
      const done = await resolve(id, { action: 'apply', body: { kind: 'out', amount: 16, fromId: await accountOf('cash_main'), toId: await accountOf('owner_current') } });
      expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true, open: true, reason: 'shift_missing' });
      expect(done.body.result!['flags']).toEqual(['shift_missing', 'manager_edited']);
      expect(await books()).toEqual({ ...m, main: m.main - 16 });
      const t = row<{ kind: string; session_id: number | null }>(await w.c1.db.execute(sql`select kind, session_id from acc_cash_transfers where id = ${done.body.result!['id'] as number}`));
      expect(t).toEqual({ kind: 'out', session_id: null });
    });
  });

  describe('16. a transfer from the shift\'s own drawer is counted once', () => {
    const transferBody = async (extra: Record<string, unknown>) => ({ kind: 'transfer', amount: 7, fromId: await drawer(), toId: await accountOf('cash_main'), ...extra });

    for (const named of [true, false]) {
      const how = named ? 'naming its shift' : 'naming no shift';

      it(`${how}: applied before the close arrives, it is in the close's expected, and the drawer is the count`, async () => {
        const token = await approve(`Tr ${named} 1`);
        const m = await books();
        const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: ago(60), staffId: w.c1.users.owner });
        const shiftId = (await one(opened, token)).result!['shiftId'] as number;
        const t = op('transfer.create', await transferBody(named ? { shiftOp: opened.id } : {}), { at: ago(50), staffId: w.c1.users.owner });
        expect(await one(t, token)).toMatchObject({ state: 'review', reason: 'money_out' });
        const applied = await resolve((await opRow(t.id)).id, { action: 'apply' });
        expect(applied.body, JSON.stringify(applied.body)).toMatchObject({ applied: true, open: false });
        expect(row<{ session_id: number }>(await w.c1.db.execute(sql`select session_id from acc_cash_transfers where id = ${applied.body.result!['id'] as number}`)).session_id).toBe(shiftId);
        const c = await one(op('shift.close', { shiftOp: opened.id, counted: m.drawer - 7 }, { at: ago(40), staffId: w.c1.users.owner }), token);
        expect(c, JSON.stringify(c)).toMatchObject({ applied: true, reason: null });
        expect(c.result).toMatchObject({ expected: m.drawer - 7, variance: 0 });
        expect(await books()).toEqual({ ...m, drawer: m.drawer - 7, main: m.main + 7 });
      });

      it(`${how}: the close arrives first and waits; applying it lets the close through, and the drawer is the count`, async () => {
        const token = await approve(`Tr ${named} 2`);
        const m = await books();
        const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: ago(60), staffId: w.c1.users.owner });
        await one(opened, token);
        const t = op('transfer.create', await transferBody(named ? { shiftOp: opened.id } : {}), { at: ago(50), staffId: w.c1.users.owner });
        await one(t, token);
        const close = op('shift.close', { shiftOp: opened.id, counted: m.drawer - 7 }, { at: ago(40), staffId: w.c1.users.owner });
        expect(await one(close, token)).toMatchObject({ state: 'review', reason: 'shift_unsettled' });
        expect(await books()).toEqual(m);
        expect((await resolve((await opRow(t.id)).id, { action: 'apply' })).body).toMatchObject({ applied: true });
        const c = await opRow(close.id);
        expect(c, JSON.stringify(c)).toMatchObject({ applied: true, state: 'applied' });
        expect(c.result).toMatchObject({ expected: m.drawer - 7, variance: 0 });
        expect(await books()).toEqual({ ...m, drawer: m.drawer - 7, main: m.main + 7 });
      });
    }

    it('from an online shift that is open: inside that shift, and the online close counts it once', async () => {
      const token = await approve('Tr online');
      const m = await books();
      const A = await onlineOpen(w.c1.users.owner, m.drawer);
      const t = op('transfer.create', await transferBody({ shiftId: A.id }), { staffId: w.c1.users.owner });
      expect(await one(t, token)).toMatchObject({ state: 'review', reason: 'money_out' });
      expect((await resolve((await opRow(t.id)).id, { action: 'apply' })).body).toMatchObject({ applied: true });
      const closed = await onlineClose(A.id, m.drawer - 7);
      expect(closed.shift).toMatchObject({ expected: m.drawer - 7, variance: 0 });
      expect(await books()).toEqual({ ...m, drawer: m.drawer - 7, main: m.main + 7 });
    });

    it('a transfer after the shift\'s count holds nothing: only what happened inside its window', async () => {
      const token = await approve('Tr after');
      const m = await books();
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: ago(60), staffId: w.c1.users.owner });
      await one(opened, token);
      const t = op('transfer.create', await transferBody({}), { at: ago(10), staffId: w.c1.users.owner });
      await one(t, token);
      const c = await one(op('shift.close', { shiftOp: opened.id, counted: m.drawer }, { at: ago(40), staffId: w.c1.users.owner }), token);
      expect(c, JSON.stringify(c)).toMatchObject({ applied: true, reason: null });
      expect((await resolve((await opRow(t.id)).id, { action: 'dismiss', note: 'لم يحدث' })).body).toMatchObject({ resolution: 'dismissed' });
    });
  });

  describe('17. forged authors', () => {
    const forged = (): string => Buffer.alloc(32, 9).toString('base64');
    const reviewRow = (id: number) => w.call<OfflineReviewRow>('GET', P.reviewOne(id), { center: w.c1, token: admin });

    it('a wrong proof shows whatever else is wrong: a clock ahead, a revoked PC, another epoch, a second body', async () => {
      const token = await approve('Forged 1');
      const s = await owing(5);
      const far = new Date(Date.now() + 3_600_000).toISOString();
      const future = op('payment.collect', { studentId: s, amount: 5, method: 'cash' }, { at: far, proof: forged() });
      expect(await one(future, token)).toMatchObject({ state: 'review', reason: 'attribution_failed', code: 'pin_proof_invalid' });
      expect((await reviewRow((await opRow(future.id)).id)).body).toMatchObject({ attribution: 'pin_proof_invalid' });

      const honestFuture = op('payment.collect', { studentId: s, amount: 5, method: 'cash' }, { at: far });
      expect(await one(honestFuture, token)).toMatchObject({ state: 'review', reason: 'clock_future' });
      expect((await reviewRow((await opRow(honestFuture.id)).id)).body).toMatchObject({ attribution: null });

      const other = randomUUID();
      const r = await w.call<OfflineBatchResponse>('POST', P.ops, { center: w.c1, ip: freshIp(), headers: { authorization: `Bearer ${token}` }, body: { epoch: other, ops: [op('payment.collect', { studentId: s, amount: 5, method: 'cash' }, { proof: forged() })] } });
      expect(r.body.results[0]).toMatchObject({ state: 'review', reason: 'epoch_mismatch' });
      expect((await reviewRow((await opRow(r.body.results[0]!.id)).id)).body).toMatchObject({ attribution: 'pin_proof_invalid' });

      const first = op('payment.collect', { studentId: s, amount: 5, method: 'cash' });
      await one(first, token);
      const second = await one({ ...first, body: { studentId: s, amount: 500, method: 'cash' }, proof: forged() }, token);
      expect(second).toMatchObject({ state: 'review', reason: 'uuid_body_mismatch' });
      const kept = row<{ attribution: string | null }>(await w.c1.db.execute(sql`select attribution from offline_ops where op_uuid = ${first.id} and conflict_of is not null`));
      expect(kept.attribution).toBe('pin_proof_invalid');

      const stolen = await approve('Forged 2');
      const list = (await w.call<{ devices: { id: number; name: string }[] }>('GET', DESKTOP_PATHS.pcs, { center: w.c1, token: admin })).body;
      await w.call('POST', DESKTOP_PATHS.pcRevoke(list.devices.find((d) => d.name === 'Forged 2')!.id), { center: w.c1, token: admin });
      const revoked = op('payment.collect', { studentId: s, amount: 5, method: 'cash' }, { proof: forged() });
      expect(await one(revoked, stolen)).toMatchObject({ state: 'review', reason: 'attribution_failed', code: 'pin_proof_invalid' });
      expect(await one(op('payment.collect', { studentId: s, amount: 5, method: 'cash' }), stolen)).toMatchObject({ state: 'review', reason: 'pc_revoked' });
      // a manager who applies it sees it, and the row goes on saying so
      const applied = await resolve((await opRow(revoked.id)).id, { action: 'apply', note: 'راجعتها' });
      expect(applied.body, JSON.stringify(applied.body)).toMatchObject({ applied: true, attribution: 'pin_proof_invalid', reason: 'attribution_failed' });
      const log = row<{ changes: { attribution: string } }>(await w.c1.db.execute(sql`select changes from audit_log where model = 'offline-op' and action = 'apply' and record_id = ${(await opRow(revoked.id)).id}`));
      expect(log.changes.attribution).toBe('pin_proof_invalid');
    });
  });

  describe('18. how much a PC can leave', () => {
    it('a revoked PC: every open row it kept counts, whatever its reason; a row a manager settled makes room', async () => {
      const token = await approve('Limit 1');
      const list = (await w.call<{ devices: { id: number; name: string }[] }>('GET', DESKTOP_PATHS.pcs, { center: w.c1, token: admin })).body;
      const dev = list.devices.find((d) => d.name === 'Limit 1')!;
      await w.call('POST', DESKTOP_PATHS.pcRevoke(dev.id), { center: w.c1, token: admin });
      await w.c1.db.execute(sql`
        insert into offline_ops (op_uuid, body_hash, device_id, v, kind, epoch, staff_id, client_at, offset_ms, occurred_at, body, state, reason, open)
        select gen_random_uuid(), 'x', ${dev.id}, 1, 'payment.collect', ${epoch}::uuid, ${secretary}, now(), 0, now(), '{}'::jsonb, 'review', 'uuid_body_mismatch', true
        from generate_series(1, ${OFFLINE_LIMITS.revokedKeepMax})`);
      const over = op('payment.collect', { studentId: 1, amount: 1, method: 'cash' });
      const r = await w.call<{ code: string }>('POST', P.ops, { center: w.c1, ip: freshIp(), headers: { authorization: `Bearer ${token}` }, body: { epoch, ops: [signed(over)] } });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('offline_revoked_full');
      await w.c1.db.execute(sql`update offline_ops set open = false, state = 'resolved', resolution = 'dismissed' where id = (select id from offline_ops where device_id = ${dev.id} order by id limit 1)`);
      expect(await one(over, token)).toMatchObject({ state: 'review', reason: 'pc_revoked' });
      await w.c1.db.execute(sql`delete from offline_ops where device_id = ${dev.id}`);
    });

    it('one UUID with new bodies: a few rows, then nothing more is kept and the PC is told', async () => {
      const token = await approve('Limit 2');
      const s = await owing(1);
      const first = op('payment.collect', { studentId: s, amount: 1, method: 'cash' });
      expect(await one(first, token)).toMatchObject({ state: 'applied' });
      const again = (amount: number) => one({ ...first, body: { studentId: s, amount, method: 'cash' }, proof: undefined }, token);
      for (let i = 0; i < OFFLINE_LIMITS.uuidConflictsMax; i++) expect(await again(i + 2)).toMatchObject({ state: 'review', applied: false, reason: 'uuid_body_mismatch', code: null });
      expect(await again(100)).toMatchObject({ state: 'review', applied: false, reason: 'uuid_body_mismatch', code: 'uuid_conflicts_full' });
      expect(row<{ n: number }>(await w.c1.db.execute(sql`select count(*)::int as n from offline_ops where op_uuid = ${first.id} and conflict_of is not null`)).n).toBe(OFFLINE_LIMITS.uuidConflictsMax);
      // a body it kept answers from its row; the first one still answers as it did
      expect(await again(2)).toMatchObject({ reason: 'uuid_body_mismatch', code: null });
      expect(await one(first, token)).toMatchObject({ state: 'applied' });
    });
  });

  describe('19. a shift\'s report', () => {
    it("a synced payment is in the shift it was taken in, not in the one open at sync; a card payment of an offline shift is in that shift's window", async () => {
      const token = await approve('Report 1');
      const m = await books();
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: ago(120) });
      const shiftId = (await one(opened, token)).result!['shiftId'] as number;
      // the same user, online, before the rest arrives: the box holds the 45 by now, and they count it
      const A = await onlineOpen(secretary, m.drawer + 45, 'زيادة');
      const cardStudent = await owing(33);
      const cash = op('payment.collect', { studentId: await owing(45), amount: 45, method: 'cash', shiftOp: opened.id }, { at: ago(110) });
      const card = op('payment.collect', { studentId: cardStudent, amount: 33, method: 'card', shiftOp: opened.id }, { at: ago(100) });
      for (const o of [cash, card]) expect(await one(o, token), o.id).toMatchObject({ applied: true });
      expect(await one(op('shift.close', { shiftOp: opened.id, counted: m.drawer + 45 }, { at: ago(90) }), token)).toMatchObject({ applied: true });
      const ofOffline = await withTenant(w.c1.db, () => shiftReport(w.c1.db, shiftId, 'ar'));
      const ofOnline = await withTenant(w.c1.db, () => shiftReport(w.c1.db, A.id, 'ar'));
      expect(ofOnline.lines.filter((l) => l.kind === 'payment')).toEqual([]);
      expect(ofOnline.methods).toEqual([]);
      expect(ofOffline.lines.filter((l) => l.kind === 'payment').map((l) => [l.method, l.amount]).sort()).toEqual([['card', 33], ['cash', 45]]);
      expect(ofOffline.methods.map((x) => [x.method, x.collected]).sort()).toEqual([['card', 33], ['cash', 45]]);
      const when = row<{ at: Date }>(await w.c1.db.execute(sql`select created_at as at from payments where student_id = ${cardStudent}`)).at;
      expect(new Date(when).toISOString()).toBe(card.at);
      await onlineClose(A.id, m.drawer + 45, secretary, 'تصحيح');
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 45 });
    });

    it('online, a payment keeps the server\'s now', async () => {
      const before = Date.now();
      const A = await onlineOpen(secretary, await drawerBalance());
      const s = await onlineTake(secretary, 5);
      const when = row<{ at: Date }>(await w.c1.db.execute(sql`select created_at as at from payments where student_id = ${s}`)).at;
      expect(new Date(when).getTime()).toBeGreaterThanOrEqual(before - 2000);
      await onlineClose(A.id, await drawerBalance());
    });
  });

  describe('20. smaller', () => {
    it("a dismissal that loses the race to an apply is refused: what applied stays applied", async () => {
      const token = await approve('Race 1');
      const s = await owing(20);
      const o = op('payment.collect', { studentId: s, amount: 20, method: 'cash' }, { staffId: w.c1.users.teacher });
      await one(o, token);
      const { id } = await opRow(o.id);
      const dismissing = await w.c1.db.transaction(async (tx) => {
        await tx.execute(sql`select 1 from offline_ops where id = ${id} for update`);
        const answer = resolve(id, { action: 'dismiss', note: 'سبق تطبيقها' });
        await new Promise((done) => setTimeout(done, 400));
        // an apply that flagged something: applied, and still open
        await tx.execute(sql`update offline_ops set applied = true, state = 'resolved', resolution = 'applied', reason = 'possible_duplicate' where id = ${id}`);
        return { answer };
      });
      const answer = await dismissing.answer;
      expect(answer.status).toBe(409);
      expect(answer.body.code).toBe('offline_review_closed');
      expect(await opRow(o.id)).toMatchObject({ applied: true, state: 'resolved' });
      expect(row<{ resolution: string }>(await w.c1.db.execute(sql`select resolution from offline_ops where id = ${id}`)).resolution).toBe('applied');
    });

    it("yesterday's offline expense is not against today's limit; today's is", async () => {
      const token = await approve('Limit day');
      const m = await books();
      const yesterday = addDays(today, -1);
      const started = new Date().toISOString();
      const already = await withTenant(w.c1.db, () => runInTx((tx) => spentToday(tx, secretary)));
      await w.c1.db.execute(sql`update acc_settings set expense_limit = 50 where id = 1`);
      try {
        const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer }, { at: `${yesterday}T09:00:00+03:00` });
        await one(opened, token);
        const e = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 45, shiftOp: opened.id }, { at: `${yesterday}T10:00:00+03:00` }), token);
        expect(e.result).toMatchObject({ state: 'pending' });
        await one(op('shift.close', { shiftOp: opened.id, counted: m.drawer - 45 }, { at: `${yesterday}T11:00:00+03:00` }), token);
        const spent = () => withTenant(w.c1.db, () => runInTx((tx) => spentToday(tx, secretary)));
        expect(await spent()).toBe(already);
        const later = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer - 45 }, { at: started });
        await one(later, token);
        const f = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 5, shiftOp: later.id }), token);
        expect(f.result).toMatchObject({ state: 'pending' });
        expect(await spent()).toBe(already + 5);
        await one(op('shift.close', { shiftOp: later.id, counted: m.drawer - 50 }), token);
      } finally {
        await w.c1.db.execute(sql`update acc_settings set expense_limit = 100000 where id = 1`);
      }
    });

    it('a payment and a sale whose entry moves past a lock are flagged', async () => {
      const token = await approve('Lock flag');
      const lock = addDays(today, -3);
      const inLock = `${addDays(today, -5)}T12:00:00+03:00`;
      const item = await newItem(40, 5);
      await w.c1.db.execute(sql`update acc_settings set lock_date = ${lock}::date where id = 1`);
      try {
        const p = await one(op('payment.collect', { studentId: await owing(25, addDays(today, -5)), amount: 25, method: 'cash' }, { at: inLock }), token);
        expect(p, JSON.stringify(p)).toMatchObject({ state: 'applied', reason: 'period_locked' });
        const walkIn = await one(op('book.sale', { walkIn: { name: 'زائر' }, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 40, prices: [{ itemId: item, price: 40 }] }, { at: inLock }), token);
        expect(walkIn, JSON.stringify(walkIn)).toMatchObject({ state: 'applied', reason: 'period_locked' });
        const [st] = await createStudents(w.c1.db, b, 1);
        const sold = await one(op('book.sale', { studentId: st, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 40, prices: [{ itemId: item, price: 40 }] }, { at: inLock }), token);
        expect(sold, JSON.stringify(sold)).toMatchObject({ state: 'applied', reason: 'period_locked' });
        const open = await one(op('payment.collect', { studentId: await owing(5), amount: 5, method: 'cash' }), token);
        expect(open, JSON.stringify(open)).toMatchObject({ state: 'applied', reason: null });
      } finally {
        await w.c1.db.execute(sql`update acc_settings set lock_date = null where id = 1`);
      }
    });

    it('a dismissed shift.close leaves an exit: a manager closes the shift online by what is there, and a later close finds it closed', async () => {
      const token = await approve('Stranded');
      const m = await books();
      const opened = op('shift.open', { drawerId: await drawer(), openingFloat: m.drawer });
      const began = await one(opened, token);
      expect(began, JSON.stringify(began)).toMatchObject({ applied: true });
      const shiftId = began.result!['shiftId'] as number;
      await one(op('payment.collect', { studentId: await owing(30), amount: 30, method: 'cash', shiftOp: opened.id }), token);
      const close = op('shift.close', { shiftOp: opened.id, counted: m.drawer + 30 }, { staffId: w.c1.users.teacher });
      expect(await one(close, token)).toMatchObject({ state: 'review', reason: 'no_permission' });
      expect((await resolve((await opRow(close.id)).id, { action: 'dismiss', note: 'خطأ' })).body).toMatchObject({ resolution: 'dismissed' });
      expect(row<{ state: string }>(await w.c1.db.execute(sql`select state from cash_sessions where id = ${shiftId}`)).state).toBe('offline');
      // its own cashier may not, a manager may
      const refused = withTenant(w.c1.db, () => runInTx((tx) => closeShift(tx, shiftId, { counted: m.drawer + 30 }, { userId: secretary, canCloseOthers: false }, 'ar')));
      await expect(refused).rejects.toMatchObject({ response: expect.objectContaining({ code: 'acc_shift_not_yours' }) });
      const closed = await onlineClose(shiftId, m.drawer + 30);
      expect(closed.shift).toMatchObject({ state: 'closed', expected: m.drawer + 30, variance: 0 });
      expect(await books()).toEqual({ ...m, drawer: m.drawer + 30 });
      expect(await one(op('shift.close', { shiftOp: opened.id, counted: m.drawer + 30 }), token)).toMatchObject({ state: 'review', reason: 'shift_closed' });
    });
  });

  describe('smaller', () => {
    it("a manager's request stays theirs after an operation applies: the request log names them", async () => {
      const token = await approve('Log');
      const s = await owing(3);
      const o = op('payment.collect', { studentId: s, amount: 3, method: 'cash' }, { staffId: w.c1.users.teacher });
      await one(o, token);
      const [saved] = (await w.c1.db.select().from(offlineOps).where(eq(offlineOps.opUuid, o.id)));
      const manager = { ...testOwner, id: w.c1.users.owner };
      const after = await withTenant(w.c1.db, async () => {
        await applyByManager(saved!, manager, null);
        return ctx().user;
      }, manager);
      expect(after?.id).toBe(manager.id);
    });

    it('the snapshot compresses off the event loop and holds no notes', async () => {
      await owing(4);
      await w.c1.db.execute(sql`update installments set note = 'سري' where id in (select id from installments limit 3)`);
      const s = await snapshotOf(pc);
      expect(s.installments.length).toBeGreaterThan(0);
      expect(JSON.stringify(s.installments)).not.toContain('note');
      const zipped = gzipSnapshot(s);
      expect(zipped).toBeInstanceOf(Promise);
      expect(JSON.parse(gunzipSync(await zipped).toString('utf8'))).toEqual(s);
    });
  });
});
