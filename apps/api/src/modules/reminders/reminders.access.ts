/**
 * Who may use the WhatsApp reminders. The rules live in @ecms/shared (canSendReminders / canSendDueReminders /
 * canLogReminder) so the web app hides exactly what the API refuses: `reminder:send` (the owner always); money due also
 * needs a money permission (DUES_READ_PERMS) and is never open to a teacher-limited user; the marks messages need
 * `result:send`, which also lets a teacher send absences from their own sheets.
 */
import { ForbiddenException } from '@nestjs/common';
import { RESULT_SEND_PERM, REMINDER_SEND_PERM, canLogReminder, canSendDueReminders, type ReminderKind } from '@ecms/shared';
import { assertCan, currentUser } from '../../core/tenancy/tenant-context.js';
import { assertCanAny } from '../billing/access.js';

export function assertReminders(): void {
  assertCan(REMINDER_SEND_PERM);
}

/** May the current user see money due (lists, log, history rows)? */
export function mayRemindDues(): boolean {
  return canSendDueReminders(currentUser());
}

export function assertDuesReminders(): void {
  assertReminders();
  if (!mayRemindDues()) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'payment:read' } });
}

/** POST log: the kind decides (canLogReminder); the teacher scope is applied by the service. */
export function assertLogReminder(kind: ReminderKind): void {
  if (!canLogReminder(currentUser(), kind)) {
    throw new ForbiddenException({ code: 'forbidden', details: { permission: kind === 'due' ? 'payment:read' : kind === 'absence' ? `${REMINDER_SEND_PERM}|${RESULT_SEND_PERM}` : RESULT_SEND_PERM } });
  }
}

/** A student's send history: anyone who may send some kind of message (reminder:send or result:send). */
export function assertReminderHistory(): void {
  assertCanAny(REMINDER_SEND_PERM, RESULT_SEND_PERM);
}
