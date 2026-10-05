/**
 * #26 (review round 1), hook side: closing a group, or moving its end date earlier, goes through the group
 * afterUpdate hook into billing's closeBillingAfter — the monthly charges for periods that start after the
 * group's last day are cancelled (paid parts go back to credit), earlier periods stay.
 * Monthly charges are billed up to the current month; billAhead() bills the next months as if they had started.
 * Runs against the local tenant DB (see ../sessions/fixtures.ts); skipped when it is not reachable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { studentBalance } from '../../../src/modules/billing/ledger.js';
import { ensureMonthlyCharges } from '../../../src/modules/billing/plans.js';
import { addMonths, monthStart } from '../../../src/modules/billing/dates.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { basics, createGroup, createStudents, createTeacher, engine, enroll, lostAllocations, openDomainDb, today, type Basics } from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const actor = { userId: 1, ip: null };

interface Inst {
  id: number;
  kind: string;
  periodMonth: string | null;
  dueDate: string;
  state: string;
  amount: number;
  paidAmount: number;
}

async function installmentsOf(studentId: number): Promise<Inst[]> {
  const r = await db.execute(sql`
    select id, kind, period_month as "periodMonth", due_date as "dueDate", state, amount::float8 as amount, paid_amount::float8 as "paidAmount"
    from installments where student_id = ${studentId} order by due_date, id`);
  return r.rows as unknown as Inst[];
}

/** Bill the students' months up to `months` months from now (as the daily job will when they start). */
async function billAhead(studentIds: number[], months: number): Promise<void> {
  const asOf = addMonths(monthStart(today), months);
  for (const studentId of studentIds) await withTenant(db, () => runInTx((tx) => ensureMonthlyCharges(tx, { studentId, asOf })));
}

/** Monthly charges for periods after the group's last day, and the rest. */
function split(all: Inst[], lastDay: string): { after: Inst[]; upTo: Inst[] } {
  const monthly = all.filter((i) => i.kind === 'monthly');
  return { after: monthly.filter((i) => i.periodMonth! > lastDay), upTo: monthly.filter((i) => i.periodMonth! <= lastDay) };
}

describe.skipIf(!up)('#26 group end stops billing (group hook)', () => {
  let b: Basics;
  let teacherId: number;

  beforeAll(async () => {
    b = await basics(db);
    teacherId = await createTeacher(db, 'هالة');
  });
  afterAll(() => end());

  it('moving the end date earlier cancels the months after it and refunds what was prepaid on them', async () => {
    const g = await createGroup(db, b, { teacherId, endDate: addDays(today, 150) });
    const [paidAll, payNone] = (await createStudents(db, b, 2)) as [number, number];
    await enroll(db, g, [paidAll, payNone]);
    expect(await installmentsOf(paidAll)).toHaveLength(1); // the current month only
    await billAhead([paidAll, payNone], 4);
    const before = await installmentsOf(paidAll);
    expect(before.length).toBeGreaterThanOrEqual(5);
    const total = before.reduce((s, i) => s + i.amount, 0);
    await withTenant(db, () => runInTx((tx) => collectPayment(tx, { studentId: paidAll, amount: total, method: 'cash' }, null, actor)));

    const newEnd = addDays(today, 40);
    await withTenant(db, () => engine.update('group', g, { endDate: newEnd }));

    for (const sid of [paidAll, payNone]) {
      const { after, upTo } = split(await installmentsOf(sid), newEnd);
      expect(after.length).toBeGreaterThanOrEqual(2);
      expect(upTo.length).toBeGreaterThanOrEqual(1);
      expect(after.every((i) => i.state === 'cancelled' && i.paidAmount === 0)).toBe(true);
      expect(upTo.every((i) => i.state !== 'cancelled')).toBe(true);
    }
    const refunded = split(await installmentsOf(paidAll), newEnd).after.reduce((s, i) => s + i.amount, 0);
    expect(await withTenant(db, () => studentBalance(tdb(), paidAll))).toMatchObject({ credit: refunded, totalOpen: 0 });
    expect(await lostAllocations(db, paidAll)).toBe(0);
    const open = await withTenant(db, () => studentBalance(tdb(), payNone));
    expect(open.totalOpen).toBe((await installmentsOf(payNone)).filter((i) => i.state === 'open').reduce((s, i) => s + i.amount, 0));
  });

  it('closing a group cancels the months after today; enrollments, the current month and past months stay', async () => {
    const g = await createGroup(db, b, { teacherId, startDate: addDays(today, -40), endDate: addDays(today, 120) });
    const [sid] = (await createStudents(db, b, 1)) as [number];
    const r = await withTenant(db, () => runInTx((tx) => enrollStudents(tx, g, { studentIds: [sid], startDate: addDays(today, -40) }, 1)));
    expect(r.enrolled).toEqual([sid]);
    expect(split(await installmentsOf(sid), today).after).toEqual([]); // nothing after the current month yet
    await billAhead([sid], 2);
    const before = split(await installmentsOf(sid), today);
    expect(before.upTo.length).toBeGreaterThanOrEqual(2);
    expect(before.after.length).toBeGreaterThanOrEqual(2);

    await withTenant(db, () => engine.update('group', g, { state: 'closed' }));

    const { after, upTo } = split(await installmentsOf(sid), today);
    expect(after.every((i) => i.state === 'cancelled')).toBe(true);
    expect(upTo.every((i) => i.state === 'open')).toBe(true);
    const e = await db.execute(sql`select state from enrollments where group_id = ${g}`);
    expect(e.rows).toEqual([{ state: 'active' }]);
    // no sessions are left ahead of a closed group
    const ahead = await db.execute(sql`select count(*)::int as n from class_sessions where group_id = ${g} and date >= ${today}::date and state = 'scheduled'`);
    expect(ahead.rows[0]).toEqual({ n: 0 });
  });

  it('moving the end date later cancels nothing', async () => {
    const g = await createGroup(db, b, { teacherId, endDate: addDays(today, 70) });
    const [sid] = (await createStudents(db, b, 1)) as [number];
    await enroll(db, g, [sid]);
    const before = await installmentsOf(sid);
    await withTenant(db, () => engine.update('group', g, { endDate: addDays(today, 200) }));
    expect(await installmentsOf(sid)).toEqual(before);
  });

  it('withdrawing through the generic engine closes the plan from today (prepaid months → credit)', async () => {
    const g = await createGroup(db, b, { teacherId, endDate: addDays(today, 150) });
    const [sid] = (await createStudents(db, b, 1)) as [number];
    await enroll(db, g, [sid]);
    await billAhead([sid], 2);
    const all = await installmentsOf(sid);
    await withTenant(db, () => runInTx((tx) => collectPayment(tx, { studentId: sid, amount: all.reduce((s, i) => s + i.amount, 0), method: 'cash' }, null, actor)));
    const eid = ((await db.execute(sql`select id from enrollments where group_id = ${g} and student_id = ${sid}`)).rows[0] as { id: number }).id;

    await withTenant(db, () => engine.update('enrollment', eid, { state: 'withdrawn' }));

    const after = await installmentsOf(sid);
    const future = after.filter((i) => i.dueDate >= today);
    expect(future.length).toBeGreaterThanOrEqual(2);
    expect(future.every((i) => i.state === 'cancelled' && i.paidAmount === 0)).toBe(true);
    const plan = await db.execute(sql`select state from student_plans where enrollment_id = ${eid}`);
    expect(plan.rows).toEqual([{ state: 'closed' }]);
    expect((await withTenant(db, () => studentBalance(tdb(), sid))).credit).toBe(future.reduce((s, i) => s + i.amount, 0));
    expect(await lostAllocations(db, sid)).toBe(0);
  });
});
