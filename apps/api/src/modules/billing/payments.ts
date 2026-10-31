/**
 * Collecting and voiding payments. Each operation is one transaction that first locks the
 * student row (SELECT … FOR UPDATE), which serializes every money movement of that student.
 */
import { eq, sql } from 'drizzle-orm';
import { cairoToday, round2, type CollectPaymentRequest, type CollectPaymentResponse, type StudentBalance } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { payments } from '../../db/tenant.schema.js';
import { nextSequence } from '../../db/sequences.js';
import { apiError } from '../../core/http/errors.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { notify, notifyBadges } from '../notifications/bus.js';
import { paymentCollected, paymentVoided } from '../notifications/events.js';
import { portalPushEvent } from '../push/hooks.js';
import { allocate, validateManualAllocations, type AllocationResult } from './billing.logic.js';
import { applyCredit, audit, lockStudents, openItems, postAllocations, studentBalance } from './ledger.js';
import { ensureMonthlyCharges } from './plans.js';
import { newReceiptToken } from './receipt-link.js';
import { isUniqueViolation, one, rows } from './sql.js';
import { cashShiftFor, recordVoidTarget } from '../../accounting/shifts.js';

const ERR = {
  studentNotFound: () => apiError(404, 'student_not_found', { ar: 'هذا الطالب غير موجود', en: 'Student not found' }),
  paymentNotFound: () => apiError(404, 'payment_not_found', { ar: 'هذا الإيصال غير موجود', en: 'Payment not found' }),
  alreadyVoid: () => apiError(409, 'already_void', { ar: 'تم إلغاء هذا الإيصال من قبل', en: 'This payment is already void' }),
  idempotency: () => apiError(409, 'idempotency_conflict', { ar: 'تم تسجيل هذه العملية من قبل لطالب آخر', en: 'Idempotency key already used for another payment' }),
  idempotencyMismatch: (fields: string[], receiptNo?: string) => apiError(409, 'idempotency_mismatch', {
    ar: 'تم تسجيل هذه الدفعة من قبل ببيانات مختلفة. افتح حساب الطالب وتأكد من الإيصال قبل تسجيلها مرة أخرى',
    en: 'A payment was already recorded with this Idempotency-Key and different details; check the student account before recording it again',
  }, { fields, ...(receiptNo ? { receiptNo } : {}) }),
  futureDate: () => apiError(422, 'payment_date_future', { ar: 'لا يمكن أن يكون تاريخ الدفع بعد اليوم', en: 'Payment date cannot be in the future' }),
  refunded: (refundNos: string[]) => apiError(409, 'payment_refunded', {
    ar: 'تم استرداد جزء من هذا الإيصال. ألغِ الاسترداد أولًا ثم ألغِ الإيصال',
    en: 'Money was refunded from this payment; cancel the refund first',
  }, { refundNos }),
  allocation: (code: string, installmentId?: number) =>
    apiError(422, code, { ar: 'توزيع المبلغ على الأقساط غير صحيح، راجعه مرة أخرى', en: 'Invalid allocation of the amount' }, installmentId ? { installmentId } : undefined),
};

export interface Actor {
  userId: number | null;
  ip?: string | null;
}

/**
 * What a collect request records, normalized. A request replayed with the same Idempotency-Key must carry the
 * same fingerprint; otherwise it is a different payment (e.g. the amount was corrected after a lost response)
 * and silently returning the old receipt would record the wrong amount. Free-text notes are not part of it.
 */
export interface PaymentFingerprint {
  studentId: number;
  amount: number;
  method: string;
  /** as sent (null = "today" at the time of the request) */
  paymentDate: string | null;
  reference: string | null;
  enrollmentId: number | null;
  /** manual allocations sorted by installment ([] = FIFO) */
  allocations: { installmentId: number; amount: number }[];
}

export function paymentFingerprint(req: CollectPaymentRequest): PaymentFingerprint {
  return {
    studentId: req.studentId,
    amount: round2(req.amount),
    method: req.method,
    paymentDate: req.paymentDate ?? null,
    reference: req.reference?.trim() || null,
    enrollmentId: req.enrollmentId ?? null,
    allocations: (req.allocations ?? [])
      .map((a) => ({ installmentId: a.installmentId, amount: round2(a.amount) }))
      .sort((a, b) => a.installmentId - b.installmentId || a.amount - b.amount),
  };
}

const sameAllocations = (a: readonly { installmentId: number; amount: number }[], b: readonly { installmentId: number; amount: number }[]): boolean =>
  a.length === b.length && a.every((x, i) => x.installmentId === b[i]!.installmentId && round2(x.amount) === round2(b[i]!.amount));

/**
 * Fields of `req` that differ from the stored request ([] = same request). Fields missing from `stored` are not
 * compared (payments recorded before fingerprints were kept only provide what the payment row holds).
 */
export function fingerprintDiff(stored: Partial<PaymentFingerprint>, req: PaymentFingerprint): (keyof PaymentFingerprint)[] {
  const out: (keyof PaymentFingerprint)[] = [];
  for (const k of Object.keys(req) as (keyof PaymentFingerprint)[]) {
    if (stored[k] === undefined) continue;
    const same = k === 'allocations' ? sameAllocations(stored.allocations!, req.allocations)
      : k === 'amount' ? round2(stored.amount!) === req.amount
      : stored[k] === req[k];
    if (!same) out.push(k);
  }
  return out;
}

/** The fingerprint recorded with an existing payment (audit 'create' entry), or what its row still tells. */
async function storedFingerprint(conn: TenantConn, paymentId: number, req: PaymentFingerprint): Promise<{ receiptNo: string; fp: Partial<PaymentFingerprint> }> {
  const p = await one<{ receiptNo: string; studentId: number; amount: number; method: string; reference: string | null; paymentDate: string; request: PaymentFingerprint | null }>(conn, sql`
    select p.receipt_no as "receiptNo", p.student_id as "studentId", p.amount::float8 as amount, p.method, p.reference,
      p.payment_date as "paymentDate",
      (select a.changes -> 'request' from audit_log a
        where a.model = 'payment' and a.record_id = p.id and a.action = 'create' order by a.id limit 1) as request
    from payments p where p.id = ${paymentId}`);
  if (!p) throw ERR.paymentNotFound();
  if (p.request && typeof p.request === 'object') return { receiptNo: p.receiptNo, fp: p.request };
  return {
    receiptNo: p.receiptNo,
    fp: {
      studentId: p.studentId, amount: p.amount, method: p.method, reference: p.reference?.trim() || null,
      ...(req.paymentDate ? { paymentDate: p.paymentDate } : {}),
    },
  };
}

/** Rebuild the response of an existing payment (idempotent replay). */
async function paymentResult(conn: TenantConn, paymentId: number): Promise<CollectPaymentResponse> {
  const p = await one<{ id: number; receiptNo: string; studentId: number; unallocated: number }>(conn, sql`
    select id, receipt_no as "receiptNo", student_id as "studentId", unallocated_amount::float8 as unallocated from payments where id = ${paymentId}`);
  if (!p) throw ERR.paymentNotFound();
  const allocations = await rows<{ installmentId: number; amount: number }>(conn, sql`
    select installment_id as "installmentId", amount::float8 as amount from payment_allocations where payment_id = ${paymentId} order by id`);
  return { paymentId: p.id, receiptNo: p.receiptNo, allocations, unallocated: p.unallocated, balance: await studentBalance(conn, p.studentId) };
}

/**
 * POST /api/payments. Same Idempotency-Key → the original result (a double click or a retry over a slow
 * link never charges twice). FIFO allocation by default, or validated manual allocations. `asOf`: the date of the
 * operation this payment belongs to (a book sale started on the last day stays on it after midnight: its month billing
 * and the receipt's date), default today in Cairo.
 */
export async function collectPayment(
  tx: TenantConn, req: CollectPaymentRequest, idempotencyKey: string | null, actor: Actor, opts: { asOf?: string } = {},
): Promise<CollectPaymentResponse> {
  const today = opts.asOf ?? cairoToday();
  const paymentDate = req.paymentDate ?? today;
  if (paymentDate > today) throw ERR.futureDate();

  const [locked] = await lockStudents(tx, [req.studentId]);
  if (!locked) throw ERR.studentNotFound();

  const fingerprint = paymentFingerprint(req);
  if (idempotencyKey) {
    const prev = await one<{ id: number }>(tx, sql`select id from payments where idempotency_key = ${idempotencyKey}`);
    if (prev) {
      // Same key: a retry of the same request gets the original result; a different request is refused.
      const stored = await storedFingerprint(tx, prev.id, fingerprint);
      const diff = fingerprintDiff(stored.fp, fingerprint);
      if (diff.length) throw ERR.idempotencyMismatch(diff, diff.includes('studentId') ? undefined : stored.receiptNo);
      return paymentResult(tx, prev.id);
    }
  }

  // a month that started since the last daily run is billed first (and paid by the student's credit, if any)
  await ensureMonthlyCharges(tx, { studentId: req.studentId, asOf: today });
  const amount = round2(req.amount);
  // FIFO over what is billed so far: monthly charges exist up to the current month, so money paid ahead of
  // them stays credit (leftover) and pays each next month when it is added
  const open = await openItems(tx, [req.studentId], req.enrollmentId ?? null);
  let result: AllocationResult;
  if (req.allocations?.length) {
    const v = validateManualAllocations(amount, req.allocations, open);
    const off = maybeCtx()?.offline;
    if (v.ok) {
      result = v;
    } else if (off) {
      // the money was taken against charges that have moved since: oldest first, and a manager is told
      off.flags.push('allocation_changed');
      result = allocate(amount, open);
    } else {
      throw ERR.allocation(v.code, v.installmentId);
    }
  } else {
    result = allocate(amount, open);
  }

  // «الحسابات»: cash taken by a user with an open shift belongs to it (409 acc_shift_required when the center requires one)
  const sessionId = await cashShiftFor(tx, actor.userId, req.method);
  const [receiptNo] = await nextSequence(tx, 'receipt');
  let paymentId: number;
  try {
    const [p] = await tx.insert(payments).values({
      receiptNo: receiptNo!,
      studentId: req.studentId,
      paymentDate,
      amount,
      method: req.method,
      reference: req.reference?.trim() || null,
      notes: req.notes?.trim() || null,
      receivedBy: actor.userId,
      unallocatedAmount: result.leftover,
      idempotencyKey,
      sessionId,
      drawerId: maybeCtx()?.offline?.drawerId ?? null,
      publicToken: newReceiptToken(),
      offlineNo: maybeCtx()?.offline?.no ?? null,
      deviceId: maybeCtx()?.offline?.deviceId ?? null,
      // when the money was taken: a shift's report and the day's summary read this
      createdAt: maybeCtx()?.offline?.at,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    }).returning({ id: payments.id });
    paymentId = p!.id;
  } catch (err) {
    if (isUniqueViolation(err) && idempotencyKey) throw ERR.idempotency();
    throw err;
  }

  await postAllocations(tx, result.allocations.map((a) => ({ ...a, paymentId })), false);
  // what the receipt prints as «المستحق» / «الرصيد» after this payment: paper, reprint and the online receipt agree
  const balance = await studentBalance(tx, req.studentId);
  await tx.update(payments).set({ balanceSnapshot: balance }).where(eq(payments.id, paymentId));
  await audit(tx, {
    userId: actor.userId, model: 'payment', recordId: paymentId, action: 'create', ip: actor.ip,
    changes: {
      receiptNo, studentId: req.studentId, amount, method: req.method, allocations: result.allocations, unallocated: result.leftover,
      // what the request asked for: an Idempotency-Key replay must match it (see fingerprintDiff)
      request: fingerprint,
    },
  });
  await notify(paymentCollected({ paymentId, receiptNo: receiptNo!, amount, method: req.method, studentId: req.studentId }, actor.userId));
  // Phase 8 (P8-A3): the portal's `payment.recorded` — ids only, never the amount (a no-op unless the app's push is on)
  await portalPushEvent(tx, { kind: 'payment.recorded', studentIds: [req.studentId], params: { paymentId }, key: `payment.recorded:${paymentId}` });
  notifyBadges({ money: true });

  return { paymentId, receiptNo: receiptNo!, allocations: result.allocations, unallocated: result.leftover, balance };
}

export interface VoidResult {
  paymentId: number;
  receiptNo: string;
  state: 'void';
  balance: StudentBalance;
}

/** Void: delete allocations, reopen the installments, keep the receipt number. */
export async function voidPayment(tx: TenantConn, paymentId: number, reason: string, actor: Actor): Promise<VoidResult> {
  const head = await one<{ studentId: number }>(tx, sql`select student_id as "studentId" from payments where id = ${paymentId}`);
  if (!head) throw ERR.paymentNotFound();
  await lockStudents(tx, [head.studentId]);
  const p = await one<{ id: number; receiptNo: string; state: string; amount: number; refunded: number }>(tx, sql`
    select id, receipt_no as "receiptNo", state, amount::float8 as amount, refunded_amount::float8 as refunded
    from payments where id = ${paymentId} for update`);
  if (!p) throw ERR.paymentNotFound();
  if (p.state === 'void') throw ERR.alreadyVoid();
  // a refund paid out money from this payment's credit: voiding it would take back money the student no longer holds
  if (p.refunded > 0) {
    const r = await rows<{ refundNo: string }>(tx, sql`
      select distinct r.refund_no as "refundNo" from refund_sources s join refunds r on r.id = s.refund_id
      where s.payment_id = ${paymentId} and r.state = 'posted' order by 1`);
    throw ERR.refunded(r.map((x) => x.refundNo));
  }

  const released = await rows<{ installmentId: number; amount: number }>(tx, sql`
    with a as (delete from payment_allocations where payment_id = ${paymentId} returning installment_id, amount),
    s as (select installment_id, sum(amount) as amount from a group by installment_id),
    u as (
      update installments t set paid_amount = greatest(t.paid_amount - s.amount, 0),
        state = case when t.state = 'paid' then 'open' else t.state end
      from s where t.id = s.installment_id
      returning t.id
    )
    select installment_id as "installmentId", amount::float8 as amount from s`);

  await tx.execute(sql`
    update payments set state = 'void', void_reason = ${reason}, voided_by = ${actor.userId}, voided_at = now(),
      updated_at = now(), updated_by = ${actor.userId}
    where id = ${paymentId}`);
  // «الحسابات»: where the void's cash goes (the shift then open), fixed now for the posting
  await recordVoidTarget(tx, 'payment', paymentId, actor.userId);
  await audit(tx, {
    userId: actor.userId, model: 'payment', recordId: paymentId, action: 'void', ip: actor.ip,
    changes: { state: ['posted', 'void'], reason, released },
  });
  // Other payments' credit may now cover the reopened installments.
  await applyCredit(tx, [head.studentId]);
  await notify(paymentVoided({ paymentId, receiptNo: p.receiptNo, amount: p.amount, studentId: head.studentId }, reason, actor.userId));
  notifyBadges({ money: true });
  return { paymentId, receiptNo: p.receiptNo, state: 'void', balance: await studentBalance(tx, head.studentId) };
}
