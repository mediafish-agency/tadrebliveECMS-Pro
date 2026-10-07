import {
  absenceReminderVars, dueReminderVars, recipientFor, reminderKey, reminderPhone, reminderRecipients, reminderTemplate, reminderTooLong,
  renderTemplate, resultReminderVars, whatsappLink,
  type AbsenceReminderRow, type AttendanceSheet, type AttendanceSheetRow, type DueReminderRow, type MarkValue, type ReminderKind, type ReminderPhoneSource,
  type ReminderRef, type SessionCard,
} from '@ecms/shared';

/** The center data a message needs: its template for the kind and its (Arabic) name. */
export interface ReminderCenter {
  template: string | null;
  name: string;
}

/** One row of the reminders screen (an absence or a student with money due), message already rendered. */
export interface ReminderItem {
  key: string;
  kind: ReminderKind;
  studentId: number;
  studentName: string;
  code: string;
  guardianName: string | null;
  phone: string | null;
  phoneSource: ReminderPhoneSource | null;
  message: string;
  /** the rendered text is over REMINDER_MESSAGE_MAX: not sendable (the API would refuse to record it) */
  tooLong: boolean;
  /** https://wa.me/… with the message; null without a mobile number or when the text is too long */
  link: string | null;
  lastSentAt: string | null;
  /** sent from this screen, but recording it failed (WhatsApp was already open) */
  notLogged: boolean;
  ref: ReminderRef;
  absence?: Pick<AbsenceReminderRow, 'groupName' | 'date' | 'startTime' | 'sessionId'>;
  due?: Pick<DueReminderRow, 'dueNow' | 'overdue' | 'oldestDueDate' | 'nextDue'>;
  /** a marks message ('result' / 'result_student'): the session's marks it carries */
  result?: { sessionId: number; recitation: MarkValue | null; homework: MarkValue | null };
}

/** The message and its link; a text over the limit gets no link, so it can never be opened unrecorded. */
function rendered(template: string, vars: Record<string, string>, phone: string | null): Pick<ReminderItem, 'message' | 'tooLong' | 'link'> {
  const message = renderTemplate(template, vars);
  const tooLong = reminderTooLong(message);
  return { message, tooLong, link: tooLong ? null : whatsappLink(phone, message) };
}

/** One absence → its reminder (also used by the attendance sheet, so both screens send the same text). */
export function absenceItem(r: AbsenceReminderRow, center: ReminderCenter): ReminderItem {
  return {
    key: reminderKey('absence', r.studentId, r.sessionId), kind: 'absence', studentId: r.studentId, studentName: r.studentName, code: r.code,
    guardianName: r.guardianName, phone: r.phone, phoneSource: r.phoneSource,
    ...rendered(reminderTemplate('absence', center.template), absenceReminderVars(r, center.name), r.phone),
    lastSentAt: r.lastSentAt, notLogged: false, ref: { sessionId: r.sessionId, date: r.date },
    absence: { groupName: r.groupName, date: r.date, startTime: r.startTime, sessionId: r.sessionId },
  };
}

export function absenceItems(rows: readonly AbsenceReminderRow[], center: ReminderCenter): ReminderItem[] {
  return rows.map((r) => absenceItem(r, center));
}

export function dueItems(rows: readonly DueReminderRow[], center: ReminderCenter): ReminderItem[] {
  const template = reminderTemplate('due', center.template);
  return rows.map((r) => ({
    key: reminderKey('due', r.studentId), kind: 'due', studentId: r.studentId, studentName: r.studentName, code: r.code,
    guardianName: r.guardianName, phone: r.phone, phoneSource: r.phoneSource,
    ...rendered(template, dueReminderVars(r, center.name), r.phone),
    lastSentAt: r.lastSentAt, notLogged: false, ref: { installmentIds: r.installmentIds },
    due: { dueNow: r.dueNow, overdue: r.overdue, oldestDueDate: r.oldestDueDate, nextDue: r.nextDue },
  }));
}

/**
 * An absent student of the attendance sheet as a reminders row: the Arabic name (guardians always get Arabic, even
 * from the English UI) and the same number rule as /reminders.
 */
export function sheetAbsenceRow(
  row: AttendanceSheetRow, session: Pick<SessionCard, 'id' | 'groupId' | 'groupName' | 'date' | 'startTime'>,
): AbsenceReminderRow {
  const { phone, source } = reminderPhone(row.guardianPhone, row.phone, row.whatsapp);
  return {
    studentId: row.studentId, studentName: row.nameAr, code: row.code, guardianName: row.guardianName ?? null, phone, phoneSource: source,
    groupId: session.groupId, groupName: session.groupName, sessionId: session.id, date: session.date, startTime: session.startTime,
    lastSentAt: null,
  };
}

/** The session fields the attendance sheet's reminders need. */
export type SheetReminderSession = Pick<SessionCard, 'id' | 'groupId' | 'groupName' | 'date' | 'startTime' | 'state'>
  & Partial<Pick<AttendanceSheet['session'], 'subjectAr'>>;

/**
 * A present row's marks messages (kinds 'result' to the guardian, 'result_student' to the student), built from the
 * shared template renderer like every other message: the Arabic name, the row's saved marks and the student's results
 * link. Numbers from reminderRecipients (a landline is no number; the student's number is dropped when it is the
 * guardian's). The guardian's item is kept without a number (the row says why); the student's is left out then.
 */
export function resultItems(
  row: AttendanceSheetRow, marks: { recitation: MarkValue | null; homework: MarkValue | null }, session: SheetReminderSession,
  center: { templates: Partial<Record<ReminderKind, string | null>>; name: string }, link: string, kinds: readonly ReminderKind[] = ['result', 'result_student'],
): ReminderItem[] {
  const recipients = reminderRecipients(row.guardianPhone, row.phone, row.whatsapp);
  const vars = resultReminderVars({
    studentName: row.nameAr, guardianName: row.guardianName ?? null, groupName: session.groupName, subject: session.subjectAr ?? null,
    date: session.date, recitation: marks.recitation, homework: marks.homework,
  }, link, center.name);
  const out: ReminderItem[] = [];
  for (const kind of kinds) {
    const phone = recipientFor(kind, recipients);
    if (!phone && kind === 'result_student') continue;
    out.push({
      key: reminderKey(kind, row.studentId, session.id), kind, studentId: row.studentId, studentName: row.nameAr, code: row.code,
      guardianName: row.guardianName ?? null, phone, phoneSource: phone ? (kind === 'result' ? 'guardian' : 'student') : null,
      ...rendered(reminderTemplate(kind, center.templates[kind]), vars, phone),
      lastSentAt: row.lastSent?.[kind] ?? null, notLogged: false, ref: { sessionId: session.id },
      result: { sessionId: session.id, ...marks },
    });
  }
  return out;
}

/**
 * The attendance sheet's WhatsApp reminders, built exactly like /reminders (`absenceItem`): one per SAVED absent mark
 * (the API records reminders of saved absences only), none at all on a cancelled session (it has no absences to report;
 * the API refuses them). Rows without a link (no mobile number, text over the limit) are kept so the sheet says why.
 */
export function sheetReminderItems(
  rows: readonly AttendanceSheetRow[], savedAbsent: ReadonlySet<number>, session: SheetReminderSession, center: ReminderCenter,
): Map<number, ReminderItem> {
  const out = new Map<number, ReminderItem>();
  if (session.state === 'cancelled' || !savedAbsent.size) return out;
  for (const row of rows) {
    if (savedAbsent.has(row.studentId)) out.set(row.studentId, absenceItem(sheetAbsenceRow(row, session), center));
  }
  return out;
}

/**
 * Every WhatsApp message the attendance sheet offers, by student, in a stable order: the absence message of a SAVED
 * absent mark, or the marks messages of a SAVED present / late row with marks (one message per student per session);
 * only the kinds the user may record (`canLog`, canLogReminder: no unrecorded links); nothing on a cancelled session.
 * The server's last send per kind (row.lastSent) is the sent state.
 */
export function sheetMessageItems(
  rows: readonly AttendanceSheetRow[], saved: { absent: ReadonlySet<number>; results: ReadonlyMap<number, { recitation: MarkValue | null; homework: MarkValue | null }> },
  session: SheetReminderSession, center: { templates: Partial<Record<ReminderKind, string | null>>; name: string },
  canLog: (kind: ReminderKind) => boolean,
): Map<number, ReminderItem[]> {
  const out = new Map<number, ReminderItem[]>();
  if (session.state === 'cancelled') return out;
  const resultKinds = (['result', 'result_student'] as const).filter((k) => canLog(k));
  for (const row of rows) {
    if (saved.absent.has(row.studentId) && canLog('absence')) {
      const item = absenceItem(sheetAbsenceRow(row, session), { template: center.templates.absence ?? null, name: center.name });
      out.set(row.studentId, [{ ...item, lastSentAt: row.lastSent?.absence ?? null }]);
      continue;
    }
    const marks = saved.results.get(row.studentId);
    if (marks && row.resultsUrl && resultKinds.length) {
      const items = resultItems(row, marks, session, center, row.resultsUrl, resultKinds);
      if (items.length) out.set(row.studentId, items);
    }
  }
  return out;
}

/** A reminder sent from this screen: when, and whether POST /api/reminders/log recorded it. */
export interface SentMark {
  at: string;
  logged: boolean;
}

/** Apply reminders sent from this screen (not reloaded yet) on top of the server's lastSentAt. */
export function withSent(items: readonly ReminderItem[], sent: ReadonlyMap<string, SentMark>): ReminderItem[] {
  if (!sent.size) return items as ReminderItem[];
  return items.map((i) => {
    const s = sent.get(i.key);
    return s ? { ...i, lastSentAt: s.at, notLogged: !s.logged } : i;
  });
}

export const isSent = (i: ReminderItem): boolean => i.lastSentAt !== null;
export const canSend = (i: ReminderItem): boolean => i.link !== null;

/** «لم تُرسل بعد» filter. */
export function visibleItems(items: readonly ReminderItem[], unsentOnly: boolean): ReminderItem[] {
  return unsentOnly ? items.filter((i) => !isSent(i)) : [...items];
}

/**
 * The rows queue mode walks through, in list order: the selected rows when some are selected, else every row;
 * only rows that can be sent (a number, a text within the limit) and were not sent yet.
 */
export function queueOf(items: readonly ReminderItem[], selected: ReadonlySet<string>): ReminderItem[] {
  const picked = selected.size ? items.filter((i) => selected.has(i.key)) : items;
  return picked.filter((i) => canSend(i) && !isSent(i));
}

/**
 * What the queue bar says (`kind`):
 * - 'next': `next` is the row to send, `remaining` rows are left in the queue;
 * - 'selectionDone': every selected row is sent, `rest` unsent rows outside the selection can still be sent;
 * - 'blocked': nothing left that can be sent, but `noPhone` / `tooLong` rows were not sent (no number / text too long);
 * - 'done': every row was sent.
 */
export interface QueueStatus {
  kind: 'next' | 'selectionDone' | 'blocked' | 'done';
  next: ReminderItem | null;
  remaining: number;
  rest: number;
  noPhone: number;
  tooLong: number;
}

export function queueStatus(items: readonly ReminderItem[], selected: ReadonlySet<string>): QueueStatus {
  const status: QueueStatus = { kind: 'done', next: null, remaining: 0, rest: 0, noPhone: 0, tooLong: 0 };
  const queue = queueOf(items, selected);
  if (queue.length) return { ...status, kind: 'next', next: queue[0]!, remaining: queue.length };
  const rest = selected.size ? queueOf(items, new Set()).length : 0;
  if (rest) return { ...status, kind: 'selectionDone', rest };
  const stuck = items.filter((i) => !isSent(i) && !canSend(i));
  if (!stuck.length) return status;
  const noPhone = stuck.filter((i) => !i.phone).length;
  return { ...status, kind: 'blocked', noPhone, tooLong: stuck.length - noPhone };
}

/** Select-all state of the rows that can be selected (the ones that can be sent). */
export function selectionState(items: readonly ReminderItem[], selected: ReadonlySet<string>): 'none' | 'some' | 'all' {
  const selectable = items.filter(canSend);
  const n = selectable.filter((i) => selected.has(i.key)).length;
  return n === 0 ? 'none' : n === selectable.length ? 'all' : 'some';
}

/** Keep only selections that still exist (after a reload or a date change). */
export function pruneSelection(items: readonly ReminderItem[], selected: ReadonlySet<string>): Set<string> {
  const keys = new Set(items.filter(canSend).map((i) => i.key));
  return new Set([...selected].filter((k) => keys.has(k)));
}
