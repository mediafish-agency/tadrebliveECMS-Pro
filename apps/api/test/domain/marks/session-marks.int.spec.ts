/**
 * Session marks «الدرجات» on the attendance sheet (PUT /api/sessions/:id/attendance, GET the sheet, the engine edit):
 * - keep vs clear (omitted = keep, null = clear) and only the fields sent are applied;
 * - the maximum is copied on the first write and survives a change of the center default;
 * - over the maximum, negative, 3 decimals → marksRejected out_of_range, and the status is still saved;
 * - absent / excused rows (not_present) and a switched-off mark (marks_disabled) are refused; clearing always works;
 * - a status change clears the scores, on the sheet and through an engine edit (the database checks never block it);
 * - a save that carries another student only (what the sheet sends since it stopped re-sending untouched rows) leaves a
 *   student's marks alone, where a stale full-roster save would clear them;
 * - a guest's marks live on the host session's row and go with it when the guest is removed;
 * - a teacher outside the group gets 404; the sheet GET carries the settings, scores, results link and lastSent.
 * Settings changes happen inside a transaction that is rolled back (other spec files share the database).
 * Runs against the local tenant DB (ECMS_DOMAIN_TEST_DB, see ../sessions/fixtures.ts) migrated to 0010.
 */
import '../../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { RESULTS_TOKEN_RE, addDays, type AttendanceMark, type SaveAttendanceResponse } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import type { TenantConn } from '../../../src/db/types.js';
import { attendanceSheet, removeGuestMark, saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { logReminder } from '../../../src/modules/reminders/reminders.service.js';
import { LogReminderSchema } from '../../../src/modules/reminders/reminders.schemas.js';
import {
  RUN, basics, createGroup, createStudents, createTeacher, engine, enroll, failure, openDomainDb, sessionOn, today, type Basics,
} from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const migrated = up && await db.execute(sql`select 1 from information_schema.columns where table_name = 'attendance' and column_name = 'recitation_score'`)
  .then((r) => r.rows.length > 0, () => false);

class Rollback extends Error {}

describe.skipIf(!migrated)('session marks on the attendance sheet', () => {
  let b: Basics;
  let teacherId: number;
  let groupId: number;
  let sid: number;
  let st: number[];

  beforeAll(async () => {
    b = await basics(db);
    teacherId = await createTeacher(db, 'مدرس درجات');
    groupId = await createGroup(db, b, { teacherId });
    st = await createStudents(db, b, 6);
    await enroll(db, groupId, st);
    sid = (await sessionOn(db, groupId, addDays(today, 1)))!.id;
  });
  afterAll(() => end());

  const save = (marks: AttendanceMark[], o: { session?: number; teacher?: number | null; guests?: number[] } = {}) =>
    withTenant(db, () => runInTx((tx) => saveAttendance(tx, o.session ?? sid, marks, o.teacher ?? null, 1, o.guests ?? [])));
  const stored = async (studentId: number, session = sid) =>
    (await db.execute(sql`
      select status, recitation_score as "recitationScore", recitation_max as "recitationMax", homework_score as "homeworkScore", homework_max as "homeworkMax"
      from attendance where session_id = ${session} and student_id = ${studentId}`)).rows[0] as
      { status: string; recitationScore: number | null; recitationMax: number | null; homeworkScore: number | null; homeworkMax: number | null } | undefined;
  /** run `fn` in a transaction that is always rolled back (center settings changes stay invisible to other specs) */
  const rolledBack = (fn: (tx: TenantConn) => Promise<void>) =>
    withTenant(db, () => runInTx(async (tx) => {
      await fn(tx);
      throw new Rollback();
    })).catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });
  const setCenter = (tx: TenantConn, patch: ReturnType<typeof sql>) =>
    tx.execute(sql`insert into center_settings (id, name_ar) values (1, 'مركز') on conflict (id) do nothing`).then(() => tx.execute(sql`update center_settings set ${patch} where id = 1`));

  it('stores a score with the default maximum, keeps it when omitted and clears it on null', async () => {
    const r1 = await save([{ studentId: st[0]!, status: 'present', recitation: 8, homework: 9.5 }]);
    expect(r1.marksRejected).toEqual([]);
    expect(r1.savedMarks).toEqual([{ studentId: st[0], recitationScore: 8, recitationMax: 10, homeworkScore: 9.5, homeworkMax: 10 }]);
    expect(await stored(st[0]!)).toMatchObject({ status: 'present', recitationScore: 8, recitationMax: 10, homeworkScore: 9.5, homeworkMax: 10 });

    // the sheet re-sends every status without scores: kept
    const r2 = await save([{ studentId: st[0]!, status: 'present' }]);
    expect(r2.savedMarks[0]).toMatchObject({ recitationScore: 8, homeworkScore: 9.5 });
    // late keeps them too
    await save([{ studentId: st[0]!, status: 'late' }]);
    expect(await stored(st[0]!)).toMatchObject({ status: 'late', recitationScore: 8, homeworkScore: 9.5 });

    // only the field sent changes; null clears the score and its maximum
    await save([{ studentId: st[0]!, status: 'late', recitation: null }]);
    expect(await stored(st[0]!)).toMatchObject({ recitationScore: null, recitationMax: null, homeworkScore: 9.5, homeworkMax: 10 });
    await save([{ studentId: st[0]!, status: 'late', homework: 7 }]);
    expect(await stored(st[0]!)).toMatchObject({ recitationScore: null, homeworkScore: 7, homeworkMax: 10 });
  });

  it('the copied maximum survives a change of the center default; a new mark takes the new default', async () => {
    await rolledBack(async (tx) => {
      await saveAttendance(tx, sid, [{ studentId: st[1]!, status: 'present', recitation: 9 }], null, 1);
      await setCenter(tx, sql`marks_recitation_max = 20`);
      const r = await saveAttendance(tx, sid, [
        { studentId: st[1]!, status: 'present', recitation: 15 },
        { studentId: st[2]!, status: 'present', recitation: 18 },
      ], null, 1);
      // st1's mark keeps its own maximum (10): 15 is out of range, the old score stays
      expect(r.marksRejected).toEqual([{ studentId: st[1], field: 'recitation', code: 'out_of_range' }]);
      const marks = new Map(r.savedMarks.map((m) => [m.studentId, m]));
      expect(marks.get(st[1]!)).toMatchObject({ recitationScore: 9, recitationMax: 10 });
      expect(marks.get(st[2]!)).toMatchObject({ recitationScore: 18, recitationMax: 20 });
      // cleared and entered again: the new default
      await saveAttendance(tx, sid, [{ studentId: st[1]!, status: 'present', recitation: null }], null, 1);
      const again = await saveAttendance(tx, sid, [{ studentId: st[1]!, status: 'present', recitation: 15 }], null, 1);
      expect(again.marksRejected).toEqual([]);
      expect(again.savedMarks[0]).toMatchObject({ recitationScore: 15, recitationMax: 20 });
    });
  });

  it('refuses out-of-range scores (over the maximum, negative, 3 decimals) and still saves the status', async () => {
    const r = await save([
      { studentId: st[3]!, status: 'present', recitation: 10.01, homework: -1 },
      { studentId: st[4]!, status: 'late', recitation: 7.125, homework: 10 },
    ]);
    expect(r.saved).toBe(2);
    expect(r.marksRejected).toEqual([
      { studentId: st[3], field: 'recitation', code: 'out_of_range' },
      { studentId: st[3], field: 'homework', code: 'out_of_range' },
      { studentId: st[4], field: 'recitation', code: 'out_of_range' },
    ]);
    expect(await stored(st[3]!)).toMatchObject({ status: 'present', recitationScore: null, homeworkScore: null });
    expect(await stored(st[4]!)).toMatchObject({ status: 'late', recitationScore: null, homeworkScore: 10, homeworkMax: 10 });
    // the exact maximum and two decimals are fine
    expect((await save([{ studentId: st[3]!, status: 'present', recitation: 10, homework: 0.25 }])).marksRejected).toEqual([]);
  });

  it('refuses marks on absent / excused rows (not_present) and on a switched-off mark (marks_disabled); clearing always works', async () => {
    const r = await save([
      { studentId: st[5]!, status: 'absent', recitation: 5 },
      { studentId: st[2]!, status: 'excused', homework: 5 },
    ]);
    expect(r.marksRejected).toEqual([
      { studentId: st[5], field: 'recitation', code: 'not_present' },
      { studentId: st[2], field: 'homework', code: 'not_present' },
    ]);
    expect(await stored(st[5]!)).toMatchObject({ status: 'absent', recitationScore: null });

    await rolledBack(async (tx) => {
      await setCenter(tx, sql`marks_homework_enabled = false`);
      const d = await saveAttendance(tx, sid, [{ studentId: st[3]!, status: 'present', recitation: 6, homework: 6 }], null, 1);
      expect(d.marksRejected).toEqual([{ studentId: st[3], field: 'homework', code: 'marks_disabled' }]);
      expect(d.savedMarks[0]).toMatchObject({ recitationScore: 6, homeworkScore: 0.25 });
      const c = await saveAttendance(tx, sid, [{ studentId: st[3]!, status: 'present', homework: null }], null, 1);
      expect(c.marksRejected).toEqual([]);
      expect(c.savedMarks[0]).toMatchObject({ homeworkScore: null, homeworkMax: null });
    });
  });

  it('a status leaving present / late clears both scores (sheet save)', async () => {
    await save([{ studentId: st[4]!, status: 'present', recitation: 4, homework: 3 }]);
    const r = await save([{ studentId: st[4]!, status: 'absent' }]);
    expect(r.savedMarks).toEqual([{ studentId: st[4], recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null }]);
    expect(await stored(st[4]!)).toMatchObject({ status: 'absent', recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null });
  });

  it('a second device: a save of another student only leaves X\'s marks alone (a stale status for X would clear them)', async () => {
    const other = (await sessionOn(db, groupId, addDays(today, 3)))!.id;
    const [x, y] = [st[0]!, st[1]!];
    // device A loaded the sheet with X absent; device B then marks X present with 8
    await save([{ studentId: x, status: 'absent' }], { session: other });
    await save([{ studentId: x, status: 'present', recitation: 8 }], { session: other });
    // device A marks Y: the sheet sends Y only
    const r = await save([{ studentId: y, status: 'present' }], { session: other });
    expect(r.saved).toBe(1);
    expect(await stored(x, other)).toMatchObject({ status: 'present', recitationScore: 8, recitationMax: 10 });
    // what the sheet used to send (every marked row, X with its loaded status) would have cleared them
    await save([{ studentId: x, status: 'absent' }, { studentId: y, status: 'present' }], { session: other });
    expect(await stored(x, other)).toMatchObject({ status: 'absent', recitationScore: null });
  });

  it('an engine edit of the status clears the scores first (beforeUpdate), so the database check never blocks it', async () => {
    await save([{ studentId: st[4]!, status: 'present', recitation: 4, homework: 3 }]);
    const id = ((await db.execute(sql`select id from attendance where session_id = ${sid} and student_id = ${st[4]!}`)).rows[0] as { id: number }).id;
    await withTenant(db, () => engine.update('attendance', id, { status: 'excused' }));
    expect(await stored(st[4]!)).toMatchObject({ status: 'excused', recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null });
    // a present → late edit keeps them
    await save([{ studentId: st[4]!, status: 'present', recitation: 4 }]);
    await withTenant(db, () => engine.update('attendance', id, { status: 'late' }));
    expect(await stored(st[4]!)).toMatchObject({ status: 'late', recitationScore: 4 });
    // a bulk edit of the status is refused (not a `bulkEdit` field) and changes nothing; the PATCH clears them
    await expect(withTenant(db, () => engine.bulk('attendance', { ids: [id], action: 'update', values: { status: 'absent' } }))).rejects.toMatchObject({ response: { code: 'bulk_field_not_allowed' } });
    expect(await stored(st[4]!)).toMatchObject({ status: 'late', recitationScore: 4 });
    await withTenant(db, () => engine.update('attendance', id, { status: 'absent' }));
    expect(await stored(st[4]!)).toMatchObject({ status: 'absent', recitationScore: null });
  });

  it('the database refuses a score over its maximum or on an absent row', async () => {
    const code = (p: Promise<unknown>) => p.then(() => undefined, (e: { code?: string; cause?: { code?: string } }) => e.cause?.code ?? e.code);
    expect(await code(db.execute(sql`update attendance set recitation_score = 11, recitation_max = 10 where session_id = ${sid} and student_id = ${st[3]!}`))).toBe('23514');
    expect(await code(db.execute(sql`update attendance set recitation_score = 1, recitation_max = null where session_id = ${sid} and student_id = ${st[3]!}`))).toBe('23514');
    expect(await code(db.execute(sql`update attendance set recitation_score = 1, recitation_max = 10 where session_id = ${sid} and student_id = ${st[5]!}`))).toBe('23514');
  });

  it('a guest\'s marks live on the host session\'s row and go away with the guest', async () => {
    const otherTeacher = await createTeacher(db, 'مدرس آخر');
    const host = await createGroup(db, b, { teacherId: otherTeacher });
    const hostSession = (await sessionOn(db, host, addDays(today, 1)))!.id;
    const r = await save([{ studentId: st[0]!, status: 'present', recitation: 6 }], { session: hostSession, guests: [st[0]!] });
    expect(r.rejected).toEqual([]);
    expect(r.savedMarks).toEqual([{ studentId: st[0], recitationScore: 6, recitationMax: 10, homeworkScore: null, homeworkMax: null }]);
    expect(await stored(st[0]!, hostSession)).toMatchObject({ recitationScore: 6 });
    // its own group's row is untouched
    expect(await stored(st[0]!)).toMatchObject({ homeworkScore: 7 });
    await withTenant(db, () => runInTx((tx) => removeGuestMark(tx, hostSession, st[0]!, null, { userId: 1, ip: null })));
    expect(await stored(st[0]!, hostSession)).toBeUndefined();
  });

  it('a teacher outside the group gets 404; the group\'s teacher saves marks', async () => {
    const stranger = await createTeacher(db, 'غريب');
    expect(await failure(save([{ studentId: st[3]!, status: 'present', recitation: 5 }], { teacher: stranger }))).toMatchObject({ status: 404 });
    const ok: SaveAttendanceResponse = await save([{ studentId: st[3]!, status: 'present', recitation: 5 }], { teacher: teacherId });
    expect(ok.savedMarks[0]).toMatchObject({ recitationScore: 5 });
  });

  it('the sheet carries the settings, the scores, the results link (only when allowed) and the last message per kind', async () => {
    const plain = await withTenant(db, () => attendanceSheet(tdb(), sid, null, 'ar'));
    expect(plain.session.marks).toEqual({ recitation: { enabled: true, max: 10 }, homework: { enabled: true, max: 10 } });
    // the Arabic subject name for the WhatsApp messages, in the English sheet too
    await db.execute(sql`update subjects set name_en = 'Subject EN' where id = ${b.subjectId}`);
    const english = await withTenant(db, () => attendanceSheet(tdb(), sid, null, 'en'));
    expect(english.session).toMatchObject({ subject: 'Subject EN', subjectAr: expect.stringContaining(RUN) });
    const row = plain.rows.find((r) => r.studentId === st[3])!;
    expect(row).toMatchObject({ recitationScore: 5, recitationMax: 10, homeworkScore: 0.25, homeworkMax: 10, resultsUrl: null, lastSent: {} });

    await db.execute(sql`update students set guardian_phone = ${'+201055' + RUN.slice(-6).replace(/\D/g, '1').padStart(6, '1')} where id = ${st[3]!}`);
    const phone = ((await db.execute(sql`select guardian_phone as p from students where id = ${st[3]!}`)).rows[0] as { p: string }).p;
    const entry = await withTenant(db, () => logReminder(tdb(), LogReminderSchema.parse({
      kind: 'result', studentId: st[3], phone, message: 'درجات', ref: { sessionId: sid },
    }), { teacherId: null, userId: 1 }));
    const full = await withTenant(db, () => attendanceSheet(tdb(), sid, null, 'ar', {
      contacts: true, balances: true, results: { slug: 'test' }, logKinds: ['absence', 'result', 'result_student'],
    }));
    const r2 = full.rows.find((r) => r.studentId === st[3])!;
    expect(r2.resultsUrl).toMatch(/\/s\/[A-Za-z0-9_-]{22}$/);
    expect(r2.resultsUrl!.split('/s/')[1]).toMatch(RESULTS_TOKEN_RE);
    expect(r2.lastSent).toEqual({ result: entry.sentAt });
    // a kind the user may not log is never reported
    const limited = await withTenant(db, () => attendanceSheet(tdb(), sid, null, 'ar', { contacts: true, balances: true, logKinds: ['absence'] }));
    expect(limited.rows.find((r) => r.studentId === st[3])!.lastSent).toEqual({});
  });
});
