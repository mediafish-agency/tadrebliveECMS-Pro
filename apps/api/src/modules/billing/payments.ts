/**
 * Collecting and voiding payments. Each operation is one transaction that first locks the
 * student row (SELECT … FOR UPDATE), which serializes every money movement of that student.
 */
import { sql } from 'drizzle-orm';
import { cairoToday, round2, type CollectPaymentRequest, type CollectPaymentResponse, type StudentBalance } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { payments } from '../../db/tenant.schema.js';
import { nextSequence } from '../../db/sequences.js';
import { apiError } from '../../core/http/errors.js';
import { allocate, validateManualAllocations, type AllocationResult } from './billing.logic.js';
import { applyCredit, audit, lockStudents, openItems, postAllocations, studentBalance } from './ledger.js';
import { isUniqueViolation, one, rows } from './sql.js';

const ERR = {
  studentNotFound: () => apiError(404, 'student_not_found', { ar: 'الطالب ده مش موجود', en: 'Student not found' }),
  paymentNotFound: () => apiError(404, 'payment_not_found', { ar: 'الإيصال ده مش موجود', en: 'Payment not found' }),
  alreadyVoid: () => apiError(409, 'already_void', { ar: 'الإيصال ده اتلغى قبل كده', en: 'This payment is already void' }),
  idempotency: () => apiError(409, 'idempotency_conflict', { ar: 'العملية دي اتسجلت قبل كده لطالب تاني', en: 'Idempotency key already used for another payment' }),
  futureDate: () => apiError(422, 'payment_date_future', { ar: 'تاريخ الدفع مينفعش يكون بعد النهارده', en: 'Payment date cannot be in the future' }),
  allocation: (code: string, installmentId?: number) =>
    apiError(422, code, { ar: 'توزيع المبلغ على الأقساط مش مظبوط، راجعه تاني', en: 'Invalid allocation of the amount' }, installmentId ? { installmentId } : undefined),
};

export interface Actor {
  userId: number | null;
  ip?: string | null;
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
 * link never charges twice). FIFO allocation by default, or validated manual allocations.
 */
export async function collectPayment(tx: TenantConn, req: CollectPaymentRequest, idempotencyKey: string | null, actor: Actor): Promise<CollectPaymentResponse> {
  const today = cairoToday();
  const paymentDate = req.paymentDate ?? today;
  if (paymentDate > today) throw ERR.futureDate();

  const [locked] = await lockStudents(tx, [req.studentId]);
  if (!locked) throw ERR.studentNotFound();

  if (idempotencyKey) {
    const prev = await one<{ id: number; studentId: number }>(tx, sql`
      select id, student_id as "studentId" from payments where idempotency_key = ${idempotencyKey}`);
    if (prev) {
      if (prev.studentId !== req.studentId) throw ERR.idempotency();
      return paymentResult(tx, prev.id);
    }
  }

  const amount = round2(req.amount);
  const open = await openItems(tx, [req.studentId], req.enrollmentId ?? null);
  let result: AllocationResult;
  if (req.allocations?.length) {
    const v = validateManualAllocations(amount, req.allocations, open);
    if (!v.ok) throw ERR.allocation(v.code, v.installmentId);
    result = v;
  } else {
    result = allocate(amount, open);
  }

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
      createdBy: actor.userId,
      updatedBy: actor.userId,
    }).returning({ id: payments.id });
    paymentId = p!.id;
  } catch (err) {
    if (isUniqueViolation(err) && idempotencyKey) throw ERR.idempotency();
    throw err;
  }

  await postAllocations(tx, result.allocations.map((a) => ({ ...a, paymentId })), false);
  await audit(tx, {
    userId: actor.userId, model: 'payment', recordId: paymentId, action: 'create', ip: actor.ip,
    changes: { receiptNo, studentId: req.studentId, amount, method: req.method, allocations: result.allocations, unallocated: result.leftover },
  });

  return { paymentId, receiptNo: receiptNo!, allocations: result.allocations, unallocated: result.leftover, balance: await studentBalance(tx, req.studentId) };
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
  const p = await one<{ id: number; receiptNo: string; state: string; amount: number }>(tx, sql`
    select id, receipt_no as "receiptNo", state, amount::float8 as amount from payments where id = ${paymentId} for update`);
  if (!p) throw ERR.paymentNotFound();
  if (p.state === 'void') throw ERR.alreadyVoid();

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
  await audit(tx, {
    userId: actor.userId, model: 'payment', recordId: paymentId, action: 'void', ip: actor.ip,
    changes: { state: ['posted', 'void'], reason, released },
  });
  // Other payments' credit may now cover the reopened installments.
  await applyCredit(tx, [head.studentId]);
  return { paymentId, receiptNo: p.receiptNo, state: 'void', balance: await studentBalance(tx, head.studentId) };
}
