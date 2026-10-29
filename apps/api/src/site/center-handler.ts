/**
 * ecms-site's center sites (Phase 3, work package S2; the seam it implements is site/center-seam.ts, the lead's).
 * `createCenterSiteHandler()` answers a center host's GET / HEAD, or null — and null is ALWAYS the safe answer: the seam
 * then serves exactly what ecms-site answered before Phase 3 (the SPA's index.html bytes, robots `Disallow: /`).
 *
 *  - host → center: a VERIFIED `tenant_domains` row (the `<slug>` subdomain or a custom domain), cached 60 s (30 s for
 *    an unknown host);
 *  - its snapshot: `site_publications` by NAMED columns over the read-only pool (center-source.ts), kept in the payload
 *    LRU (48 MB, ≤ 512 KB of compact JSON each; `/__site/purge {scope: 't:<id>'}` drops the entry — server.ts) and revalidated with a
 *    payload-less stamp query at most every 15 s (a lost purge, the data refresher's catalog rewrite); a payload that is
 *    not v1, names another tenant, does not parse or has no renderable home page (damaged) → null; a page whose
 *    document is not one → null for that page;
 *  - not published (or switched off) → null; a SITE_PATHS page of a published center → the page, its course / teacher
 *    views, robots.txt and sitemap.xml (on the canonical origin), the center's own 404 page (a real 404, never cached),
 *    a trailing slash → 301; an unavailable center (cms/center/availability.ts, A5's rule: `status ≠ 'active'` or
 *    `access = 'billing_only'`; read_only stays live) → the neutral 503 page (Retry-After, noindex) on every page of its
 *    published site — its `/r`, `/s` links are not SITE_PATHS and keep working;
 *  - Phase 9 (L-S1): the learning catalog `/learn` and its courses `/learn/<slug>` (site-kit/learn/**) from the
 *    snapshot's `learn` only — a snapshot without one answers null there (fail-open: the SPA, as before), its sitemap
 *    lists them;
 *  - every page from the HTML LRU when the query does not change it (key: tenant + language + path + allowlisted query
 *    + snapshot version; utm_* / fbclid / gclid never reach it), with a weak ETag and 304s;
 *  - ANY failure (the DB, a render, a bug) → logged and null: fail-open, a renderer problem never breaks a center's `/`;
 *  - SEO-B (production): a published site with a verified canonical domain answers its pages, robots.txt and
 *    sitemap.xml on every OTHER host of the center (its `<slug>` subdomain, `www` / apex, another verified domain) with
 *    a 301 to the same path and query on the canonical host — staff, portal, POS, results and `/api` paths are no
 *    SITE_PATHS, never reach this handler and never move; an unknown page whose old address was renamed
 *    (`redirects` of the snapshot, site_redirects) is a 301 to the new one before the 404.
 * NEVER a tenant database, never an API call: rendering reads the snapshot only (0 tenant pools on a crawl).
 */
import { LRUCache } from 'lru-cache';
import { CENTER_PAYLOAD_VERSION, LEARN_SITE_PATHS, SITE_RENDERER_HEADER, SITE_RENDERER_VALUE, matchesAnyPath, type CenterSitePayload, type Lang } from '@ecms/shared';
import type { pg } from '../db/pg.js';
import { centerModel, type CenterModel } from '../site-kit/blocks/center/model.js';
import { centerSitemapEntries, isCenterSitePath, pageOf, pageOffered, redirectFor, resolveCenterRoute } from '../site-kit/blocks/center/routes.js';
import { renderCenterPage, renderCenterView, type CenterView, type RenderResult } from '../site-kit/center-api.js';
import { learnModel } from '../site-kit/learn/model.js';
import { learnSitemapEntries, renderLearnView, resolveLearnRoute } from '../site-kit/learn/render.js';
import { robotsTxt, sitemapXml } from '../site-kit/sitemap.js';
import type { SiteAssetUrls } from '../site-kit/types.js';
import { centerAssets, type WebAssets } from './assets.js';
import { etagMatches, htmlCacheKey, weakEtag, type HtmlCache, type PayloadCache } from './cache.js';
import { type CenterAnswer, type CenterSiteHandler, type CenterSiteRequest } from './center-seam.js';
import { centerSiteAvailability } from '../cms/center/availability.js';
import { PgCenterSource, type CenterHostRow, type CenterPublicationStamp, type CenterSource } from './center-source.js';
import { parseQuery, trackingQuery } from './server.js';

export interface CenterHandlerDeps {
  /** ecms-site's read-only platform pool (2 connections, SITE_SESSION_OPTIONS) */
  pool: pg.Pool;
  payloads: PayloadCache<unknown>;
  html: HtmlCache;
  assets: WebAssets;
  production: boolean;
  /** PLATFORM_HOST, normalized (the «Powered by» link's origin) */
  platformHost: string;
  /** TENANT_BASE_DOMAIN */
  tenantBaseDomain: string;
  log: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
  /** Phase 5: the media CDN the pages link uploaded files through (object-store.ts mediaCdnBase()); null / absent = `/files/…` */
  mediaBase?: string | null;
  /** tests: another source than the SQL one over `pool` */
  source?: CenterSource;
  /** tests: the clock */
  now?: () => number;
}

/** How long a cached snapshot is served before its stamp is checked again (a lost purge shows within this). */
export const CENTER_REVALIDATE_MS = 15_000;
const HOST_TTL_MS = 60_000;
const HOST_MISS_TTL_MS = 30_000;

const TEXT = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } as const;
const REVALIDATE = 'public, max-age=0, must-revalidate';
/**
 * the query keys a center page reads (`?sent=1` / `?error=` after a no-JS inquiry; Phase 9 `?learn=<slug>`: the inquiry
 * form names a course of the learn catalog); anything else is ignored. A page asked with one is never stored.
 */
const PAGE_QUERY_KEYS = ['sent', 'error', 'learn'] as const;

/** A snapshot in the payload LRU: the stamp it was read with, its render model, when it was last checked. */
interface CachedSite {
  stamp: CenterPublicationStamp;
  /** null: not published, no row, or a payload this renderer does not take (never rendered) */
  model: CenterModel | null;
  payload: CenterSitePayload | null;
  checkedAt: number;
}

type HostEntry = { center: CenterHostRow } | { missing: true };

/** Whether a snapshot can render its home page in Arabic (the main language): else it is damaged (see load()). */
const hasHome = (m: CenterModel): boolean => {
  const home = pageOf(m, 'home');
  return !!home && pageOffered(m, home, 'ar');
};

const sameStamp = (a: CenterPublicationStamp, b: CenterPublicationStamp): boolean =>
  a.version === b.version && a.published === b.published && a.dataRefreshedAt === b.dataRefreshedAt && a.publishedAt === b.publishedAt;

export function createCenterSiteHandler(deps: CenterHandlerDeps): CenterSiteHandler {
  const now = deps.now ?? Date.now;
  const log = (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => {
    try { deps.log?.(level, msg, extra); } catch { /* logging never fails a request */ }
  };
  let source: CenterSource | null = deps.source ?? null;
  const src = (): CenterSource => (source ??= new PgCenterSource(deps.pool));

  const hosts = new LRUCache<string, HostEntry>({
    max: 2000, ttl: HOST_TTL_MS,
    fetchMethod: async (host, _stale, { options }) => {
      const center = await src().resolveHost(host);
      if (center) return { center };
      options.ttl = HOST_MISS_TTL_MS;
      return { missing: true };
    },
  });
  const loading = new Map<number, Promise<CachedSite>>();

  /** Read the full row and build its model (deduplicated per center). */
  const load = (tenantId: number): Promise<CachedSite> => {
    const pending = loading.get(tenantId);
    if (pending) return pending;
    const p = (async (): Promise<CachedSite> => {
      const row = await src().publication(tenantId);
      const stamp: CenterPublicationStamp = row ?? { version: -1, published: false, publishedAt: null, dataRefreshedAt: null };
      let payload: CenterSitePayload | null = null;
      if (row?.published && row.payloadText) {
        try {
          const parsed = JSON.parse(row.payloadText) as Partial<CenterSitePayload> | null;
          if (parsed && parsed.v === CENTER_PAYLOAD_VERSION && parsed.tenantId === tenantId) payload = parsed as CenterSitePayload;
          else log('warn', 'site_center_payload_refused', { tenantId, v: parsed?.v, payloadTenant: parsed?.tenantId });
        } catch {
          log('warn', 'site_center_payload_refused', { tenantId, reason: 'json' });
        }
      }
      let model = payload ? centerModel(payload) : null;
      // a damaged snapshot (A5 never publishes one without its home page): the whole site fails open, never the
      // center's 404 at `/` — the staff and the students who type the center's address keep the app
      if (model && !hasHome(model)) {
        log('warn', 'site_center_payload_refused', { tenantId, reason: 'no_home' });
        payload = null;
        model = null;
      }
      const site: CachedSite = { stamp, payload, model, checkedAt: now() };
      // the LRU counts the payload's COMPACT JSON — the scale the API caps it on (512 KB), not jsonb's text, which writes
      // a space after every `:` and `,` (+20%: a snapshot the API took would never be kept) — a row without one a few bytes
      deps.payloads.set(tenantId, site, payload ? Buffer.byteLength(JSON.stringify(payload)) : 2);
      return site;
    })().finally(() => loading.delete(tenantId));
    loading.set(tenantId, p);
    return p;
  };

  /** The center's snapshot: cached, revalidated with its stamp at most every CENTER_REVALIDATE_MS. */
  const siteOf = async (tenantId: number): Promise<CachedSite> => {
    const hit = deps.payloads.get(tenantId) as CachedSite | undefined;
    if (!hit) return load(tenantId);
    if (now() - hit.checkedAt < CENTER_REVALIDATE_MS) return hit;
    let stamp: CenterPublicationStamp | null;
    try {
      stamp = await src().stamp(tenantId);
    } catch (e) {
      // the database is not answering: the snapshot we have is better than nothing for a while
      log('warn', 'site_center_stamp_failed', { tenantId, error: String((e as Error)?.message ?? e) });
      return hit;
    }
    const current = stamp ?? { version: -1, published: false, publishedAt: null, dataRefreshedAt: null };
    if (sameStamp(current, hit.stamp)) {
      hit.checkedAt = now();
      return hit;
    }
    deps.payloads.delete(tenantId);
    return load(tenantId);
  };

  /** The center's asset URLs: center.css, site.js, the theme's font for the page's language. */
  const assetsFor = (m: CenterModel): { assets: SiteAssetUrls; fontPreloads: Partial<Record<Lang, readonly string[]>> } => {
    const c = deps.assets.center ?? centerAssets(null, deps.assets.urls.js);
    const fonts = c.fonts[m.theme.tokens.fontPair] ?? {};
    return { assets: { css: c.css, js: c.js }, fontPreloads: fonts };
  };

  /**
   * The canonical domain of the snapshot only while it is still a verified domain of THIS center (the snapshot keeps
   * the one of its publish: a domain removed since — and maybe verified by another center — must never stay the
   * canonical URL, the sitemap's or the OG origin of these pages, nor where its other hosts send visitors), else null.
   */
  const canonicalHostOf = async (m: CenterModel): Promise<string | null> => {
    if (!m.canonicalDomain) return null;
    const owner = await hosts.fetch(m.canonicalDomain).catch(() => undefined);
    return owner && 'center' in owner && owner.center.tenantId === m.tenantId ? m.canonicalDomain : null;
  };
  /** The site's origin: the canonical domain (above), else the `<slug>` subdomain; development: the Host as requested. */
  const originOf = async (m: CenterModel, hostHeader: string): Promise<string> => {
    if (!deps.production) return `http://${hostHeader}`;
    const canonical = await canonicalHostOf(m);
    return canonical ? `https://${canonical}` : `https://${m.slug}.${deps.tenantBaseDomain}`;
  };
  /** A 301 to `location` (revalidated: a canonical domain or a slug may change back; never stored). */
  const moved = (location: string): CenterAnswer => ({
    status: 301, headers: { ...TEXT, Location: location, 'Cache-Control': REVALIDATE, [SITE_RENDERER_HEADER]: SITE_RENDERER_VALUE }, body: '',
  });
  const platformOrigin = deps.production ? `https://${deps.platformHost}` : `http://${deps.platformHost}`;

  /** A cacheable 200 from the HTML LRU (or rendered and stored); 304 when the client has it; never-stored otherwise. */
  const respond = (req: CenterSiteRequest, key: string | null, make: () => { status: number; headers: Record<string, string>; body: string }): CenterAnswer => {
    let hit = key ? deps.html.get(key) : undefined;
    if (!hit) {
      const r = make();
      const body = Buffer.from(r.body);
      hit = { status: r.status, headers: { ...r.headers, [SITE_RENDERER_HEADER]: SITE_RENDERER_VALUE }, body, etag: weakEtag(body) };
      if (key && r.status === 200) deps.html.set(key, hit);
    }
    // an answer that depends on more than the key (the query), or any status but 200, is never stored anywhere
    if (!key || hit.status !== 200) return { status: hit.status, headers: { ...hit.headers, 'Cache-Control': 'no-store' }, body: hit.body };
    if (etagMatches(req.ifNoneMatch, hit.etag)) {
      return { status: 304, headers: { ETag: hit.etag, 'Cache-Control': hit.headers['Cache-Control'] ?? REVALIDATE, [SITE_RENDERER_HEADER]: SITE_RENDERER_VALUE }, body: '' };
    }
    return { status: hit.status, headers: { ...hit.headers, ETag: hit.etag }, body: hit.body };
  };

  const logSkipped = (r: RenderResult, tenantId: number, path: string) => {
    for (const s of r.skipped ?? []) {
      if (s.reason === 'error') log('error', 'site_section_failed', { tenantId, path, section: s.id, error: String((s.error as Error)?.message ?? s.error) });
    }
  };

  const answer = async (req: CenterSiteRequest): Promise<CenterAnswer | null> => {
    const raw = req.path;
    // a plain path only (no encoded slashes or dots, no empty segments); anything odd is not a site page
    if (!/^\/[A-Za-z0-9\-._~%/!$&'()*+,;=:@]*$/.test(raw) || /\/\/|%2f|%5c|(^|\/)\.\.?(\/|$)/i.test(raw)) return null;
    const trailing = raw.length > 1 && raw.endsWith('/');
    const path = trailing ? raw.replace(/\/+$/, '') || '/' : raw;
    if (path !== '/robots.txt' && path !== '/sitemap.xml' && !isCenterSitePath(path)) return null;

    const entry = await hosts.fetch(req.host);
    if (!entry || !('center' in entry)) return null;
    const center = entry.center;
    // A5's rule (cms/center/availability.ts): not active, or locked / ended → the neutral 503 of a PUBLISHED site
    const locked = !centerSiteAvailability(center).available;

    const site = await siteOf(center.tenantId);
    if (!site.stamp.published || !site.model || !site.payload) return null;
    const m = site.model;
    const payload = site.payload;
    // «التعلّم» (Phase 9, L-S1): `/learn`, `/learn/<slug>` of a site whose snapshot has no `learn` (learning not open for
    // the center, or no public course) fail open — null, the SPA's index.html bytes: exactly what Caddy served there
    // before these were SITE_PATHS, whatever the center's state (a locked center's 503 page belongs to its site's pages)
    const learn = learnModel(payload);
    if (matchesAnyPath(LEARN_SITE_PATHS, path) && !learn) return null;
    const origin = await originOf(m, req.hostHeader);
    const query = req.search ? `?${req.search}` : '';

    // SEO-B: one address per page — any other host of the center (the subdomain, www / apex, another verified domain)
    // sends the site's paths to the canonical domain (the same path, without a trailing slash, and the same query)
    if (deps.production) {
      const canonical = await canonicalHostOf(m);
      if (canonical && req.host !== canonical) return moved(`https://${canonical}${path}${query}`);
    }
    if (trailing) return moved(path + query);
    // the origin is in the key: the pages name it (canonical, sitemap, OG), and it changes when the canonical domain goes
    const keyBase = `c|${deps.production ? `t${m.tenantId}|${origin}` : req.hostHeader}|v${site.stamp.version}:${site.stamp.dataRefreshedAt ?? ''}`;
    if (path === '/robots.txt') {
      return respond(req, `${keyBase}|robots`, () => ({ status: 200, headers: { ...TEXT, 'Cache-Control': REVALIDATE }, body: robotsTxt('center', origin) }));
    }

    const { assets, fontPreloads } = assetsFor(m);
    const base = { origin, site: payload, assets, fontPreloads, platformOrigin, mediaBase: deps.mediaBase ?? null };
    const view = (lang: Lang, v: CenterView, viewPath: string): RenderResult =>
      renderCenterView({ ...base, lang, path: viewPath, view: v, preview: false, csp: 'site' });

    if (locked) {
      const lang: Lang = path === '/en' || path.startsWith('/en/') ? (m.langs.includes('en') ? 'en' : 'ar') : 'ar';
      // the sitemap too answers the 503 PAGE (HTML): Caddy treats a text/plain 503 as ecms-site failing (deploy/caddy/
      // center.caddy @centerSiteFailedPlain → the SPA's index.html), never a deliberate 503
      return respond(req, null, () => {
        const r = view(lang, { kind: 'unavailable' }, path);
        return { status: r.status, headers: r.headers, body: r.html };
      });
    }
    if (path === '/sitemap.xml') {
      return respond(req, `${keyBase}|sitemap`, () => ({
        status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': REVALIDATE },
        body: sitemapXml(origin, [...centerSitemapEntries(m), ...learnSitemapEntries(m, learn)]),
      }));
    }

    const route = resolveCenterRoute(m, path);
    if (!route || route.kind === 'robots' || route.kind === 'sitemap') return null;
    const parsed = parseQuery(req.search);
    const q: Record<string, string> = {};
    for (const k of PAGE_QUERY_KEYS) if (Object.hasOwn(parsed, k)) q[k] = parsed[k]!.slice(0, k === 'learn' ? 60 : 40);

    // «التعلّم» (L-S1): the catalog `/learn` and a course `/learn/<slug>` (English under `/en`) from the snapshot's
    // `learn` only; a slug it does not hold (or a deeper path) is the center's 404 page, never stored
    const lr = resolveLearnRoute(m, learn, path);
    if (lr) {
      const lv = lr.view;
      if (!lv) {
        return respond(req, null, () => {
          const r = view(lr.lang, { kind: 'not-found' }, path);
          return { status: r.status, headers: r.headers, body: r.html };
        });
      }
      const key = htmlCacheKey(keyBase, lr.lang, path, {}, [], 0);
      return respond(req, Object.keys(q).length ? null : key, () => {
        // security review #13: no preview frames a host of the platform (every center's subdomain, the console) or this site
        const r = renderLearnView({ ...base, lang: lr.lang, path, query: q, view: lv, preview: false, csp: 'site', blockedHosts: [deps.tenantBaseDomain, deps.platformHost] });
        return { status: r.status, headers: r.headers, body: r.html };
      });
    }
    if (route.kind === 'not-found') {
      // SEO-B: an old address of a renamed page / course / teacher → its new one (only when that is a page)
      const to = redirectFor(m, path);
      if (to) return moved(to + query);
      // never stored per path: random paths must not fill the cache
      return respond(req, null, () => {
        const r = view(route.lang, { kind: 'not-found' }, path);
        return { status: r.status, headers: r.headers, body: r.html };
      });
    }
    if (route.kind === 'course' || route.kind === 'teacher') {
      const key = htmlCacheKey(keyBase, route.lang, path, {}, [], 0);
      return respond(req, Object.keys(q).length ? null : key, () => {
        const r = renderCenterView({ ...base, lang: route.lang, path, query: q, view: { kind: route.kind, slug: route.slug } as CenterView, preview: false, csp: 'site' });
        return { status: r.status, headers: r.headers, body: r.html };
      });
    }
    const page = payload.pages.find((p) => p.id === route.page.id);
    if (!page) return null;
    // a page whose document is not one (its sections not a list): that page fails open, the rest of the site stays
    if (!Array.isArray((page.doc as { sections?: unknown } | null | undefined)?.sections)) {
      log('warn', 'site_center_page_damaged', { tenantId: m.tenantId, path });
      return null;
    }
    // a page with an inquiry form carries the landing URL's campaign keys in its no-JS post: then never stored
    const hasForm = route.page.sections.some((s) => !!s && typeof s === 'object' && (s as { type?: unknown }).type === 'inquiry-form');
    const tracking = hasForm ? trackingQuery(req.search) : {};
    const cacheable = Object.keys(q).length === 0 && Object.keys(tracking).length === 0;
    const key = htmlCacheKey(keyBase, route.lang, path, {}, [], 0);
    return respond(req, cacheable ? key : null, () => {
      const r = renderCenterPage({ ...base, lang: route.lang, path, query: q, tracking, page, preview: false, csp: 'site' });
      logSkipped(r, m.tenantId, path);
      return { status: r.status, headers: r.headers, body: r.html };
    });
  };

  return {
    purge(tenantId: number) {
      for (const [host, e] of hosts.entries()) if ('center' in e && e.center.tenantId === tenantId) hosts.delete(host);
      deps.payloads.delete(tenantId);
    },
    async answer(req) {
      try {
        return await answer(req);
      } catch (e) {
        // fail-open: the seam answers exactly as before Phase 3
        log('error', 'site_center_error', { host: req?.host, path: req?.path, error: String((e as Error)?.message ?? e) });
        return null;
      }
    },
  };
}
