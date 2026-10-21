/**
 * «التعلّم» permissions (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md D1, §4.2, F17). The strings live in perms.ts
 * SPECIAL_PERMS (the roles editor lists them only while the platform made learning available to the center:
 * BootResponse.learning); tenant migration 0017 appends them to the system roles, SEEDED_ROLES mirrors it:
 *   admin «مدير المركز»  learning:manage, learning:teach, quiz:grade
 *   teacher «المدرس»     learning:teach, quiz:grade
 *   assistant «المساعد»  quiz:grade
 * - `learning:teach` = author courses, lessons, banks and quizzes — a teacher-limited user only their OWN (the API's
 *   teacherScope(): `teacher_id` = the user's teacher; a center-wide course, teacher_id null, is `manage` only);
 * - `learning:manage` = every course, the settings, grants, credentials (PINs), devices, protection alerts — NEVER a
 *   teacher-limited user, whatever the roles grant;
 * - `quiz:grade` = attempts, flags, grading, void / reopen — a teacher-limited user only on their own quizzes.
 * Money rules (`paid_month`, `paid_full`) also need `canSeeBalances` (never a teacher): §3.1.
 */
import { isTeacherLimited, userCan, type PermUser } from '../perms.js';

export const LEARNING_PERMS = { manage: 'learning:manage', teach: 'learning:teach', grade: 'quiz:grade' } as const;
export type LearningPerm = (typeof LEARNING_PERMS)[keyof typeof LEARNING_PERMS];
export const LEARNING_PERM_LIST: readonly LearningPerm[] = ['learning:manage', 'learning:teach', 'quiz:grade'];

/** Every course, the settings, grants, credentials, devices, alerts: never a teacher-limited user. */
export function canManageLearning(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, LEARNING_PERMS.manage);
}
/** Authoring (scoped to the user's own teacher_id when teacher-limited); `manage` implies it. */
export function canTeach(u: PermUser | null | undefined): boolean {
  return !!u && (userCan(u, LEARNING_PERMS.teach) || canManageLearning(u));
}
/** Attempts, grading, void / reopen (scoped like canTeach); `manage` implies it. */
export function canGradeQuiz(u: PermUser | null | undefined): boolean {
  return !!u && (userCan(u, LEARNING_PERMS.grade) || canManageLearning(u));
}
/** The staff menu entry «التعلّم» (while BootResponse.learning is present): any of the three. */
export function canSeeLearning(u: PermUser | null | undefined): boolean {
  return canTeach(u) || canGradeQuiz(u);
}
