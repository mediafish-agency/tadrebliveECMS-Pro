/**
 * Who may author what (L-A3 and L-Q1; docs/PHASE9-LMS-PLAN.md §4.2, F17; @ecms/shared learning/perms.ts):
 *   - `learning:teach` (canTeach) — a TEACHER-LIMITED user (isTeacherLimited: the `teacher` role, not the owner) only
 *     their OWN items: teacher_id = the user's teacher (modules/billing/access.ts teacherScope(); -1 for a teacher user
 *     with no linked teacher = nothing). Another teacher's item answers 404 learn_item_not_found (the same answer as a
 *     missing one: no oracle);
 *   - a center-wide item (teacher_id null) is written with `learning:manage` only (canManageLearning: never a
 *     teacher-limited user) → 403 learn_manage_only; a non-limited teach-only user reads it;
 *   - `learning:manage` — every item.
 * The route's @Can(learning:teach | …) ran first (PermissionsGuard) — or, on the quizzes' read routes (p9-int),
 * quizReaderScope() first thing in the handler (teach OR grade); these checks are the record rule on top.
 */
import { ForbiddenException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { canGradeQuiz, canManageLearning, canTeach, isTeacherLimited } from '@ecms/shared';
import { currentUser } from '../../core/tenancy/tenant-context.js';
import { learnError } from '../learning-http.js';

export interface AuthorScope {
  userId: number;
  /** learning:manage (never teacher-limited) */
  manage: boolean;
  /** a teacher-limited user (only their own items) */
  limited: boolean;
  /** the limited user's teacher (-1 when none is linked); null when not limited */
  teacherId: number | null;
}

function scopeOf(): AuthorScope {
  const u = currentUser();
  const limited = isTeacherLimited(u);
  return { userId: u.id, manage: canManageLearning(u), limited, teacherId: limited ? (u.teacherId ?? -1) : null };
}

/** The author's scope (403 without canTeach). */
export function authorScope(): AuthorScope {
  if (!canTeach(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'learning:teach' } });
  return scopeOf();
}

/** The grader's scope (403 without canGradeQuiz): a teacher-limited grader sees their own quizzes only. */
export function graderScope(): AuthorScope {
  if (!canGradeQuiz(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'quiz:grade' } });
  return scopeOf();
}

/**
 * The quizzes' READ scope (p9-int): an author OR a grader (canTeach || canGradeQuiz; 403 otherwise) — the quiz list, a
 * quiz, its attempts list (a grader must reach a quiz to grade it). Handler-checked: @Can cannot say «or». The record
 * rule is the same as everyone's: a teacher-limited user sees only the quizzes of their own teacher (`teacher_id`).
 */
export function quizReaderScope(): AuthorScope {
  const u = currentUser();
  if (!canTeach(u) && !canGradeQuiz(u)) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'learning:teach' } });
  return scopeOf();
}

/** May the scope READ an item owned by `ownerTeacherId` (null = center-wide)? */
export const canRead = (s: AuthorScope, ownerTeacherId: number | null): boolean => !s.limited || ownerTeacherId === s.teacherId;

/** 404 when the scope may not read the item. */
export function assertRead(s: AuthorScope, ownerTeacherId: number | null): void {
  if (!canRead(s, ownerTeacherId)) throw learnError('learn_item_not_found');
}

/** 404 outside the scope; 403 learn_manage_only for a center-wide item without learning:manage. */
export function assertWrite(s: AuthorScope, ownerTeacherId: number | null): void {
  assertRead(s, ownerTeacherId);
  if (ownerTeacherId === null && !s.manage) throw learnError('learn_manage_only');
}

/**
 * The owner a NEW item gets: a limited user's own teacher always (403 learn_manage_only when none is linked); otherwise
 * the requested one, where null (center-wide) needs learning:manage.
 */
export function ownerForNew(s: AuthorScope, requested: number | null | undefined): number | null {
  if (s.limited) {
    if (s.teacherId === null || s.teacherId < 0) throw learnError('learn_manage_only');
    return s.teacherId;
  }
  const owner = requested ?? null;
  if (owner === null && !s.manage) throw learnError('learn_manage_only');
  return owner;
}

/** The SQL filter of a list on a `teacher_id` column. */
export const ownedFilter = (s: AuthorScope, column: SQL): SQL => (s.limited ? sql`${column} = ${s.teacherId}` : sql`true`);
