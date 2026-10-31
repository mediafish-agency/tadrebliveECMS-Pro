/**
 * What the independent reviews of the offline server found (docs/DESKTOP-OFFLINE-PLAN.md §9), each as the scenario it described, over HTTP with the
 * real guards (mobile/staff-world.ts): late numbers, revenue that must not go backwards, a PC's order, held operations, a sale's date, passing
 * failures; who an operation names, money going out, a PC's profile, a PIN's owner, a revoked PC; and what could never apply. Then the redesign of
 * 2026-10-31: shifts open and close only online, and every offline movement of cash posts to the box it sits in: those scenarios are physically
 * real, and each ends with the drawer's ledger set against what is in it, and 5209 against nothing but a shortage really counted.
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
import { createIncome, spentToday, voidCashDoc } from '../../src/accounting/cash-docs.js';
import { postingContext } from '../../src/accounting/post.js';
import { accFlushTestHooks, drainQueue } from '../../src/accounting/queue.js';
import { closeShift, openShift, shiftCash, shiftReport } from '../../src/accounting/shifts.js';
import { syncStudents } from '../../src/accounting/sync-students.js';
import { createPreOrder } from '../../src/inventory/sales.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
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

/** A whole day's documents of `at` on a drawer, no shift known: every yearly number a PC can take in one. */
async function wholeDay(at: string, token = pc): Promise<{ income: string; expense: string; transfer: string; results: OfflineOpResult[] }> {
  const named = { drawerId: await drawer() };
  const results = await send([
    op('income.create', { categoryId: await firstCategory('income'), amount: 30, ...named }, { at }),
    op('expense.create', { categoryId: await firstCategory('expense'), amount: 10, ...named }, { at }),
    op('transfer.create', { kind: 'out', amount: 5, ...named }, { at }),
  ], token);
  for (const r of results) expect(r, JSON.stringify(r)).toMatchObject({ applied: true });
  return { income: results[0]!.result!['no'] as string, expense: results[1]!.result!['no'] as string, transfer: results[2]!.result!['no'] as string, results };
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
    // a box with enough in it for any test to take money out
    await onlineIncome(5000, await drawer());
  });

  beforeEach(async () => {
    await setAccess('full');
    // every test's drawer starts free, and nothing is waiting: what earlier tests left is history, with no window a later `at` can fall into
    await w.c1.db.execute(sql`update offline_ops set state = 'resolved', open = false where not applied and state in ('review', 'held')`);
    await w.c1.db.execute(sql`update cash_sessions set state = 'closed', closed_at = opened_at, counted = coalesce(counted, 0) where state <> 'closed'`);
    await w.c1.db.execute(sql`update cash_sessions set closed_at = opened_at where closed_at > opened_at`);
  });

  describe('1. numbers', () => {
    it('a whole late day takes numbers of its own year, the counters do not move, and today\'s documents go on after it', async () => {
      const first = await wholeDay(ago(30));
      const counters = async () => (await w.c1.db.execute(sql`select code, year, next_value from sequences where code in ('acc_income', 'acc_expense', 'acc_transfer') order by code`)).rows;
      const before = await counters();
      const late = await wholeDay(`${lastYear}-12-31T15:00:00+02:00`);
      expect(late.income).toBe(`OI-${lastYear}-000001`);
      expect(late.expense).toBe(`EX-${lastYear}-000001`);
      expect(late.transfer).toBe(`CT-${lastYear}-000001`);
      expect(await counters()).toEqual(before);
      const second = await wholeDay(`${lastYear}-12-31T16:00:00+02:00`);
      expect(second.income).toBe(`OI-${lastYear}-000002`);
      const now = await wholeDay(new Date().toISOString());
      const next = (no: string) => `${no.slice(0, -6)}${String(Number(no.slice(-6)) + 1).padStart(6, '0')}`;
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
        ctx().offline = { deviceId: 1, at: new Date(`${lastYear}-12-31T12:00:00Z`), date: `${lastYear}-12-31`, no: null, sessionId: null, drawerId: null, flags: [] };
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

  describe('3. a PC\'s order', () => {
    it('«تطبيق» of attendance out of a PC\'s order is refused with a clear message, the list says what it waits for, and money waits for nothing', async () => {
      const token = await approve('Order 1');
      const groupId = await createGroup(w.c1.db, b, { teacherId: await createTeacher(w.c1.db, 'مدرس الترتيب'), startDate: addDays(today, -30) });
      const [s1, s2] = await createStudents(w.c1.db, b, 2);
      const checkIn = (studentId: number, more: Record<string, unknown> = {}) => ({ groupId, date: today, startTime: '16:00', studentId, ...more });
      const money = op('payment.collect', { studentId: 88_888_800, amount: 5, method: 'cash' });
      expect(await one(money, token)).toMatchObject({ state: 'review', code: 'student_not_found' });
      const bad = op('attendance.check_in', checkIn(s1!));
      expect(await one(bad, token)).toMatchObject({ state: 'review', code: 'guest_unconfirmed' });
      const moneyAfter = op('payment.collect', { studentId: 88_888_801, amount: 6, method: 'cash' });
      expect(await one(moneyAfter, token)).toMatchObject({ state: 'review', code: 'student_not_found' });
      const next = op('attendance.check_in', checkIn(s2!));
      expect(await one(next, token)).toMatchObject({ state: 'review', code: 'guest_unconfirmed' });
      const [first, second, cash] = await Promise.all([opRow(bad.id), opRow(next.id), opRow(moneyAfter.id)]);
      const refused = await resolve(second.id, { action: 'apply', body: checkIn(s2!, { guestConfirmed: true }) });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('offline_out_of_order');
      const page = await review();
      expect(page.rows.find((x) => x.id === second.id)?.blockedBy).toBe(first.id);
      expect(page.rows.find((x) => x.id === first.id)?.blockedBy).toBeNull();
      // money behind an unsettled mark, and a mark behind unsettled money: neither is in the other's way
      expect(page.rows.find((x) => x.id === cash.id)?.blockedBy).toBeNull();
      const s = await owing(6);
      expect((await resolve(cash.id, { action: 'apply', body: { studentId: s, amount: 6, method: 'cash' } })).body).toMatchObject({ applied: true });
      expect((await resolve(first.id, { action: 'dismiss', note: 'لم يحضر' })).body).toMatchObject({ resolution: 'dismissed' });
      expect((await resolve(second.id, { action: 'apply', body: checkIn(s2!, { guestConfirmed: true }) })).body).toMatchObject({ applied: true });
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
    it('more held than one call drains: the new work waits its turn, and all of it lands in the shift it names, in order', async () => {
      const token = await approve('Held 1');
      const float = await drawerBalance();
      const A = await onlineOpen(secretary, float);
      await setAccess('full', 'suspended');
      const [s] = await createStudents(w.c1.db, b, 1);
      const held = Array.from({ length: OFFLINE_LIMITS.heldPerCall + 4 }, (_, i) => op('payment.collect', { studentId: s, amount: 1, method: 'cash', shiftId: A.id }, { at: ago(230 - i) }));
      for (const list of [held.slice(0, 50), held.slice(50, 100), held.slice(100)]) {
        for (const r of await send(list, token)) expect(r.state).toBe('held');
      }
      await setAccess('full');
      const fresh = op('payment.collect', { studentId: s, amount: 1, method: 'cash', shiftId: A.id }, { at: ago(10) });
      const stopped = await send([fresh], token);
      expect(stopped).toEqual([expect.objectContaining({ id: fresh.id, state: 'retry', applied: false })]);
      expect((await w.c1.db.execute(sql`select 1 from offline_ops where op_uuid = ${fresh.id}`)).rows).toHaveLength(0);
      const after = await send([fresh], token);
      // the student's other payments of that amount are looked at, as any would be; the shift is what this test is about
      expect(after[0], JSON.stringify(after[0])).toMatchObject({ state: 'applied', applied: true });
      const count = row<{ n: number }>(await w.c1.db.execute(sql`select count(*)::int as n from payments where student_id = ${s} and session_id = ${A.id}`)).n;
      expect(count).toBe(held.length + 1);
      expect((await onlineClose(A.id, float + held.length + 1, secretary)).shift.variance).toBe(0);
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

  describe('7. who an operation names', () => {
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

  describe('8. money going out', () => {
    it('an offline expense never approves itself, whoever recorded it: its cash is out, as the recorder\'s advance, until someone approves it', async () => {
      for (const staffId of [secretary, w.c1.users.owner]) {
        const token = await approve(`Expense ${staffId}`);
        const float = await drawerBalance();
        const A = await onlineOpen(staffId, float);
        const e = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 12, shiftId: A.id }, { staffId }), token);
        expect(e, JSON.stringify(e)).toMatchObject({ state: 'applied', applied: true });
        expect(e.result).toMatchObject({ state: 'pending' });
        const doc = row<{ state: string; approved_by: number | null }>(await w.c1.db.execute(sql`select state, approved_by from acc_expenses where id = ${e.result!['id'] as number}`));
        expect(doc).toEqual({ state: 'pending', approved_by: null });
        expect((await onlineClose(A.id, float - 12, staffId)).shift).toMatchObject({ variance: 0, pendingExpenses: 12 });
        expect(await drawerBalance()).toBe(float - 12);
      }
    });

    it('the manager who applies an expense is its approver, and the staff member stays its recorder', async () => {
      const token = await approve('Approver');
      const e = op('expense.create', { categoryId: await firstCategory('expense'), amount: 8, drawerId: await drawer() }, { staffId: w.c1.users.teacher, at: ago(50) });
      expect(await one(e, token)).toMatchObject({ state: 'review', reason: 'no_permission' });
      const done = await resolve((await opRow(e.id)).id, { action: 'apply' });
      expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true });
      const doc = row<{ state: string; approved_by: number; created_by: number }>(await w.c1.db.execute(sql`select state, approved_by, created_by from acc_expenses where id = ${done.body.result!['id'] as number}`));
      expect(doc).toEqual({ state: 'posted', approved_by: w.c1.users.admin, created_by: w.c1.users.teacher });
    });
  });

  describe('9. a PC\'s profile', () => {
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

  describe('10. a PIN\'s owner', () => {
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

  describe('11. a revoked PC', () => {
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

  describe('12. what could never apply', () => {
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
        const box = await drawerBalance();
        const named = { drawerId: await drawer() };
        const e = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 15, ...named }, { at: `${inLock}T11:00:00+03:00` }), token);
        expect(e, JSON.stringify(e)).toMatchObject({ state: 'applied', applied: true, reason: 'period_locked' });
        const i = await one(op('income.create', { categoryId: await firstCategory('income'), amount: 9, ...named }, { at: `${inLock}T11:30:00+03:00` }), token);
        expect(i, JSON.stringify(i)).toMatchObject({ state: 'applied', applied: true, reason: 'period_locked' });
        expect(row<{ d: string }>(await w.c1.db.execute(sql`select date::text as d from acc_expenses where id = ${e.result!['id'] as number}`)).d).toBe(inLock);
        const dated = row<{ d: string }>(await w.c1.db.execute(sql`select entry_date::text as d from acc_entries where source_type = 'other_income' and source_id = ${i.result!['id'] as number}`));
        expect(dated.d).toBe(addDays(lock, 1));
        expect(await drawerBalance()).toBe(box - 6);
      } finally {
        await w.c1.db.execute(sql`update acc_settings set lock_date = null where id = 1`);
      }
    });
  });

  describe('13. one box of cash: every offline movement posts to the box it sits in, and only an online count posts a variance', () => {
    let boxNo = 0;
    /** A box of its own for one scenario, holding `cash`: its ledger is compared with what is physically in it. */
    const newBox = async (cash = 0): Promise<number> => {
      const code = `19${String(Date.now()).slice(-7)}${String(++boxNo).padStart(3, '0')}`;
      const id = row<{ id: number }>(await w.c1.db.execute(sql`
        insert into acc_accounts (code, name_ar, type, parent_id, treasury_kind) select ${code}, ${`صندوق ${code}`}, type, parent_id, 'drawer' from acc_accounts where system_key = 'drawer_main' returning id`)).id;
      if (cash) await onlineIncome(cash, id);
      return id;
    };
    const ledger = async (account: number): Promise<number> => row<{ b: number }>(await w.c1.db.execute(sql`select coalesce(sum(debit - credit), 0)::float8 as b from acc_lines where account_id = ${account}`)).b;
    const openOn = (box: number, userId: number, openingFloat: number, floatReason?: string) =>
      withTenant(w.c1.db, () => runInTx((tx) => openShift(tx, { drawerId: box, openingFloat, floatReason }, { userId }, 'ar')), as(userId));
    const closeOn = (id: number, counted: number, by: number, o: { handover?: number; varianceReason?: string } = {}) =>
      withTenant(w.c1.db, () => runInTx((tx) => closeShift(tx, id, { counted, ...o }, { userId: by, canCloseOthers: true }, 'ar')), as(by));
    /** The end of every scenario: the ledger is what is in the box, and 5209 holds only a shortage really counted. */
    const settled = async (box: number, m: Awaited<ReturnType<typeof books>>, physical: number, o: { main?: number; shortage?: number } = {}) => {
      expect(await ledger(box), 'the ledger is the box').toBe(physical);
      expect(await balanceOf('cash_over_short'), '5209').toBe(m.overShort + (o.shortage ?? 0));
      expect(await balanceOf('cash_main'), 'the main treasury').toBe(o.main ?? m.main);
    };
    const pay = async (amount: number, o: Record<string, unknown>, at: Partial<OfflineOp> = {}) => op('payment.collect', { studentId: await owing(amount), amount, method: 'cash', ...o }, at);
    const sessionOf = async (receiptNo: unknown) => row<{ session_id: number | null }>(await w.c1.db.execute(sql`select session_id from payments where receipt_no = ${receiptNo as string}`)).session_id;
    const docSession = async (table: string, id: unknown) => row<{ session_id: number | null; treasury_id?: number }>(await w.c1.db.execute(sql`select * from ${sql.raw(table)} where id = ${id as number}`)).session_id;
    const shiftRow = async (id: number) => row<{ state: string; variance: number | null; close_snapshot: unknown }>(await w.c1.db.execute(sql`select state, variance::float8 as variance, close_snapshot from cash_sessions where id = ${id}`));
    const withRequireShift = async (f: () => Promise<void>) => {
      await w.c1.db.execute(sql`update acc_settings set require_shift = true where id = 1`);
      try {
        await f();
      } finally {
        await w.c1.db.execute(sql`update acc_settings set require_shift = false where id = 1`);
      }
    };

    describe('a shift goes on through an outage', () => {
      it('float 100, took 50 online, +200 offline by shiftId, closed online counting 350: variance 0, the ledger 350, the report right', async () => {
        const token = await approve('Box 1');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        await onlineTake(secretary, 50);
        const r = await one(await pay(200, { shiftId: A.id }), token);
        expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true, reason: null });
        expect(await sessionOf(r.result!['receiptNo'])).toBe(A.id);
        const closed = await closeOn(A.id, 350, secretary);
        expect(closed.shift).toMatchObject({ state: 'closed', expected: 350, counted: 350, variance: 0 });
        expect(closed.cash).toMatchObject({ receipts: 250, other: 0 });
        expect(closed.lines.filter((l) => l.kind === 'payment').map((l) => l.amount).sort()).toEqual([200, 50]);
        await settled(D, m, 350);
      });

      it('the same with an expense and its pending advance, a walk-in sale, income and a hand-over to main: all in it, variance 0', async () => {
        const token = await approve('Box 2');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        await onlineTake(secretary, 50);
        const item = await newItem(40, 5);
        const named = { shiftId: A.id };
        const [paid, spent, sold, earned, out] = await send([
          await pay(200, named),
          op('expense.create', { categoryId: await firstCategory('expense'), amount: 30, ...named }),
          op('book.sale', { walkIn: { name: 'زائر' }, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 40, prices: [{ itemId: item, price: 40 }], ...named }, { no: 'OFF-3-1' }),
          op('income.create', { categoryId: await firstCategory('income'), amount: 20, ...named }),
          op('transfer.create', { kind: 'out', amount: 70, ...named }),
        ], token);
        for (const x of [paid, spent, sold, earned, out]) expect(x, JSON.stringify(x)).toMatchObject({ state: 'applied', applied: true, reason: null });
        expect(spent!.result).toMatchObject({ state: 'pending' });
        expect(await docSession('acc_expenses', spent!.result!['id'])).toBe(A.id);
        expect(await docSession('acc_other_income', earned!.result!['id'])).toBe(A.id);
        expect(await docSession('acc_cash_transfers', out!.result!['id'])).toBe(A.id);
        expect(row<{ session_id: number }>(await w.c1.db.execute(sql`select session_id from inv_cash_sales where sale_no = ${sold!.result!['saleNo'] as string}`)).session_id).toBe(A.id);
        const expected = 100 + 50 + 200 - 30 + 40 + 20 - 70;
        expect(expected).toBe(310);
        const closed = await closeOn(A.id, 310, secretary);
        expect(closed.shift).toMatchObject({ expected: 310, variance: 0, pendingExpenses: 30 });
        await settled(D, m, 310, { main: m.main + 70 });
      });

      it('a real shortage: counted 340 is a variance of −10, once; the next open has no gap', async () => {
        const token = await approve('Box 3');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        await onlineTake(secretary, 50);
        expect(await one(await pay(200, { shiftId: A.id }), token)).toMatchObject({ applied: true });
        const closed = await closeOn(A.id, 340, secretary, { varianceReason: 'عجز' });
        expect(closed.shift).toMatchObject({ expected: 350, counted: 340, variance: -10 });
        await settled(D, m, 340, { shortage: 10 });
        const next = await openOn(D, secretary, 340);
        await closeOn(next.id, 340, secretary);
        await settled(D, m, 340, { shortage: 10 });
      });

      it("no shift named: the user's shift open when it happened takes it, as online; a card stays out; from before it opened, the method's treasury", async () => {
        const token = await approve('Box 4');
        const D = await newBox(100);
        const m = await books();
        const before = ago(30);
        const A = await openOn(D, secretary, 100);
        const r = await one(await pay(200, {}), token);
        expect(r, JSON.stringify(r)).toMatchObject({ applied: true, reason: null });
        expect(await sessionOf(r.result!['receiptNo'])).toBe(A.id);
        const card = await one(await pay(30, { method: 'card', shiftId: A.id }), token);
        expect(card, JSON.stringify(card)).toMatchObject({ applied: true, reason: null });
        expect(await sessionOf(card.result!['receiptNo'])).toBeNull();
        expect(await ledger(D)).toBe(300);
        const early = await one(await pay(11, {}, { at: before }), token);
        expect(early, JSON.stringify(early)).toMatchObject({ applied: true, reason: null });
        expect(await sessionOf(early.result!['receiptNo'])).toBeNull();
        const closed = await closeOn(A.id, 300, secretary);
        expect(closed.shift).toMatchObject({ expected: 300, variance: 0 });
        await settled(D, m, 300, { main: m.main + 11 });
      });

      it('a second shift on the same drawer later does not take what was counted before it: each close by what is there', async () => {
        const token = await approve('Box 5');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        expect(await one(await pay(50, { shiftId: A.id }), token)).toMatchObject({ applied: true });
        await closeOn(A.id, 150, secretary);
        const B = await openOn(D, w.c1.users.admin, 150);
        expect(await one(await pay(25, { shiftId: B.id }, { staffId: w.c1.users.admin }), token)).toMatchObject({ applied: true, reason: null });
        const closed = await closeOn(B.id, 175, w.c1.users.admin);
        expect(closed.shift).toMatchObject({ expected: 175, variance: 0, openingFloat: 150 });
        await settled(D, m, 175);
      });
    });

    describe('no shift known: the drawer the PC is using', () => {
      it('a named drawer, a shift required or not: every kind goes in it with no shift; an online open counting the box has no gap, and its close none', async () => {
        await withRequireShift(async () => {
          const token = await approve('Named 1');
          const D = await newBox(100);
          const m = await books();
          const item = await newItem(40, 5);
          const named = { drawerId: D };
          const [paid, spent, sold, earned, out, inn] = await send([
            await pay(75, named),
            op('expense.create', { categoryId: await firstCategory('expense'), amount: 5, ...named }),
            op('book.sale', { walkIn: { name: 'زائر' }, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 40, prices: [{ itemId: item, price: 40 }], ...named }, { no: 'OFF-3-2' }),
            op('income.create', { categoryId: await firstCategory('income'), amount: 3, ...named }),
            op('transfer.create', { kind: 'out', amount: 10, ...named }),
            op('transfer.create', { kind: 'in', amount: 7, ...named }),
          ], token);
          const [st] = await createStudents(w.c1.db, b, 1);
          const orderId = await withTenant(w.c1.db, () => runInTx((tx) => createPreOrder(tx, { studentId: st!, lines: [{ itemId: item, qty: 1, free: false }] }, { userId: secretary })));
          const [bookSold, delivered] = await send([
            op('book.sale', { studentId: st, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 40, prices: [{ itemId: item, price: 40 }], ...named }, { no: 'OFF-3-21' }),
            op('book.deliver', { orderId, method: 'cash', expectedTotal: 40, ...named }, { no: 'OFF-3-22' }),
          ], token);
          for (const x of [paid, spent, sold, earned, out, inn, bookSold, delivered]) expect(x, JSON.stringify(x)).toMatchObject({ state: 'applied', applied: true, reason: null, code: null });
          expect(spent!.result).toMatchObject({ state: 'pending' });
          expect(await sessionOf(paid!.result!['receiptNo'])).toBeNull();
          for (const [t, x] of [['acc_expenses', spent], ['acc_other_income', earned], ['acc_cash_transfers', out], ['acc_cash_transfers', inn]] as const) expect(await docSession(t, x!.result!['id']), t).toBeNull();
          const box = 100 + 75 - 5 + 40 + 3 - 10 + 7 + 40 + 40;
          expect(await ledger(D)).toBe(box);
          const B = await openOn(D, secretary, box);
          const closed = await closeOn(B.id, box, secretary);
          expect(closed.shift).toMatchObject({ openingFloat: box, expected: box, variance: 0 });
          await settled(D, m, box, { main: m.main + 10 - 7 });
        });
      });

      it("it costs another user's open shift nothing: `other` counts it, and that shift's close is level", async () => {
        const token = await approve('Named 2');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, w.c1.users.admin, 100);
        const r = await one(await pay(60, { drawerId: D }), token);
        expect(r, JSON.stringify(r)).toMatchObject({ applied: true, reason: null });
        expect(await sessionOf(r.result!['receiptNo'])).toBeNull();
        const closed = await closeOn(A.id, 160, w.c1.users.admin);
        expect(closed.cash).toMatchObject({ receipts: 0, other: 60 });
        expect(closed.shift).toMatchObject({ expected: 160, variance: 0 });
        await settled(D, m, 160);
      });

      for (const order of ['the shift first', 'the drawer first']) {
        it(`two PCs on one drawer with a shift open, ${order}: the close is level whichever arrives first`, async () => {
          const one1 = await approve(`Two ${order} 1`);
          const two = await approve(`Two ${order} 2`);
          const D = await newBox(100);
          const m = await books();
          const A = await openOn(D, secretary, 100);
          const inShift = await pay(60, { shiftId: A.id });
          const onDrawer = await pay(30, { drawerId: D }, { staffId: w.c1.users.admin });
          const sends: [OfflineOp, string][] = [[inShift, one1], [onDrawer, two]];
          if (order === 'the drawer first') sends.reverse();
          for (const [o, t] of sends) expect(await one(o, t), o.id).toMatchObject({ applied: true, reason: null });
          const closed = await closeOn(A.id, 190, secretary);
          expect(closed.cash).toMatchObject({ receipts: 60, other: 30 });
          expect(closed.shift).toMatchObject({ expected: 190, variance: 0 });
          await settled(D, m, 190);
        });
      }

      it("no drawer and no shift: the method's treasury, exactly as online, a shift required or not", async () => {
        await withRequireShift(async () => {
          const token = await approve('Named 3');
          const m = await books();
          const r = await one(await pay(13, {}), token);
          expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true, reason: null });
          expect(await sessionOf(r.result!['receiptNo'])).toBeNull();
          const e = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 4 }), token);
          expect(e, JSON.stringify(e)).toMatchObject({ applied: true, reason: null });
          expect(e.result).toMatchObject({ state: 'pending' });
          const i = await one(op('income.create', { categoryId: await firstCategory('income'), amount: 2 }), token);
          expect(i, JSON.stringify(i)).toMatchObject({ applied: true, reason: null });
          expect(await books()).toEqual({ ...m, main: m.main + 13 - 4 + 2 });
        });
      });

      it("a hand-over with no box to name stays in review with a clear code: a manager's corrected body names one", async () => {
        const token = await approve('Named 4');
        const m = await books();
        const out = op('transfer.create', { kind: 'out', amount: 16 });
        expect(await one(out, token)).toMatchObject({ state: 'review', code: 'offline_treasury_required' });
        const { id } = await opRow(out.id);
        const refused = await resolve(id, { action: 'apply' });
        expect(refused.status).toBe(422);
        expect(refused.body.code).toBe('offline_treasury_required');
        const D = await newBox(100);
        const done = await resolve(id, { action: 'apply', body: { kind: 'out', amount: 16, drawerId: D } });
        expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true, open: false, reason: 'manager_edited' });
        expect(await ledger(D)).toBe(84);
        expect(await balanceOf('cash_main')).toBe(m.main + 16);
        // a PC names its box: a treasury on its word would be a transfer, and that waits for a manager
        const onItsWord = op('transfer.create', { kind: 'out', amount: 3, fromId: await accountOf('bank_main') });
        expect(await one(onItsWord, token)).toMatchObject({ state: 'review', code: 'offline_treasury_required' });
        const inItsBox = await one(op('transfer.create', { kind: 'out', amount: 3, fromId: await accountOf('bank_main'), drawerId: D }), token);
        expect(inItsBox, JSON.stringify(inItsBox)).toMatchObject({ state: 'applied', reason: null });
        expect(await ledger(D)).toBe(81);
      });

      it("what is not an active drawer: the method's treasury, flagged for a manager to look at, and nothing refused", async () => {
        const token = await approve('Named 5');
        const inactive = await newBox();
        await w.c1.db.execute(sql`update acc_accounts set active = false where id = ${inactive}`);
        const m = await books();
        for (const [i, wrong] of [await accountOf('cash_main'), inactive, 99_999_902].entries()) {
          const r = await one(await pay(10 + i, { drawerId: wrong }), token);
          expect(r, String(wrong)).toMatchObject({ state: 'applied', applied: true, reason: 'drawer_invalid' });
          expect(await opRow(r.id)).toMatchObject({ open: true });
          expect(await sessionOf(r.result!['receiptNo'])).toBeNull();
        }
        const e = await one(op('income.create', { categoryId: await firstCategory('income'), amount: 5, drawerId: inactive }), token);
        expect(e, JSON.stringify(e)).toMatchObject({ applied: true, reason: 'drawer_invalid' });
        const named = await one(op('income.create', { categoryId: await firstCategory('income'), amount: 2, treasuryId: inactive }), token);
        expect(named, JSON.stringify(named)).toMatchObject({ applied: true, reason: 'drawer_invalid' });
        await settled(inactive, m, 0, { main: m.main + 10 + 11 + 12 + 5 + 2 });
      });

      it('a posting that runs later, in the sweep, still finds its drawer on the document', async () => {
        const token = await approve('Named 6');
        const D = await newBox(100);
        const m = await books();
        const item = await newItem(40, 5);
        accFlushTestHooks.rowFault = () => {
          throw new Error('a flush that fails');
        };
        try {
          expect(await one(await pay(45, { drawerId: D }), token)).toMatchObject({ applied: true });
          expect(await one(op('book.sale', { walkIn: { name: 'زائر' }, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 40, prices: [{ itemId: item, price: 40 }], drawerId: D }, { no: 'OFF-3-3' }), token)).toMatchObject({ applied: true });
        } finally {
          accFlushTestHooks.rowFault = null;
        }
        expect(await ledger(D)).toBe(100);
        await withTenant(w.c1.db, () => drainQueue(w.c1.db, { maxRounds: 20 }));
        await settled(D, m, 185);
      });
    });

    describe('the shift it names has closed, or is not its user', () => {
      it('sent after the close, the cash already counted: A has +X, the document is flagged and waits for nobody, the next open has −X, 5209 nets to 0', async () => {
        const token = await approve('Late 1');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        await onlineTake(secretary, 50);
        const closed = await closeOn(A.id, 350, secretary, { varianceReason: 'زيادة' });
        expect(closed.shift).toMatchObject({ expected: 150, counted: 350, variance: 200 });
        const snap = (await shiftRow(A.id)).close_snapshot;
        const late = await pay(200, { shiftId: A.id }, { at: ago(1) });
        const r = await one(late, token);
        expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true, reason: 'after_close' });
        expect(await opRow(late.id), 'no manager click').toMatchObject({ open: false });
        expect(await sessionOf(r.result!['receiptNo'])).toBeNull();
        expect(await ledger(D)).toBe(550);
        expect((await shiftRow(A.id)).close_snapshot).toEqual(snap);
        const B = await openOn(D, secretary, 350, 'وصلت عملية بعد الجرد');
        await settled(D, m, 350);
        const end = await closeOn(B.id, 350, secretary);
        expect(end.shift).toMatchObject({ variance: 0 });
        await settled(D, m, 350);
      });

      it("the same when A's close handed everything to main: the box is empty, and so is its ledger after the next open", async () => {
        const token = await approve('Late 2');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        await onlineTake(secretary, 50);
        await closeOn(A.id, 350, secretary, { varianceReason: 'زيادة', handover: 350 });
        expect(await ledger(D)).toBe(0);
        expect(await one(await pay(200, { shiftId: A.id }, { at: ago(1) }), token)).toMatchObject({ applied: true, reason: 'after_close' });
        expect(await ledger(D)).toBe(200);
        const B = await openOn(D, secretary, 0, 'وصلت عملية بعد الجرد');
        await settled(D, m, 0, { main: m.main + 350 });
        await closeOn(B.id, 0, secretary);
        await settled(D, m, 0, { main: m.main + 350 });
      });

      it("the next shift already open when it arrives: its `other` counts it, and its own close takes it back", async () => {
        const token = await approve('Late 3');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        await closeOn(A.id, 300, secretary, { varianceReason: 'زيادة' });
        const B = await openOn(D, w.c1.users.admin, 300);
        expect(await one(await pay(200, { shiftId: A.id }, { at: ago(1) }), token)).toMatchObject({ applied: true, reason: 'after_close' });
        const closed = await closeOn(B.id, 300, w.c1.users.admin, { varianceReason: 'وصلت عملية بعد الجرد' });
        expect(closed.cash).toMatchObject({ other: 200 });
        expect(closed.shift).toMatchObject({ expected: 500, counted: 300, variance: -200 });
        await settled(D, m, 300);
      });

      it("naming no shift, inside a shift of its user since closed: that shift's drawer, flagged, as if it had named it; after it closed, the method's treasury", async () => {
        const token = await approve('Late 4');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        const inside = new Date().toISOString();
        await new Promise((done) => setTimeout(done, 5));
        await closeOn(A.id, 140, secretary, { varianceReason: 'زيادة' });
        await new Promise((done) => setTimeout(done, 5));
        const after = new Date().toISOString();
        const byWindow = await one(await pay(40, {}, { at: inside }), token);
        expect(byWindow, JSON.stringify(byWindow)).toMatchObject({ applied: true, reason: 'after_close' });
        expect(await sessionOf(byWindow.result!['receiptNo'])).toBeNull();
        expect(await ledger(D)).toBe(180);
        const later = await one(await pay(9, {}, { at: after }), token);
        expect(later, JSON.stringify(later)).toMatchObject({ applied: true, reason: null });
        const B = await openOn(D, secretary, 140, 'وصلت عملية بعد الجرد');
        await closeOn(B.id, 140, secretary);
        await settled(D, m, 140, { main: m.main + 9 });
      });

      it("another user's shift named: in its drawer, not in it; flagged, no manager click, and its close is level", async () => {
        const token = await approve('Theirs');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, w.c1.users.admin, 100);
        const named = await pay(60, { shiftId: A.id });
        const r = await one(named, token);
        expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true, reason: 'shift_not_own' });
        expect(await opRow(named.id)).toMatchObject({ open: false });
        expect(await sessionOf(r.result!['receiptNo'])).toBeNull();
        const closed = await closeOn(A.id, 160, w.c1.users.admin);
        expect(closed.cash).toMatchObject({ receipts: 0, other: 60 });
        expect(closed.shift).toMatchObject({ expected: 160, variance: 0 });
        await settled(D, m, 160);
      });

      it('a shift nobody has heard of: the named drawer, or the rule for no shift; flagged for a manager, and nothing waits', async () => {
        const token = await approve('Unknown');
        const D = await newBox(100);
        const m = await books();
        const named = await one(await pay(20, { shiftId: 99_999_901, drawerId: D }), token);
        expect(named, JSON.stringify(named)).toMatchObject({ state: 'applied', applied: true, reason: 'shift_missing' });
        expect(await opRow(named.id)).toMatchObject({ open: true });
        const bare = await one(await pay(6, { shiftId: 99_999_901 }), token);
        expect(bare, JSON.stringify(bare)).toMatchObject({ state: 'applied', applied: true, reason: 'shift_missing' });
        await settled(D, m, 120, { main: m.main + 6 });
      });

      it('a shift.open or a shift.close from an old build is a kind this server no longer knows: kept, and never applied', async () => {
        const token = await approve('Old kinds');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        for (const o of [op('shift.open', { drawerId: D, openingFloat: 100 }), op('shift.close', { shiftId: A.id, counted: 100 })]) {
          expect(await one(o, token), o.kind).toMatchObject({ state: 'review', applied: false, reason: 'unknown_kind' });
          expect((await resolve((await opRow(o.id)).id, { action: 'apply' })).body.code).toBe('offline_never_apply');
        }
        expect((await shiftRow(A.id)).state).toBe('open');
        await closeOn(A.id, 100, secretary);
        await settled(D, m, 100);
      });
    });

    describe('what was refused stays in review, and nothing waits on it', () => {
      it('a student who is gone, corrected before the close: the same shift, date and device; a close is never held, and the count is level', async () => {
        const token = await approve('Fix 1');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        const at = ago(2);
        const taken = op('payment.collect', { studentId: 88_888_804, amount: 70, method: 'cash', shiftId: A.id }, { at, no: 'OFF-9-1' });
        expect(await one(taken, token)).toMatchObject({ state: 'review', code: 'student_not_found' });
        const s = await owing(70);
        const { id } = await opRow(taken.id);
        const corrected = { studentId: s, amount: 70, method: 'cash' };
        const done = await resolve(id, { action: 'apply', note: 'الطالب الصحيح', body: corrected });
        expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true, state: 'resolved', resolution: 'applied', reason: 'manager_edited', open: false });
        // the original stays on the row, and what was applied beside it
        expect(done.body.body).toMatchObject({ studentId: 88_888_804 });
        expect(done.body.correctedBody).toEqual(corrected);
        const p = row<{ session_id: number; amount: number; created_at: Date; device_id: number; offline_no: string }>(await w.c1.db.execute(sql`select session_id, amount::float8 as amount, created_at, device_id, offline_no from payments where student_id = ${s}`));
        expect(p).toMatchObject({ session_id: A.id, amount: 70, offline_no: 'OFF-9-1', device_id: row<{ device_id: number }>(await w.c1.db.execute(sql`select device_id from offline_ops where id = ${id}`)).device_id });
        expect(new Date(p.created_at).toISOString()).toBe(at);
        const log = row<{ changes: { correctedBody: unknown } }>(await w.c1.db.execute(sql`select changes from audit_log where model = 'offline-op' and record_id = ${id} and action = 'apply'`));
        expect(log.changes.correctedBody).toEqual(corrected);
        const closed = await closeOn(A.id, 170, secretary);
        expect(closed.shift).toMatchObject({ expected: 170, variance: 0 });
        await settled(D, m, 170);
      });

      it('the same corrected after the close: A has +X, the document goes to its drawer flagged, the next open has −X, 5209 nets to 0', async () => {
        const token = await approve('Fix 2');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        const taken = op('payment.collect', { studentId: 88_888_805, amount: 70, method: 'cash', shiftId: A.id }, { at: ago(2) });
        expect(await one(taken, token)).toMatchObject({ state: 'review', code: 'student_not_found' });
        const closed = await closeOn(A.id, 170, secretary, { varianceReason: 'زيادة' });
        expect(closed.shift).toMatchObject({ expected: 100, variance: 70 });
        const s = await owing(70);
        const done = await resolve((await opRow(taken.id)).id, { action: 'apply', body: { studentId: s, amount: 70, method: 'cash' } });
        expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true, open: false, reason: 'after_close' });
        expect(done.body.result!['flags']).toEqual(['after_close', 'manager_edited']);
        expect(row<{ session_id: number | null }>(await w.c1.db.execute(sql`select session_id from payments where student_id = ${s}`)).session_id).toBeNull();
        expect(await ledger(D)).toBe(240);
        const B = await openOn(D, secretary, 170, 'وصلت عملية بعد الجرد');
        await closeOn(B.id, 170, secretary);
        await settled(D, m, 170);
      });

      it('a corrected body keeps the drawer the PC named', async () => {
        const token = await approve('Fix 3');
        const D = await newBox(100);
        const m = await books();
        const taken = op('payment.collect', { studentId: 88_888_808, amount: 15, method: 'cash', drawerId: D });
        expect(await one(taken, token)).toMatchObject({ state: 'review', code: 'student_not_found' });
        const s = await owing(15);
        const done = await resolve((await opRow(taken.id)).id, { action: 'apply', body: { studentId: s, amount: 15, method: 'cash' } });
        expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true, open: false, reason: 'manager_edited' });
        await settled(D, m, 115);
      });

      it('dismissing it: the cash has no document, the close\'s variance stands, and the next open has no gap', async () => {
        const token = await approve('Fix 4');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        const taken = op('payment.collect', { studentId: 88_888_807, amount: 70, method: 'cash', shiftId: A.id }, { at: ago(2) });
        await one(taken, token);
        expect((await resolve((await opRow(taken.id)).id, { action: 'dismiss', note: 'لا مستند لهذا المبلغ' })).body).toMatchObject({ resolution: 'dismissed', applied: false });
        const closed = await closeOn(A.id, 170, secretary, { varianceReason: 'زيادة' });
        expect(closed.shift).toMatchObject({ variance: 70 });
        const B = await openOn(D, secretary, 170);
        await closeOn(B.id, 170, secretary);
        await settled(D, m, 170, { shortage: -70 });
      });

      it("a corrected body is checked by its kind's schema, keeps its shift, and only comes with «تطبيق»", async () => {
        const token = await approve('Fix 5');
        const D = await newBox(100);
        const A = await openOn(D, secretary, 100);
        const taken = op('payment.collect', { studentId: 88_888_806, amount: 5, method: 'cash', shiftId: A.id });
        await one(taken, token);
        const { id } = await opRow(taken.id);
        const s = await owing(5);
        const bad = await resolve(id, { action: 'apply', body: { studentId: s, amount: -5, method: 'cash' } });
        expect(bad.status).toBe(422);
        expect(bad.body.code).toBe('offline_body_invalid');
        const moved = await resolve(id, { action: 'apply', body: { studentId: s, amount: 5, method: 'cash', shiftId: A.id + 1 } });
        expect(moved.status).toBe(422);
        expect(moved.body.code).toBe('offline_body_shift');
        const onDismiss = await resolve(id, { action: 'dismiss', note: 'x', body: { studentId: s, amount: 5, method: 'cash' } });
        expect(onDismiss.status).toBe(422);
        expect(onDismiss.body.code).toBe('offline_body_invalid');
        const refused = await resolve(id, { action: 'apply', body: { studentId: 88_888_809, amount: 5, method: 'cash' } });
        expect(refused.status).toBe(404);
        expect((await w.call<OfflineReviewRow>('GET', P.reviewOne(id), { center: w.c1, token: admin })).body).toMatchObject({ applied: false, open: true, correctedBody: null });
        expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(0);
      });

      it('a proof that failed does not stop a corrected body: the manager\'s approval is the authority, and the row still says it failed', async () => {
        const token = await approve('Fix 6');
        const s = await owing(12);
        const bad = op('payment.collect', { studentId: s, amount: 99, method: 'cash' }, { proof: Buffer.alloc(32, 3).toString('base64') });
        expect(await one(bad, token)).toMatchObject({ state: 'review', reason: 'attribution_failed', code: 'pin_proof_invalid' });
        const done = await resolve((await opRow(bad.id)).id, { action: 'apply', body: { studentId: s, amount: 12, method: 'cash' } });
        expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true, attribution: 'pin_proof_invalid', reason: 'attribution_failed', open: false });
        expect(done.body.result!['flags']).toEqual(['attribution_failed', 'manager_edited']);
      });

      it('`treasuryId` cannot take a document out of its open shift: not as sent, not in a corrected body, named or by time; its own drawer is fine', async () => {
        const token = await approve('Stay 1');
        const D = await newBox(100);
        const m = await books();
        const main = await accountOf('cash_main');
        const A = await openOn(D, secretary, 100);
        const sent = op('expense.create', { categoryId: await firstCategory('expense'), amount: 8, shiftId: A.id, treasuryId: main });
        expect(await one(sent, token)).toMatchObject({ state: 'review', applied: false, reason: 'refused', code: 'offline_treasury_in_shift' });
        const { id } = await opRow(sent.id);
        const asIs = await resolve(id, { action: 'apply' });
        expect(asIs.status).toBe(422);
        expect(asIs.body.code).toBe('offline_treasury_in_shift');
        const corrected = await resolve(id, { action: 'apply', body: { categoryId: await firstCategory('expense'), amount: 8, treasuryId: main } });
        expect(corrected.status).toBe(422);
        expect(corrected.body.code).toBe('offline_treasury_in_shift');
        const byTime = await one(op('income.create', { categoryId: await firstCategory('income'), amount: 9, treasuryId: main }), token);
        expect(byTime).toMatchObject({ state: 'review', code: 'offline_treasury_in_shift' });
        await settled(D, m, 100);
        const own = await resolve(id, { action: 'apply', body: { categoryId: await firstCategory('expense'), amount: 8, treasuryId: D } });
        expect(own.body, JSON.stringify(own.body)).toMatchObject({ applied: true });
        expect(await docSession('acc_expenses', own.body.result!['id'])).toBe(A.id);
        const closed = await closeOn(A.id, 92, secretary);
        expect(closed.shift).toMatchObject({ expected: 92, variance: 0 });
        await settled(D, m, 92);
      });

      it('with its shift closed there is nothing to leave: the treasury a manager names stands, and the document is flagged', async () => {
        const token = await approve('Stay 2');
        const D = await newBox(100);
        const m = await books();
        const main = await accountOf('cash_main');
        const A = await openOn(D, secretary, 100);
        const sent = op('expense.create', { categoryId: await firstCategory('expense'), amount: 8, shiftId: A.id, treasuryId: main });
        await one(sent, token);
        await closeOn(A.id, 100, secretary);
        const { id } = await opRow(sent.id);
        // a manager's own choice is checked as online
        const notOne = await resolve(id, { action: 'apply', body: { categoryId: await firstCategory('expense'), amount: 8, treasuryId: await firstCategory('expense') } });
        expect(notOne.status).toBe(422);
        expect(notOne.body.code).toBe('acc_not_treasury');
        const done = await resolve(id, { action: 'apply' });
        expect(done.body, JSON.stringify(done.body)).toMatchObject({ applied: true, reason: 'after_close' });
        await settled(D, m, 100, { main: m.main - 8 });
      });
    });

    describe('money going out', () => {
      const transfer = async (D: number, extra: Record<string, unknown> = {}) => ({ kind: 'transfer', amount: 7, fromId: D, toId: await accountOf('cash_main'), ...extra });
      const owner = () => w.c1.users.owner;

      for (const named of [true, false]) {
        it(`a transfer from its drawer, applied by a manager before the close, ${named ? 'naming its shift' : 'naming none'}: in that shift, counted once`, async () => {
          const token = await approve(`Tr ${named} 1`);
          const D = await newBox(100);
          const m = await books();
          const A = await openOn(D, owner(), 100);
          const t = op('transfer.create', await transfer(D, named ? { shiftId: A.id } : {}), { staffId: owner() });
          expect(await one(t, token)).toMatchObject({ state: 'review', reason: 'money_out' });
          const applied = await resolve((await opRow(t.id)).id, { action: 'apply' });
          expect(applied.body, JSON.stringify(applied.body)).toMatchObject({ applied: true, open: false });
          expect(await docSession('acc_cash_transfers', applied.body.result!['id'])).toBe(A.id);
          const closed = await closeOn(A.id, 93, owner());
          expect(closed.cash).toMatchObject({ cashOut: 7, other: 0 });
          expect(closed.shift).toMatchObject({ expected: 93, variance: 0 });
          await settled(D, m, 93, { main: m.main + 7 });
        });
      }

      it("a transfer from a drawer in another user's shift, applied by a manager: not refused, and that shift's `other` counts it once", async () => {
        const token = await approve('Tr theirs');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, w.c1.users.admin, 100);
        const t = op('transfer.create', await transfer(D), { staffId: owner() });
        expect(await one(t, token)).toMatchObject({ state: 'review', reason: 'money_out' });
        const applied = await resolve((await opRow(t.id)).id, { action: 'apply' });
        expect(applied.body, JSON.stringify(applied.body)).toMatchObject({ applied: true });
        expect(await docSession('acc_cash_transfers', applied.body.result!['id'])).toBeNull();
        const closed = await closeOn(A.id, 93, w.c1.users.admin);
        expect(closed.cash).toMatchObject({ cashOut: 0, other: -7 });
        expect(closed.shift).toMatchObject({ expected: 93, variance: 0 });
        await settled(D, m, 93, { main: m.main + 7 });
      });

      it('the same applied after the close: the cash left before the count, so A has −X, and the next open has +X: 5209 nets to 0', async () => {
        const token = await approve('Tr after');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, owner(), 100);
        const t = op('transfer.create', await transfer(D, { shiftId: A.id }), { staffId: owner() });
        await one(t, token);
        const closed = await closeOn(A.id, 93, owner(), { varianceReason: 'عجز' });
        expect(closed.shift).toMatchObject({ variance: -7 });
        await settled(D, m, 93, { shortage: 7 });
        const applied = await resolve((await opRow(t.id)).id, { action: 'apply' });
        expect(applied.body, JSON.stringify(applied.body)).toMatchObject({ applied: true, open: false, reason: 'after_close' });
        expect(await docSession('acc_cash_transfers', applied.body.result!['id'])).toBeNull();
        expect(await ledger(D)).toBe(86);
        const B = await openOn(D, owner(), 93, 'وصلت عملية بعد الجرد');
        await closeOn(B.id, 93, owner());
        await settled(D, m, 93, { main: m.main + 7 });
      });

      it('a withdrawal to the owner waits for a manager, and a hand-over to main from a named drawer applies by itself', async () => {
        const token = await approve('Tr owner');
        const D = await newBox(100);
        const m = await books();
        const toOwner = op('transfer.create', { kind: 'out', amount: 6, toId: await accountOf('owner_current'), drawerId: D }, { staffId: owner() });
        expect(await one(toOwner, token)).toMatchObject({ state: 'review', applied: false, reason: 'money_out' });
        expect(await one(op('transfer.create', { kind: 'out', amount: 4, drawerId: D }), token)).toMatchObject({ state: 'applied', applied: true, reason: null });
        await settled(D, m, 96, { main: m.main + 4 });
        expect((await resolve((await opRow(toOwner.id)).id, { action: 'apply', note: 'سحبها المالك' })).body).toMatchObject({ applied: true, open: false });
        await settled(D, m, 90, { main: m.main + 4 });
      });
    });

    describe('shift.count', () => {
      const counts = async (token = admin) => w.call<OfflineReviewPage>('GET', `${P.review}?open=false&kind=shift.count`, { center: w.c1, token });

      it('posts nothing, ever; a replay runs once; a manager reads who counted what and when; the online close is what books a variance', async () => {
        const token = await approve('Count 1');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, secretary, 100);
        const at = ago(1);
        const o = op('shift.count', { counted: 95, note: 'عدّ وقت الانقطاع', shiftId: A.id }, { at });
        const r = await one(o, token);
        expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true, reason: null });
        expect(await one(o, token)).toEqual(r);
        expect(row<{ n: number }>(await w.c1.db.execute(sql`select count(*)::int as n from offline_ops where op_uuid = ${o.id}`)).n).toBe(1);
        await settled(D, m, 100);
        expect((await shiftRow(A.id)).state).toBe('open');
        expect(await opRow(o.id)).toMatchObject({ open: false });
        const list = await counts();
        const seen = list.body.rows.find((x) => x.opId === o.id)!;
        expect(seen).toMatchObject({ kind: 'shift.count', staffId: secretary, staffName: 'secretary', deviceName: 'Count 1', at, body: { counted: 95, note: 'عدّ وقت الانقطاع', shiftId: A.id } });
        expect(list.body.rows.every((x) => x.kind === 'shift.count')).toBe(true);
        expect((await counts(await w.webToken(w.c1, 'secretary'))).status).toBe(403);
        const closed = await closeOn(A.id, 100, secretary);
        expect(closed.shift).toMatchObject({ expected: 100, variance: 0 });
        await settled(D, m, 100);
      });

      it('refers to a drawer or a shift, and what it refers to is only information', async () => {
        const token = await approve('Count 2');
        const D = await newBox(100);
        const m = await books();
        expect(await one(op('shift.count', { counted: 100, drawerId: D }), token)).toMatchObject({ state: 'applied', reason: null });
        expect(await one(op('shift.count', { counted: 100, shiftId: 99_999_903 }), token)).toMatchObject({ state: 'applied', reason: null });
        expect(await one(op('shift.count', { counted: 100 }), token)).toMatchObject({ state: 'review', reason: 'invalid_body' });
        expect(await one(op('shift.count', { counted: -1, drawerId: D }), token)).toMatchObject({ state: 'review', reason: 'invalid_body' });
        await settled(D, m, 100);
      });
    });

    describe('a void of a document with no shift', () => {
      const asUser = (id: number) => ({ ...testOwner, id });

      it("a receipt on a named drawer, voided by the shift then open on it: the cash leaves that drawer, and that shift's close is level", async () => {
        const token = await approve('Void 1');
        const D = await newBox(100);
        const m = await books();
        const r = await one(await pay(30, { drawerId: D }), token);
        expect(await ledger(D)).toBe(130);
        const A = await openOn(D, secretary, 130);
        await withTenant(w.c1.db, () => runInTx((tx) => voidPayment(tx, r.result!['paymentId'] as number, 'إلغاء', { userId: secretary })), asUser(secretary));
        expect(await ledger(D)).toBe(100);
        const closed = await closeOn(A.id, 100, secretary);
        expect(closed.cash).toMatchObject({ other: -30 });
        expect(closed.shift).toMatchObject({ expected: 100, variance: 0 });
        await settled(D, m, 100);
      });

      it("voided by someone with no shift: the normal rule, the method's treasury gives the cash back and the drawer keeps what is in it", async () => {
        const token = await approve('Void 2');
        const D = await newBox(100);
        const m = await books();
        const r = await one(await pay(30, { drawerId: D }), token);
        await withTenant(w.c1.db, () => runInTx((tx) => voidPayment(tx, r.result!['paymentId'] as number, 'إلغاء', { userId: w.c1.users.owner })), asUser(w.c1.users.owner));
        await settled(D, m, 130, { main: m.main - 30 });
        const A = await openOn(D, secretary, 130);
        await closeOn(A.id, 130, secretary);
        await settled(D, m, 130, { main: m.main - 30 });
      });

      it("income on a named drawer, voided inside another user's shift on it: that shift counts it, and its close is level", async () => {
        const token = await approve('Void 3');
        const D = await newBox(100);
        const m = await books();
        const A = await openOn(D, w.c1.users.admin, 100);
        const r = await one(op('income.create', { categoryId: await firstCategory('income'), amount: 20, drawerId: D }), token);
        expect(await ledger(D)).toBe(120);
        const admin1 = w.c1.users.admin;
        await withTenant(w.c1.db, () => runInTx((tx) => voidCashDoc(tx, 'income', r.result!['id'] as number, { reason: 'إلغاء' }, { userId: admin1, canApprove: true, canTransfer: true })), asUser(admin1));
        expect(await ledger(D)).toBe(100);
        const closed = await closeOn(A.id, 100, admin1);
        expect(closed.shift).toMatchObject({ expected: 100, variance: 0 });
        await settled(D, m, 100);
      });
    });

    describe('the snapshot', () => {
      it('lists the shifts open now and the drawers, for a reception PC only', async () => {
        const D = await newBox(100);
        const A = await openOn(D, secretary, 100);
        await onlineTake(secretary, 50);
        const token = await approve('Snap 1');
        const s = await snapshotOf(token);
        expect(s.openShifts).toEqual([{ id: A.id, shiftNo: A.shiftNo, drawerId: D, userId: secretary, openedAt: expect.any(String), openingFloat: 100, expected: 150 }]);
        expect(new Date(s.openShifts[0]!.openedAt).getTime()).toBe(new Date(A.openedAt).getTime());
        expect(s.accounting.drawers.find((x) => x.id === D)).toMatchObject({ balance: 150 });
        const door = await snapshotOf(await approve('Snap 2', w.c1, 'attendance'));
        expect(door.openShifts).toEqual([]);
        expect(door.accounting.drawers).toEqual([]);
        await closeOn(A.id, 150, secretary);
        expect((await snapshotOf(token)).openShifts).toEqual([]);
      });
    });
  });

  describe('14. forged authors', () => {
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
      // what asks a manager to look comes first in `reason`; the failed proof stays on the row and in its flags
      expect(applied.body, JSON.stringify(applied.body)).toMatchObject({ applied: true, attribution: 'pin_proof_invalid', reason: 'possible_duplicate' });
      expect(applied.body.result!['flags']).toContain('attribution_failed');
      const log = row<{ changes: { attribution: string } }>(await w.c1.db.execute(sql`select changes from audit_log where model = 'offline-op' and action = 'apply' and record_id = ${(await opRow(revoked.id)).id}`));
      expect(log.changes.attribution).toBe('pin_proof_invalid');
    });
  });

  describe('15. how much a PC can leave', () => {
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

  describe('16. a shift\'s report', () => {
    it("a synced payment is in the shift that holds it, even when its time falls in another of its user's; a card payment is in the window it was taken", async () => {
      const token = await approve('Report 1');
      const m = await books();
      const A = await onlineOpen(secretary, m.drawer);
      const inA = new Date().toISOString();
      await new Promise((done) => setTimeout(done, 5));
      await onlineClose(A.id, m.drawer, secretary);
      const B = await onlineOpen(secretary, m.drawer);
      const cardStudent = await owing(33);
      const cash = op('payment.collect', { studentId: await owing(45), amount: 45, method: 'cash', shiftId: B.id }, { at: inA });
      const card = op('payment.collect', { studentId: cardStudent, amount: 33, method: 'card' }, { at: inA });
      for (const o of [cash, card]) expect(await one(o, token), o.id).toMatchObject({ applied: true });
      const ofA = await withTenant(w.c1.db, () => shiftReport(w.c1.db, A.id, 'ar'));
      const ofB = await withTenant(w.c1.db, () => shiftReport(w.c1.db, B.id, 'ar'));
      expect(ofA.lines.filter((l) => l.kind === 'payment').map((l) => [l.method, l.amount])).toEqual([['card', 33]]);
      expect(ofB.lines.filter((l) => l.kind === 'payment').map((l) => [l.method, l.amount])).toEqual([['cash', 45]]);
      expect(ofB.methods.map((x) => [x.method, x.collected])).toEqual([['cash', 45]]);
      const when = row<{ at: Date }>(await w.c1.db.execute(sql`select created_at as at from payments where student_id = ${cardStudent}`)).at;
      expect(new Date(when).toISOString()).toBe(card.at);
      expect((await onlineClose(B.id, m.drawer + 45, secretary)).shift.variance).toBe(0);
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

  describe('17. smaller', () => {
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
      const yesterday = addDays(today, -1);
      const already = await withTenant(w.c1.db, () => runInTx((tx) => spentToday(tx, secretary)));
      await w.c1.db.execute(sql`update acc_settings set expense_limit = 50 where id = 1`);
      try {
        const e = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 45 }, { at: `${yesterday}T10:00:00+03:00` }), token);
        expect(e.result).toMatchObject({ state: 'pending' });
        const spent = () => withTenant(w.c1.db, () => runInTx((tx) => spentToday(tx, secretary)));
        expect(await spent()).toBe(already);
        const f = await one(op('expense.create', { categoryId: await firstCategory('expense'), amount: 5 }), token);
        expect(f.result).toMatchObject({ state: 'pending' });
        expect(await spent()).toBe(already + 5);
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
