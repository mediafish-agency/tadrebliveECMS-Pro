import type { CanDeactivateFn, Routes } from '@angular/router';
import { platformEditorProviders } from './platform-editor-api';

/** A routed editor that saves what is pending (and asks when it cannot) before the route changes. */
export interface LeavableEditor {
  canLeave(): boolean | Promise<boolean>;
}

/** canDeactivate of the page and post editors: their autosave gets a last chance before the editor closes. */
export const leaveEditorGuard: CanDeactivateFn<LeavableEditor> = (editor) => editor?.canLeave?.() ?? true;

/**
 * /admin/content/* — the CMS (docs/SAAS-DESIGN.md §5.3, §9 Phase 1 SPA pages). OWNER: W2 (with shared/site-editor/**).
 * Platform host only (app.routes.ts mounts it with canMatch platformHostOnly). The page and post editors take the whole
 * width; every other screen sits in the content layout with its own menu. Each screen checks its permission
 * (cms:edit / cms:publish / media:manage, settings:platform and secrets:manage for analytics) and the API checks again.
 * Every screen is its own lazy chunk: nothing here reaches the initial bundle.
 */
export const CONTENT_ROUTES: Routes = [
  {
    path: '',
    providers: platformEditorProviders(),
    children: [
      {
        path: 'pages/:id', canDeactivate: [leaveEditorGuard],
        loadComponent: () => import('./page-edit.page').then((m) => m.CmsPageEditPage),
      },
      {
        path: 'blog/:id', canDeactivate: [leaveEditorGuard], data: { kind: 'blog' },
        loadComponent: () => import('./post-edit.page').then((m) => m.CmsPostEditPage),
      },
      {
        path: 'help/:id', canDeactivate: [leaveEditorGuard], data: { kind: 'help' },
        loadComponent: () => import('./post-edit.page').then((m) => m.CmsPostEditPage),
      },
      {
        path: '',
        loadComponent: () => import('./content-layout').then((m) => m.ContentLayout),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'pages' },
          { path: 'pages', loadComponent: () => import('./pages.page').then((m) => m.CmsPagesPage) },
          { path: 'blog', data: { kind: 'blog' }, loadComponent: () => import('./posts.page').then((m) => m.CmsPostsPage) },
          { path: 'help', data: { kind: 'help' }, loadComponent: () => import('./posts.page').then((m) => m.CmsPostsPage) },
          { path: 'media', loadComponent: () => import('./media.page').then((m) => m.CmsMediaPage) },
          { path: 'navigation', loadComponent: () => import('./navigation.page').then((m) => m.CmsNavigationPage) },
          { path: 'announcement', loadComponent: () => import('./announcement.page').then((m) => m.CmsAnnouncementPage) },
          { path: 'seo', loadComponent: () => import('./seo-defaults.page').then((m) => m.CmsSeoDefaultsPage) },
          { path: 'redirects', loadComponent: () => import('./redirects.page').then((m) => m.CmsRedirectsPage) },
          { path: 'legal', loadComponent: () => import('./legal.page').then((m) => m.CmsLegalPage) },
          { path: 'signup-texts', loadComponent: () => import('./signup-texts.page').then((m) => m.CmsSignupTextsPage) },
          { path: 'consent-analytics', loadComponent: () => import('./consent-analytics.page').then((m) => m.CmsConsentAnalyticsPage) },
          { path: 'system-pages', loadComponent: () => import('./system-pages.page').then((m) => m.CmsSystemPagesPage) },
          { path: '**', redirectTo: 'pages' },
        ],
      },
    ],
  },
];
