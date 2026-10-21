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
 * `/portal/learn` by features/portal/portal.routes.ts (inside PortalShell: the portal's session, notice and look).
 * p9-0 ships one placeholder; W3 replaces the children:
 *   /portal/learn                 the study scope: one student → their home; several → a picker
 *   /portal/learn/s/:id           «مقرراتي»
 *   /portal/learn/s/:id/c/:courseId  the course
 *   /portal/learn/s/:id/l/:lessonId  the lesson
 *   /portal/learn/play/:id/:lessonId the player only (P2/P3: the desktop's protected pop-up)
 *   /portal/learn/s/:id/q/:quizId    the quiz intro
 *   /portal/learn/s/:id/a/:attemptId the quiz taker (+ /review)
 * INSIDE THE PORTAL BOUNDARY (portal-boundary.spec.ts): never import engine/**, core/{layout,auth,notifications,api,
 * prefs}/**, another feature or shared/site-editor/**; content shared with staff screens comes from
 * shared/learning-content/** (L-W1), never the editor (shared/learning-editor/**: TipTap and MathLive are staff-only).
 */
export const LEARN_ROUTES: Routes = [
  {
    path: '',
    canActivate: [learnOpenGuard],
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./learn-placeholder.page').then((m) => m.LearnPlaceholderPage) },
      { path: '**', redirectTo: '' },
    ],
  },
];
