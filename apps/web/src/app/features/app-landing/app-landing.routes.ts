import type { Routes } from '@angular/router';

/**
 * OWNER: P8-W (Phase 8, plan §2.7). Mounted at `app` by app.routes.ts (center hosts, lazy, public: above the paywall and
 * outside every shell): `/app` «تطبيق ECMS Pro للمحمول» and `/app/pair` (the kiosk pairing QR's landing); anything else
 * under `/app/` is `/app` (APP_SPA_PATHS: `/app`, `/app/*`).
 */
export const APP_LANDING_ROUTES: Routes = [
  { path: '', pathMatch: 'full', data: { mode: 'landing' }, loadComponent: () => import('./app-landing.page').then((m) => m.AppLandingPage) },
  { path: 'pair', data: { mode: 'pair' }, loadComponent: () => import('./app-landing.page').then((m) => m.AppLandingPage) },
  { path: '**', redirectTo: '' },
];
