/**
 * The sheet's write modes (AttendanceMark.mode) and the note rule, against the local tenant DB (../sessions/fixtures.ts):
 * - `ifUnmarked` («الباقون غائبون» on a sheet opened before) keeps a reception check-in, its scores and its charge, and
 *   says so in `kept`; the sheet save still marks the session taken;
 * - `checkIn` upgrades an absent mark and keeps excused / late / present (no «متأخر» → «حاضر»); scores sent with a kept
 *   excused row are refused `not_present`; the schema refuses `checkIn` with another status;
 * - `set` (the default, old clients) overwrites as before;
 * - an omitted note keeps the stored one; null clears it.
 */
import '../../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { AttendanceMark } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx } from '../../../src/core/tenancy/tenant-context.js';
import { SaveAttendanceSchema } from '../../../src/modules/attendance/attendance.controller.js';
import { checkInStudent, saveAttendance, saveStudentMarks } from '../../../src/modules/attendance/attendance.service.js';
import {
  basics, createGroup, createStudents, createTeacher, enroll, openDomainDb, sessionCharges, sessionOn, today, type Basics,
} from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();

describe.skipIf(!up)('attendance write modes', () => {
  let b: Basics;
  let teacherId: number;
  let sid: number;
  let startsAt: Date;
  let st: number[];

  beforeAll(async () => {
    b = await basics(db);
    teacherId = await createTeacher(db, 'مدرس الأوضاع');
    const g = await createGroup(db, b, { teacherId, defaultPlanId: b.perSessionPlanId });
    st = await createStudents(db, b, 8);
    await enroll(db, g, st);
    sid = (await sessionOn(db, g, today))!.id;
    const r = await db.execute(sql`select starts_at as "startsAt" from class_sessions where id = ${sid}`);
    startsAt = new Date((r.rows[0] as { startsAt: Date }).startsAt);
  });
  afterAll(() => end());

  const save = (marks: AttendanceMark[]) => withTenant(db, () => runInTx((tx) => saveAttendance(tx, sid, marks, null, 1)));
  const row = async (studentId: number) => (await db.execute(sql`
    select status, note, recitation_score as "recitationScore", check_in_at as "checkInAt"
    from attendance where session_id = ${sid} and student_id = ${studentId}`)).rows[0] as
    { status: string; note: string | null; recitationScore: number | null; checkInAt: Date | string | null } | undefined;

  it('ifUnmarked keeps a reception check-in with its scores and its charge (kept), and still marks the session taken', async () => {
    const s = st[0]!;
    const inAt = new Date(startsAt.getTime() + 2 * 60_000);
    const c = await withTenant(db, () => runInTx((tx) => checkInStudent(tx, sid, { studentId: s }, null, 1, inAt)));
    expect(c).toMatchObject({ result: 'checked_in', status: 'present', charged: 1 });
    await withTenant(db, () => runInTx((tx) => saveStudentMarks(tx, sid, s, { recitation: 7 }, null)));
    expect(await sessionCharges(db, sid, s)).toMatchObject([{ state: 'open' }]);

    // the sheet was opened before the check-in: «الباقون غائبون» sends the student as absent, ifUnmarked
    const r = await save([{ studentId: s, status: 'absent', mode: 'ifUnmarked' }, { studentId: st[1]!, status: 'absent', mode: 'ifUnmarked' }]);
    expect(r.saved).toBe(1);
    expect(r.charged).toBe(0);
    expect(r.kept).toEqual([{ studentId: s, status: 'present', note: null, checkInAt: expect.any(String) }]);
    expect(r.savedMarks).toEqual(expect.arrayContaining([expect.objectContaining({ studentId: s, recitationScore: 7 })]));
    expect(await row(s)).toMatchObject({ status: 'present', recitationScore: 7 });
    expect(await row(st[1]!)).toMatchObject({ status: 'absent' });
    expect(await sessionCharges(db, sid, s)).toMatchObject([{ state: 'open' }]);
    const sess = (await db.execute(sql`select state, attendance_taken_at as "takenAt" from class_sessions where id = ${sid}`)).rows[0];
    expect(sess).toMatchObject({ state: 'done', takenAt: expect.anything() });
  });

  it('checkIn upgrades absent, keeps excused / late / present; scores on a kept excused row are not_present', async () => {
    const [absent, excused, late, present] = [st[2]!, st[3]!, st[4]!, st[5]!];
    await save([
      { studentId: absent, status: 'absent' }, { studentId: excused, status: 'excused' },
      { studentId: late, status: 'late' }, { studentId: present, status: 'present' },
    ]);
    const r = await save([
      { studentId: absent, status: 'present', mode: 'checkIn' },
      { studentId: excused, status: 'present', mode: 'checkIn', recitation: 5 },
      { studentId: late, status: 'present', mode: 'checkIn' },
      { studentId: present, status: 'late', mode: 'checkIn' },
    ]);
    expect(r.saved).toBe(1);
    expect(r.kept.map((k) => [k.studentId, k.status])).toEqual([[excused, 'excused'], [late, 'late'], [present, 'present']].sort((a, b) => (a[0] as number) - (b[0] as number)));
    expect(r.marksRejected).toEqual([{ studentId: excused, field: 'recitation', code: 'not_present' }]);
    expect(await row(absent)).toMatchObject({ status: 'present', checkInAt: expect.anything() });
    expect(await row(excused)).toMatchObject({ status: 'excused', recitationScore: null });
    expect(await row(late)).toMatchObject({ status: 'late' });
    expect(await row(present)).toMatchObject({ status: 'present' });
    // a new student with checkIn is simply marked
    const fresh = await save([{ studentId: st[6]!, status: 'present', mode: 'checkIn' }]);
    expect(fresh).toMatchObject({ saved: 1, kept: [] });
  });

  it('set (the default) overwrites as before; checkIn needs present or late (schema)', async () => {
    const s = st[7]!;
    await save([{ studentId: s, status: 'excused' }]);
    expect((await save([{ studentId: s, status: 'present' }])).kept).toEqual([]);
    expect(await row(s)).toMatchObject({ status: 'present' });
    expect(SaveAttendanceSchema.safeParse({ marks: [{ studentId: s, status: 'absent', mode: 'checkIn' }] }).success).toBe(false);
    expect(SaveAttendanceSchema.safeParse({ marks: [{ studentId: s, status: 'late', mode: 'checkIn' }] }).success).toBe(true);
    expect(SaveAttendanceSchema.safeParse({ marks: [{ studentId: s, status: 'absent', mode: 'ifUnmarked' }] }).success).toBe(true);
    expect(SaveAttendanceSchema.safeParse({ marks: [{ studentId: s, status: 'absent', mode: 'other' }] }).success).toBe(false);
    // an omitted note stays omitted after parsing (keep), a sent null stays null (clear)
    const parsed = SaveAttendanceSchema.parse({ marks: [{ studentId: s, status: 'late' }, { studentId: 1, status: 'late', note: null }] });
    expect('note' in parsed.marks[0]!).toBe(false);
    expect(parsed.marks[1]!.note).toBeNull();
  });

  it('an omitted note keeps the stored one; null or \'\' clears it', async () => {
    const s = st[1]!;
    await save([{ studentId: s, status: 'absent', note: 'اعتذر ولي الأمر' }]);
    await save([{ studentId: s, status: 'excused' }]);
    expect(await row(s)).toMatchObject({ status: 'excused', note: 'اعتذر ولي الأمر' });
    await save([{ studentId: s, status: 'excused', note: '' }]);
    expect(await row(s)).toMatchObject({ note: null });
    await save([{ studentId: s, status: 'excused', note: 'ملاحظة' }]);
    await save([{ studentId: s, status: 'excused', note: null }]);
    expect(await row(s)).toMatchObject({ note: null });
  });
});
