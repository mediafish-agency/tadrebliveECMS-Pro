/**
 * Lesson numbers: the same lesson attended in another group counts as attended (plan «use-info-in-cereditional…»).
 * - ecms_covered_by (tenant migration 0004): every rule case — equivalent groups (group teacher + subject + grade),
 *   same number, present / late visit, X not cancelled, ±90 days, the own present / late / excused mark wins;
 * - the sheet's coveredBy (masked outside a teacher's scope), suggestedLessonNo, session-card absences;
 * - PATCH /api/sessions/:id/lesson: permission, scope, cancelled, audit, coverage in the response;
 * - guest-check `lesson` info and `lesson_already_attended`;
 * - reminders (absenceRows, logReminder), the dashboard rate, and the attendance model's effectiveStatus / guest.
 * Runs against the local tenant DB (see ../sessions/fixtures.ts); skipped when it is not reachable.
 */
import '../../core/test-env.js';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, and, type AttendanceStatus, type GuestCheckResponse } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { subjects } from '../../../src/db/tenant.schema.js';
import { AttendanceController } from '../../../src/modules/attendance/attendance.controller.js';
import { attendanceSheet, saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { guestCheck } from '../../../src/modules/attendance/guests.js';
import { dashboard } from '../../../src/modules/dashboard/dashboard.service.js';
import { generateSessions } from '../../../src/modules/groups/sessions.js';
import { LogReminderSchema } from '../../../src/modules/reminders/reminders.schemas.js';
import { absenceRows, logReminder } from '../../../src/modules/reminders/reminders.service.js';
import {
  RUN, basics, createGroup, createStudents, createTeacher, engine, enroll, failure, openDomainDb, roleUser, sessionOn, today, type Basics,
} from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const controller = new AttendanceController();
const day1 = addDays(today, 1);

describe.skipIf(!up)('lesson numbers: the same lesson in another group counts as attended', () => {
  let b: Basics;
  let otherSubjectId: number;
  let otherGradeId: number;

  beforeAll(async () => {
    b = await basics(db);
    const [s] = await db.insert(subjects).values({ nameAr: `مادة ${RUN} ل`, code: `L${RUN}` }).returning({ id: subjects.id });
    otherSubjectId = s!.id;
    otherGradeId = ((await db.execute(sql`select id from grades where id <> ${b.gradeId} order by id limit 1`)).rows[0] as { id: number }).id;
    expect(otherGradeId).not.toBe(b.gradeId);
  });
  afterAll(() => end());

  async function group(teacherId: number, v: Record<string, unknown> = {}): Promise<{ id: number; name: string }> {
    const id = await createGroup(db, b, { teacherId, ...v });
    return { id, name: ((await db.execute(sql`select name from groups where id = ${id}`)).rows[0] as { name: string }).name };
  }
  const sessionId = async (groupId: number, date = day1) => (await sessionOn(db, groupId, date))!.id;
  const setLessonNo = (sid: number, n: number | null) => db.execute(sql`update class_sessions set lesson_no = ${n}::smallint where id = ${sid}`);
  const mark = (sid: number, studentId: number, status: AttendanceStatus, guest = false) =>
    withTenant(db, () => runInTx((tx) => saveAttendance(tx, sid, [{ studentId, status }], null, 1, guest ? [studentId] : [])));
  const covered = async (studentId: number, sid: number) =>
    ((await db.execute(sql`select ecms_covered_by(${studentId}::int, ${sid}::int) as id`)).rows[0] as { id: number | null }).id;

  /** teacher T; A (the student's group) and B (equivalent: same teacher, subject, grade); lesson 1 on both day-1 sessions */
  async function pair(): Promise<{ t: number; a: { id: number; name: string }; bg: { id: number; name: string }; y: number; x: number; s: number }> {
    const t = await createTeacher(db, 'درس');
    const a = await group(t);
    const bg = await group(t);
    const [s] = await createStudents(db, b, 1);
    await enroll(db, a.id, [s!]);
    const y = await sessionId(a.id);
    const x = await sessionId(bg.id);
    await setLessonNo(y, 1);
    await setLessonNo(x, 1);
    return { t, a, bg, y, x, s: s! };
  }

  describe('ecms_covered_by', () => {
    it('covered by a present / late visit to an equivalent group\'s session of the same lesson', async () => {
      const p = await pair();
      expect(await covered(p.s, p.y)).toBeNull();
      await mark(p.x, p.s, 'present', true);
      expect(await covered(p.s, p.y)).toBe(p.x);
      await mark(p.x, p.s, 'late');
      expect(await covered(p.s, p.y)).toBe(p.x);
    });

    it('not covered: an absent / excused visit, another number, no number on Y, a cancelled X', async () => {
      const p = await pair();
      await mark(p.x, p.s, 'absent', true);
      expect(await covered(p.s, p.y)).toBeNull();
      await mark(p.x, p.s, 'excused');
      expect(await covered(p.s, p.y)).toBeNull();
      await mark(p.x, p.s, 'present');
      expect(await covered(p.s, p.y)).toBe(p.x);
      await setLessonNo(p.x, 2);
      expect(await covered(p.s, p.y)).toBeNull();
      await setLessonNo(p.x, 1);
      await setLessonNo(p.y, null);
      expect(await covered(p.s, p.y)).toBeNull();
      await setLessonNo(p.y, 1);
      await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${p.x}`);
      expect(await covered(p.s, p.y)).toBeNull();
    });

    it('not covered by a group with another teacher, subject or grade; a substitute does not make a group equivalent', async () => {
      const p = await pair();
      const other = await createTeacher(db, 'آخر');
      for (const v of [{ teacherId: other }, { teacherId: p.t, subjectId: otherSubjectId }, { teacherId: p.t, gradeId: otherGradeId }]) {
        const g = await group(v.teacherId, v);
        const x = await sessionId(g.id);
        await setLessonNo(x, 1);
        await mark(x, p.s, 'present', true);
        expect(await covered(p.s, p.y), JSON.stringify(v)).toBeNull();
        await db.execute(sql`delete from attendance where session_id = ${x}`);
      }
      // the visited session's substitute is the student's teacher: still another group teacher → not equivalent
      const g = await group(other);
      const x = await sessionId(g.id);
      await db.execute(sql`update class_sessions set teacher_id = ${p.t}, lesson_no = 1 where id = ${x}`);
      await mark(x, p.s, 'present', true);
      expect(await covered(p.s, p.y)).toBeNull();
      // …and a substitute on an equivalent group's session does not break it
      await db.execute(sql`update class_sessions set teacher_id = ${other} where id = ${p.x}`);
      await mark(p.x, p.s, 'present', true);
      expect(await covered(p.s, p.y)).toBe(p.x);
    });

    it('±90 days: 90 days apart covers, 91 does not (lesson numbers restart every year)', async () => {
      const p = await pair();
      const far = addDays(day1, 90);
      const farther = addDays(day1, 91);
      await withTenant(db, () => runInTx((tx) => generateSessions(tx, p.bg.id, { from: far, to: farther })));
      const x90 = await sessionId(p.bg.id, far);
      const x91 = await sessionId(p.bg.id, farther);
      await setLessonNo(x91, 1);
      await mark(x91, p.s, 'present', true);
      expect(await covered(p.s, p.y)).toBeNull();
      await setLessonNo(x90, 1);
      await mark(x90, p.s, 'present', true);
      expect(await covered(p.s, p.y)).toBe(x90);
    });

    it('the own present / late / excused mark wins; an own absent stays covered (shown as covered)', async () => {
      const p = await pair();
      await mark(p.x, p.s, 'present', true);
      await mark(p.y, p.s, 'absent');
      expect(await covered(p.s, p.y)).toBe(p.x);
      for (const own of ['present', 'late', 'excused'] as const) {
        await mark(p.y, p.s, own);
        expect(await covered(p.s, p.y), own).toBeNull();
      }
    });

    it('the nearest covering session is returned', async () => {
      const p = await pair();
      const c = await group(p.t);
      const later = await sessionId(c.id, addDays(day1, 5));
      await setLessonNo(later, 1);
      await mark(later, p.s, 'present', true);
      await mark(p.x, p.s, 'present', true);
      expect(await covered(p.s, p.y)).toBe(p.x);
    });
  });

  describe('the sheet', () => {
    it('coveredBy on the member row (not on guests), session lessonNo, session-card absences exclude covered', async () => {
      const p = await pair();
      const [other, guest] = await createStudents(db, b, 2);
      await enroll(db, p.a.id, [other!]);
      await mark(p.x, p.s, 'present', true);
      await withTenant(db, () => runInTx((tx) => saveAttendance(tx, p.y, [
        { studentId: p.s, status: 'absent' }, { studentId: other!, status: 'absent' }, { studentId: guest!, status: 'present' },
      ], null, 1, [guest!])));
      const sheet = await withTenant(db, () => attendanceSheet(tdb(), p.y, null, 'ar'));
      expect(sheet.session).toMatchObject({ lessonNo: 1, absent: 1 }); // the covered absent is not counted
      const row = (id: number) => sheet.rows.find((r) => r.studentId === id);
      expect(row(p.s)!.coveredBy).toEqual({
        sessionId: p.x, groupName: p.bg.name, hidden: false, date: day1, startTime: '16:00', lessonNo: 1,
      });
      expect(row(other!)!.coveredBy).toBeNull();
      expect(row(guest!)!.coveredBy).toBeNull();
    });

    it('teacher scope: a substitute on the home session sees the covering session hidden (no id, no group name)', async () => {
      const p = await pair();
      await mark(p.x, p.s, 'present', true);
      const sub = await createTeacher(db, 'بديل');
      await db.execute(sql`update class_sessions set teacher_id = ${sub} where id = ${p.y}`);
      const sheet = await withTenant(db, () => controller.sheet(p.y), roleUser('teacher', 9401, sub));
      expect(sheet.rows.find((r) => r.studentId === p.s)!.coveredBy).toEqual({
        sessionId: null, groupName: null, hidden: true, date: day1, startTime: '16:00', lessonNo: 1,
      });
      expect(JSON.stringify(sheet)).not.toContain(p.bg.name);
      // the group's own teacher sees it
      const own = await withTenant(db, () => controller.sheet(p.y), roleUser('teacher', 9402, p.t));
      expect(own.rows.find((r) => r.studentId === p.s)!.coveredBy).toMatchObject({ sessionId: p.x, hidden: false });
    });

    it('suggestedLessonNo: an equivalent group\'s number at the same position this week, else this group\'s last + 1', async () => {
      const t = await createTeacher(db, 'اقتراح');
      const a = await group(t);
      const bg = await group(t);
      const d2 = addDays(day1, 1);
      const [a1, a2, b2] = [await sessionId(a.id), await sessionId(a.id, d2), await sessionId(bg.id, d2)];
      const suggestion = async (sid: number) => (await withTenant(db, () => attendanceSheet(tdb(), sid, null, 'ar'))).session.suggestedLessonNo;
      expect(await suggestion(a2)).toBeNull(); // nothing to go on
      await setLessonNo(a1, 12);
      expect(await suggestion(a2)).toBe(13); // last + 1
      await setLessonNo(b2, 7);
      expect(await suggestion(a2)).toBe(7); // the equivalent group's same session of the week
      await setLessonNo(a2, 7);
      expect(await suggestion(a2)).toBeNull(); // numbered: no suggestion
    });
  });

  describe('PATCH /api/sessions/:id/lesson', () => {
    it('sets and clears the number and title, audited; the response carries the coverage', async () => {
      const p = await pair();
      await setLessonNo(p.y, null);
      await mark(p.x, p.s, 'present', true);
      const r = await withTenant(db, () => controller.setLesson(p.y, { lessonNo: 1, topic: '  الباب الأول  ' }));
      expect(r).toMatchObject({ lessonNo: 1, topic: 'الباب الأول', suggestedLessonNo: null });
      expect(r.coverage).toEqual([{ studentId: p.s, coveredBy: expect.objectContaining({ sessionId: p.x, lessonNo: 1 }) }]);
      const row = (await db.execute(sql`select lesson_no as "lessonNo", topic from class_sessions where id = ${p.y}`)).rows[0];
      expect(row).toEqual({ lessonNo: 1, topic: 'الباب الأول' });
      const log = (await db.execute(sql`
        select changes from audit_log where model = 'session' and record_id = ${p.y} and action = 'update' order by id desc limit 1`)).rows[0] as { changes: Record<string, unknown> };
      expect(log.changes).toMatchObject({ lessonNo: [null, 1], topic: [null, 'الباب الأول'] });
      // topic omitted: kept; null number: cleared, nobody covered any more
      const cleared = await withTenant(db, () => controller.setLesson(p.y, { lessonNo: null }));
      expect(cleared).toMatchObject({ lessonNo: null, topic: 'الباب الأول', coverage: [] });
    });

    it('attendance:mark and the teacher scope: the group\'s teacher may (no session:update needed), another teacher 404, no mark perm 403, cancelled 409', async () => {
      const p = await pair();
      const markerOnly = { ...roleUser('assistant', 9411, p.t), roles: ['teacher'], perms: new Set(['attendance:mark']) };
      expect(await withTenant(db, () => controller.setLesson(p.y, { lessonNo: 4 }), markerOnly)).toMatchObject({ lessonNo: 4 });
      const stranger = roleUser('teacher', 9412, await createTeacher(db, 'غريب'));
      expect(await failure(withTenant(db, () => controller.setLesson(p.y, { lessonNo: 5 }), stranger))).toMatchObject({ status: 404 });
      expect(await failure(withTenant(db, async () => controller.setLesson(p.y, { lessonNo: 5 }), roleUser('accountant', 9413)))).toMatchObject({ status: 403 });
      await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${p.y}`);
      expect(await failure(withTenant(db, () => controller.setLesson(p.y, { lessonNo: 5 })))).toMatchObject({ status: 409, code: 'session_cancelled' });
    });
  });

  describe('guest-check lesson info', () => {
    const check = (sid: number, studentId: number) => withTenant(db, () => guestCheck(tdb(), sid, { studentId }, null, 'ar')) as Promise<GuestCheckResponse>;

    it('counts for the own group\'s session of this lesson; pending without one; no_number; not_equivalent', async () => {
      const p = await pair();
      const counts = await check(p.x, p.s);
      expect(counts.lesson).toEqual({
        kind: 'counts', lessonNo: 1, session: { sessionId: p.y, groupName: p.a.name, hidden: false, date: day1, startTime: '16:00', lessonNo: 1 },
      });
      expect(counts.groups).toEqual([expect.objectContaining({ groupId: p.a.id, equivalent: true })]);
      await setLessonNo(p.x, 2);
      expect((await check(p.x, p.s)).lesson).toEqual({ kind: 'pending', lessonNo: 2 });
      await setLessonNo(p.x, null);
      expect((await check(p.x, p.s)).lesson).toEqual({ kind: 'no_number' });
      const c = await group(p.t, { subjectId: otherSubjectId });
      const cx = await sessionId(c.id);
      await setLessonNo(cx, 1);
      expect((await check(cx, p.s)).lesson).toEqual({ kind: 'not_equivalent' });
      expect((await check(p.y, p.s)).lesson).toBeNull(); // a member: nothing to say
    });

    it('lesson_already_attended: the student already attended this lesson (here or in another equivalent group)', async () => {
      const p = await pair();
      const c = await group(p.t);
      const cx = await sessionId(c.id);
      await setLessonNo(cx, 1);
      await mark(p.x, p.s, 'present', true);
      const r = await check(cx, p.s);
      expect(r.warnings).toContain('lesson_already_attended');
      expect(r.lessonAttended).toEqual([expect.objectContaining({ sessionId: p.x, groupName: p.bg.name, status: 'present' })]);
    });
  });

  describe('reminders, dashboard, attendance model', () => {
    it('a covered absence is not reminded (list and log)', async () => {
      const p = await pair();
      const t0 = today;
      const y0 = await sessionId(p.a.id, t0);
      const x0 = await sessionId(p.bg.id, t0);
      await setLessonNo(y0, 3);
      await setLessonNo(x0, 3);
      await db.execute(sql`update students set guardian_phone = '+201001234599' where id = ${p.s}`);
      await mark(y0, p.s, 'absent');
      const listed = async () => (await withTenant(db, () => absenceRows(tdb(), t0, p.t))).map((r) => r.studentId);
      expect(await listed()).toContain(p.s);
      await mark(x0, p.s, 'present', true);
      expect(await listed()).not.toContain(p.s);
      const body = LogReminderSchema.parse({ kind: 'absence', studentId: p.s, phone: '01001234599', message: 'غياب', ref: { sessionId: y0 } });
      expect(await failure(withTenant(db, () => logReminder(tdb(), body, { teacherId: null, userId: 1 })))).toMatchObject({ status: 422, code: 'student_not_absent' });
    });

    it('dashboard rate: own-group marks only, covered counts as attended', async () => {
      const p = await pair();
      const [present] = await createStudents(db, b, 1);
      await enroll(db, p.a.id, [present!]);
      const y0 = await sessionId(p.a.id, today);
      const x0 = await sessionId(p.bg.id, today);
      await setLessonNo(y0, 4);
      await setLessonNo(x0, 4);
      await mark(y0, p.s, 'absent');
      await mark(y0, present!, 'present');
      await mark(x0, p.s, 'present', true); // the visit (not an own-group mark)
      const d = await withTenant(db, () => dashboard(tdb(), { teacherId: p.t, finance: false }, 'ar'));
      expect(d.attendanceRate7d).toBe(1); // 2 own marks: present + covered (was 2/3 counting the visit, 1/2 absent)
    });

    it('attendance model: effectiveStatus (covered), guest, the «غياب» and «حضر في مجموعة أخرى» filters', async () => {
      const p = await pair();
      await mark(p.y, p.s, 'absent');
      await mark(p.x, p.s, 'present', true);
      const rows = await withTenant(db, () => engine.search('attendance', {
        domain: ['studentId', '=', p.s], fields: ['sessionId', 'status', 'effectiveStatus', 'guest'], limit: 10,
      }));
      const bySession = new Map(rows.records.map((r) => [(r['sessionId'] as { id: number }).id, r]));
      expect(bySession.get(p.y)).toMatchObject({ status: 'absent', effectiveStatus: 'covered', guest: false });
      expect(bySession.get(p.x)).toMatchObject({ status: 'present', effectiveStatus: 'present', guest: true });
      const count = async (domain: unknown) => (await withTenant(db, () => engine.search('attendance', { domain: and(['studentId', '=', p.s], domain as never), limit: 1 }))).total;
      expect(await count(['effectiveStatus', '=', 'absent'])).toBe(0);
      expect(await count(['effectiveStatus', '=', 'covered'])).toBe(1);
      expect(await count(['guest', '=', true])).toBe(1);
      // the student page: own-group counts by effective status, visits apart (one read_group over both keys)
      const grouped = await withTenant(db, () => engine.readGroup('attendance', { domain: ['studentId', '=', p.s], groupBy: ['guest', 'effectiveStatus'] }));
      expect(grouped.groups.map((x) => [x.key, x.count])).toEqual(expect.arrayContaining([[[false, 'covered'], 1], [[true, 'present'], 1]]));
    });
  });
});
