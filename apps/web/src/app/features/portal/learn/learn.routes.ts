import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Routes } from '@angular/router';
import { AppContext } from '../../../core/context/app-context';

/**
 * The learner area is reachable only while it is OPEN for the center (BootResponse.learning.app: available + the
 * center's switch + the portal open); otherwise the portal's home — with NO API call (a 404 would be a console error).
 */
export const learnOpenGuard: CanActivateFn = () => inject(AppContext).learning()?.app === true || inject(Router).parseUrl('/portal');

/**
 * OWNER: L-W3 (Phase 9 learner UI; docs/PHASE9-LMS-PLAN.md §9.2). «التعلّم» inside the portal, mounted at
 * `/portal/learn` by features/portal/portal.routes.ts (inside PortalShell: the portal's session, notice and look). The
 * frame (learn-frame.ts) reads LearnMe and asks «إشعار خصوصية التعلّم» before any page; each page is its own chunk:
 *   /portal/learn                    the study scope: one student → their «مقرراتي»; several → a picker
 *   /portal/learn/s/:id              «مقرراتي»
 *   /portal/learn/s/:id/c/:courseId  the course
 *   /portal/learn/s/:id/l/:lessonId  the lesson
 *   /portal/learn/s/:id/q/:quizId    the quiz intro
 *   /portal/learn/s/:id/a/:attemptId the quiz taker (+ /review)
 *   (P2/P3: /portal/learn/play/:id/:lessonId, the player only)
 * INSIDE THE PORTAL BOUNDARY (portal-boundary.spec.ts): never import engine/**, core/{layout,auth,notifications,api,
 * prefs}/**, another feature or shared/site-editor/**; content shared with staff screens comes from
 * shared/learning-content/** (L-W1), never the editor (shared/learning-editor/**: TipTap and MathLive are staff-only;
 * learning-bundle.spec.ts walks every import from here).
 */
export const LEARN_ROUTES: Routes = [
  {
    path: '',
    canActivate: [learnOpenGuard],
    loadComponent: () => import('./learn-frame').then((m) => m.LearnFrame),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./learn-home.page').then((m) => m.LearnHomePage) },
      { path: 's/:id', pathMatch: 'full', loadComponent: () => import('./learn-courses.page').then((m) => m.LearnCoursesPage) },
      { path: 's/:id/c/:courseId', loadComponent: () => import('./learn-course.page').then((m) => m.LearnCoursePage) },
      { path: 's/:id/l/:lessonId', loadComponent: () => import('./learn-lesson.page').then((m) => m.LearnLessonPage) },
      { path: 's/:id/q/:quizId', loadComponent: () => import('./learn-quiz.page').then((m) => m.LearnQuizPage) },
      { path: 's/:id/a/:attemptId', pathMatch: 'full', loadComponent: () => import('./learn-attempt.page').then((m) => m.LearnAttemptPage) },
      { path: 's/:id/a/:attemptId/review', loadComponent: () => import('./learn-review.page').then((m) => m.LearnReviewPage) },
      { path: '**', redirectTo: '' },
    ],
  },
];
