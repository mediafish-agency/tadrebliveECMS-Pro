import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { AppContext } from '../context/app-context';
import { PLATFORM_HOME } from './landing';

export { KIOSK_HOME, PLATFORM_HOME, isSafeReturnUrl, landingUrl } from './landing';

/** Use on the '' (home) child route: on the platform host it redirects to the console's dashboard (PLATFORM_HOME). */
export const homeRedirectGuard: CanActivateFn = () => {
  const ctx = inject(AppContext);
  return ctx.isPlatform() ? inject(Router).createUrlTree([PLATFORM_HOME]) : true;
};
