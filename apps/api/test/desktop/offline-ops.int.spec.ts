/**
 * What a PC sends back (docs/DESKTOP-OFFLINE-PLAN.md §4; modules/offline/ops.ts) over HTTP, with the real guards (mobile/staff-world.ts): every kind of
 * operation applied and replayed, through the ordinary services. Then what must not simply apply: another body under a UUID, a center reset, a
 * revoked PC, a read-only and a suspended center, a removed staff member, no permission, a clock ahead, two PCs and one student, a year end, a
 * locked period; and the manager's list.
 */
import { listing, openWorld, sql, freshIp, type Center, type World } from '../mobile/staff-world.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addDays, cairoToday, DESKTOP_PATHS, OFFLINE_OP_VERSION, OFFLINE_PATHS as P,
  type OfflineBatchResponse, type OfflineOp, type OfflineOpResult, type OfflineReviewPage, type OfflineReviewRow, type PcApprovalCreateResponse, type PcRedeemResponse,
} from '@ecms/shared';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { SEED_GRADES, SEED_PLANS, SEED_SEQUENCES } from '../../src/db/seed-data.js';
import { platformDb } from '../../src/db/platform-db.js';
import { tenants } from '../../src/db/platform.schema.js';
import { grades, paymentPlans, sequences } from '../../src/db/tenant.schema.js';
import { createPreOrder } from '../../src/inventory/sales.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { isTransient, opHash } from '../../src/modules/offline/ops.js';
import { opProof, pinKey, pinVerifier } from '../../src/modules/offline/pins.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { basics, createGroup, createStudents, createTeacher, enroll, type Basics } from '../domain/sessions/fixtures.js';
import { eq } from 'drizzle-orm';

const w: World = await openWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const today = cairoToday();
const yesterday = addDays(today, -1);
/** noon in Cairo (UTC+2 or +3) on a day: inside any day */
const noon = (d: string) => `${d}T10:00:00.000Z`;
const row = <T>(r: { rows: unknown[] }): T => r.rows[0] as T;

let b: Basics;
let groupId: number;
let student: number;
let pc: string;
let pc2: string;
let epoch: string;
let secretary: number;
let admin: string;

async function approve(name: string, c: Center = w.c1): Promise<string> {
  const a = await w.webToken(c, 'admin');
  const made = await w.call<PcApprovalCreateResponse & { code: string }>('POST', DESKTOP_PATHS.pcApprovals, { center: c, token: a, body: { name, profile: 'reception' } });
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

let noSeq = 0;
function op(kind: string, body: Record<string, unknown>, o: Partial<OfflineOp> = {}): OfflineOp {
  return {
    id: randomUUID(), v: OFFLINE_OP_VERSION, kind, staffId: secretary, at: new Date().toISOString(), offsetMs: 0,
    no: kind === 'payment.collect' || kind.startsWith('book.') ? `OFF-1-${String(++noSeq)}` : null, body, ...o,
  };
}

async function send(ops: OfflineOp[], token = pc, ep = epoch, c: Center = w.c1): Promise<OfflineOpResult[]> {
  const r = await w.call<OfflineBatchResponse>('POST', P.ops, { center: c, ip: freshIp(), headers: { authorization: `Bearer ${token}` }, body: { epoch: ep, ops: ops.map(signed) } });
  expect(r.status, r.text.slice(0, 300)).toBe(200);
  return r.body.results;
}
const one1 = async (o: OfflineOp, token = pc, ep = epoch): Promise<OfflineOpResult> => (await send([o], token, ep))[0]!;

const owing = async (amount: number, date = yesterday): Promise<number> => {
  const [s] = await createStudents(w.c1.db, b, 1);
  await w.c1.db.execute(sql`insert into installments (student_id, kind, seq_no, due_date, amount) values (${s!}, 'extra', 1, ${date}::date, ${amount})`);
  return s!;
};

const drawer = async (): Promise<number> => row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where system_key = 'drawer_main'`)).id;

/** The drawer is the center's one: each shift test leaves it closed, its balance what the next one counts. */
const drawerBalance = async (): Promise<number> =>
  row<{ b: number }>(await w.c1.db.execute(sql`select coalesce(sum(l.debit - l.credit), 0)::float8 as b from acc_lines l where l.account_id = ${await drawer()}`)).b;

async function setAccess(access: string, status = 'active'): Promise<void> {
  await platformDb().update(tenants).set({ access: access as 'full', status: status as 'active' }).where(eq(tenants.id, w.c1.tenant.id));
  w.app.get(TenantResolver).clear();
}

const review = async (o: { open?: boolean } = {}) => (await w.call<OfflineReviewPage>('GET', `${P.review}?open=${o.open ?? true}`, { center: w.c1, token: admin })).body;
const opRow = async (id: string) => row<{ id: number; state: string; applied: boolean; open: boolean; reason: string | null; code: string | null }>(
  await w.c1.db.execute(sql`select id, state, applied, open, reason, code from offline_ops where op_uuid = ${id} and conflict_of is null`));
const resolve = (id: number, body: Record<string, unknown>, token = admin) => w.call<OfflineReviewRow & { code?: string }>('POST', P.reviewResolve(id), { center: w.c1, token, body });

describe.skipIf(!w.up)('offline: operations', () => {
  beforeAll(async () => {
    registerDomainHooks();
    await w.setApps(listing([]));
    await w.c1.db.insert(grades).values(SEED_GRADES).onConflictDoNothing();
    await w.c1.db.insert(paymentPlans).values(SEED_PLANS).onConflictDoNothing();
    await w.c1.db.insert(sequences).values(SEED_SEQUENCES).onConflictDoNothing();
    // the world made its three students by hand
    await w.c1.db.execute(sql`update sequences set next_value = 100 where code = 'student'`);
    await w.c1.db.execute(sql`update acc_settings set live = true, lock_date = null where id = 1`);
    b = await basics(w.c1.db);
    groupId = await createGroup(w.c1.db, b, { teacherId: await createTeacher(w.c1.db, 'مدرس الجهاز'), startDate: addDays(today, -30) });
    [student] = await createStudents(w.c1.db, b, 1) as [number];
    await enroll(w.c1.db, groupId, [student]);
    await w.c1.db.execute(sql`update enrollments set start_date = ${addDays(today, -30)}::date where student_id = ${student}`);
    pc = await approve('Reception 1');
    pc2 = await approve('Reception 2');
    epoch = row<{ epoch: string }>(await w.c1.db.execute(sql`select epoch from offline_state`)).epoch;
    secretary = w.c1.users.secretary;
    admin = await w.webToken(w.c1, 'admin');
    await givePins(w.c1);
    await w.c1.db.execute(sql`update roles set permissions = permissions || ARRAY['cash:shift','expense:create','income:create','book:sell','exam:mark']::text[] where key = 'secretary'`);
  });

  beforeEach(async () => {
    await setAccess('full');
    // what earlier tests' shifts counted is history: no window of theirs for a later `at` to fall into
    await w.c1.db.execute(sql`update cash_sessions set closed_at = opened_at where closed_at > opened_at`);
  });

  describe('every kind applies, and a replay runs nothing twice', () => {
    it('payment.collect: dated when taken, the official number, its paper and PC on record, FIFO, the audit naming the PC', async () => {
      const s = await owing(500);
      const o = op('payment.collect', { studentId: s, amount: 500, method: 'cash' }, { at: noon(yesterday), no: 'OFF-1-777' });
      const r = await one1(o);
      expect(r).toMatchObject({ id: o.id, state: 'applied', applied: true, reason: null });
      const receiptNo = r.result!['receiptNo'] as string;
      expect(receiptNo).toMatch(/^RC-\d{4}-\d{6}$/);
      expect(r.result!['offlineNo']).toBe('OFF-1-777');
      const p = row<{ id: number; payment_date: string; offline_no: string; device_id: number; received_by: number; session_id: number | null }>(await w.c1.db.execute(sql`
        select id, payment_date::text, offline_no, device_id, received_by, session_id from payments where receipt_no = ${receiptNo}`));
      expect(p).toMatchObject({ payment_date: yesterday, offline_no: 'OFF-1-777', received_by: secretary, session_id: null });
      expect(p.device_id).toBeGreaterThan(0);
      const open = row<{ residual: number }>(await w.c1.db.execute(sql`select residual::float8 as residual from installments where student_id = ${s}`));
      expect(open.residual).toBe(0);
      const audit = row<{ device_id: number; user_id: number }>(await w.c1.db.execute(sql`select device_id, user_id from audit_log where model = 'payment' and record_id = ${p.id} and action = 'create'`));
      expect(audit).toEqual({ device_id: p.device_id, user_id: secretary });

      const again = await one1(o);
      expect(again).toEqual(r);
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(1);
    });

    it('attendance.check_in: a session of a past day the server never generated, the time from the operation, late by that time; a replay charges nothing', async () => {
      const at = `${yesterday}T16:30:00+03:00`;
      const o = op('attendance.check_in', { groupId, date: yesterday, startTime: '16:00', studentId: student }, { at });
      const r = await one1(o);
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true });
      const sessionId = r.result!['sessionId'] as number;
      const a = row<{ status: string; check_in_at: Date; marked_by: number }>(await w.c1.db.execute(sql`
        select status, check_in_at, marked_by from attendance where session_id = ${sessionId} and student_id = ${student}`));
      expect(new Date(a.check_in_at).toISOString()).toBe(new Date(at).toISOString());
      expect(a.marked_by).toBe(secretary);
      expect(await one1(o)).toEqual(r);
    });

    it('a guest: refused without its confirmation (review, with the code), applied with it', async () => {
      const [other] = await createStudents(w.c1.db, b, 1);
      const refused = await one1(op('attendance.check_in', { groupId, date: today, startTime: '16:00', studentId: other }, { at: `${today}T16:05:00+03:00` }));
      expect(refused).toMatchObject({ state: 'review', applied: false, reason: 'refused', code: 'guest_unconfirmed' });
      const ok = await one1(op('attendance.check_in', { groupId, date: today, startTime: '16:00', studentId: other, guestConfirmed: true }, { at: `${today}T16:05:00+03:00` }));
      expect(ok).toMatchObject({ state: 'applied' });
      expect(ok.result!['guest']).toBe(true);
    });

    it('attendance.marks: applied, its time on the row; older than a newer save on the server → review', async () => {
      await w.c1.db.execute(sql`update center_settings set marks_recitation_enabled = true, marks_recitation_max = 10 where id = 1`);
      const [s] = await createStudents(w.c1.db, b, 1);
      await enroll(w.c1.db, groupId, [s!]);
      const ref = { groupId, date: today, startTime: '16:00', studentId: s };
      const t = Date.now() - 3_600_000;
      expect(await one1(op('attendance.check_in', ref, { at: new Date(t).toISOString() }))).toMatchObject({ state: 'applied' });
      const o = op('attendance.marks', { ...ref, recitation: 8 }, { at: new Date(t + 60_000).toISOString() });
      const r = await one1(o);
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied' });
      expect(await one1(o)).toEqual(r);
      // a second offline mark, later: its own earlier write is not "newer"
      expect(await one1(op('attendance.marks', { ...ref, recitation: 9 }, { at: new Date(t + 120_000).toISOString() }))).toMatchObject({ state: 'applied' });
      // someone saved online since, and an operation older than that arrives
      await w.c1.db.execute(sql`update attendance set updated_at = now() where student_id = ${s}`);
      const stale = await one1(op('attendance.marks', { ...ref, recitation: 2 }, { at: new Date(t + 180_000).toISOString() }));
      expect(stale).toMatchObject({ state: 'review', reason: 'server_newer', applied: false });
      const score = row<{ s: number }>(await w.c1.db.execute(sql`select recitation_score::float8 as s from attendance where student_id = ${s}`)).s;
      expect(score).toBe(9);
    });

    it('exam.results: applied and replayed; older than a newer save → review', async () => {
      const [s] = await createStudents(w.c1.db, b, 1);
      await enroll(w.c1.db, groupId, [s!]);
      const exam = row<{ id: number }>(await w.c1.db.execute(sql`insert into exams (group_id, title, exam_date, max_score) values (${groupId}, 'ش', ${today}::date, 20) returning id`)).id;
      const t = Date.now() - 3_600_000;
      const o = op('exam.results', { examId: exam, results: [{ studentId: s, score: 15, absent: false }] }, { at: new Date(t).toISOString() });
      const r = await one1(o);
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied' });
      expect(await one1(o)).toEqual(r);
      await w.c1.db.execute(sql`update exam_results set updated_at = now(), score = 18 where exam_id = ${exam} and student_id = ${s}`);
      const stale = await one1(op('exam.results', { examId: exam, results: [{ studentId: s, score: 5, absent: false }] }, { at: new Date(t + 60_000).toISOString() }));
      expect(stale).toMatchObject({ state: 'review', reason: 'server_newer' });
      expect(row<{ s: number }>(await w.c1.db.execute(sql`select score::float8 as s from exam_results where exam_id = ${exam} and student_id = ${s}`)).s).toBe(18);
      const out = await one1(op('exam.results', { examId: exam, results: [{ studentId: s, score: 500, absent: false }] }));
      expect(out).toMatchObject({ state: 'review', reason: 'refused', code: 'out_of_range' });
    });

    it('a whole offline shift: open, cash in it however late it arrives, an expense, income and a transfer in it, close with no variance; all replayed', async () => {
      const float = await drawerBalance();
      const d = await drawer();
      const openAt = Date.now() - 3 * 3_600_000;
      const at = (m: number) => new Date(openAt + m * 60_000).toISOString();
      const opened = op('shift.open', { drawerId: d, openingFloat: float }, { at: at(0) });
      const r = await one1(opened);
      expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', reason: null });
      const shiftId = r.result!['shiftId'] as number;
      const row1 = row<{ state: string; opened_at: Date }>(await w.c1.db.execute(sql`select state, opened_at from cash_sessions where id = ${shiftId}`));
      expect(row1.state).toBe('offline');
      expect(new Date(row1.opened_at).toISOString()).toBe(at(0));

      const s = await owing(300);
      const cat = row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where category = 'expense' and not is_group and active order by id limit 1`)).id;
      const inc = row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where category = 'income' and not is_group and active order by id limit 1`)).id;
      await w.c1.db.execute(sql`update acc_settings set expense_limit = 10000 where id = 1`);
      const pay = op('payment.collect', { studentId: s, amount: 300, method: 'cash', shiftOp: opened.id }, { at: at(10) });
      const exp = op('expense.create', { categoryId: cat, amount: 40, shiftOp: opened.id }, { at: at(20) });
      const income = op('income.create', { categoryId: inc, amount: 25, shiftOp: opened.id }, { at: at(30) });
      const out = op('transfer.create', { kind: 'out', amount: 10, shiftOp: opened.id }, { at: at(40) });
      const [rp, re, ri, ro] = await send([pay, exp, income, out]);
      for (const x of [rp, re, ri, ro]) expect(x, JSON.stringify(x)).toMatchObject({ state: 'applied', applied: true });

      const receipt = row<{ session_id: number }>(await w.c1.db.execute(sql`select session_id from payments where receipt_no = ${rp!.result!['receiptNo'] as string}`));
      expect(receipt.session_id).toBe(shiftId);
      for (const [t, x] of [['acc_expenses', re], ['acc_other_income', ri], ['acc_cash_transfers', ro]] as const) {
        const doc = row<{ session_id: number }>(await w.c1.db.execute(sql`select session_id from ${sql.raw(t)} where id = ${x!.result!['id'] as number}`));
        expect(doc.session_id, t).toBe(shiftId);
      }
      expect(await send([pay, exp, income, out])).toEqual([rp, re, ri, ro]);

      const expected = float + 300 - 40 + 25 - 10;
      const closed = op('shift.close', { shiftOp: opened.id, counted: expected }, { at: at(60) });
      const c = await one1(closed);
      expect(c, JSON.stringify(c)).toMatchObject({ state: 'applied', reason: null });
      expect(c.result).toMatchObject({ expected, counted: expected, variance: 0 });
      const ended = row<{ state: string; closed_at: Date }>(await w.c1.db.execute(sql`select state, closed_at from cash_sessions where id = ${shiftId}`));
      expect(ended.state).toBe('closed');
      expect(new Date(ended.closed_at).toISOString()).toBe(at(60));
      expect(await one1(closed)).toEqual(c);
      expect(await drawerBalance()).toBe(expected);
      const unbalanced = await w.c1.db.execute(sql`select e.id from acc_entries e join acc_lines l on l.entry_id = e.id group by e.id having sum(l.debit) <> sum(l.credit)`);
      expect(unbalanced.rows).toHaveLength(0);
    });

    it('an offline shift never catches the cash of a shift open now, nor is caught by it', async () => {
      const d = await drawer();
      const float = await drawerBalance();
      const opened = op('shift.open', { drawerId: d, openingFloat: float }, { at: new Date(Date.now() - 7_200_000).toISOString() });
      const r = await one1(opened);
      const s = await owing(50);
      const noShift = await one1(op('payment.collect', { studentId: s, amount: 50, method: 'cash' }));
      expect(row<{ session_id: number | null }>(await w.c1.db.execute(sql`select session_id from payments where receipt_no = ${noShift.result!['receiptNo'] as string}`)).session_id).toBeNull();
      // and it does not stop the online rule: a shift with no connection is not "the user's open shift"
      expect((await w.c1.db.execute(sql`select 1 from cash_sessions where user_id = ${secretary} and state = 'open'`)).rows).toHaveLength(0);
      await one1(op('shift.close', { shiftOp: opened.id, counted: float }, { at: new Date().toISOString() }));
      expect(r.state).toBe('applied');
    });

    it('a shift over a drawer already in a shift applies and is flagged', async () => {
      const d = await drawer();
      const float = await drawerBalance();
      const first = op('shift.open', { drawerId: d, openingFloat: float }, { at: new Date(Date.now() - 7_200_000).toISOString() });
      await one1(first);
      const secondUser = op('shift.open', { drawerId: d, openingFloat: float }, { at: new Date(Date.now() - 3_600_000).toISOString(), staffId: w.c1.users.admin }, );
      const second = await one1(secondUser);
      expect(second).toMatchObject({ state: 'applied', applied: true, reason: 'shift_overlap' });
      for (const [x, by] of [[first, secretary], [secondUser, w.c1.users.admin]] as const) {
        await one1(op('shift.close', { shiftOp: x.id, counted: await drawerBalance() }, { staffId: by }));
      }
    });

    it('cash of a shift nobody has heard of waits for a manager, who may put it in the treasury, flagged', async () => {
      const token = await approve('Unknown shift');
      const s = await owing(20);
      const r = await one1(op('payment.collect', { studentId: s, amount: 20, method: 'cash', shiftOp: randomUUID() }), token);
      expect(r).toMatchObject({ state: 'review', applied: false, reason: 'shift_pending', code: 'shift_unknown' });
      const { id } = await opRow(r.id);
      expect((await resolve(id, { action: 'apply' })).body).toMatchObject({ applied: true, open: true, reason: 'shift_missing' });
    });

    describe('books', () => {
      let item: number;
      const newItem = async (price: number, onHand: number): Promise<number> => {
        const code = `IT${Math.random().toString(36).slice(2, 9)}`;
        const it = row<{ id: number }>(await w.c1.db.execute(sql`
          insert into inv_items (code, name_ar, barcode, barcode_type, price) values (${code}, 'كتاب', ${code}, 'internal', ${price}) returning id`)).id;
        const loc = row<{ id: number }>(await w.c1.db.execute(sql`select id from inv_locations order by id limit 1`)).id;
        await w.c1.db.execute(sql`insert into inv_stock (item_id, location_id, on_hand, avg_cost) values (${it}, ${loc}, ${onHand}, 0)`);
        return it;
      };
      beforeAll(async () => {
        item = await newItem(100, 5);
      });

      it('book.sale: through the keyed checkout, replayed; the receipt carries the paper\'s number', async () => {
        const s = await owing(1);
        const o = op('book.sale', { studentId: s, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 100 }, { at: noon(yesterday), no: 'OFF-1-901' });
        const r = await one1(o);
        expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', reason: null });
        expect(await one1(o)).toEqual(r);
        expect((await w.c1.db.execute(sql`select 1 from inv_orders where id = ${r.result!['orderId'] as number}`)).rows).toHaveLength(1);
        const p = row<{ offline_no: string; payment_date: string }>(await w.c1.db.execute(sql`select offline_no, payment_date::text from payments where receipt_no = ${r.result!['receiptNo'] as string}`));
        expect(p).toEqual({ offline_no: 'OFF-1-901', payment_date: yesterday });
      });

      it('a short stock: the sale stands, the stock goes short, and a manager is told', async () => {
        const short = await newItem(50, 1);
        const s = await owing(1);
        const r = await one1(op('book.sale', { studentId: s, lines: [{ itemId: short, qty: 3 }], method: 'cash', expectedTotal: 150 }));
        expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', applied: true, reason: 'stock_short' });
        expect(row<{ on_hand: number }>(await w.c1.db.execute(sql`select on_hand from inv_stock where item_id = ${short}`)).on_hand).toBe(-2);
        const page = await review();
        expect(page.rows.find((x) => x.opId === r.id)).toMatchObject({ applied: true, open: true, reason: 'stock_short' });
      });

      it('a price changed since the snapshot: kept for review, nothing moved', async () => {
        const s = await owing(1);
        const r = await one1(op('book.sale', { studentId: s, lines: [{ itemId: item, qty: 1 }], method: 'cash', expectedTotal: 90 }));
        expect(r).toMatchObject({ state: 'review', applied: false, reason: 'refused', code: 'inv_price_changed' });
      });

      it('book.deliver: a ready pre-order, with its money; replayed', async () => {
        const s = await owing(1);
        const orderId = await withTenant(w.c1.db, () => runInTx((tx) => createPreOrder(tx, { studentId: s, lines: [{ itemId: item, qty: 1, free: false }] }, { userId: secretary })));
        const o = op('book.deliver', { orderId, method: 'cash', expectedTotal: 100 }, { no: 'OFF-1-902' });
        const r = await one1(o);
        expect(r, JSON.stringify(r)).toMatchObject({ state: 'applied', reason: null });
        expect(await one1(o)).toEqual(r);
        expect(row<{ status: string }>(await w.c1.db.execute(sql`select status from inv_orders where id = ${orderId}`)).status).toBe('delivered');
      });
    });
  });

  describe('what never simply applies', () => {
    it('the same UUID with another body: a review row of its own, the first untouched, never applied twice', async () => {
      const s = await owing(100);
      const o = op('payment.collect', { studentId: s, amount: 100, method: 'cash' });
      const first = await one1(o);
      expect(first.state).toBe('applied');
      const other = await one1({ ...o, body: { studentId: s, amount: 60, method: 'cash' } });
      expect(other).toMatchObject({ state: 'review', applied: false, reason: 'uuid_body_mismatch' });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(1);
      expect(await one1({ ...o, body: { studentId: s, amount: 60, method: 'cash' } })).toMatchObject({ reason: 'uuid_body_mismatch' });
      expect(await one1(o)).toEqual(first);
      const rows = await w.c1.db.execute(sql`select 1 from offline_ops where op_uuid = ${o.id}`);
      expect(rows.rows).toHaveLength(2);
      const conflict = row<{ id: number }>(await w.c1.db.execute(sql`select id from offline_ops where op_uuid = ${o.id} and conflict_of is not null`));
      expect((await resolve(conflict.id, { action: 'apply' })).body.code).toBe('offline_never_apply');
    });

    it('a center reset: the old epoch is kept, not applied, and can never be', async () => {
      const s = await owing(70);
      const r = await one1(op('payment.collect', { studentId: s, amount: 70, method: 'cash' }), pc, randomUUID());
      expect(r).toMatchObject({ state: 'review', applied: false, reason: 'epoch_mismatch' });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(0);
      const { id } = await opRow(r.id);
      expect((await resolve(id, { action: 'apply' })).body.code).toBe('offline_never_apply');
      expect((await resolve(id, { action: 'dismiss' })).body.code).toBe('offline_note_required');
      expect((await resolve(id, { action: 'dismiss', note: 'سُجّل على الورق قبل التصفير' })).body).toMatchObject({ open: false, resolution: 'dismissed', applied: false });
    });

    it('a revoked PC: its work is kept for review, no snapshot, and a manager may apply it', async () => {
      const token = await approve('Old PC');
      const s = await owing(90);
      const list = (await w.call<{ devices: { id: number; name: string }[] }>('GET', DESKTOP_PATHS.pcs, { center: w.c1, token: admin })).body;
      const dev = list.devices.find((d) => d.name === 'Old PC')!;
      await w.call('POST', DESKTOP_PATHS.pcRevoke(dev.id), { center: w.c1, token: admin });
      const r = await one1(op('payment.collect', { studentId: s, amount: 90, method: 'cash' }, { no: 'OFF-9-1' }), token);
      expect(r).toMatchObject({ state: 'review', applied: false, reason: 'pc_revoked' });
      expect((await w.call('GET', P.snapshot, { center: w.c1, headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
      const { id } = await opRow(r.id);
      const done = await resolve(id, { action: 'apply', note: 'الإيصال معنا' });
      expect(done.body).toMatchObject({ applied: true, open: false, state: 'resolved', resolution: 'applied', resolutionNote: 'الإيصال معنا' });
      const p = row<{ offline_no: string; received_by: number }>(await w.c1.db.execute(sql`select offline_no, received_by from payments where student_id = ${s}`));
      expect(p).toEqual({ offline_no: 'OFF-9-1', received_by: secretary });
      expect((await resolve(id, { action: 'apply' })).body.code).toBe('offline_review_closed');
    });

    it('an unknown token: 401, nothing kept', async () => {
      const r = await w.call('POST', P.ops, { center: w.c1, ip: freshIp(), headers: { authorization: `Bearer pcd_${'x'.repeat(43)}` }, body: { epoch, ops: [op('payment.collect', { studentId: 1, amount: 1, method: 'cash' })] } });
      expect(r.status).toBe(401);
    });

    it('a read-only and a locked center: applied, because they record what already happened', async () => {
      for (const access of ['read_only', 'billing_only']) {
        await setAccess(access);
        const s = await owing(30);
        expect(await one1(op('payment.collect', { studentId: s, amount: 30, method: 'cash' })), access).toMatchObject({ state: 'applied', applied: true });
      }
    });

    it('a suspended center: held, nothing on the books, no snapshot; applied in order when it returns', async () => {
      const s = await owing(45);
      await setAccess('full', 'suspended');
      const o = op('payment.collect', { studentId: s, amount: 45, method: 'cash' });
      const r = await one1(o);
      expect(r).toMatchObject({ state: 'held', applied: false, reason: null });
      expect(await one1(o)).toEqual(r);
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(0);
      expect((await w.call('GET', P.snapshot, { center: w.c1, headers: { authorization: `Bearer ${pc}` } })).status).toBe(423);
      // the rest of the center stays closed
      expect((await w.call('GET', DESKTOP_PATHS.pcs, { center: w.c1, token: admin })).status).toBe(423);
      await setAccess('full');
      const page = await review({ open: false });
      expect(page.rows.find((x) => x.opId === o.id)).toMatchObject({ state: 'applied', applied: true });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(1);
      expect(await one1(o)).toMatchObject({ state: 'applied', applied: true });
    });

    it('a removed staff member and one without the permission: review; a manager applies, the staff member stays on the paper', async () => {
      const token = await approve('Removed staff');
      const s = await owing(55);
      const teacher = await one1(op('payment.collect', { studentId: s, amount: 55, method: 'cash' }, { staffId: w.c1.users.teacher }));
      expect(teacher).toMatchObject({ state: 'review', reason: 'no_permission' });
      await w.c1.db.execute(sql`update users set active = false where id = ${w.c1.users.accountant}`);
      try {
        const gone = await one1(op('payment.collect', { studentId: s, amount: 55, method: 'cash' }, { staffId: w.c1.users.accountant }), token);
        expect(gone).toMatchObject({ state: 'review', reason: 'staff_removed' });
        expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(0);
        const { id } = await opRow(gone.id);
        const done = await resolve(id, { action: 'apply' });
        expect(done.body).toMatchObject({ applied: true, resolution: 'applied' });
        expect(row<{ received_by: number }>(await w.c1.db.execute(sql`select received_by from payments where student_id = ${s}`)).received_by).toBe(w.c1.users.accountant);
      } finally {
        await w.c1.db.execute(sql`update users set active = true where id = ${w.c1.users.accountant}`);
      }
      expect((await one1(op('payment.collect', { studentId: s, amount: 5, method: 'cash' }, { staffId: 999_999 })))).toMatchObject({ state: 'review', reason: 'attribution_failed', code: 'pin_missing' });
    });

    it('the clock: the offset corrects it; a little ahead is now; far ahead is review', async () => {
      const s = await owing(10);
      const skewed = await one1(op('payment.collect', { studentId: s, amount: 10, method: 'cash' }, { at: new Date(Date.now() + 86_400_000 * 3).toISOString(), offsetMs: -86_400_000 * 3 }));
      expect(skewed).toMatchObject({ state: 'applied' });
      const s2 = await owing(10);
      const small = await one1(op('payment.collect', { studentId: s2, amount: 10, method: 'cash' }, { at: new Date(Date.now() + 120_000).toISOString() }));
      expect(small).toMatchObject({ state: 'applied' });
      const row2 = row<{ occurred_at: Date }>(await w.c1.db.execute(sql`select occurred_at from offline_ops where op_uuid = ${small.id}`));
      expect(new Date(row2.occurred_at).getTime()).toBeLessThanOrEqual(Date.now());
      const s3 = await owing(10);
      const far = await one1(op('payment.collect', { studentId: s3, amount: 10, method: 'cash' }, { at: new Date(Date.now() + 86_400_000).toISOString() }));
      expect(far).toMatchObject({ state: 'review', reason: 'clock_future' });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s3}`)).rows).toHaveLength(0);
    });

    it('the same operation twice at once: one payment, both told the same', async () => {
      const s = await owing(35);
      const o = op('payment.collect', { studentId: s, amount: 35, method: 'cash' });
      const [a, c] = await Promise.all([one1(o), one1(o)]);
      expect(a).toEqual(c);
      expect(a).toMatchObject({ state: 'applied' });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s}`)).rows).toHaveLength(1);
      expect((await w.c1.db.execute(sql`select 1 from offline_ops where op_uuid = ${o.id}`)).rows).toHaveLength(1);
    });

    it('a call in order: what follows an operation that failed for good still runs; only a passing failure stops it', async () => {
      const s = await owing(8);
      const results = await send([
        op('payment.collect', { studentId: 77_777_777, amount: 1, method: 'cash' }),
        op('payment.collect', { studentId: s, amount: 8, method: 'cash' }),
      ]);
      expect(results.map((r) => r.state)).toEqual(['review', 'applied']);
      // what counts as passing: try again, nothing recorded; anything else would repeat, so it goes to review and does not hold up a PC's cash
      for (const code of ['40001', '40P01', '55P03', '57014', '53300', '08006', 'ECONNRESET']) expect(isTransient({ code }), code).toBe(true);
      expect(isTransient({ cause: { code: '40P01' } })).toBe(true);
      for (const code of ['23505', '23514', '22003', undefined]) expect(isTransient({ code }), String(code)).toBe(false);
      expect(isTransient(new TypeError('x'))).toBe(false);
    });

    it('a kind this server does not know, a newer shape, a body that does not parse: kept', async () => {
      expect(await one1(op('fridge.open', { a: 1 }))).toMatchObject({ state: 'review', reason: 'unknown_kind' });
      expect(await one1(op('payment.collect', { studentId: 1, amount: 1, method: 'cash' }, { v: OFFLINE_OP_VERSION + 1 }))).toMatchObject({ state: 'review', reason: 'unknown_kind' });
      expect(await one1(op('payment.collect', { studentId: 'x' }))).toMatchObject({ state: 'review', reason: 'invalid_body' });
    });

    it('a student gone: refused, kept; a body with a student that never was', async () => {
      expect(await one1(op('payment.collect', { studentId: 99_999_999, amount: 5, method: 'cash' }))).toMatchObject({ state: 'review', reason: 'refused', code: 'student_not_found' });
    });

    it('two PCs, one student: both stand, both are looked at', async () => {
      const s = await owing(200);
      const a = await one1(op('payment.collect', { studentId: s, amount: 200, method: 'cash' }, { no: 'OFF-1-555' }), pc);
      expect(a).toMatchObject({ state: 'applied', reason: null });
      const c = await one1(op('payment.collect', { studentId: s, amount: 120, method: 'cash' }, { no: 'OFF-2-555' }), pc2);
      expect(c).toMatchObject({ state: 'applied', applied: true, reason: 'possible_duplicate' });
      expect((await w.c1.db.execute(sql`select 1 from payments where student_id = ${s} and state = 'posted'`)).rows).toHaveLength(2);
      for (const id of [a.id, c.id]) expect(await opRow(id), id).toMatchObject({ open: true, reason: 'possible_duplicate', applied: true });
      const credit = row<{ v: number }>(await w.c1.db.execute(sql`select sum(unallocated_amount)::float8 as v from payments where student_id = ${s}`)).v;
      expect(credit).toBe(120);
    });

    it('the year end: cash of 31 December sent in January takes a number of its own year, and the counter of the new year does not move', async () => {
      const lastYear = Number(today.slice(0, 4)) - 1;
      const s = await owing(11, `${lastYear}-12-01`);
      const before = row<{ next_value: number; year: number }>(await w.c1.db.execute(sql`select next_value, year from sequences where code = 'receipt'`));
      expect(before.year).toBe(Number(today.slice(0, 4)));
      const a = await one1(op('payment.collect', { studentId: s, amount: 11, method: 'cash' }, { at: `${lastYear}-12-31T15:00:00+02:00` }));
      expect(a, JSON.stringify(a)).toMatchObject({ state: 'applied' });
      expect(a.result!['receiptNo']).toBe(`RC-${lastYear}-000001`);
      const b2 = await one1(op('payment.collect', { studentId: s, amount: 1, method: 'cash' }, { at: `${lastYear}-12-31T15:01:00+02:00` }));
      expect(b2.result!['receiptNo']).toBe(`RC-${lastYear}-000002`);
      const after = row<{ next_value: number; year: number }>(await w.c1.db.execute(sql`select next_value, year from sequences where code = 'receipt'`));
      expect(after).toEqual(before);
      expect(row<{ d: string }>(await w.c1.db.execute(sql`select payment_date::text as d from payments where receipt_no = ${a.result!['receiptNo'] as string}`)).d).toBe(`${lastYear}-12-31`);
    });

    it('the counter still on last year: a December payment continues it, and the first of January resets it as ever', async () => {
      const lastYear = Number(today.slice(0, 4)) - 1;
      const keep = row<{ next_value: number; year: number }>(await w.c1.db.execute(sql`select next_value, year from sequences where code = 'receipt'`));
      // a prefix of its own: the receipts of this year's other tests hold the low numbers
      await w.c1.db.execute(sql`update sequences set prefix = 'TS', year = ${lastYear}, next_value = 500 where code = 'receipt'`);
      try {
        const s = await owing(3);
        const dec = await one1(op('payment.collect', { studentId: s, amount: 1, method: 'cash' }, { at: `${lastYear}-12-30T15:00:00+02:00` }));
        expect(dec.result!['receiptNo']).toBe(`TS-${lastYear}-000500`);
        const now = await one1(op('payment.collect', { studentId: s, amount: 1, method: 'cash' }));
        expect(now.result!['receiptNo']).toBe(`TS-${today.slice(0, 4)}-000001`);
      } finally {
        await w.c1.db.execute(sql`update sequences set prefix = 'RC', year = ${keep.year}, next_value = ${keep.next_value} where code = 'receipt'`);
      }
    });

    it('a locked period: a document keeps its date, flagged; a payment applies, its date kept, its entry on the first open day', async () => {
      const lock = addDays(today, -3);
      const inLock = addDays(today, -5);
      const cat = row<{ id: number }>(await w.c1.db.execute(sql`select id from acc_accounts where category = 'income' and not is_group and active order by id limit 1`)).id;
      await w.c1.db.execute(sql`update acc_settings set lock_date = ${lock}::date where id = 1`);
      try {
        const e = await one1(op('income.create', { categoryId: cat, amount: 15, date: inLock }, { at: noon(inLock), staffId: w.c1.users.admin }));
        expect(e, JSON.stringify(e)).toMatchObject({ state: 'applied', applied: true, reason: 'period_locked' });
        const s = await owing(25, inLock);
        const p = await one1(op('payment.collect', { studentId: s, amount: 25, method: 'cash' }, { at: noon(inLock) }));
        expect(p, JSON.stringify(p)).toMatchObject({ state: 'applied', reason: 'period_locked' });
        const id = row<{ id: number; d: string }>(await w.c1.db.execute(sql`select id, payment_date::text as d from payments where receipt_no = ${p.result!['receiptNo'] as string}`));
        expect(id.d).toBe(inLock);
        const entry = row<{ date: string }>(await w.c1.db.execute(sql`select entry_date::text as date from acc_entries where source_type = 'payment' and source_id = ${id.id} and purpose = 'collect'`));
        expect(entry.date).toBe(addDays(lock, 1));
      } finally {
        await w.c1.db.execute(sql`update acc_settings set lock_date = null where id = 1`);
      }
    });
  });

  describe('the manager\'s list', () => {
    it('lists what waits, newest first; acknowledge closes what applied; a dismissal needs a note; only a manager', async () => {
      const token = await approve('Manager list');
      const s = await owing(5);
      await one1(op('payment.collect', { studentId: s, amount: 5, method: 'cash' }), token);
      const flagged = await one1(op('payment.collect', { studentId: s, amount: 5, method: 'cash' }), token);
      const refused = await one1(op('payment.collect', { studentId: 88_888_888, amount: 5, method: 'cash' }), token);
      const page = await review();
      expect(page.openCount).toBeGreaterThanOrEqual(2);
      const row1 = page.rows.find((x) => x.opId === flagged.id)!;
      const row2 = page.rows.find((x) => x.opId === refused.id)!;
      expect(row1).toMatchObject({ applied: true, open: true, reason: 'possible_duplicate', staffName: 'secretary', deviceName: 'Manager list', kind: 'payment.collect' });
      expect(row2).toMatchObject({ applied: false, open: true, reason: 'refused', code: 'student_not_found' });
      expect(row2.id).toBeGreaterThan(row1.id);
      expect((await w.call<OfflineReviewRow>('GET', P.reviewOne(row1.id), { center: w.c1, token: admin })).body.opId).toBe(flagged.id);
      expect((await w.call('GET', P.reviewOne(99_999_999), { center: w.c1, token: admin })).status).toBe(404);

      for (const user of ['secretary', 'accountant', 'teacher'] as const) {
        const token = await w.webToken(w.c1, user);
        expect((await w.call('GET', P.review, { center: w.c1, token })).status, user).toBe(403);
        expect((await resolve(row1.id, { action: 'acknowledge' }, token)).status, user).toBe(403);
      }
      expect((await resolve(row2.id, { action: 'acknowledge' })).body.code).toBe('offline_review_closed');
      expect((await resolve(row1.id, { action: 'dismiss', note: 'x' })).body.code).toBe('offline_review_closed');
      expect((await resolve(row1.id, { action: 'acknowledge', note: 'تمت مطابقة الوردية' })).body).toMatchObject({ applied: true, open: false, resolution: 'acknowledged', state: 'applied' });
      // a refused one, the manager fixes what was wrong and it applies; a refusal comes back and it stays open
      const stillBad = await resolve(row2.id, { action: 'apply' });
      expect(stillBad.status).toBe(404);
      expect(stillBad.body.code).toBe('student_not_found');
      expect((await w.call<OfflineReviewRow>('GET', P.reviewOne(row2.id), { center: w.c1, token: admin })).body).toMatchObject({ open: true, applied: false });
      const done = await resolve(row2.id, { action: 'dismiss', note: 'لا يوجد طالب بهذا الرقم' });
      expect(done.body).toMatchObject({ open: false, resolution: 'dismissed', resolutionNote: 'لا يوجد طالب بهذا الرقم' });
      const audit = await w.c1.db.execute(sql`select action from audit_log where model = 'offline-op' and record_id = ${row2.id}`);
      expect(audit.rows).toEqual([{ action: 'dismiss' }]);
    });

    it('open in a read-only center, as a shift close is', async () => {
      const s = await owing(6);
      await one1(op('payment.collect', { studentId: s, amount: 6, method: 'cash' }));
      const r = await one1(op('payment.collect', { studentId: s, amount: 6, method: 'cash' }));
      expect(r.reason).toBe('possible_duplicate');
      const { id } = await opRow(r.id);
      await setAccess('read_only');
      expect((await resolve(id, { action: 'acknowledge' })).status).toBe(200);
    });
  });
});
