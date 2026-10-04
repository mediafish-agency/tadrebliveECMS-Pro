/**
 * WhatsApp reminders against a local tenant DB that has the reminder_log migration:
 *   COMPOSE_PROJECT_NAME=int bash scripts/dev-tenant-db.sh wa --reset   (override with ECMS_REMINDERS_TEST_DB=<name>)
 * absences of a date (+ teacher record rule, phone fallback, lastSentAt per session), money due (overdue vs due,
 * 7-day window), the log endpoint's validation and the history. Skipped when the DB or the table is missing.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  absenceReminderVars, addDays, reminderTemplate, renderTemplate, type AbsenceReminderRow, type DueReminderRow,
} from '@ecms/shared';
import { devTenantDb, withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { installments, students } from '../../../src/db/tenant.schema.js';
import { registerDomainHooks } from '../../../src/modules/groups/domain-hooks.js';
import { attendanceSheet, saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { teacherScope } from '../../../src/modules/billing/access.js';
import { assertDuesReminders, assertReminders } from '../../../src/modules/reminders/reminders.access.js';
import { RemindersController } from '../../../src/modules/reminders/reminders.controller.js';
import { LogReminderSchema, type LogReminderInput } from '../../../src/modules/reminders/reminders.schemas.js';
import { absenceRows, dueRows, logReminder, reminderHistory } from '../../../src/modules/reminders/reminders.service.js';
import type { ReminderSender } from '../../../src/modules/reminders/reminder-senders.js';
import {
  RUN, basics, createGroup, createTeacher, engine, enroll, failure, roleUser, sessionOn, type Basics,
} from '../sessions/fixtures.js';

const DB = process.env['ECMS_REMINDERS_TEST_DB'] ?? 'wa';
const { db, pool } = devTenantDb(DB);
const up = await pool.query('select 1 from reminder_log limit 1').then(() => true, () => false);
if (up) registerDomainHooks();

const PHONE_RUN = String(Date.now() % 1e6).padStart(6, '0');
const mobile = (n: number) => `+2010${PHONE_RUN}${String(n).padStart(2, '0')}`;
const parse = (v: unknown): LogReminderInput => LogReminderSchema.parse(v);

describe.skipIf(!up)(`WhatsApp reminders (tenant DB ecms_t_${DB})`, () => {
  let b: Basics;
  let today: string;
  let date: string;
  let t1: number;
  let t2: number;
  let g1Session: number;
  let g2Session: number;
  /** s1 guardian mobile, s2 guardian landline + own mobile, s3 no number, s4 present, s5 absent in teacher 2's group */
  let s: number[];

  const student = async (i: number, v: Record<string, unknown>) =>
    (await withTenant(db, () => engine.create('student', { nameAr: `طالب تذكير ${RUN} ${i}`, gradeId: b.gradeId, ...v }))).id;

  beforeAll(async () => {
    b = await basics(db);
    today = ((await db.execute(sql`select current_date::text as d`)).rows[0] as { d: string }).d;
    date = addDays(today, 2);
    t1 = await createTeacher(db, 'سامي');
    t2 = await createTeacher(db, 'هالة');
    const g1 = await createGroup(db, b, { teacherId: t1, name: `فيزياء ${RUN}`, defaultPlanId: b.perSessionPlanId });
    const g2 = await createGroup(db, b, { teacherId: t2, name: `أحياء ${RUN}`, defaultPlanId: b.perSessionPlanId });
    s = [
      await student(1, { guardianName: 'محمود سعيد', guardianPhone: mobile(1) }),
      await student(2, { guardianPhone: '0223456789', phone: mobile(2) }),
      await student(3, {}),
      await student(4, { guardianPhone: mobile(4) }),
      await student(5, { guardianPhone: mobile(5) }),
    ];
    await enroll(db, g1, s.slice(0, 4));
    await enroll(db, g2, [s[4]!]);
    g1Session = (await sessionOn(db, g1, date))!.id;
    g2Session = (await sessionOn(db, g2, date))!.id;
    await withTenant(db, () => runInTx(async (tx) => {
      await saveAttendance(tx, g1Session, [
        { studentId: s[0]!, status: 'absent' }, { studentId: s[1]!, status: 'absent' },
        { studentId: s[2]!, status: 'absent' }, { studentId: s[3]!, status: 'present' },
      ], null, 1);
      await saveAttendance(tx, g2Session, [{ studentId: s[4]!, status: 'absent' }], null, 1);
    }));
  });

  afterAll(() => pool.end());

  const mine = <T extends { studentId: number }>(list: T[]) => list.filter((r) => s.includes(r.studentId));

  it('lists the absences of a date with the guardian number, else the student\'s own', async () => {
    const list = mine(await withTenant(db, () => absenceRows(tdb(), date, null)));
    expect(list.map((r) => r.studentId).sort()).toEqual([s[0], s[1], s[2], s[4]].sort());
    const by = new Map(list.map((r) => [r.studentId, r]));
    expect(by.get(s[0]!)).toMatchObject<Partial<AbsenceReminderRow>>({
      phone: mobile(1), phoneSource: 'guardian', guardianName: 'محمود سعيد', sessionId: g1Session, date, startTime: '16:00', lastSentAt: null,
    });
    expect(by.get(s[1]!)).toMatchObject({ phone: mobile(2), phoneSource: 'student' });
    expect(by.get(s[2]!)).toMatchObject({ phone: null, phoneSource: null });
    expect(by.get(s[4]!)).toMatchObject({ sessionId: g2Session, groupName: `أحياء ${RUN}` });
    // nothing on another day
    expect(mine(await withTenant(db, () => absenceRows(tdb(), addDays(date, 1), null)))).toEqual([]);
  });

  it('the attendance sheet carries the Arabic name for the WhatsApp message, also in the English UI', async () => {
    await db.update(students).set({ nameEn: `Reminder student ${RUN}` }).where(sql`id = ${s[0]!}`);
    const sheet = await withTenant(db, () => attendanceSheet(tdb(), g1Session, null, 'en'));
    const row = sheet.rows.find((r) => r.studentId === s[0])!;
    expect(row).toMatchObject({ name: `Reminder student ${RUN}`, nameAr: `طالب تذكير ${RUN} 1`, guardianName: 'محمود سعيد', status: 'absent' });
    const ar = await withTenant(db, () => attendanceSheet(tdb(), g1Session, null, 'ar'));
    expect(ar.rows.find((r) => r.studentId === s[0])).toMatchObject({ name: `طالب تذكير ${RUN} 1`, nameAr: `طالب تذكير ${RUN} 1` });
  });

  it('limits a teacher to the absences of their own sessions', async () => {
    const teacher = roleUser('teacher', 9301, t1);
    const list = mine(await withTenant(db, () => absenceRows(tdb(), date, teacherScope()), teacher));
    expect(list.map((r) => r.studentId).sort()).toEqual([s[0], s[1], s[2]].sort());
  });

  it('logs an absence reminder for that session only and shows it as sent', async () => {
    const secretary = roleUser('secretary', 9302);
    const entry = await withTenant(db, () => logReminder(tdb(), parse({
      kind: 'absence', studentId: s[0], phone: '010' + mobile(1).slice(5), message: '  غاب النهارده  ', ref: { sessionId: g1Session },
    }), { teacherId: null, userId: 9302 }), secretary);
    expect(entry).toMatchObject({ kind: 'absence', studentId: s[0], phone: mobile(1), message: 'غاب النهارده', channel: 'wa_link', sentBy: 9302 });
    expect(entry.ref).toEqual({ sessionId: g1Session, date });
    expect(Date.now() - Date.parse(entry.sentAt)).toBeLessThan(60_000);

    const list = mine(await withTenant(db, () => absenceRows(tdb(), date, null)));
    const sent = list.filter((r) => r.lastSentAt).map((r) => r.studentId);
    expect(sent).toEqual([s[0]]);
    expect(list.find((r) => r.studentId === s[0])!.lastSentAt).toBe(entry.sentAt);
  });

  it('refuses a session outside the teacher\'s groups and unknown students', async () => {
    const other = roleUser('teacher', 9303, t2);
    const body = parse({ kind: 'absence', studentId: s[0], phone: mobile(1), message: 'x', ref: { sessionId: g1Session } });
    expect(await failure(withTenant(db, () => logReminder(tdb(), body, { teacherId: t2, userId: 9303 }), other)))
      .toMatchObject({ status: 404, code: 'session_not_found' });
    expect(await failure(withTenant(db, () => logReminder(tdb(), { ...body, studentId: 2_000_000_000 }, { teacherId: null, userId: 1 }))))
      .toMatchObject({ status: 404, code: 'student_not_found' });
  });

  it('validates the log body', () => {
    const ok = { kind: 'due', studentId: 1, phone: '01012345678', message: 'ادفع', ref: {} };
    expect(LogReminderSchema.safeParse(ok).success).toBe(true);
    const issues = (v: unknown) => (LogReminderSchema.safeParse(v).error?.issues ?? []).map((i) => `${i.path.join('.')}:${i.message}`);
    expect(issues({ ...ok, phone: '0223456789' })).toEqual(['phone:invalid_mobile']);
    expect(issues({ ...ok, kind: 'absence' })).toEqual(['ref.sessionId:session_required']);
    expect(issues({ ...ok, message: '   ' }).map((x) => x.split(':')[0])).toEqual(['message']);
    // over REMINDER_MESSAGE_MAX: refused by the service with a clear 422 (below); the schema only bounds the body
    expect(issues({ ...ok, message: 'x'.repeat(2001) })).toEqual([]);
    expect(issues({ ...ok, message: 'x'.repeat(8001) }).map((x) => x.split(':')[0])).toEqual(['message']);
    expect(issues({ ...ok, ref: { foo: 1 } }).length).toBeGreaterThan(0);
    expect(issues({ ...ok, extra: true }).length).toBeGreaterThan(0);
  });

  it('refuses (422) a reminder that is not about a real absence or a number of the student, and never cuts a long text', async () => {
    const count = async () => ((await db.execute(sql`select count(*)::int as n from reminder_log where student_id = any(${sql.param(s)}::int[])`)).rows[0] as { n: number }).n;
    const before = await count();
    const log = (v: Record<string, unknown>) =>
      failure(withTenant(db, () => logReminder(tdb(), parse({ kind: 'absence', message: 'غاب', ref: { sessionId: g1Session }, ...v }), { teacherId: null, userId: 1 })));
    // s4 was present in that session
    expect(await log({ studentId: s[3], phone: mobile(4) })).toMatchObject({ status: 422, code: 'student_not_absent' });
    // s5 was absent, but in another session
    expect(await log({ studentId: s[4], phone: mobile(5) })).toMatchObject({ status: 422, code: 'student_not_absent' });
    // another student's number / a number the student does not have
    expect(await log({ studentId: s[0], phone: mobile(4) })).toMatchObject({ status: 422, code: 'reminder_phone_mismatch' });
    expect(await log({ studentId: s[2], phone: mobile(1) })).toMatchObject({ status: 422, code: 'reminder_phone_mismatch' });
    // the student's own mobile is fine when the guardian only has a landline (s2), in any format
    await withTenant(db, () => logReminder(tdb(), parse({
      kind: 'absence', studentId: s[1], phone: `0${mobile(2).slice(3)}`, message: 'غاب', ref: { sessionId: g1Session },
    }), { teacherId: null, userId: 1 }));
    expect(await count()).toBe(before + 1);
    await db.execute(sql`delete from reminder_log where student_id = ${s[1]!}`);
    // too long: a clear error, nothing stored (and nothing cut)
    expect(await log({ studentId: s[0], phone: mobile(1), message: 'غ'.repeat(2001) })).toMatchObject({ status: 422, code: 'message_too_long' });
    expect(await count()).toBe(before);
  });

  it('refuses (422) an absence reminder about a cancelled session, and never lists its absences', async () => {
    const [{ state }] = (await db.execute(sql`select state from class_sessions where id = ${g1Session}`)).rows as [{ state: string }];
    await db.execute(sql`update class_sessions set state = 'cancelled' where id = ${g1Session}`);
    try {
      const body = parse({ kind: 'absence', studentId: s[0], phone: mobile(1), message: 'غاب', ref: { sessionId: g1Session } });
      expect(await failure(withTenant(db, () => logReminder(tdb(), body, { teacherId: null, userId: 1 }))))
        .toMatchObject({ status: 422, code: 'session_cancelled' });
      expect(mine(await withTenant(db, () => absenceRows(tdb(), date, null))).map((r) => r.sessionId)).toEqual([g2Session]);
    } finally {
      await db.execute(sql`update class_sessions set state = ${state} where id = ${g1Session}`);
    }
  });

  it('a listed absence renders {time} in 12-hour Arabic, never the 24-hour column', async () => {
    const [row] = mine(await withTenant(db, () => absenceRows(tdb(), date, null))).filter((r) => r.studentId === s[0]);
    expect(row!.startTime).toBe('16:00');
    const vars = absenceReminderVars(row!, 'سنتر');
    expect(vars['time']).toBe('4:00 م');
    expect(renderTemplate(reminderTemplate('absence', null), vars)).toContain('الساعة 4:00 م.');
  });

  it('lists money due: overdue past the grace days vs everything due, with the oldest date and next installment', async () => {
    const [i1, i2] = await withTenant(db, () => runInTx(async (tx) => {
      const rows = await tx.insert(installments).values([
        { studentId: s[0]!, kind: 'extra', dueDate: addDays(today, -30), amount: 500 },
        { studentId: s[1]!, kind: 'extra', dueDate: today, amount: 200 },
        { studentId: s[0]!, kind: 'extra', dueDate: addDays(today, 10), amount: 150 },
      ]).returning({ id: installments.id });
      return rows.map((r) => r.id);
    }));
    const overdue = mine(await withTenant(db, () => dueRows(tdb(), 'overdue')));
    expect(overdue.map((r) => r.studentId)).toEqual([s[0]]);
    expect(overdue[0]).toMatchObject<Partial<DueReminderRow>>({
      dueNow: 500, overdue: 500, oldestDueDate: addDays(today, -30), nextDue: addDays(today, 10), installmentIds: [i1!],
      phone: mobile(1), phoneSource: 'guardian', lastSentAt: null,
    });

    const due = mine(await withTenant(db, () => dueRows(tdb(), 'due')));
    expect(due.map((r) => r.studentId)).toEqual([s[0], s[1]]);
    expect(due[1]).toMatchObject({ dueNow: 200, overdue: 0, oldestDueDate: today, nextDue: null, installmentIds: [i2!], phoneSource: 'student' });
  });

  it('refuses (422) a dues reminder for a student who owes nothing now', async () => {
    // s5 has no installments at all
    const body = parse({ kind: 'due', studentId: s[4], phone: mobile(5), message: 'مصاريف', ref: {} });
    expect(await failure(withTenant(db, () => logReminder(tdb(), body, { teacherId: null, userId: 1 })))).toMatchObject({ status: 422, code: 'nothing_due' });
  });

  it('counts a dues reminder as sent for 7 days and keeps the installments it was about', async () => {
    const accountant = roleUser('accountant', 9304);
    const [{ installmentIds }] = mine(await withTenant(db, () => dueRows(tdb(), 'overdue'))) as [DueReminderRow];
    const [foreign] = mine(await withTenant(db, () => dueRows(tdb(), 'due'))).filter((r) => r.studentId === s[1]).flatMap((r) => r.installmentIds);
    const entry = await withTenant(db, () => logReminder(tdb(), parse({
      kind: 'due', studentId: s[0], phone: mobile(1), message: 'مصاريف', ref: { installmentIds: [...installmentIds, foreign!, ...installmentIds] },
    }), { teacherId: null, userId: 9304 }), accountant);
    // deduplicated, and another student's installment is not kept
    expect(entry.ref).toEqual({ installmentIds });
    expect(mine(await withTenant(db, () => dueRows(tdb(), 'overdue')))[0]!.lastSentAt).toBe(entry.sentAt);

    await db.execute(sql`update reminder_log set sent_at = now() - interval '8 days' where id = ${entry.id}`);
    expect(mine(await withTenant(db, () => dueRows(tdb(), 'overdue')))[0]!.lastSentAt).toBeNull();
  });

  it('a sender that fails records nothing', async () => {
    const failing: ReminderSender = { channel: 'wa_api', deliver: () => Promise.resolve({ status: 'failed' }) };
    const before = await db.execute(sql`select count(*)::int as n from reminder_log where student_id = ${s[1]!}`);
    const body = parse({ kind: 'due', studentId: s[1], phone: mobile(2), message: 'x', ref: {} });
    expect(await failure(withTenant(db, () => logReminder(tdb(), body, { teacherId: null, userId: 1, sender: failing }))))
      .toMatchObject({ status: 502, code: 'reminder_not_sent' });
    const after = await db.execute(sql`select count(*)::int as n from reminder_log where student_id = ${s[1]!}`);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it('returns a student\'s history newest first; a teacher sees only absences of their own sessions', async () => {
    const all = await withTenant(db, () => reminderHistory(tdb(), s[0]!, 20, { teacherId: null, dues: true }));
    // the dues reminder was moved 8 days back above
    expect(all.map((e) => e.kind)).toEqual(['absence', 'due']);
    expect(all[0]).toMatchObject({ studentId: s[0], ref: { sessionId: g1Session } });
    expect(await withTenant(db, () => reminderHistory(tdb(), s[0]!, 1, { teacherId: null, dues: true }))).toHaveLength(1);
    expect((await withTenant(db, () => reminderHistory(tdb(), s[0]!, 20, { teacherId: null, dues: false }))).map((e) => e.kind)).toEqual(['absence']);
    // a teacher never sees money, even if the flag says otherwise
    expect((await withTenant(db, () => reminderHistory(tdb(), s[0]!, 20, { teacherId: t1, dues: true }))).map((e) => e.kind)).toEqual(['absence']);
    expect(await withTenant(db, () => reminderHistory(tdb(), s[0]!, 20, { teacherId: t2, dues: false }))).toEqual([]);
  });

  it('GET /history hides money reminders from users who may not see money due (same rule as /dues)', async () => {
    const history = (user: ReturnType<typeof roleUser>) =>
      withTenant(db, async () => (await new RemindersController().history({ studentId: s[0]!, limit: 20 })).map((e) => e.kind), user);
    expect(await history(roleUser('accountant', 9311))).toEqual(['absence', 'due']);
    expect(await history(roleUser('secretary', 9312))).toEqual(['absence', 'due']);
    const sendOnly = { ...roleUser('assistant', 9313), perms: new Set(['reminder:send', 'student:read']) };
    expect(await history(sendOnly)).toEqual(['absence']);
    const teacherWithMoney = { ...roleUser('teacher', 9314, t1), perms: new Set(['reminder:send', 'payment:read']) };
    expect(await history(teacherWithMoney)).toEqual(['absence']);
    expect(await failure(history(roleUser('assistant', 9315)))).toMatchObject({ status: 403 });
  });

  it('keeps money reminders away from teachers and from roles without a money permission', async () => {
    await withTenant(db, async () => assertDuesReminders(), roleUser('secretary', 9305));
    await withTenant(db, async () => assertDuesReminders(), roleUser('accountant', 9306));
    await withTenant(db, async () => assertReminders(), roleUser('admin', 9307));
    const teacherWithPerm = { ...roleUser('teacher', 9308, t1), perms: new Set(['reminder:send', 'payment:read']) };
    await withTenant(db, async () => assertReminders(), teacherWithPerm);
    expect(await failure(withTenant(db, async () => assertDuesReminders(), teacherWithPerm))).toMatchObject({ status: 403 });
    const sendOnly = { ...roleUser('assistant', 9309), perms: new Set(['reminder:send']) };
    expect(await failure(withTenant(db, async () => assertDuesReminders(), sendOnly))).toMatchObject({ status: 403 });
    expect(await failure(withTenant(db, async () => assertReminders(), roleUser('teacher', 9310, t1)))).toMatchObject({ status: 403 });
  });

  it('deleting a student removes their reminder log', async () => {
    const lone = await student(9, { guardianPhone: mobile(9) });
    await db.execute(sql`insert into reminder_log (kind, student_id, phone, message) values ('due', ${lone}, ${mobile(9)}, 'x')`);
    await db.delete(students).where(sql`id = ${lone}`);
    const left = await db.execute(sql`select count(*)::int as n from reminder_log where student_id = ${lone}`);
    expect(left.rows[0]).toEqual({ n: 0 });
  });
});
