/**
 * What the /signup wizard reads from the visitor's arrival and sends with step 1 (pure; signup-context.spec.ts):
 * the plan and period of the pricing CTA (`?plan=&period=`), the campaign tags (`utm_*` and the click ids `gclid`,
 * `fbclid`, `ttclid`, `gbraid`, `wbraid`) — the URL's, else the ones site.js kept for the tab's session
 * (sessionStorage `ecms_utm`, Phase 7) — and the first-party analytics id `_ecms_cid` and the first touch (localStorage
 * `ecms_ft`, Phase 7) — both only while the visitor's consent cookie says analytics (site.js sets them only with that
 * consent and deletes them when it is withdrawn; docs/SAAS-DESIGN.md §1.6, docs/PHASE7-PLAN.md §B.5). Whatever comes
 * from storage is visitor input: only the known keys, strings, control characters dropped, capped.
 * Also the links the wizard opens: a center's own sign-in link and the «الدخول إلى مركزك» handoff, both checked to
 * be a center of this platform before a full page load goes there.
 */
import {
  ANALYTICS_CID_COOKIE, CONSENT_COOKIE, FIRST_TOUCH_KEY, RESERVED_SLUGS, SAAS_PERIODS, SAAS_PLAN_CODE_RE, SLUG_RE, UTM_SESSION_KEY, normalizeEgMobile, e164ToLocal,
  parseConsentCookie, type SaasFirstTouch, type SaasPeriod, type SaasUtm,
} from '@ecms/shared';

/** Anything with `get(key)`: URLSearchParams, the router's ParamMap. */
export interface QueryLike {
  get(key: string): string | null;
}

/** `?plan=&period=` of the pricing CTA: only a well-formed plan code and a known period. */
export function readPlanChoice(q: QueryLike): { planCode?: string; period?: SaasPeriod } {
  const plan = (q.get('plan') ?? '').trim().toLowerCase();
  const period = (q.get('period') ?? '').trim().toLowerCase();
  return {
    ...(SAAS_PLAN_CODE_RE.test(plan) ? { planCode: plan } : {}),
    ...((SAAS_PERIODS as readonly string[]).includes(period) ? { period: period as SaasPeriod } : {}),
  };
}

const UTM_KEYS: Record<keyof SaasUtm, string> = {
  source: 'utm_source', medium: 'utm_medium', campaign: 'utm_campaign', term: 'utm_term', content: 'utm_content', gclid: 'gclid', fbclid: 'fbclid',
  ttclid: 'ttclid', gbraid: 'gbraid', wbraid: 'wbraid',
};
/** The longest tag kept (the server trims again); a click id may be longer. */
export const UTM_VALUE_MAX = 200;
export const CLICK_ID_MAX = 300;
const maxOf = (key: keyof SaasUtm): number => (UTM_KEYS[key].startsWith('utm_') ? UTM_VALUE_MAX : CLICK_ID_MAX);
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '');

/** The campaign tags of the landing URL; undefined when there are none. Control characters are dropped. */
export function readUtm(q: QueryLike): SaasUtm | undefined {
  const utm: SaasUtm = {};
  for (const [key, param] of Object.entries(UTM_KEYS) as [keyof SaasUtm, string][]) {
    const v = clean(q.get(param), maxOf(key));
    if (v) utm[key] = v;
  }
  return Object.keys(utm).length ? utm : undefined;
}

/** Anything with `getItem(key)`: sessionStorage, localStorage, a test double. */
export interface StorageLike {
  getItem(key: string): string | null;
}

/** The campaign keys of a stored record (site.js's `ecms_utm` / `ecms_ft`), validated key by key; undefined when none. */
function storedUtm(raw: string | null | undefined): { utm: SaasUtm | undefined; rec: Record<string, unknown> | null } {
  let rec: unknown = null;
  try {
    rec = raw ? JSON.parse(raw) : null;
  } catch {
    rec = null;
  }
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return { utm: undefined, rec: null };
  const r = rec as Record<string, unknown>;
  const utm: SaasUtm = {};
  for (const key of Object.keys(UTM_KEYS) as (keyof SaasUtm)[]) {
    const v = clean(r[key], maxOf(key));
    if (v) utm[key] = v;
  }
  return { utm: Object.keys(utm).length ? utm : undefined, rec: r };
}

/** The session's campaign tags site.js kept (sessionStorage `ecms_utm`); undefined when none (or storage is off). */
export function readSessionUtm(storage: StorageLike | null | undefined): SaasUtm | undefined {
  try {
    return storedUtm(storage?.getItem(UTM_SESSION_KEY)).utm;
  } catch {
    return undefined;
  }
}

/**
 * The first touch site.js kept (localStorage `ecms_ft`) — only while the consent cookie says analytics: its tags, the
 * landing path and the ISO time it was kept; undefined otherwise.
 */
export function readFirstTouch(cookies: string, storage: StorageLike | null | undefined): SaasFirstTouch | undefined {
  if (!parseConsentCookie(cookieValue(cookies, CONSENT_COOKIE))?.analytics) return undefined;
  let raw: string | null | undefined = null;
  try {
    raw = storage?.getItem(FIRST_TOUCH_KEY);
  } catch {
    return undefined;
  }
  const { utm, rec } = storedUtm(raw);
  if (!rec) return undefined;
  const landing = typeof rec['landing'] === 'string' && /^\/(?!\/)[^\s?#]{0,299}$/.test(rec['landing']) ? rec['landing'] : undefined;
  const at = typeof rec['at'] === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(rec['at']) ? rec['at'] : undefined;
  const ft: SaasFirstTouch = { ...(utm ?? {}), ...(landing ? { landing } : {}), ...(at ? { at } : {}) };
  return Object.keys(ft).length ? ft : undefined;
}

/** One cookie's value from `document.cookie`, or null. */
export function cookieValue(cookies: string, name: string): string | null {
  for (const part of cookies.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** `_ecms_cid` when the visitor accepted analytics (consent cookie `a` = 1) and it is a sane id; else null. */
export function readAnalyticsCid(cookies: string): string | null {
  const consent = parseConsentCookie(cookieValue(cookies, CONSENT_COOKIE));
  if (!consent?.analytics) return null;
  const cid = cookieValue(cookies, ANALYTICS_CID_COOKIE);
  return cid && /^[A-Za-z0-9._-]{8,100}$/.test(cid) ? cid : null;
}

/**
 * Host of `url` when it is a center of this platform (`<slug>.<platformHost>`, any port), else null: the label must be
 * a center slug (SLUG_RE) and not a reserved one (`www` is the platform's own alias, `api`, `admin`…).
 */
function centerHostOf(url: URL, platformHost: string): string | null {
  const host = url.hostname.toLowerCase();
  const base = `.${platformHost.toLowerCase()}`;
  if (!host.endsWith(base)) return null;
  const label = host.slice(0, -base.length);
  return SLUG_RE.test(label) && !(RESERVED_SLUGS as readonly string[]).includes(label) ? host : null;
}

/**
 * Whether a link the API sent may be opened by a full page load: https (or the page's own http: in local development)
 * on a center host of this platform. Anything else (another site, javascript:, a protocol-relative URL) is refused.
 */
export function isCenterUrl(raw: string | null | undefined, platformHost: string, pageProtocol: string): raw is string {
  if (!raw) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && pageProtocol === 'http:')) return false;
  if (url.username || url.password) return false;
  return centerHostOf(url, platformHost) !== null;
}

/**
 * A center sign-in link carrying the owner's mobile in its fragment, so the login page prefills it: the API's
 * `…/admin/login#handoff=<token>` gets `&phone=` (the fallback if the handoff fails), a plain sign-in link gets
 * `#phone=`. With `lang`, also `lang=` — the wizard's language, which the center's sign-in page (a new origin: nothing
 * remembered there yet) shows at once; the owner's own language (user_settings.lang, the signup's) applies once signed
 * in. Fragments never reach a server or a log; the login page removes the whole fragment at once
 * (features/auth/login.page.handoff.ts). Without a valid mobile or language the link is returned as is.
 */
export function withLoginPhone(url: string, phone: string | null | undefined, lang?: 'ar' | 'en' | null): string {
  const e164 = normalizeEgMobile(phone);
  const parts = [...(e164 ? [`phone=${e164ToLocal(e164)}`] : []), ...(lang === 'ar' || lang === 'en' ? [`lang=${lang}`] : [])];
  if (!parts.length) return url;
  return `${url}${url.includes('#') ? '&' : '#'}${parts.join('&')}`;
}

/**
 * A page of the public site (ecms-site) in the wizard's language: Arabic at the root, English under `/en`
 * (`/legal/terms` → `/en/legal/terms`, `/` → `/en`). The links are plain hrefs (full page loads).
 */
export function sitePath(path: string, lang: 'ar' | 'en'): string {
  if (lang !== 'en') return path;
  return path === '/' ? '/en' : `/en${path}`;
}
