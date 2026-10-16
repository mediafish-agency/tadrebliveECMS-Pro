/**
 * WhatsApp reminders (رسائل واتساب لأولياء الأمور): who was absent on a date, who owes money, and the send log (also of
 * the marks messages: session marks «الدرجات» and published exam results, to the guardian and to the student).
 * Messages are always written for Egyptian guardians, so student names are the Arabic ones whatever the UI language.
 * A reminder about an absence counts as sent for that session; a dues reminder counts as sent for
 * DUE_REMINDER_WINDOW_DAYS days.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  DUE_REMINDER_WINDOW_DAYS, EXAM_ERRORS, REMINDER_MESSAGE_MAX, normalizeEgMobile, reminderPhone, reminderTooLong,
  type AbsenceReminderRow, type DueReminderRow, type DueReminderScope, type ReminderKind, type ReminderLastWa, type ReminderLogEntry, type ReminderRef,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError, tableError } from '../../core/http/errors.js';
import { refreshMonthlyChargesQuietly } from '../billing/plans.js';
import { one, pgArray, rows, toIso } from '../billing/sql.js';
import { teacherFilter } from '../attendance/session-cards.js';
import type { LogReminderInput } from './reminders.schemas.js';
import { waLinkSender, type ReminderSender } from './reminder-senders.js';

/** Hard cap on one list (a center with thousands of debtors pages through the overdue scope first). */
const MAX_ROWS = 1000;

/**
 * Phase 5 (M2): a reminder_log row counts as SENT unless it is a WhatsApp Business send (`wa_api`) whose message ended
 * `failed` (refused by Meta, cancelled, expired) — also once that message row is gone (its status kept in
 * reminder_log.wa_status: keepWaStatusSql): the lists' «تم الإرسال» and lastSentAt ignore those. `alias` is the
 * reminder_log alias of the query.
 */
export const sentOk = (alias: string): SQL =>
  sql.raw(`not exists (select 1 from wa_messages wm where wm.id = ${alias}.wa_message_id and wm.status = 'failed')
    and coalesce(${alias}.wa_status, '') <> 'failed'`);

/**
 * Before the messages of these conversations go («حذف المحادثة», retention R25: reminder_log.wa_message_id becomes null),
 * their `wa_api` reminder rows keep the message's status (reminder_log.wa_status): a send Meta refused stays «not sent»
 * for sentOk (Q5-R4). `conversationIds` = an int[] SQL expression.
 */
export const keepWaStatusSql = (conversationIds: SQL): SQL => sql`update reminder_log r set wa_status = m.status
  from wa_messages m where m.id = r.wa_message_id and m.conversation_id = any(${conversationIds})`;

/**
 * Phase 5 (W1's status chips for sends from another tab, device or the automatic sends): the LATEST `wa_api` send of
 * one message whose wa_messages row still exists — `same(alias)` is that message's condition on a reminder_log alias —
 * unless a later reminder_log row of it exists (a wa.me send after it): jsonb {logId, messageId, status, sentAt} or
 * null (shared ReminderLastWa). On (kind, student_id, sent_at) of reminder_log_kind_student_sent_idx; a center without
 * WhatsApp Business has no wa_api row, so it is always null there (and the lists leave the field out).
 */
export const lastWaSql = (same: (alias: string) => SQL): SQL => sql`(
  select jsonb_build_object('logId', w.id, 'messageId', w.wa_message_id, 'status', wm.status,
      'sentAt', to_char(w.sent_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  from reminder_log w join wa_messages wm on wm.id = w.wa_message_id
  where w.channel = 'wa_api' and w.wa_message_id is not null and ${same('w')}
    and not exists (select 1 from reminder_log l where ${same('l')} and (l.sent_at, l.id) > (w.sent_at, w.id))
  order by w.sent_at desc, w.id desc limit 1)`;

/** A list row's lastWa: the field only when there is one (the answer of a center without WhatsApp stays as it was). */
export function withLastWa<T extends object>(row: T, last: ReminderLastWa | null | undefined): T | (T & { lastWa: ReminderLastWa }) {
  return last ? { ...row, lastWa: last } : row;
}

/** A sheet row's lastWa per kind (jsonb object of ReminderLastWa, or null): the field only when it has a kind. */
export function withLastWaKinds<T extends object>(row: T, last: Partial<Record<ReminderKind, ReminderLastWa>> | null | undefined): T | (T & { lastWa: Partial<Record<ReminderKind, ReminderLastWa>> }) {
  return last && Object.keys(last).length ? { ...row, lastWa: last } : row;
}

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

type AbsenceSqlRow = Omit<AbsenceReminderRow, 'phone' | 'phoneSource' | 'lastSentAt' | 'lastWa'> & PhoneCols & { lastSentAt: Date | string | null; lastWa: ReminderLastWa | null };

/**
 * Absent marks of the sessions on `date` (cancelled sessions excluded); a teacher-limited user sees their own sessions
 * only. Filters on the session's date (class_sessions_date_idx), then joins its marks.
 */
export async function absenceRows(conn: TenantConn, date: string, teacherId: number | null): Promise<AbsenceReminderRow[]> {
  const list = await rows<AbsenceSqlRow>(conn, sql`
    select a.student_id as "studentId", st.name_ar as "studentName", st.code, st.guardian_name as "guardianName",
      st.guardian_phone as "guardianPhone", st.phone as "studentPhone", st.whatsapp as "studentWhatsapp",
      s.group_id as "groupId", g.name as "groupName", s.id as "sessionId", s.date, to_char(s.start_time, 'HH24:MI') as "startTime",
      (select max(r.sent_at) from reminder_log r
        where r.kind = 'absence' and r.student_id = a.student_id and r.ref->>'sessionId' = s.id::text and ${sentOk('r')}) as "lastSentAt",
      ${lastWaSql((r) => sql.raw(`${r}.kind = 'absence' and ${r}.student_id = a.student_id and ${r}.ref->>'sessionId' = s.id::text`))} as "lastWa"
    from class_sessions s
    join groups g on g.id = s.group_id
    join attendance a on a.session_id = s.id
    join students st on st.id = a.student_id
    where s.date = ${date}::date and s.state <> 'cancelled' and a.status = 'absent' and ${teacherFilter(teacherId)}
      -- not absent after all: attended this lesson in another group (lesson numbers, ecms_covered_by)
      and ecms_covered_by(a.student_id, s.id) is null
    order by s.start_time, g.name, s.id, st.name_ar, st.id
    limit ${MAX_ROWS}`);
  return list.map(({ lastWa, ...r }) => withLastWa({ ...withPhone(r), lastSentAt: toIso(r.lastSentAt) }, lastWa));
}

type DueSqlRow = Omit<DueReminderRow, 'phone' | 'phoneSource' | 'lastSentAt' | 'lastWa'> & PhoneCols & { lastSentAt: Date | string | null; lastWa: ReminderLastWa | null };

/**
 * Students with money due (amounts from the student_balances view, like the dashboard and the student account):
 * 'overdue' = past the center's grace days, 'due' = due today or earlier. Biggest overdue first.
 */
export async function dueRows(conn: TenantConn, scope: DueReminderScope): Promise<DueReminderRow[]> {
  await refreshMonthlyChargesQuietly(conn); // a month that started today is due even before the daily job ran
  const list = await rows<DueSqlRow>(conn, sql`
    select st.id as "studentId", st.name_ar as "studentName", st.code, st.guardian_name as "guardianName",
      st.guardian_phone as "guardianPhone", st.phone as "studentPhone", st.whatsapp as "studentWhatsapp",
      b.due_now::float8 as "dueNow", b.overdue::float8 as overdue,
      (select min(i.due_date) from installments i
        where i.student_id = st.id and i.state = 'open' and i.residual > 0 and i.due_date > current_date) as "nextDue",
      d.oldest as "oldestDueDate", coalesce(d.ids, '{}'::int[]) as "installmentIds",
      (select max(r.sent_at) from reminder_log r
        where r.kind = 'due' and r.student_id = st.id and r.sent_at > now() - make_interval(days => ${DUE_REMINDER_WINDOW_DAYS}) and ${sentOk('r')}) as "lastSentAt",
      ${lastWaSql((r) => sql`${sql.raw(r)}.kind = 'due' and ${sql.raw(r)}.student_id = st.id and ${sql.raw(r)}.sent_at > now() - make_interval(days => ${DUE_REMINDER_WINDOW_DAYS})`)} as "lastWa"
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
  return list.map(({ lastWa, ...r }) => withLastWa({ ...withPhone(r), lastSentAt: toIso(r.lastSentAt) }, lastWa));
}

interface LogSqlRow extends Omit<ReminderLogEntry, 'sentAt'> {
  sentAt: Date | string;
}

const toEntry = (r: LogSqlRow): ReminderLogEntry => ({ ...r, ref: (r.ref ?? {}) as ReminderRef, sentAt: toIso(r.sentAt)! });

const studentNotFound = () => apiError(404, 'student_not_found', { ar: 'هذا الطالب غير موجود', en: 'Student not found' });
const sessionNotFound = () => apiError(404, 'session_not_found', { ar: 'هذه الحصة غير موجودة', en: 'Session not found' });
const messageTooLong = () => apiError(422, 'message_too_long', {
  ar: `الرسالة أطول من المسموح به (الحد الأقصى لعدد الأحرف: ${REMINDER_MESSAGE_MAX}) — اختصر نص الرسالة من إعدادات المركز`,
  en: `The message is longer than ${REMINDER_MESSAGE_MAX} characters — shorten the text in the center settings`,
}, { max: REMINDER_MESSAGE_MAX });
const phoneNotStudent = () => apiError(422, 'reminder_phone_mismatch', {
  ar: 'هذا الرقم ليس من أرقام الطالب أو ولي أمره', en: 'This number is not one of the student\'s or guardian\'s numbers',
});
const notAbsent = () => apiError(422, 'student_not_absent', {
  ar: 'هذا الطالب غير مسجل غائبًا في هذه الحصة', en: 'This student is not marked absent in this session',
});
const sessionCancelled = () => apiError(422, 'session_cancelled', {
  ar: 'تم إلغاء هذه الحصة، فلا يوجد غياب للإبلاغ عنه', en: 'This session was cancelled, there is no absence to report',
});
const nothingDue = () => apiError(422, 'nothing_due', { ar: 'لا توجد مستحقات على هذا الطالب حاليًا', en: 'This student owes nothing right now' });
const resultsSessionCancelled = () => apiError(422, 'session_cancelled', {
  ar: 'تم إلغاء هذه الحصة، فلا توجد درجات لإرسالها', en: 'This session was cancelled, there are no marks to send',
});
const noMarks = () => apiError(422, 'no_marks', {
  ar: 'لا توجد درجات لهذا الطالب في هذه الحصة', en: 'This student has no marks in this session',
});

interface StudentPhones {
  id: number;
  guardianPhone: string | null;
  phone: string | null;
  whatsapp: string | null;
}

/**
 * The numbers a message may go to: one of the student's mobiles (the guardian's, the student's WhatsApp or mobile),
 * for every kind. The web picks the kind's recipient (reminderPhone for absence / due, reminderRecipients for the marks
 * kinds); the log only checks that the number is the student's or the guardian's.
 */
function allowedNumbers(s: StudentPhones): string[] {
  return [s.guardianPhone, s.whatsapp, s.phone].map((p) => normalizeEgMobile(p)).filter((p): p is string => !!p);
}

/**
 * What the message is about, checked against the data (422 unless it is real) and returned as the stored ref:
 * - absence: a session in the user's scope (teacher record rule, 404), not cancelled, where the student is absent
 *   (not covered by another group's session of the lesson);
 * - due: the student owes money now; only their own installments are kept;
 * - result / result_student: a session in scope, not cancelled, where the student is present or late with a score;
 * - exam / exam_student: an exam in scope (its group's teacher), published, where the student has a score.
 * Exhaustive: a new kind fails to compile until it has its own branch (nothing falls through to dues).
 * Phase 5: also the checks of a one-click send and the re-check of an automatic send (whatsapp/send/**, M2).
 */
export async function reminderRef(conn: TenantConn, input: Pick<LogReminderInput, 'kind' | 'studentId' | 'ref'>, teacherId: number | null): Promise<ReminderRef> {
  const kind = input.kind;
  switch (kind) {
    case 'absence': {
      const s = await one<{ id: number; date: string; cancelled: boolean; absent: boolean }>(conn, sql`
        select s.id, s.date, s.state = 'cancelled' as cancelled, exists (
          select 1 from attendance a where a.session_id = s.id and a.student_id = ${input.studentId} and a.status = 'absent'
            and ecms_covered_by(a.student_id, s.id) is null
        ) as absent
        from class_sessions s join groups g on g.id = s.group_id
        where s.id = ${input.ref.sessionId!} and ${teacherFilter(teacherId)}`);
      if (!s) throw sessionNotFound();
      if (s.cancelled) throw sessionCancelled();
      if (!s.absent) throw notAbsent();
      return { sessionId: s.id, date: s.date };
    }
    case 'due': {
      const ids = [...new Set(input.ref.installmentIds ?? [])];
      const due = await one<{ dueNow: number; ids: number[] }>(conn, sql`
        select coalesce((select b.due_now from student_balances b where b.student_id = ${input.studentId}), 0)::float8 as "dueNow",
          coalesce((select array_agg(i.id order by i.id) from installments i
            where i.student_id = ${input.studentId} and i.id = any(${pgArray(ids)}::int[])), '{}'::int[]) as ids`);
      if (!due || !(due.dueNow > 0)) throw nothingDue();
      const own = new Set(due.ids);
      const installmentIds = ids.filter((i) => own.has(i));
      return {
        ...(input.ref.date ? { date: input.ref.date } : {}),
        ...(installmentIds.length ? { installmentIds } : {}),
      };
    }
    case 'result':
    case 'result_student': {
      const s = await one<{ id: number; date: string; cancelled: boolean; marked: boolean }>(conn, sql`
        select s.id, s.date, s.state = 'cancelled' as cancelled, exists (
          select 1 from attendance a where a.session_id = s.id and a.student_id = ${input.studentId} and a.status in ('present', 'late')
            and (a.recitation_score is not null or a.homework_score is not null)
        ) as marked
        from class_sessions s join groups g on g.id = s.group_id
        where s.id = ${input.ref.sessionId!} and ${teacherFilter(teacherId)}`);
      if (!s) throw sessionNotFound();
      if (s.cancelled) throw resultsSessionCancelled();
      if (!s.marked) throw noMarks();
      return { sessionId: s.id, date: s.date };
    }
    case 'exam':
    case 'exam_student': {
      const x = await one<{ id: number; date: string; published: boolean; scored: boolean }>(conn, sql`
        select x.id, x.exam_date as date, x.published_at is not null as published, exists (
          select 1 from exam_results r where r.exam_id = x.id and r.student_id = ${input.studentId} and r.score is not null
        ) as scored
        from exams x join groups g on g.id = x.group_id
        where x.id = ${input.ref.examId!} and ${teacherId === null ? sql`true` : sql`g.teacher_id = ${teacherId}`}`);
      if (!x) throw tableError(EXAM_ERRORS, 'exam_not_found');
      if (!x.published) throw tableError(EXAM_ERRORS, 'exam_not_published');
      if (!x.scored) throw tableError(EXAM_ERRORS, 'exam_no_score');
      return { examId: x.id, date: x.date };
    }
    default: {
      const unknownKind: never = kind;
      throw apiError(422, 'invalid_kind', undefined, { kind: unknownKind });
    }
  }
}

/**
 * Record a reminder that was just sent (the exact text). Refused (422) unless it is about something real:
 * the number is one of the student's (guardian mobile, WhatsApp or mobile); an absence reminder points at a session
 * the user may see (teacher record rule, 404 otherwise) that was not cancelled (a cancelled session has no absences;
 * /reminders and the sheet never offer one) and in which the student is marked absent (the date is taken from the
 * session); a dues reminder is about a student who owes money now (only their own installments are kept as its ref).
 * A text over REMINDER_MESSAGE_MAX is refused, never cut.
 */
export async function logReminder(
  conn: TenantConn, input: LogReminderInput, opts: { teacherId: number | null; userId: number | null; sender?: ReminderSender },
): Promise<ReminderLogEntry> {
  const student = await one<StudentPhones>(conn, sql`
    select id, guardian_phone as "guardianPhone", phone, whatsapp from students where id = ${input.studentId}`);
  if (!student) throw studentNotFound();
  if (reminderTooLong(input.message)) throw messageTooLong();
  if (!allowedNumbers(student).includes(input.phone)) throw phoneNotStudent();

  const ref = await reminderRef(conn, input, opts.teacherId);

  const sender = opts.sender ?? waLinkSender;
  const delivery = await sender.deliver({ kind: input.kind, studentId: input.studentId, phone: input.phone, message: input.message });
  if (delivery.status === 'failed') {
    throw apiError(502, 'reminder_not_sent', { ar: 'تعذّر إرسال الرسالة. حاول مرة أخرى.', en: 'The message could not be sent, try again' });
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
 * The reminder_log rows (alias `r`) a user may see — the history's rule, also the delivery statuses' (whatsapp/send,
 * M2): money reminders only with `dues` and never for a teacher-limited user, who sees the rows of their own sessions
 * and of their own groups' exams only.
 */
export function reminderLogScope(opts: { teacherId: number | null; dues: boolean }): SQL {
  const kinds = opts.dues && opts.teacherId === null ? sql`true` : sql`r.kind <> 'due'`;
  const own = opts.teacherId === null ? sql`true` : sql`(
    exists (select 1 from class_sessions s join groups g on g.id = s.group_id
      where r.ref ? 'sessionId' and s.id::text = r.ref->>'sessionId' and ${teacherFilter(opts.teacherId)})
    or exists (select 1 from exams x join groups g on g.id = x.group_id
      where r.ref ? 'examId' and x.id::text = r.ref->>'examId' and g.teacher_id = ${opts.teacherId}))`;
  return sql`${kinds} and ${own}`;
}

/**
 * A student's reminders, newest first. Money reminders ('due', with amounts in the text) only when `dues` (the user
 * may see money due: canSendDueReminders) and never for a teacher-limited user, who sees the absence and marks messages
 * of their own sessions and the exam results of their own groups' exams only.
 */
export async function reminderHistory(
  conn: TenantConn, studentId: number, limit: number, opts: { teacherId: number | null; dues: boolean },
): Promise<ReminderLogEntry[]> {
  const scope = reminderLogScope(opts);
  // Phase 5 (M2): a WhatsApp Business send (`wa_api`) carries its message's status (null once its conversation was purged)
  const list = await rows<LogSqlRow>(conn, sql`
    select r.id, r.kind, r.student_id as "studentId", r.phone, r.message, r.ref, r.channel,
      r.sent_by as "sentBy", u.name as "sentByName", r.sent_at as "sentAt", m.status as "waStatus"
    from reminder_log r left join users u on u.id = r.sent_by left join wa_messages m on m.id = r.wa_message_id
    where r.student_id = ${studentId} and ${scope}
    order by r.sent_at desc, r.id desc
    limit ${limit}`);
  return list.map((r) => {
    const { waStatus, ...e } = toEntry(r);
    return e.channel === 'wa_api' ? { ...e, waStatus: waStatus ?? null } : e;
  });
}
