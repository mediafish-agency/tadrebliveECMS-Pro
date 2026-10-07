/**
 * Exams «الاختبارات» (modules/marks/exams.*) against the local tenant DB (../sessions/fixtures.ts, ECMS_DOMAIN_TEST_DB):
 * - the equivalent groups (same teacher, subject and grade, open, in scope) and a series created only in them;
 * - the sheet's roster on the exam date (members then, plus anyone who already has a result), the attendance of the
 *   day, the results link and lastSent only for users who may send results, contacts only with student:read;
 * - the results save: range and decimals, absent with a score refused, not on the sheet refused, empty rows deleted;
 * - publish / unpublish (idempotent, audited);
 * - the engine hooks: the maximum never drops below the highest score, a published exam is not deleted, no generic create;
 * - teacher scope (another teacher's exam is a 404 everywhere) and the seeded grants (assistants mark, never create or publish).
 * Skipped when the database is not reachable.
 */
import '../../core/test-env.js';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { SEEDED_ROLES, addDays, type ExamSheet } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import type { AuthUser } from '../../../src/core/tenancy/tenant-context.js';
import { subjects } from '../../../src/db/tenant.schema.js';
import { saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { ExamsController } from '../../../src/modules/marks/exams.controller.js';
import { registerExamHooks } from '../../../src/modules/marks/exams.hooks.js';
import { CreateExamsSchema } from '../../../src/modules/marks/exams.schemas.js';
import { createExams, examGroups, examSheet, saveExamResults, setExamPublished } from '../../../src/modules/marks/exams.service.js';
import {
  RUN, basics, createGroup, createStudents, createTeacher, engine, enroll, failure, openDomainDb, roleUser, sessionOn, today, type Basics,
} from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
if (up) registerExamHooks();
const controller = new ExamsController();
const who = { userId: 1, ip: null };
const day5 = addDays(today, 5);

describe.skipIf(!up)('exams «الاختبارات»', () => {
  let b: Basics;
  let teacher1: number;
  let teacher2: number;
  let t1: AuthUser;
  let t2: AuthUser;
  /** teacher1's groups: A and B equivalent, C another subject, Closed closed; Other = teacher2 */
  const g = { A: 0, B: 0, C: 0, Closed: 0, Other: 0 };

  beforeAll(async () => {
    b = await basics(db);
    teacher1 = await createTeacher(db, 'مدرس الاختبارات');
    teacher2 = await createTeacher(db, 'مدرس آخر');
    t1 = roleUser('teacher', 9101, teacher1);
    t2 = roleUser('teacher', 9102, teacher2);
    const [s] = await db.insert(subjects).values({ nameAr: `مادة أخرى ${RUN}`, code: `SX${RUN}` }).returning({ id: subjects.id });
    g.A = await createGroup(db, b, { teacherId: teacher1, name: `أ ${RUN}` });
    g.B = await createGroup(db, b, { teacherId: teacher1, name: `ب ${RUN}` });
    g.C = await createGroup(db, b, { teacherId: teacher1, subjectId: s!.id });
    g.Closed = await createGroup(db, b, { teacherId: teacher1 });
    await withTenant(db, () => engine.update('group', g.Closed, { state: 'closed' }));
    g.Other = await createGroup(db, b, { teacherId: teacher2 });
  });
  afterAll(() => end());

  const create = (groupIds: number[], o: { title?: string; maxScore?: number; examDate?: string } = {}, teacherId: number | null = null) =>
    withTenant(db, () => runInTx((tx) => createExams(tx, CreateExamsSchema.parse({
      groupIds, title: o.title ?? `اختبار ${RUN}`, examDate: o.examDate ?? today, maxScore: o.maxScore ?? 20, notes: null,
    }), teacherId, who)));
  const sheet = (examId: number, user?: AuthUser, contacts = true) =>
    withTenant(db, () => examSheet(tdb(), examId, null, 'ar', { contacts, user: user ?? roleUser('admin', 1), tenant: { slug: 'test' } }));
  const save = (examId: number, results: { studentId: number; score: number | null; absent?: boolean; note?: string | null }[], teacherId: number | null = null) =>
    withTenant(db, () => runInTx((tx) => saveExamResults(tx, examId, results.map((r) => ({ absent: false, ...r })), teacherId, who)));
  const publish = (examId: number, on: boolean, teacherId: number | null = null) =>
    withTenant(db, () => runInTx((tx) => setExamPublished(tx, examId, on, teacherId, who)));
  const resultRow = async (examId: number, studentId: number) =>
    (await db.execute(sql`select score, absent, note from exam_results where exam_id = ${examId} and student_id = ${studentId}`)).rows[0] as
      { score: number | null; absent: boolean; note: string | null } | undefined;
  const row = (s: ExamSheet, studentId: number) => s.rows.find((r) => r.studentId === studentId);

  describe('equivalent groups and the series', () => {
    it('GET groups: the group first, then the open groups of the same teacher, subject and grade', async () => {
      const list = await withTenant(db, () => examGroups(tdb(), g.A, null, 'ar'));
      expect(list.map((x) => x.groupId)).toEqual([g.A, g.B]);
      expect(list[0]).toMatchObject({ current: true, members: 0, subject: expect.stringContaining(RUN) });
      expect(list[1]).toMatchObject({ current: false });
      // teacher1 sees the same; teacher2 gets a 404 for teacher1's group
      expect((await withTenant(db, () => examGroups(tdb(), g.A, teacher1, 'ar'))).map((x) => x.groupId)).toEqual([g.A, g.B]);
      expect(await failure(withTenant(db, () => examGroups(tdb(), g.A, teacher2, 'ar')))).toEqual({ status: 404, code: 'group_not_found' });
    });

    it('POST create: one series_key over the equivalent groups, each copy audited', async () => {
      const title = `اختبار الوحدة الأولى ${RUN}`;
      const r = await create([g.A, g.B, g.A], { title });
      expect(r.exams.map((x) => x.groupId)).toEqual([g.A, g.B]);
      const stored = (await db.execute(sql`select group_id as "groupId", series_key as "seriesKey", max_score as "maxScore", published_at as "publishedAt"
        from exams where title = ${title} order by id`)).rows as { groupId: number; seriesKey: string; maxScore: number; publishedAt: unknown }[];
      expect(stored).toHaveLength(2);
      expect(stored.every((x) => x.seriesKey === r.seriesKey && x.maxScore === 20 && x.publishedAt === null)).toBe(true);
      const audits = await db.execute(sql`select count(*)::int as n from audit_log where model = 'exam' and action = 'create'
        and record_id = any(${`{${r.exams.map((x) => x.id).join(',')}}`}::int[])`);
      expect((audits.rows[0] as { n: number }).n).toBe(2);
      // each copy sees the other as a sibling
      const s = await sheet(r.exams[0]!.id);
      expect(s.siblings.map((x) => x.id)).toEqual([r.exams[1]!.id]);
      expect(s.exam).toMatchObject({ title, maxScore: 20, seriesKey: r.seriesKey, publishedAt: null, groupId: g.A });
    });

    it('refuses a group of another subject, a closed group, another teacher\'s group (422 exam_groups_invalid); nothing is created', async () => {
      const title = `مرفوض ${RUN}`;
      for (const [ids, bad] of [[[g.A, g.C], [g.C]], [[g.A, g.Closed], [g.Closed]], [[g.A, g.Other], [g.Other]]] as const) {
        const f = await failure(create([...ids], { title }));
        expect(f).toEqual({ status: 422, code: 'exam_groups_invalid' });
        const e = await create([...ids], { title }).catch((x: { getResponse: () => { details: { groupIds: number[] } } }) => x.getResponse());
        expect((e as { details: { groupIds: number[] } }).details.groupIds).toEqual(bad);
      }
      // a teacher only creates in their own groups
      expect(await failure(create([g.Other], { title }, teacher1))).toEqual({ status: 422, code: 'exam_groups_invalid' });
      expect((await db.execute(sql`select count(*)::int as n from exams where title = ${title}`)).rows[0]).toEqual({ n: 0 });
    });

    it('the request schema: 1–20 groups, max > 0 with ≤ 2 decimals, a title', () => {
      const base = { groupIds: [1], title: 'x', examDate: today, maxScore: 10 };
      expect(CreateExamsSchema.safeParse(base).success).toBe(true);
      expect(CreateExamsSchema.safeParse({ ...base, groupIds: [] }).success).toBe(false);
      expect(CreateExamsSchema.safeParse({ ...base, groupIds: Array.from({ length: 21 }, (_, i) => i + 1) }).success).toBe(false);
      expect(CreateExamsSchema.safeParse({ ...base, maxScore: 0 }).success).toBe(false);
      expect(CreateExamsSchema.safeParse({ ...base, maxScore: 10.125 }).success).toBe(false);
      expect(CreateExamsSchema.safeParse({ ...base, maxScore: 1001 }).success).toBe(false);
      expect(CreateExamsSchema.safeParse({ ...base, title: '  ' }).success).toBe(false);
    });

    it('the generic engine never creates an exam (crud.create false)', async () => {
      expect(await failure(withTenant(db, () => engine.create('exam', { title: 'x', groupId: g.A, examDate: today, maxScore: 10 }))))
        .toMatchObject({ status: 403, code: 'crud_disabled' });
    });
  });

  describe('the sheet and the results', () => {
    let group: number;
    let s1: number; let s2: number; let later: number; let former: number; let outsider: number;
    let examId: number;

    beforeAll(async () => {
      group = await createGroup(db, b, { teacherId: teacher1 });
      [s1, s2, later, former, outsider] = await createStudents(db, b, 5) as [number, number, number, number, number];
      await db.execute(sql`update students set guardian_phone = '01012345678' where id = ${s1}`);
      await enroll(db, group, [s1!, s2!, former!]);
      // joins after the exam date: not on the sheet
      await withTenant(db, () => runInTx((tx) => enrollStudents(tx, group, { studentIds: [later!], startDate: day5 }, 1)));
      examId = (await create([group])).exams[0]!.id;
      const session = await sessionOn(db, group, today);
      await withTenant(db, () => runInTx((tx) => saveAttendance(tx, session!.id, [
        { studentId: s1!, status: 'present' }, { studentId: s2!, status: 'absent' },
      ], null, 1)));
    });

    it('the roster: members on the exam date with the day\'s attendance; a later member is not on it', async () => {
      const s = await sheet(examId);
      expect(s.rows.map((r) => r.studentId).sort()).toEqual([s1, s2, former].sort());
      expect(row(s, s1)).toMatchObject({ member: true, attendance: 'present', score: null, absent: false, note: null, guardianPhone: '01012345678' });
      expect(row(s, s2)).toMatchObject({ member: true, attendance: 'absent' });
      expect(row(s, later)).toBeUndefined();
      expect(s.exam.sessionId).toBe((await sessionOn(db, group, today))!.id);
    });

    it('validates scores: range, decimals, absent with a score, not on the sheet; the rest is saved', async () => {
      const r = await save(examId, [
        { studentId: s1, score: 19.75 },
        { studentId: s2, score: null, absent: true },
        { studentId: former, score: 21 },
        { studentId: later, score: 5 },
        { studentId: outsider, score: 5 },
      ]);
      expect(r).toMatchObject({ saved: 2, removed: 0, maxScore: 20 });
      expect(r.rejected).toEqual(expect.arrayContaining([
        { studentId: former, code: 'out_of_range' }, { studentId: later, code: 'not_on_sheet' }, { studentId: outsider, code: 'not_on_sheet' },
      ]));
      expect(r.rejected).toHaveLength(3);
      expect(await resultRow(examId, s1)).toEqual({ score: 19.75, absent: false, note: null });
      expect(await resultRow(examId, s2)).toEqual({ score: null, absent: true, note: null });

      const bad = await save(examId, [
        { studentId: former, score: -1 }, { studentId: former, score: 8.125 }, { studentId: s2, score: 10, absent: true },
      ]);
      // last row per student wins: former's 8.125 (too many decimals), s2's absent + score
      expect(bad.rejected).toEqual([{ studentId: former, code: 'out_of_range' }, { studentId: s2, code: 'absent_with_score' }]);
      expect(await resultRow(examId, s2)).toEqual({ score: null, absent: true, note: null });
      expect(await save(examId, [{ studentId: former, score: -0.5 }])).toMatchObject({ saved: 0, rejected: [{ studentId: former, code: 'out_of_range' }] });
      // a note alone is kept; 0 and the maximum are in range
      expect(await save(examId, [{ studentId: former, score: null, note: '  سيعيد الاختبار  ' }, { studentId: s1, score: 20 }])).toMatchObject({ saved: 2 });
      expect(await resultRow(examId, former)).toEqual({ score: null, absent: false, note: 'سيعيد الاختبار' });
      expect(await save(examId, [{ studentId: s1, score: 0 }])).toMatchObject({ saved: 1, rejected: [] });
      await save(examId, [{ studentId: s1, score: 19.75 }]);
    });

    it('an empty row (no score, not absent, no note) deletes the result', async () => {
      await save(examId, [{ studentId: s2, score: 7 }]);
      const r = await save(examId, [{ studentId: s2, score: null, absent: false, note: '' }, { studentId: outsider, score: null }]);
      expect(r).toMatchObject({ saved: 0, removed: 1, rejected: [{ studentId: outsider, code: 'not_on_sheet' }] });
      expect(await resultRow(examId, s2)).toBeUndefined();
    });

    it('a student who left keeps their result on the sheet (member false); results links and lastSent follow the user', async () => {
      await save(examId, [{ studentId: former, score: 12, note: null }]);
      await db.execute(sql`update enrollments set state = 'withdrawn', end_date = ${addDays(today, -1)}::date where student_id = ${former} and group_id = ${group}`);
      await db.execute(sql`insert into reminder_log (kind, student_id, phone, message, ref) values
        ('exam', ${s1}, '+201012345678', 'نص', ${JSON.stringify({ examId })}::jsonb),
        ('absence', ${s1}, '+201012345678', 'نص', ${JSON.stringify({ sessionId: 1 })}::jsonb)`);
      const s = await sheet(examId);
      expect(row(s, former)).toMatchObject({ member: false, score: 12 });
      // members first, then the others
      expect(s.rows.at(-1)!.studentId).toBe(former);
      const token = (await db.execute(sql`select results_token as t from students where id = ${s1}`)).rows[0] as { t: string };
      expect(row(s, s1)!.resultsUrl).toMatch(new RegExp(`^https?://test\\.[^/]+/s/${token.t}$`));
      expect(Object.keys(row(s, s1)!.lastSent)).toEqual(['exam']);
      // an assistant cannot send results: no link, no lastSent; without student:read no phones
      const a = await sheet(examId, roleUser('assistant', 2), false);
      expect(row(a, s1)).toMatchObject({ resultsUrl: null, lastSent: {}, guardianPhone: null, phone: null });
    });

    it('publish / unpublish: idempotent, audited; the sheet shows who published', async () => {
      const p = await publish(examId, true);
      expect(p.publishedAt).not.toBeNull();
      expect((await publish(examId, true)).publishedAt).toBe(p.publishedAt);
      expect((await sheet(examId)).exam.publishedAt).toBe(p.publishedAt);
      expect(await publish(examId, false)).toEqual({ publishedAt: null, publishedBy: null });
      expect(await publish(examId, false)).toEqual({ publishedAt: null, publishedBy: null });
      const audits = await db.execute(sql`select changes from audit_log where model = 'exam' and record_id = ${examId} and action = 'update' order by id`);
      expect(audits.rows).toHaveLength(2);
      expect(Object.keys((audits.rows[0] as { changes: Record<string, unknown> }).changes)).toEqual(['publishedAt', 'publishedBy']);
    });

    it('the engine: lowering the maximum below the highest score is refused (409), down to it is fine', async () => {
      const f = await withTenant(db, () => engine.update('exam', examId, { maxScore: 19 })).catch((e: { getStatus: () => number; getResponse: () => unknown }) =>
        ({ status: e.getStatus(), body: e.getResponse() as { code: string; details: { highest: number } } }));
      expect(f).toMatchObject({ status: 409, body: { code: 'exam_max_below_scores', details: { highest: 19.75 } } });
      await withTenant(db, () => engine.update('exam', examId, { maxScore: 19.75, title: `اختبار معدّل ${RUN}` }));
      expect((await sheet(examId)).exam).toMatchObject({ maxScore: 19.75, title: `اختبار معدّل ${RUN}` });
      // over the new maximum is out of range now
      expect((await save(examId, [{ studentId: s2, score: 19.8 }])).rejected).toEqual([{ studentId: s2, code: 'out_of_range' }]);
      await withTenant(db, () => engine.update('exam', examId, { maxScore: 30 }));
    });

    it('the engine: a published exam is not deleted (409); unpublished, it goes with its results', async () => {
      const victim = (await create([group], { title: `للحذف ${RUN}` })).exams[0]!.id;
      await save(victim, [{ studentId: s1, score: 3 }]);
      await publish(victim, true);
      expect(await failure(withTenant(db, () => engine.remove('exam', victim)))).toEqual({ status: 409, code: 'exam_published_delete' });
      expect(await failure(withTenant(db, () => engine.bulk('exam', { action: 'delete', ids: [victim] })))).toMatchObject({ status: 409 });
      await publish(victim, false);
      await withTenant(db, () => engine.remove('exam', victim));
      expect((await db.execute(sql`select count(*)::int as n from exam_results where exam_id = ${victim}`)).rows[0]).toEqual({ n: 0 });
    });

    it('teacher scope: another teacher gets 404 on the sheet, the results, publishing and the engine record', async () => {
      const as = <T>(u: AuthUser, fn: () => Promise<T>) => failure(withTenant(db, fn, u));
      expect(await as(t2, () => controller.sheet(examId))).toEqual({ status: 404, code: 'exam_not_found' });
      expect(await as(t2, () => controller.results(examId, { results: [{ studentId: s1, score: 1, absent: false }] })))
        .toEqual({ status: 404, code: 'exam_not_found' });
      expect(await as(t2, () => controller.publish(examId))).toEqual({ status: 404, code: 'exam_not_found' });
      expect(await as(t2, () => controller.unpublish(examId))).toEqual({ status: 404, code: 'exam_not_found' });
      expect((await as(t2, () => engine.get('exam', examId))).status).toBe(404);
      // the group's own teacher works through the controller (teacherScope from the signed-in user)
      const mine = await withTenant(db, () => controller.sheet(examId), t1);
      expect(mine.exam.id).toBe(examId);
      expect(await withTenant(db, () => controller.results(examId, { results: [{ studentId: s2, score: 15, absent: false }] }), t1))
        .toMatchObject({ saved: 1, rejected: [] });
      // a teacher only sees the siblings in their own scope
      expect((await withTenant(db, () => examGroups(tdb(), group, teacher1, 'ar'))).every((x) => x.groupId !== g.Other)).toBe(true);
    });

    it('the seeded grants: assistants mark but never create, publish or delete; teachers do all four', () => {
      const perms = (role: string) => new Set(SEEDED_ROLES.find((r) => r.key === role)!.permissions);
      const assistant = perms('assistant');
      expect(['exam:read', 'exam:mark', 'exam-result:read'].every((p) => assistant.has(p))).toBe(true);
      expect(['exam:create', 'exam:update', 'exam:delete', 'result:send'].some((p) => assistant.has(p))).toBe(false);
      const teacher = perms('teacher');
      expect(['exam:create', 'exam:update', 'exam:delete', 'exam:mark', 'result:send'].every((p) => teacher.has(p))).toBe(true);
      const accountant = perms('accountant');
      expect(accountant.has('exam:mark') || accountant.has('exam:create')).toBe(false);
    });
  });
});
