import { PORTAL_LINK_FRAGMENT_PARAM, PORTAL_LINK_TOKEN_RE } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). A staff-issued login link «رابط الدخول إلى البوابة» is `https://<center host>/portal/login#t=<token>`
 * (@ecms/shared portalLoginUrl): the token rides in the URL FRAGMENT, which never reaches a server, a log or a Referer.
 * The portal shell takes it out of the address bar the moment it starts (history.replaceState — before the config
 * call, before anything is drawn), keeps it in memory only and posts it once to API.portal.auth.link.
 */

/** The `t=` parameter of a fragment (`#t=…`, also `#x=1&t=…`), decoded; null when there is none. */
export function linkTokenFromHash(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return null;
  for (const part of raw.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq) !== PORTAL_LINK_FRAGMENT_PARAM) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1));
    } catch {
      return part.slice(eq + 1);
    }
  }
  return null;
}

/** A token worth one request: 43 base64url characters (anything else is answered «رابط الدخول غير صالح» at once). */
export const isLinkToken = (t: string | null | undefined): t is string => !!t && PORTAL_LINK_TOKEN_RE.test(t);

/**
 * Reads the login link's token and strips the WHOLE fragment from the address bar (and the history entry), keeping the
 * path, the query and the history state. Returns the token ('' for an empty `t=`), or null when the URL has none.
 */
export function takeLinkToken(loc: Pick<Location, 'hash' | 'pathname' | 'search'>, hist: Pick<History, 'state' | 'replaceState'>): string | null {
  const token = linkTokenFromHash(loc.hash);
  if (token === null) return null;
  hist.replaceState(hist.state, '', `${loc.pathname}${loc.search}`);
  return token;
}
