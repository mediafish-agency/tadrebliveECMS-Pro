/**
 * PUT API.exams.results: an omitted note keeps the stored one (the reception screen sends the score alone), under the
 * exam lock; null / '' clears it; an empty row (no score, not absent) is deleted only when no note is left — the one
 * sent, or the stored one kept. Local tenant DB (../sessions/fixtures.ts).
 */
import '../../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx } from '../../../src/core/tenancy/tenant-context.js';
import { CreateExamsSchema, SaveExamResultsSchema } from '../../../src/modules/marks/exams.schemas.js';
import { createExams, saveExamResults } from '../../../src/modules/marks/exams.service.js';
import { RUN, basics, createGroup, createStudents, createTeacher, enroll, openDomainDb, today } from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const who = { userId: 1, ip: null };

describe.skipIf(!up)('exam results: an omitted note is kept', () => {
  let examId: number;
  let st: number[];

  beforeAll(async () => {
    const b = await basics(db);
    const teacherId = await createTeacher(db, 'مدرس الملاحظات');
    const g = await createGroup(db, b, { teacherId });
    st = await createStudents(db, b, 2);
    await enroll(db, g, st);
    const created = await withTenant(db, () => runInTx((tx) => createExams(tx, CreateExamsSchema.parse({
      groupIds: [g], title: `اختبار الملاحظات ${RUN}`, examDate: today, maxScore: 20, notes: null,
    }), null, who)));
    examId = created.exams[0]!.id;
  });
  afterAll(() => end());

  /** through the request schema, as the API receives it (an omitted note stays omitted) */
  const save = (results: unknown[]) => withTenant(db, () => runInTx((tx) =>
    saveExamResults(tx, examId, SaveExamResultsSchema.parse({ results }).results, null, who)));
  const row = async (studentId: number) => (await db.execute(sql`
    select score, absent, note from exam_results where exam_id = ${examId} and student_id = ${studentId}`)).rows[0] as
    { score: number | null; absent: boolean; note: string | null } | undefined;

  it('keeps the stored note when the row omits it; null clears it', async () => {
    const s = st[0]!;
    await save([{ studentId: s, score: 12, absent: false, note: 'يحتاج إلى مراجعة' }]);
    expect(await save([{ studentId: s, score: 15, absent: false }])).toMatchObject({ saved: 1, removed: 0, rejected: [] });
    expect(await row(s)).toEqual({ score: 15, absent: false, note: 'يحتاج إلى مراجعة' });
    await save([{ studentId: s, score: null, absent: true }]);
    expect(await row(s)).toEqual({ score: null, absent: true, note: 'يحتاج إلى مراجعة' });
    await save([{ studentId: s, score: 18, absent: false, note: null }]);
    expect(await row(s)).toEqual({ score: 18, absent: false, note: null });
  });

  it('an empty row with the note omitted is kept while a stored note remains, deleted once none is left', async () => {
    const s = st[1]!;
    await save([{ studentId: s, score: 9, absent: false, note: 'غاب عن جزء من الاختبار' }]);
    expect(await save([{ studentId: s, score: null, absent: false }])).toMatchObject({ saved: 1, removed: 0 });
    expect(await row(s)).toEqual({ score: null, absent: false, note: 'غاب عن جزء من الاختبار' });
    expect(await save([{ studentId: s, score: null, absent: false, note: '' }])).toMatchObject({ saved: 0, removed: 1 });
    expect(await row(s)).toBeUndefined();
    // no stored result and no note: nothing to keep, nothing written
    expect(await save([{ studentId: s, score: null, absent: false }])).toMatchObject({ saved: 0, removed: 0 });
  });
});
