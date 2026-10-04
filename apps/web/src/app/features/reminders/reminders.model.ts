import {
  absenceReminderVars, dueReminderVars, reminderKey, reminderPhone, reminderTemplate, reminderTooLong, renderTemplate, whatsappLink,
  type AbsenceReminderRow, type AttendanceSheetRow, type DueReminderRow, type ReminderKind, type ReminderPhoneSource, type ReminderRef,
  type SessionCard,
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
export type SheetReminderSession = Pick<SessionCard, 'id' | 'groupId' | 'groupName' | 'date' | 'startTime' | 'state'>;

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

/** «لسه ما اتبعتش» filter. */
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
