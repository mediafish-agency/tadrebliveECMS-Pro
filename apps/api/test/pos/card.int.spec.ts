/**
 * GET API.pos.student(id) (PosController.student / studentCard) against the local tenant DB (ECMS_DOMAIN_TEST_DB):
 * - teacher scope: a teacher sees their own group's session and group only;
 * - money: null for the teacher and the assistant, the balance and the open charges for the secretary;
 * - exams: the last 21 days (today − 20 in, today − 21 out), a member's exam without a result, a past result as a
 *   non-member; none without exam:mark (the accountant);
 * - «حضر في مجموعة أخرى» (coveredBy) on a member's session; a guest's row on another group's session (member false);
 * - the phase from the server's clock; 404 for an unknown student.
 */
import '../core/test-env.js';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { testOwner, withTenant } from '../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../src/core/tenancy/tenant-context.js';
import { saveAttendance } from '../../src/modules/attendance/attendance.service.js';
import { cardStudent, studentCard } from '../../src/modules/pos/card.js';
import { PosController } from '../../src/modules/pos/pos.controller.js';
import {
  RUN, basics, createGroup, createStudents, createTeacher, enroll, failure, openDomainDb, roleUser, sessionOn, today, type Basics,
} from '../domain/sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const ctl = new PosController();

describe.skipIf(!up)('POS student card', () => {
  let b: Basics;
  let tA: number;
  let tB: number;
  /** A1, A2: teacher A, equivalent; B1: teacher B */
  const g = { A1: 0, A2: 0, B1: 0 };
  let s: number;
  let guest: number;

  beforeAll(async () => {
    b = await basics(db);
    tA = await createTeacher(db, 'مدرس البطاقة أ');
    tB = await createTeacher(db, 'مدرس البطاقة ب');
    g.A1 = await createGroup(db, b, { teacherId: tA, name: `أ1 ${RUN}` });
    g.A2 = await createGroup(db, b, { teacherId: tA, name: `أ2 ${RUN}` });
    g.B1 = await createGroup(db, b, { teacherId: tB, name: `ب1 ${RUN}`, schedule: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '18:00', end: '19:30' })) });
    [s, guest] = await createStudents(db, b, 2) as [number, number];
    await enroll(db, g.A1, [s]);
    await enroll(db, g.B1, [s]);
  });
  afterAll(() => end());

  const card = (user = testOwner, id = s) => withTenant(db, () => ctl.student(id), user);

  it('a teacher-limited user: their own group\'s session and group only, no money', async () => {
    const owner = await card();
    expect(owner.sessions.map((x) => x.groupId).sort()).toEqual([g.A1, g.B1].sort());
    expect(owner.groups.map((x) => x.id).sort()).toEqual([g.A1, g.B1].sort());
    const teacherA = await card(roleUser('teacher', 9301, tA));
    expect(teacherA.sessions.map((x) => x.groupId)).toEqual([g.A1]);
    expect(teacherA.groups.map((x) => x.id)).toEqual([g.A1]);
    expect(teacherA.money).toBeNull();
    expect((await card(roleUser('assistant', 9302))).money).toBeNull();
    const sec = await card(roleUser('secretary', 9303));
    expect(sec.money).toMatchObject({ balance: { dueNow: expect.any(Number), credit: expect.any(Number) }, installments: expect.any(Array) });
    expect(sec.money!.installments.every((i) => i.residual > 0)).toBe(true);
    expect(sec.sessions[0]).toMatchObject({ member: true, status: null, phase: expect.stringMatching(/^(upcoming|live|done)$/) });
    expect(sec).toMatchObject({ today, marks: { recitation: { enabled: expect.any(Boolean) } }, lateAfterMin: expect.any(Number) });
  });

  it('exams of the last 21 days: member without a result, a past result as a non-member; none without exam:mark', async () => {
    const ins = async (examDate: string, title: string) => ((await db.execute(sql`
      insert into exams (group_id, title, exam_date, max_score) values (${g.A1}, ${title}, ${examDate}::date, 20) returning id`)).rows[0] as { id: number }).id;
    const todayExam = await ins(today, `اليوم ${RUN}`);
    const in20 = await ins(addDays(today, -20), `قبل 20 ${RUN}`);
    const in21 = await ins(addDays(today, -21), `قبل 21 ${RUN}`);
    const noResult20 = await ins(addDays(today, -20), `بلا نتيجة ${RUN}`);
    await db.execute(sql`insert into exam_results (exam_id, student_id, score, absent, note) values
      (${in20}, ${s}, 14, false, 'جيد'), (${in21}, ${s}, 10, false, null)`);
    const c = await card(roleUser('secretary', 9303));
    const ids = c.exams.map((x) => x.examId);
    expect(ids).toContain(todayExam);
    expect(ids).toContain(in20);
    expect(ids).not.toContain(in21);
    // enrolled today: not a member 20 days ago, and no result there
    expect(ids).not.toContain(noResult20);
    expect(c.exams.find((x) => x.examId === todayExam)).toMatchObject({ member: true, score: null, absent: false, maxScore: 20, publishedAt: null });
    expect(c.exams.find((x) => x.examId === in20)).toMatchObject({ member: false, score: 14, note: 'جيد' });
    // teacher B never sees teacher A's group exams; the accountant has no exam:mark
    expect((await card(roleUser('teacher', 9304, tB))).exams).toEqual([]);
    expect((await card(roleUser('accountant', 9305))).exams).toEqual([]);
  });

  it('coveredBy: the same lesson attended in an equivalent group; a guest\'s row elsewhere is member: false', async () => {
    const own = (await sessionOn(db, g.A1, today))!.id;
    const other = (await sessionOn(db, g.A2, addDays(today, 1)))!.id;
    await db.execute(sql`update class_sessions set lesson_no = 7 where id = any(array[${own}, ${other}]::int[])`);
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, other, [{ studentId: s, status: 'present' }], null, 1, [s])));
    const c = await card();
    expect(c.sessions.find((x) => x.sessionId === own)).toMatchObject({ member: true, status: null, lessonNo: 7, coveredBy: { sessionId: other, hidden: false, lessonNo: 7 } });

    // a guest marked on A1's session today: listed, as a guest
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, own, [{ studentId: guest, status: 'present' }], null, 1, [guest])));
    const gc = await card(testOwner, guest);
    expect(gc.sessions).toEqual([expect.objectContaining({ sessionId: own, member: false, status: 'present', coveredBy: null })]);
    expect(gc.groups).toEqual([]);
  });

  it('the phase from the server\'s clock; 404 for an unknown student', async () => {
    const st = (await withTenant(db, () => cardStudent(tdb(), s, 'ar', true)))!;
    const own = (await sessionOn(db, g.A1, today))!.id;
    const startsAt = new Date(((await db.execute(sql`select starts_at as s from class_sessions where id = ${own}`)).rows[0] as { s: Date }).s);
    const phaseAt = async (minutes: number) => (await withTenant(db, () => studentCard(tdb(), st, {
      lang: 'ar', teacherId: null, contacts: true, exams: false, money: false, tenantId: 1, now: new Date(startsAt.getTime() + minutes * 60_000),
    }))).sessions.find((x) => x.sessionId === own)!.phase;
    expect(await phaseAt(-5)).toBe('upcoming');
    expect(await phaseAt(5)).toBe('live');
    expect(await phaseAt(121)).toBe('done');
    expect(await failure(card(testOwner, 2_000_000_000))).toEqual({ status: 404, code: 'student_not_found' });
  });
});
