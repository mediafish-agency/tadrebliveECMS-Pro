import {
  EXAM_KINDS, examReminderVars, recipientFor, reminderKey, reminderRecipients, reminderTemplate, reminderTooLong, renderTemplate, whatsappLink,
  type ExamSheet, type ExamSheetRow, type ReminderKind, type ReminderRef,
} from '@ecms/shared';

/** The two exam kinds: to the guardian ('exam') and to the student ('exam_student'). */
export type ExamKind = (typeof EXAM_KINDS)[number];

/** The center data the messages need: its template per exam kind (null = the default) and its Arabic name. */
export interface ExamWaCenter {
  templates: Partial<Record<ExamKind, string | null>>;
  name: string;
}

/** One WhatsApp result message of one student, rendered. */
export interface ExamWaItem {
  key: string;
  kind: ExamKind;
  studentId: number;
  /** always Arabic */
  studentName: string;
  /** E.164; null without a mobile number for this recipient */
  phone: string | null;
  message: string;
  /** over REMINDER_MESSAGE_MAX: not sendable (the API would refuse to record it) */
  tooLong: boolean;
  /** https://wa.me/… with the message; null without a number or when the text is too long */
  link: string | null;
  ref: ReminderRef;
}

/** The messages of one row: the guardian's and the student's (absent when the user may not send that kind). */
export interface ExamWaRow {
  guardian: ExamWaItem | null;
  student: ExamWaItem | null;
}

/**
 * The exam sheet's WhatsApp results, one builder for both recipients (shared template renderer, the Arabic name, subject
 * and group whatever the UI language). Only for a PUBLISHED exam and only for rows whose score is saved (`scores`: the
 * API records results of scored students of a published exam only); only the kinds the user may log (`canSend`).
 * The student's message is left out when the student has no own mobile or it is the guardian's (one message is enough).
 * A guardian item without a number is kept (link null) so the row can say why; the queue skips it.
 */
export function examWaRows(
  sheet: ExamSheet | null, scores: ReadonlyMap<number, number>, center: ExamWaCenter, canSend: (kind: ReminderKind) => boolean,
): Map<number, ExamWaRow> {
  const out = new Map<number, ExamWaRow>();
  if (!sheet?.exam.publishedAt || !scores.size) return out;
  const kinds = EXAM_KINDS.filter((k) => canSend(k));
  if (!kinds.length) return out;
  const { exam } = sheet;
  for (const row of sheet.rows) {
    const score = scores.get(row.studentId);
    if (score === undefined) continue;
    const to = reminderRecipients(row.guardianPhone, row.phone, row.whatsapp);
    const item = (kind: ExamKind): ExamWaItem | null => {
      if (!kinds.includes(kind)) return null;
      const phone = recipientFor(kind, to);
      if (kind === 'exam_student' && !phone) return null;
      const vars = examReminderVars({
        studentName: row.nameAr, guardianName: row.guardianName, groupName: exam.groupName, subject: exam.subjectAr,
        examTitle: exam.title, examDate: exam.examDate, score, max: exam.maxScore,
      }, row.resultsUrl ?? '', center.name);
      const message = renderTemplate(reminderTemplate(kind, center.templates[kind]), vars);
      const tooLong = reminderTooLong(message);
      return {
        key: reminderKey(kind, row.studentId, exam.id), kind, studentId: row.studentId, studentName: row.nameAr, phone, message, tooLong,
        link: tooLong ? null : whatsappLink(phone, message), ref: { examId: exam.id },
      };
    };
    const r = { guardian: item('exam'), student: item('exam_student') };
    if (r.guardian || r.student) out.set(row.studentId, r);
  }
  return out;
}

/** When each message was last sent: the server's lastSent, overridden by what was sent from this page. */
export function sentAt(row: Pick<ExamSheetRow, 'lastSent'> | undefined, item: ExamWaItem, local: ReadonlyMap<string, string>): string | null {
  return local.get(item.key) ?? row?.lastSent?.[item.kind] ?? null;
}

/**
 * The send-next queue («إرسال للتالي»): every sendable message not sent yet, in sheet order (guardian first, then the
 * student), one tap each. `skip` (Phase 5): messages left out altogether — a number that asked to stop messages.
 */
export function examQueue(
  sheet: ExamSheet | null, rows: ReadonlyMap<number, ExamWaRow>, local: ReadonlyMap<string, string>, skip: (key: string) => boolean = () => false,
): { next: ExamWaItem | null; remaining: number; sent: number; blocked: number } {
  let next: ExamWaItem | null = null;
  let remaining = 0;
  let sent = 0;
  let blocked = 0;
  for (const row of sheet?.rows ?? []) {
    const r = rows.get(row.studentId);
    if (!r) continue;
    for (const item of [r.guardian, r.student]) {
      if (!item || skip(item.key)) continue;
      if (sentAt(row, item, local)) sent++;
      else if (!item.link) blocked++;
      else {
        remaining++;
        next ??= item;
      }
    }
  }
  return { next, remaining, sent, blocked };
}
