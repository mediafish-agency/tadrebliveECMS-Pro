/**
 * The automatic sends' seam (wa-0, whatsapp/contracts.ts) against the local tenant DB (../domain/sessions/fixtures.ts):
 * without a registered hook every save is exactly as before (nothing called, nothing written); with one — M2's — the
 * calls placed in the save paths fire inside the save's transaction with the right ids: the SHEET save
 * (onAttendanceSaved, never a reception check-in), session marks from the sheet or the reception's PATCH (onMarksSaved,
 * only the students whose marks were written), publishing an exam (onExamPublished, once: not again, not on unpublish).
 * A hook's writes commit with the save; a failing hook is rolled back ALONE (a savepoint) and never fails the save.
 */
import '../core/test-env.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { AttendanceMark } from '@ecms/shared';
import { withTenant } from '../helpers/tenant-ctx.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import type { TenantConn } from '../../src/db/types.js';
import { checkInStudent, saveAttendance, saveStudentMarks } from '../../src/modules/attendance/attendance.service.js';
import { CreateExamsSchema } from '../../src/modules/marks/exams.schemas.js';
import { createExams, setExamPublished } from '../../src/modules/marks/exams.service.js';
import { registerExamHooks } from '../../src/modules/marks/exams.hooks.js';
import { registerWaAutoHooks, runWaAutoHook, type WaAutoHooks } from '../../src/whatsapp/contracts.js';
import { RUN, basics, createGroup, createStudents, createTeacher, enroll, openDomainDb, sessionOn, today, type Basics } from '../domain/sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
if (up) registerExamHooks();

type Call = { hook: keyof WaAutoHooks; e: Record<string, unknown> };
const calls: Call[] = [];
const spy = (onCall?: (tx: TenantConn, c: Call) => Promise<void>): WaAutoHooks => {
  const record = (hook: keyof WaAutoHooks) => async (tx: TenantConn, e: object) => {
    const c = { hook, e: { ...e } as Record<string, unknown> };
    calls.push(c);
    await onCall?.(tx, c);
  };
  return { onAttendanceSaved: record('onAttendanceSaved'), onMarksSaved: record('onMarksSaved'), onExamPublished: record('onExamPublished') };
};

describe.skipIf(!up)('waAutoHooks: the automatic sends\' seam', () => {
  let b: Basics;
  let group = 0;
  let sid = 0;
  let st: number[] = [];

  beforeAll(async () => {
    b = await basics(db);
    const teacherId = await createTeacher(db, 'مدرس واتساب');
    group = await createGroup(db, b, { teacherId, defaultPlanId: b.perSessionPlanId });
    st = await createStudents(db, b, 5);
    await enroll(db, group, st);
    sid = (await sessionOn(db, group, today))!.id;
    await db.execute(sql`create table if not exists wa0_hook_probe (n text)`);
  });
  afterEach(() => {
    registerWaAutoHooks(null);
    calls.length = 0;
  });
  afterAll(async () => {
    await db.execute(sql`drop table if exists wa0_hook_probe`);
    await end();
  });

  const save = (marks: AttendanceMark[]) => withTenant(db, () => runInTx((tx) => saveAttendance(tx, sid, marks, null, 1)));

  it('no hook registered: a save calls nothing and writes nothing more (today\'s behaviour)', async () => {
    const r = await save([{ studentId: st[0]!, status: 'absent' }, { studentId: st[1]!, status: 'present', recitation: 8 }]);
    expect(r.saved).toBe(2);
    expect(calls).toEqual([]);
    expect(await withTenant(db, () => runInTx(async (tx) => {
      await runWaAutoHook('onAttendanceSaved', tx, { sessionId: sid, studentIds: [1], userId: 1 });
      return 'ok';
    }))).toBe('ok');
  });

  it('the sheet save: onAttendanceSaved with every written student, onMarksSaved with the marked ones only', async () => {
    registerWaAutoHooks(spy());
    await save([
      { studentId: st[0]!, status: 'absent' }, { studentId: st[1]!, status: 'present', recitation: 9 },
      { studentId: st[2]!, status: 'present', homework: 7 }, { studentId: st[3]!, status: 'present' },
      // a score refused (an absent student has no marks): not "marked"
      { studentId: st[4]!, status: 'absent', recitation: 5 },
    ]);
    expect(calls.map((c) => c.hook)).toEqual(['onAttendanceSaved', 'onMarksSaved']);
    expect(calls[0]!.e).toEqual({ sessionId: sid, studentIds: expect.arrayContaining(st), userId: 1 });
    expect((calls[0]!.e['studentIds'] as number[]).length).toBe(5);
    expect(calls[1]!.e).toEqual({ sessionId: sid, studentIds: [st[1]!, st[2]!], userId: 1 });
  });

  it('a reception check-in never fires the sheet\'s hook; the reception\'s marks PATCH fires onMarksSaved', async () => {
    registerWaAutoHooks(spy());
    await withTenant(db, () => runInTx((tx) => checkInStudent(tx, sid, { studentId: st[0]! }, null, 1)));
    expect(calls).toEqual([]);
    await withTenant(db, () => runInTx((tx) => saveStudentMarks(tx, sid, st[3]!, { recitation: 6 }, null)));
    expect(calls).toEqual([{ hook: 'onMarksSaved', e: { sessionId: sid, studentIds: [st[3]!], userId: null } }]);
    calls.length = 0;
    // nothing written (a student without a mark on another session would be refused): no call
    await withTenant(db, () => runInTx((tx) => saveStudentMarks(tx, sid, st[3]!, {}, null)));
    expect(calls).toEqual([]);
  });

  it('publishing an exam: once, not again, never on unpublish', async () => {
    registerWaAutoHooks(spy());
    const who = { userId: 1, ip: null };
    const r = await withTenant(db, () => runInTx((tx) => createExams(tx, CreateExamsSchema.parse({
      groupIds: [group], title: `اختبار واتساب ${RUN}`, examDate: today, maxScore: 20, notes: null,
    }), null, who)));
    const examId = r.exams[0]!.id;
    const publish = (on: boolean) => withTenant(db, () => runInTx((tx) => setExamPublished(tx, examId, on, null, who)));
    await publish(true);
    await publish(true);
    await publish(false);
    expect(calls).toEqual([{ hook: 'onExamPublished', e: { examId, userId: 1 } }]);
  });

  it('a hook\'s writes commit with the save; a failing hook rolls back alone and never fails the save', async () => {
    registerWaAutoHooks(spy(async (tx, c) => {
      await tx.execute(sql`insert into wa0_hook_probe (n) values (${c.hook})`);
      if (c.hook === 'onMarksSaved') throw new Error('boom');
    }));
    const r = await save([{ studentId: st[1]!, status: 'present', recitation: 10 }]);
    expect(r.saved).toBe(1);
    expect(r.savedMarks).toEqual([expect.objectContaining({ studentId: st[1]!, recitationScore: 10 })]);
    expect((await db.execute(sql`select n from wa0_hook_probe order by n`)).rows).toEqual([{ n: 'onAttendanceSaved' }]);
    expect((await db.execute(sql`select recitation_score as r from attendance where session_id = ${sid} and student_id = ${st[1]!}`)).rows).toEqual([{ r: 10 }]);
  });
});
