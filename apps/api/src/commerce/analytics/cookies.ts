/**
 * The ad networks' first-party cookies as the server reads them from a same-origin request (docs/PHASE7-PLAN.md §B.3):
 * the Measurement Protocol is stitched to the gtag session through GA4's own client and session ids, CAPI / the
 * Events API match on Meta's `_fbp` / `_fbc` and TikTok's `_ttp`. Each value is checked against its vendor's format;
 * anything else is ignored (a cookie is visitor input). The caller decides what consent allows.
 *  - `_ga`            `GA1.<n>.<random>.<epoch>` → the client id `<random>.<epoch>`;
 *  - `_ga_<stream>`   `GS1.1.<sid>.<n>.…` (the older format) or `GS2.1.s<sid>$o<n>$g…$t…` (2025's) → the session id;
 *  - `_fbp`           `fb.<n>.<ms>.<random>`;  `_fbc` `fb.<n>.<ms>.<fbclid>`;
 *  - `_ttp`           TikTok's browser id (opaque, URL-safe).
 */
import { ANALYTICS_CID_COOKIE } from '@ecms/shared';

export interface VendorCookies {
  /** `_ecms_cid` */
  ecmsCid: string | null;
  /** GA4 client id (from `_ga`) */
  gaCid: string | null;
  /** GA4 session id (from `_ga_<stream>`; the stream's own cookie when `measurementId` is given) */
  gaSid: string | null;
  fbp: string | null;
  fbc: string | null;
  ttp: string | null;
}

const take = (v: unknown, re: RegExp, max = 300): string | null => (typeof v === 'string' && v.length <= max && re.test(v) ? v : null);

/** `_ga` → `<random>.<epoch>`. */
export function gaClientId(raw: unknown): string | null {
  const v = take(raw, /^GA1\.\d+\.\d{1,20}\.\d{1,20}$/);
  return v ? v.split('.').slice(2).join('.') : null;
}

/** `_ga_<stream>` (GS1 or GS2) → the session id. */
export function gaSessionId(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 300) return null;
  const gs1 = /^GS1\.\d+\.(\d{1,20})\./.exec(raw);
  if (gs1) return gs1[1]!;
  const gs2 = /^GS2\.\d+\.s(\d{1,20})(\$|$)/.exec(raw);
  return gs2 ? gs2[1]! : null;
}

/** The stream cookie of a measurement id: `G-ABC123` → `_ga_ABC123`. */
export const gaStreamCookie = (measurementId: string): string => `_ga_${measurementId.replace(/^G-/, '')}`;

/** The vendor cookies of a request's parsed cookies (cookie-parser's `req.cookies`). */
export function vendorCookies(cookies: Record<string, unknown> | undefined, measurementId?: string | null): VendorCookies {
  const c = cookies ?? {};
  let gaSid: string | null = null;
  if (measurementId) gaSid = gaSessionId(c[gaStreamCookie(measurementId)]);
  if (!gaSid) {
    // without the stream's id (or its cookie): the one stream cookie there is
    const streams = Object.keys(c).filter((k) => /^_ga_[A-Z0-9]{4,20}$/.test(k));
    if (streams.length === 1) gaSid = gaSessionId(c[streams[0]!]);
  }
  return {
    ecmsCid: take(c[ANALYTICS_CID_COOKIE], /^[A-Za-z0-9._-]{8,100}$/),
    gaCid: gaClientId(c['_ga']),
    gaSid,
    fbp: take(c['_fbp'], /^fb\.\d\.\d{10,16}\.\d{1,25}$/),
    fbc: take(c['_fbc'], /^fb\.\d\.\d{10,16}\.[A-Za-z0-9._~-]{1,250}$/),
    ttp: take(c['_ttp'], /^[A-Za-z0-9._~-]{8,100}$/),
  };
}
