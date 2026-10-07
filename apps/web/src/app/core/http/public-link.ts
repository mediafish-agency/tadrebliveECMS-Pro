import { DestroyRef, inject } from '@angular/core';
import { Meta } from '@angular/platform-browser';

/**
 * Pages anyone holding a link may open, signed in or not: the public receipt `/r/<token>` and a student's results
 * `/s/<token>`. The app never restores a session there (app.config.ts), so nothing authenticated runs (no refresh, no
 * notification stream, no LMS status) and a staff member opening a student's link does not bring their own session
 * into it.
 */
export const SESSION_FREE_PATH = /^\/[rs]\//;

/**
 * The page's own "headers" of a public link, while it is shown: never indexed (`robots`; the API and the proxy send
 * X-Robots-Tag too) and never sending its URL — which holds the token — as a Referer to another site (`referrer`).
 * Call in the page's injection context; the tags go when the page is destroyed.
 */
export function usePublicLinkMeta(): void {
  const meta = inject(Meta);
  meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });
  meta.updateTag({ name: 'referrer', content: 'no-referrer' });
  inject(DestroyRef).onDestroy(() => {
    meta.removeTag("name='robots'");
    meta.removeTag("name='referrer'");
  });
}
