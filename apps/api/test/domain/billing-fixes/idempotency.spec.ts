/**
 * Review #24: an Idempotency-Key replayed with a different body (student, amount, method, date, reference,
 * enrollment, allocations) is refused with 409 idempotency_mismatch instead of silently returning the old payment.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import { payments } from '../../../src/db/tenant.schema.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { collectPayment, fingerprintDiff, paymentFingerprint } from '../../../src/modules/billing/payments.js';
import { M0, actor, charges, dbUp, inTenant, inTx, makeStudent, makeWorld, month, pool } from './world.js';

afterAll(() => pool.end());

async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string; details?: unknown } };
    const body = ex.getResponse?.();
    return { status: ex.getStatus?.(), code: body?.code, details: body?.details };
  }
  throw new Error('expected a failure');
}

describe('payment fingerprint (pure)', () => {
  const base = { studentId: 7, amount: 200, method: 'cash' };

  it('normalizes amount, reference and allocation order', () => {
    const a = paymentFingerprint({ ...base, amount: 200.004, reference: '  ', allocations: [{ installmentId: 9, amount: 50 }, { installmentId: 3, amount: 150 }] });
    expect(a).toEqual({
      studentId: 7, amount: 200, method: 'cash', paymentDate: null, reference: null, enrollmentId: null,
      allocations: [{ installmentId: 3, amount: 150 }, { installmentId: 9, amount: 50 }],
    });
    const b = paymentFingerprint({ ...base, allocations: [{ installmentId: 3, amount: 150 }, { installmentId: 9, amount: 50 }] });
    expect(fingerprintDiff(a, b)).toEqual([]);
  });

  it('reports every field that differs', () => {
    const stored = paymentFingerprint(base);
    expect(fingerprintDiff(stored, paymentFingerprint({ ...base, amount: 300 }))).toEqual(['amount']);
    expect(fingerprintDiff(stored, paymentFingerprint({ ...base, studentId: 8, method: 'instapay' }))).toEqual(['studentId', 'method']);
    expect(fingerprintDiff(stored, paymentFingerprint({ ...base, allocations: [{ installmentId: 1, amount: 200 }] }))).toEqual(['allocations']);
    expect(fingerprintDiff(stored, paymentFingerprint({ ...base, paymentDate: '2026-10-01', enrollmentId: 4, reference: 'TX1' })))
      .toEqual(['paymentDate', 'reference', 'enrollmentId']);
    expect(fingerprintDiff(stored, paymentFingerprint({ ...base, notes: 'free text is not part of it' }))).toEqual([]);
  });

  it('compares only what an older payment row still tells (no recorded fingerprint)', () => {
    const fromRow = { studentId: 7, amount: 200, method: 'cash', reference: null };
    expect(fingerprintDiff(fromRow, paymentFingerprint({ ...base, allocations: [{ installmentId: 1, amount: 200 }] }))).toEqual([]);
    expect(fingerprintDiff(fromRow, paymentFingerprint({ ...base, amount: 250 }))).toEqual(['amount']);
  });
});

describe.skipIf(!dbUp)('Idempotency-Key replay (#24)', () => {
  it('same body → the original payment; different amount/method/student/allocations → 409 idempotency_mismatch', async () => {
    const w = await makeWorld();
    const [sid, other] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid, other], startDate: M0 }, 1));
    const key = `fx-idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const req = { studentId: sid, amount: 200, method: 'cash' };

    const first = await inTx((tx) => collectPayment(tx, req, key, actor));
    const replay = await inTx((tx) => collectPayment(tx, { ...req, notes: 'retry' }, key, actor));
    expect(replay.paymentId).toBe(first.paymentId);
    expect(replay.receiptNo).toBe(first.receiptNo);

    // the cashier corrected the amount after a lost response: must not come back as a success
    const corrected = await failure(inTx((tx) => collectPayment(tx, { ...req, amount: 300 }, key, actor)));
    expect(corrected).toMatchObject({ status: 409, code: 'idempotency_mismatch', details: { fields: ['amount'], receiptNo: first.receiptNo } });
    expect(await failure(inTx((tx) => collectPayment(tx, { ...req, method: 'instapay' }, key, actor))))
      .toMatchObject({ status: 409, code: 'idempotency_mismatch', details: { fields: ['method'] } });
    const [open] = (await charges(sid, w.groupId)).filter((c) => c.state === 'open');
    expect(await failure(inTx((tx) => collectPayment(tx, { ...req, allocations: [{ installmentId: open!.id, amount: 200 }] }, key, actor))))
      .toMatchObject({ status: 409, code: 'idempotency_mismatch', details: { fields: ['allocations'] } });
    const otherStudent = await failure(inTx((tx) => collectPayment(tx, { ...req, studentId: other }, key, actor)));
    expect(otherStudent).toMatchObject({ status: 409, code: 'idempotency_mismatch', details: { fields: ['studentId'] } });
    expect((otherStudent.details as { receiptNo?: string }).receiptNo).toBeUndefined();

    const recorded = await inTenant(() => tdb().select({ amount: payments.amount }).from(payments).where(eq(payments.idempotencyKey, key)));
    expect(recorded).toEqual([{ amount: 200 }]);
  });

  it('manual allocations replayed identically (any order) return the original payment', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    // from last month: two open months (monthly charges are billed up to the current month)
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: month(-1) }, 1));
    const [a, b] = (await charges(sid, w.groupId)).filter((c) => c.state === 'open');
    const key = `fx-idem-m-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const allocations = [{ installmentId: a!.id, amount: 100 }, { installmentId: b!.id, amount: 50 }];
    const first = await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 150, method: 'cash', allocations }, key, actor));
    const again = await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 150, method: 'cash', allocations: [...allocations].reverse() }, key, actor));
    expect(again.paymentId).toBe(first.paymentId);
    const n = await inTenant(() => tdb().execute(sql`select count(*)::int as n from payments where idempotency_key = ${key}`));
    expect(n.rows[0]).toEqual({ n: 1 });
  });
});
