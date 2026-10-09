/**
 * Where a user lands (pure: no Angular, unit-tested in home.spec.ts). The guards that use it live in home.ts and
 * kiosk-lock.guard.ts.
 */
import { hasPerm, isKioskOnly, isPlatformRole, platformPermsFor, userCan, type PermUser, type UserSettings } from '@ecms/shared';

/**
 * The platform console's landing page: its dashboard «لوحة المتابعة» (features/admin, docs/SAAS-DESIGN.md §5.6). A
 * router-level path like every other one here: the console runs under the `/admin` base, so the address bar shows
 * `/admin/dashboard` (and `/admin` itself, the console's root, redirects there: homeRedirectGuard / the shell).
 */
export const PLATFORM_HOME = '/dashboard';
/** The CMS's pages list «صفحات الموقع» (features/admin/content, W2): the console home of the content role. */
export const CONTENT_HOME = '/content/pages';
/** The self check-in device «جهاز الحضور الذاتي»: the only page a kiosk-only account ever sees (pos.ts isKioskOnly). */
export const KIOSK_HOME = '/kiosk';

/**
 * The console home of a platform staff member: the dashboard, except for a member whose work is the site's content only
 * (cms:edit without reading the centers — the content role), who opens the CMS's pages list. Both are pages the member
 * may read: every role holds dashboard:read, and /admin/content needs cms:edit. The role's own permissions count when
 * the session lists none (as the side menu does, menu.ts platformNavCan).
 */
export function platformHome(user: PermUser | null | undefined): string {
  if (!user) return PLATFORM_HOME;
  const rolePerms = [...user.perms].length ? [] : user.roles.filter(isPlatformRole).flatMap((r) => platformPermsFor(r));
  const can = (p: string) => userCan(user, p) || hasPerm(rolePerms, p);
  return !can('tenant:read') && can('cms:edit') ? CONTENT_HOME : PLATFORM_HOME;
}

/**
 * Landing URL after sign-in: platform → the member's console home (platformHome: the dashboard, the CMS for the content
 * role); a kiosk-only device account → /kiosk; center → the user's chosen home page.
 */
export function landingUrl(isPlatform: boolean, settings: UserSettings | null | undefined, user?: PermUser | null): string {
  if (isPlatform) return platformHome(user);
  if (isKioskOnly(user)) return KIOSK_HOME;
  const home = settings?.home;
  return home && isSafeReturnUrl(home) ? home : '/';
}

/** Only same-app absolute paths (no protocol-relative `//evil`, no loops back to /login). */
export function isSafeReturnUrl(url: string | null | undefined): url is string {
  return !!url && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\') && !url.startsWith('/login');
}
