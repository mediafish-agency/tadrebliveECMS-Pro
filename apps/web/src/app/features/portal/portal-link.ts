import { PORTAL_LINK_TOKEN_RE } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). A staff-issued login link «رابط الدخول إلى البوابة» is `https://<center host>/portal/login#t=<token>`
 * (@ecms/shared portalLoginUrl): the token rides in the URL FRAGMENT, which never reaches a server, a log or a Referer.
 * The app's startup takes it out of the address bar before the app starts (core/http/portal-link-early.ts, called by
 * main.ts → portal-preload.ts before bootstrapApplication: Q4-B3) and holds it in memory; the portal shell takes it from
 * there (or from the address bar itself, for a link pasted into an open tab) and posts it once to API.portal.auth.link.
 */
export { linkTokenFromHash, takeHeldLinkToken, takeLinkToken } from '../../core/http/portal-link-early';

/** A token worth one request: 43 base64url characters (anything else is answered «رابط الدخول غير صالح» at once). */
export const isLinkToken = (t: string | null | undefined): t is string => !!t && PORTAL_LINK_TOKEN_RE.test(t);

