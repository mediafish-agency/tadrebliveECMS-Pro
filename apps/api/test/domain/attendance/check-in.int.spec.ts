/**
 * The reception's check-in (POST API.attendance.checkIn) and one student's marks (PATCH API.attendance.studentMarks),
 * against the local tenant DB (../sessions/fixtures.ts):
 * - present / late is the server's decision (startsAt + lateAfterMin), whatever the client says;
 * - the session's state and attendance_taken_at are never touched (only the sheet marks it taken);
 * - one charge per per-session plan: a re-scan is `already` and charges nothing; switchTo present ↔ late;
 * - absent is upgraded, excused kept; a non-member needs guestConfirmed (409 guest_unconfirmed), then is a free guest;
 * - outside a teacher's scope 404, a cancelled session 409, another day 409 session_not_today, an unknown student 404;
 * - the marks PATCH: scores only, never the status; not_present / out_of_range in marksRejected.
 */
import '../../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, type CheckInRequest } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx } from '../../../src/core/tenancy/tenant-context.js';
import { checkInStatus, checkInStudent, saveAttendance, saveStudentMarks } from '../../../src/modules/attendance/attendance.service.js';
import {
  basics, createGroup, createStudents, createTeacher, enroll, failure, openDomainDb, sessionCharges, sessionOn, today, type Basics,
} from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();

describe.skipIf(!up)('check-in at the reception', () => {
  let b: Basics;
  let teacherId: number;
  let otherTeacher: number;
  let group: number;
  let sid: number;
  let startsAt: Date;
  let lateAfterMin: number;
  let st: number[];
  let outsider: number;

  beforeAll(async () => {
    b = await basics(db);
    teacherId = await createTeacher(db, 'مدرس الاستقبال');
    otherTeacher = await createTeacher(db, 'مدرس آخر');
    group = await createGroup(db, b, { teacherId, defaultPlanId: b.perSessionPlanId });
    st = await createStudents(db, b, 8);
    await enroll(db, group, st);
    [outsider] = await createStudents(db, b, 1);
    sid = (await sessionOn(db, group, today))!.id;
    const r = (await db.execute(sql`
      select s.starts_at as "startsAt", coalesce((select late_after_min from center_settings where id = 1), 15) as late
      from class_sessions s where s.id = ${sid}`)).rows[0] as { startsAt: Date; late: number };
    startsAt = new Date(r.startsAt);
    lateAfterMin = r.late;
  });
  afterAll(() => end());

  const at = (minutes: number) => new Date(startsAt.getTime() + minutes * 60_000);
  const checkIn = (req: CheckInRequest, now = at(1), o: { session?: number; teacher?: number | null } = {}) =>
    withTenant(db, () => runInTx((tx) => checkInStudent(tx, o.session ?? sid, req, o.teacher ?? null, 1, now)));
  const sessionRow = async (id = sid) => (await db.execute(sql`
    select state, attendance_taken_at as "takenAt" from class_sessions where id = ${id}`)).rows[0] as { state: string; takenAt: unknown };

  it('the server decides present or late (startsAt + lateAfterMin)', () => {
    expect(checkInStatus(startsAt, 15, at(15))).toBe('present');
    expect(checkInStatus(startsAt, 15, at(15.01))).toBe('late');
    expect(checkInStatus(startsAt, 0, at(-30))).toBe('present');
  });

  it('checks in as present, then a re-scan is `already` with no second charge; the session is not marked taken', async () => {
    const s = st[0]!;
    const before = await sessionRow();
    const r = await checkIn({ studentId: s }, at(1));
    expect(r).toMatchObject({ result: 'checked_in', status: 'present', previous: null, guest: false, charged: 1, sessionId: sid, studentId: s });
    expect(r.checkInAt).toEqual(expect.any(String));
    expect(r.marks).toEqual({ studentId: s, recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null });
    const again = await checkIn({ studentId: s }, at(lateAfterMin + 5));
    expect(again).toMatchObject({ result: 'already', status: 'present', previous: 'present', charged: 0 });
    expect(await sessionCharges(db, sid, s)).toHaveLength(1);
    expect(await sessionRow()).toEqual(before);
    expect(before.takenAt).toBeNull();
  });

  it('late after lateAfterMin; switchTo turns present ↔ late (settled again, still one charge)', async () => {
    const s = st[1]!;
    expect(await checkIn({ studentId: s, switchTo: 'present' }, at(lateAfterMin + 1))).toMatchObject({ result: 'checked_in', status: 'late' });
    expect(await checkIn({ studentId: s, switchTo: 'present' })).toMatchObject({ result: 'switched', status: 'present', previous: 'late' });
    expect(await checkIn({ studentId: s, switchTo: 'present' })).toMatchObject({ result: 'already', status: 'present' });
    expect(await checkIn({ studentId: s, switchTo: 'late' })).toMatchObject({ result: 'switched', status: 'late' });
    expect((await sessionCharges(db, sid, s)).filter((c) => c.state !== 'cancelled')).toHaveLength(1);
  });

  it('upgrades an absent mark, keeps an excused one (switchTo never touches it)', async () => {
    const [absent, excused] = [st[2]!, st[3]!];
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, sid, [{ studentId: absent, status: 'absent' }, { studentId: excused, status: 'excused' }], null, 1)));
    expect(await checkIn({ studentId: absent })).toMatchObject({ result: 'checked_in', status: 'present', previous: 'absent' });
    expect(await checkIn({ studentId: excused, switchTo: 'late' })).toMatchObject({ result: 'already', status: 'excused', previous: 'excused', charged: 0 });
  });

  it('a non-member needs guestConfirmed (409 guest_unconfirmed), then is checked in as a free guest', async () => {
    expect(await failure(checkIn({ studentId: outsider! }))).toEqual({ status: 409, code: 'guest_unconfirmed' });
    expect((await db.execute(sql`select 1 from attendance where session_id = ${sid} and student_id = ${outsider!}`)).rows).toHaveLength(0);
    const r = await checkIn({ studentId: outsider!, guestConfirmed: true });
    expect(r).toMatchObject({ result: 'checked_in', guest: true, charged: 0 });
    // now on the sheet: a second scan needs no confirmation
    expect(await checkIn({ studentId: outsider! })).toMatchObject({ result: 'already', guest: true });
  });

  it('404 outside the teacher scope or for an unknown student; 409 cancelled; 409 session_not_today', async () => {
    expect(await failure(checkIn({ studentId: st[4]! }, at(1), { teacher: otherTeacher }))).toEqual({ status: 404, code: 'session_not_found' });
    expect(await checkIn({ studentId: st[4]! }, at(1), { teacher: teacherId })).toMatchObject({ result: 'checked_in' });
    expect(await failure(checkIn({ studentId: 2_000_000_000 }))).toEqual({ status: 404, code: 'student_not_found' });
    const tomorrow = (await sessionOn(db, group, addDays(today, 1)))!.id;
    expect(await failure(checkIn({ studentId: st[5]! }, at(1), { session: tomorrow }))).toEqual({ status: 409, code: 'session_not_today' });
    const g2 = await createGroup(db, b, { teacherId });
    await enroll(db, g2, [st[5]!]);
    const cancelled = (await sessionOn(db, g2, today))!.id;
    await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${cancelled}`);
    expect(await failure(checkIn({ studentId: st[5]! }, at(1), { session: cancelled }))).toEqual({ status: 409, code: 'session_cancelled' });
  });

  describe('one student\'s marks (PATCH)', () => {
    const marks = (studentId: number, body: { recitation?: number | null; homework?: number | null }, teacher: number | null = null) =>
      withTenant(db, () => runInTx((tx) => saveStudentMarks(tx, sid, studentId, body, teacher)));
    const status = async (studentId: number) =>
      ((await db.execute(sql`select status from attendance where session_id = ${sid} and student_id = ${studentId}`)).rows[0] as { status: string } | undefined)?.status;

    it('stores, keeps and clears scores; never touches the status', async () => {
      const s = st[0]!;
      const r = await marks(s, { recitation: 8, homework: 4.5 });
      expect(r).toEqual({ marksRejected: [], marks: { studentId: s, recitationScore: 8, recitationMax: 10, homeworkScore: 4.5, homeworkMax: 10 } });
      expect((await marks(s, { homework: null })).marks).toMatchObject({ recitationScore: 8, homeworkScore: null, homeworkMax: null });
      expect(await status(s)).toBe('present');
    });

    it('not_present for absent / excused / unmarked students, out_of_range over the maximum; 404 outside the scope', async () => {
      const excused = st[3]!;
      expect((await marks(excused, { recitation: 5 })).marksRejected).toEqual([{ studentId: excused, field: 'recitation', code: 'not_present' }]);
      expect(await status(excused)).toBe('excused');
      const unmarked = st[6]!;
      expect(await marks(unmarked, { recitation: 5, homework: null })).toEqual({
        marksRejected: [{ studentId: unmarked, field: 'recitation', code: 'not_present' }],
        marks: { studentId: unmarked, recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null },
      });
      expect(await status(unmarked)).toBeUndefined();
      expect((await marks(st[0]!, { recitation: 11 })).marksRejected).toEqual([{ studentId: st[0], field: 'recitation', code: 'out_of_range' }]);
      expect(await failure(marks(st[0]!, { recitation: 5 }, otherTeacher))).toEqual({ status: 404, code: 'session_not_found' });
      expect(await failure(marks(2_000_000_000, { recitation: 5 }))).toEqual({ status: 404, code: 'student_not_found' });
    });
  });
});
