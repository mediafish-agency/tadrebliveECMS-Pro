/**
 * Round 4 — a student from another group on the attendance sheet (a FREE make-up visit):
 * - GET /api/sessions/:id/guest-check: member / inactive_member / not_member, one case per warning code, errors,
 *   and a teacher-limited user never seeing another teacher's group names;
 * - the sheet's `session.parallel` (same teacher or room at the same time), filtered by scope;
 * - PUT /api/sessions/:id/attendance: an unconfirmed new guest is refused (409 guest_unconfirmed), a confirmed one is
 *   saved and never charged (per-session plans included), a sheet that already holds a guest re-saves as before.
 * Runs against the local tenant DB (see ../sessions/fixtures.ts); skipped when it is not reachable.
 */
import '../../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, type GuestCheckResponse } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { subjects } from '../../../src/db/tenant.schema.js';
import { AttendanceController } from '../../../src/modules/attendance/attendance.controller.js';
import { attendanceSheet, removeGuestMark, saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { guestCheck } from '../../../src/modules/attendance/guests.js';
import { generateSessions } from '../../../src/modules/groups/sessions.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { studentBalance } from '../../../src/modules/billing/ledger.js';
import {
  RUN, basics, createGroup, createStudents, createTeacher, engine, enroll, failure, lostAllocations, openDomainDb, roleUser, sessionCharges, sessionOn,
  today,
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
    const g = await db.execute(sql`select id from grades where short_ar in ('الثاني الثانوي', 'تانية ثانوي') limit 1`);
    otherGradeId = (g.rows[0] as { id: number }).id;
    const [s] = await db.insert(subjects).values({ nameAr: `مادة أخرى ${RUN}`, code: `S2${RUN}` }).returning({ id: subjects.id });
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

    it('teacher scope: another teacher\'s groups are «مجموعة أخرى» (no ids, names, subject, teacher, room); sheet parallel is filtered', async () => {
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
      expect(r.groups).toEqual([{ hidden: true, groupId: null, name: null, subject: null, grade: expect.anything(), sameSubject: true, sameGrade: true, equivalent: false }]);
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

    it('teacher scope also masks markedElsewhere and schedule-slot conflicts', async () => {
      const far = addDays(today, 61);
      const mine = await group();
      const theirs = await group(); // another teacher: the student's own group (no session on `far` yet)
      const visited = await group(); // another teacher: the student visited it as a guest on day1
      const [s] = await createStudents(db, b, 1);
      await enroll(db, theirs.id, [s!]);
      await save(await sessionId(visited.id), [{ studentId: s!, status: 'present' }], [s!]);
      const teacher = roleUser('teacher', 9311, mine.teacherId);

      const mineSession = await sessionId(mine.id);
      const r = await withTenant(db, () => controller.guestCheck(mineSession, { studentId: s! }), teacher) as GuestCheckResponse;
      expect(r.markedElsewhere).toEqual([{
        hidden: true, sessionId: null, groupId: null, groupName: null, subject: null, teacher: null, room: null,
        date: day1, startTime: '16:00', endTime: '18:00', status: 'present',
      }]);

      await withTenant(db, () => runInTx((tx) => generateSessions(tx, mine.id, { from: far, to: far })));
      const slot = await withTenant(db, async () => controller.guestCheck(await sessionId(mine.id, far), { studentId: s! }), teacher) as GuestCheckResponse;
      expect(slot.conflicts).toEqual([{
        source: 'schedule', hidden: true, sessionId: null, groupId: null, groupName: null, subject: null, teacher: null, room: null,
        date: far, startTime: '16:00', endTime: '18:00',
      }]);
      for (const name of [theirs.name, visited.name]) expect(JSON.stringify([r, slot])).not.toContain(name);
    });

    it('schedule slots: not on a holiday, not where a moved session left its placeholder, not on past dates', async () => {
      const far = addDays(today, 62);
      const g = await group();
      const own = await group();
      const [s] = await createStudents(db, b, 1);
      await enroll(db, own.id, [s!]);
      await withTenant(db, () => runInTx((tx) => generateSessions(tx, g.id, { from: far, to: far })));
      const target = await sessionId(g.id, far);
      expect((await check(target, { studentId: s! })).conflicts).toEqual([expect.objectContaining({ source: 'schedule', groupId: own.id })]);

      // a center holiday on that date: the own group does not meet
      const before = (await db.execute(sql`select holidays from center_settings where id = 1`)).rows[0] as { holidays: string[] };
      await db.execute(sql`update center_settings set holidays = array_append(holidays, ${far}::date) where id = 1`);
      try {
        expect((await check(target, { studentId: s! })).conflicts).toEqual([]);
      } finally {
        await db.execute(sql`update center_settings set holidays = array_remove(holidays, ${far}::date) where id = 1`);
      }
      expect(((await db.execute(sql`select holidays from center_settings where id = 1`)).rows[0] as { holidays: string[] }).holidays)
        .toEqual(before.holidays);

      // the own group's session on that date was moved to 19:00: its cancelled placeholder holds the 16:00 slot
      await withTenant(db, () => runInTx((tx) => generateSessions(tx, own.id, { from: far, to: far })));
      const moved = await sessionId(own.id, far);
      await withTenant(db, () => engine.update('session', moved, { startTime: '19:00', endTime: '21:00' }));
      expect(await sessionOn(db, own.id, far, '16:00')).toMatchObject({ state: 'cancelled' });
      expect((await check(target, { studentId: s! })).conflicts).toEqual([]);

      // a past date: today's weekly schedule says nothing about it (only real sessions count)
      const past = addDays(today, -3);
      const pastG = await group();
      const pastOwn = await group({ startDate: addDays(today, -10) });
      const [p] = await createStudents(db, b, 1);
      await enroll(db, pastOwn.id, [p!]);
      await db.execute(sql`update enrollments set start_date = ${addDays(today, -10)}::date where id = ${await enrollmentId(p!, pastOwn.id)}`);
      const pastSession = ((await db.execute(sql`
        insert into class_sessions (group_id, date, start_time, end_time, teacher_id) values (${pastG.id}, ${past}::date, '16:00', '18:00', ${pastG.teacherId})
        returning id`)).rows[0] as { id: number }).id;
      expect((await check(pastSession, { studentId: p! })).conflicts).toEqual([]);
      await db.execute(sql`
        insert into class_sessions (group_id, date, start_time, end_time, teacher_id) values (${pastOwn.id}, ${past}::date, '16:00', '18:00', ${pastOwn.teacherId})`);
      expect((await check(pastSession, { studentId: p! })).conflicts).toEqual([expect.objectContaining({ source: 'session', groupId: pastOwn.id })]);
    });

    it('contacts only with student:read (guest check and sheet alike); balances never for teachers', async () => {
      const g = await group();
      const [member, guest] = await createStudents(db, b, 2);
      await db.execute(sql`update students set phone = '+201001234567', guardian_phone = '+201111234567', guardian_name = 'ولي أمر', whatsapp = '+201001234567' where id in (${member!}, ${guest!})`);
      await enroll(db, g.id, [member!]); // monthly plan: owes the first month
      const sid = await sessionId(g.id);
      const markerOnly = { ...roleUser('assistant', 9321), perms: new Set(['attendance:mark']) };
      const contacts = { phone: null, guardianPhone: null, guardianName: null, whatsapp: null };

      const blind = await withTenant(db, () => controller.guestCheck(sid, { studentId: guest! }), markerOnly) as GuestCheckResponse;
      expect(blind.student).toMatchObject(contacts);
      const sheetBlind = await withTenant(db, () => controller.sheet(sid), markerOnly);
      expect(sheetBlind.rows.find((r) => r.studentId === member!)).toMatchObject({ ...contacts, balanceDue: 0 });

      const full = await withTenant(db, () => controller.guestCheck(sid, { studentId: guest! })) as GuestCheckResponse;
      expect(full.student).toMatchObject({ phone: '+201001234567', guardianName: 'ولي أمر' });
      const due = ((await db.execute(sql`select coalesce(due_now, 0)::float8 as d from student_balances where student_id = ${member!}`)).rows[0] as { d: number } | undefined)?.d ?? 0;
      expect(due).toBeGreaterThan(0);
      const ownerSheet = await withTenant(db, () => controller.sheet(sid));
      expect(ownerSheet.rows.find((r) => r.studentId === member!)).toMatchObject({ phone: '+201001234567', balanceDue: due });
      // a teacher reads students but never money
      const teacherSheet = await withTenant(db, () => controller.sheet(sid), roleUser('teacher', 9322, g.teacherId));
      expect(teacherSheet.rows.find((r) => r.studentId === member!)).toMatchObject({ phone: '+201001234567', balanceDue: 0 });
    });

    it('code lookup: exact code first, then case-insensitive', async () => {
      const g = await group();
      const [s] = await createStudents(db, b, 1);
      const code = ((await db.execute(sql`select code from students where id = ${s!}`)).rows[0] as { code: string }).code;
      expect((await check(await sessionId(g.id), { code })).student.id).toBe(s!);
      expect((await check(await sessionId(g.id), { code: code.toLowerCase() })).student.id).toBe(s!);
    });
  });

  describe('PUT attendance: guestsConfirmed, rejected marks', () => {
    it('a non-member who is not confirmed is not saved (rejected guest_unconfirmed); the rest of the sheet is', async () => {
      const g = await group();
      const [member, stray] = await createStudents(db, b, 2);
      await enroll(db, g.id, [member!]);
      const sid = await sessionId(g.id);
      const r = await save(sid, [{ studentId: member!, status: 'present' }, { studentId: stray!, status: 'present' }]);
      expect(r).toMatchObject({ saved: 1, charged: 0, rejected: [{ studentId: stray!, code: 'guest_unconfirmed' }], marksRejected: [] });
      const marks = await db.execute(sql`select student_id as "studentId" from attendance where session_id = ${sid}`);
      expect(marks.rows).toEqual([{ studentId: member! }]);
    });

    it('a member withdrawn before the autosave lands: the others are saved, they come back rejected', async () => {
      const g = await group();
      const [a, c] = await createStudents(db, b, 2);
      await enroll(db, g.id, [a!, c!]);
      const sid = await sessionId(g.id);
      const eid = await enrollmentId(c!, g.id);
      await withTenant(db, () => engine.update('enrollment', eid, { state: 'withdrawn' }));
      const r = await save(sid, [{ studentId: a!, status: 'present' }, { studentId: c!, status: 'present' }]);
      expect(r).toMatchObject({ saved: 1, charged: 0, rejected: [{ studentId: c!, code: 'guest_unconfirmed' }], marksRejected: [] });
      // nothing at all to save: no error either, and the session is not marked done
      const g2 = await group();
      const sid2 = await sessionId(g2.id);
      expect(await save(sid2, [{ studentId: c!, status: 'present' }])).toMatchObject({ saved: 0, charged: 0, rejected: [{ studentId: c!, code: 'guest_unconfirmed' }], marksRejected: [] });
      expect(await sessionOn(db, g2.id, day1)).toMatchObject({ state: 'scheduled' });
    });

    it('a confirmed guest is saved for free (per-session plans), members are charged; re-saving the sheet needs no confirmation', async () => {
      const g = await group({ defaultPlanId: b.perSessionPlanId });
      const own = await group({ defaultPlanId: b.perSessionPlanId, schedule: at('10:00', '12:00') });
      const [member, guest] = await createStudents(db, b, 2);
      await enroll(db, g.id, [member!]);
      await enroll(db, own.id, [guest!]); // the guest pays per session in their OWN group
      const sid = await sessionId(g.id);

      const saved = await save(sid, [{ studentId: member!, status: 'present' }, { studentId: guest!, status: 'present' }], [guest!]);
      expect(saved).toMatchObject({ saved: 2, charged: 1, rejected: [], marksRejected: [] });
      expect(await sessionCharges(db, sid, member!)).toMatchObject([{ state: 'open', residual: 80 }]);
      expect(await sessionCharges(db, sid, guest!)).toEqual([]);
      const row = (await db.execute(sql`
        select enrollment_id as "enrollmentId", group_id as "groupId", charge_id as "chargeId" from attendance where session_id = ${sid} and student_id = ${guest!}`)).rows[0];
      expect(row).toEqual({ enrollmentId: null, groupId: g.id, chargeId: null });

      // the whole sheet again (the client always sends every mark), without guestsConfirmed: fine, still free
      const again = await save(sid, [{ studentId: member!, status: 'late' }, { studentId: guest!, status: 'late' }]);
      expect(again).toMatchObject({ saved: 2, charged: 0, rejected: [], marksRejected: [] });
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
      expect(await save(sid, [{ studentId: s!, status: 'present' }])).toMatchObject({ saved: 0, rejected: [{ studentId: s!, code: 'guest_unconfirmed' }] });
      expect(await save(sid, [{ studentId: s!, status: 'present' }], [s!])).toMatchObject({ saved: 1, charged: 0, rejected: [], marksRejected: [] });
      expect(await sessionCharges(db, sid, s!)).toEqual([]);
    });

    it('archived / inactive new guests are rejected even when confirmed; the member next to them is saved', async () => {
      const g = await group();
      const [member, archived, inactive] = await createStudents(db, b, 3);
      await enroll(db, g.id, [member!]);
      await db.execute(sql`update students set active = false where id = ${archived!}`);
      await db.execute(sql`update students set status = 'suspended' where id = ${inactive!}`);
      const sid = await sessionId(g.id);
      const r = await save(sid, [
        { studentId: member!, status: 'present' }, { studentId: archived!, status: 'present' }, { studentId: inactive!, status: 'present' },
      ], [archived!, inactive!]);
      expect(r).toMatchObject({
        saved: 1, charged: 0, marksRejected: [],
        rejected: [{ studentId: archived!, code: 'student_archived' }, { studentId: inactive!, code: 'student_inactive' }].sort((x, y) => x.studentId - y.studentId),
      });
    });
  });

  describe('per-session charges follow who qualifies (release path)', () => {
    async function charged(): Promise<{ g: number; sid: number; s: number; eid: number }> {
      const g = await group({ defaultPlanId: b.perSessionPlanId });
      const [s] = await createStudents(db, b, 1);
      await enroll(db, g.id, [s!]);
      const sid = await sessionId(g.id, addDays(today, 2));
      expect(await save(sid, [{ studentId: s!, status: 'present' }])).toMatchObject({ saved: 1, charged: 1, rejected: [], marksRejected: [] });
      expect(await sessionCharges(db, sid, s!)).toMatchObject([{ state: 'open', residual: 80 }]);
      return { g: g.id, sid, s: s!, eid: await enrollmentId(s!, g.id) };
    }

    it('members are still charged normally: present charges, absent releases (paid part to credit), present again reopens', async () => {
      const { sid, s } = await charged();
      await withTenant(db, () => runInTx((tx) => collectPayment(tx, { studentId: s, amount: 80, method: 'cash' }, null, { userId: 1, ip: null })));
      expect(await sessionCharges(db, sid, s)).toMatchObject([{ state: 'paid' }]);
      expect(await save(sid, [{ studentId: s, status: 'absent' }])).toMatchObject({ saved: 1, charged: 0 });
      expect(await sessionCharges(db, sid, s)).toMatchObject([{ state: 'cancelled', paidAmount: 0 }]);
      expect(await withTenant(db, () => studentBalance(tdb(), s))).toMatchObject({ credit: 80 });
      expect(await save(sid, [{ studentId: s, status: 'late' }])).toMatchObject({ charged: 1 });
      expect(await sessionCharges(db, sid, s)).toMatchObject([{ state: 'paid', paidAmount: 80 }]);
    });

    it('the enrollment end date moved before the session (state and plan still active): correcting to absent releases the charge', async () => {
      const { sid, s, eid } = await charged();
      await db.execute(sql`update enrollments set end_date = ${addDays(today, 1)}::date where id = ${eid}`);
      // the student is no longer on the roster that day, but the existing mark re-saves without confirmation
      expect(await save(sid, [{ studentId: s, status: 'absent' }])).toMatchObject({ saved: 1, charged: 0, rejected: [], marksRejected: [] });
      expect(await sessionCharges(db, sid, s)).toMatchObject([{ state: 'cancelled' }]);
    });

    it('the enrollment start date moved after the session: even a present mark is now a free visit', async () => {
      const { sid, s, eid } = await charged();
      await db.execute(sql`update enrollments set start_date = ${addDays(today, 3)}::date where id = ${eid}`);
      expect(await save(sid, [{ studentId: s, status: 'present' }])).toMatchObject({ saved: 1, charged: 0, rejected: [], marksRejected: [] });
      expect(await sessionCharges(db, sid, s)).toMatchObject([{ state: 'cancelled' }]);
    });

    it('the generic engine edit (attendance log) releases the same way', async () => {
      const { sid, s, eid } = await charged();
      await db.execute(sql`update enrollments set end_date = ${addDays(today, 1)}::date where id = ${eid}`);
      const aid = ((await db.execute(sql`select id from attendance where session_id = ${sid} and student_id = ${s}`)).rows[0] as { id: number }).id;
      await withTenant(db, () => engine.update('attendance', aid, { status: 'absent' }));
      expect(await sessionCharges(db, sid, s)).toMatchObject([{ state: 'cancelled' }]);
      const link = (await db.execute(sql`select charge_id as "chargeId" from attendance where id = ${aid}`)).rows[0];
      expect(link).toEqual({ chargeId: null });
    });
  });

  describe('DELETE a guest mark (taken off the sheet)', () => {
    const remove = (sid: number, studentId: number) =>
      withTenant(db, () => runInTx((tx) => removeGuestMark(tx, sid, studentId, null, { userId: 1, ip: null })));
    const markOf = async (sid: number, studentId: number) =>
      (await db.execute(sql`select id, charge_id as "chargeId" from attendance where session_id = ${sid} and student_id = ${studentId}`)).rows[0] as
        { id: number; chargeId: number | null } | undefined;
    /** every posted payment = what is allocated + what is left as credit + what refunds drew from it */
    const brokenPayments = async (studentId: number) => ((await db.execute(sql`
      select count(*)::int as n from payments p where p.student_id = ${studentId} and p.state = 'posted'
        and p.amount <> p.unallocated_amount + p.refunded_amount
          + coalesce((select sum(pa.amount) from payment_allocations pa where pa.payment_id = p.id), 0)`)).rows[0] as { n: number }).n;

    it('removes a saved guest: the row is gone from the sheet, the removal is audited; again = nothing to do', async () => {
      const g = await group();
      const [member, guest] = await createStudents(db, b, 2);
      await enroll(db, g.id, [member!]);
      const sid = await sessionId(g.id);
      await save(sid, [{ studentId: member!, status: 'present' }, { studentId: guest!, status: 'present' }], [guest!]);
      const aid = (await markOf(sid, guest!))!.id;

      expect(await remove(sid, guest!)).toBe(true);
      expect(await markOf(sid, guest!)).toBeUndefined();
      const sheet = await withTenant(db, () => attendanceSheet(tdb(), sid, null, 'ar'));
      expect(sheet.rows.map((r) => r.studentId)).toEqual([member!]);
      const log = (await db.execute(sql`
        select action, changes from audit_log where model = 'attendance' and record_id = ${aid} order by id desc limit 1`)).rows[0] as { action: string; changes: Record<string, unknown> };
      expect(log).toMatchObject({ action: 'delete', changes: { sessionId: sid, studentId: guest!, status: 'present', guest: true, chargesCancelled: 0 } });

      // idempotent: no mark (any more, or ever) → nothing to do
      expect(await remove(sid, guest!)).toBe(false);
      const [stranger] = await createStudents(db, b, 1);
      expect(await remove(sid, stranger!)).toBe(false);
      // the member next to it is untouched
      expect(await markOf(sid, member!)).toBeDefined();
    });

    it('a charge still tied to the mark is released: paid part back to credit, money invariant holds', async () => {
      const g = await group({ defaultPlanId: b.perSessionPlanId });
      const [s] = await createStudents(db, b, 1);
      await enroll(db, g.id, [s!]);
      const sid = await sessionId(g.id, addDays(today, 2));
      await save(sid, [{ studentId: s!, status: 'present' }]);
      await withTenant(db, () => runInTx((tx) => collectPayment(tx, { studentId: s!, amount: 80, method: 'cash' }, null, { userId: 1, ip: null })));
      expect(await sessionCharges(db, sid, s!)).toMatchObject([{ state: 'paid', paidAmount: 80 }]);
      // the enrollment then ends before the session: the student is a guest there now, the charge still on the mark
      await db.execute(sql`update enrollments set end_date = ${addDays(today, 1)}::date where id = ${await enrollmentId(s!, g.id)}`);
      expect((await markOf(sid, s!))!.chargeId).toBeTruthy();

      expect(await remove(sid, s!)).toBe(true);
      expect(await markOf(sid, s!)).toBeUndefined();
      expect(await sessionCharges(db, sid, s!)).toMatchObject([{ state: 'cancelled', paidAmount: 0 }]);
      expect(await withTenant(db, () => studentBalance(tdb(), s!))).toMatchObject({ credit: 80 });
      expect(await lostAllocations(db, s!)).toBe(0);
      expect(await brokenPayments(s!)).toBe(0);
    });

    it('a member is never removed (409 member_not_removable, mark kept); a cancelled session refuses (409)', async () => {
      const g = await group();
      const [member, guest] = await createStudents(db, b, 2);
      await enroll(db, g.id, [member!]);
      const sid = await sessionId(g.id);
      await save(sid, [{ studentId: member!, status: 'present' }, { studentId: guest!, status: 'present' }], [guest!]);
      expect(await failure(remove(sid, member!))).toMatchObject({ status: 409, code: 'member_not_removable' });
      expect(await markOf(sid, member!)).toBeDefined();

      await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${sid}`);
      expect(await failure(remove(sid, guest!))).toMatchObject({ status: 409, code: 'session_cancelled' });
      expect(await markOf(sid, guest!)).toBeDefined();
    });

    it('teacher scope: another teacher gets 404, the group\'s teacher removes the guest; no attendance:mark → 403', async () => {
      const g = await group();
      const [guest] = await createStudents(db, b, 1);
      const sid = await sessionId(g.id);
      await save(sid, [{ studentId: guest!, status: 'late' }], [guest!]);
      const stranger = roleUser('teacher', 9331, await createTeacher(db, 'غريب'));
      expect(await failure(withTenant(db, () => controller.removeGuest({ sessionId: sid, studentId: guest! }), stranger)))
        .toMatchObject({ status: 404, code: 'session_not_found' });
      expect(await markOf(sid, guest!)).toBeDefined();
      expect(await failure(withTenant(db, async () => controller.removeGuest({ sessionId: sid, studentId: guest! }), roleUser('accountant', 9332))))
        .toMatchObject({ status: 403 });
      await withTenant(db, () => controller.removeGuest({ sessionId: sid, studentId: guest! }), roleUser('teacher', 9333, g.teacherId));
      expect(await markOf(sid, guest!)).toBeUndefined();
    });
  });
});
