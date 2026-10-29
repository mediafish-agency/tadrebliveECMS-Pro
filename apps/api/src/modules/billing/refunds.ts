/**
 * Refunds («استرداد»): money paid back to a student, from their credit (رصيد) plus the paid money of charges staff
 * tick (cancelled: the month / installment is not delivered), optionally withdrawing the student from all groups
 * («سحب الطالب من جميع المجموعات»; the status becomes «منسحب»). Permission payment:refund.
 *
 * One core, two modes (refundCore): the preview is a dry run of the very code that refunds — run in a transaction
 * that is always rolled back (previewRefund) — so its numbers are the commit's. Order of work, under the student lock:
 *   1. (deactivating) lock the open enrollments first — the engine's enrollment → student order;
 *   2. lock the student; 3. replay an Idempotency-Key (commit); 4. bill the current month (ensureMonthlyCharges);
 *   5. snapshot the charges, the credit and the candidates; ticked ids must be candidates (422);
 *   6. (deactivating) withdrawStudent: the enrollments' plans and the general plans close from today (prepaid charges
 *      back to credit; a paid registration fee stays: it is never refunded);
 *   7. cancel the ticked charges still live; 8. applyCredit: released money pays the student's open dues first;
 *   9. refundable = the credit now (= credit before + released − settled);
 *  10. (commit) amount + deduction ≤ refundable, else 422 and everything rolls back; the RF number; draw the amount from
 *      the posted payments' credit newest first (refund_sources, payments.refunded_amount); the deduction («مبلغ
 *      مستقطع») as an `extra` charge the credit pays; balance snapshot, audit, notification.
 * The withdrawal runs before the ticked cancellations so the dry run can tell which charges it ends by itself (shown
 * ticked and disabled); the money is the same either way.
 *
 * Ledger invariant for a posted payment: amount = Σ allocations + unallocated_amount + refunded_amount. The credit
 * stays Σ unallocated_amount of posted payments.
 *
 * Voiding («إلغاء الاسترداد») puts the drawn money back into the source payments' credit and cancels the deduction
 * charge, then applies the credit. It re-enrolls no one and restores no cancelled charge.
 */
import { eq, sql } from 'drizzle-orm';
import {
  REFUNDABLE_KINDS, cairoToday, renderableLogo, round2,
  type Lang, type RefundCandidate, type RefundChargeLine, type RefundPreview, type RefundPreviewRequest, type RefundRequest, type RefundResponse,
  type RefundClosedPlan, type RefundVoidResponse, type RefundVoucherData, type RefundVoucherLine, type RefundWithdrawal, type StoredRefundBreakdown,
  type StudentBalance,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { installments, refunds } from '../../db/tenant.schema.js';
import { nextSequence } from '../../db/sequences.js';
import { apiError } from '../../core/http/errors.js';
import { ctx, runInTx } from '../../core/tenancy/tenant-context.js';
import { notify, notifyBadges, withNotificationsSuppressed } from '../notifications/bus.js';
import { paymentRefunded, paymentRefundVoided } from '../notifications/events.js';
import { lockOpenEnrollments, withdrawStudent } from '../groups/enrollment.js';
import { monthStart } from './dates.js';
import { applyCredit, audit, cancelCharges, lockStudents, studentBalance } from './ledger.js';
import type { Actor } from './payments.js';
import { FUTURE_MONTH_NOTE, REFUND_NOTE, ensureMonthlyCharges } from './plans.js';
import { DEDUCTION_NOTE, REFUND_LINE, describeLine } from './receipt-text.js';
import { isUniqueViolation, loadCenter, one, pgArray, rows, toIso } from './sql.js';
import { cashShiftFor, recordVoidTarget } from '../../accounting/shifts.js';

/** installments.note of a charge a refund cancelled (plans.ts: a plan change or the monthly run never bills it again). */
export { REFUND_NOTE };
/** installments.note of a deduction charge cancelled with its refund. */
export const REFUND_VOID_NOTE = 'refund voided';

const ERR = {
  studentNotFound: () => apiError(404, 'student_not_found', { ar: 'هذا الطالب غير موجود', en: 'Student not found' }),
  refundNotFound: () => apiError(404, 'refund_not_found', { ar: 'عملية الاسترداد هذه غير موجودة', en: 'Refund not found' }),
  alreadyVoid: () => apiError(409, 'refund_already_void', { ar: 'تم إلغاء هذا الاسترداد من قبل', en: 'This refund is already void' }),
  notEligible: (installmentIds: number[]) => apiError(422, 'refund_charge_not_eligible', {
    ar: 'لا يمكن استرداد بعض البنود المختارة. حدّث الصفحة واختر من البنود المعروضة',
    en: 'Some of the selected charges cannot be refunded; reload and choose from the listed ones',
  }, { installmentIds }),
  exceeds: (refundable: number) => apiError(422, 'refund_exceeds_credit', {
    ar: 'المبلغ أكبر من الحد الأقصى للاسترداد', en: 'The amount is more than the most that can be refunded',
  }, { refundable }),
  amount: () => apiError(422, 'refund_amount_positive', { ar: 'أدخل مبلغًا أكبر من صفر', en: 'Enter an amount greater than zero' }),
  futureDate: () => apiError(422, 'refund_date_future', { ar: 'لا يمكن أن يكون تاريخ الاسترداد بعد اليوم', en: 'The refund date cannot be in the future' }),
  idempotency: () => apiError(409, 'idempotency_conflict', { ar: 'تم تسجيل هذه العملية من قبل لطالب آخر', en: 'Idempotency key already used for another refund' }),
  idempotencyMismatch: (fields: string[], refundNo?: string) => apiError(409, 'idempotency_mismatch', {
    ar: 'تم تسجيل هذا الاسترداد من قبل ببيانات مختلفة. افتح حساب الطالب وتأكد منه قبل تسجيله مرة أخرى',
    en: 'A refund was already recorded with this Idempotency-Key and different details; check the student account first',
  }, { fields, ...(refundNo ? { refundNo } : {}) }),
};

/* ------------------------------------------------------------------ the rule: which charges can be ticked */

/**
 * SQL mirror of isRefundCandidate (@ecms/shared) over `installments i`: live, something paid, a refundable kind, for the
 * current month or later, not a book line's charge (D5: a book comes back through its order's «إرجاع», which restocks
 * it — stock and money never disagree) — plus: not the deduction charge of a posted refund (what the center kept is not
 * refunded again; voiding that refund gives it back).
 */
const candidateSql = (today: string) => sql`i.state in ('open', 'paid') and i.paid_amount > 0
  and i.kind = any(${pgArray([...REFUNDABLE_KINDS])}::text[])
  and coalesce(i.period_month, i.due_date) >= ${monthStart(today)}::date
  and not exists (select 1 from inv_order_lines l where l.installment_id = i.id)
  and not exists (select 1 from refunds r where r.deduction_installment_id = i.id and r.state = 'posted')`;

interface ChargeRow {
  id: number;
  kind: string;
  seqNo: number;
  periodMonth: string | null;
  dueDate: string;
  groupId: number | null;
  groupName: string | null;
  note: string | null;
  /** net: amount − discount */
  amount: number;
  paidAmount: number;
  state: string;
  /** its plan is active (a monthly charge of a later month is then billed again when the month comes) */
  planActive: boolean;
  candidate: boolean;
}

/** Every charge of the student (any state), with whether it is a candidate. */
function chargesOf(tx: TenantConn, studentId: number, today: string): Promise<ChargeRow[]> {
  return rows<ChargeRow>(tx, sql`
    select i.id, i.kind, i.seq_no as "seqNo", i.period_month as "periodMonth", i.due_date as "dueDate", i.group_id as "groupId",
      g.name as "groupName", i.note, (i.amount - i.discount_amount)::float8 as amount, i.paid_amount::float8 as "paidAmount", i.state,
      coalesce(sp.state = 'active', false) as "planActive", (${candidateSql(today)}) as candidate
    from installments i
    left join groups g on g.id = i.group_id
    left join student_plans sp on sp.id = i.student_plan_id
    where i.student_id = ${studentId}
    order by i.due_date, i.id`);
}

const live = (c: ChargeRow | undefined): boolean => !!c && (c.state === 'open' || c.state === 'paid');

const line = (c: ChargeRow, amount: number): RefundChargeLine => ({
  installmentId: c.id, kind: c.kind, seqNo: c.seqNo, periodMonth: c.periodMonth, dueDate: c.dueDate, groupName: c.groupName, note: c.note,
  amount: round2(amount),
});

const sum = (xs: readonly { amount: number }[]): number => round2(xs.reduce((s, x) => s + x.amount, 0));

/* ------------------------------------------------------------------ idempotency */

/**
 * What a refund request records, normalized: a request replayed with the same Idempotency-Key must carry the same
 * fingerprint (see payments.ts paymentFingerprint). Free text (reason, notes) is not part of it.
 */
export interface RefundFingerprint {
  studentId: number;
  amount: number;
  deduction: number;
  method: string;
  /** as sent (null = "today" at the time of the request) */
  refundDate: string | null;
  reference: string | null;
  chargeIds: number[];
  deactivate: boolean;
}

export function refundFingerprint(req: RefundRequest): RefundFingerprint {
  return {
    studentId: req.studentId,
    amount: round2(req.amount),
    deduction: round2(req.deduction ?? 0),
    method: req.method,
    refundDate: req.refundDate ?? null,
    reference: req.reference?.trim() || null,
    chargeIds: [...new Set(req.chargeIds ?? [])].sort((a, b) => a - b),
    deactivate: !!req.deactivate,
  };
}

/** Fields of `req` that differ from the stored request ([] = the same request). */
export function refundFingerprintDiff(stored: Partial<RefundFingerprint>, req: RefundFingerprint): (keyof RefundFingerprint)[] {
  const out: (keyof RefundFingerprint)[] = [];
  for (const k of Object.keys(req) as (keyof RefundFingerprint)[]) {
    if (stored[k] === undefined) continue;
    const a = stored[k];
    const b = req[k];
    const same = Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => x === b[i])
      : typeof a === 'number' && typeof b === 'number' ? round2(a) === round2(b)
      : a === b;
    if (!same) out.push(k);
  }
  return out;
}

interface RefundHead {
  id: number;
  refundNo: string;
  studentId: number;
  amount: number;
  deduction: number;
  method: string;
  state: string;
  deactivated: boolean;
  deductionInstallmentId: number | null;
  breakdown: StoredRefundBreakdown;
}

const headSql = sql`select r.id, r.refund_no as "refundNo", r.student_id as "studentId", r.amount::float8 as amount,
  r.deduction_amount::float8 as deduction, r.method, r.state, r.deactivated, r.deduction_installment_id as "deductionInstallmentId", r.breakdown
  from refunds r`;

/** The response of an existing refund (an idempotent replay). */
async function refundResult(conn: TenantConn, r: RefundHead): Promise<RefundResponse> {
  return {
    refundId: r.id, refundNo: r.refundNo, amount: r.amount, deduction: r.deduction, keptAsCredit: r.breakdown.keptAsCredit,
    deactivated: r.deactivated, withdrawn: r.breakdown.withdrawn, closedPlans: r.breakdown.closedPlans ?? [],
    balance: await studentBalance(conn, r.studentId),
  };
}

/* ------------------------------------------------------------------ the core */

export type RefundMode = 'preview' | 'commit';

/** What refundCore ends with: the dry run's preview, or the recorded refund. */
export type RefundOutcome = { mode: 'preview'; preview: RefundPreview } | { mode: 'commit'; response: RefundResponse };

/**
 * The refund itself (commit) or its dry run (preview: the caller rolls the transaction back; previewRefund). `tx` must be
 * a transaction. In preview mode `req` needs only studentId / chargeIds / deactivate, and no sequence number is taken.
 */
export async function refundCore(
  tx: TenantConn, req: RefundRequest | RefundPreviewRequest, mode: RefundMode, idempotencyKey: string | null, actor: Actor,
): Promise<RefundOutcome> {
  const today = cairoToday();
  const full = req as RefundRequest;
  const refundDate = mode === 'commit' ? (full.refundDate ?? today) : today;
  if (mode === 'commit') {
    if (refundDate > today) throw ERR.futureDate();
    if (!(round2(full.amount) > 0)) throw ERR.amount();
  }
  const deactivate = !!req.deactivate;
  const studentId = req.studentId;

  // 1–2. locks: the open enrollments before the student (the engine's order), then the student
  if (deactivate) await lockOpenEnrollments(tx, studentId);
  const [locked] = await lockStudents(tx, [studentId]);
  if (!locked) throw ERR.studentNotFound();

  // 3. the same Idempotency-Key: the original refund, or 409 when the request differs
  const fingerprint = mode === 'commit' ? refundFingerprint(full) : null;
  if (fingerprint && idempotencyKey) {
    const prev = await one<RefundHead>(tx, sql`${headSql} where r.idempotency_key = ${idempotencyKey}`);
    if (prev) {
      const stored = await one<{ request: RefundFingerprint | null }>(tx, sql`
        select a.changes -> 'request' as request from audit_log a
        where a.model = 'refund' and a.record_id = ${prev.id} and a.action = 'create' order by a.id limit 1`);
      // no recorded request (never expected): compare what the refund row itself tells, never return another student's
      const recorded: Partial<RefundFingerprint> = stored?.request ?? { studentId: prev.studentId, amount: prev.amount, method: prev.method };
      const diff = refundFingerprintDiff(recorded, fingerprint);
      if (diff.length) throw ERR.idempotencyMismatch(diff, diff.includes('studentId') ? undefined : prev.refundNo);
      return { mode: 'commit', response: await refundResult(tx, prev) };
    }
  }

  // 4. a month that started since the last daily run is billed first (as when collecting); before the withdrawal,
  //    which would otherwise leave this month unbilled (only active enrollments bill)
  await ensureMonthlyCharges(tx, { studentId, asOf: today });

  // 5. snapshot
  const before = await chargesOf(tx, studentId, today);
  const creditBefore = round2((await studentBalance(tx, studentId)).credit);
  const candidates = before.filter((c) => c.candidate);
  const ticked = [...new Set(req.chargeIds ?? [])];
  const candidateIds = new Set(candidates.map((c) => c.id));
  const bad = ticked.filter((id) => !candidateIds.has(id));
  if (bad.length) throw ERR.notEligible(bad);

  // the RF number before anything is written (the withdrawal's audit carries it); a 422 below rolls it back too
  const refundNo = mode === 'commit' ? (await nextSequence(tx, 'refund'))[0]! : null;

  // 6. withdraw from all groups (the enrollments' plans close from today: prepaid charges back to credit)
  //    and the general plans (no group); a paid registration fee is never cancelled (closeEnrollmentPlans / closeGeneralPlans)
  let withdrawn: RefundWithdrawal[] = [];
  let closedPlans: RefundClosedPlan[] = [];
  let current = new Map(before.map((c) => [c.id, c]));
  const autoCancelled = new Set<number>();
  if (deactivate) {
    const w = await withdrawStudent(tx, studentId, { reason: full.reason?.trim() ?? '', refundNo });
    withdrawn = w.enrollments;
    closedPlans = w.plans;
    current = new Map((await chargesOf(tx, studentId, today)).map((c) => [c.id, c]));
    for (const c of candidates) if (!live(current.get(c.id))) autoCancelled.add(c.id);
  }

  // 7. cancel the ticked charges still live. A later month of a plan that keeps billing (still active after the
  //    withdrawal) is cancelled like the future months of migration 0002 (FUTURE_MONTH_NOTE): billed again when it
  //    comes. A refunded current month is not.
  const toCancel = candidates.filter((c) => ticked.includes(c.id) && !autoCancelled.has(c.id));
  const nextMonth = (c: ChargeRow) =>
    c.kind === 'monthly' && !!c.periodMonth && c.periodMonth > monthStart(today) && !!current.get(c.id)?.planActive;
  await cancelCharges(tx, toCancel.filter(nextMonth).map((c) => c.id), FUTURE_MONTH_NOTE);
  await cancelCharges(tx, toCancel.filter((c) => !nextMonth(c)).map((c) => c.id), REFUND_NOTE);

  // 8. released money (and any credit) pays the student's open dues first
  await applyCredit(tx, [studentId]);

  // 9. what was released and settled, and the most that can be refunded: per charge live before, what is paid on it now
  //    against before (cancelled: all of it released; still live: more paid = settled from the credit, less = freed)
  const after = new Map((await chargesOf(tx, studentId, today)).map((c) => [c.id, c]));
  const released: RefundChargeLine[] = [];
  const settled: RefundChargeLine[] = [];
  for (const c of before) {
    if (!live(c)) continue;
    const now = after.get(c.id);
    const paidNow = live(now) ? now!.paidAmount : 0;
    if (paidNow < c.paidAmount - 0.004) released.push(line(c, c.paidAmount - paidNow));
    else if (paidNow > c.paidAmount + 0.004) settled.push(line(c, paidNow - c.paidAmount));
  }
  const refundable = round2((await studentBalance(tx, studentId)).credit);
  if (round2(creditBefore + sum(released) - sum(settled)) !== refundable) {
    throw new Error(`refund breakdown does not add up for student ${studentId}: ${creditBefore} + ${sum(released)} - ${sum(settled)} != ${refundable}`);
  }

  if (mode === 'preview') {
    return {
      mode: 'preview',
      preview: {
        studentId, creditBefore, released, settled, refundable, withdrawn, closedPlans,
        candidates: candidates.map((c) => ({
          id: c.id, kind: c.kind, seqNo: c.seqNo, periodMonth: c.periodMonth, dueDate: c.dueDate, groupId: c.groupId, groupName: c.groupName,
          amount: c.amount, paidAmount: c.paidAmount, state: c.state, autoCancelled: autoCancelled.has(c.id),
        } satisfies RefundCandidate)),
      },
    };
  }

  // 10. commit
  const amount = round2(full.amount);
  const deduction = round2(full.deduction ?? 0);
  if (round2(amount + deduction) > refundable) throw ERR.exceeds(refundable);
  const keptAsCredit = round2(refundable - amount - deduction);
  const breakdown: StoredRefundBreakdown = { creditBefore, released, settled, refundable, withdrawn, closedPlans, amount, deduction, keptAsCredit };

  // «الحسابات»: cash paid out by a user with an open shift leaves its drawer (409 acc_shift_required when required)
  const sessionId = await cashShiftFor(tx, actor.userId, full.method);
  let refundId: number;
  try {
    const [r] = await tx.insert(refunds).values({
      refundNo: refundNo!, studentId, refundDate, amount, deductionAmount: deduction, method: full.method, sessionId,
      reference: full.reference?.trim() || null, reason: full.reason.trim(), notes: full.notes?.trim() || null, paidBy: actor.userId,
      deactivated: deactivate, withdrawnEnrollmentIds: withdrawn.map((w) => w.enrollmentId), breakdown, idempotencyKey,
      createdBy: actor.userId, updatedBy: actor.userId,
    }).returning({ id: refunds.id });
    refundId = r!.id;
  } catch (err) {
    if (isUniqueViolation(err) && idempotencyKey) throw ERR.idempotency();
    throw err;
  }

  const sources = await drawNewestFirst(tx, refundId, studentId, amount);

  let deductionInstallmentId: number | null = null;
  if (deduction > 0) {
    const [d] = await tx.insert(installments).values({
      studentId, kind: 'extra', seqNo: 1, dueDate: refundDate, amount: deduction, note: DEDUCTION_NOTE,
    }).returning({ id: installments.id });
    deductionInstallmentId = d!.id;
    // nothing else is open while the student has credit (step 8), and the credit left covers it (amount + deduction ≤ refundable)
    await applyCredit(tx, [studentId]);
    const paid = await one<{ state: string }>(tx, sql`select state from installments where id = ${deductionInstallmentId}`);
    if (paid?.state !== 'paid') throw new Error(`refund deduction charge ${deductionInstallmentId} was not paid from the credit`);
  }

  const balance = await studentBalance(tx, studentId);
  await tx.update(refunds).set({ deductionInstallmentId, balanceSnapshot: balance }).where(eq(refunds.id, refundId));
  await audit(tx, {
    userId: actor.userId, model: 'refund', recordId: refundId, action: 'create', ip: actor.ip,
    changes: {
      refundNo, studentId, amount, deduction, keptAsCredit, method: full.method, refundDate, deactivated: deactivate,
      released: released.map((l) => ({ installmentId: l.installmentId, amount: l.amount })),
      settled: settled.map((l) => ({ installmentId: l.installmentId, amount: l.amount })),
      withdrawn: withdrawn.map((w) => w.enrollmentId), closedPlans: closedPlans.map((p) => p.studentPlanId), sources, deductionInstallmentId,
      // what the request asked for: an Idempotency-Key replay must match it (refundFingerprintDiff)
      request: fingerprint,
    },
  });
  await notify(paymentRefunded({ refundId, refundNo: refundNo!, amount, studentId, method: full.method }, withdrawn.length, actor.userId));
  notifyBadges({ money: true });

  return { mode: 'commit', response: { refundId, refundNo: refundNo!, amount, deduction, keptAsCredit, deactivated: deactivate, withdrawn, closedPlans, balance } };
}

/**
 * Take `amount` from the student's posted payments' credit, newest payment first, in one statement (all numeric):
 * each payment gives least(its credit, what is still missing); refund_sources records it and payments.refunded_amount
 * keeps the ledger invariant. The source payments are locked first. Returns the sources (newest first).
 */
async function drawNewestFirst(tx: TenantConn, refundId: number, studentId: number, amount: number): Promise<{ paymentId: number; amount: number }[]> {
  await tx.execute(sql`
    select id from payments where student_id = ${studentId} and state = 'posted' and unallocated_amount > 0 order by id for update`);
  const drawn = await rows<{ paymentId: number; amount: number }>(tx, sql`
    with src as (
      select p.id, p.payment_date, p.unallocated_amount as avail,
        coalesce(sum(p.unallocated_amount) over (order by p.payment_date desc, p.id desc rows between unbounded preceding and 1 preceding), 0) as before
      from payments p
      where p.student_id = ${studentId} and p.state = 'posted' and p.unallocated_amount > 0
    ),
    take as (
      select id, payment_date, least(avail, ${amount}::numeric - before) as x from src where before < ${amount}::numeric
    ),
    upd as (
      update payments p set unallocated_amount = p.unallocated_amount - t.x, refunded_amount = p.refunded_amount + t.x, updated_at = now()
      from take t where p.id = t.id
      returning p.id, t.x, t.payment_date
    ),
    ins as (
      -- newest payment first in id order too (an UPDATE … RETURNING has no order of its own)
      insert into refund_sources (refund_id, payment_id, amount) select ${refundId}::int, id, x from upd order by payment_date desc, id desc
      returning payment_id, amount
    )
    select i.payment_id as "paymentId", i.amount::float8 as amount
    from ins i join upd u on u.id = i.payment_id
    order by u.payment_date desc, i.payment_id desc`);
  if (sum(drawn) !== round2(amount)) throw new Error(`refund ${refundId}: drew ${sum(drawn)} of ${amount} from the credit`);
  return drawn;
}

/* ------------------------------------------------------------------ entry points */

/** Thrown at the end of the preview's transaction: rolls back everything the dry run did, carrying its result. */
export class RefundPreviewDone extends Error {
  constructor(readonly preview: RefundPreview) {
    super('refund preview rolled back');
  }
}

/**
 * POST /api/refunds/preview: refundCore in preview mode inside a transaction that is always rolled back (the
 * cancellations, the withdrawal, audit rows, lms_queue rows, this month's billing), with notifications suppressed and
 * a short lock timeout (the dialog asks again on the next change). Must not run inside another transaction.
 */
export async function previewRefund(req: RefundPreviewRequest, actor: Actor): Promise<RefundPreview> {
  if (ctx().tx) throw new Error('previewRefund must not run inside a transaction: its dry run is rolled back');
  try {
    await withNotificationsSuppressed(() => runInTx(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '3s'`);
      const out = await refundCore(tx, req, 'preview', null, actor);
      if (out.mode !== 'preview') throw new Error('refund preview: unexpected commit');
      throw new RefundPreviewDone(out.preview);
    }));
  } catch (e) {
    if (e instanceof RefundPreviewDone) return e.preview;
    throw e;
  }
  throw new Error('refund preview: the dry run did not finish');
}

/** POST /api/refunds (inside the caller's transaction). */
export async function refundStudent(tx: TenantConn, req: RefundRequest, idempotencyKey: string | null, actor: Actor): Promise<RefundResponse> {
  const out = await refundCore(tx, req, 'commit', idempotencyKey, actor);
  if (out.mode !== 'commit') throw new Error('refund: unexpected preview');
  return out.response;
}

/**
 * POST /api/refunds/:id/void («إلغاء الاسترداد»): the money drawn goes back into each source payment's credit, the
 * deduction charge is cancelled (its money back to credit too), then the credit pays any open dues. Enrollments,
 * the student's status and the cancelled charges stay as they are.
 */
export async function voidRefund(tx: TenantConn, refundId: number, reason: string, actor: Actor): Promise<RefundVoidResponse> {
  const owner = await one<{ studentId: number }>(tx, sql`select student_id as "studentId" from refunds where id = ${refundId}`);
  if (!owner) throw ERR.refundNotFound();
  await lockStudents(tx, [owner.studentId]);
  const r = await one<RefundHead>(tx, sql`${headSql} where r.id = ${refundId} for update of r`);
  if (!r) throw ERR.refundNotFound();
  if (r.state === 'void') throw ERR.alreadyVoid();

  const restored = await rows<{ paymentId: number; amount: number }>(tx, sql`
    with s as (select payment_id, amount from refund_sources where refund_id = ${refundId}),
    u as (
      update payments p set unallocated_amount = p.unallocated_amount + s.amount, refunded_amount = p.refunded_amount - s.amount, updated_at = now()
      from s where p.id = s.payment_id and p.state = 'posted'
      returning p.id, s.amount
    )
    select id as "paymentId", amount::float8 as amount from u order by id`);
  // a payment a refund drew from cannot be voided (voidPayment: 409 payment_refunded): every source is still posted
  if (sum(restored) !== round2(r.amount)) throw new Error(`refund ${refundId}: restored ${sum(restored)} of ${r.amount}`);
  if (r.deductionInstallmentId) await cancelCharges(tx, [r.deductionInstallmentId], REFUND_VOID_NOTE);

  await tx.execute(sql`
    update refunds set state = 'void', void_reason = ${reason}, voided_by = ${actor.userId}, voided_at = now(),
      updated_at = now(), updated_by = ${actor.userId}
    where id = ${refundId}`);
  // «الحسابات»: where the void's cash comes back (the shift then open), fixed now for the posting
  await recordVoidTarget(tx, 'refund', refundId, actor.userId);
  await applyCredit(tx, [r.studentId]);
  await audit(tx, {
    userId: actor.userId, model: 'refund', recordId: refundId, action: 'void', ip: actor.ip,
    changes: { state: ['posted', 'void'], reason, restored, deductionInstallmentId: r.deductionInstallmentId },
  });
  await notify(paymentRefundVoided({ refundId, refundNo: r.refundNo, amount: r.amount, studentId: r.studentId, method: r.method }, reason, actor.userId));
  notifyBadges({ money: true });
  return { refundId, refundNo: r.refundNo, state: 'void', balance: await studentBalance(tx, r.studentId) };
}

/* ------------------------------------------------------------------ voucher */

interface VoucherHead {
  id: number;
  refundNo: string;
  refundDate: string;
  createdAt: Date;
  amount: number;
  deduction: number;
  method: string;
  reference: string | null;
  reason: string;
  notes: string | null;
  state: string;
  voidReason: string | null;
  deactivated: boolean;
  breakdown: StoredRefundBreakdown;
  balanceSnapshot: StudentBalance | null;
  studentId: number;
  code: string;
  name: string;
  phone: string | null;
  paidBy: string | null;
}

/**
 * The voucher lines from a stored breakdown (pure): + the credit, + each cancelled charge's paid money, − the dues it
 * paid first, − the deduction, − what stays credit. They add up to the refunded amount.
 */
export function voucherLines(b: StoredRefundBreakdown, lang: Lang): RefundVoucherLine[] {
  const out: RefundVoucherLine[] = [];
  if (b.creditBefore > 0) out.push({ kind: 'credit', description: REFUND_LINE.credit[lang], groupName: null, periodMonth: null, amount: b.creditBefore, sign: 1 });
  for (const l of b.released) {
    out.push({ kind: 'released', description: REFUND_LINE.released[lang](describeLine(l, lang)), groupName: l.groupName, periodMonth: l.periodMonth, amount: l.amount, sign: 1 });
  }
  for (const l of b.settled) {
    out.push({ kind: 'settled', description: REFUND_LINE.settled[lang](describeLine(l, lang)), groupName: l.groupName, periodMonth: l.periodMonth, amount: l.amount, sign: -1 });
  }
  if (b.deduction > 0) out.push({ kind: 'deduction', description: REFUND_LINE.deduction[lang], groupName: null, periodMonth: null, amount: b.deduction, sign: -1 });
  if (b.keptAsCredit > 0) out.push({ kind: 'kept', description: REFUND_LINE.kept[lang], groupName: null, periodMonth: null, amount: b.keptAsCredit, sign: -1 });
  return out;
}

/** GET /api/refunds/:id/voucher: the printable «إيصال استرداد», in the request's language. */
export async function refundVoucherData(conn: TenantConn, refundId: number, lang: Lang): Promise<RefundVoucherData> {
  const h = await one<VoucherHead>(conn, sql`
    select r.id, r.refund_no as "refundNo", r.refund_date as "refundDate", r.created_at as "createdAt", r.amount::float8 as amount,
      r.deduction_amount::float8 as deduction, r.method, r.reference, r.reason, r.notes, r.state, r.void_reason as "voidReason",
      r.deactivated, r.breakdown, r.balance_snapshot as "balanceSnapshot",
      s.id as "studentId", s.code, ${lang === 'en' ? sql`coalesce(s.name_en, s.name_ar)` : sql`s.name_ar`} as name,
      coalesce(s.phone, s.guardian_phone) as phone, u.name as "paidBy"
    from refunds r join students s on s.id = r.student_id left join users u on u.id = r.paid_by
    where r.id = ${refundId}`);
  if (!h) throw ERR.refundNotFound();
  const [center, live] = await Promise.all([loadCenter(conn), h.balanceSnapshot ? Promise.resolve(h.balanceSnapshot) : studentBalance(conn, h.studentId)]);
  return {
    center: {
      nameAr: center.nameAr, nameEn: center.nameEn, logoUrl: renderableLogo(center.logoUrl), phone: center.phone, address: center.address,
      receiptFooter: center.receiptFooter, receiptPaper: center.receiptPaper,
    },
    refund: {
      id: h.id, refundNo: h.refundNo, refundDate: h.refundDate, createdAt: toIso(h.createdAt)!, amount: h.amount, deduction: h.deduction,
      method: h.method, reference: h.reference, reason: h.reason, notes: h.notes, state: h.state, voidReason: h.voidReason, deactivated: h.deactivated,
    },
    student: { id: h.studentId, code: h.code, name: h.name, phone: h.phone },
    lines: voucherLines(h.breakdown, lang),
    balanceAfter: live,
    withdrawnGroups: (h.breakdown.withdrawn ?? []).map((w) => w.groupName),
    closedPlans: (h.breakdown.closedPlans ?? []).map((p) => (p.planName ? p.planName[lang] : p.type)),
    paidBy: h.paidBy,
  };
}
