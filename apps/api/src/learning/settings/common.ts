/**
 * Helpers of «التعلّم»'s staff routes (L-A1; shared by A1's controllers, A2's credentials and A4): the actor, the scope
 * of a staff user (teacherScope(), learning:manage, money access) and the course scope rule of docs/PHASE9-LMS-PLAN.md
 * §4.2 — `teach` = learning:teach limited by teacherScope() to the user's own teacher_id; `manage` = learning:manage
 * (every course, never a teacher-limited user); a center-wide course (teacher_id null) is `manage`'s only. Another
 * teacher's course answers exactly like a missing one (404 learn_item_not_found). Audit rows go to audit_log with models
 * `lrn-*` (no phone, no PIN, no amount ever).
 */
import { canManageLearning, canSeeBalances, type L, type Lang } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { currentUser, maybeCtx } from '../../core/tenancy/tenant-context.js';
import { auditLog } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { teacherScope } from '../../modules/billing/access.js';
import { one } from '../../modules/billing/sql.js';
import type { Changes } from '../../registry/write/audit.js';
import { learnError } from '../learning-http.js';

export type LrnAuditAction = 'create' | 'update' | 'delete';

/** The acting staff user's id (null outside a staff request). */
export const actorId = (): number | null => maybeCtx()?.user?.id ?? null;

/** One audit_log row in the caller's transaction. */
export async function lrnAudit(conn: TenantConn, model: string, recordId: number | null, action: LrnAuditAction, changes: Changes | null): Promise<void> {
  await conn.insert(auditLog).values({ userId: actorId(), model, recordId, action, changes, ip: maybeCtx()?.ip ?? null });
}

/** What the current staff user may see and do in «التعلّم». */
export interface LrnViewer {
  userId: number;
  /** the teacher the user is limited to (-1: a teacher user without a linked teacher), null = not limited */
  teacherId: number | null;
  manage: boolean;
  /** canSeeBalances: money rules shown in full, `paid_*` sources by name */
  money: boolean;
  isOwner: boolean;
}

export function lrnViewer(): LrnViewer {
  const u = currentUser();
  return { userId: u.id, teacherId: teacherScope(), manage: canManageLearning(u), money: canSeeBalances(u), isOwner: u.isOwner };
}

/** 403 learn_manage_only unless the user passes canManageLearning. */
export function assertManage(v: LrnViewer = lrnViewer()): void {
  if (!v.manage) throw learnError('learn_manage_only');
}

export interface StaffCourse {
  id: number;
  teacherId: number | null;
  status: 'draft' | 'published' | 'archived';
  title: L;
}

/**
 * The course as the user may see it: 404 learn_item_not_found when missing or outside the user's teacher scope; with
 * `write`, a center-wide course needs learning:manage (403 learn_manage_only). `lock` takes the row (FOR NO KEY UPDATE).
 */
export async function staffCourse(conn: TenantConn, courseId: number, o: { write?: boolean; lock?: boolean; viewer?: LrnViewer } = {}): Promise<StaffCourse> {
  const v = o.viewer ?? lrnViewer();
  const c = await one<StaffCourse>(conn, sql`
    select id, teacher_id as "teacherId", status, title from lrn_courses where id = ${courseId} ${o.lock ? sql`for no key update` : sql``}`);
  if (!c) throw learnError('learn_item_not_found');
  if (v.teacherId !== null && c.teacherId !== v.teacherId) throw learnError('learn_item_not_found');
  if (o.write && c.teacherId === null && !v.manage) throw learnError('learn_manage_only');
  return c;
}

/** A name in the request language (Arabic when there is no English one). */
export const nameIn = (ar: string | null | undefined, en: string | null | undefined, lang: Lang = maybeCtx()?.lang ?? 'ar'): string =>
  (lang === 'en' && en ? en : ar) ?? en ?? '';

/** ISO of a timestamp column read raw (null stays null). */
export const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

/** 'YYYY-MM-DD' of a date column read raw. */
export const ymd = (v: unknown): string | null => {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
};
