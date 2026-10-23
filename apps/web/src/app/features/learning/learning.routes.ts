import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Routes } from '@angular/router';
import { canSeeLearning } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { leaveLearningGuard, learningManageGuard, learningQuizzesGuard, learningTeachGuard } from './learning-access';

/**
 * «التعلّم» is reachable only while the platform made it available to the center (BootResponse.learning) and for users
 * with a learning permission (canSeeLearning: teach, manage or grade); otherwise home — the menu item is hidden by the
 * same rule (menu.ts `feature: 'learning'`).
 */
export const learningOpenGuard: CanActivateFn = () => {
  const on = inject(AppContext).learning() !== null && canSeeLearning(inject(AuthService).user());
  return on || inject(Router).parseUrl('/');
};

/** Phase 9b (video-core): the protected-video screens exist only while the platform's `learning.video` lists the center. */
export const learningVideoGuard: CanActivateFn = () => inject(AppContext).learning()?.video === true || inject(Router).parseUrl('/learning');

/**
 * OWNER: L-W2 (Phase 9 staff UI; docs/PHASE9-LMS-PLAN.md §9.1). «التعلّم» — mounted at `/learning` by app.routes.ts
 * (center hosts, inside the staff shell, lazy: the initial bundle carries none of it). `learningOpenGuard` on the
 * parent. The editors (a course, a lesson, a question, a quiz) are full width; every other screen sits in the frame
 * with its tabs (LearningLayout). The authoring chunk (TipTap, MathLive, the cropper: L-W1's shared/learning-editor)
 * is loaded by the editor pages only.
 */
export const LEARNING_ROUTES: Routes = [
  {
    path: '',
    canActivate: [learningOpenGuard],
    children: [
      { path: 'courses/:id', canActivate: [learningTeachGuard], canDeactivate: [leaveLearningGuard], loadComponent: () => import('./course.page').then((m) => m.LearningCoursePage) },
      { path: 'lessons/:id', canActivate: [learningTeachGuard], canDeactivate: [leaveLearningGuard], loadComponent: () => import('./lesson.page').then((m) => m.LearningLessonPage) },
      { path: 'bank/questions/:id', canActivate: [learningTeachGuard], canDeactivate: [leaveLearningGuard], loadComponent: () => import('./question.page').then((m) => m.LearningQuestionPage) },
      { path: 'quizzes/:id/attempts', canActivate: [learningQuizzesGuard], loadComponent: () => import('./attempts.page').then((m) => m.LearningAttemptsPage) },
      // Q2 / L-T (Phase 9b quiz2): the item analysis and the grading queue (quiz:grade on the API)
      { path: 'quizzes/:id/analysis', canActivate: [learningQuizzesGuard], loadComponent: () => import('./analysis.page').then((m) => m.LearningAnalysisPage) },
      { path: 'grading', canActivate: [learningQuizzesGuard], loadComponent: () => import('./grading.page').then((m) => m.LearningGradingPage) },
      { path: 'quizzes/:id', canActivate: [learningQuizzesGuard], canDeactivate: [leaveLearningGuard], loadComponent: () => import('./quiz.page').then((m) => m.LearningQuizPage) },
      {
        path: '',
        loadComponent: () => import('./learning-layout').then((m) => m.LearningLayout),
        children: [
          { path: '', pathMatch: 'full', loadComponent: () => import('./overview.page').then((m) => m.LearningOverviewPage) },
          { path: 'courses', canActivate: [learningTeachGuard], loadComponent: () => import('./courses.page').then((m) => m.LearningCoursesPage) },
          { path: 'bank', canActivate: [learningTeachGuard], loadComponent: () => import('./bank.page').then((m) => m.LearningBankPage) },
          { path: 'quizzes', canActivate: [learningQuizzesGuard], loadComponent: () => import('./quizzes.page').then((m) => m.LearningQuizzesPage) },
          { path: 'media', canActivate: [learningTeachGuard], loadComponent: () => import('./media.page').then((m) => m.LearningMediaPage) },
          { path: 'settings', canActivate: [learningManageGuard], loadComponent: () => import('./settings.page').then((m) => m.LearningSettingsPage) },
          // Phase 9b (video-core): «تنبيهات الحماية» — learning:manage, while protected video is on for the center
          { path: 'security', canActivate: [learningManageGuard, learningVideoGuard], loadComponent: () => import('./security.page').then((m) => m.LearningSecurityPage) },
        ],
      },
      { path: '**', redirectTo: '' },
    ],
  },
];
