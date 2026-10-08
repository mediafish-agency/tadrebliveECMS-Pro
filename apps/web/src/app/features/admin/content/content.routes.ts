import type { Routes } from '@angular/router';

/**
 * /admin/content/* — the CMS editor (docs/SAAS-DESIGN.md §5.3): pages, pages/:id, blog, help, media, navigation, seo,
 * redirects, legal, signup-texts, consent-analytics, system-pages. OWNER: W2 (with shared/site-editor/**). Platform
 * host only (mounted by app.routes.ts with canMatch platformHostOnly). p1-0 placeholder.
 */
export const CONTENT_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'pages' },
  { path: '**', loadComponent: () => import('./content-home.page').then((m) => m.ContentHomePage) },
];
