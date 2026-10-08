import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { canKioskCheckIn, canUsePos, isKioskOnly } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { AuthService } from './auth.service';
import { KIOSK_HOME } from './landing';

/**
 * On the shell route: a kiosk-only device account (pos.ts isKioskOnly: every permission it holds is kiosk:checkin)
 * never sees the app — any URL sends it back to the self check-in screen.
 */
export const kioskLockGuard: CanActivateFn = () =>
  isKioskOnly(inject(AuthService).user()) ? inject(Router).createUrlTree([KIOSK_HOME]) : true;

/** /pos «شاشة الاستقبال»: a center user holding any of POS_PERMS (a kiosk account goes back to /kiosk, others home). */
export const posGuard: CanActivateFn = () => {
  const user = inject(AuthService).user();
  const router = inject(Router);
  if (inject(AppContext).isPlatform()) return router.createUrlTree(['/']);
  if (canUsePos(user)) return true;
  return router.createUrlTree([isKioskOnly(user) ? KIOSK_HOME : '/']);
};

/** /kiosk «جهاز الحضور الذاتي»: kiosk:checkin (the owner too); centers only. */
export const kioskGuard: CanActivateFn = () => {
  const router = inject(Router);
  if (inject(AppContext).isPlatform()) return router.createUrlTree(['/']);
  return canKioskCheckIn(inject(AuthService).user()) ? true : router.createUrlTree(['/']);
};
