/**
 * The marks messages in the WhatsApp log (POST /api/reminders/log kinds result / result_student / exam / exam_student):
 * - result kinds: a session in scope, not cancelled, the student present or late with a score; the number is the
 *   kind's recipient (the guardian's mobile / the student's own);
 * - exam kinds: an exam in scope, published, the student has a score;
 * - none of them falls through to the dues branch (a student owing money is still refused without marks);
 * - a teacher logs results and absences of their own session, gets 403 for dues and 404 for another teacher's session;
 * - the history shows them, scoped for a teacher.
 * Runs against the local tenant DB (ECMS_DOMAIN_TEST_DB) migrated to 0010.
 */
import '../../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, type ReminderKind } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { installments } from '../../../src/db/tenant.schema.js';
import { saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { RemindersController } from '../../../src/modules/reminders/reminders.controller.js';
import { LogReminderSchema } from '../../../src/modules/reminders/reminders.schemas.js';
import { logReminder } from '../../../src/modules/reminders/reminders.service.js';
import {
  RUN, basics, createGroup, createStudents, createTeacher, enroll, failure, openDomainDb, roleUser, sessionOn, today, type Basics,
} from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const migrated = up && await db.execute(sql`select to_regclass('exam_results') is not null as ok`).then((r) => (r.rows[0] as { ok: boolean }).ok, () => false);
const controller = new RemindersController();
const PHONE_RUN = String(Date.now() % 1e6).padStart(6, '0');
const mobile = (n: number) => `+2011${PHONE_RUN}${String(n).padStart(2, '0')}`;

describe.skipIf(!migrated)('WhatsApp log: marks and exam results', () => {
  let b: Basics;
  let t1: number;
  let t2: number;
  let sid: number;
  let otherSid: number;
  let examId: number;
  let draftId: number;
  /** s0 present with marks, s1 present without marks, s2 absent, s3 guardian number = own number */
  let s: number[];

  beforeAll(async () => {
    b = await basics(db);
    t1 = await createTeacher(db, 'مدرس رسائل');
    t2 = await createTeacher(db, 'مدرس آخر');
    const g1 = await createGroup(db, b, { teacherId: t1 });
    const g2 = await createGroup(db, b, { teacherId: t2 });
    s = await createStudents(db, b, 4);
    await enroll(db, g1, s);
    await db.execute(sql`update students set guardian_phone = ${mobile(1)}, phone = ${mobile(2)} where id = ${s[0]!}`);
    await db.execute(sql`update students set guardian_phone = ${mobile(3)} where id = ${s[1]!}`);
    await db.execute(sql`update students set guardian_phone = ${mobile(4)} where id = ${s[2]!}`);
    await db.execute(sql`update students set guardian_phone = ${mobile(5)}, whatsapp = ${mobile(5)} where id = ${s[3]!}`);
    const date = addDays(today, 1);
    sid = (await sessionOn(db, g1, date))!.id;
    otherSid = (await sessionOn(db, g2, date))!.id;
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, sid, [
      { studentId: s[0]!, status: 'present', recitation: 9 },
      { studentId: s[1]!, status: 'present' },
      { studentId: s[2]!, status: 'absent' },
      { studentId: s[3]!, status: 'late', homework: 7 },
    ], null, 1)));
    examId = ((await db.execute(sql`insert into exams (group_id, title, exam_date, max_score, published_at) values (${g1}, ${`اختبار ${RUN}`}, ${today}::date, 20, now()) returning id`)).rows[0] as { id: number }).id;
    draftId = ((await db.execute(sql`insert into exams (group_id, title, exam_date, max_score) values (${g1}, 'مسودة', ${today}::date, 20) returning id`)).rows[0] as { id: number }).id;
    await db.execute(sql`insert into exam_results (exam_id, student_id, score) values (${examId}, ${s[0]!}, 18), (${draftId}, ${s[0]!}, 10)`);
    await db.execute(sql`insert into exam_results (exam_id, student_id, absent) values (${examId}, ${s[1]!}, true)`);
    // s1 owes money: a marks message must never be accepted because of it (no fallthrough to dues)
    await db.insert(installments).values({ studentId: s[1]!, kind: 'extra', dueDate: addDays(today, -5), amount: 100 });
  });
  afterAll(() => end());

  const body = (kind: ReminderKind, studentId: number, phone: string, ref: Record<string, unknown>) =>
    LogReminderSchema.parse({ kind, studentId, phone, message: 'رسالة', ref });
  const log = (kind: ReminderKind, studentId: number, phone: string, ref: Record<string, unknown>, teacherId: number | null = null) =>
    withTenant(db, () => logReminder(tdb(), body(kind, studentId, phone, ref), { teacherId, userId: 1 }));

  it('the schema needs the session for result kinds and the exam for exam kinds', () => {
    const issues = (v: Record<string, unknown>) => (LogReminderSchema.safeParse({ studentId: 1, phone: '01012345678', message: 'x', ...v }).error?.issues ?? [])
      .map((i) => `${i.path.join('.')}:${i.message}`);
    expect(issues({ kind: 'result', ref: {} })).toEqual(['ref.sessionId:session_required']);
    expect(issues({ kind: 'result_student', ref: {} })).toEqual(['ref.sessionId:session_required']);
    expect(issues({ kind: 'exam', ref: { sessionId: 1 } })).toEqual(['ref.examId:exam_required']);
    expect(issues({ kind: 'exam_student', ref: { examId: 1 } })).toEqual([]);
    expect(issues({ kind: 'grades', ref: {} }).length).toBeGreaterThan(0);
  });

  it('result kinds: logged for a present row with a score, to the kind\'s recipient only', async () => {
    const g = await log('result', s[0]!, mobile(1), { sessionId: sid });
    expect(g).toMatchObject({ kind: 'result', phone: mobile(1), ref: { sessionId: sid, date: addDays(today, 1) } });
    const st = await log('result_student', s[0]!, mobile(2), { sessionId: sid });
    expect(st).toMatchObject({ kind: 'result_student', phone: mobile(2) });
    // the guardian's message to the student's number and the other way round: refused
    expect(await failure(log('result', s[0]!, mobile(2), { sessionId: sid }))).toMatchObject({ status: 422, code: 'reminder_phone_mismatch' });
    expect(await failure(log('result_student', s[0]!, mobile(1), { sessionId: sid }))).toMatchObject({ status: 422, code: 'reminder_phone_mismatch' });
    // the student's own number equal to the guardian's: one message only (the guardian's)
    expect(await log('result', s[3]!, mobile(5), { sessionId: sid })).toMatchObject({ kind: 'result' });
    expect(await failure(log('result_student', s[3]!, mobile(5), { sessionId: sid }))).toMatchObject({ status: 422, code: 'reminder_phone_mismatch' });
  });

  it('result kinds: refused without a score, for an absent row and on a cancelled session — never through the dues branch', async () => {
    expect(await failure(log('result', s[1]!, mobile(3), { sessionId: sid }))).toMatchObject({ status: 422, code: 'no_marks' });
    expect(await failure(log('result', s[2]!, mobile(4), { sessionId: sid }))).toMatchObject({ status: 422, code: 'no_marks' });
    await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${sid}`);
    try {
      expect(await failure(log('result', s[0]!, mobile(1), { sessionId: sid }))).toMatchObject({ status: 422, code: 'session_cancelled' });
    } finally {
      await db.execute(sql`update class_sessions set state = 'done' where id = ${sid}`);
    }
  });

  it('exam kinds: a published exam where the student has a score', async () => {
    const e = await log('exam', s[0]!, mobile(1), { examId });
    expect(e).toMatchObject({ kind: 'exam', ref: { examId, date: today } });
    expect(await log('exam_student', s[0]!, mobile(2), { examId })).toMatchObject({ kind: 'exam_student' });
    expect(await failure(log('exam', s[0]!, mobile(1), { examId: draftId }))).toMatchObject({ status: 422, code: 'exam_not_published' });
    // absent (no score), even though the student owes money
    expect(await failure(log('exam', s[1]!, mobile(3), { examId }))).toMatchObject({ status: 422, code: 'exam_no_score' });
    expect(await failure(log('exam', s[0]!, mobile(1), { examId: 2_000_000_000 }))).toMatchObject({ status: 404, code: 'exam_not_found' });
  });

  it('a teacher logs results and absences of their own session; 403 for dues; 404 for another teacher\'s session or exam', async () => {
    const teacher = roleUser('teacher', 9701, t1);
    const viaController = (kind: ReminderKind, studentId: number, phone: string, ref: Record<string, unknown>, user = teacher) =>
      withTenant(db, async () => controller.log(body(kind, studentId, phone, ref)), user);
    expect(await viaController('result', s[0]!, mobile(1), { sessionId: sid })).toMatchObject({ kind: 'result', sentBy: 9701 });
    expect(await viaController('absence', s[2]!, mobile(4), { sessionId: sid })).toMatchObject({ kind: 'absence' });
    expect(await viaController('exam', s[0]!, mobile(1), { examId })).toMatchObject({ kind: 'exam' });
    expect(await failure(viaController('due', s[1]!, mobile(3), {}))).toMatchObject({ status: 403 });

    const other = roleUser('teacher', 9702, t2);
    expect(await failure(viaController('result', s[0]!, mobile(1), { sessionId: sid }, other))).toMatchObject({ status: 404, code: 'session_not_found' });
    expect(await failure(viaController('absence', s[2]!, mobile(4), { sessionId: sid }, other))).toMatchObject({ status: 404 });
    expect(await failure(viaController('exam', s[0]!, mobile(1), { examId }, other))).toMatchObject({ status: 404, code: 'exam_not_found' });
    expect(otherSid).toBeGreaterThan(0);

    // an assistant (no reminder:send, no result:send) logs nothing; an accountant sends results but not as a teacher
    const assistant = roleUser('assistant', 9703);
    expect(await failure(viaController('result', s[0]!, mobile(1), { sessionId: sid }, assistant))).toMatchObject({ status: 403 });
    expect(await failure(viaController('absence', s[2]!, mobile(4), { sessionId: sid }, assistant))).toMatchObject({ status: 403 });
    expect(await viaController('result', s[0]!, mobile(1), { sessionId: sid }, roleUser('accountant', 9704))).toMatchObject({ kind: 'result' });
  });

  it('the history shows the marks messages; a teacher only their own sessions\' and exams\'', async () => {
    const all = await withTenant(db, () => controller.history({ studentId: s[0]!, limit: 50 }));
    expect(new Set(all.map((e) => e.kind))).toEqual(new Set(['result', 'result_student', 'exam', 'exam_student']));
    const own = await withTenant(db, () => controller.history({ studentId: s[0]!, limit: 50 }), roleUser('teacher', 9705, t1));
    expect(own.length).toBe(all.length);
    const other = await withTenant(db, () => controller.history({ studentId: s[0]!, limit: 50 }), roleUser('teacher', 9706, t2));
    expect(other).toEqual([]);
  });
});
