import {
  absenceReminderVars, dueReminderVars, reminderKey, reminderTemplate, renderTemplate, whatsappLink,
  type AbsenceReminderRow, type DueReminderRow, type ReminderKind, type ReminderPhoneSource, type ReminderRef,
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
  /** https://wa.me/… with the message, null without a mobile number */
  link: string | null;
  lastSentAt: string | null;
  ref: ReminderRef;
  absence?: Pick<AbsenceReminderRow, 'groupName' | 'date' | 'startTime' | 'sessionId'>;
  due?: Pick<DueReminderRow, 'dueNow' | 'overdue' | 'oldestDueDate' | 'nextDue'>;
}

export function absenceItems(rows: readonly AbsenceReminderRow[], center: ReminderCenter): ReminderItem[] {
  const template = reminderTemplate('absence', center.template);
  return rows.map((r) => {
    const message = renderTemplate(template, absenceReminderVars(r, center.name));
    return {
      key: reminderKey('absence', r.studentId, r.sessionId), kind: 'absence', studentId: r.studentId, studentName: r.studentName, code: r.code,
      guardianName: r.guardianName, phone: r.phone, phoneSource: r.phoneSource, message, link: whatsappLink(r.phone, message),
      lastSentAt: r.lastSentAt, ref: { sessionId: r.sessionId, date: r.date },
      absence: { groupName: r.groupName, date: r.date, startTime: r.startTime, sessionId: r.sessionId },
    };
  });
}

export function dueItems(rows: readonly DueReminderRow[], center: ReminderCenter): ReminderItem[] {
  const template = reminderTemplate('due', center.template);
  return rows.map((r) => {
    const message = renderTemplate(template, dueReminderVars(r, center.name));
    return {
      key: reminderKey('due', r.studentId), kind: 'due', studentId: r.studentId, studentName: r.studentName, code: r.code,
      guardianName: r.guardianName, phone: r.phone, phoneSource: r.phoneSource, message, link: whatsappLink(r.phone, message),
      lastSentAt: r.lastSentAt, ref: { installmentIds: r.installmentIds },
      due: { dueNow: r.dueNow, overdue: r.overdue, oldestDueDate: r.oldestDueDate, nextDue: r.nextDue },
    };
  });
}

/** Apply reminders sent from this screen (not reloaded yet) on top of the server's lastSentAt. */
export function withSent(items: readonly ReminderItem[], sent: ReadonlyMap<string, string>): ReminderItem[] {
  if (!sent.size) return items as ReminderItem[];
  return items.map((i) => (sent.has(i.key) ? { ...i, lastSentAt: sent.get(i.key)! } : i));
}

export const isSent = (i: ReminderItem): boolean => i.lastSentAt !== null;
export const canSend = (i: ReminderItem): boolean => i.link !== null;

/** «لسه ما اتبعتش» filter. */
export function visibleItems(items: readonly ReminderItem[], unsentOnly: boolean): ReminderItem[] {
  return unsentOnly ? items.filter((i) => !isSent(i)) : [...items];
}

/**
 * The rows queue mode walks through, in list order: the selected rows when some are selected, else every row;
 * only rows with a number that were not sent yet.
 */
export function queueOf(items: readonly ReminderItem[], selected: ReadonlySet<string>): ReminderItem[] {
  const picked = selected.size ? items.filter((i) => selected.has(i.key)) : items;
  return picked.filter((i) => canSend(i) && !isSent(i));
}

/** Select-all state of the rows that can be selected (the ones with a number). */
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
