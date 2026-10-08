/** Request-level access helpers shared by the domain modules (groups, attendance, billing, dashboard). */
import { ForbiddenException } from '@nestjs/common';
import { isTeacherLimited } from '@ecms/shared';
import { can, currentUser, maybeCtx } from '../../core/tenancy/tenant-context.js';

/** 403 unless the user has at least one of the permissions. */
export function assertCanAny(...perms: string[]): void {
  currentUser();
  if (!perms.some((p) => can(p))) throw new ForbiddenException({ code: 'forbidden', details: { permission: perms.join('|') } });
}

/**
 * A money endpoint (an account, a payment, a receipt, a plan's amounts): one of the permissions, and never a
 * teacher-limited user whatever their roles grant (teachers never see money: canSeeBalances, canCollectAtPos, canRefund).
 */
export function assertMoneyAccess(...perms: string[]): void {
  assertCanAny(...perms);
  if (isTeacherLimited(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { permission: perms.join('|'), teacherLimited: true } });
}

/**
 * Teacher record rule (same as the registry's `teacherId = $teacher_id` rule for role 'teacher'):
 * returns the teacher id the user is limited to, -1 for a teacher user without a linked teacher,
 * or null when the user is not limited.
 */
export function teacherScope(): number | null {
  const u = currentUser();
  if (!isTeacherLimited(u)) return null;
  return u.teacherId ?? -1;
}

export function actor(): { userId: number | null; ip: string | null } {
  const c = maybeCtx();
  return { userId: c?.user?.id ?? null, ip: c?.ip ?? null };
}
