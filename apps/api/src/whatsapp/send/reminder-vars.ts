/**
 * OWNER: M2 (sending). ONE student's message computed from the DATABASE (docs/PHASE5-PLAN.md §A «One-click send»): the
 * vars the wa.me text is rendered from — @ecms/shared absenceReminderVars / dueReminderVars / resultReminderVars /
 * examReminderVars, the single-student versions of reminders.service.ts absenceRows / dueRows and of the attendance /
 * exam sheets' rows —, the kind's recipient (reminderPhone for absence / due, reminderRecipients + recipientFor for the
 * marks and exam kinds), the student's numbers, the center's own template of the kind and its name.
 *
 * Nothing here comes from the client: a one-click send carries only {kind, studentId, ref, clientKey}. The caller has
 * validated the reference first (reminders.service.ts reminderRef: the teacher scope, a cancelled session, absent /
 * covered, the marks, a published exam with a score) — null here means the row vanished in between.
 */
import { sql } from 'drizzle-orm';
import {
  REMINDER_TEMPLATE_FIELD, absenceReminderVars, dueReminderVars, examReminderVars, normalizeEgMobile, recipientFor, reminderPhone,
  reminderRecipients, resultReminderVars, type MarkValue, type ReminderKind, type ReminderPhoneSource, type ReminderRef,
} from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { loadCenter, one, type CenterRow } from '../../modules/billing/sql.js';
import { resultsPublicUrl } from '../../modules/marks/results-link.js';

export interface ReminderMessage {
  kind: ReminderKind;
  studentId: number;
  /** the shared *ReminderVars of the kind (the same values the wa.me text uses) */
  vars: Record<string, string>;
  /** the kind's recipient (E.164); null = no mobile number for it */
  phone: string | null;
  /** whose number `phone` is ('student' for absence / due = the guardian has no mobile) */
  phoneSource: ReminderPhoneSource | null;
  /** every mobile of the student (the guardian's, the student's WhatsApp and mobile): /log's allowed numbers */
  numbers: string[];
  /** the center's own text of the kind (center_settings.wa*Template; null = the default) */
  centerTemplate: string | null;
  /** the center's Arabic name (the {center} placeholder) */
  center: string;
}

interface Phones {
  guardianPhone: string | null;
  studentPhone: string | null;
  studentWhatsapp: string | null;
}

const numbersOf = (p: Phones): string[] =>
  [...new Set([p.guardianPhone, p.studentWhatsapp, p.studentPhone].map((x) => normalizeEgMobile(x)).filter((x): x is string => !!x))];

const PHONES = sql`st.guardian_phone as "guardianPhone", st.phone as "studentPhone", st.whatsapp as "studentWhatsapp"`;

const mark = (score: number | null, max: number | null): MarkValue | null => (score === null || max === null ? null : { score, max });

/** The center's template of the kind and its name (center_settings; the tenant's Arabic name when empty). */
function centerOf(c: CenterRow, tenant: Pick<TenantRecord, 'nameAr'>, kind: ReminderKind): Pick<ReminderMessage, 'centerTemplate' | 'center'> {
  return { centerTemplate: c[REMINDER_TEMPLATE_FIELD[kind]] ?? null, center: c.nameAr || tenant.nameAr || '' };
}

/**
 * The message of `kind` about `ref` for one student (see the file comment), or null when the student / session / exam row
 * is gone. `tenant` gives the results link's host (resultsPublicUrl) and the center name's fallback; `centerRow` saves the
 * center_settings read when the caller builds many messages at once (an automatic send's batch).
 */
export async function reminderMessage(
  conn: TenantConn, tenant: Pick<TenantRecord, 'slug' | 'nameAr'>, kind: ReminderKind, studentId: number, ref: ReminderRef, centerRow?: CenterRow,
): Promise<ReminderMessage | null> {
  const center = centerOf(centerRow ?? await loadCenter(conn), tenant, kind);
  switch (kind) {
    case 'absence': {
      if (!ref.sessionId) return null;
      const r = await one<Phones & { studentName: string; guardianName: string | null; groupName: string; date: string; startTime: string }>(conn, sql`
        select st.name_ar as "studentName", st.guardian_name as "guardianName", ${PHONES}, g.name as "groupName",
          to_char(s.date, 'YYYY-MM-DD') as date, to_char(s.start_time, 'HH24:MI') as "startTime"
        from class_sessions s join groups g on g.id = s.group_id join students st on st.id = ${studentId}
        where s.id = ${ref.sessionId}`);
      if (!r) return null;
      const to = reminderPhone(r.guardianPhone, r.studentPhone, r.studentWhatsapp);
      return { kind, studentId, vars: absenceReminderVars(r, center.center), phone: to.phone, phoneSource: to.source, numbers: numbersOf(r), ...center };
    }
    case 'due': {
      const r = await one<Phones & {
        studentName: string; guardianName: string | null; dueNow: number; overdue: number; oldestDueDate: string | null; nextDue: string | null;
      }>(conn, sql`
        select st.name_ar as "studentName", st.guardian_name as "guardianName", ${PHONES},
          coalesce(b.due_now, 0)::float8 as "dueNow", coalesce(b.overdue, 0)::float8 as overdue,
          (select to_char(min(i.due_date), 'YYYY-MM-DD') from installments i
            where i.student_id = st.id and i.state = 'open' and i.residual > 0 and i.due_date <= current_date) as "oldestDueDate",
          (select to_char(min(i.due_date), 'YYYY-MM-DD') from installments i
            where i.student_id = st.id and i.state = 'open' and i.residual > 0 and i.due_date > current_date) as "nextDue"
        from students st left join student_balances b on b.student_id = st.id
        where st.id = ${studentId}`);
      if (!r) return null;
      const to = reminderPhone(r.guardianPhone, r.studentPhone, r.studentWhatsapp);
      return { kind, studentId, vars: dueReminderVars(r, center.center), phone: to.phone, phoneSource: to.source, numbers: numbersOf(r), ...center };
    }
    case 'result':
    case 'result_student': {
      if (!ref.sessionId) return null;
      const r = await one<Phones & {
        studentName: string; guardianName: string | null; groupName: string; subject: string | null; date: string; resultsToken: string;
        recitationScore: number | null; recitationMax: number | null; homeworkScore: number | null; homeworkMax: number | null;
      }>(conn, sql`
        select st.name_ar as "studentName", st.guardian_name as "guardianName", ${PHONES}, st.results_token as "resultsToken",
          g.name as "groupName", sub.name_ar as subject, to_char(s.date, 'YYYY-MM-DD') as date,
          a.recitation_score as "recitationScore", a.recitation_max as "recitationMax", a.homework_score as "homeworkScore", a.homework_max as "homeworkMax"
        from class_sessions s join groups g on g.id = s.group_id left join subjects sub on sub.id = g.subject_id
          join attendance a on a.session_id = s.id and a.student_id = ${studentId}
          join students st on st.id = a.student_id
        where s.id = ${ref.sessionId}`);
      if (!r) return null;
      const vars = resultReminderVars({
        studentName: r.studentName, guardianName: r.guardianName, groupName: r.groupName, subject: r.subject, date: r.date,
        recitation: mark(r.recitationScore, r.recitationMax), homework: mark(r.homeworkScore, r.homeworkMax),
      }, resultsPublicUrl(tenant, r.resultsToken), center.center);
      const phone = recipientFor(kind, reminderRecipients(r.guardianPhone, r.studentPhone, r.studentWhatsapp));
      return { kind, studentId, vars, phone, phoneSource: phone ? (kind === 'result' ? 'guardian' : 'student') : null, numbers: numbersOf(r), ...center };
    }
    case 'exam':
    case 'exam_student': {
      if (!ref.examId) return null;
      const r = await one<Phones & {
        studentName: string; guardianName: string | null; groupName: string; subject: string | null; examTitle: string; examDate: string;
        max: number; score: number | null; resultsToken: string;
      }>(conn, sql`
        select st.name_ar as "studentName", st.guardian_name as "guardianName", ${PHONES}, st.results_token as "resultsToken",
          g.name as "groupName", sub.name_ar as subject, x.title as "examTitle", to_char(x.exam_date, 'YYYY-MM-DD') as "examDate",
          x.max_score as max, er.score
        from exams x join groups g on g.id = x.group_id left join subjects sub on sub.id = g.subject_id
          join exam_results er on er.exam_id = x.id and er.student_id = ${studentId}
          join students st on st.id = er.student_id
        where x.id = ${ref.examId}`);
      if (!r || r.score === null) return null;
      const vars = examReminderVars({
        studentName: r.studentName, guardianName: r.guardianName, groupName: r.groupName, subject: r.subject, examTitle: r.examTitle,
        examDate: r.examDate, score: r.score, max: r.max,
      }, resultsPublicUrl(tenant, r.resultsToken), center.center);
      const phone = recipientFor(kind, reminderRecipients(r.guardianPhone, r.studentPhone, r.studentWhatsapp));
      return { kind, studentId, vars, phone, phoneSource: phone ? (kind === 'exam' ? 'guardian' : 'student') : null, numbers: numbersOf(r), ...center };
    }
    default: {
      const never: never = kind;
      return never;
    }
  }
}
