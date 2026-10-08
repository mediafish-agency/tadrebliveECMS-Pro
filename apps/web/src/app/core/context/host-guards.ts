import { inject } from '@angular/core';
import type { CanActivateFn, CanMatchFn } from '@angular/router';
import { AppContext } from './app-context';

/**
 * Which host a route belongs to (docs/SAAS-DESIGN.md §1.3). One build serves every host; AppContext knows the host
 * from /api/boot before the first navigation (app.config.ts initializer). OWNER: p1-0 (read-only for work packages).
 *  - platformHostOnly / centerHostOnly (canMatch): the route does not exist on the other kind of host (falls to '**');
 *  - signupHostGuard (canActivate): /signup lives on the platform host only: a center host gets a FULL page load to
 *    the platform's /signup, never a router navigation (a center's router base may be /admin).
 */
export const platformHostOnly: CanMatchFn = () => inject(AppContext).isPlatform();
export const centerHostOnly: CanMatchFn = () => !inject(AppContext).isPlatform();

/** Absolute URL of a path on the platform host, keeping the scheme and port (dev: http://ecms.localhost:4300/signup). */
export function platformUrl(platformHost: string, pathAndQuery: string, loc: Pick<Location, 'protocol' | 'port'> = location): string {
  const port = loc.port ? `:${loc.port}` : '';
  return `${loc.protocol}//${platformHost}${port}${pathAndQuery.startsWith('/') ? '' : '/'}${pathAndQuery}`;
}

export const signupHostGuard: CanActivateFn = () => {
  const ctx = inject(AppContext);
  if (ctx.isPlatform()) return true;
  location.assign(platformUrl(ctx.platformHost(), `/signup${location.search}`));
  return false;
};
