import { APP_BASE_HREF } from '@angular/common';
import { DOCUMENT, inject, type Provider } from '@angular/core';

/**
 * Where the staff app is mounted (docs/SAAS-DESIGN.md §1.3). One build serves it at the root (`/login`, `/m/student`:
 * every host today) and under `/admin` (`/admin/login`, `/admin/m/student`: the platform console once the marketing
 * site takes `/`, a center's staff entry once it has a website). The router always works with root-level URLs
 * (`/m/student`, pins, notification links); APP_BASE_HREF adds the prefix the address bar shows.
 *
 * index.html keeps `<base href="/">`, so assets, `boot/*.js`, `/i18n/*.json` and the lazy chunks resolve the same under
 * both. The pages that stay at the root whatever the base are plain absolute hrefs, never router links: the print
 * pages a console page opens in a new tab (`/print/…`), the public links the API builds (`/r/<token>`, `/s/<token>`).
 */
export const ADMIN_BASE = '/admin';

/** `/admin` itself or a path under it (never `/administrator`). */
const UNDER_ADMIN = /^\/admin(\/|$)/;

/** The base of the page at `pathname`: '/admin' under the console's mount point, else '/'. */
export function appBaseHref(pathname: string): string {
  return UNDER_ADMIN.test(pathname) ? ADMIN_BASE : '/';
}

/** The router-level path of a browser path: `/admin/m/student` → `/m/student`, `/admin` → `/`; any other path as is. */
export function appPath(pathname: string): string {
  return UNDER_ADMIN.test(pathname) ? pathname.slice(ADMIN_BASE.length) || '/' : pathname;
}

/** APP_BASE_HREF of the page the app was entered at, read once at startup (app.config.ts). */
export function provideAppBaseHref(): Provider {
  return { provide: APP_BASE_HREF, useFactory: () => appBaseHref(inject(DOCUMENT).location.pathname) };
}
