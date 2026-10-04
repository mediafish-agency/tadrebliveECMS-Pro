/**
 * WhatsApp reminders (رسائل واتساب لأولياء الأمور): who was absent on a date, who owes money, and the send log.
 * Messages are always written for Egyptian guardians, so student names are the Arabic ones whatever the UI language.
 * A reminder about an absence counts as sent for that session; a dues reminder counts as sent for
 * DUE_REMINDER_WINDOW_DAYS days.
 */
import { sql } from 'drizzle-orm';
import {
  DUE_REMINDER_WINDOW_DAYS, reminderPhone,
  type AbsenceReminderRow, type DueReminderRow, type DueReminderScope, type ReminderLogEntry, type ReminderRef,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { one, rows, toIso } from '../billing/sql.js';
import { teacherFilter } from '../attendance/session-cards.js';
import type { LogReminderInput } from './reminders.schemas.js';
import { waLinkSender, type ReminderSender } from './reminder-senders.js';

/** Hard cap on one list (a center with thousands of debtors pages through the overdue scope first). */
const MAX_ROWS = 1000;

interface PhoneCols {
  guardianPhone: string | null;
  studentPhone: string | null;
  studentWhatsapp: string | null;
}

/** Replace the raw phone columns with the number the reminder goes to (+ whose it is). */
function withPhone<T extends PhoneCols>(r: T): Omit<T, keyof PhoneCols> & Pick<AbsenceReminderRow, 'phone' | 'phoneSource'> {
  const { guardianPhone, studentPhone, studentWhatsapp, ...rest } = r;
  const { phone, source } = reminderPhone(guardianPhone, studentPhone, studentWhatsapp);
  return { ...rest, phone, phoneSource: source };
}

type AbsenceSqlRow = Omit<AbsenceReminderRow, 'phone' | 'phoneSource' | 'lastSentAt'> & PhoneCols & { lastSentAt: Date | string | null };

/** Absent marks on `date` (cancelled sessions excluded); a teacher-limited user sees their own sessions only. */
export async function absenceRows(conn: TenantConn, date: string, teacherId: number | null): Promise<AbsenceReminderRow[]> {
  const list = await rows<AbsenceSqlRow>(conn, sql`
    select a.student_id as "studentId", st.name_ar as "studentName", st.code, st.guardian_name as "guardianName",
      st.guardian_phone as "guardianPhone", st.phone as "studentPhone", st.whatsapp as "studentWhatsapp",
      s.group_id as "groupId", g.name as "groupName", s.id as "sessionId", s.date, to_char(s.start_time, 'HH24:MI') as "startTime",
      (select max(r.sent_at) from reminder_log r
        where r.kind = 'absence' and r.student_id = a.student_id and r.ref->>'sessionId' = s.id::text) as "lastSentAt"
    from attendance a
    join class_sessions s on s.id = a.session_id
    join groups g on g.id = s.group_id
    join students st on st.id = a.student_id
    where a.session_date = ${date}::date and a.status = 'absent' and s.state <> 'cancelled' and ${teacherFilter(teacherId)}
    order by s.start_time, g.name, s.id, st.name_ar, st.id
    limit ${MAX_ROWS}`);
  return list.map((r) => ({ ...withPhone(r), lastSentAt: toIso(r.lastSentAt) }));
}

type DueSqlRow = Omit<DueReminderRow, 'phone' | 'phoneSource' | 'lastSentAt'> & PhoneCols & { lastSentAt: Date | string | null };

/**
 * Students with money due (amounts from the student_balances view, like the dashboard and the student account):
 * 'overdue' = past the center's grace days, 'due' = due today or earlier. Biggest overdue first.
 */
export async function dueRows(conn: TenantConn, scope: DueReminderScope): Promise<DueReminderRow[]> {
  const list = await rows<DueSqlRow>(conn, sql`
    select st.id as "studentId", st.name_ar as "studentName", st.code, st.guardian_name as "guardianName",
      st.guardian_phone as "guardianPhone", st.phone as "studentPhone", st.whatsapp as "studentWhatsapp",
      b.due_now::float8 as "dueNow", b.overdue::float8 as overdue,
      (select min(i.due_date) from installments i
        where i.student_id = st.id and i.state = 'open' and i.residual > 0 and i.due_date > current_date) as "nextDue",
      d.oldest as "oldestDueDate", coalesce(d.ids, '{}'::int[]) as "installmentIds",
      (select max(r.sent_at) from reminder_log r
        where r.kind = 'due' and r.student_id = st.id and r.sent_at > now() - make_interval(days => ${DUE_REMINDER_WINDOW_DAYS})) as "lastSentAt"
    from student_balances b
    join students st on st.id = b.student_id
    left join lateral (
      select min(i.due_date) as oldest, array_agg(i.id order by i.due_date, i.id) as ids
      from installments i
      where i.student_id = st.id and i.state = 'open' and i.residual > 0 and i.due_date <= current_date
    ) d on true
    where ${scope === 'overdue' ? sql`b.overdue > 0` : sql`b.due_now > 0`}
    order by b.overdue desc, b.due_now desc, st.name_ar, st.id
    limit ${MAX_ROWS}`);
  return list.map((r) => ({ ...withPhone(r), lastSentAt: toIso(r.lastSentAt) }));
}

interface LogSqlRow extends Omit<ReminderLogEntry, 'sentAt'> {
  sentAt: Date | string;
}

const toEntry = (r: LogSqlRow): ReminderLogEntry => ({ ...r, ref: (r.ref ?? {}) as ReminderRef, sentAt: toIso(r.sentAt)! });

const studentNotFound = () => apiError(404, 'student_not_found', { ar: 'الطالب ده مش موجود', en: 'Student not found' });
const sessionNotFound = () => apiError(404, 'session_not_found', { ar: 'الحصة دي مش موجودة', en: 'Session not found' });

/**
 * Record a reminder that was just sent (the exact text). An absence reminder must point at a session the user may
 * see (teacher record rule); the absence date is taken from the session.
 */
export async function logReminder(
  conn: TenantConn, input: LogReminderInput, opts: { teacherId: number | null; userId: number | null; sender?: ReminderSender },
): Promise<ReminderLogEntry> {
  const student = await one<{ id: number }>(conn, sql`select id from students where id = ${input.studentId}`);
  if (!student) throw studentNotFound();

  let ref: ReminderRef = {};
  if (input.kind === 'absence') {
    const s = await one<{ id: number; date: string }>(conn, sql`
      select s.id, s.date from class_sessions s join groups g on g.id = s.group_id
      where s.id = ${input.ref.sessionId!} and ${teacherFilter(opts.teacherId)}`);
    if (!s) throw sessionNotFound();
    ref = { sessionId: s.id, date: s.date };
  } else {
    ref = {
      ...(input.ref.date ? { date: input.ref.date } : {}),
      ...(input.ref.installmentIds?.length ? { installmentIds: [...new Set(input.ref.installmentIds)] } : {}),
    };
  }

  const sender = opts.sender ?? waLinkSender;
  const delivery = await sender.deliver({ kind: input.kind, studentId: input.studentId, phone: input.phone, message: input.message });
  if (delivery.status === 'failed') {
    throw apiError(502, 'reminder_not_sent', { ar: 'الرسالة ما اتبعتتش، جرّب تاني', en: 'The message could not be sent, try again' });
  }

  const row = await one<LogSqlRow>(conn, sql`
    with ins as (
      insert into reminder_log (kind, student_id, phone, message, ref, channel, sent_by)
      values (${input.kind}, ${input.studentId}, ${input.phone}, ${input.message}, ${JSON.stringify(ref)}::jsonb, ${sender.channel}, ${opts.userId}::int)
      returning *
    )
    select ins.id, ins.kind, ins.student_id as "studentId", ins.phone, ins.message, ins.ref, ins.channel,
      ins.sent_by as "sentBy", u.name as "sentByName", ins.sent_at as "sentAt"
    from ins left join users u on u.id = ins.sent_by`);
  return toEntry(row!);
}

/**
 * A student's reminders, newest first. A teacher-limited user only sees absence reminders of their own sessions
 * (no money).
 */
export async function reminderHistory(conn: TenantConn, studentId: number, limit: number, teacherId: number | null): Promise<ReminderLogEntry[]> {
  const scope = teacherId === null ? sql`true` : sql`r.kind = 'absence' and exists (
    select 1 from class_sessions s join groups g on g.id = s.group_id
    where s.id::text = r.ref->>'sessionId' and ${teacherFilter(teacherId)})`;
  const list = await rows<LogSqlRow>(conn, sql`
    select r.id, r.kind, r.student_id as "studentId", r.phone, r.message, r.ref, r.channel,
      r.sent_by as "sentBy", u.name as "sentByName", r.sent_at as "sentAt"
    from reminder_log r left join users u on u.id = r.sent_by
    where r.student_id = ${studentId} and ${scope}
    order by r.sent_at desc, r.id desc
    limit ${limit}`);
  return list.map(toEntry);
}
