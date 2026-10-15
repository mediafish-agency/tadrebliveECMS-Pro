/**
 * A staff-issued login link «رابط الدخول إلى البوابة» is `https://<center host>/portal/login#t=<token>` (@ecms/shared
 * portalLoginUrl): the token rides in the URL FRAGMENT, which never reaches a server, a log or a Referer. It leaves the
 * address bar BEFORE the app starts (Phase 4 final follow-up, Q4-B3): main.ts → portal-preload.ts takeLinkToken() runs
 * before bootstrapApplication(), whose app initializer already sends /api/boot?portal=1 — so no request of the page is
 * ever made from a URL holding it. The token then waits here, in memory only, for the portal shell (takeHeldLinkToken),
 * which posts it once to API.portal.auth.link. In the app's initial code on purpose (a few lines, no portal code: the
 * portal's own modules re-export these — features/portal/portal-link.ts). It imports nothing: one constant from
 * @ecms/shared would bring the shared portal module (its errors, limits, notices…) into the initial bundle.
 */

/** @ecms/shared PORTAL_LINK_FRAGMENT_PARAM (portal-preload.spec.ts keeps them equal). */
export const LINK_FRAGMENT_PARAM = 't';

/** The `t=` parameter of a fragment (`#t=…`, also `#x=1&t=…`), decoded; null when there is none. */
export function linkTokenFromHash(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return null;
  for (const part of raw.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq) !== LINK_FRAGMENT_PARAM) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1));
    } catch {
      return part.slice(eq + 1);
    }
  }
  return null;
}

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

let held: string | null = null;

/** The startup (portal-preload.ts): keep the token it took out of the address bar for the portal shell. */
export function holdLinkToken(token: string): void {
  held = token;
}

/** The portal shell: the token the startup took (once — a second call answers null), or null. */
export function takeHeldLinkToken(): string | null {
  const t = held;
  held = null;
  return t;
}
