/**
 * What the independent review of the offline server found (docs/DESKTOP-OFFLINE-PLAN.md §9), each as the scenario it described, over HTTP with the
 * real guards (mobile/staff-world.ts): late numbers, revenue that must not go backwards, a shift's order, held operations, a sale's date, passing
 * failures, a shift's numbers next to an online one; who an operation names, money going out, a PC's profile, a PIN's owner, a revoked PC; and what
 * could never apply.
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
import { createIncome } from '../../src/accounting/cash-docs.js';
import { postingContext } from '../../src/accounting/post.js';
import { closeShift, openShift, shiftCash } from '../../src/accounting/shifts.js';
import { syncStudents } from '../../src/accounting/sync-students.js';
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
    it("an online shift's expected cash does not take in an offline shift's money", async () => {
      const token = await approve('Numbers 1');
      const d = await drawer();
      const float = await drawerBalance();
      const owner = w.c1.users.owner;
      const opening = await withTenant(w.c1.db, () => runInTx((tx) => openShift(tx, { drawerId: d, openingFloat: float }, { userId: owner }, 'ar')));
      const expected = () => withTenant(w.c1.db, () => runInTx((tx) => shiftCash(tx, opening.id)));
      expect((await expected()).expected).toBe(float);
      // yesterday's shift on this drawer, arriving now
      const yesterday = addDays(today, -1);
      const opened = op('shift.open', { drawerId: d, openingFloat: float }, { at: `${yesterday}T10:00:00+03:00` });
      expect(await one(opened, token)).toMatchObject({ applied: true, reason: 'shift_overlap' });
      const s = await owing(80, yesterday);
      expect(await one(op('payment.collect', { studentId: s, amount: 80, method: 'cash', shiftOp: opened.id }, { at: `${yesterday}T11:00:00+03:00` }), token)).toMatchObject({ applied: true });
      await one(op('shift.close', { shiftOp: opened.id, counted: float + 80 }, { at: `${yesterday}T12:00:00+03:00` }), token);
      expect(await expected()).toMatchObject({ expected: float, other: 0 });
      const closed = await withTenant(w.c1.db, () => runInTx((tx) => closeShift(tx, opening.id, { counted: float }, { userId: owner, canCloseOthers: true }, 'ar')));
      expect(closed.shift.variance).toBe(0);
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
      for (const staffId of [secretary, w.c1.users.owner]) {
        const token = await approve(`Expense ${staffId}`);
        const float = await drawerBalance();
        const opened = op('shift.open', { drawerId: await drawer(), openingFloat: float }, { staffId, at: ago(60) });
        expect(await one(opened, token)).toMatchObject({ applied: true });
        const e = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 12, shiftOp: opened.id }, { staffId, at: ago(50) }), token);
        expect(e, JSON.stringify(e)).toMatchObject({ state: 'applied', applied: true });
        expect(e.result).toMatchObject({ state: 'pending' });
        const doc = row<{ state: string; approved_by: number | null }>(await w.c1.db.execute(sql`select state, approved_by from acc_expenses where id = ${e.result!['id'] as number}`));
        expect(doc).toEqual({ state: 'pending', approved_by: null });
        expect(await one(op('shift.close', { shiftOp: opened.id, counted: float - 12 }, { staffId, at: ago(40) }), token)).toMatchObject({ applied: true });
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
      expect(await opRow(close.id)).toMatchObject({ applied: true, state: 'applied' });
      expect((await opRow(close.id)).result).toMatchObject({ variance: 0 });
      expect((await resolve((await opRow(between.id)).id, { action: 'dismiss', note: 'لم يحدث' })).body).toMatchObject({ applied: false });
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
