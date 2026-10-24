/**
 * Attendance and money stay in step (review round 1):
 * #8 / #11 / #17  a status edit through the generic engine (attendance log form, bulk) settles the
 *                 per-session charge exactly like the sheet does;
 * #20             an attendance correction and a payment for the same student serialize on the student
 *                 row, so a payment is never left allocated to a charge that gets cancelled.
 * Runs against the local tenant DB (see ../sessions/fixtures.ts); skipped when it is not reachable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { studentBalance } from '../../../src/modules/billing/ledger.js';
import {
  basics, createGroup, createStudents, createTeacher, engine, enroll, failure, gate, lostAllocations, openDomainDb, roleUser,
  sessionCharges, sessionOn, sidePool, today, type Basics,
} from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const actor = { userId: 1, ip: null };

async function attendanceId(sessionId: number, studentId: number): Promise<number> {
  const r = await db.execute(sql`select id from attendance where session_id = ${sessionId} and student_id = ${studentId}`);
  return (r.rows[0] as { id: number }).id;
}

describe.skipIf(!up)('attendance edits settle per-session charges', () => {
  let b: Basics;
  let teacherId: number;

  beforeAll(async () => {
    b = await basics(db);
    teacherId = await createTeacher(db, 'منى');
  });
  afterAll(() => end());

  async function perSessionClass(n: number, offset: number): Promise<{ sessionId: number; students: number[] }> {
    const g = await createGroup(db, b, { teacherId, defaultPlanId: b.perSessionPlanId });
    const students = await createStudents(db, b, n);
    await enroll(db, g, students);
    return { sessionId: (await sessionOn(db, g, addDays(today, offset)))!.id, students };
  }

  it('#8/#11/#17: present → absent from the attendance log cancels the charge (refunds credit); absent → present charges', async () => {
    const { sessionId, students: [sid] } = await perSessionClass(1, 1);
    const s = sid!;
    await withTenant(db, () => runInTx((tx) => collectPayment(tx, { studentId: s, amount: 100, method: 'cash' }, null, actor)));
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, sessionId, [{ studentId: s, status: 'present' }], null, 1)));
    expect(await sessionCharges(db, sessionId, s)).toMatchObject([{ state: 'paid', paidAmount: 80 }]);
    const aid = await attendanceId(sessionId, s);
    const secretary = roleUser('secretary', 9020);

    await withTenant(db, () => engine.update('attendance', aid, { status: 'absent' }), secretary);
    expect(await sessionCharges(db, sessionId, s)).toMatchObject([{ state: 'cancelled', paidAmount: 0 }]);
    expect(await withTenant(db, () => studentBalance(tdb(), s))).toMatchObject({ credit: 100, totalOpen: 0 });
    const row = (await db.execute(sql`select charge_id as "chargeId", check_in_at as "checkInAt", marked_by as "markedBy" from attendance where id = ${aid}`)).rows[0];
    expect(row).toMatchObject({ chargeId: null, checkInAt: null, markedBy: 9020 });

    await withTenant(db, () => engine.update('attendance', aid, { status: 'late' }), roleUser('teacher', 9021, teacherId));
    expect(await sessionCharges(db, sessionId, s)).toMatchObject([{ state: 'paid', paidAmount: 80 }]);
    expect(await withTenant(db, () => studentBalance(tdb(), s))).toMatchObject({ credit: 20, totalOpen: 0 });
    const charged = (await db.execute(sql`select charge_id as "chargeId", check_in_at as "checkInAt" from attendance where id = ${aid}`)).rows[0] as { chargeId: number | null; checkInAt: unknown };
    expect(charged.chargeId).toBeTruthy();
    expect(charged.checkInAt).toBeTruthy();
    expect(await lostAllocations(db, s)).toBe(0);
  });

  it('#8/#11/#17: status edits settle every row (a bulk status edit is refused: not a bulkEdit field)', async () => {
    const { sessionId, students } = await perSessionClass(3, 2);
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, sessionId, students.map((studentId) => ({ studentId, status: 'absent' as const })), null, 1)));
    for (const s of students) expect(await sessionCharges(db, sessionId, s)).toEqual([]);
    const ids = await Promise.all(students.map((s) => attendanceId(sessionId, s)));

    const secretary = roleUser('secretary', 9020);
    expect(await failure(withTenant(db, () => engine.bulk('attendance', { action: 'update', ids, values: { status: 'present' } }), secretary)))
      .toMatchObject({ status: 422, code: 'bulk_field_not_allowed' });
    for (const s of students) expect(await sessionCharges(db, sessionId, s)).toEqual([]);
    for (const id of ids) await withTenant(db, () => engine.update('attendance', id, { status: 'present' }), secretary);
    for (const s of students) expect(await sessionCharges(db, sessionId, s)).toMatchObject([{ state: 'open', paidAmount: 0, residual: 80 }]);

    // a note-only edit does not touch money
    await withTenant(db, () => engine.update('attendance', ids[0]!, { note: 'تأخر ربع ساعة' }));
    expect(await sessionCharges(db, sessionId, students[0]!)).toMatchObject([{ state: 'open' }]);
  });

  it('#8: a cancelled session takes no attendance edits (same as the sheet)', async () => {
    const { sessionId, students: [sid] } = await perSessionClass(1, 3);
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, sessionId, [{ studentId: sid!, status: 'absent' }], null, 1)));
    await withTenant(db, () => engine.update('session', sessionId, { state: 'cancelled' }));
    const aid = await attendanceId(sessionId, sid!);
    const r = await failure(withTenant(db, () => engine.update('attendance', aid, { status: 'present' })));
    expect(r).toMatchObject({ status: 409, code: 'session_cancelled' });
    expect(await sessionCharges(db, sessionId, sid!)).toEqual([]);
  });

  it('#20: a correction racing a payment waits for it, then refunds it to credit (no allocation left on a cancelled charge)', async () => {
    const { sessionId, students: [sid] } = await perSessionClass(1, 4);
    const s = sid!;
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, sessionId, [{ studentId: s, status: 'present' }], null, 1)));
    expect(await sessionCharges(db, sessionId, s)).toMatchObject([{ state: 'open', residual: 80 }]);

    // T2 runs on its own connection so we can see when it is blocked
    const side = sidePool();
    try {
      const posted = gate();
      const commit = gate();
      // T1: the payment allocates 80 to the session charge and holds its transaction open
      const t1 = withTenant(db, () => runInTx(async (tx) => {
        const p = await collectPayment(tx, { studentId: s, amount: 80, method: 'cash' }, null, actor);
        posted.open();
        await commit.wait;
        return p;
      }));
      await posted.wait;
      // T2: the teacher re-marks the student absent
      const t2 = withTenant(side.db, () => runInTx((tx) => saveAttendance(tx, sessionId, [{ studentId: s, status: 'absent' }], null, 1)));
      await side.blockedOrDone(t2);
      commit.open();
      const payment = await t1;
      await t2;

      expect(await sessionCharges(db, sessionId, s)).toMatchObject([{ state: 'cancelled', paidAmount: 0 }]);
      expect(await lostAllocations(db, s)).toBe(0);
      const p = (await db.execute(sql`select unallocated_amount::float8 as u from payments where id = ${payment.paymentId}`)).rows[0];
      expect(p).toEqual({ u: 80 });
      expect(await withTenant(db, () => studentBalance(tdb(), s))).toMatchObject({ credit: 80, totalOpen: 0 });
    } finally {
      await side.end();
    }
  });
});
