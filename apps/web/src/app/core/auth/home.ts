import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { AppContext } from '../context/app-context';
import { AuthService } from './auth.service';
import { platformHome } from './landing';

export { CONTENT_HOME, KIOSK_HOME, PLATFORM_HOME, isSafeReturnUrl, landingUrl, platformHome, staffEntryHref } from './landing';

/**
 * Use on the '' (home) child route: on the platform host it redirects to the member's console home (platformHome: the
 * dashboard, the CMS for the content role).
 */
export const homeRedirectGuard: CanActivateFn = () => {
  const ctx = inject(AppContext);
  return ctx.isPlatform() ? inject(Router).parseUrl(platformHome(inject(AuthService).user())) : true;
};
