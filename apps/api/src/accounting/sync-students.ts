/**
 * syncStudents (docs/ACCOUNTING.md §3.1, §4): bring the ledger in line with the students' charges — a diff, not an event
 * log. Per charge, what the ledger recognised (acc_charge_state) against what the charge says now:
 *   target accrued = amount − discount when the charge is live (open / paid) and due (due_date ≤ asOf), else 0;
 *   target applied = Σ its allocations when it is accrued, else 0;
 *   Δaccrued: Dr 1105 AR / Cr its revenue (or back);   Δapplied: Dr 2103 student credit / Cr 1105 AR (or back).
 * The state moves in the same transaction as the entries, under the student's row lock (FOR UPDATE; SKIP LOCKED in the
 * flusher, which never waits: a student another transaction holds stays queued). So a second sync of an unchanged
 * student posts nothing, and two syncs of one student never post the same difference twice.
 * Dates: a charge is recognised on the later of its due date and its creation date (never after asOf); everything else
 * (an application, a release, a reversal) on asOf — except in backfill mode, where a charge's first application is
 * dated per allocation on the later of its recognition and its payment's date. Moved past the lock date (post.ts).
 * `on` (an offline operation): asOf stays today, because it says what is due; what the operation did takes its day: a charge due by then is
 * recognised then at the latest, and an application or a reversal is dated then, never before the charge it touches was recognised.
 */
import { sql } from 'drizzle-orm';
import { REVENUE_KEY_BY_KIND, round2, type AccKey } from '@ecms/shared';
import type { TenantConn } from '../db/types.js';
import { pgArray, rows } from '../modules/billing/sql.js';
import { acct, postEntry, type Line, type PostingContext } from './post.js';

export type SyncMode = 'live' | 'backfill';

interface ChargeRow {
  id: number;
  studentId: number;
  exists: boolean;
  kind: string | null;
  live: boolean;
  dueDate: string | null;
  createdOn: string | null;
  net: number;
  groupId: number | null;
  teacherId: number | null;
  alloc: number;
  book: boolean;
  /** state (null = never recognised) */
  accrued: number | null;
  applied: number | null;
  revenueAccountId: number | null;
  accruedOn: string | null;
  stGroupId: number | null;
  stTeacherId: number | null;
}

const maxDate = (...ds: (string | null | undefined)[]): string => ds.filter((d): d is string => !!d).sort().at(-1)!;
const minDate = (a: string, b: string): string => (a < b ? a : b);

/** The revenue account of a charge (a book line's `extra` charge earns 4104). */
export function revenueAccount(pc: PostingContext, kind: string | null, book: boolean): number {
  if (book) return acct(pc, 'rev_books');
  const key: AccKey = (kind && REVENUE_KEY_BY_KIND[kind]) || 'rev_other';
  return acct(pc, key);
}

/**
 * Sync these students. `skipLocked`: leave out the students another transaction holds (the flusher); returns the ids
 * synced. `asOf`: the operation's Cairo day.
 */
export async function syncStudents(
  tx: TenantConn, pc: PostingContext, studentIds: readonly number[],
  opts: { asOf: string; on?: string; mode: SyncMode; skipLocked?: boolean; createdBy?: number | null; /** false: a dry run that is rolled back takes no lock */ lock?: boolean },
): Promise<number[]> {
  const ids = [...new Set(studentIds)].sort((a, b) => a - b);
  if (!ids.length) return [];
  const locked = (await rows<{ id: number }>(tx, sql`
    select id from students where id = any(${pgArray(ids)}::int[]) order by id
    ${opts.lock === false ? sql`` : sql`for update`} ${opts.skipLocked ? sql`skip locked` : sql``}`)).map((r) => r.id);
  // a student deleted since it was queued has no charges left (installments restrict the delete): nothing to post, done
  const existing = new Set((await rows<{ id: number }>(tx, sql`select id from students where id = any(${pgArray(ids)}::int[])`)).map((r) => r.id));
  const done = [...locked, ...ids.filter((id) => !existing.has(id))];
  if (!locked.length) return done;
  const asOf = opts.asOf;
  const charges = await rows<ChargeRow>(tx, sql`
    select i.id, i.student_id as "studentId", true as exists, i.kind, i.state in ('open', 'paid') as live, i.due_date as "dueDate",
      (i.created_at at time zone 'Africa/Cairo')::date::text as "createdOn", (i.amount - i.discount_amount)::float8 as net,
      i.group_id as "groupId", g.teacher_id as "teacherId",
      coalesce((select sum(pa.amount) from payment_allocations pa where pa.installment_id = i.id), 0)::float8 as alloc,
      exists (select 1 from inv_order_lines l where l.installment_id = i.id) as book,
      st.accrued::float8 as accrued, st.applied::float8 as applied, st.revenue_account_id as "revenueAccountId", st.accrued_on::text as "accruedOn",
      st.group_id as "stGroupId", st.teacher_id as "stTeacherId"
    from installments i
    left join acc_charge_state st on st.installment_id = i.id
    left join groups g on g.id = i.group_id
    where i.student_id = any(${pgArray(locked)}::int[])
      and (st.installment_id is not null or (i.state in ('open', 'paid') and i.due_date <= ${asOf}::date))
    union all
    select st.installment_id, st.student_id, false, null, false, null, null, 0, null, null, 0, false,
      st.accrued::float8, st.applied::float8, st.revenue_account_id, st.accrued_on::text, st.group_id, st.teacher_id
    from acc_charge_state st
    where st.student_id = any(${pgArray(locked)}::int[]) and not exists (select 1 from installments i where i.id = st.installment_id)
    order by 2, 1`);

  // backfill dating: the allocations (with their payment's date) of the charges applied for the first time
  const firstApplied = opts.mode === 'backfill' ? charges.filter((c) => !(c.applied ?? 0) && c.alloc > 0).map((c) => c.id) : [];
  const allocDates = new Map<number, { amount: number; paidOn: string }[]>();
  if (firstApplied.length) {
    const a = await rows<{ installmentId: number; amount: number; paidOn: string }>(tx, sql`
      select pa.installment_id as "installmentId", pa.amount::float8 as amount, p.payment_date::text as "paidOn"
      from payment_allocations pa join payments p on p.id = pa.payment_id
      where pa.installment_id = any(${pgArray(firstApplied)}::int[]) order by p.payment_date, pa.id`);
    for (const x of a) allocDates.set(x.installmentId, [...(allocDates.get(x.installmentId) ?? []), x]);
  }

  const ar = acct(pc, 'students_ar');
  const credit = acct(pc, 'student_credit');
  /** lines per (student, date) */
  const byDay = new Map<string, { studentId: number; date: string; lines: Line[]; accrual: boolean; applied: boolean }>();
  const add = (studentId: number, date: string, l: Line[], what: 'accrual' | 'applied') => {
    const k = `${studentId}|${date}`;
    const cur = byDay.get(k) ?? { studentId, date, lines: [], accrual: false, applied: false };
    cur.lines.push(...l);
    cur[what] = true;
    byDay.set(k, cur);
  };
  const states: { id: number; studentId: number; accrued: number; applied: number; revenue: number; groupId: number | null; teacherId: number | null; accruedOn: string | null }[] = [];

  for (const c of charges) {
    const accrued = c.accrued ?? 0;
    const applied = c.applied ?? 0;
    const due = c.exists && c.live && !!c.dueDate && c.dueDate <= asOf;
    const targetAccrued = due ? round2(Math.max(0, c.net)) : 0;
    const targetApplied = targetAccrued > 0 ? round2(Math.min(c.alloc, targetAccrued)) : 0;
    const revenue = c.revenueAccountId ?? revenueAccount(pc, c.kind, c.book);
    const groupId = c.revenueAccountId ? c.stGroupId : c.groupId;
    const teacherId = c.revenueAccountId ? c.stTeacherId : c.teacherId;
    const party = { type: 'student' as const, id: c.studentId };
    const dims = { party, groupId, teacherId };
    const dAcc = round2(targetAccrued - accrued);
    const dApp = round2(targetApplied - applied);
    if (dAcc === 0 && dApp === 0 && c.revenueAccountId) continue;

    // when it is first recognised: the later of its due date and its creation, never after asOf
    // made by the offline operation being applied, so today: it belongs to the operation's day
    const madeOn = opts.on && c.dueDate && c.dueDate <= opts.on && c.createdOn ? minDate(c.createdOn, opts.on) : c.createdOn;
    const recognisedOn = accrued > 0 && c.accruedOn ? c.accruedOn : minDate(maxDate(c.dueDate, madeOn), asOf);
    const dated = opts.on ? maxDate(opts.on, recognisedOn) : asOf;
    if (dAcc !== 0) {
      const date = dAcc > 0 && accrued === 0 ? recognisedOn : dated;
      add(c.studentId, date, [{ account: ar, amount: dAcc, ...dims }, { account: revenue, amount: -dAcc, ...dims }], 'accrual');
    }
    if (dApp !== 0) {
      const pieces = dApp > 0 && applied === 0 && opts.mode === 'backfill' ? allocDates.get(c.id) : undefined;
      if (pieces?.length && round2(pieces.reduce((s, p) => s + p.amount, 0)) === dApp) {
        for (const p of pieces) {
          add(c.studentId, minDate(maxDate(recognisedOn, p.paidOn), asOf),
            [{ account: credit, amount: p.amount, party }, { account: ar, amount: -p.amount, ...dims }], 'applied');
        }
      } else {
        add(c.studentId, dated, [{ account: credit, amount: dApp, party }, { account: ar, amount: -dApp, ...dims }], 'applied');
      }
    }
    states.push({
      id: c.id, studentId: c.studentId, accrued: targetAccrued, applied: targetApplied, revenue, groupId, teacherId,
      accruedOn: targetAccrued > 0 ? (accrued > 0 && c.accruedOn ? c.accruedOn : recognisedOn) : null,
    });
  }

  for (const d of [...byDay.values()].sort((a, b) => a.studentId - b.studentId || a.date.localeCompare(b.date))) {
    const memo = d.accrual && d.applied ? 'تسوية حساب الطالب' : d.accrual ? 'استحقاق مستحقات الطالب' : 'سداد مستحقات من رصيد الطالب';
    await postEntry(tx, pc, {
      date: d.date, kind: 'sync', source: { type: 'student', id: d.studentId, purpose: 'sync' }, memo, createdBy: opts.createdBy ?? null,
      lines: d.lines, dating: 'clamp',
    });
  }
  if (states.length) {
    await tx.execute(sql`
      insert into acc_charge_state (installment_id, student_id, accrued, applied, revenue_account_id, group_id, teacher_id, accrued_on, updated_at)
      select * , now() from unnest(${pgArray(states.map((s) => s.id))}::int[], ${pgArray(states.map((s) => s.studentId))}::int[],
        ${pgArray(states.map((s) => s.accrued))}::numeric[], ${pgArray(states.map((s) => s.applied))}::numeric[],
        ${pgArray(states.map((s) => s.revenue))}::int[], ${pgArray(states.map((s) => s.groupId))}::int[],
        ${pgArray(states.map((s) => s.teacherId))}::int[], ${pgArray(states.map((s) => s.accruedOn))}::date[])
      on conflict (installment_id) do update set accrued = excluded.accrued, applied = excluded.applied,
        revenue_account_id = excluded.revenue_account_id, group_id = excluded.group_id, teacher_id = excluded.teacher_id,
        accrued_on = excluded.accrued_on, updated_at = now()`);
  }
  return done;
}

/** The students whose charges fell due and are not recognised yet (the daily pass queues them). */
export async function studentsDue(conn: TenantConn, asOf: string, limit = 100_000): Promise<number[]> {
  return (await rows<{ id: number }>(conn, sql`
    select distinct i.student_id as id from installments i
    left join acc_charge_state st on st.installment_id = i.id
    where i.state in ('open', 'paid') and i.due_date <= ${asOf}::date
      and coalesce(st.accrued, 0) <> greatest(i.amount - i.discount_amount, 0)
    limit ${limit}`)).map((r) => r.id);
}
