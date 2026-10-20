/**
 * Where the payment pages may send the owner, checked in the browser before anything is opened (docs/CART-PAYMENTS-PLAN.md
 * §C; the API checks the same lists first):
 *  - Fawry's 3DS page (`redirect_3ds`): https on a FAWRY_REDIRECT_HOSTS host, as a top-level navigation only. The fake
 *    Odoo's `/__fawry/3ds/…` page on 127.0.0.1 is accepted only while the app itself runs on a loopback host (dev, e2e).
 *  - Fawry's card plugin page («إضافة بطاقة جديدة», v1.3): the same, AND exactly the plugin's path
 *    (`/atfawry/plugin/card-token`, isFawryPluginUrl), no fragment — a top-level navigation, never a frame.
 *  - the myFawry app: a `myfawry://` / `fawry://` deep link (MYFAWRY_DEEP_LINK_RE).
 *  - a QR image: a `data:image/…;base64,` URI (Odoo fetched it; the CSP's `img-src data:`), never a remote URL.
 * Pure.
 */
import { FAWRY_PLUGIN_PATH, MYFAWRY_DEEP_LINK_RE, isFawryPluginUrl, isFawryRedirectUrl } from '@ecms/shared';

/** The app's own host is a developer's machine (localhost, *.localhost, 127.0.0.1, ::1): the fake Odoo's 3DS page is allowed. */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '::1';
}

/**
 * A 3DS `redirectUrl` the page may open, or null. Two checks: the shared rule (scheme, host allowlist, no userinfo, no
 * whitespace) and the browser's own parser (it must agree on the host, and carry no credentials).
 */
export function threeDsUrl(url: unknown, pageHostname: string): string | null {
  return checked(url, pageHostname, isFawryRedirectUrl);
}

/**
 * Fawry's card plugin page the page may open («إضافة بطاقة جديدة»), or null: the shared rule (isFawryPluginUrl) and the
 * browser's own parser (the same host, no credentials, no fragment, exactly the plugin's path).
 */
export function pluginUrl(url: unknown, pageHostname: string): string | null {
  const ok = checked(url, pageHostname, isFawryPluginUrl);
  if (!ok) return null;
  const u = new URL(ok);
  return u.pathname === FAWRY_PLUGIN_PATH && !u.hash ? ok : null;
}

function checked(url: unknown, pageHostname: string, rule: (u: string, o: { allowLocal: boolean }) => boolean): string | null {
  if (typeof url !== 'string') return null;
  const allowLocal = isLoopbackHost(pageHostname);
  if (!rule(url, { allowLocal })) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.protocol === 'https:') return url;
  return allowLocal && u.protocol === 'http:' && isLoopbackHost(u.hostname) ? url : null;
}

/** A myFawry deep link the page may open (`myfawry://…` / `fawry://…`), or null. */
export const myFawryDeepLink = (url: unknown): string | null => (typeof url === 'string' && MYFAWRY_DEEP_LINK_RE.test(url) ? url : null);

/** At most 512 KB of a base64 image (Odoo caps the QR it fetched at 256 KB). */
const QR_MAX = 512 * 1024;
const QR_RE = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;

/** A QR image source the page may show: a base64 `data:image/…` URI, or null (never a remote URL). */
export const qrImageSrc = (src: unknown): string | null => (typeof src === 'string' && src.length <= QR_MAX && QR_RE.test(src) ? src : null);
