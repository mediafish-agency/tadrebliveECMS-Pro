// @ts-check
/**
 * site-tags.js — the browser tags of the platform's marketing pages (Phase 7, P7-B; docs/PHASE7-PLAN.md §B.4). OWNER:
 * P7-B. A first-party Angular global script (angular.json: bundleName "site-tags", inject: false) that NO page links:
 * site.js injects it (with its SRI) only on a page whose config names tags (`#ecms-site` .tags — the platform host's tag
 * pages, while `analytics.browserTags` is on), only after the visitor's consent, once the page has loaded and is idle.
 * The vendors' bootstraps are this file's own code (no inline script; CSP `script-src 'self'` + the enabled vendors'
 * origins only):
 *  - the Google tag (GA4, and Google Ads with marketing consent): Consent Mode v2 "basic" — nothing of Google's loads
 *    before consent; `consent default` denied (wait_for_update), then `consent update` from the choice (analytics →
 *    analytics_storage; marketing → ad_storage, ad_user_data, ad_personalization); GA4 config with `cookie_domain:
 *    'none'` (host-only cookies, never `.tadreb.live`), 180-day cookies, Google signals only with marketing consent, a
 *    `page_location` that keeps the campaign keys only, and NO page view of its own (site.js decides: GA4 gets an event
 *    from gtag or from the server, never both);
 *  - the Meta Pixel (marketing consent): `consent grant`, `autoConfig` off (no automatic events, no form scraping), no
 *    advanced matching (init without user data), events with site.js's `eventID` (the server's CAPI sends the same id);
 *  - the TikTok Pixel (marketing consent): `holdConsent` → `grantConsent` → `load`, events with site.js's `event_id`.
 * Protocol (@ecms/shared tracking.ts TAGS_DOM_EVENTS): it announces itself with `ecms:tags-boot`; site.js answers with
 * `ecms:consent` {analytics, marketing} and replays its queued `ecms:event` {name, id, gtag, pixels, params}; it reports
 * GA4's fate with `ecms:tags` {gtag: 'loaded' | 'failed' | 'off'}. A withdrawal arrives as `ecms:consent`: the vendors
 * are revoked (site.js then deletes their cookies and reloads the page).
 */
(() => {
  const d = document;
  const w = /** @type {Window & Record<string, any>} */ (window);
  /** @typedef {{ src: string, integrity?: string, ga4?: string, gads?: string, meta?: string, tiktok?: string }} SiteTags */
  /** @type {SiteTags | null} */
  let cfg = null;
  try {
    cfg = JSON.parse(d.getElementById('ecms-site')?.textContent || 'null')?.tags || null;
  } catch { /* no config */ }
  if (!cfg || w['__ecmsTags']) return;
  w['__ecmsTags'] = true;
  const tags = cfg;

  // @ecms/shared tracking.ts TRACKING_EVENT_MAP — the browser's names (a spec keeps the two equal)
  /** @type {Record<string, { gtag: string | null, meta: string | null, tiktok: string | null }>} */
  const NAMES = {
    page_view: { gtag: 'page_view', meta: 'PageView', tiktok: 'page' },
    view_content: { gtag: null, meta: 'ViewContent', tiktok: 'ViewContent' },
    contact: { gtag: 'whatsapp_click', meta: 'Contact', tiktok: 'Contact' },
    generate_lead: { gtag: null, meta: 'Lead', tiktok: 'Lead' },
  };
  // @ecms/shared site/dto.ts TRACKING_QUERY_KEYS: the only query keys a vendor ever sees in a page URL
  const KEEP = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid', 'ttclid', 'gbraid', 'wbraid'];
  const COOKIE_DAYS_S = 15552000;

  let consent = { analytics: false, marketing: false };
  let gtagOn = false;
  let gtagLoaded = false;
  let ga4On = false;
  let gadsOn = false;
  let metaOn = false;
  let tiktokOn = false;

  // the page reports Trusted Types violations (report-only): our loader passes a policy that admits the three vendors'
  // script hosts only
  const VENDOR_SCRIPT = /^https:\/\/(www\.googletagmanager\.com\/gtag\/js|connect\.facebook\.net\/en_US\/fbevents\.js|analytics\.tiktok\.com\/i18n\/pixel\/events\.js)\?|^https:\/\/connect\.facebook\.net\/en_US\/fbevents\.js$/;
  const tt = w['trustedTypes'];
  const policy = tt && tt.createPolicy ? tt.createPolicy('ecms-tags', { createScriptURL: (/** @type {string} */ u) => (VENDOR_SCRIPT.test(u) ? u : '') }) : null;

  /** @param {string} src @param {() => void} [onload] @param {() => void} [onerror] */
  function script(src, onload, onerror) {
    const s = d.createElement('script');
    s.async = true;
    s.src = policy ? policy.createScriptURL(src) : src;
    if (onload) s.onload = onload;
    if (onerror) s.onerror = onerror;
    d.head.append(s);
  }

  /** The page's URL with the campaign keys only (no query a phone, an email or a search could hide in). */
  function pageLocation() {
    const u = new URL(location.href);
    const q = new URLSearchParams();
    for (const k of KEEP) {
      const v = u.searchParams.get(k);
      if (v) q.set(k, v.slice(0, 300));
    }
    const s = q.toString();
    return `${u.origin}${u.pathname}${s ? `?${s}` : ''}`;
  }

  /** @param {string} state */
  const report = (state) => d.dispatchEvent(new CustomEvent('ecms:tags', { detail: { gtag: state } }));

  /* ---------------------------------------------------------------- Google tag (GA4 + Google Ads) */

  /** gtag(): the Arguments object itself goes to the dataLayer (Google's contract). */
  function gtag() {
    // eslint-disable-next-line prefer-rest-params
    w['dataLayer'].push(arguments);
  }
  /** @type {(...args: unknown[]) => void} */
  const g = /** @type {any} */ (gtag);

  const granted = (/** @type {boolean} */ on) => (on ? 'granted' : 'denied');
  const gtagConsent = () => g('consent', 'update', {
    analytics_storage: granted(consent.analytics), ad_storage: granted(consent.marketing),
    ad_user_data: granted(consent.marketing), ad_personalization: granted(consent.marketing),
  });

  function google() {
    const ga4 = consent.analytics && tags.ga4;
    const gads = consent.marketing && tags.gads;
    if (!gtagOn) {
      const id = ga4 || gads;
      if (!id) return report('off');
      gtagOn = true;
      w['dataLayer'] = w['dataLayer'] || [];
      g('consent', 'default', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', wait_for_update: 500 });
      gtagConsent();
      g('js', new Date());
      script(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`, () => {
        gtagLoaded = true;
        report(ga4On ? 'loaded' : 'off');
      }, () => report('failed'));
    } else gtagConsent();
    const common = { cookie_domain: 'none', cookie_expires: COOKIE_DAYS_S, page_location: pageLocation() };
    if (ga4 && !ga4On) {
      ga4On = true;
      g('config', ga4, { ...common, send_page_view: false, allow_google_signals: consent.marketing, allow_ad_personalization_signals: consent.marketing });
      // analytics granted after gtag.js came for Google Ads alone: GA4 is there now
      if (gtagLoaded) report('loaded');
    }
    if (gads && !gadsOn) {
      gadsOn = true;
      g('config', gads, common);
    }
  }

  /* ---------------------------------------------------------------- Meta Pixel */

  function meta() {
    if (metaOn || !consent.marketing || !tags.meta) return;
    metaOn = true;
    /** @type {any} */
    const n = function () {
      // eslint-disable-next-line prefer-rest-params
      if (n.callMethod) n.callMethod.apply(n, arguments); else n.queue.push(arguments);
    };
    if (!w['_fbq']) w['_fbq'] = n;
    w['fbq'] = n;
    n.push = n;
    n.loaded = true;
    n.version = '2.0';
    n.queue = [];
    n('consent', 'grant');
    n('set', 'autoConfig', false, tags.meta);
    n('init', tags.meta);
    script('https://connect.facebook.net/en_US/fbevents.js');
  }

  /* ---------------------------------------------------------------- TikTok Pixel */

  function tiktok() {
    if (tiktokOn || !consent.marketing || !tags.tiktok) return;
    tiktokOn = true;
    const methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent'];
    w['TiktokAnalyticsObject'] = 'ttq';
    /** @type {any} */
    const ttq = (w['ttq'] = w['ttq'] || []);
    ttq.methods = methods;
    ttq.setAndDefer = (/** @type {any} */ t, /** @type {string} */ m) => {
      t[m] = (/** @type {unknown[]} */ ...args) => t.push([m, ...args]);
    };
    for (const m of methods) ttq.setAndDefer(ttq, m);
    ttq.instance = (/** @type {string} */ id) => {
      const e = ttq._i[id] || [];
      for (const m of methods) ttq.setAndDefer(e, m);
      return e;
    };
    ttq.load = (/** @type {string} */ id, /** @type {Record<string, unknown>} */ opts) => {
      const u = 'https://analytics.tiktok.com/i18n/pixel/events.js';
      ttq._i = ttq._i || {};
      ttq._i[id] = [];
      ttq._i[id]._u = u;
      ttq._t = ttq._t || {};
      ttq._t[id] = +new Date();
      ttq._o = ttq._o || {};
      ttq._o[id] = opts || {};
      script(`${u}?sdkid=${encodeURIComponent(id)}&lib=ttq`);
    };
    ttq.holdConsent();
    ttq.grantConsent();
    ttq.load(tags.tiktok);
  }

  /* ---------------------------------------------------------------- consent and events */

  /** @param {{ analytics: boolean, marketing: boolean }} next */
  function apply(next) {
    const before = consent;
    consent = { analytics: !!next.analytics, marketing: !!next.marketing };
    if (gtagOn || consent.analytics || consent.marketing) google();
    if (before.marketing && !consent.marketing) {
      if (metaOn) w['fbq']('consent', 'revoke');
      if (tiktokOn) w['ttq'].revokeConsent();
      return;
    }
    meta();
    tiktok();
  }

  /** @param {{ name: string, id: string, gtag?: boolean, pixels?: boolean, params?: Record<string, string> }} e */
  function track(e) {
    const n = NAMES[e.name];
    if (!n || typeof e.id !== 'string') return;
    const params = e.params || {};
    if (e.gtag && ga4On && consent.analytics && n.gtag) {
      g('event', n.gtag, { ...params, send_to: tags.ga4, ...(e.name === 'page_view' ? { page_location: pageLocation(), page_title: d.title } : {}) });
    }
    if (!e.pixels || !consent.marketing) return;
    if (metaOn && n.meta) w['fbq']('track', n.meta, params, { eventID: e.id });
    if (tiktokOn && n.tiktok) {
      if (n.tiktok === 'page') w['ttq'].page();
      else w['ttq'].track(n.tiktok, params, { event_id: e.id });
    }
  }

  d.addEventListener('ecms:consent', (e) => {
    const c = /** @type {CustomEvent<{ analytics: boolean, marketing: boolean }>} */ (e).detail;
    if (c) apply(c);
  });
  d.addEventListener('ecms:event', (e) => {
    const x = /** @type {CustomEvent<{ name: string, id: string, gtag?: boolean, pixels?: boolean, params?: Record<string, string> }>} */ (e).detail;
    if (x) track(x);
  });
  d.dispatchEvent(new CustomEvent('ecms:tags-boot'));
})();
