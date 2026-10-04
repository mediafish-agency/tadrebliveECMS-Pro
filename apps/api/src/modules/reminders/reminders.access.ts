/** Who may use the WhatsApp reminders (permission `reminder:send`; the owner always). */
import { ForbiddenException } from '@nestjs/common';
import { assertCan } from '../../core/tenancy/tenant-context.js';
import { assertCanAny, teacherScope } from '../billing/access.js';

/** Money that is due is never shown to a teacher-limited user, and needs a money permission besides `reminder:send`. */
export const DUES_READ_PERMS = ['payment:read', 'installment:read', 'payment:collect', 'report:finance'] as const;

export function assertReminders(): void {
  assertCan('reminder:send');
}

export function assertDuesReminders(): void {
  assertCan('reminder:send');
  if (teacherScope() !== null) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'payment:read' } });
  assertCanAny(...DUES_READ_PERMS);
}
