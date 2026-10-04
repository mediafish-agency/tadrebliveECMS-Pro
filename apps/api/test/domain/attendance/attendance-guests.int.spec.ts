/**
 * Round 4 — a student from another group on the attendance sheet (a FREE make-up visit):
 * - GET /api/sessions/:id/guest-check: member / inactive_member / not_member, one case per warning code, errors,
 *   and a teacher-limited user never seeing another teacher's group names;
 * - the sheet's `session.parallel` (same teacher or room at the same time), filtered by scope;
 * - PUT /api/sessions/:id/attendance: an unconfirmed new guest is refused (409 guest_unconfirmed), a confirmed one is
 *   saved and never charged (per-session plans included), a sheet that already holds a guest re-saves as before.
 * Runs against the local tenant DB (see ../sessions/fixtures.ts); skipped when it is not reachable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, type GuestCheckResponse } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { subjects } from '../../../src/db/tenant.schema.js';
import { AttendanceController } from '../../../src/modules/attendance/attendance.controller.js';
import { attendanceSheet, saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { guestCheck } from '../../../src/modules/attendance/guests.js';
import { generateSessions } from '../../../src/modules/groups/sessions.js';
import {
  RUN, basics, createGroup, createStudents, createTeacher, engine, enroll, failure, openDomainDb, roleUser, sessionCharges, sessionOn, today,
  type Basics,
} from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const day1 = addDays(today, 1);
const at = (start: string, end: string) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start, end }));
const controller = new AttendanceController();

describe.skipIf(!up)('attendance guests (another group\'s student)', () => {
  let b: Basics;
  let otherGradeId: number;
  let otherSubjectId: number;

  beforeAll(async () => {
    b = await basics(db);
    const g = await db.execute(sql`select id from grades where short_ar = 'تانية ثانوي' limit 1`);
    otherGradeId = (g.rows[0] as { id: number }).id;
    const [s] = await db.insert(subjects).values({ nameAr: `مادة تانية ${RUN}`, code: `S2${RUN}` }).returning({ id: subjects.id });
    otherSubjectId = s!.id;
  });
  afterAll(() => end());

  /** A group with its own fresh teacher (no room unless given), daily at 16:00–18:00 unless `schedule` says otherwise. */
  async function group(v: Record<string, unknown> = {}): Promise<{ id: number; teacherId: number; name: string }> {
    const teacherId = (v['teacherId'] as number | undefined) ?? (await createTeacher(db, 'مدرس'));
    const id = await createGroup(db, b, { teacherId, ...v });
    const r = await db.execute(sql`select name from groups where id = ${id}`);
    return { id, teacherId, name: (r.rows[0] as { name: string }).name };
  }
  async function room(): Promise<number> {
    const r = await db.execute(sql`insert into rooms (name) values (${`قاعة ${RUN} ${Math.random().toString(36).slice(2, 7)}`}) returning id`);
    return (r.rows[0] as { id: number }).id;
  }
  const sessionId = async (groupId: number, date = day1, start = '16:00') => (await sessionOn(db, groupId, date, start))!.id;
  const check = (sid: number, q: { studentId?: number; code?: string }, teacherId: number | null = null) =>
    withTenant(db, () => guestCheck(tdb(), sid, q, teacherId, 'ar'));
  const save = (sid: number, marks: { studentId: number; status: 'present' | 'absent' | 'late' }[], confirmed: number[] = []) =>
    withTenant(db, () => runInTx((tx) => saveAttendance(tx, sid, marks, null, 1, confirmed)));
  const enrollmentId = async (studentId: number, groupId: number) =>
    ((await db.execute(sql`select id from enrollments where student_id = ${studentId} and group_id = ${groupId}`)).rows[0] as { id: number }).id;

  describe('guest-check', () => {
    it('a member: memberState member, no warnings (the client just marks them)', async () => {
      const g = await group();
      const [s] = await createStudents(db, b, 1);
      await enroll(db, g.id, [s!]);
      const r = await check(await sessionId(g.id), { studentId: s! });
      expect(r).toMatchObject({ memberState: 'member', warnings: [], conflicts: [], parallelSessions: [], groups: [] });
      expect(r.student).toMatchObject({ id: s!, nameAr: expect.stringContaining(RUN) });
      expect(JSON.stringify(r)).not.toMatch(/balance|due|amount/i);
    });

    it('not_enrolled: a student in no group, same grade → that warning only', async () => {
      const g = await group();
      const [s] = await createStudents(db, b, 1);
      const r = await check(await sessionId(g.id), { studentId: s! });
      expect(r).toMatchObject({ memberState: 'not_member', enrollmentState: null, warnings: ['not_enrolled'], groups: [], conflicts: [], markedElsewhere: [], parallelSessions: [] });
    });

    it('finds the student by code (scan text: Arabic-Indic digits, any case, spaces)', async () => {
      const g = await group();
      const [s] = await createStudents(db, b, 1);
      const code = ((await db.execute(sql`select code from students where id = ${s!}`)).rows[0] as { code: string }).code;
      const scanned = ` ${code.toLowerCase().replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!)} `;
      const r = await check(await sessionId(g.id), { code: scanned });
      expect(r.student.id).toBe(s!);
      expect(r.warnings).toContain('not_enrolled');
    });

    it('time_conflict via a session of the student\'s own group (same subject and grade: no other_* warning)', async () => {
      const g = await group();
      const own = await group();
      const [s] = await createStudents(db, b, 1);
      await enroll(db, own.id, [s!]);
      const r = await check(await sessionId(g.id), { studentId: s! });
      expect(r.warnings).toEqual(['not_enrolled', 'time_conflict']);
      expect(r.conflicts).toEqual([expect.objectContaining({
        source: 'session', sessionId: await sessionId(own.id), groupId: own.id, groupName: own.name, hidden: false,
        date: day1, startTime: '16:00', endTime: '18:00',
      })]);
      expect(r.groups).toEqual([expect.objectContaining({ groupId: own.id, sameSubject: true, sameGrade: true, hidden: false })]);
    });

    it('no time_conflict for back-to-back times, nor for a cancelled session of the own group', async () => {
      const g = await group();
      const later = await group({ schedule: at('18:00', '20:00') });
      const same = await group();
      const [s] = await createStudents(db, b, 1);
      await enroll(db, later.id, [s!]);
      await enroll(db, same.id, [s!]);
      await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${await sessionId(same.id)}`);
      const r = await check(await sessionId(g.id), { studentId: s! });
      expect(r.warnings).toEqual(['not_enrolled']);
      expect(r.conflicts).toEqual([]);
    });

    it('time_conflict via a weekly schedule slot on a date whose sessions are not generated yet', async () => {
      const far = addDays(today, 60); // beyond the 28-day horizon: no session of either group there
      const g = await group();
      const own = await group();
      const [s] = await createStudents(db, b, 1);
      await enroll(db, own.id, [s!]);
      expect(await sessionOn(db, own.id, far)).toBeUndefined();
      await withTenant(db, () => runInTx((tx) => generateSessions(tx, g.id, { from: far, to: far })));
      const target = await sessionId(g.id, far);

      const r = await check(target, { studentId: s! });
      expect(r.warnings).toEqual(['not_enrolled', 'time_conflict']);
      expect(r.conflicts).toEqual([expect.objectContaining({
        source: 'schedule', sessionId: null, groupId: own.id, groupName: own.name, date: far, startTime: '16:00', endTime: '18:00',
      })]);

      // once the own group's session on that date exists and is cancelled, the slot no longer conflicts
      await withTenant(db, () => runInTx((tx) => generateSessions(tx, own.id, { from: far, to: far })));
      await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${await sessionId(own.id, far)}`);
      expect((await check(target, { studentId: s! })).conflicts).toEqual([]);
    });

    it('other_subject: none of the student\'s groups teaches this subject', async () => {
      const g = await group();
      const own = await group({ subjectId: otherSubjectId, schedule: at('10:00', '12:00') });
      const [s] = await createStudents(db, b, 1);
      await enroll(db, own.id, [s!]);
      const r = await check(await sessionId(g.id), { studentId: s! });
      expect(r.warnings).toEqual(['not_enrolled', 'other_subject']);
      expect(r.groups).toEqual([expect.objectContaining({ groupId: own.id, sameSubject: false, sameGrade: true })]);
    });

    it('other_grade: the student\'s groups are of another grade (and, with no group, the student\'s own grade)', async () => {
      const g = await group();
      const own = await group({ gradeId: otherGradeId, schedule: at('10:00', '12:00') });
      const [s, loner] = await createStudents(db, b, 2);
      await enroll(db, own.id, [s!]);
      const r = await check(await sessionId(g.id), { studentId: s! });
      expect(r.warnings).toEqual(['not_enrolled', 'other_grade']);
      expect(r.groups).toEqual([expect.objectContaining({ groupId: own.id, sameSubject: true, sameGrade: false })]);

      await db.execute(sql`update students set grade_id = ${otherGradeId} where id = ${loner!}`);
      expect((await check(await sessionId(g.id), { studentId: loner! })).warnings).toEqual(['not_enrolled', 'other_grade']);
    });

    it('already_marked_elsewhere: present in an overlapping session the same day (absent there does not count)', async () => {
      const g = await group();
      const k = await group();
      const [s, t] = await createStudents(db, b, 2);
      // both visited group k as guests at the same time: s present, t absent
      await save(await sessionId(k.id), [{ studentId: s!, status: 'present' }, { studentId: t!, status: 'absent' }], [s!, t!]);
      const r = await check(await sessionId(g.id), { studentId: s! });
      expect(r.warnings).toEqual(['not_enrolled', 'already_marked_elsewhere']);
      expect(r.markedElsewhere).toEqual([expect.objectContaining({ sessionId: await sessionId(k.id), groupName: k.name, status: 'present' })]);
      expect((await check(await sessionId(g.id), { studentId: t! })).warnings).toEqual(['not_enrolled']);
    });

    it('inactive_member: enrolled in this group but paused', async () => {
      const g = await group();
      const [s] = await createStudents(db, b, 1);
      await enroll(db, g.id, [s!]);
      const eid = await enrollmentId(s!, g.id);
      await withTenant(db, () => engine.update('enrollment', eid, { state: 'suspended' }));
      const r = await check(await sessionId(g.id), { studentId: s! });
      expect(r).toMatchObject({ memberState: 'inactive_member', enrollmentState: 'suspended', warnings: ['inactive_member'] });
    });

    it('parallel_session via the same teacher, and via the same room (sheet header too)', async () => {
      const r1 = await room();
      const g = await group({ roomId: r1 });
      const sameTeacher = await group({ teacherId: g.teacherId });
      const sameRoom = await group({ roomId: r1 });
      const elsewhere = await group(); // other teacher, no room: not parallel
      void elsewhere;
      const [s] = await createStudents(db, b, 1);
      const sid = await sessionId(g.id);

      const r = await check(sid, { studentId: s! });
      expect(r.warnings).toEqual(['not_enrolled', 'parallel_session']);
      expect(r.parallelSessions).toHaveLength(2);
      expect(r.parallelSessions).toEqual(expect.arrayContaining([
        expect.objectContaining({ groupId: sameTeacher.id, groupName: sameTeacher.name, sameTeacher: true, sameRoom: false, hidden: false }),
        expect.objectContaining({ groupId: sameRoom.id, groupName: sameRoom.name, sameTeacher: false, sameRoom: true, hidden: false }),
      ]));

      const sheet = await withTenant(db, () => attendanceSheet(tdb(), sid, null, 'ar'));
      expect(sheet.session.parallel.map((p) => p.groupId).sort()).toEqual([sameTeacher.id, sameRoom.id].sort());
      // a cancelled parallel session no longer counts
      await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${await sessionId(sameRoom.id)}`);
      const after = await check(sid, { studentId: s! });
      expect(after.parallelSessions.map((p) => p.groupId)).toEqual([sameTeacher.id]);
    });

    it('errors: unknown student 404, archived 409 student_archived, inactive 409 student_inactive, cancelled session 409', async () => {
      const g = await group();
      const sid = await sessionId(g.id);
      const [archived, inactive] = await createStudents(db, b, 2);
      expect(await failure(check(sid, { studentId: 999_999_999 }))).toMatchObject({ status: 404, code: 'student_not_found' });
      expect(await failure(check(sid, { code: 'NO-SUCH-CODE' }))).toMatchObject({ status: 404, code: 'student_not_found' });
      expect(await failure(check(999_999_999, { studentId: archived! }))).toMatchObject({ status: 404, code: 'session_not_found' });
      await db.execute(sql`update students set active = false where id = ${archived!}`);
      await db.execute(sql`update students set status = 'withdrawn' where id = ${inactive!}`);
      expect(await failure(check(sid, { studentId: archived! }))).toMatchObject({ status: 409, code: 'student_archived' });
      expect(await failure(check(sid, { studentId: inactive! }))).toMatchObject({ status: 409, code: 'student_inactive' });
      const other = await group();
      const cancelled = await sessionId(other.id);
      await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${cancelled}`);
      expect(await failure(check(cancelled, { studentId: archived! }))).toMatchObject({ status: 409, code: 'session_cancelled' });
    });

    it('teacher scope: another teacher\'s groups are «مجموعة تانية» (no ids, names, subject, teacher, room); sheet parallel is filtered', async () => {
      const r1 = await room();
      const mine = await group({ roomId: r1 });
      const theirs = await group(); // the student's own group, another teacher, same time
      const theirRoomMate = await group({ roomId: r1 }); // another teacher's group in my room at the same time
      const [s] = await createStudents(db, b, 1);
      await enroll(db, theirs.id, [s!]);
      const sid = await sessionId(mine.id);
      const teacher = roleUser('teacher', 9301, mine.teacherId);

      const r = await withTenant(db, () => controller.guestCheck(sid, { studentId: s! }), teacher) as GuestCheckResponse;
      expect(r.warnings).toEqual(['not_enrolled', 'time_conflict', 'parallel_session']);
      expect(r.conflicts).toEqual([{
        source: 'session', hidden: true, sessionId: null, groupId: null, groupName: null, subject: null, teacher: null, room: null,
        date: day1, startTime: '16:00', endTime: '18:00',
      }]);
      expect(r.groups).toEqual([{ hidden: true, groupId: null, name: null, subject: null, grade: expect.anything(), sameSubject: true, sameGrade: true }]);
      expect(r.parallelSessions).toEqual([expect.objectContaining({ hidden: true, groupId: null, groupName: null, sameRoom: true })]);
      const json = JSON.stringify(r);
      for (const name of [theirs.name, theirRoomMate.name]) expect(json).not.toContain(name);

      // the owner sees the names
      const owner = await withTenant(db, () => controller.guestCheck(sid, { studentId: s! })) as GuestCheckResponse;
      expect(owner.conflicts[0]).toMatchObject({ groupId: theirs.id, groupName: theirs.name, hidden: false });

      // the sheet header: the teacher only gets parallel sessions in their scope
      const teacherSheet = await withTenant(db, () => controller.sheet(sid), teacher);
      expect(teacherSheet.session.parallel).toEqual([]);
      const ownerSheet = await withTenant(db, () => controller.sheet(sid));
      expect(ownerSheet.session.parallel).toEqual([expect.objectContaining({ groupId: theirRoomMate.id, groupName: theirRoomMate.name })]);

      // another teacher cannot check on my session at all; a user who may not mark gets 403
      const other = roleUser('teacher', 9302, theirs.teacherId);
      expect(await failure(withTenant(db, () => controller.guestCheck(sid, { studentId: s! }), other))).toMatchObject({ status: 404, code: 'session_not_found' });
      // (assertCanAny throws before any promise exists)
      expect(await failure(withTenant(db, async () => controller.guestCheck(sid, { studentId: s! }), roleUser('accountant', 9303)))).toMatchObject({ status: 403 });
    });
  });

  describe('PUT attendance: guestsConfirmed', () => {
    it('a non-member who is not confirmed → 409 guest_unconfirmed, nothing saved', async () => {
      const g = await group();
      const [member, stray] = await createStudents(db, b, 2);
      await enroll(db, g.id, [member!]);
      const sid = await sessionId(g.id);
      const r = await failure(save(sid, [{ studentId: member!, status: 'present' }, { studentId: stray!, status: 'present' }]));
      expect(r).toMatchObject({ status: 409, code: 'guest_unconfirmed' });
      const n = await db.execute(sql`select count(*)::int as n from attendance where session_id = ${sid}`);
      expect((n.rows[0] as { n: number }).n).toBe(0);
    });

    it('a confirmed guest is saved for free (per-session plans), members are charged; re-saving the sheet needs no confirmation', async () => {
      const g = await group({ defaultPlanId: b.perSessionPlanId });
      const own = await group({ defaultPlanId: b.perSessionPlanId, schedule: at('10:00', '12:00') });
      const [member, guest] = await createStudents(db, b, 2);
      await enroll(db, g.id, [member!]);
      await enroll(db, own.id, [guest!]); // the guest pays per session in their OWN group
      const sid = await sessionId(g.id);

      const saved = await save(sid, [{ studentId: member!, status: 'present' }, { studentId: guest!, status: 'present' }], [guest!]);
      expect(saved).toEqual({ saved: 2, charged: 1 });
      expect(await sessionCharges(db, sid, member!)).toMatchObject([{ state: 'open', residual: 80 }]);
      expect(await sessionCharges(db, sid, guest!)).toEqual([]);
      const row = (await db.execute(sql`
        select enrollment_id as "enrollmentId", group_id as "groupId", charge_id as "chargeId" from attendance where session_id = ${sid} and student_id = ${guest!}`)).rows[0];
      expect(row).toEqual({ enrollmentId: null, groupId: g.id, chargeId: null });

      // the whole sheet again (the client always sends every mark), without guestsConfirmed: fine, still free
      const again = await save(sid, [{ studentId: member!, status: 'late' }, { studentId: guest!, status: 'late' }]);
      expect(again.saved).toBe(2);
      expect(await sessionCharges(db, sid, guest!)).toEqual([]);
      const sheet = await withTenant(db, () => attendanceSheet(tdb(), sid, null, 'ar'));
      expect(sheet.rows.find((x) => x.studentId === guest!)).toMatchObject({ guest: true, status: 'late' });
      expect(sheet.rows.find((x) => x.studentId === member!)).toMatchObject({ guest: false, status: 'late' });
    });

    it('a paused member confirmed as a guest is not charged, even if their per-session plan is still open', async () => {
      const g = await group({ defaultPlanId: b.perSessionPlanId });
      const [s] = await createStudents(db, b, 1);
      await enroll(db, g.id, [s!]);
      // legacy data: the enrollment is paused but its plan was never closed
      await db.execute(sql`update enrollments set state = 'suspended' where id = ${await enrollmentId(s!, g.id)}`);
      const sid = await sessionId(g.id);
      expect(await failure(save(sid, [{ studentId: s!, status: 'present' }]))).toMatchObject({ status: 409, code: 'guest_unconfirmed' });
      expect(await save(sid, [{ studentId: s!, status: 'present' }], [s!])).toEqual({ saved: 1, charged: 0 });
      expect(await sessionCharges(db, sid, s!)).toEqual([]);
    });

    it('archived / inactive students are refused as new guests, even when confirmed', async () => {
      const g = await group();
      const [archived, inactive] = await createStudents(db, b, 2);
      await db.execute(sql`update students set active = false where id = ${archived!}`);
      await db.execute(sql`update students set status = 'suspended' where id = ${inactive!}`);
      const sid = await sessionId(g.id);
      expect(await failure(save(sid, [{ studentId: archived!, status: 'present' }], [archived!]))).toMatchObject({ status: 409, code: 'student_archived' });
      expect(await failure(save(sid, [{ studentId: inactive!, status: 'present' }], [inactive!]))).toMatchObject({ status: 409, code: 'student_inactive' });
    });
  });
});
