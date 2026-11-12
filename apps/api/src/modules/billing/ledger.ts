/**
 * Money movements inside the business transaction: allocations, credit, cancellations, balances.
 * Every function is batched (unnest arrays) so a whole attendance sheet costs a handful of round trips.
 */
import { sql } from 'drizzle-orm';
import { round2, type StudentBalance } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { distributeCredit, type CreditAllocation, type OpenItem } from './billing.logic.js';
import { one, pgArray, rows } from './sql.js';

/** Serialize all money operations of these students (SELECT … FOR UPDATE, stable order = no deadlocks). */
export async function lockStudents(tx: TenantConn, studentIds: readonly number[]): Promise<number[]> {
  if (!studentIds.length) return [];
  const r = await rows<{ id: number }>(tx, sql`
    select id from students where id = any(${pgArray([...new Set(studentIds)])}::int[]) order by id for update`);
  return r.map((x) => x.id);
}

/** Open installments with something left to pay, oldest due first. */
export async function openItems(tx: TenantConn, studentIds: readonly number[], enrollmentId?: number | null): Promise<(OpenItem & { studentId: number })[]> {
  if (!studentIds.length) return [];
  return rows(tx, sql`
    select id, student_id as "studentId", due_date as "dueDate", residual::float8 as residual
    from installments
    where student_id = any(${pgArray(studentIds)}::int[]) and state = 'open' and residual > 0
      ${enrollmentId ? sql`and enrollment_id = ${enrollmentId}` : sql``}
    order by due_date, id`);
}

/**
 * Record allocations and bump installments.paid_amount (state → paid when fully covered). Only open charges.
 * `consumeCredit`: the money comes from existing payments' unallocated_amount (credit) and is deducted there.
 */
export async function postAllocations(tx: TenantConn, allocs: readonly CreditAllocation[], consumeCredit: boolean): Promise<void> {
  if (!allocs.length) return;
  const p = pgArray(allocs.map((a) => a.paymentId));
  const i = pgArray(allocs.map((a) => a.installmentId));
  // callers allocate to openItems() rows under the student lock; money is never posted on a closed charge
  const notOpen = await one<{ id: number }>(tx, sql`select id from installments where id = any(${i}::int[]) and state <> 'open' limit 1`);
  if (notOpen) throw new Error(`allocation to installment ${notOpen.id}, which is not open`);
  const a = pgArray(allocs.map((x) => x.amount));
  await tx.execute(sql`
    with v as (select * from unnest(${p}::int[], ${i}::int[], ${a}::numeric[]) as u(payment_id, installment_id, amount)),
    ins as (
      insert into payment_allocations (payment_id, installment_id, amount)
      select payment_id, installment_id, sum(amount) from v group by payment_id, installment_id
      on conflict (payment_id, installment_id) do update set amount = payment_allocations.amount + excluded.amount
      returning 1
    ),
    inst as (
      update installments t set paid_amount = t.paid_amount + s.amount,
        state = case when t.amount - t.discount_amount - (t.paid_amount + s.amount) <= 0 then 'paid' else t.state end
      from (select installment_id, sum(amount) as amount from v group by installment_id) s
      where t.id = s.installment_id
      returning 1
    )
    update payments p set unallocated_amount = p.unallocated_amount - s.amount, updated_at = now()
    from (select payment_id, sum(amount) as amount from v group by payment_id) s
    where p.id = s.payment_id and ${consumeCredit}::boolean`);
}

/**
 * Spend the students' existing credit (posted payments with unallocated_amount > 0, oldest first)
 * on their open installments (oldest due first). Returns the number of allocations made.
 */
export async function applyCredit(tx: TenantConn, studentIds: readonly number[]): Promise<number> {
  const ids = [...new Set(studentIds)];
  if (!ids.length) return 0;
  await lockStudents(tx, ids);
  const credits = await rows<{ id: number; studentId: number; amount: number }>(tx, sql`
    select id, student_id as "studentId", unallocated_amount::float8 as amount
    from payments where student_id = any(${pgArray(ids)}::int[]) and state = 'posted' and unallocated_amount > 0
    order by payment_date, id`);
  if (!credits.length) return 0;
  const withCredit = [...new Set(credits.map((c) => c.studentId))];
  const open = await openItems(tx, withCredit);
  const allocs: CreditAllocation[] = [];
  for (const sid of withCredit) {
    allocs.push(...distributeCredit(
      credits.filter((c) => c.studentId === sid).map((c) => ({ paymentId: c.id, amount: c.amount })),
      open.filter((o) => o.studentId === sid),
    ));
  }
  await postAllocations(tx, allocs, true);
  return allocs.length;
}

/**
 * Cancel charges: their allocations go back to the payments as credit, paid_amount resets, state → cancelled.
 * Returns the affected student ids (callers usually re-apply credit for them).
 */
export async function cancelCharges(tx: TenantConn, installmentIds: readonly number[], note?: string): Promise<number[]> {
  if (!installmentIds.length) return [];
  const ids = pgArray(installmentIds);
  const r = await rows<{ studentId: number }>(tx, sql`
    with a as (
      delete from payment_allocations pa where pa.installment_id = any(${ids}::int[]) returning pa.payment_id, pa.amount
    ),
    p as (
      update payments p set unallocated_amount = p.unallocated_amount + s.amount, updated_at = now()
      from (select payment_id, sum(amount) as amount from a group by payment_id) s
      where p.id = s.payment_id and p.state = 'posted'
      returning 1
    )
    update installments set paid_amount = 0, state = 'cancelled', note = coalesce(${note ?? null}, note)
    where id = any(${ids}::int[])
    returning student_id as "studentId"`);
  return [...new Set(r.map((x) => x.studentId))];
}

/**
 * Lower a live charge's paid amount to `keep` (≥ 0): the money allocated beyond it goes back to its payments as credit,
 * the latest payment's allocation first; the receipts never change. The charge's state is the caller's (it changes the
 * amounts in the same step). The caller holds the student lock. Returns the amount released.
 */
/**
 * Give a live charge a new amount / discount (and, optionally, due date and sequence number). Money paid beyond the new
 * net goes back to credit (reducePaid: the latest payments' allocations first); a charge that is now worth more than
 * what was paid on it reopens. The caller holds the student lock and applies credit afterwards. Returns what went back
 * to credit.
 */
export async function repriceCharge(
  tx: TenantConn, c: { id: number; paidAmount: number },
  v: { amount: number; discountAmount: number; dueDate?: string; seqNo?: number },
): Promise<number> {
  const net = round2(v.amount - v.discountAmount);
  const released = c.paidAmount > net ? await reducePaid(tx, c.id, Math.max(0, net)) : 0;
  const paid = Math.min(c.paidAmount, Math.max(0, net));
  await tx.execute(sql`
    update installments set amount = ${v.amount}, discount_amount = ${v.discountAmount},
      ${v.dueDate !== undefined ? sql`due_date = ${v.dueDate}::date,` : sql``}
      ${v.seqNo !== undefined ? sql`seq_no = ${v.seqNo},` : sql``}
      state = ${round2(net - paid) <= 0 ? 'paid' : 'open'}
    where id = ${c.id}`);
  return released;
}

export async function reducePaid(tx: TenantConn, installmentId: number, keep: number): Promise<number> {
  const allocs = await rows<{ paymentId: number; amount: number }>(tx, sql`
    select pa.payment_id as "paymentId", pa.amount::float8 as amount
    from payment_allocations pa join payments p on p.id = pa.payment_id
    where pa.installment_id = ${installmentId}
    order by p.payment_date desc, p.id desc`);
  let surplus = round2(allocs.reduce((s, a) => s + a.amount, 0) - Math.max(0, keep));
  if (surplus <= 0) return 0;
  const cuts: { paymentId: number; take: number; all: boolean }[] = [];
  for (const a of allocs) {
    if (surplus <= 0) break;
    const take = round2(Math.min(a.amount, surplus));
    cuts.push({ paymentId: a.paymentId, take, all: take >= a.amount });
    surplus = round2(surplus - take);
  }
  const released = round2(cuts.reduce((s, c) => s + c.take, 0));
  const full = cuts.filter((c) => c.all).map((c) => c.paymentId);
  const part = cuts.filter((c) => !c.all);
  if (full.length) {
    await tx.execute(sql`delete from payment_allocations where installment_id = ${installmentId} and payment_id = any(${pgArray(full)}::int[])`);
  }
  for (const c of part) {
    await tx.execute(sql`update payment_allocations set amount = amount - ${c.take} where installment_id = ${installmentId} and payment_id = ${c.paymentId}`);
  }
  await tx.execute(sql`
    update payments p set unallocated_amount = p.unallocated_amount + v.take, updated_at = now()
    from unnest(${pgArray(cuts.map((c) => c.paymentId))}::int[], ${pgArray(cuts.map((c) => c.take))}::numeric[]) as v(payment_id, take)
    where p.id = v.payment_id and p.state = 'posted'`);
  await tx.execute(sql`update installments set paid_amount = paid_amount - ${released} where id = ${installmentId}`);
  return released;
}

/** Balance figures for one student (student_balances view + credit). Uses the DB's Cairo current_date. */
export async function studentBalance(conn: TenantConn, studentId: number): Promise<StudentBalance> {
  const r = await one<StudentBalance>(conn, sql`
    select coalesce(b.due_now, 0)::float8 as "dueNow", coalesce(b.overdue, 0)::float8 as overdue,
      coalesce(b.total_open, 0)::float8 as "totalOpen", b.next_due as "nextDue",
      (select coalesce(sum(p.unallocated_amount), 0)::float8 from payments p where p.student_id = ${studentId} and p.state = 'posted') as credit
    from (select 1) x left join student_balances b on b.student_id = ${studentId}`);
  return r ?? { dueNow: 0, overdue: 0, totalOpen: 0, nextDue: null, credit: 0 };
}

export async function audit(
  tx: TenantConn,
  entry: { userId: number | null; model: string; recordId: number; action: string; changes?: Record<string, unknown>; ip?: string | null },
): Promise<void> {
  await tx.execute(sql`
    insert into audit_log (user_id, model, record_id, action, changes, ip)
    values (${entry.userId}, ${entry.model}, ${entry.recordId}, ${entry.action}, ${JSON.stringify(entry.changes ?? {})}::jsonb, ${entry.ip ?? null})`);
}
