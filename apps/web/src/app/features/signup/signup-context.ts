/**
 * What the /signup wizard reads from the visitor's arrival and sends with step 1 (pure; signup-context.spec.ts):
 * the plan and period of the pricing CTA (`?plan=&period=`), the campaign tags (`utm_*`, `gclid`, `fbclid`) and the
 * first-party analytics id `_ecms_cid` — only while the visitor's consent cookie says analytics (the cookie itself is
 * set only with that consent and deleted when it is withdrawn; docs/SAAS-DESIGN.md §1.6).
 * Also the links the wizard opens: a center's own sign-in link and the «الدخول إلى مركزك» handoff, both checked to
 * be a center of this platform before a full page load goes there.
 */
import {
  ANALYTICS_CID_COOKIE, CONSENT_COOKIE, RESERVED_SLUGS, SAAS_PERIODS, SAAS_PLAN_CODE_RE, SLUG_RE, normalizeEgMobile, e164ToLocal, parseConsentCookie,
  type SaasPeriod, type SaasUtm,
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
};
/** The longest tag kept (the server trims again). */
export const UTM_VALUE_MAX = 200;

/** The campaign tags of the landing URL; undefined when there are none. Control characters are dropped. */
export function readUtm(q: QueryLike): SaasUtm | undefined {
  const utm: SaasUtm = {};
  for (const [key, param] of Object.entries(UTM_KEYS) as [keyof SaasUtm, string][]) {
    const v = (q.get(param) ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, UTM_VALUE_MAX);
    if (v) utm[key] = v;
  }
  return Object.keys(utm).length ? utm : undefined;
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
