import type { Routes } from '@angular/router';
import { centerEditorProviders } from './center-editor-api';
import { leaveEditorGuard, websiteGuard } from './website-access';
import { WebsiteApi } from './website-api';
import { WebsiteStore } from './website.store';

/**
 * «الموقع الإلكتروني» — a center's website builder (Phase 3, W5; docs/SAAS-DESIGN.md §6). Mounted by app.routes.ts
 * (p3-0) inside the full Shell at `settings/website` (the address bar: `/admin/settings/website` under the staff entry,
 * `/settings/website` at the root), center hosts only, lazily: nothing here reaches the initial bundle.
 *  - websiteGuard: site:edit or site:publish (never a teacher-limited user); a secretary goes to «طلبات الالتحاق», a
 *    teacher home;
 *  - one WebsiteApi + WebsiteStore per visit, and the site editor's center scope (API.website.*, CENTER_BLOCK_CATALOG);
 *  - `pages/:id` is the full-width page editor; every other screen sits in the builder's frame (WebsiteLayout).
 */
export const WEBSITE_ROUTES: Routes = [
  {
    path: '',
    canActivate: [websiteGuard],
    providers: [WebsiteApi, WebsiteStore, ...centerEditorProviders()],
    children: [
      { path: 'pages/:id', canDeactivate: [leaveEditorGuard], loadComponent: () => import('./page-edit.page').then((m) => m.WebsitePageEditPage) },
      {
        path: '',
        loadComponent: () => import('./website-layout').then((m) => m.WebsiteLayout),
        children: [
          { path: '', pathMatch: 'full', loadComponent: () => import('./overview.page').then((m) => m.WebsiteOverviewPage) },
          { path: 'theme', loadComponent: () => import('./theme.page').then((m) => m.WebsiteThemePage) },
          { path: 'pages', loadComponent: () => import('./pages.page').then((m) => m.WebsitePagesPage) },
          { path: 'teachers', loadComponent: () => import('./teachers.page').then((m) => m.WebsiteTeachersPage) },
          { path: 'groups', loadComponent: () => import('./groups.page').then((m) => m.WebsiteGroupsPage) },
          { path: 'settings', loadComponent: () => import('./settings.page').then((m) => m.WebsiteSettingsPage) },
          { path: '**', redirectTo: '' },
        ],
      },
    ],
  },
];
