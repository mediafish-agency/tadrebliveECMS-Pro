import { inject } from '@angular/core';
import type { CanActivateFn, CanMatchFn } from '@angular/router';
import { AppContext } from './app-context';

/**
 * Which host a route belongs to (docs/SAAS-DESIGN.md §1.3). One build serves every host; AppContext knows the host
 * from /api/boot before the first navigation (app.config.ts initializer). OWNER: p1-0 (read-only for work packages).
 *  - platformHostOnly / centerHostOnly (canMatch): the route does not exist on the other kind of host (falls to '**');
 *  - billingOnlyAccess (canMatch, Phase 2): a center in `billing_only` gets the paywall route set instead of the app;
 *  - signupHostGuard (canActivate): /signup lives on the platform host only: a center host gets a FULL page load to
 *    the platform's /signup, never a router navigation (a center's router base may be /admin);
 *  - consoleOnly (canActivate, Phase 7): on the marketing host after the console moved (surface `site`) every console
 *    route is a FULL page load to the console's own origin, the same path.
 * Phase 7 (docs/PHASE7-PLAN.md §A.3): platformHostOnly means "the console runs here" (AppContext.isConsole) — the
 * platform host before the move, the console's own host after it; on the console host the signup is a full page load
 * to the marketing origin's /signup.
 */
export const platformHostOnly: CanMatchFn = () => inject(AppContext).isConsole();
export const centerHostOnly: CanMatchFn = () => !inject(AppContext).isPlatform();
/**
 * Phase 2 (p2-0 seam, docs/SAAS-DESIGN.md §4.3): the center's access is `billing_only` (locked / ended), so the whole app
 * is the minimal paywall shell with the subscription route only (app.routes.ts). Read from the boot (`access`); a page
 * that changes it (a payment) reloads the boot and navigates again.
 */
export const billingOnlyAccess: CanMatchFn = () => {
  const ctx = inject(AppContext);
  return !ctx.isPlatform() && ctx.access() === 'billing_only';
};

/** Absolute URL of a path on the platform host, keeping the scheme and port (dev: http://ecms.localhost:4300/signup). */
export function platformUrl(platformHost: string, pathAndQuery: string, loc: Pick<Location, 'protocol' | 'port'> = location): string {
  const port = loc.port ? `:${loc.port}` : '';
  return `${loc.protocol}//${platformHost}${port}${pathAndQuery.startsWith('/') ? '' : '/'}${pathAndQuery}`;
}

export const signupHostGuard: CanActivateFn = () => {
  const ctx = inject(AppContext);
  if (ctx.isPlatform() && ctx.surface() !== 'console') return true;
  // the console's own host (Phase 7): the wizard lives on the marketing origin (its API answers only there)
  if (ctx.isPlatform()) location.assign(`${ctx.siteOrigin().replace(/\/$/, '')}/signup${location.search}`);
  else location.assign(platformUrl(ctx.platformHost(), `/signup${location.search}`));
  return false;
};

/**
 * Phase 7: a console route opened on the marketing host after the move (surface `site`: no session can exist there, its
 * API refuses every console route) → a full page load to the same path on the console's origin. Anywhere else: on.
 */
export const consoleOnly: CanActivateFn = (_route, state) => {
  const ctx = inject(AppContext);
  if (ctx.surface() !== 'site') return true;
  const origin = ctx.consoleOrigin();
  if (origin) location.assign(`${origin.replace(/\/$/, '')}${state.url.startsWith('/') ? '' : '/'}${state.url}`);
  return false;
};
