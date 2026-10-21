import { inject } from '@angular/core';
import { Router, type CanActivateFn, type CanDeactivateFn } from '@angular/router';
import { canGradeQuiz, canManageLearning, canSeeBalances, canTeach, isTeacherLimited, type PermUser } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';

/** OWNER: L-W2. Who sees which «التعلّم» screen (the API enforces the same rules; these only shape the UI). */
export interface LearningAccess {
  teach: boolean;
  grade: boolean;
  manage: boolean;
  /** a teacher-limited user: only their own courses / banks / quizzes, never money rules */
  teacherLimited: boolean;
  /** «شهر مدفوع» / «الدورة كاملة مدفوعة» rules (canSeeBalances + manage) */
  money: boolean;
}

export function learningAccess(u: PermUser | null | undefined): LearningAccess {
  const manage = canManageLearning(u);
  return {
    teach: canTeach(u),
    grade: canGradeQuiz(u),
    manage,
    teacherLimited: !!u && isTeacherLimited(u),
    money: manage && canSeeBalances(u),
  };
}

/** /learning/settings: learning:manage only, else the overview. */
export const learningManageGuard: CanActivateFn = () =>
  canManageLearning(inject(AuthService).user()) || inject(Router).parseUrl('/learning');

/** Authoring screens: learning:teach (or manage), else the overview. */
export const learningTeachGuard: CanActivateFn = () =>
  canTeach(inject(AuthService).user()) || inject(Router).parseUrl('/learning');

/** Read screens of quizzes and attempts: learning:teach or quiz:grade (graders read; only authors write). */
export const learningQuizzesGuard: CanActivateFn = () => {
  const u = inject(AuthService).user();
  return canTeach(u) || canGradeQuiz(u) || inject(Router).parseUrl('/learning');
};

/** Pages with unsaved work implement it; the guard asks them before leaving. */
export interface LeavableLearningPage {
  canLeave(): boolean | Promise<boolean>;
}
export const leaveLearningGuard: CanDeactivateFn<LeavableLearningPage> = (page) => page?.canLeave?.() ?? true;
