import { PORTAL_PATH } from './core/http/public-link';

/**
 * The startup of a `/portal/**` page (Phase 4; the lead's): its lazy chunks — the portal's routes, its shell and the
 * page the address names — start downloading with the bootstrap instead of after `/api/boot` and the router's first
 * navigation (the same chunks the router loads: one request each). main.ts calls it before bootstrapping (no inline
 * script: the CSP allows none). Dynamic imports only: nothing of the portal joins the app's initial code
 * (portal-boundary.spec.ts), and any other path loads nothing more.
 */
export function preloadPortal(pathname: string): void {
  if (!PORTAL_PATH.test(pathname)) return;
  const sub = pathname.replace(/^\/portal\/?/, '');
  const page = sub === '' ? import('./features/portal/home/portal-home.page')
    : /^login(?:\/|$)/.test(sub) ? import('./features/portal/login/portal-login.page')
      : /^s\/[^/]+/.test(sub) ? import('./features/portal/student/portal-student.page')
        : /^devices(?:\/|$)/.test(sub) ? import('./features/portal/devices/portal-devices.page')
          : null;
  // a failed preload changes nothing: the router asks again (and shows its own error)
  void Promise.all([import('./features/portal/portal.routes'), import('./features/portal/portal-shell'), page]).catch(() => undefined);
}
