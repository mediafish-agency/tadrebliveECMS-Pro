import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import type { UserSettings } from '@ecms/shared';
import { AppContext } from '../context/app-context';

/** The platform console has no dashboard: its landing page is the centers list. */
export const PLATFORM_HOME = '/m/tenant';

/** Landing URL after sign-in: platform → centers list; center → the user's chosen home page. */
export function landingUrl(isPlatform: boolean, settings: UserSettings | null | undefined): string {
  if (isPlatform) return PLATFORM_HOME;
  const home = settings?.home;
  return home && isSafeReturnUrl(home) ? home : '/';
}

/** Only same-app absolute paths (no protocol-relative `//evil`, no loops back to /login). */
export function isSafeReturnUrl(url: string | null | undefined): url is string {
  return !!url && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\') && !url.startsWith('/login');
}

/** Use on the '' (home) child route: on the platform host it redirects to the centers list. */
export const homeRedirectGuard: CanActivateFn = () => {
  const ctx = inject(AppContext);
  return ctx.isPlatform() ? inject(Router).createUrlTree([PLATFORM_HOME]) : true;
};
