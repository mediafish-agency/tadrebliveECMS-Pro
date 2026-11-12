/**
 * «تعديل الخطة»: change an active monthly student plan's terms in place — the monthly price and the discount (type,
 * value, reason, note) — from the current month (owner decision 2026-11-12). Instead of a second plan (which kept the
 * month at the old price, or billed it twice) or a refund (which locks the month for the enrollment for good).
 *
 * The price itself changes only with student-plan:update (the accountant, the admin, the owner); the discount with the
 * permissions of «تعيين خطة», which can set one too. Under the student lock, in one transaction:
 *  1. The targets: the enrollment's live monthly charges (open or paid) of the current month and later, whatever plan
 *     of the enrollment billed them (a month a mid-month «تعيين خطة» kept on the closed plan included); a plan without
 *     an enrollment: its own charges.
 *  2. Each target gets the new price — prorated when it is the first month of the plan that billed it and that plan's
 *     template prorates its first month (exactly as the generator billed it) — and the new discount on that
 *     (discountFor). repriceCharge: money paid beyond the new net goes back to credit, a charge now worth more reopens.
 *  3. The plan's snapshot takes the new terms (later months — the daily run — bill them), and `terms_from` records the
 *     month they apply from when the plan started earlier: a start-date re-plan then keeps the earlier months' amounts,
 *     and a reactivation keeps an edited price.
 *  4. Credit is spent on the student's open dues (applyCredit), the change is audited on the plan.
 * The accounting follows by itself (the installments trigger queues the student; the sync posts the difference on the
 * day of the change), so does the LMS (its trigger re-queues a month whose settledness flipped). Payments and
 * receipts are never touched: money only moves between a payment's allocations and its credit.
 *
 * The preview is this very code in a transaction that is always rolled back (like the refund preview), so its numbers
 * are the commit's.
 */
import { sql } from 'drizzle-orm';
import { cairoToday, round2, type PlanEditCharge, type PlanEditRequest, type PlanEditResult, type PlanEditTerms } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { ctx, runInTx } from '../../core/tenancy/tenant-context.js';
import { notifyBadges, withNotificationsSuppressed } from '../notifications/bus.js';
import { discountFor, prorateFirstMonth, type DiscountType } from './billing.logic.js';
import { monthStart } from './dates.js';
import { applyCredit, audit, lockStudents, repriceCharge, studentBalance } from './ledger.js';
import { one, pgArray, rows } from './sql.js';

const MSG = {
  notFound: { ar: 'خطة الطالب هذه غير موجودة', en: 'Student plan not found' },
  notActive: { ar: 'يمكن تعديل الخطة السارية فقط', en: 'Only the active plan can be edited' },
  notMonthly: {
    ar: 'تعديل الخطة متاح للخطط الشهرية. لتغيير خطة أخرى استخدم «تعيين خطة»',
    en: 'Only monthly plans can be edited; use «Assign plan» to change another plan',
  },
  enrollmentNotActive: { ar: 'اشتراك الطالب في هذه المجموعة غير ساري', en: 'The student’s enrollment in this group is not active' },
  fixedOverAmount: { ar: 'قيمة الخصم أكبر من سعر الشهر', en: 'The discount is more than the monthly price' },
  priceForbidden: {
    ar: 'تغيير سعر الشهر متاح للمحاسب ومدير المركز والمالك. يمكنك تعديل الخصم فقط',
    en: 'Only the accountant, an administrator or the owner can change the monthly price; you can change the discount',
  },
  doubleMonth: {
    ar: 'على هذا الاشتراك مستحقان للشهر نفسه، فلا يمكن تعديل الخطة الآن. تواصل مع الدعم الفني لتصحيح المستحقات',
    en: 'This enrollment has two charges for the same month, so the plan cannot be edited now; contact support to correct the dues',
  },
};

interface PlanRow extends PlanEditTerms {
  id: number;
  startDate: string;
  studentId: number;
  enrollmentId: number | null;
  state: string;
  type: string;
  enrollmentState: string | null;
}

interface ChargeRow {
  id: number;
  periodMonth: string;
  groupName: string | null;
  amount: number;
  discountAmount: number;
  paidAmount: number;
  residual: number;
  state: string;
  /** the plan that billed it: its start, whether its template prorates the first month; the group's schedule */
  planStart: string | null;
  prorate: boolean | null;
  schedule: { day: number }[] | null;
}

const terms = (p: PlanEditTerms): PlanEditTerms => ({
  amount: p.amount, discountType: p.discountType, discountValue: p.discountValue, discountReason: p.discountReason, discountNote: p.discountNote,
});

/** The new terms, normalised (no discount → value 0) and checked against the price. */
function normalise(req: PlanEditRequest): PlanEditTerms {
  const discountType = req.discountType;
  const discountValue = discountType === 'none' ? 0 : round2(req.discountValue);
  const amount = round2(req.amount);
  if (discountType === 'fixed' && discountValue > amount) {
    throw apiError(422, 'plan_edit_discount', MSG.fixedOverAmount, { field: 'discountValue' });
  }
  return {
    amount, discountType, discountValue,
    discountReason: discountType === 'none' ? null : (req.discountReason ?? null),
    discountNote: req.discountNote?.trim() ? req.discountNote.trim() : null,
  };
}

/**
 * The gross a monthly charge takes under the new price: the new price, prorated like the generator does when the charge
 * is the first month of the plan that billed it and that plan's template prorates the first month. From dates only, so
 * editing twice never compounds.
 */
export function repricedAmount(
  charge: { periodMonth: string; planStart: string | null; prorate: boolean | null; schedule?: { day: number }[] | null },
  newPrice: number,
): number {
  if (charge.prorate && charge.planStart && monthStart(charge.planStart) === charge.periodMonth) {
    return prorateFirstMonth(round2(newPrice), charge.planStart, (charge.schedule ?? []).map((s) => s.day));
  }
  return round2(newPrice);
}

const settled = (c: { state: string; residual: number }): boolean => (c.state === 'open' || c.state === 'paid') && c.residual <= 0;

/** «تعديل الخطة» (commit, or the preview's dry run). `tx` is the caller's transaction. */
async function editCore(
  tx: TenantConn, studentPlanId: number, req: PlanEditRequest, userId: number | null, canChangePrice: boolean,
): Promise<PlanEditResult> {
  const owner = await one<{ studentId: number }>(tx, sql`select student_id as "studentId" from student_plans where id = ${studentPlanId}`);
  if (!owner) throw apiError(404, 'student_plan_not_found', MSG.notFound);
  // the student first, like every money movement; then the plan row
  await lockStudents(tx, [owner.studentId]);
  const p = await one<PlanRow>(tx, sql`
    select sp.id, sp.student_id as "studentId", sp.enrollment_id as "enrollmentId", sp.state, sp.type,
      sp.amount::float8 as amount, sp.discount_type as "discountType", sp.discount_value::float8 as "discountValue",
      sp.discount_reason as "discountReason", sp.discount_note as "discountNote", sp.start_date as "startDate",
      (select e.state from enrollments e where e.id = sp.enrollment_id) as "enrollmentState"
    from student_plans sp where sp.id = ${studentPlanId} for update of sp`);
  if (!p) throw apiError(404, 'student_plan_not_found', MSG.notFound);
  if (p.state !== 'active') throw apiError(422, 'plan_edit_not_active', MSG.notActive);
  if (p.type !== 'monthly') throw apiError(422, 'plan_edit_not_monthly', MSG.notMonthly);
  if (p.enrollmentId !== null && p.enrollmentState !== 'active') throw apiError(422, 'plan_edit_enrollment_not_active', MSG.enrollmentNotActive);

  const before = terms(p);
  const after = normalise(req);
  if (after.amount !== before.amount && !canChangePrice) throw apiError(403, 'plan_edit_price_forbidden', MSG.priceForbidden);
  const from = monthStart(cairoToday());
  const owns = p.enrollmentId !== null ? sql`i.enrollment_id = ${p.enrollmentId}` : sql`i.student_plan_id = ${p.id}`;
  const targets = await rows<ChargeRow>(tx, sql`
    select i.id, i.period_month as "periodMonth", g.name as "groupName", i.amount::float8 as amount,
      i.discount_amount::float8 as "discountAmount", i.paid_amount::float8 as "paidAmount", i.residual::float8 as residual, i.state,
      sp.start_date as "planStart", pp.prorate_first_month as prorate, eg.schedule
    from installments i
    left join groups g on g.id = i.group_id
    left join student_plans sp on sp.id = i.student_plan_id
    left join payment_plans pp on pp.id = sp.plan_id
    left join enrollments e on e.id = i.enrollment_id
    left join groups eg on eg.id = e.group_id
    where i.student_id = ${p.studentId} and ${owns} and i.kind = 'monthly' and i.state in ('open', 'paid')
      and i.period_month >= ${from}::date
    order by i.period_month, i.id
    for update of i`);

  // two live charges for one month of one enrollment (left by the group-move bug): re-pricing both would keep the double
  const months = targets.map((c) => c.periodMonth);
  if (new Set(months).size !== months.length) throw apiError(409, 'plan_edit_double_month', MSG.doubleMonth);

  const creditBefore = (await studentBalance(tx, p.studentId)).credit;
  let released = 0;
  const changed: ChargeRow[] = [];
  for (const c of targets) {
    const amount = repricedAmount(c, after.amount);
    const discountAmount = discountFor(amount, { type: after.discountType as DiscountType, value: after.discountValue });
    if (amount === c.amount && discountAmount === c.discountAmount) continue;
    released = round2(released + await repriceCharge(tx, c, { amount, discountAmount }));
    changed.push(c);
  }

  // the terms apply from this month: recorded when the plan billed earlier months on other terms
  const termsChanged = after.amount !== before.amount || after.discountType !== before.discountType || after.discountValue !== before.discountValue;
  const termsFrom = termsChanged && monthStart(p.startDate) < from ? from : null;
  await tx.execute(sql`
    update student_plans set amount = ${after.amount}, discount_type = ${after.discountType}, discount_value = ${after.discountValue},
      discount_reason = ${after.discountReason}, discount_note = ${after.discountNote},
      ${termsFrom ? sql`terms_from = ${termsFrom}::date,` : sql``} updated_at = now(), updated_by = ${userId}
    where id = ${p.id}`);
  await applyCredit(tx, [p.studentId]);

  const now = changed.length ? await rows<ChargeRow>(tx, sql`
    select i.id, i.amount::float8 as amount, i.discount_amount::float8 as "discountAmount", i.paid_amount::float8 as "paidAmount",
      i.residual::float8 as residual, i.state
    from installments i where i.id = any(${pgArray(changed.map((c) => c.id))}::int[])`) : [];
  const byId = new Map(now.map((r) => [r.id, r]));
  const charges: PlanEditCharge[] = changed.map((c) => {
    const a = byId.get(c.id)!;
    return {
      installmentId: c.id, periodMonth: c.periodMonth, groupName: c.groupName,
      before: { amount: c.amount, discountAmount: c.discountAmount, paidAmount: c.paidAmount, residual: c.residual, state: c.state },
      after: { amount: a.amount, discountAmount: a.discountAmount, paidAmount: a.paidAmount, residual: a.residual, state: a.state },
    };
  });
  const lms = {
    settled: charges.filter((c) => !settled(c.before) && settled(c.after)).map((c) => c.periodMonth),
    unsettled: charges.filter((c) => settled(c.before) && !settled(c.after)).map((c) => c.periodMonth),
  };

  const diff = (k: keyof PlanEditTerms) => (before[k] !== after[k] ? { [k]: [before[k], after[k]] } : {});
  await audit(tx, {
    userId, model: 'student-plan', recordId: p.id, action: 'update',
    changes: {
      reason: [null, 'plan edited'],
      ...diff('amount'), ...diff('discountType'), ...diff('discountValue'), ...diff('discountReason'), ...diff('discountNote'),
      ...(charges.length ? {
        repriced: [null, charges.map((c) => `${c.installmentId}:${c.periodMonth}:${c.before.amount}-${c.before.discountAmount}→${c.after.amount}-${c.after.discountAmount}`)],
      } : {}),
      ...(released > 0 ? { creditReleased: [null, released] } : {}),
    },
  });
  if (charges.length) notifyBadges({ money: true });

  const balance = await studentBalance(tx, p.studentId);
  return {
    studentPlanId: p.id, studentId: p.studentId, before, after, charges, released,
    creditBefore, creditAfter: balance.credit, lms, balance,
  };
}

/** POST /api/student-plans/:id/edit (inside the caller's transaction). */
export function editStudentPlan(
  tx: TenantConn, studentPlanId: number, req: PlanEditRequest, userId: number | null, canChangePrice: boolean,
): Promise<PlanEditResult> {
  return editCore(tx, studentPlanId, req, userId, canChangePrice);
}

class PlanEditPreviewDone extends Error {
  constructor(readonly result: PlanEditResult) {
    super('plan edit preview');
  }
}

/**
 * POST /api/student-plans/:id/edit/preview: editCore in a transaction that is always rolled back (the re-priced
 * charges, the snapshot, the audit row, the queues), notifications suppressed, a short lock timeout. Must not run
 * inside another transaction.
 */
export async function previewPlanEdit(
  studentPlanId: number, req: PlanEditRequest, userId: number | null, canChangePrice: boolean,
): Promise<PlanEditResult> {
  if (ctx().tx) throw new Error('previewPlanEdit must not run inside a transaction: its dry run is rolled back');
  try {
    await withNotificationsSuppressed(() => runInTx(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '3s'`);
      throw new PlanEditPreviewDone(await editCore(tx, studentPlanId, req, userId, canChangePrice));
    }));
  } catch (e) {
    if (e instanceof PlanEditPreviewDone) return e.result;
    throw e;
  }
  throw new Error('plan edit preview: the dry run did not finish');
}
