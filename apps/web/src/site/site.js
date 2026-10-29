// @ts-check
/**
 * site.js — the only script of the public sites (docs/SAAS-DESIGN.md §1.6, docs/DESIGN.md §9; docs/SITE.md). OWNER: S1.
 * Plain JavaScript checked by `tsc -p tsconfig.site.json` (allowJs + checkJs): Angular CLI `scripts` entries are not
 * compiled from TypeScript. Built as a global, NOT injected entry (angular.json: bundleName "site", inject: false);
 * ecms-site links it as /site.js?v=<sha8> with `defer`. No inline script anywhere (CSP `script-src 'self'`): it reads
 * three JSON data blocks the renderer writes — `#ecms-site` (SiteClientConfig, @ecms/shared site/dto.ts), `#ecms-site-texts`
 * (the copy-deck texts it shows) and `#ecms-site-api` (the endpoints).
 *
 * Every page works without it (radios for tabs and the period toggle, <details> menus and FAQ, plain form posts). It adds:
 *  - the consent banner «قبول الكل / رفض الكل / تخصيص» (accept the primary, all three the same size; owner, 2026-10-25)
 *    and its dialog, the `ecms_consent` cookie (180 days), re-opened from the footer link «إعدادات ملفات تعريف الارتباط»;
 *    a visitor who has not answered and follows a /signup link is asked first: the banner asks, any choice follows the link;
 *  - `_ecms_cid` only with analytics consent (deleted when withdrawn), `_fbp` / `_fbc` only with marketing consent;
 *  - first-party analytics: `page_view` / `view_content` / `contact` (a wa.me click) to /api/public/collect, only after
 *    consent, each with its event id (`pv|vc|ct.<16 hex>`); the server sends `generate_lead` itself and answers its id;
 *  - Phase 7 (P7-B; docs/PHASE7-PLAN.md §B.4–B.5): the campaign tags of the landing (utm_*, gclid, gbraid, wbraid,
 *    fbclid, ttclid) always kept for the tab's session (sessionStorage `ecms_utm`, no identifier), the first touch
 *    (localStorage `ecms_ft`) only with analytics consent; the /signup links carry the session's tags;
 *  - Phase 7: on a page whose config names browser tags (`cfg.tags`: the platform's tag pages only), after consent,
 *    once the page has loaded and is idle, it injects `site-tags.js` (SRI) — the Google tag / Meta Pixel / TikTok Pixel
 *    bootstraps — and drives it with `ecms:consent` / `ecms:event` (the same event ids as the server's); a withdrawal
 *    revokes the vendors, deletes their cookies (here, in our own zone, and only the pixels' _fbp / _fbc / _ttp on
 *    the registrable domain .tadreb.live) and reloads the page;
 *  - Core Web Vitals (LCP, CLS, INP) for a 20% sample, no cookie and no identifier, to /api/public/rum;
 *  - the mobile menu closing on Escape and on a click outside; the signup link following the monthly / yearly toggle;
 *    Home / End on the tour tabs (and on the «الحسابات» screen's tabs); the YouTube facade (Phase 9b: and a learning preview's facade from another platform); the lead forms and «نسيت رابط مركزك؟» through fetch; Phase 7: the
 *    self-hosted video loops (videoLoops: only while on screen, never under reduced motion / Save-Data);
 *  - in the CMS editor's preview frame only (`preview: true`), the preview bridge (@ecms/shared site/preview-protocol.ts).
 */
(() => {
  const d = document;

  /** @typedef {{ src: string, integrity?: string, ga4?: string, gads?: string, meta?: string, tiktok?: string }} SiteTags */
  /** @typedef {{ v: 1, lang: 'ar' | 'en', hostKind: 'platform' | 'center', pageType: string, consent: { version: number }, collect: boolean, rumSample: number, preview?: true, tags?: SiteTags }} SiteClientConfig */
  /** @typedef {{ leads: string, collect: string, rum: string, formToken: string, inquiries?: string }} SiteApi */
  /** @typedef {{ version: number, analytics: boolean, marketing: boolean }} Consent */

  /** @param {string} id */
  function readJson(id) {
    const el = d.getElementById(id);
    if (!el || !el.textContent) return null;
    try {
      return JSON.parse(el.textContent);
    } catch {
      return null;
    }
  }

  /** @type {SiteClientConfig | null} */
  const config = readJson('ecms-site');
  if (!config || config.v !== 1) return;
  const cfg = config;
  /** @type {Record<string, string>} */
  const T = readJson('ecms-site-texts') || {};
  /** @type {SiteApi} */
  const API = readJson('ecms-site-api') || { leads: '/api/public/leads', collect: '/api/public/collect', rum: '/api/public/rum', formToken: '/api/public/form-token' };
  d.documentElement.dataset['ecmsSite'] = cfg.pageType;

  /** A copy-deck text with `{{name}}` filled. @param {string} key @param {Record<string, string | number>} [vars] */
  const t = (key, vars = {}) => (T[key] || '').replace(/\{\{(\w+)\}\}/g, (all, k) => (k in vars ? String(vars[k]) : all));

  /**
   * A counted noun (docs/ARABIC-STYLE.md rule 10): `<base>.<form>` of the texts, the form as @ecms/shared arCountForm()
   * picks it (1 one, 2 two, 3–10 few, 11–99 many, 100+ by the last two digits); English one / other.
   * @param {string} base @param {number} n
   */
  const counted = (base, n) => {
    const k = Math.abs(Math.trunc(n));
    const r = k % 100;
    const form = cfg.lang !== 'ar' ? (k === 1 ? 'one' : 'other')
      : k === 1 ? 'one' : k === 2 ? 'two' : r >= 3 && r <= 10 ? 'few' : r >= 11 ? 'many' : 'other';
    return t(`${base}.${form}`, { n });
  };

  /* ---------------------------------------------------------------- cookies */

  const DAY = 86400;
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  // cookies throw in an opaque-origin document (the editor's sandboxed preview): every access is fail-safe
  /** @param {string} name */
  function getCookie(name) {
    let all = '';
    try { all = d.cookie; } catch { return null; }
    for (const part of all.split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === name) {
        try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
      }
    }
    return null;
  }
  /** @param {string} cookie */
  const writeCookie = (cookie) => { try { d.cookie = cookie; } catch { /* sandboxed */ } };
  /** @param {string} name @param {string} value @param {number} days */
  const setCookie = (name, value, days) => writeCookie(`${name}=${encodeURIComponent(value)}; Max-Age=${days * DAY}; Path=/; SameSite=Lax${secure}`);
  /** @param {string} name */
  const dropCookie = (name) => writeCookie(`${name}=; Max-Age=0; Path=/; SameSite=Lax${secure}`);
  /** A random URL-safe id (crypto, never Math.random). @param {number} bytes */
  function randomId(bytes) {
    const a = new Uint8Array(bytes);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /* ---------------------------------------------------------------- campaign parameters */

  // @ecms/shared site/dto.ts TRACKING_QUERY_KEYS: the tags (≤ 200 characters) and the click ids (≤ 300)
  const UTM = /** @type {const} */ ([['utm_source', 'source'], ['utm_medium', 'medium'], ['utm_campaign', 'campaign'], ['utm_term', 'term'], ['utm_content', 'content'],
    ['gclid', 'gclid'], ['fbclid', 'fbclid'], ['ttclid', 'ttclid'], ['gbraid', 'gbraid'], ['wbraid', 'wbraid']]);
  const UTM_STORE = 'ecms_utm';
  const FIRST_TOUCH = 'ecms_ft';
  /** @returns {Record<string, string>} */
  function urlUtm() {
    const q = new URLSearchParams(location.search);
    /** @type {Record<string, string>} */
    const out = {};
    for (const [param, key] of UTM) {
      const v = (q.get(param) || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, param.startsWith('utm_') ? 200 : 300);
      if (v) out[key] = v;
    }
    return out;
  }
  const landing = urlUtm();
  const hasLanding = Object.keys(landing).length > 0;
  /** A storage call that never throws (storage off, a sandboxed frame). @param {() => unknown} fn */
  const store = (fn) => { try { return fn(); } catch { return null; } };
  // the landing's tags for the tab's session: always (no identifier), without consent
  if (hasLanding && !cfg.preview) store(() => sessionStorage.setItem(UTM_STORE, JSON.stringify({ ...landing, at: new Date().toISOString(), landing: location.pathname.slice(0, 300) })));
  /** The campaign keys of a stored record (its `at` / `landing` stripped). @param {unknown} v @returns {Record<string, string> | null} */
  function tagsOf(v) {
    if (!v || typeof v !== 'object') return null;
    /** @type {Record<string, string>} */
    const out = {};
    for (const [, key] of UTM) {
      const x = /** @type {Record<string, unknown>} */ (v)[key];
      if (typeof x === 'string' && x) out[key] = x.slice(0, 300);
    }
    return Object.keys(out).length ? out : null;
  }
  /** The visit's campaign: this URL's, else the one kept for the tab's session. */
  function utm() {
    if (hasLanding) return landing;
    return tagsOf(store(() => JSON.parse(sessionStorage.getItem(UTM_STORE) || 'null')));
  }
  /** The first touch (`ecms_ft`, analytics consent only) as the lead / signup send it. @returns {Record<string, string> | null} */
  function firstTouch() {
    const v = store(() => JSON.parse(localStorage.getItem(FIRST_TOUCH) || 'null'));
    const tags = tagsOf(v) || {};
    const rec = /** @type {Record<string, unknown>} */ (v || {});
    const at = typeof rec['at'] === 'string' ? rec['at'] : null;
    const land = typeof rec['landing'] === 'string' && /^\/(?!\/)[^\s?#]*$/.test(rec['landing']) ? rec['landing'] : null;
    return v ? { ...tags, ...(at ? { at } : {}), ...(land ? { landing: land } : {}) } : null;
  }

  /* ---------------------------------------------------------------- consent (ecms_consent=v<ver>.<a><m>.<ts>) */

  const CONSENT = 'ecms_consent';
  const CID = '_ecms_cid';
  const KEEP_DAYS = 180;

  /** @returns {Consent | null} the stored choice for this version of the texts (another version asks again) */
  function readConsent() {
    const m = /^v(\d{1,6})\.([01])([01])\.(\d{1,12})$/.exec(getCookie(CONSENT) || '');
    if (!m || Number(m[1]) !== cfg.consent.version) return null;
    return { version: Number(m[1]), analytics: m[2] === '1', marketing: m[3] === '1' };
  }
  let consent = readConsent();
  const banner = /** @type {HTMLElement | null} */ (d.querySelector('[data-consent-banner]'));
  const dialog = /** @type {HTMLDialogElement | null} */ (d.querySelector('[data-consent-dialog]'));
  /** @type {HTMLElement | null} */
  let dialogOpener = null;
  const askLine = /** @type {HTMLElement | null} */ (banner && banner.querySelector('[data-consent-ask]'));
  /** the /signup link held until the visitor answers (the banner asks first; any choice then follows it) @type {string | null} */
  let heldSignup = null;

  /** Keep the first touch (`ecms_ft`) once analytics is accepted: this session's landing, if none is kept yet. */
  function keepFirstTouch() {
    if (store(() => localStorage.getItem(FIRST_TOUCH))) return;
    const session = store(() => JSON.parse(sessionStorage.getItem(UTM_STORE) || 'null'));
    const rec = session && typeof session === 'object' ? session : { at: new Date().toISOString(), landing: location.pathname.slice(0, 300) };
    store(() => localStorage.setItem(FIRST_TOUCH, JSON.stringify(rec)));
  }

  /**
   * Store a choice and apply it at once: identifiers created or deleted, the browser tags told (loaded, granted or
   * revoked), the page view sent. A withdrawal (a category on before, off now) deletes the vendors' cookies and, when
   * their scripts ran on this page, reloads it (nothing of theirs stays in memory).
   * @param {boolean} analytics @param {boolean} marketing
   */
  function choose(analytics, marketing) {
    const before = consent;
    consent = { version: cfg.consent.version, analytics, marketing };
    setCookie(CONSENT, `v${consent.version}.${analytics ? 1 : 0}${marketing ? 1 : 0}.${Math.floor(Date.now() / 1000)}`, KEEP_DAYS);
    if (analytics) {
      if (!getCookie(CID)) setCookie(CID, randomId(16), KEEP_DAYS);
      keepFirstTouch();
    } else {
      dropCookie(CID);
      store(() => localStorage.removeItem(FIRST_TOUCH));
    }
    if (marketing) {
      if (!getCookie('_fbp')) setCookie('_fbp', `fb.1.${Date.now()}.${parseInt(randomId(4), 16)}`, 90);
      if (landing['fbclid']) setCookie('_fbc', `fb.1.${Date.now()}.${landing['fbclid']}`, 90);
    } else {
      dropCookie('_fbp');
      dropCookie('_fbc');
    }
    if (banner) banner.hidden = true;
    if (dialog && dialog.open) dialog.close();
    announce(t('consentSaved'));
    if (before && ((before.analytics && !analytics) || (before.marketing && !marketing))) {
      withdraw(!analytics, !marketing);
      return;
    }
    tagsConsent();
    pageView();
    // the signup the banner asked for: followed now, its cookie carrying this choice (the beacons above are already queued)
    if (heldSignup) {
      const href = heldSignup;
      heldSignup = null;
      location.assign(href);
    }
  }

  /** The banner asks before the signup: shown in its asking state, focused, its line announced. @param {string} href */
  function askFirst(href) {
    if (!banner) return;
    heldSignup = href;
    banner.hidden = false;
    banner.classList.add('is-asking');
    if (askLine) askLine.hidden = false;
    banner.focus({ preventScroll: true });
    announce(askLine ? askLine.textContent || '' : '');
  }

  function openDialog() {
    if (!dialog) return;
    dialogOpener = /** @type {HTMLElement | null} */ (d.activeElement);
    for (const name of ['analytics', 'marketing']) {
      const box = /** @type {HTMLInputElement | null} */ (dialog.querySelector(`input[name="${name}"]`));
      if (box) box.checked = !!consent && consent[/** @type {'analytics' | 'marketing'} */ (name)];
    }
    dialog.showModal();
  }
  if (dialog) {
    dialog.addEventListener('close', () => {
      // closed without saving while the banner asks: back to the banner, the signup still held (never followed silently)
      const back = heldSignup && banner && !banner.hidden && !(dialogOpener && banner.contains(dialogOpener)) ? banner : dialogOpener;
      if (back && d.contains(back)) back.focus();
    });
  }

  d.addEventListener('click', (e) => {
    const target = /** @type {Element} */ (e.target);
    const btn = target.closest && target.closest('[data-consent]');
    if (btn) {
      const action = btn.getAttribute('data-consent');
      if (action === 'accept') choose(true, true);
      else if (action === 'reject') choose(false, false);
      else if (action === 'customize') openDialog();
      else if (action === 'close' && dialog) dialog.close();
      else if (action === 'save' && dialog) {
        const on = (/** @type {string} */ n) => !!(/** @type {HTMLInputElement | null} */ (dialog.querySelector(`input[name="${n}"]`)))?.checked;
        choose(on('analytics'), on('marketing'));
      }
      return;
    }
    const opener = target.closest && target.closest('[data-consent-open]');
    if (opener && dialog) {
      e.preventDefault();
      openDialog();
    }
  });
  if (banner && !consent) banner.hidden = false;

  /** A polite announcement for screen readers (the consent saved, a form state). @param {string} text */
  function announce(text) {
    if (!text) return;
    let live = d.getElementById('ecms-live');
    if (!live) {
      live = d.createElement('p');
      live.id = 'ecms-live';
      live.className = 'sr-only';
      live.setAttribute('role', 'status');
      d.body.append(live);
    }
    live.textContent = '';
    setTimeout(() => { if (live) live.textContent = text; }, 50);
  }

  /* ---------------------------------------------------------------- beacons */

  /**
   * POST JSON without waiting (sendBeacon, else fetch keepalive). `anonymous` (the Core Web Vitals) sends no cookie at
   * all — sendBeacon always attaches the site's cookies (`_ecms_cid` once analytics is accepted), so it is not used.
   * @param {string} url @param {unknown} body @param {boolean} [anonymous]
   */
  function beacon(url, body, anonymous = false) {
    const json = JSON.stringify(body);
    if (!anonymous) {
      try {
        if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([json], { type: 'application/json' }))) return;
      } catch { /* fall through */ }
    }
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json, keepalive: true, credentials: anonymous ? 'omit' : 'same-origin' }).catch(() => undefined);
  }

  /** The referrer as origin + path (never its query). */
  function referrer() {
    try {
      if (!d.referrer) return null;
      const r = new URL(d.referrer);
      return r.origin === location.origin ? null : (r.origin + r.pathname).slice(0, 500);
    } catch {
      return null;
    }
  }

  /**
   * One first-party event (`page_view` / `view_content` / `contact`) with its id: nothing at all without consent (the
   * server checks the cookie too: GA4 needs analytics, Meta and TikTok marketing). `gtag` = the page's gtag sends it
   * itself, so the server sends GA4 nothing (never twice).
   * @param {'page_view' | 'view_content' | 'contact'} event @param {string} eventId @param {boolean} gtag
   */
  function collect(event, eventId, gtag) {
    if (!cfg.collect || !consent || !(consent.analytics || consent.marketing)) return;
    beacon(API.collect, {
      event, eventId, gtag, pageType: cfg.pageType, page: location.pathname.slice(0, 500), referrer: referrer(), utm: utm(),
      consent: { version: consent.version, analytics: consent.analytics, marketing: consent.marketing },
      cid: consent.analytics ? getCookie(CID) : null, fbc: consent.marketing ? getCookie('_fbc') : null, fbp: consent.marketing ? getCookie('_fbp') : null,
    });
  }

  /* ---------------------------------------------------------------- the browser tags (Phase 7, site-tags.js) */

  // @ecms/shared tracking.ts: TAGS_DOM_EVENTS, VIEW_CONTENT_PAGE_TYPES, VENDOR_COOKIE_RE (its Google / ad halves)
  const TAGS = cfg.tags && !cfg.preview && cfg.hostKind === 'platform' ? cfg.tags : null;
  const VIEW_CONTENT = ['pricing', 'features', 'feature', 'landing'].includes(cfg.pageType);
  const GA_COOKIES = /^(_ga(_[A-Za-z0-9]+)?|_gid|_gat(_.*)?)$/;
  const AD_COOKIES = /^(_gcl_[a-z]+|_fbp|_fbc|_ttp|_tt_enable_cookie|ttcsid(_.*)?)$/;
  /** the only vendor cookies deleted on the registrable domain (`.tadreb.live`): the pixels' own */
  const PIXEL_COOKIES = /^(_fbp|_fbc|_ttp)$/;
  /** A page event's id: `pv|vc|ct.<16 hex>` (tracking.ts PAGE_EVENT_ID_RE). @param {string} prefix */
  const eventId = (prefix) => `${prefix}.${randomId(8)}`;
  /** @typedef {{ name: string, id: string, gtag: boolean, pixels: boolean, params?: Record<string, string> }} TagEvent */
  /** @type {TagEvent[]} */
  const tagQueue = [];
  let tagsInjected = false;
  let tagsBooted = false;
  /** GA4's state in this page: unknown until site-tags.js says (`loaded` / `failed` / `off`) */
  let gtagState = /** @type {'' | 'loaded' | 'failed' | 'off'} */ ('');
  /** @type {((loaded: boolean) => void)[]} */
  let gtagWaiters = [];

  /** Whether this consent lets any configured vendor run. */
  const tagsWanted = () => !!TAGS && !!consent && ((consent.analytics && !!TAGS.ga4) || (consent.marketing && !!(TAGS.gads || TAGS.meta || TAGS.tiktok)));
  /** GA4's gtag is (or will be) on this page. */
  const gtagExpected = () => !!TAGS && !!TAGS.ga4 && !!consent && consent.analytics && gtagState !== 'failed' && gtagState !== 'off';

  /** @param {string} type @param {unknown} detail */
  const emit = (type, detail) => d.dispatchEvent(new CustomEvent(type, { detail }));

  /** Inject site-tags.js once: after the page has loaded, when the browser is idle (the vendors never compete with LCP). */
  function loadTags() {
    if (tagsInjected || !TAGS || !tagsWanted()) return;
    tagsInjected = true;
    const tags = TAGS;
    // the tag pages report Trusted Types violations (report-only): our own loader passes a policy that admits only the
    // bootstrap's same-origin path
    const tt = /** @type {any} */ (window).trustedTypes;
    const policy = tt && tt.createPolicy ? tt.createPolicy('ecms-site', { createScriptURL: (/** @type {string} */ u) => (/^\/site-tags(\.js(\?v=[0-9a-f]{8})?|-[0-9a-f]{8}\.js)$/.test(u) ? u : '') }) : null;
    const inject = () => {
      const s = d.createElement('script');
      s.src = policy ? policy.createScriptURL(tags.src) : tags.src;
      if (tags.integrity) s.integrity = tags.integrity;
      s.async = true;
      s.onerror = () => settle('failed');
      d.head.append(s);
    };
    const idle = () => ('requestIdleCallback' in window ? requestIdleCallback(inject, { timeout: 3000 }) : setTimeout(inject, 1));
    if (d.readyState === 'complete') idle();
    else addEventListener('load', idle, { once: true });
  }

  /** Tell site-tags.js the consent (loads it first when needed). */
  function tagsConsent() {
    if (!TAGS || !consent) return;
    if (tagsBooted) emit('ecms:consent', { analytics: consent.analytics, marketing: consent.marketing });
    else loadTags();
  }

  /** One event for the browser tags (queued until site-tags.js runs; nothing without tags). @param {TagEvent} e */
  function tagEvent(e) {
    if (!TAGS || !tagsWanted()) return;
    if (tagsBooted) emit('ecms:event', e);
    else tagQueue.push(e);
  }

  /** GA4's fate on this page: every waiter learns it once (the page view waits for it, at most 8 s). @param {'loaded' | 'failed' | 'off'} state */
  function settle(state) {
    if (gtagState === 'loaded') return;
    gtagState = state;
    const waiters = gtagWaiters;
    gtagWaiters = [];
    for (const w of waiters) w(state === 'loaded');
  }

  /**
   * Run `fn(gtagLoaded)` once GA4's state is known — at once when no gtag is expected, else when site-tags.js says, at
   * most 8 s later (then the server sends it; gtag never sends a page view of its own). @param {(loaded: boolean) => void} fn
   */
  function whenGtag(fn) {
    if (!gtagExpected()) return fn(false);
    if (gtagState === 'loaded') return fn(true);
    gtagWaiters.push(fn);
    setTimeout(() => settle('failed'), 8000);
  }

  if (TAGS) {
    d.addEventListener('ecms:tags-boot', () => {
      tagsBooted = true;
      if (consent) emit('ecms:consent', { analytics: consent.analytics, marketing: consent.marketing });
      for (const e of tagQueue.splice(0)) emit('ecms:event', e);
    });
    d.addEventListener('ecms:tags', (e) => {
      const g = /** @type {CustomEvent<{ gtag?: string }>} */ (e).detail?.gtag;
      if (g === 'loaded' || g === 'failed' || g === 'off') settle(g);
    });
    // a page left before GA4 settled: the server sends it (gtag never will: its config sends no page view of its own)
    addEventListener('pagehide', () => settle('failed'));
  }

  /**
   * Delete the vendors' cookies of a withdrawn category: on this host, on the parent domains inside our own zone
   * (`.ecms.tadreb.live`), and on the registrable domain (`.tadreb.live`, shared with the other tadreb.live properties)
   * ONLY the pixels' own `_fbp` / `_fbc` / `_ttp` (Meta and TikTok write them there). Google's cookies are never
   * deleted on `.tadreb.live`: gtag writes them host-only here (`cookie_domain: 'none'`), so a `_ga*` / `_gcl_*` there
   * belongs to another property. @param {boolean} google @param {boolean} ads
   */
  function dropVendorCookies(google, ads) {
    let all = '';
    try { all = d.cookie; } catch { return; }
    const labels = location.hostname.split('.');
    /** @type {[string, boolean][]} the Domain attribute, and whether it is the registrable domain (the last two labels) */
    const domains = [['', false]];
    for (let i = 0; i < labels.length - 1; i++) domains.push([`; Domain=.${labels.slice(i).join('.')}`, labels.length - i === 2]);
    for (const part of all.split(';')) {
      const name = part.split('=')[0]?.trim() || '';
      if (!((google && GA_COOKIES.test(name)) || (ads && AD_COOKIES.test(name)))) continue;
      for (const [domain, registrable] of domains) {
        if (registrable && !PIXEL_COOKIES.test(name)) continue;
        writeCookie(`${name}=; Max-Age=0; Path=/${domain}`);
      }
    }
  }

  /** A withdrawal: the vendors revoked, their cookies deleted, and the page reloaded when their scripts ran here. @param {boolean} google @param {boolean} ads */
  function withdraw(google, ads) {
    if (tagsBooted && consent) emit('ecms:consent', { analytics: consent.analytics, marketing: consent.marketing });
    dropVendorCookies(google, ads);
    if (tagsInjected) location.reload();
  }

  /* ---------------------------------------------------------------- page events */

  const pvId = eventId('pv');
  const vcId = eventId('vc');
  /** the consent the page view was already sent under */
  const pvSent = { analytics: false, marketing: false };

  /**
   * The page view (and view_content on the product pages), once per consent category: Meta / TikTok at once, GA4 when
   * gtag settled — by gtag when it loaded, else by the server (the collect beacon's `gtag` flag); never both.
   */
  function pageView() {
    if (!consent) return;
    const newA = consent.analytics && !pvSent.analytics;
    const newM = consent.marketing && !pvSent.marketing;
    if (!newA && !newM) return;
    const gaDone = pvSent.analytics;
    pvSent.analytics ||= consent.analytics;
    pvSent.marketing ||= consent.marketing;
    if (newM) {
      tagEvent({ name: 'page_view', id: pvId, pixels: true, gtag: false });
      if (VIEW_CONTENT) {
        tagEvent({ name: 'view_content', id: vcId, pixels: true, gtag: false, params: { content_name: cfg.pageType } });
        collect('view_content', vcId, false);
      }
    }
    if (!newA) {
      // marketing added later: Meta's page view only (GA4 already has it, or has no consent: `gtag` keeps the server off it)
      collect('page_view', pvId, gaDone || !consent.analytics);
      return;
    }
    whenGtag((loaded) => {
      if (loaded) tagEvent({ name: 'page_view', id: pvId, pixels: false, gtag: true });
      collect('page_view', pvId, loaded);
    });
  }
  if (consent) {
    // a returning visitor's new ad click: Meta's click id first, so this page's events carry it
    if (consent.marketing && landing['fbclid']) setCookie('_fbc', `fb.1.${Date.now()}.${landing['fbclid']}`, 90);
    tagsConsent();
    pageView();
  }

  // a wa.me link is a «Contact» (Meta / TikTok; GA4 `whatsapp_click`, by gtag when it is loaded, else by the server)
  d.addEventListener('click', (e) => {
    const a = /** @type {Element} */ (e.target).closest && /** @type {Element} */ (e.target).closest('a[href^="https://wa.me/"]');
    if (!a || !consent || !(consent.analytics || consent.marketing) || cfg.preview) return;
    const id = eventId('ct');
    const loaded = gtagState === 'loaded' && consent.analytics;
    tagEvent({ name: 'contact', id, pixels: consent.marketing, gtag: loaded });
    collect('contact', id, loaded);
  });

  // the /signup links carry the session's campaign tags (the wizard reads them; it also reads `ecms_utm` itself)
  d.addEventListener('click', (e) => {
    const a = /** @type {Element} */ (e.target).closest && /** @type {HTMLAnchorElement | null} */ (/** @type {Element} */ (e.target).closest('a[href^="/signup"], a[href^="/en/signup"]'));
    const tags = a && utm();
    if (!a || !tags) return;
    const url = new URL(a.getAttribute('href') || '', location.href);
    for (const [param, key] of UTM) if (tags[key] && !url.searchParams.has(param)) url.searchParams.set(param, tags[key]);
    a.setAttribute('href', url.pathname + url.search + url.hash);
  }, true);

  // the signup asks first (owner, 2026-10-25; docs/SAAS-DESIGN.md §1.6): a visitor with no answer for this version who
  // follows a same-origin /signup link (/en/signup, any query) stays here while the banner asks; any choice then follows
  // the link as the listener above wrote it (the session's tags). Without JS the link just works. Only on the platform
  // host's pages with the banner (never the preview or a center host); a click for a new tab or window is left alone
  if (banner && !cfg.preview && cfg.hostKind === 'platform') {
    d.addEventListener('click', (e) => {
      if (consent || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = /** @type {Element} */ (e.target).closest && /** @type {HTMLAnchorElement | null} */ (/** @type {Element} */ (e.target).closest('a[href]'));
      if (!a || a.origin !== location.origin || !/^\/(?:en\/)?signup(?:\/|$)/.test(a.pathname) || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      e.preventDefault();
      askFirst(a.href);
    });
  }

  /**
   * SEO-A: setup that can wait for an idle moment — the vitals sample, the reveal, the CTA bar's observer, the video loops
   * — so nothing but the consent banner, the menu and the forms runs before the page's first frames (the observers are
   * `buffered`: they still see everything from the start).
   * @param {() => void} fn
   */
  const idle = (fn) => ('requestIdleCallback' in window ? requestIdleCallback(() => fn(), { timeout: 2000 }) : setTimeout(fn, 200));

  /* ---------------------------------------------------------------- Core Web Vitals (a sample, no identifier) */

  if (Math.random() < cfg.rumSample && typeof PerformanceObserver === 'function') idle(() => {
    /** @type {Record<string, number>} */
    const vitals = {};
    let cls = 0;
    let session = 0;
    let first = 0;
    let last = 0;
    /** @param {string} type @param {(e: any) => void} fn @param {Record<string, unknown>} [extra] */
    const observe = (type, fn, extra = {}) => {
      try {
        new PerformanceObserver((list) => list.getEntries().forEach(fn)).observe(/** @type {PerformanceObserverInit} */ ({ type, buffered: true, ...extra }));
      } catch { /* not supported */ }
    };
    observe('largest-contentful-paint', (e) => { vitals['LCP'] = e.startTime; });
    // CLS: the largest session window (shifts < 1 s apart, ≤ 5 s long), input-driven shifts excluded
    observe('layout-shift', (e) => {
      if (e.hadRecentInput) return;
      if (session && e.startTime - last < 1000 && e.startTime - first < 5000) session += e.value;
      else { session = e.value; first = e.startTime; }
      last = e.startTime;
      cls = Math.max(cls, session);
      vitals['CLS'] = cls;
    });
    // INP: the slowest interaction seen (a close estimate for a page with few interactions)
    observe('event', (e) => { if (e.interactionId) vitals['INP'] = Math.max(vitals['INP'] || 0, e.duration); }, { durationThreshold: 40 });
    observe('first-input', (e) => { vitals['INP'] = Math.max(vitals['INP'] || 0, e.duration); });
    let sent = false;
    /** Once, when the page is hidden or left (the values are final then). @param {boolean} leaving */
    const flush = (leaving) => {
      if (sent || (!leaving && d.visibilityState !== 'hidden')) return;
      sent = true;
      for (const metric of ['LCP', 'CLS', 'INP']) {
        const v = vitals[metric];
        if (v === undefined || !isFinite(v) || v < 0) continue;
        const value = metric === 'CLS' ? Math.min(10, Math.round(v * 10000) / 10000) : Math.min(60000, Math.round(v));
        beacon(API.rum, { metric, value, pageType: cfg.pageType, hostKind: cfg.hostKind }, true);
      }
    };
    d.addEventListener('visibilitychange', () => flush(false));
    addEventListener('pagehide', () => flush(true));
  });

  /* ---------------------------------------------------------------- menu, tabs, pricing, video */

  for (const menu of /** @type {NodeListOf<HTMLDetailsElement>} */ (d.querySelectorAll('details[data-menu]'))) {
    const summary = menu.querySelector('summary');
    menu.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu.open) {
        menu.open = false;
        if (summary) summary.focus();
      }
    });
    d.addEventListener('click', (e) => { if (menu.open && !menu.contains(/** @type {Node} */ (e.target))) menu.open = false; });
  }

  // tour tabs are a native radio group (arrows work); Home / End jump to the first / last tab — and so do the tabs of the
  // interactive «الحسابات» screen (2026-10-29, site-kit mocks/index.ts accountingFigure)
  for (const tour of d.querySelectorAll('.tour, .acc-set')) {
    const radios = /** @type {HTMLInputElement[]} */ ([...tour.querySelectorAll(':scope > input[type="radio"]')]);
    tour.addEventListener('keydown', (e) => {
      const ke = /** @type {KeyboardEvent} */ (e);
      if ((ke.key !== 'Home' && ke.key !== 'End') || !radios.includes(/** @type {HTMLInputElement} */ (ke.target))) return;
      const to = ke.key === 'Home' ? radios[0] : radios[radios.length - 1];
      if (!to) return;
      ke.preventDefault();
      to.checked = true;
      to.focus();
    });
  }

  // the signup links follow the monthly / yearly toggle (?plan=…&period=…)
  for (const root of d.querySelectorAll('[data-pricing]')) {
    root.addEventListener('change', (e) => {
      const input = /** @type {HTMLInputElement} */ (e.target);
      const period = input.classList.contains('period-year') ? 'year' : input.classList.contains('period-month') ? 'month' : null;
      if (!period) return;
      for (const a of /** @type {NodeListOf<HTMLAnchorElement>} */ (root.querySelectorAll('a[data-period-link]'))) {
        const url = new URL(a.getAttribute('href') || '', location.href);
        url.searchParams.set('period', period);
        a.setAttribute('href', url.pathname + url.search);
      }
    });
  }

  // the YouTube facade: the frame (youtube-nocookie.com, allowed by this page's frame-src) loads on click only
  d.addEventListener('click', (e) => {
    const a = /** @type {Element} */ (e.target).closest && /** @type {HTMLAnchorElement | null} */ (/** @type {Element} */ (e.target).closest('a.video-facade[data-youtube]'));
    const id = a && a.getAttribute('data-youtube');
    if (!a || !id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return;
    e.preventDefault();
    const frame = d.createElement('iframe');
    // Phase 9b: a learning preview's start (seconds), when its lesson has one
    const start = a.getAttribute('data-start');
    frame.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0${start && /^[1-9][0-9]{0,6}$/.test(start) ? `&start=${start}` : ''}`;
    frame.title = a.getAttribute('aria-label') || '';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture';
    frame.allowFullscreen = true;
    frame.className = 'video-frame';
    a.replaceWith(frame);
    frame.focus();
  });

  // Phase 9b: a learning preview from another platform (`/learn/<slug>`): its frame — any https player, allowed by this
  // page's `frame-src https:` only — loads on click only. The server built its address (lrnEmbedFrameSrc of a canonical
  // embed) and its sandbox (lrnEmbedSandbox); this only creates the frame: https only, the sandbox's known tokens only,
  // the page's origin as the referrer, never forms, top navigation or downloads
  d.addEventListener('click', (e) => {
    const a = /** @type {Element} */ (e.target).closest && /** @type {HTMLAnchorElement | null} */ (/** @type {Element} */ (e.target).closest('a.lrn-embed-facade[data-embed]'));
    const src = a && a.getAttribute('data-embed');
    if (!a || !src || !/^https:\/\/[^\s"'<>`]+$/.test(src)) return;
    e.preventDefault();
    const frame = d.createElement('iframe');
    // the known tokens, and of them only what this browser knows (an unknown token would be logged as an error)
    const sandbox = (a.getAttribute('data-embed-sandbox') || '').split(/\s+/)
      .filter((t) => /^allow-(?:scripts|same-origin|popups|popups-to-escape-sandbox)$/.test(t))
      .filter((t) => !frame.sandbox || typeof frame.sandbox.supports !== 'function' || frame.sandbox.supports(t));
    frame.setAttribute('sandbox', sandbox.join(' '));
    frame.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allowFullscreen = true;
    const label = a.querySelector('.sr-only');
    frame.title = (label && label.textContent) || '';
    frame.className = ['video-frame', ...[...a.classList].filter((c) => /^lrn-[ah]-[a-z0-9]+$/.test(c))].join(' ');
    frame.src = src;
    a.replaceWith(frame);
    frame.focus();
  });

  /* ---------------------------------------------------------------- the editor's preview frame (preview mode only) */

  // @ecms/shared site/preview-protocol.ts: the frame posts ids and scroll positions only (targetOrigin '*': a sandboxed
  // frame cannot know its parent's origin, and the editor checks event.source); it obeys highlight / scroll-to only from
  // its own parent window. Links do not navigate inside the preview.
  if (cfg.preview && window.parent !== window) {
    const ID = /^[a-z0-9]{6,24}$/;
    const MAX = 1000000;
    /** @param {Record<string, unknown>} m */
    const post = (m) => { try { parent.postMessage({ source: 'ecms-preview', v: 1, ...m }, '*'); } catch { /* the editor is gone */ } };
    /** @param {string} id */
    const section = (id) => /** @type {HTMLElement | null} */ (d.querySelector(`[data-section-id="${id}"]`));
    const y = /(?:^|[#&])y=(\d{1,7})/.exec(location.hash);
    addEventListener('load', () => {
      // instant: the stylesheet's smooth scrolling would replay the way down after every autosave reload
      if (y) scrollTo({ top: Math.min(MAX, Number(y[1])), behavior: 'instant' });
      const ids = [...d.querySelectorAll('[data-section-id]')].map((el) => /** @type {HTMLElement} */ (el).dataset['sectionId'] || '');
      post({ type: 'ready', sections: ids.filter((i) => ID.test(i)).slice(0, 100), height: Math.min(MAX, d.documentElement.scrollHeight) });
    });
    d.addEventListener('click', (e) => {
      const target = /** @type {Element} */ (e.target);
      if (!target || !target.closest) return;
      const a = target.closest('a[href]');
      if (a && !a.matches('a.video-facade[data-youtube], a.lrn-embed-facade[data-embed]')) {
        e.preventDefault();
        const href = a.getAttribute('href') || '';
        if (href.length <= 500) post({ type: 'link', href });
      }
      const s = /** @type {HTMLElement | null} */ (target.closest('[data-section-id]'));
      const id = s && s.dataset['sectionId'];
      if (id && ID.test(id)) post({ type: 'select', sectionId: id });
    }, true);
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let scrolled;
    addEventListener('scroll', () => {
      clearTimeout(scrolled);
      scrolled = setTimeout(() => post({ type: 'scroll', y: Math.min(MAX, Math.max(0, Math.round(scrollY))) }), 150);
    }, { passive: true });
    addEventListener('message', (e) => {
      const m = e.data;
      if (e.source !== parent || !m || typeof m !== 'object' || m.source !== 'ecms-preview' || m.v !== 1) return;
      if (m.type === 'highlight') {
        for (const el of d.querySelectorAll('[data-ecms-selected]')) el.removeAttribute('data-ecms-selected');
        const el = typeof m.sectionId === 'string' && ID.test(m.sectionId) ? section(m.sectionId) : null;
        if (el) el.setAttribute('data-ecms-selected', '');
      } else if (m.type === 'scroll-to' && typeof m.sectionId === 'string' && ID.test(m.sectionId)) {
        const el = section(m.sectionId);
        if (el) el.scrollIntoView({ block: 'start' });
      }
    });
  }

  /* ---------------------------------------------------------------- forms */

  /** Egyptian mobile → 01XXXXXXXXX (Arabic-Indic digits, spaces and the +20 prefix accepted), or null. @param {string} raw */
  function egMobile(raw) {
    const digits = raw.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0)).replace(/[\s\-().]/g, '');
    const local = digits.replace(/^(\+|00)?20(?=1)/, '0');
    return /^01[0125]\d{8}$/.test(local) ? local : null;
  }

  /** @param {HTMLElement} field @param {string} message */
  function fieldError(field, message) {
    const id = (field.getAttribute('aria-describedby') || '').split(' ').find((x) => x.endsWith('-err'));
    const box = id ? d.getElementById(id) : null;
    if (box) {
      box.textContent = message;
      box.hidden = !message;
    }
    if (message) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
  }

  /** @param {HTMLElement | null} box @param {string} text */
  function status(box, text) {
    if (!box) return;
    box.textContent = text;
    box.hidden = !text;
  }

  /** The time-trap token of the public forms (A1: GET /api/public/form-token); a missing token is still accepted. */
  let formToken = /** @type {Promise<string | null> | null} */ (null);
  const tokenNow = () => {
    formToken ??= fetch(API.formToken, { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => {
        if (r.ok) return r.json();
        void r.body?.cancel(); // an unread error body keeps the request open
        return null;
      })
      .then((j) => (j && typeof j.token === 'string' ? j.token : null)).catch(() => null);
    return formToken;
  };

  /** POST JSON; resolves {ok, status, body} (never throws but for a network error). @param {string} url @param {unknown} body */
  async function postJson(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
    let json = null;
    try { json = await res.json(); } catch { /* empty body */ }
    return { ok: res.ok, status: res.status, body: json || {} };
  }

  /** @param {HTMLButtonElement | null} btn @param {boolean} busy */
  function busy(btn, busy) {
    if (!btn) return;
    const label = btn.querySelector('span') || btn;
    if (busy) {
      btn.dataset['label'] = label.textContent || '';
      label.textContent = btn.dataset['sending'] || t('fSending');
    } else if (btn.dataset['label'] !== undefined) label.textContent = btn.dataset['label'];
    btn.disabled = busy;
    btn.setAttribute('aria-busy', String(busy));
  }

  for (const form of /** @type {NodeListOf<HTMLFormElement>} */ (d.querySelectorAll('form[data-lead-form]'))) {
    void tokenNow();
    const statusBox = /** @type {HTMLElement | null} */ (form.querySelector('[data-form-status]'));
    const success = /** @type {HTMLElement | null} */ (form.parentElement && form.parentElement.querySelector('[data-form-success]'));
    const el = (/** @type {string} */ name) => /** @type {HTMLInputElement | null} */ (form.elements.namedItem(name));
    const val = (/** @type {string} */ name) => (el(name)?.value || '').trim();

    /** Client checks with the copy deck's messages; the first invalid field gets the focus. */
    function validate() {
      let firstBad = /** @type {HTMLElement | null} */ (null);
      for (const field of /** @type {NodeListOf<HTMLInputElement>} */ (form.querySelectorAll('.form-grid input, .form-grid select, .form-grid textarea'))) {
        const v = field.value.trim();
        let msg = '';
        if (field.required && !v) msg = t('eRequired');
        else if (field.name === 'name' && v.length < 2) msg = t('eName');
        else if (field.name === 'phone' && v && !egMobile(v)) msg = t('ePhone');
        else if (field.name === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) msg = t('eEmail');
        else if (field.minLength > 0 && v && v.length < field.minLength) msg = field.tagName === 'TEXTAREA' ? t('eMessageShort') : t('eName');
        fieldError(field, msg);
        if (msg && !firstBad) firstBad = field;
      }
      if (firstBad) firstBad.focus();
      return !firstBad;
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      status(statusBox, '');
      if (!validate()) return;
      const btn = /** @type {HTMLButtonElement | null} */ (form.querySelector('button[type="submit"]'));
      busy(btn, true);
      const kind = form.getAttribute('data-lead-form') === 'demo' ? 'demo' : 'contact';
      // the contact form's topic has no field of its own in the lead: it opens the message
      const topic = el('topic');
      const topicLabel = topic instanceof HTMLSelectElement && topic.value ? topic.selectedOptions[0]?.textContent || '' : '';
      const message = [topicLabel ? `${topicLabel}:` : '', val('message')].filter(Boolean).join('\n') || null;
      const body = {
        kind, name: val('name'), phone: egMobile(val('phone')) || val('phone'), email: val('email') || null, centerName: val('centerName') || null,
        governorate: val('governorate') || null, studentsRange: val('studentsRange') || null, message, preferredTime: val('preferredTime') || null,
        sourcePath: location.pathname, utm: utm(), utmFirst: consent && consent.analytics ? firstTouch() : null, lang: cfg.lang,
        consent: { privacy: true, marketing: !!el('marketing')?.checked }, website: val('website'), formToken: await tokenNow(),
      };
      try {
        const endpoint = form.getAttribute('data-endpoint') || API.leads;
        let r = await postJson(endpoint, body);
        // the time trap refused the token (kept open too long, or sent within seconds): once more with a fresh one
        const reason = r.status === 422 && r.body.code === 'form_rejected' && r.body.details ? r.body.details.reason : null;
        if (reason === 'expired' || reason === 'invalid' || reason === 'too_fast') {
          if (reason === 'too_fast') await new Promise((done) => setTimeout(done, 3000));
          else {
            formToken = null;
            body.formToken = await tokenNow();
          }
          r = await postJson(endpoint, body);
        }
        if (r.ok) {
          form.hidden = true;
          if (success) {
            // «على رقم {{phone}}»: the number just sent, left to right (the renderer's slot)
            for (const slot of success.querySelectorAll('[data-lead-phone]')) {
              slot.textContent = body.phone;
              slot.setAttribute('dir', 'ltr');
            }
            success.hidden = false;
            success.focus();
          }
          // the server already sent generate_lead with this id (GA4 / Meta / TikTok); the pixels send the same (dedup)
          const leadId = typeof r.body.eventId === 'string' && /^ld\.[A-Za-z0-9_-]{22}$/.test(r.body.eventId) ? r.body.eventId : null;
          if (leadId && consent && consent.marketing) tagEvent({ name: 'generate_lead', id: leadId, pixels: true, gtag: false });
          return;
        }
        const code = r.body && r.body.code;
        if (r.status === 429 || code === 'lead_rate_limited') status(statusBox, t('eRate'));
        else if (r.status === 422 && Array.isArray(r.body.issues) && r.body.issues.length) {
          let first = /** @type {HTMLElement | null} */ (null);
          for (const issue of r.body.issues) {
            const field = el(String(issue.path || '').split('.')[0] || '');
            if (!field) continue;
            fieldError(field, field.name === 'phone' ? t('ePhone') : field.name === 'email' ? t('eEmail') : t('eRequired'));
            first ??= field;
          }
          if (first) first.focus();
          else status(statusBox, t('eServer'));
        } else status(statusBox, t('eServer'));
      } catch {
        status(statusBox, t('eNetwork'));
      } finally {
        busy(btn, false);
      }
    });
  }

  /* ---------------------------------------------------------------- «نسيت رابط مركزك؟» (/signin?find=1) */

  const findRoot = /** @type {HTMLElement | null} */ (d.querySelector('[data-find-center]'));
  if (findRoot) {
    const find = findRoot;
    const base = (find.getAttribute('data-base') || '').toLowerCase();
    const step = (/** @type {string} */ name) => /** @type {HTMLFormElement | HTMLElement} */ (find.querySelector(`[data-step="${name}"]`));
    const phoneForm = /** @type {HTMLFormElement} */ (step('phone'));
    const codeForm = /** @type {HTMLFormElement} */ (step('code'));
    const result = step('result');
    const statusBox = /** @type {HTMLElement | null} */ (find.querySelector('[data-form-status]'));
    const phoneInput = /** @type {HTMLInputElement} */ (phoneForm.querySelector('input[name="phone"]'));
    const codeInput = /** @type {HTMLInputElement} */ (codeForm.querySelector('input[name="code"]'));
    const resend = /** @type {HTMLButtonElement} */ (codeForm.querySelector('[data-resend]'));
    let challengeId = '';
    let phone = '';
    let timer = 0;

    /** @param {'phone' | 'code' | 'result'} name */
    const show = (name) => {
      for (const s of [phoneForm, codeForm, result]) s.hidden = s !== step(name);
      const focus = name === 'phone' ? phoneInput : name === 'code' ? codeInput : result;
      if (focus) focus.focus();
    };

    /** «إعادة الإرسال بعد 30 ثانية», then the enabled button. @param {number} seconds */
    function countdown(seconds) {
      clearInterval(timer);
      let left = Math.max(0, Math.round(seconds));
      const tick = () => {
        resend.disabled = left > 0;
        resend.textContent = left > 0 ? t('findResendWait', { time: counted('seconds', left) }) : t('findResend');
        if (left-- <= 0) clearInterval(timer);
      };
      tick();
      timer = window.setInterval(tick, 1000);
    }

    /** The message of an API error (OTP codes of SAAS_ERROR_CODES). @param {number} status @param {{ code?: string, details?: { attemptsLeft?: number } }} body */
    function errorText(status, body) {
      const code = body.code || '';
      if (code === 'otp_invalid') {
        const n = body.details && body.details.attemptsLeft;
        return typeof n === 'number' ? t('findBadCode', { n }) : t('findBadCodePlain');
      }
      if (code === 'otp_expired') return t('findExpired');
      if (code === 'otp_attempts_exceeded' || code === 'otp_rate_limited' || code === 'otp_budget_exhausted' || code === 'otp_resend_too_soon' || status === 429) return t('findLocked');
      if (code === 'otp_not_configured' || code === 'otp_delivery_failed' || status === 503) return t('findUnavailable');
      if (status === 422) return t('ePhone');
      return t('eServer');
    }

    async function start() {
      const r = await postJson(find.getAttribute('data-start') || '', {
        phone, lang: cfg.lang, website: (/** @type {HTMLInputElement | null} */ (phoneForm.querySelector('input[name="website"]')))?.value || '',
      });
      if (!r.ok) return errorText(r.status, r.body);
      challengeId = String(r.body.challengeId || '');
      countdown((r.body.otp && r.body.otp.resendAfterSec) || 60);
      return '';
    }

    phoneForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      status(statusBox, '');
      const p = egMobile(phoneInput.value.trim());
      fieldError(phoneInput, p ? '' : phoneInput.value.trim() ? t('ePhone') : t('eRequired'));
      if (!p) return phoneInput.focus();
      phone = p;
      const btn = /** @type {HTMLButtonElement | null} */ (phoneForm.querySelector('button[type="submit"]'));
      busy(btn, true);
      try {
        const err = await start();
        if (err) status(statusBox, err);
        else {
          codeInput.value = '';
          show('code');
        }
      } catch {
        status(statusBox, t('eNetwork'));
      } finally {
        busy(btn, false);
      }
    });

    resend.addEventListener('click', async () => {
      status(statusBox, '');
      resend.disabled = true;
      try {
        const err = await start();
        if (err) {
          status(statusBox, err);
          resend.disabled = false;
        }
      } catch {
        status(statusBox, t('eNetwork'));
        resend.disabled = false;
      }
    });

    /** @type {HTMLButtonElement} */ (codeForm.querySelector('[data-change]')).addEventListener('click', () => {
      clearInterval(timer);
      status(statusBox, '');
      show('phone');
    });

    codeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      status(statusBox, '');
      const code = codeInput.value.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/\s/g, '');
      fieldError(codeInput, /^\d{6}$/.test(code) ? '' : t('findCodeHint') || t('eRequired'));
      if (!/^\d{6}$/.test(code)) return codeInput.focus();
      const btn = /** @type {HTMLButtonElement | null} */ (codeForm.querySelector('button[type="submit"]'));
      busy(btn, true);
      try {
        const r = await postJson(find.getAttribute('data-verify') || '', { challengeId, code });
        if (!r.ok) {
          status(statusBox, errorText(r.status, r.body));
          return;
        }
        clearInterval(timer);
        const list = /** @type {HTMLElement} */ (result.querySelector('[data-centers]'));
        list.replaceChildren();
        for (const c of Array.isArray(r.body.centers) ? r.body.centers : []) {
          // only a center's own address on this platform: never a host the answer could smuggle in
          let url;
          try { url = new URL(String(c.url)); } catch { continue; }
          const host = url.hostname.toLowerCase();
          // https on the live site (http only on a local http:// development host)
          const proto = location.protocol === 'https:' ? /^https:$/ : /^https?:$/;
          if (!proto.test(url.protocol) || host !== `${String(c.slug).toLowerCase()}.${base}`) continue;
          const li = d.createElement('li');
          const name = d.createElement('b');
          name.textContent = (cfg.lang === 'en' && c.nameEn) || c.nameAr || c.slug;
          const addr = d.createElement('span');
          addr.dir = 'ltr';
          addr.textContent = host;
          const a = d.createElement('a');
          a.className = 'btn btn-secondary btn-s';
          a.href = url.href;
          a.textContent = t('findOpen');
          li.append(name, addr, a);
          list.append(li);
        }
        if (!list.children.length) {
          const li = d.createElement('li');
          li.textContent = t('findNone');
          list.append(li);
        }
        show('result');
      } catch {
        status(statusBox, t('eNetwork'));
      } finally {
        busy(btn, false);
      }
    });
  }
  /* ---------------------------------------------------------------- center sites (Phase 3, S2) */
  // Everything below finds its markup only on a center site's pages (site-kit/blocks/center/**): the platform's pages
  // carry none of these hooks, so nothing changes there.

  // the header of a center page: the menu takes over when the desktop row does not fit (center.css `nav-fold`)
  const headerRow = /** @type {HTMLElement | null} */ (d.documentElement.dataset['theme'] ? d.querySelector('.site-header .wrap') : null);
  const mainNav = headerRow && headerRow.querySelector('.main-nav');
  if (headerRow && mainNav) {
    const root = d.documentElement;
    const fit = () => {
      root.classList.remove('nav-fold');
      if (getComputedStyle(mainNav).display !== 'none' && headerRow.scrollWidth > headerRow.clientWidth + 1) root.classList.add('nav-fold');
    };
    fit();
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let refit;
    addEventListener('resize', () => { clearTimeout(refit); refit = setTimeout(fit, 120); });
    if (d.fonts) d.fonts.ready.then(fit).catch(() => undefined);
  }

  // the inquiry / registration form «طلبات الالتحاق»: the time trap token, the JSON post, inline errors, the success in
  // place; without this script the form posts to API.publicSite.inquiriesForm and the API answers 303 with ?sent=1 / ?error=
  for (const form of /** @type {NodeListOf<HTMLFormElement>} */ (d.querySelectorAll('form[data-inquiry-form]'))) {
    void tokenNow();
    const statusBox = /** @type {HTMLElement | null} */ (form.querySelector('[data-form-status]'));
    const success = /** @type {HTMLElement | null} */ (form.parentElement && form.parentElement.querySelector('[data-form-success]'));
    const el = (/** @type {string} */ name) => /** @type {HTMLInputElement | null} */ (form.elements.namedItem(name));
    const val = (/** @type {string} */ name) => (el(name)?.value || '').trim();
    const id = (/** @type {string} */ name) => {
      const n = Number(val(name));
      return Number.isSafeInteger(n) && n > 0 ? n : null;
    };
    // the course chosen on its page («سجّل الآن» → /register?course=<slug>)
    const chosen = new URLSearchParams(location.search).get('course');
    const course = form.elements.namedItem('courseSlug');
    if (chosen && course instanceof HTMLSelectElement && [...course.options].some((o) => o.value === chosen)) course.value = chosen;

    /** The checks of the form, with the same messages as the renderer; the first invalid field gets the focus. */
    function validate() {
      let firstBad = /** @type {HTMLElement | null} */ (null);
      for (const field of /** @type {NodeListOf<HTMLInputElement>} */ (form.querySelectorAll('.form-grid input, .form-grid select, .form-grid textarea, input[name="consent"]'))) {
        const v = field.type === 'checkbox' ? '' : field.value.trim();
        let msg = '';
        if (field.type === 'checkbox') msg = field.required && !field.checked ? t('eConsent') : '';
        else if (field.required && !v) msg = t('eRequired');
        else if (field.name === 'studentName' && v.length < 2) msg = t('eName');
        else if ((field.name === 'phone' || field.name === 'guardianPhone') && v && !egMobile(v)) msg = t('ePhone');
        fieldError(field, msg);
        if (msg && !firstBad) firstBad = field;
      }
      if (firstBad) firstBad.focus();
      return !firstBad;
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      status(statusBox, '');
      if (!validate()) return;
      const btn = /** @type {HTMLButtonElement | null} */ (form.querySelector('button[type="submit"]'));
      busy(btn, true);
      const guardianPhone = val('guardianPhone');
      const body = {
        kind: form.getAttribute('data-inquiry-form') === 'registration' ? 'registration' : 'inquiry',
        studentName: val('studentName'), guardianName: val('guardianName') || null, phone: egMobile(val('phone')) || val('phone'),
        guardianPhone: guardianPhone ? egMobile(guardianPhone) || guardianPhone : null, gradeId: id('gradeId'), subjectId: id('subjectId'),
        // SiteInquiryRequest: `utm` and `formToken` are optional, not nullable (undefined keys are left out of the JSON)
        courseSlug: val('courseSlug') || null, message: val('message') || null, sourcePath: location.pathname, utm: utm() || undefined, lang: cfg.lang,
        consent: true, website: val('website'), formToken: (await tokenNow()) || undefined,
      };
      try {
        const endpoint = form.getAttribute('data-endpoint') || API.inquiries || '/api/public/site/inquiries';
        let r = await postJson(endpoint, body);
        // the time trap refused the token (kept open too long, sent within seconds, or none could be fetched): once more
        // with a fresh one
        const reason = (r.status === 422 || r.status === 400) && r.body.code === 'form_rejected' && r.body.details ? r.body.details.reason : null;
        if (reason === 'expired' || reason === 'invalid' || reason === 'too_fast' || reason === 'missing') {
          if (reason === 'too_fast') await new Promise((done) => setTimeout(done, 3000));
          else {
            formToken = null;
            body.formToken = (await tokenNow()) || undefined;
          }
          r = await postJson(endpoint, body);
        }
        if (r.ok) {
          form.hidden = true;
          if (success) {
            success.hidden = false;
            success.focus();
          }
          return;
        }
        const code = r.body && r.body.code;
        if (r.status === 429 || code === 'inquiry_rate_limited') status(statusBox, t('eRate'));
        else if (r.status === 422 && Array.isArray(r.body.issues) && r.body.issues.length) {
          let first = /** @type {HTMLElement | null} */ (null);
          for (const issue of r.body.issues) {
            const field = el(String(issue.path || '').split('.')[0] || '');
            if (!field) continue;
            fieldError(field, field.name === 'phone' || field.name === 'guardianPhone' ? t('ePhone') : t('eRequired'));
            first ??= field;
          }
          if (first) first.focus();
          else status(statusBox, t('eInvalid'));
        } else status(statusBox, r.status === 422 ? t('eInvalid') : t('eServer'));
      } catch {
        status(statusBox, t('eNetwork'));
      } finally {
        busy(btn, false);
      }
    });
  }

  // the map facade: the embed (www.google.com, allowed by this page's frame-src only) loads after a click; without this
  // script the button stays hidden and the link opens Google Maps
  for (const box of /** @type {NodeListOf<HTMLElement>} */ (d.querySelectorAll('[data-map]'))) {
    const q = box.getAttribute('data-map') || '';
    const btn = /** @type {HTMLButtonElement | null} */ (box.querySelector('[data-map-load]'));
    if (!btn || !/^-?\d{1,2}(\.\d{1,8})?,-?\d{1,3}(\.\d{1,8})?$/.test(q)) continue;
    btn.hidden = false;
    btn.addEventListener('click', () => {
      const frame = d.createElement('iframe');
      frame.src = `https://www.google.com/maps?q=${encodeURIComponent(q)}&z=16&output=embed`;
      frame.title = box.getAttribute('data-map-title') || '';
      frame.loading = 'lazy';
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.className = 'map-frame';
      const art = box.querySelector('.map-art');
      if (art) art.replaceWith(frame);
      else box.prepend(frame);
      btn.hidden = true;
      frame.focus();
    });
  }

  // the gallery's lightbox: one modal <dialog> per gallery (Escape closes it, the arrow keys move in reading order,
  // the focus returns to the picture); without this script each picture is a link to its file
  const svg = (/** @type {string} */ path) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
  for (const list of /** @type {NodeListOf<HTMLElement>} */ (d.querySelectorAll('[data-gallery]'))) {
    const links = /** @type {HTMLAnchorElement[]} */ ([...list.querySelectorAll('a[data-lightbox]')]);
    if (!links.length || typeof HTMLDialogElement !== 'function') continue;
    const dialog = d.createElement('dialog');
    dialog.className = 'lightbox';
    const fig = d.createElement('figure');
    const img = d.createElement('img');
    const cap = d.createElement('figcaption');
    fig.append(img, cap);
    const button = (/** @type {string} */ cls, /** @type {string} */ label, /** @type {string} */ path) => {
      const b = d.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.setAttribute('aria-label', label);
      b.innerHTML = svg(path);
      return b;
    };
    const close = button('lb-close', t('close'), 'M18 6 6 18M6 6l12 12');
    const prev = button('lb-prev', t('prev'), 'm15 18-6-6 6-6');
    const next = button('lb-next', t('next'), 'm9 18 6-6-6-6');
    dialog.append(fig, close, prev, next);
    if (links.length < 2) { prev.hidden = true; next.hidden = true; }
    d.body.append(dialog);
    let at = 0;
    /** @type {HTMLElement | null} */
    let opener = null;
    const show = (/** @type {number} */ i) => {
      at = (i + links.length) % links.length;
      const a = /** @type {HTMLAnchorElement} */ (links[at]);
      const thumb = a.querySelector('img');
      img.src = a.href;
      img.alt = thumb ? thumb.alt : '';
      const caption = a.closest('figure')?.querySelector('figcaption');
      cap.textContent = caption ? caption.textContent : '';
      dialog.setAttribute('aria-label', img.alt || cap.textContent || t('close'));
    };
    links.forEach((a, i) => a.addEventListener('click', (e) => {
      e.preventDefault();
      opener = a;
      show(i);
      dialog.showModal();
      close.focus();
    }));
    close.addEventListener('click', () => dialog.close());
    prev.addEventListener('click', () => show(at - 1));
    next.addEventListener('click', () => show(at + 1));
    const rtl = d.documentElement.dir === 'rtl';
    dialog.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      show(at + ((e.key === 'ArrowRight') !== rtl ? 1 : -1));
    });
    // a click on the dark area around the picture closes it
    dialog.addEventListener('click', (e) => { if (e.target === dialog || e.target === fig) dialog.close(); });
    dialog.addEventListener('close', () => { if (opener && d.contains(opener)) opener.focus(); });
  }
  /* ---------------------------------------------------------------- motion and the phones' CTA bar (Phase 6) */

  // the screens rise into place on approach: CSS alone where scroll-driven animations exist; elsewhere only what is still
  // below the fold is held back (nothing on screen ever disappears), and nothing moves when motion is reduced
  const IO = 'IntersectionObserver' in window ? IntersectionObserver : null;
  // on phones the CTA bar waits while the hero's own buttons are on screen (at once: the bar must not flash over the hero)
  const dock = d.querySelector('.dock');
  const heroCta = d.querySelector('.hero-cta');
  if (IO && dock && heroCta) new IO(([e]) => dock.classList.toggle('at-top', !!e && e.isIntersecting)).observe(heroCta);
  idle(() => {
    if (IO && !cfg.preview && !CSS.supports('animation-timeline: view()') && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      const seen = new IO((entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.replace('rv', 'rv-go');
          seen.unobserve(e.target);
        }
      }, { rootMargin: '0px 0px -8% 0px' });
      for (const el of d.querySelectorAll('.reveal')) {
        if (el.getBoundingClientRect().top > innerHeight) { el.classList.add('rv'); seen.observe(el); }
      }
    }

    /* ---------------------------------------------------------------- Phase 7 (P7-C): self-hosted video loops */
    // OWNER: P7-C (docs/CONTRACTS.md «Phase 7 — P7-C»). Without this the server's markup is the native click-to-play
    // player (`controls`, preload=none). A loop clip (`video[data-play="loop"]`, always muted and silent) loses its
    // controls, plays only while at least half of it is on screen and pauses otherwise (and while the tab is hidden);
    // under prefers-reduced-motion or Save-Data it never starts by itself. Its toggle (WCAG 2.2.2) pauses or plays it, and
    // a visitor's choice is kept for that clip.
    videoLoops(IO);
  });
})();

/**
 * @param {typeof IntersectionObserver | null} IO
 */
function videoLoops(IO) {
  const list = /** @type {HTMLVideoElement[]} */ ([...document.querySelectorAll('video[data-play="loop"]')]);
  if (!list.length || !IO) return;
  const nav = /** @type {Navigator & { connection?: { saveData?: boolean } }} */ (navigator);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches || !!(nav.connection && nav.connection.saveData);
  /** @type {WeakMap<HTMLVideoElement, { wanted: boolean, visible: boolean }>} */
  const state = new WeakMap();
  /** @param {HTMLVideoElement} v */
  const sync = (v) => {
    const st = state.get(v);
    if (!st) return;
    if (st.wanted && st.visible && !document.hidden) v.play().catch(() => undefined);
    else v.pause();
  };
  /** @param {HTMLVideoElement} v */
  const label = (v) => {
    const box = v.closest('[data-video]');
    const btn = box && /** @type {HTMLButtonElement | null} */ (box.querySelector('.vid-toggle'));
    const playing = !v.paused;
    if (box) box.classList.toggle('is-playing', playing);
    if (btn) btn.setAttribute('aria-label', btn.getAttribute(playing ? 'data-pause-label' : 'data-play-label') || '');
  };
  const seen = new IO((entries) => {
    for (const e of entries) {
      const v = /** @type {HTMLVideoElement} */ (e.target);
      const st = state.get(v);
      if (st) st.visible = e.isIntersecting && e.intersectionRatio >= 0.5;
      sync(v);
    }
  }, { threshold: [0, 0.5, 1] });
  for (const v of list) {
    v.muted = true;
    v.loop = true;
    v.removeAttribute('controls');
    state.set(v, { wanted: !still, visible: false });
    v.addEventListener('play', () => label(v));
    v.addEventListener('pause', () => label(v));
    const box = v.closest('[data-video]');
    const btn = box && /** @type {HTMLButtonElement | null} */ (box.querySelector('.vid-toggle'));
    if (btn) {
      btn.hidden = false;
      btn.addEventListener('click', () => {
        const st = state.get(v);
        if (!st) return;
        st.wanted = v.paused;
        if (st.wanted) v.play().catch(() => undefined);
        else v.pause();
      });
    }
    label(v);
    seen.observe(v);
  }
  document.addEventListener('visibilitychange', () => { for (const v of list) sync(v); });
}
