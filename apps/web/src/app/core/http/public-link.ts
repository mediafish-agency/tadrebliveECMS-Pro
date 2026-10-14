import { DestroyRef, inject } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { appPath } from '../context/app-base';

/**
 * Pages anyone may open, signed in or not: the public receipt `/r/<token>`, a student's results `/s/<token>`, the
 * self-serve signup wizard `/signup` (platform host; docs/SAAS-DESIGN.md §5.4), and the student and guardian portal
 * `/portal` (Phase 4, §7: it has its own session — the `__Host-ecms_prt` cookie and a portal token — never a staff one).
 * The app never restores a staff session there (app.config.ts), so nothing authenticated runs (no refresh, no
 * notification stream, no LMS status), a staff member opening a student's link does not bring their own session into
 * it, a console session never runs inside the public wizard, and a staff session never runs inside the portal.
 */
export const SESSION_FREE_PATH = /^\/(?:[rs]\/|signup(?:\/|$)|portal(?:\/|$))/;

/** The student and guardian portal's pages (`/portal/**`, at the root of a center host only). */
export const PORTAL_PATH = /^\/portal(?:\/|$)/;

/** Whether the browser path is a public link's page, at the root or under the `/admin` base (core/context/app-base.ts). */
export function isSessionFreePath(pathname: string): boolean {
  return SESSION_FREE_PATH.test(appPath(pathname));
}

/** index.html's referrer policy: links leave with the origin only, same-origin API calls keep their Origin. */
export const APP_REFERRER_POLICY = 'strict-origin';
/** A public link page's: its URL holds the token, so nothing it loads or links to gets a Referer at all. */
export const PUBLIC_LINK_REFERRER_POLICY = 'no-referrer';

/**
 * The page's own "headers" of a public link, while it is shown: never indexed (`robots`; the API and the proxy send
 * X-Robots-Tag too), and its URL — which holds the token — never leaves as a Referer: the referrer meta becomes
 * `no-referrer` (an API call keeps its Origin: fetch and XHR are CORS-mode requests, whose Origin the policy does not
 * touch). Chromium ignores the policy for the URLs of inline styles (Taiga's icon masks): the page's providers carry
 * providePublicLinkIcons() for those (public-link-icons.ts). Call in the page's injection context; when the page is
 * destroyed the robots tag goes and the app's referrer policy comes back.
 */
export function usePublicLinkMeta(): void {
  const meta = inject(Meta);
  meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });
  meta.updateTag({ name: 'referrer', content: PUBLIC_LINK_REFERRER_POLICY });
  inject(DestroyRef).onDestroy(() => {
    meta.removeTag("name='robots'");
    meta.updateTag({ name: 'referrer', content: APP_REFERRER_POLICY });
  });
}
