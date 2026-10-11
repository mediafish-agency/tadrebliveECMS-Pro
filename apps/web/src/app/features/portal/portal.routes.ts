import type { Routes } from '@angular/router';

/**
 * OWNER: W6 (Phase 4). «بوابة الطلاب وأولياء الأمور» — mounted at `/portal` by app.routes.ts (center hosts, lazy, above
 * the paywall, outside every staff shell; SESSION_FREE_PATH: no staff session). p4-0 placeholder: PortalShell loads
 * API.portal.auth.config and shows the neutral «البوابة غير مفعّلة لهذا المركز» page while the portal is closed (any
 * 404 / failure); the four pages are placeholders W6 replaces:
 *   /portal/login  the mobile number + WhatsApp code, or a staff login link (`#t=<token>`)
 *   /portal        the student cards (the child switcher)
 *   /portal/s/:id  one student's tabs
 *   /portal/devices «الأجهزة» + «تسجيل الخروج من الأجهزة الأخرى»
 * NEVER import from engine/**, core/layout/** or another feature here: the portal's chunks carry no staff code.
 */
export const PORTAL_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./portal-shell').then((m) => m.PortalShell),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./portal-placeholder.page').then((m) => m.PortalPlaceholderPage), data: { page: 'home' } },
      { path: 'login', loadComponent: () => import('./portal-placeholder.page').then((m) => m.PortalPlaceholderPage), data: { page: 'login' } },
      { path: 's/:id', loadComponent: () => import('./portal-placeholder.page').then((m) => m.PortalPlaceholderPage), data: { page: 'student' } },
      { path: 'devices', loadComponent: () => import('./portal-placeholder.page').then((m) => m.PortalPlaceholderPage), data: { page: 'devices' } },
      { path: '**', redirectTo: '' },
    ],
  },
];
