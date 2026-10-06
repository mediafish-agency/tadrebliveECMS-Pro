/**
 * Receipts and their public link, against the local tenant DB (ECMS_DOMAIN_TEST_DB, see domain/billing-fixes/world.ts):
 *  - collectPayment gives the payment its own 22-character token and stores the balance right after it;
 *  - the receipt prints that snapshot (a later payment does not change it); older payments and voided ones show today's;
 *  - publicReceiptData is the whitelist exactly: no cashier, no ids, no phone; a void shows as void; an unknown
 *    token is null; staff receiptData is the same receipt plus those fields.
 */
import '../core/test-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { RECEIPT_TOKEN_RE, type PublicReceiptData } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import { payments } from '../../src/db/tenant.schema.js';
import { enrollStudents } from '../../src/modules/groups/enrollment.js';
import { publicReceiptData, receiptData } from '../../src/modules/billing/account.js';
import { studentBalance } from '../../src/modules/billing/ledger.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
import { M0, actor, dbUp, inTenant, inTx, makeStudent, makeWorld, pool } from '../domain/billing-fixes/world.js';

afterAll(() => pool.end());

const TENANT = { slug: 'test' };

/** The public receipt's shape, key by key (nested objects listed with their own keys). */
const PUBLIC_KEYS = {
  '': ['balanceAfter', 'balanceAt', 'center', 'lines', 'payment', 'publicUrl', 'student'],
  center: ['address', 'logoUrl', 'nameAr', 'nameEn', 'phone', 'receiptFooter', 'receiptPaper'],
  payment: ['amount', 'createdAt', 'method', 'notes', 'paymentDate', 'receiptNo', 'reference', 'state'],
  student: ['code', 'name'],
  balanceAfter: ['credit', 'dueNow', 'nextDue', 'overdue', 'totalOpen'],
  line: ['amount', 'description', 'groupName', 'periodMonth'],
} as const;

/** Every key path of a JSON value ('payment.amount', 'lines[].description', …). */
function keyPaths(v: unknown, at = ''): string[] {
  if (Array.isArray(v)) return v.flatMap((x) => keyPaths(x, `${at}[]`));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [at ? `${at}.${k}` : k, ...keyPaths(x, at ? `${at}.${k}` : k)]);
  return [];
}

async function world() {
  const w = await makeWorld();
  const studentId = await makeStudent(w.gradeId);
  await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [studentId], startDate: M0 }, 1));
  return { ...w, studentId };
}

const token = (paymentId: number) => inTenant(async () => {
  const [p] = await tdb().select({ t: payments.publicToken, s: payments.balanceSnapshot }).from(payments).where(eq(payments.id, paymentId));
  return p!;
});

describe.skipIf(!dbUp)('receipt: public token, balance snapshot, public whitelist', () => {
  it('collectPayment stores a 22-character token and the balance right after the payment', async () => {
    const w = await world();
    const a = await inTx((tx) => collectPayment(tx, { studentId: w.studentId, amount: 200, method: 'cash' }, null, actor));
    // computed independently of collectPayment: the ledger's own balance once the first payment is committed
    const afterA = JSON.parse(JSON.stringify(await inTenant(() => studentBalance(tdb(), w.studentId)))) as unknown;
    const b = await inTx((tx) => collectPayment(tx, { studentId: w.studentId, amount: 50, method: 'instapay', reference: 'IP-1' }, null, actor));
    const [ta, tb] = [await token(a.paymentId), await token(b.paymentId)];
    expect(ta.t).toMatch(RECEIPT_TOKEN_RE);
    expect(tb.t).toMatch(RECEIPT_TOKEN_RE);
    expect(ta.t).not.toBe(tb.t);
    expect(ta.s).toEqual(afterA);
    expect(ta.s).toMatchObject({ dueNow: 100, credit: 0 });
    expect(tb.s).toMatchObject({ dueNow: 50, credit: 0 });
    expect(a.balance.dueNow).toBe(100);
    expect(b.balance.dueNow).toBe(50);

    // the first receipt keeps printing what was due right after it, not today's balance
    const first = await inTenant(() => publicReceiptData(tdb(), ta.t, 'ar', TENANT));
    expect(first).toMatchObject({ balanceAt: 'payment', balanceAfter: { dueNow: 100 }, payment: { amount: 200, state: 'posted' } });
    expect(first!.publicUrl).toMatch(/^http:\/\/test\.ecms\.localhost:\d+\/r\/[A-Za-z0-9_-]{22}$/);
    expect(first!.publicUrl.endsWith(`/r/${ta.t}`)).toBe(true);

    // a payment recorded before the snapshot existed shows the live balance
    await inTenant(() => tdb().execute(sql`update payments set balance_snapshot = null where id = ${a.paymentId}`));
    expect(await inTenant(() => publicReceiptData(tdb(), ta.t, 'ar', TENANT))).toMatchObject({ balanceAt: 'now', balanceAfter: { dueNow: 50 } });
  });

  it('the public receipt is the whitelist exactly; staff receiptData adds ids, phone and the cashier', async () => {
    const w = await world();
    await inTenant(() => tdb().execute(sql`update students set phone = '+201011112222' where id = ${w.studentId}`));
    const paid = await inTx((tx) => collectPayment(tx, { studentId: w.studentId, amount: 350, method: 'cash', notes: 'شكرًا' }, null, actor));
    const { t } = await token(paid.paymentId);
    const pub = (await inTenant(() => publicReceiptData(tdb(), t, 'ar', TENANT)))!;

    expect(Object.keys(pub).sort()).toEqual([...PUBLIC_KEYS['']]);
    expect(Object.keys(pub.center).sort()).toEqual([...PUBLIC_KEYS.center]);
    expect(Object.keys(pub.payment).sort()).toEqual([...PUBLIC_KEYS.payment]);
    expect(Object.keys(pub.student).sort()).toEqual([...PUBLIC_KEYS.student]);
    expect(Object.keys(pub.balanceAfter).sort()).toEqual([...PUBLIC_KEYS.balanceAfter]);
    expect(pub.lines.length).toBeGreaterThan(0);
    for (const line of pub.lines) expect(Object.keys(line).sort()).toEqual([...PUBLIC_KEYS.line]);
    const paths = keyPaths(pub);
    for (const secret of ['receivedBy', 'payment.id', 'student.id', 'student.phone']) expect(paths, secret).not.toContain(secret);
    expect(paths.filter((p) => /(^|\.)(id|phone|receivedBy|studentId|paymentId|publicToken)$/.test(p) && p !== 'center.phone')).toEqual([]);
    expect(JSON.stringify(pub)).not.toContain('+201011112222');
    // the advance credit (350 − 300) is its own line, and the receipt prints it as the student's credit after this payment
    expect(pub.lines.map((l) => l.amount)).toEqual([300, 50]);
    expect(pub).toMatchObject({ balanceAt: 'payment', balanceAfter: { dueNow: 0, credit: 50 } });
    expect(pub.payment.notes).toBe('شكرًا');

    const staff = await inTenant(() => receiptData(tdb(), paid.paymentId, 'ar', TENANT));
    expect(staff).toMatchObject({ ...pub, payment: { ...pub.payment, id: paid.paymentId }, student: { ...pub.student, id: w.studentId, phone: '+201011112222' } });
    expect(staff).toHaveProperty('receivedBy');
    // the staff receipt defaults to the request's center
    expect((await inTenant(() => receiptData(tdb(), paid.paymentId, 'en'))).publicUrl).toBe(pub.publicUrl);
  });

  it('a voided payment shows as void with today\'s balance; an unknown token is null', async () => {
    const w = await world();
    const paid = await inTx((tx) => collectPayment(tx, { studentId: w.studentId, amount: 300, method: 'cash' }, null, actor));
    const { t } = await token(paid.paymentId);
    await inTx((tx) => voidPayment(tx, paid.paymentId, 'خطأ في المبلغ', actor));
    const pub = await inTenant(() => publicReceiptData(tdb(), t, 'ar', TENANT));
    expect(pub).toMatchObject({ payment: { state: 'void', amount: 300 }, balanceAt: 'now', balanceAfter: { dueNow: 300 } });
    expect(pub!.lines).toEqual([{ description: 'إيصال ملغى', groupName: null, periodMonth: null, amount: 300 }]);

    expect(await inTenant(() => publicReceiptData(tdb(), 'A'.repeat(22), 'ar', TENANT))).toBeNull();
  });
});
