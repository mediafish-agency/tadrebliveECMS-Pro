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
 * X-Robots-Tag too). Its URL — which holds the token — never leaves as a Referer either: index.html's
 * `<meta name="referrer" content="strict-origin">` sends the origin only (kept as is: same-origin requests keep their
 * Origin for the API's CSRF check). Call in the page's injection context; the tag goes when the page is destroyed.
 */
export function usePublicLinkMeta(): void {
  const meta = inject(Meta);
  meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });
  inject(DestroyRef).onDestroy(() => meta.removeTag("name='robots'"));
}
