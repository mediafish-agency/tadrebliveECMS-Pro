import { inject } from '@angular/core';
import { Router, type CanActivateFn, type CanDeactivateFn, type Routes } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { OpenGlobalEditors, leaveGlobalsGuard } from './open-globals';
import { platformEditorProviders } from './platform-editor-api';

/** A routed editor that saves what is pending (and asks when it cannot) before the route changes. */
export interface LeavableEditor {
  canLeave(): boolean | Promise<boolean>;
}

/** canDeactivate of the page and post editors: their autosave gets a last chance before the editor closes. */
export const leaveEditorGuard: CanDeactivateFn<LeavableEditor> = (editor) => editor?.canLeave?.() ?? true;

/**
 * Only platform staff who may edit the site's content reach /admin/content (cms:edit; the API checks every call
 * again): anyone else goes to the console's start page instead of screens that cannot load.
 */
export const cmsEditGuard: CanActivateFn = () => inject(AuthService).can('cms:edit') || inject(Router).parseUrl('/');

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
    canActivate: [cmsEditGuard],
    providers: [...platformEditorProviders(), OpenGlobalEditors],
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
          { path: 'media', canDeactivate: [leaveGlobalsGuard], loadComponent: () => import('./media.page').then((m) => m.CmsMediaPage) },
          { path: 'navigation', canDeactivate: [leaveGlobalsGuard], loadComponent: () => import('./navigation.page').then((m) => m.CmsNavigationPage) },
          { path: 'announcement', canDeactivate: [leaveGlobalsGuard], loadComponent: () => import('./announcement.page').then((m) => m.CmsAnnouncementPage) },
          { path: 'seo', canDeactivate: [leaveGlobalsGuard], loadComponent: () => import('./seo-defaults.page').then((m) => m.CmsSeoDefaultsPage) },
          { path: 'redirects', canDeactivate: [leaveGlobalsGuard], loadComponent: () => import('./redirects.page').then((m) => m.CmsRedirectsPage) },
          { path: 'legal', canDeactivate: [leaveGlobalsGuard], loadComponent: () => import('./legal.page').then((m) => m.CmsLegalPage) },
          { path: 'signup-texts', canDeactivate: [leaveGlobalsGuard], loadComponent: () => import('./signup-texts.page').then((m) => m.CmsSignupTextsPage) },
          { path: 'consent-analytics', canDeactivate: [leaveGlobalsGuard], loadComponent: () => import('./consent-analytics.page').then((m) => m.CmsConsentAnalyticsPage) },
          { path: 'system-pages', canDeactivate: [leaveGlobalsGuard], loadComponent: () => import('./system-pages.page').then((m) => m.CmsSystemPagesPage) },
          { path: '**', redirectTo: 'pages' },
        ],
      },
    ],
  },
];
