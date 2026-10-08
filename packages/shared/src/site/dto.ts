/**
 * Contracts between ecms-site (apps/api/src/site), site.js (apps/web/src/site) and the API's public intake endpoints
 * (docs/SAAS-DESIGN.md §1.2, §1.4, §1.6): headers, the page config block, the consent cookie, the first-party
 * analytics relay (`collect`), Core Web Vitals beacons (`rum`) and the renderer purge.
 */
import type { Lang } from '../i18n.js';
import type { SaasUtm } from '../commerce.js';

/* ------------------------------------------------------------------ headers & internal endpoints */

/** Every ecms-site response carries `X-ECMS-Renderer: site` (Caddy contract test, deploy-caddy.sh probe). */
export const SITE_RENDERER_HEADER = 'X-ECMS-Renderer';
export const SITE_RENDERER_VALUE = 'site';
/** The key on /__site/* calls: HKDF from ECMS_SECRET_KEY (never a separate secret). */
export const SITE_KEY_HEADER = 'X-ECMS-Site-Key';

/** `site_state.scope_key`: the platform site, or a center's site (Phase 3). */
export const SITE_SCOPE_PLATFORM = 'platform';
export const siteScopeForTenant = (tenantId: number): string => `t:${tenantId}`;

/** POST /__site/purge (after commit, from the API): ecms-site re-reads site_state until `epoch >= sent`, then evicts. */
export interface SitePurgeRequest {
  scope: string;
  epoch: number;
}

/** Host kinds as recorded by the analytics / RUM intake (no tenant resolution, no tenant pool). */
export const SITE_HOST_KINDS = ['platform', 'center'] as const;
export type SiteHostKind = (typeof SITE_HOST_KINDS)[number];

/* ------------------------------------------------------------------ page config (no inline scripts) */

/** `<script type="application/json" id="ecms-site">` — the only configuration site.js reads (CSP: no inline JS). */
export const SITE_CONFIG_SCRIPT_ID = 'ecms-site';

export interface SiteClientConfig {
  v: 1;
  lang: Lang;
  hostKind: SiteHostKind;
  /** a stable page type for RUM grouping ('home', 'pricing', 'blog-post', …) */
  pageType: string;
  consent: { version: number };
  /** server-side analytics configured and enabled (collect is still sent only after consent) */
  collect: boolean;
  /** share of page views that send Core Web Vitals (0–1) */
  rumSample: number;
}

/* ------------------------------------------------------------------ consent */

/** `ecms_consent=v<ver>.<a><m>.<ts>` — a = analytics, m = marketing (1/0), ts = epoch seconds; 180 days. */
export const CONSENT_COOKIE = 'ecms_consent';
/** The first-party analytics id: random, set only with analytics consent, deleted when it is withdrawn. */
export const ANALYTICS_CID_COOKIE = '_ecms_cid';
export const CONSENT_MAX_AGE_DAYS = 180;

export interface ConsentState {
  version: number;
  analytics: boolean;
  marketing: boolean;
  /** epoch seconds */
  at: number;
}

export const formatConsentCookie = (s: ConsentState): string => `v${s.version}.${s.analytics ? 1 : 0}${s.marketing ? 1 : 0}.${Math.floor(s.at)}`;

export function parseConsentCookie(value: string | null | undefined): ConsentState | null {
  const m = /^v(\d{1,6})\.([01])([01])\.(\d{1,12})$/.exec(value ?? '');
  return m ? { version: Number(m[1]), analytics: m[2] === '1', marketing: m[3] === '1', at: Number(m[4]) } : null;
}

/* ------------------------------------------------------------------ analytics relay (POST API.publicSite.collect) */

/** Events site.js may send; `sign_up` / `purchase` are sent by the server itself. */
export const COLLECT_EVENTS = ['page_view', 'generate_lead'] as const;
export type CollectEvent = (typeof COLLECT_EVENTS)[number];

/** Query keys stripped from the HTML cache key (kept in the URL for site.js). */
export const TRACKING_QUERY_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid'] as const;

export interface CollectRequest {
  event: CollectEvent;
  /** path + allowlisted query */
  page: string;
  referrer?: string | null;
  utm?: SaasUtm;
  /** what the visitor accepted; the server drops the event without analytics consent */
  consent: { version: number; analytics: boolean; marketing: boolean };
  /** `_ecms_cid` */
  cid?: string | null;
  /** Meta click / browser ids, only with marketing consent */
  fbc?: string | null;
  fbp?: string | null;
}

/* ------------------------------------------------------------------ Core Web Vitals (POST API.publicSite.rum) */

export const RUM_METRICS = ['LCP', 'CLS', 'INP'] as const;
export type RumMetric = (typeof RUM_METRICS)[number];
/** 20% of page views; no cookie and no identifier. */
export const RUM_SAMPLE_RATE = 0.2;

export interface RumBeacon {
  metric: RumMetric;
  /** ms for LCP / INP, unitless for CLS */
  value: number;
  pageType: string;
  hostKind: SiteHostKind;
}

export const RUM_LIMITS = { maxValueMs: 60_000, maxCls: 10, pageTypeRe: /^[a-z0-9-]{1,40}$/ } as const;
