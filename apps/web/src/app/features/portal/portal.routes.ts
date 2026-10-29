import type { Routes } from '@angular/router';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { PortalData } from '@ecms/client/portal/portal-data';
import { PortalSessionPort } from '@ecms/client/portal/portal-session.port';
import { PortalSession } from './portal-session';
import { PortalTourService } from './tour/portal-tour.service';

/**
 * OWNER: W6 (Phase 4). «بوابة الطلاب وأولياء الأمور» — mounted at `/portal` by app.routes.ts (center hosts, lazy, above
 * the paywall, outside every staff shell; SESSION_FREE_PATH: no staff session). PortalShell loads API.portal.auth.config
 * and shows the neutral «البوابة غير مفعّلة لهذا المركز» page while the portal is closed; open, it applies the center's
 * look, restores the portal session and keeps each page to its audience (signed out → /portal/login; the privacy notice
 * before any data). Each page is its own lazy chunk:
 *   /portal/login   the mobile number + WhatsApp code, or a staff login link (`#t=<token>`)
 *   /portal         the student cards (the child switcher)
 *   /portal/s/:id   one student's tabs (?tab=)
 *   /portal/devices «الأجهزة» + «تسجيل الخروج من الأجهزة الأخرى»
 *   /portal/learn/** «التعلّم» (Phase 9, L-W3: LEARN_ROUTES in ./learn/learn.routes.ts; the portal's home while the boot's
 *                   `learning.app` is false)
 * NEVER import from engine/**, core/layout/** or another feature here: the portal's chunks carry no staff code
 * (portal-boundary.spec.ts).
 */
export const PORTAL_ROUTES: Routes = [
  {
    path: '',
    // the portal's calls use the web's cookie session (@ecms/client PortalSessionPort, Phase 8 P8-C): bound here, with
    // the services that inject it, so nothing of the portal joins the app's initial code (app.config stays portal-free)
    providers: [{ provide: PortalSessionPort, useExisting: PortalSession }, PortalApi, PortalData, PortalTourService],
    loadComponent: () => import('./portal-shell').then((m) => m.PortalShell),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./home/portal-home.page').then((m) => m.PortalHomePage) },
      { path: 'login', loadComponent: () => import('./login/portal-login.page').then((m) => m.PortalLoginPage) },
      { path: 's/:id', loadComponent: () => import('./student/portal-student.page').then((m) => m.PortalStudentPage) },
      { path: 'devices', loadComponent: () => import('./devices/portal-devices.page').then((m) => m.PortalDevicesPage) },
      { path: 'learn', loadChildren: () => import('./learn/learn.routes').then((m) => m.LEARN_ROUTES) },
      { path: '**', redirectTo: '' },
    ],
  },
];
