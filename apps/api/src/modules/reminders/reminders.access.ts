/**
 * Who may use the WhatsApp reminders. The rules live in @ecms/shared (canSendReminders / canSendDueReminders) so the
 * web app hides exactly what the API refuses: `reminder:send` (the owner always); money due also needs a money
 * permission (DUES_READ_PERMS) and is never open to a teacher-limited user.
 */
import { ForbiddenException } from '@nestjs/common';
import { canSendDueReminders, REMINDER_SEND_PERM } from '@ecms/shared';
import { assertCan, currentUser } from '../../core/tenancy/tenant-context.js';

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
