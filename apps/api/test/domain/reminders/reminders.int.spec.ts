/**
 * WhatsApp reminders against a local tenant DB that has the reminder_log migration:
 *   COMPOSE_PROJECT_NAME=int bash scripts/dev-tenant-db.sh wa --reset   (override with ECMS_REMINDERS_TEST_DB=<name>)
 * absences of a date (+ teacher record rule, phone fallback, lastSentAt per session), money due (overdue vs due,
 * 7-day window), the log endpoint's validation and the history. Skipped when the DB or the table is missing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, type AbsenceReminderRow, type DueReminderRow } from '@ecms/shared';
import { devTenantDb, withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { installments, students } from '../../../src/db/tenant.schema.js';
import { registerDomainHooks } from '../../../src/modules/groups/domain-hooks.js';
import { saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { teacherScope } from '../../../src/modules/billing/access.js';
import { assertDuesReminders, assertReminders } from '../../../src/modules/reminders/reminders.access.js';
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
    expect(issues({ ...ok, message: 'x'.repeat(2001) }).map((x) => x.split(':')[0])).toEqual(['message']);
    expect(issues({ ...ok, ref: { foo: 1 } }).length).toBeGreaterThan(0);
    expect(issues({ ...ok, extra: true }).length).toBeGreaterThan(0);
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

  it('counts a dues reminder as sent for 7 days and keeps the installments it was about', async () => {
    const accountant = roleUser('accountant', 9304);
    const [{ installmentIds }] = mine(await withTenant(db, () => dueRows(tdb(), 'overdue'))) as [DueReminderRow];
    const entry = await withTenant(db, () => logReminder(tdb(), parse({
      kind: 'due', studentId: s[0], phone: mobile(1), message: 'مصاريف', ref: { installmentIds: [...installmentIds, ...installmentIds] },
    }), { teacherId: null, userId: 9304 }), accountant);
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
    const all = await withTenant(db, () => reminderHistory(tdb(), s[0]!, 20, null));
    expect(all.map((e) => e.kind)).toEqual(['absence', 'due']);
    expect(all[0]).toMatchObject({ studentId: s[0], ref: { sessionId: g1Session } });
    expect(await withTenant(db, () => reminderHistory(tdb(), s[0]!, 1, null))).toHaveLength(1);
    expect((await withTenant(db, () => reminderHistory(tdb(), s[0]!, 20, t1))).map((e) => e.kind)).toEqual(['absence']);
    expect(await withTenant(db, () => reminderHistory(tdb(), s[0]!, 20, t2))).toEqual([]);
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
    await withTenant(db, () => logReminder(tdb(), parse({ kind: 'due', studentId: lone, phone: mobile(9), message: 'x', ref: {} }), { teacherId: null, userId: 1 }));
    await db.delete(students).where(sql`id = ${lone}`);
    const left = await db.execute(sql`select count(*)::int as n from reminder_log where student_id = ${lone}`);
    expect(left.rows[0]).toEqual({ n: 0 });
  });
});
