import type { Routes } from '@angular/router';

/**
 * The platform console's own pages (platform host only: app.routes.ts mounts these with canMatch platformHostOnly,
 * inside the shell). OWNER: W1 — add the console pages here (plans, leads board, staff, audit, health…) and move the
 * centers pages from features/platform-admin into features/admin/centers; app.routes.ts stays untouched.
 * The CMS editor lives under `content` (features/admin/content/content.routes.ts, W2).
 */
export const ADMIN_ROUTES: Routes = [
  { path: 'dashboard', loadComponent: () => import('./dashboard/dashboard.page').then((m) => m.AdminDashboardPage) },
  { path: 'settings/:section', loadComponent: () => import('./settings/platform-settings.page').then((m) => m.PlatformSettingsPage) },
  { path: 'centers/new', loadComponent: () => import('../platform-admin/create-center.page').then((m) => m.CreateCenterPage) },
  { path: 'centers/:id', loadComponent: () => import('../platform-admin/center-detail.page').then((m) => m.CenterDetailPage) },
];
