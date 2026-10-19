/**
 * Consent-gated ad tracking (docs/PHASE7-PLAN.md §B; Phase 7 — P7-B). One contract for the three places an ad event
 * can come from:
 *  - the browser tags (apps/web/src/site/site-tags.js, loaded by site.js only after consent, only on TAG_PAGE_TYPES of
 *    the platform host, only while `platform_settings.analytics.browserTags` is on): the Google tag (GA4 + Google Ads,
 *    Consent Mode v2 "basic"), the Meta Pixel and the TikTok Pixel;
 *  - the first-party collect beacon of site.js (`POST /api/public/collect`): page_view, view_content, contact;
 *  - the server relay (apps/api/src/commerce/analytics/**): GA4 Measurement Protocol, Meta Conversions API and TikTok
 *    Events API v1.3 — the only path for the conversions no tag may see (signup, trial, purchase: they happen in the
 *    /signup SPA, in the console or on a center host).
 * The browser and the server name the SAME event with the same `event_id`, so Meta and TikTok keep one of the two; GA4
 * has no such dedup, so an event goes to GA4 either by gtag or by the Measurement Protocol, never both
 * (`ga4: 'without-gtag'`).
 *
 * Nothing here is a secret and nothing here hashes (the browser has no node:crypto): the normalizations are shared, the
 * sha256 is the API's (commerce/analytics/hash.ts).
 */
import type { SaasUtm } from './commerce.js';
import type { SitePageType } from './site/dto.js';

/* ------------------------------------------------------------------ events */

/** Every ad event of the system (the browser's and the server's). */
export const TRACKING_EVENTS = ['page_view', 'view_content', 'contact', 'generate_lead', 'sign_up', 'trial_start', 'purchase'] as const;
export type TrackingEvent = (typeof TRACKING_EVENTS)[number];

/** The vendors of the browser tags; the server relay knows `ga4`, `meta` and `tiktok` (Google Ads has no server API here). */
export const TRACKING_VENDORS = ['ga4', 'gads', 'meta', 'tiktok'] as const;
export type TrackingVendor = (typeof TRACKING_VENDORS)[number];
export type RelayProvider = 'ga4' | 'meta' | 'tiktok';
export const RELAY_PROVIDERS: readonly RelayProvider[] = ['ga4', 'meta', 'tiktok'];

/** How an event id starts (`<prefix>.<…>`). */
export type TrackingIdPrefix = 'pv' | 'vc' | 'ct' | 'ld' | 'su' | 'tr' | 'pu' | 'sb';

export interface TrackingEventSpec {
  /** the prefix of its event_id (`pv.<16 hex>` …) */
  idPrefix: TrackingIdPrefix;
  /** what the browser sends after consent; null = never in a browser */
  browser: { gtag: string | null; meta: string | null; tiktok: string | null } | null;
  /** what the server relay sends; null = not to that provider */
  server: { ga4: string | null; meta: string | null; tiktok: string | null };
  /**
   * `always`: GA4 gets it from the server only (gtag never sends it); `without-gtag`: from the server only when the
   * page's gtag did not load (the collect beacon's `gtag: false`), else gtag sends it — never both
   */
  ga4: 'always' | 'without-gtag' | 'never';
}

/**
 * The event map (docs/PHASE7-PLAN.md §B.2). TikTok's names, checked 2026-10 («How to adopt TikTok's updated standard
 * events», ads.tiktok.com help; the standard events page of 2026-04): `SubmitForm` is now called `Lead` and
 * `CompletePayment` now `Purchase` — the old names still work, new pixels should use the new ones — plus
 * `CompleteRegistration`, `ViewContent` and `Contact` unchanged; `StartTrial` is a TikTok standard event too (P7-Q: the
 * trial's start reaches TikTok as it reaches Meta). One constant: a rename is one line here.
 */
export const TRACKING_EVENT_MAP: Readonly<Record<TrackingEvent, TrackingEventSpec>> = {
  page_view: { idPrefix: 'pv', browser: { gtag: 'page_view', meta: 'PageView', tiktok: 'page' }, server: { ga4: 'page_view', meta: 'PageView', tiktok: null }, ga4: 'without-gtag' },
  view_content: { idPrefix: 'vc', browser: { gtag: null, meta: 'ViewContent', tiktok: 'ViewContent' }, server: { ga4: null, meta: 'ViewContent', tiktok: 'ViewContent' }, ga4: 'never' },
  contact: { idPrefix: 'ct', browser: { gtag: 'whatsapp_click', meta: 'Contact', tiktok: 'Contact' }, server: { ga4: 'whatsapp_click', meta: 'Contact', tiktok: 'Contact' }, ga4: 'without-gtag' },
  generate_lead: { idPrefix: 'ld', browser: { gtag: null, meta: 'Lead', tiktok: 'Lead' }, server: { ga4: 'generate_lead', meta: 'Lead', tiktok: 'Lead' }, ga4: 'always' },
  sign_up: { idPrefix: 'su', browser: null, server: { ga4: 'sign_up', meta: 'CompleteRegistration', tiktok: 'CompleteRegistration' }, ga4: 'always' },
  trial_start: { idPrefix: 'tr', browser: null, server: { ga4: 'trial_start', meta: 'StartTrial', tiktok: 'StartTrial' }, ga4: 'always' },
  purchase: { idPrefix: 'pu', browser: null, server: { ga4: 'purchase', meta: 'Purchase', tiktok: 'Purchase' }, ga4: 'always' },
};

/** Meta's second event of a center's FIRST paid invoice (server only; its own id `sb.<hmac(subscription)>`). */
export const META_SUBSCRIBE_EVENT = 'Subscribe';

/* ------------------------------------------------------------------ event ids */

/** A page event's id, made by site.js: `pv|vc|ct` + `.` + 16 lowercase hex (8 random bytes). */
export const PAGE_EVENT_ID_RE = /^(pv|vc|ct)\.[0-9a-f]{16}$/;
/** A lead's id, made by the API at POST leads (16 random bytes, base64url) and answered in LeadResponse.eventId. */
export const LEAD_EVENT_ID_RE = /^ld\.[A-Za-z0-9_-]{22}$/;
/** A server event's id: HMAC-SHA256 of `kind:subject` (HKDF key `ecms:tracking-event-id`), 16 bytes base64url. */
export const SERVER_EVENT_ID_RE = /^(su|tr|pu|sb)\.[A-Za-z0-9_-]{22}$/;

/* ------------------------------------------------------------------ pages and consent */

/**
 * The page types that may carry the browser tags (§B.4) — never `help*`, `legal`, `signin*`, `not-found` / `error`; the
 * /signup SPA, the console, a center host and the editor's preview are not rendered by this path at all.
 */
export const TAG_PAGE_TYPES = ['home', 'features', 'feature', 'pricing', 'about', 'landing', 'page', 'demo', 'contact', 'blog', 'blog-tag', 'blog-post'] as const satisfies readonly SitePageType[];
export type TagPageType = (typeof TAG_PAGE_TYPES)[number];
const TAG_PAGE_SET: ReadonlySet<string> = new Set(TAG_PAGE_TYPES);
export const isTagPageType = (t: string): t is TagPageType => TAG_PAGE_SET.has(t);

/** Pages whose view is a `view_content` (Meta / TikTok ViewContent). */
export const VIEW_CONTENT_PAGE_TYPES = ['pricing', 'features', 'feature', 'landing'] as const satisfies readonly TagPageType[];

/**
 * The browser tags need consent texts that name the vendors: a `consent_texts.version` below this was given under the
 * Phase 6 texts («دون أي برنامج من Google أو Meta على الصفحة»), so the renderer emits no tags until version 2 is
 * published (a choice stored for version 1 is then asked again anyway).
 */
export const TAGS_MIN_CONSENT_VERSION = 2;
/**
 * The version of the renderer's BUILT-IN consent texts (site-kit i18n.ts, used while `consent_texts` was never
 * published): version 2 since Phase 7, whose texts name Google Analytics, Google Ads, Meta and TikTok.
 */
export const DEFAULT_CONSENT_TEXTS_VERSION = 2;
/** The consent a signup recorded (`signups.ad_ctx`) counts for its server events this long after `created_at`. */
export const TRACKING_CONSENT_MAX_DAYS = 180;

/* ------------------------------------------------------------------ browser storage and cookies */

/** sessionStorage: the landing's campaign keys (+ `at`, `landing`), always (no identifier, the tab's session only). */
export const UTM_SESSION_KEY = 'ecms_utm';
/** localStorage: the first known touch (+ `at`, `landing`), only with analytics consent; removed on withdrawal. */
export const FIRST_TOUCH_KEY = 'ecms_ft';

/**
 * The vendors' cookies, deleted on withdrawal at the host, at its parent domains (`.ecms.tadreb.live`,
 * `.tadreb.live`), and never read by site.js: `_ga`, `_ga_<id>`, `_gid`, `_gat*`, `_gcl_*` (Google), `_fbp`, `_fbc`
 * (Meta), `_ttp`, `_tt_enable_cookie`, `ttcsid*` (TikTok).
 */
export const VENDOR_COOKIE_RE = /^(_ga(_[A-Za-z0-9]+)?|_gid|_gat(_.*)?|_gcl_[a-z]+|_fbp|_fbc|_ttp|_tt_enable_cookie|ttcsid(_.*)?)$/;

/* ------------------------------------------------------------------ the browser tags (SiteClientConfig.tags) */

/** What a tag page's config block carries (only the enabled vendors; absent = no tags on this page). */
export interface SiteTagsConfig {
  /** `/site-tags.js?v=<sha8>` */
  src: string;
  /** its SRI (`sha384-…`); absent when the build is missing (development) */
  integrity?: string;
  /** GA4 measurement id `G-…` (ga4Enabled) */
  ga4?: string;
  /** Google Ads id `AW-…` (gadsEnabled; configured only with marketing consent) */
  gads?: string;
  /** Meta pixel id (metaEnabled) */
  meta?: string;
  /** TikTok pixel id (tiktokEnabled) */
  tiktok?: string;
}

/** site.js ↔ site-tags.js (document CustomEvents; no global, no inline script). */
export const TAGS_DOM_EVENTS = {
  /** site-tags.js → site.js once it runs: "send me the consent and the queued events" */
  boot: 'ecms:tags-boot',
  /** site.js → site-tags.js: `{analytics, marketing}` (a withdrawal revokes, then site.js reloads the page) */
  consent: 'ecms:consent',
  /** site.js → site-tags.js: `{name: TrackingEvent, id, gtag: boolean, params?}` */
  event: 'ecms:event',
  /** site-tags.js → site.js: `{gtag: 'loaded' | 'failed' | 'off'}` once gtag.js settled */
  state: 'ecms:tags',
} as const;

/* ------------------------------------------------------------------ hashing rules (the sha256 itself: the API) */

/** An email as Meta / TikTok hash it: trimmed, lowercased; null when it is not an address. */
export function normalizeEmailForHash(email: string | null | undefined): string | null {
  const v = (email ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}

/** Meta's phone: the E.164 digits without `+` (`+201001234567` → `201001234567`); null for anything else. */
export function metaPhoneForHash(e164: string | null | undefined): string | null {
  const v = (e164 ?? '').trim();
  return /^\+[1-9]\d{7,14}$/.test(v) ? v.slice(1) : null;
}

/** TikTok's phone: E.164 with the `+` (`+201001234567`); null for anything else. */
export function tiktokPhoneForHash(e164: string | null | undefined): string | null {
  const v = (e164 ?? '').trim();
  return /^\+[1-9]\d{7,14}$/.test(v) ? v : null;
}

/* ------------------------------------------------------------------ channels (the console's «المصدر») */

export const UTM_CHANNELS = ['google', 'meta', 'tiktok', 'other', 'direct'] as const;
export type UtmChannel = (typeof UTM_CHANNELS)[number];

const GOOGLE_SOURCES = new Set(['google', 'adwords', 'googleads', 'google_ads', 'youtube', 'gads']);
const META_SOURCES = new Set(['facebook', 'fb', 'instagram', 'ig', 'meta', 'messenger', 'audience_network', 'an']);
const TIKTOK_SOURCES = new Set(['tiktok', 'tt', 'tiktok_ads']);

/**
 * The channel of a visit's campaign keys — the same rules as the platform DB's `ecms_utm_channel(jsonb)` (migration
 * 0011_tracking; a spec runs both over the same inputs): a click id names its network (gclid / gbraid / wbraid →
 * google, fbclid → meta, ttclid → tiktok), else `utm_source` (lowercased); any other tag → other; none → direct.
 */
export function utmChannel(utm: Partial<SaasUtm> | null | undefined): UtmChannel {
  if (!utm) return 'direct';
  const has = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';
  if (has(utm.gclid) || has(utm.gbraid) || has(utm.wbraid)) return 'google';
  if (has(utm.fbclid)) return 'meta';
  if (has(utm.ttclid)) return 'tiktok';
  const source = (utm.source ?? '').trim().toLowerCase();
  if (GOOGLE_SOURCES.has(source)) return 'google';
  if (META_SOURCES.has(source)) return 'meta';
  if (TIKTOK_SOURCES.has(source)) return 'tiktok';
  return [utm.source, utm.medium, utm.campaign, utm.term, utm.content].some(has) ? 'other' : 'direct';
}

/** The source lists of utmChannel(), for the SQL function's spec. */
export const UTM_CHANNEL_SOURCES = { google: [...GOOGLE_SOURCES], meta: [...META_SOURCES], tiktok: [...TIKTOK_SOURCES] } as const;

/* ------------------------------------------------------------------ the signup's ad context (signups.ad_ctx) */

/**
 * What a signup keeps for its later server events (sign_up, trial_start, purchase), written at /signup start from the
 * same-origin request: the `ecms_consent` cookie as it was, and only what that consent allowed — the analytics ids with
 * analytics consent, the ad networks' browser ids and the user agent with marketing consent. Never an IP address (the
 * relay takes it from a live request only). Used for at most TRACKING_CONSENT_MAX_DAYS after the signup, and cleared
 * by the retention job after that (docs/PRIVACY.md R30).
 */
export interface TrackingAdContext {
  /** the consent cookie (`ecms_consent`) at signup start: version, analytics, marketing, its epoch seconds */
  consent: { v: number; a: boolean; m: boolean; at: number };
  /** analytics consent: GA4's client id (`_ga`) and session id (`_ga_<stream>`), for the Measurement Protocol */
  gaCid?: string;
  gaSid?: string;
  /** marketing consent: Meta's `_fbp` / `_fbc`, TikTok's `_ttp`, the browser's user agent */
  fbp?: string;
  fbc?: string;
  ttp?: string;
  ua?: string;
  /** the page the wizard was opened from (a path, never a query) */
  page?: string;
}
