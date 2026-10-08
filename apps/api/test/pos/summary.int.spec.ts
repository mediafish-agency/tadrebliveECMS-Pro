/**
 * «ملخص اليوم» (cashierSummary, GET API.pos.summary) against the local tenant DB (ECMS_DOMAIN_TEST_DB). Each test uses
 * its own cashier id, so other spec files' payments never count:
 * - the Cairo day bounds created_at (00:00 Cairo in, 23:59:59 of the day before out, midnight after out);
 * - a receipt recorded today for an earlier date counts, flagged backdated; one voided since is listed, not counted;
 * - refunds paid out by the cashier subtract per method; another cashier's lines are left out;
 * - the first / last receipt numbers; 403 for a teacher-limited user (even with payment:collect) and without
 *   payment:collect / payment:refund.
 */
import '../core/test-env.js';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, cairoToday } from '@ecms/shared';
import { withTenant } from '../helpers/tenant-ctx.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { runInTx, tdb } from '../../src/core/tenancy/tenant-context.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
import { PosController } from '../../src/modules/pos/pos.controller.js';
import { cashierSummary } from '../../src/modules/pos/summary.js';
import { RUN, basics, createStudents, failure, openDomainDb, roleUser } from '../domain/sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const ctl = new PosController();
let nextCashier = 700_000 + Math.floor(Math.random() * 100_000);

describe.skipIf(!up)('cashier summary «ملخص اليوم»', () => {
  let student: number;

  beforeAll(async () => {
    const b = await basics(db);
    [student] = await createStudents(db, b, 1) as [number];
  });
  afterAll(() => end());

  const pay = async (cashier: number, amount: number, o: { method?: string; paymentDate?: string; at?: string } = {}) => {
    const r = await withTenant(db, () => runInTx((tx) => collectPayment(tx, {
      studentId: student, amount, method: o.method ?? 'cash', reference: o.method && o.method !== 'cash' ? `REF-${RUN}` : null,
      ...(o.paymentDate ? { paymentDate: o.paymentDate } : {}),
    }, null, { userId: cashier, ip: null })));
    if (o.at) await db.execute(sql`update payments set created_at = ${o.at}::timestamp at time zone 'Africa/Cairo' where id = ${r.paymentId}`);
    return r;
  };
  const refund = async (cashier: number, amount: number, at: string, method = 'cash') => {
    const r = await db.execute(sql`
      insert into refunds (refund_no, student_id, refund_date, amount, method, reason, paid_by, breakdown, created_at)
      values (${`RF-T-${RUN}-${Math.random().toString(36).slice(2, 8)}`}, ${student}, ${at.slice(0, 10)}::date, ${amount}, ${method}, 'سبب الاسترداد',
        ${cashier}, '{}'::jsonb, ${at}::timestamp at time zone 'Africa/Cairo')
      returning id`);
    return (r.rows[0] as { id: number }).id;
  };
  const summary = (cashier: number, date: string) => withTenant(db, () => cashierSummary(tdb(), { id: cashier, name: 'أمين الصندوق' }, date, 'ar'));

  it('the Cairo day bounds the lines: 00:00 in, the minute before and the next midnight out', async () => {
    const me = nextCashier++;
    const day = addDays(cairoToday(), -3);
    const early = await pay(me, 100, { at: `${day} 00:00:00`, paymentDate: day });
    const before = await pay(me, 7, { at: `${addDays(day, -1)} 23:59:59`, paymentDate: addDays(day, -1) });
    const next = await pay(me, 9, { at: `${addDays(day, 1)} 00:00:00`, paymentDate: addDays(day, 1) });
    const s = await summary(me, day);
    expect(s.lines.map((l) => l.id)).toEqual([early.paymentId]);
    expect(s).toMatchObject({ date: day, collected: 100, refunded: 0, net: 100, payments: 1, firstReceiptNo: early.receiptNo, lastReceiptNo: early.receiptNo });
    expect((await summary(me, addDays(day, -1))).lines.map((l) => l.id)).toEqual([before.paymentId]);
    expect((await summary(me, addDays(day, 1))).lines.map((l) => l.id)).toEqual([next.paymentId]);
  });

  it('back-dated counted and flagged; voided listed, not counted; refunds net per method; others excluded', async () => {
    const me = nextCashier++;
    const other = nextCashier++;
    const day = cairoToday();
    const a = await pay(me, 200);
    const back = await pay(me, 50, { method: 'vodafone_cash', paymentDate: addDays(day, -2) });
    const voided = await pay(me, 30);
    await withTenant(db, () => runInTx((tx) => voidPayment(tx, voided.paymentId, 'إيصال خاطئ', { userId: me, ip: null })));
    await pay(other, 999);
    const rf = await refund(me, 40, `${day} 00:00:01`);
    await refund(other, 11, `${day} 00:00:01`);

    const s = await summary(me, day);
    expect(s.cashier).toEqual({ id: me, name: 'أمين الصندوق' });
    expect(s.lines.map((l) => [l.kind, l.id])).toEqual(expect.arrayContaining([
      ['payment', a.paymentId], ['payment', back.paymentId], ['payment', voided.paymentId], ['refund', rf],
    ]));
    expect(s.lines).toHaveLength(4);
    expect(s.lines.find((l) => l.id === back.paymentId && l.kind === 'payment')).toMatchObject({ backdated: true, counted: true, date: addDays(day, -2) });
    expect(s.lines.find((l) => l.id === voided.paymentId && l.kind === 'payment')).toMatchObject({ state: 'void', counted: false });
    expect(s).toMatchObject({
      collected: 250, refunded: 40, net: 210, payments: 2, refunds: 1, voided: 1, voidedAmount: 30, backdated: 1,
      firstReceiptNo: a.receiptNo, lastReceiptNo: voided.receiptNo,
    });
    expect(s.methods).toEqual([
      { method: 'cash', collected: 200, refunded: 40, net: 160, payments: 1, refunds: 1 },
      { method: 'vodafone_cash', collected: 50, refunded: 0, net: 50, payments: 1, refunds: 0 },
    ]);
  });

  it('an empty day; through the controller: the signed-in user, 403 for teacher-limited users and without the permissions', async () => {
    const me = nextCashier++;
    expect(await summary(me, '2020-01-01')).toMatchObject({ lines: [], collected: 0, net: 0, firstReceiptNo: null, lastReceiptNo: null, methods: [] });
    const sec = roleUser('secretary', me);
    expect(await withTenant(db, () => ctl.summary({}), sec)).toMatchObject({ date: cairoToday(), cashier: { id: me } });
    const teacherCashier: AuthUser = { ...roleUser('teacher', me, 1), perms: new Set([...roleUser('teacher', me, 1).perms, 'payment:collect']) };
    expect(await failure(withTenant(db, () => ctl.summary({}), teacherCashier))).toMatchObject({ status: 403 });
    expect(await failure(withTenant(db, () => ctl.summary({}), roleUser('assistant', me)))).toMatchObject({ status: 403 });
    expect((await withTenant(db, () => ctl.summary({}), roleUser('accountant', me))).cashier.id).toBe(me);
  });
});
