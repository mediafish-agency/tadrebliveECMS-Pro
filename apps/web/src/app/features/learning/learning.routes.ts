import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Routes } from '@angular/router';
import { canSeeLearning } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';

/**
 * «التعلّم» is reachable only while the platform made it available to the center (BootResponse.learning) and for users
 * with a learning permission (canSeeLearning: teach, manage or grade); otherwise home — the menu item is hidden by the
 * same rule (menu.ts `feature: 'learning'`).
 */
export const learningOpenGuard: CanActivateFn = () => {
  const on = inject(AppContext).learning() !== null && canSeeLearning(inject(AuthService).user());
  return on || inject(Router).parseUrl('/');
};

/**
 * OWNER: L-W2 (Phase 9 staff UI; docs/PHASE9-LMS-PLAN.md §9.1). «التعلّم» — mounted at `/learning` by app.routes.ts
 * (center hosts, inside the staff shell, lazy: the initial bundle carries none of it). p9-0 ships one placeholder page;
 * W2 replaces the children (overview, courses, course builder, lesson editor, media, bank, question editor, quiz
 * builder, attempts, security, settings), keeping `learningOpenGuard` on the parent. The authoring chunk (TipTap,
 * MathLive, the cropper: L-W1's shared/learning-editor) stays lazy below these pages.
 */
export const LEARNING_ROUTES: Routes = [
  {
    path: '',
    canActivate: [learningOpenGuard],
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./learning-placeholder.page').then((m) => m.LearningPlaceholderPage) },
      { path: '**', redirectTo: '' },
    ],
  },
];
