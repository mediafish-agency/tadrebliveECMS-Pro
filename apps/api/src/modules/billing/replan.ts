/**
 * An active enrollment's start date changed («من»: a single edit, an import or the list's «تعديل جماعي»): its dues are
 * re-planned from the new start with the same plan and discount (owner decision 2026-10-24).
 *
 * The rule (S = the new start, M = its month):
 *  1. Months before M are not owed: every live monthly charge of the enrollment for a month before M (any of its
 *     plans) is cancelled (note START_MOVED_NOTE); what was paid on it becomes credit (رصيد), like a withdrawal.
 *  2. A month this rule cancelled earlier (START_MOVED_NOTE) that is again inside the enrollment is restored (reopened),
 *     unless the student is billed for that month in the group by another charge — so moving the date back and forth
 *     never loses or doubles a month.
 *  3. Months before the first month the enrollment was ever billed from (the start of its earliest plan) are added —
 *     up to the current month, with that plan's amount, due day and discount — unless the student is already billed
 *     for the month in this group, a refund took it back for this enrollment, or that plan has the month cancelled for
 *     another reason. Months after that start are never added here: they follow the enrollment's own history (a plan
 *     change, a withdrawal and reactivation) and the daily job.
 *  4. An enrollment with a single plan (the usual case: the plan it was created with) is rebuilt like a fresh plan
 *     from S: the first month and the old first month get the amount and due date a plan starting on S gives them
 *     (first-month proration, due date not before S) — what was paid beyond the new amount becomes credit (latest
 *     payments first); the registration fee / course charges move their due dates with the start (unless they were
 *     edited by hand); the plan starts on S. An enrollment with plan history keeps its plans' amounts; its active
 *     plan starts on S when it started earlier (the daily job never bills a month before S).
 *  5. Credit is then spent on the student's open charges, oldest due first (applyCredit, as after a withdrawal).
 * Paid money is never lost: payments and receipts are untouched, money only moves between a payment's allocations
 * and its credit. Not active, no active plan, or the date unchanged: the date only (the caller checks `changed`).
 * Locks: the caller (the engine) holds the enrollment row; the student is locked next — the order of every enrollment
 * edit (lockOpenEnrollments).
 */
import { sql } from 'drizzle-orm';
import { cairoToday } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { installments } from '../../db/tenant.schema.js';
import { generateInstallments, monthlyRunEnd, type DiscountType, type PlanType, type PlannedInstallment } from './billing.logic.js';
import { minDate, monthStart } from './dates.js';
import { applyCredit, audit, cancelCharges, lockStudents, repriceCharge } from './ledger.js';
import { REFUND_NOTE } from './plans.js';
import { loadCenter, one, pgArray, rows } from './sql.js';

/**
 * installments.note of a monthly charge cancelled because the enrollment's start moved after its month: restored when
 * the start moves back (rule 2). Stored marker — keep it byte-identical.
 */
export const START_MOVED_NOTE = 'start date changed';

interface EnrollmentRow {
  id: number;
  studentId: number;
  groupId: number;
  state: string;
  startDate: string;
  endDate: string | null;
  groupEndDate: string | null;
  groupClosed: boolean;
  schedule: { day: number }[] | null;
}

interface PlanRow {
  id: number;
  state: string;
  type: PlanType;
  amount: number;
  installmentsCount: number;
  intervalMonths: number;
  dueDay: number;
  registrationFee: number;
  startDate: string;
  endDate: string | null;
  discountType: DiscountType;
  discountValue: number;
  prorateFirstMonth: boolean | null;
  /** «تعديل الخطة»: the month the plan's current terms apply from (null: since its start) */
  termsFrom: string | null;
}

interface ChargeRow {
  id: number;
  studentPlanId: number | null;
  kind: string;
  seqNo: number;
  periodMonth: string | null;
  dueDate: string;
  amount: number;
  discountAmount: number;
  paidAmount: number;
  state: string;
  note: string | null;
}

/** What a re-plan did (audited on the active plan; returned for tests). */
export interface ReplanResult {
  studentPlanId: number;
  /** the active plan's start: [before, after] (equal when it keeps its start: plan history, an earlier date) */
  startDate: [string, string];
  cancelledMonths: string[];
  restoredMonths: string[];
  addedMonths: string[];
  /** charges whose amount / discount / due date changed: [id, period or kind] */
  adjusted: string[];
}

const months = (cs: readonly { periodMonth: string | null }[]): string[] => cs.map((c) => c.periodMonth!).sort();

/** The charges a plan with these terms gives when it starts on `startDate` (registration fee included). */
function planned(p: PlanRow, e: EnrollmentRow, startDate: string, endDate: string | null, academicYearEnd: string | null, asOf: string): PlannedInstallment[] {
  return generateInstallments(
    {
      type: p.type, amount: p.amount, installmentsCount: p.installmentsCount, intervalMonths: p.intervalMonths, dueDay: p.dueDay,
      registrationFee: p.registrationFee, prorateFirstMonth: !!p.prorateFirstMonth,
    },
    {
      startDate, endDate, enrollmentEndDate: e.endDate, groupEndDate: e.groupEndDate, academicYearEnd,
      discount: { type: p.discountType, value: p.discountValue }, scheduleDays: (e.schedule ?? []).map((s) => s.day), asOf,
    },
  );
}

const key = (c: { kind: string; seqNo: number; periodMonth: string | null }): string => (c.kind === 'monthly' ? `m:${c.periodMonth}` : `${c.kind}:${c.seqNo}`);

/**
 * Re-plan an active enrollment's dues from its (new) start date. Call after the enrollment row's start_date was
 * updated, in the same transaction, with the enrollment row locked. Returns null when nothing is billed (not active,
 * no active plan) or nothing changed.
 */
export async function replanEnrollmentFromStart(tx: TenantConn, enrollmentId: number, userId: number | null): Promise<ReplanResult | null> {
  const e = await one<EnrollmentRow>(tx, sql`
    select e.id, e.student_id as "studentId", e.group_id as "groupId", e.state, e.start_date as "startDate", e.end_date as "endDate",
      g.end_date as "groupEndDate", (g.state = 'closed' or not g.active) as "groupClosed", g.schedule
    from enrollments e join groups g on g.id = e.group_id where e.id = ${enrollmentId}`);
  if (!e || e.state !== 'active') return null;
  await lockStudents(tx, [e.studentId]);
  const plans = await rows<PlanRow>(tx, sql`
    select sp.id, sp.state, sp.type, sp.amount::float8 as amount, sp.installments_count as "installmentsCount", sp.interval_months as "intervalMonths",
      sp.due_day as "dueDay", sp.registration_fee::float8 as "registrationFee", sp.start_date as "startDate", sp.end_date as "endDate",
      sp.discount_type as "discountType", sp.discount_value::float8 as "discountValue", pp.prorate_first_month as "prorateFirstMonth",
      sp.terms_from as "termsFrom"
    from student_plans sp left join payment_plans pp on pp.id = sp.plan_id
    where sp.enrollment_id = ${e.id} and sp.state in ('active', 'closed')
    order by sp.start_date, sp.id`);
  const active = plans.find((p) => p.state === 'active');
  if (!active) return null;

  const S = e.startDate;
  const M = monthStart(S);
  const today = cairoToday();
  const current = monthStart(today);
  const first = plans[0]!;
  const firstMonth = monthStart(first.startDate);
  // a plan whose terms were edited («تعديل الخطة») billed its earlier months on other terms: it is plan history, so its
  // months keep their amounts (rule 4 would rebuild them with the edited terms)
  const single = plans.length === 1 && !first.termsFrom;
  const { academicYearEnd } = await loadCenter(tx);
  const result: ReplanResult = {
    studentPlanId: active.id, startDate: [active.startDate, single || active.startDate < S ? S : active.startDate],
    cancelledMonths: [], restoredMonths: [], addedMonths: [], adjusted: [],
  };
  // a single plan is rebuilt as a fresh plan from S (rule 4): its run keeps its end unless that end is before S
  const runEnd = (p: PlanRow): string | null => (p.endDate && p.endDate >= S ? p.endDate
    : p.type === 'monthly' ? monthlyRunEnd({ startDate: S, endDate: null, enrollmentEndDate: e.endDate, groupEndDate: e.groupEndDate, academicYearEnd }) : null);
  const fresh = single ? new Map(planned(active, e, S, runEnd(active), academicYearEnd, today).map((r) => [key(r), r])) : null;

  // 1. months before the new start are not owed (paid parts → credit)
  const before = await rows<{ id: number; periodMonth: string }>(tx, sql`
    select id, period_month as "periodMonth" from installments
    where enrollment_id = ${e.id} and kind = 'monthly' and state in ('open', 'paid') and period_month < ${M}::date
    order by id for update`);
  if (before.length) {
    await cancelCharges(tx, before.map((b) => b.id), START_MOVED_NOTE);
    result.cancelledMonths = months(before);
  }

  // a month the student is billed for in this group, or for this enrollment in any group (moved), by a live charge,
  // or a refund took back from this enrollment
  const taken = async (period: string): Promise<boolean> => !!(await one<{ id: number }>(tx, sql`
    select id from installments
    where student_id = ${e.studentId} and kind = 'monthly' and period_month = ${period}::date
      and ((group_id = ${e.groupId} and state <> 'cancelled')
        or (enrollment_id = ${e.id} and (state <> 'cancelled' or note = ${REFUND_NOTE})))
    limit 1`));
  // the last month a restored / added charge may bill (a closed group bills nothing more: only rule 1 applies)
  const lastMonth = minDate([current, ...[e.endDate, e.groupEndDate].filter((d): d is string => !!d).map(monthStart)]);

  if (!e.groupClosed) {
    // 2. restore what an earlier move cancelled
    const restorable = await rows<ChargeRow>(tx, sql`
      select i.id, i.student_plan_id as "studentPlanId", i.kind, i.seq_no as "seqNo", i.period_month as "periodMonth", i.due_date as "dueDate",
        i.amount::float8 as amount, i.discount_amount::float8 as "discountAmount", i.paid_amount::float8 as "paidAmount", i.state, i.note
      from installments i
      where i.enrollment_id = ${e.id} and i.kind = 'monthly' and i.state = 'cancelled' and i.note = ${START_MOVED_NOTE}
        and i.period_month >= ${M}::date and i.period_month <= ${lastMonth}::date
        and i.paid_amount = 0 and not exists (select 1 from payment_allocations pa where pa.installment_id = i.id)
      order by i.period_month, i.id for update of i`);
    for (const c of restorable) {
      if (await taken(c.periodMonth!)) continue;
      // a single plan's month gets the values of the fresh run; another plan's month comes back as it was
      const v = c.studentPlanId === active.id ? fresh?.get(key(c)) : undefined;
      if (single && !v) continue; // outside the rebuilt run (a guard: the bounds above match it)
      await tx.execute(sql`
        update installments set state = 'open', note = null, group_id = ${e.groupId}
          ${v ? sql`, amount = ${v.amount}, discount_amount = ${v.discountAmount}, due_date = ${v.dueDate}::date, seq_no = ${v.seqNo}` : sql``}
        where id = ${c.id}`);
      result.restoredMonths.push(c.periodMonth!);
    }

    // 3. months before the enrollment was ever billed (with its earliest plan's terms)
    if (first.type === 'monthly' && M < firstMonth) {
      const own = await rows<{ periodMonth: string }>(tx, sql`
        select period_month as "periodMonth" from installments where student_plan_id = ${first.id} and kind = 'monthly'`);
      const has = new Set(own.map((o) => o.periodMonth));
      const add = planned(first, e, S, runEnd(first), academicYearEnd, today)
        .filter((r) => r.kind === 'monthly' && r.periodMonth! < firstMonth && r.periodMonth! <= lastMonth && !has.has(r.periodMonth!));
      const rowsToAdd: (typeof installments.$inferInsert)[] = [];
      for (const r of add) {
        if (await taken(r.periodMonth!)) continue;
        rowsToAdd.push({
          studentPlanId: first.id, studentId: e.studentId, enrollmentId: e.id, groupId: e.groupId, kind: 'monthly',
          seqNo: r.seqNo, periodMonth: r.periodMonth, dueDate: r.dueDate, amount: r.amount, discountAmount: r.discountAmount,
        });
      }
      if (rowsToAdd.length) {
        const added = await tx.insert(installments).values(rowsToAdd).onConflictDoNothing().returning({ periodMonth: installments.periodMonth });
        result.addedMonths = months(added);
      }
    }
  }

  if (single && fresh) {
    // 4. the single plan as a fresh plan from S: the first month(s) and the start-dated charges
    const old = new Map(planned(active, e, active.startDate, active.endDate, academicYearEnd, today).map((r) => [key(r), r]));
    const live = await rows<ChargeRow>(tx, sql`
      select id, student_plan_id as "studentPlanId", kind, seq_no as "seqNo", period_month as "periodMonth", due_date as "dueDate",
        amount::float8 as amount, discount_amount::float8 as "discountAmount", paid_amount::float8 as "paidAmount", state, note
      from installments
      where student_plan_id = ${active.id} and state in ('open', 'paid') and kind in ('monthly', 'registration', 'full', 'installment')
      order by id for update`);
    const boundary = new Set([M, monthStart(active.startDate)]);
    for (const c of live) {
      const v = fresh.get(key(c));
      if (!v) continue;
      if (c.kind === 'monthly') {
        if (!boundary.has(c.periodMonth!)) {
          if (c.seqNo !== v.seqNo) await tx.execute(sql`update installments set seq_no = ${v.seqNo} where id = ${c.id}`);
          continue;
        }
        if (c.amount === v.amount && c.discountAmount === v.discountAmount && c.dueDate === v.dueDate) {
          if (c.seqNo !== v.seqNo) await tx.execute(sql`update installments set seq_no = ${v.seqNo} where id = ${c.id}`);
          continue;
        }
        await adjustCharge(tx, c, v);
        result.adjusted.push(c.periodMonth!);
      } else {
        // registration / course charges follow the start, unless their due date was edited by hand (amounts never change)
        const was = old.get(key(c));
        if (!was || was.dueDate !== c.dueDate || c.dueDate === v.dueDate) continue;
        await tx.execute(sql`update installments set due_date = ${v.dueDate}::date where id = ${c.id}`);
        result.adjusted.push(c.kind);
      }
    }
    await tx.execute(sql`
      update student_plans set start_date = ${S}::date, end_date = ${runEnd(active)}, updated_at = now(), updated_by = ${userId}
      where id = ${active.id}`);
  } else if (active.startDate < S) {
    // plan history: the active plan never bills a month before S (the daily job bills its run from its start)
    await tx.execute(sql`update student_plans set start_date = ${S}::date, updated_at = now(), updated_by = ${userId} where id = ${active.id}`);
  }

  const moved = result.cancelledMonths.length + result.restoredMonths.length + result.addedMonths.length + result.adjusted.length;
  const restarted = result.startDate[0] !== result.startDate[1];
  if (!moved && !restarted) return null;
  // 5. released money and credit pay the open charges, oldest due first
  if (moved) await applyCredit(tx, [e.studentId]);
  // the trail on the student's plan ({field: [old, new]} like every audit entry)
  const list = (k: keyof ReplanResult, v: string[]) => (v.length ? { [k]: [null, v] } : {});
  await audit(tx, {
    userId, model: 'student-plan', recordId: active.id, action: 'update',
    changes: {
      reason: [null, 'enrollment start date changed'],
      enrollmentId: [null, e.id],
      enrollmentStartDate: [null, S],
      ...(restarted ? { startDate: result.startDate } : {}),
      ...list('cancelledMonths', result.cancelledMonths),
      ...list('restoredMonths', result.restoredMonths),
      ...list('addedMonths', result.addedMonths),
      ...list('adjusted', result.adjusted),
    },
  });
  return result;
}

/** A charge of the rebuilt run gets the fresh run's amount / discount / due date / sequence (repriceCharge). */
async function adjustCharge(tx: TenantConn, c: ChargeRow, v: PlannedInstallment): Promise<void> {
  await repriceCharge(tx, c, { amount: v.amount, discountAmount: v.discountAmount, dueDate: v.dueDate, seqNo: v.seqNo });
}
