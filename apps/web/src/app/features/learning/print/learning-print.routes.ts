import type { Routes } from '@angular/router';
import { learningOpenGuard } from '../learning.routes';

/**
 * OWNER: L-W2. The print pages of «التعلّم» (§8.8, §9.1), mounted at `/print/learning` by app.routes.ts (outside the
 * shell, like the receipts; lazy):
 *   /print/learning/quiz/:id?form=A|B&key=1   a quiz (forms A and B from PRINT_FORM_SEEDS, the answer key page)
 *   /print/learning/credentials?ids=           the students' sign-in slips (the PIN is never in the QR)
 * p9-0's placeholder; W2 replaces the components.
 */
export const LEARNING_PRINT_ROUTES: Routes = [
  {
    path: '',
    canActivate: [learningOpenGuard],
    children: [
      { path: 'quiz/:id', loadComponent: () => import('./learning-print-placeholder.page').then((m) => m.LearningPrintPlaceholderPage) },
      { path: 'credentials', loadComponent: () => import('./learning-print-placeholder.page').then((m) => m.LearningPrintPlaceholderPage) },
    ],
  },
];
