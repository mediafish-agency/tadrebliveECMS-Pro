/**
 * Where a user lands (pure: no Angular, unit-tested in home.spec.ts). The guards that use it live in home.ts and
 * kiosk-lock.guard.ts.
 */
import { isKioskOnly, type PermUser, type UserSettings } from '@ecms/shared';

/**
 * The platform console's landing page: its dashboard «لوحة المتابعة» (features/admin, docs/SAAS-DESIGN.md §5.6). A
 * router-level path like every other one here: the console runs under the `/admin` base, so the address bar shows
 * `/admin/dashboard` (and `/admin` itself, the console's root, redirects there: homeRedirectGuard / the shell).
 */
export const PLATFORM_HOME = '/dashboard';
/** The self check-in device «جهاز الحضور الذاتي»: the only page a kiosk-only account ever sees (pos.ts isKioskOnly). */
export const KIOSK_HOME = '/kiosk';

/**
 * Landing URL after sign-in: platform → the console's dashboard; a kiosk-only device account → /kiosk; center → the
 * user's chosen home page.
 */
export function landingUrl(isPlatform: boolean, settings: UserSettings | null | undefined, user?: PermUser | null): string {
  if (isPlatform) return PLATFORM_HOME;
  if (isKioskOnly(user)) return KIOSK_HOME;
  const home = settings?.home;
  return home && isSafeReturnUrl(home) ? home : '/';
}

/** Only same-app absolute paths (no protocol-relative `//evil`, no loops back to /login). */
export function isSafeReturnUrl(url: string | null | undefined): url is string {
  return !!url && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\') && !url.startsWith('/login');
}
