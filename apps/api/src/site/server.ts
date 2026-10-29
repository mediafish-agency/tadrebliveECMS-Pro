/**
 * The ecms-site HTTP handler (docs/SAAS-DESIGN.md §1.2, §1.4, §1.5, §5.1). Plain node:http, no framework:
 *  - GET / HEAD only (405 otherwise); `X-ECMS-Renderer: site` on every response;
 *  - `/__site/*` only from loopback, without X-Forwarded-For / Via / Forwarded, and (purge) with a valid X-ECMS-Site-Key;
 *    Caddy answers 404 there on every host anyway;
 *  - the platform host's routes: Arabic at `/…`, English at `/en/…` (home, CMS pages, blog, help, /signin), robots.txt,
 *    sitemap.xml, /.well-known/security.txt, cms_redirects (301 / 302), trailing slashes (301), real 404 / 500 pages;
 *  - every HTML answer from the HTML LRU when it can be (cache.ts key rules), with a weak ETag and 304s; SEO-A: a
 *    cacheable, indexable platform page (200, stored, no X-Robots-Tag) also tells a shared cache it may keep it a minute
 *    (SITE_EDGE_CACHE_CONTROL: Cloudflare's Cache Rule, docs/OPS.md §4.9) — the proof that nothing it renders depends on a
 *    cookie or a request header is test/site/edge-cache.spec.ts;
 *  - SEO-A: `/llms.txt` (site-kit/llms.ts) and `/site.webmanifest` on the platform host, cached per epoch like the
 *    sitemap; the IndexNow key file `/<INDEXNOW_KEY>.txt` on EVERY host (platform and centers);
 *  - any other host (a center): the center handler's answer (site/center-seam.ts, S2), else the FAIL-OPEN fallback —
 *    robots `Disallow: /` and the SPA-index bytes for every other path, exactly as before Phase 3 (also when the
 *    handler throws or is slow).
 */
import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import {
  SITE_EDGE_CACHE_CONTROL, SITE_INTERNAL_PATHS, SITE_INTERNAL_PREFIX, SITE_KEY_HEADER, SITE_RENDERER_HEADER, SITE_RENDERER_VALUE, SITE_SCOPE_PLATFORM, TRACKING_QUERY_KEYS,
  cmsRedirectFrom, type Lang,
} from '@ecms/shared';
import { isLoopback, normalizeHost } from '../core/tenancy/host.js';
import {
  renderPlatformPage, renderPlatformView, type PlatformRenderInput, type PlatformViewRenderInput, type RenderResult, type SitePageView, type SitePostView, type SiteView,
} from '../site-kit/api.js';
import { postOffered } from '../site-kit/blocks/data.js';
import { llmsTxt } from '../site-kit/llms.js';
import { siteKeyMatches } from '../site-kit/site-key.js';
import { indexNowKeyFile, robotsTxt, securityTxt, sitemapEntries, sitemapXml, webManifest } from '../site-kit/sitemap.js';
import { langPath, splitLang } from '../site-kit/url.js';
import { slugFromSigninInput } from '../site-kit/views.js';
import { spaIndexResponse, type WebAssets } from './assets.js';
import { centerKeyPrefix, etagMatches, htmlCacheKey, isPlatformKey, weakEtag, type CachedResponse, type HtmlCache, type PayloadCache } from './cache.js';
import { centerAnswerOrFallback, type CenterSiteHandler } from './center-seam.js';
import type { WindowLimiter } from './limiter.js';
import type { Snapshot, SiteStore } from './store.js';

export interface SiteServerDeps {
  store: SiteStore;
  html: HtmlCache;
  payloads: PayloadCache<unknown>;
  assets: WebAssets;
  /** the X-ECMS-Site-Key the purge must present (null: purge refused) */
  siteKey: string | null;
  /** PLATFORM_HOST, normalized */
  platformHost: string;
  /** TENANT_BASE_DOMAIN */
  tenantBaseDomain: string;
  production: boolean;
  /** development: the web dev server's port in the center links (/signin redirects) */
  devWebPort: number;
  /** development only: also serve site.css / site.js / center.css / media / brand / files (Caddy does it in production) */
  devStatic?: { filesDir: string } | null;
  limits: { signin: WindowLimiter; search: WindowLimiter };
  log: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
  /** Phase 3: the center sites (site/center-handler.ts, S2); absent = every center host falls back (before Phase 3) */
  center?: CenterSiteHandler;
  /** Phase 5: the media CDN the pages link uploaded files through (object-store.ts mediaCdnBase()); null / absent = `/files/…` */
  mediaBase?: string | null;
  /** SEO-A: INDEXNOW_KEY — its file `/<key>.txt` on every host; null / absent = no key file (IndexNow off) */
  indexNowKey?: string | null;
}

/** /__site/* comes from the API on this machine only: never through Caddy (which answers 404 there anyway). */
export function isInternalCaller(req: IncomingMessage): boolean {
  const h = req.headers;
  // present at all (even empty) = it came through a proxy
  return isLoopback(req.socket.remoteAddress) && ['x-forwarded-for', 'via', 'forwarded', 'x-real-ip'].every((name) => h[name] === undefined);
}

/**
 * The client address for the in-memory limits. Behind Caddy (a loopback socket) it is the LAST X-Forwarded-For entry —
 * the one Caddy itself appended; anything before it came from the client and can be forged.
 */
export function clientIp(req: IncomingMessage): string {
  const sock = req.socket.remoteAddress ?? '';
  const xff = req.headers['x-forwarded-for'];
  if (isLoopback(sock) && typeof xff === 'string' && xff.trim()) return xff.split(',').pop()!.trim().slice(0, 64) || sock;
  return sock;
}

/** The query as the routes see it: first value per key, tracking keys and oversized keys / values dropped. */
export function parseQuery(search: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(search)) {
    if (k.length > 40 || v.length > 300 || Object.hasOwn(out, k) || (TRACKING_QUERY_KEYS as readonly string[]).includes(k) || k.startsWith('utm_')) continue;
    out[k] = v;
  }
  return out;
}

/**
 * The landing URL's campaign keys (utm_*, gclid, fbclid), first value each, trimmed and capped as the lead intake caps
 * them: only a page with a lead form reads them (its no-JS post carries them), and that answer is then never cached.
 */
export function trackingQuery(search: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(search)) {
    if (!(TRACKING_QUERY_KEYS as readonly string[]).includes(k) || Object.hasOwn(out, k)) continue;
    const value = v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, k === 'gclid' || k === 'fbclid' ? 300 : 200);
    if (value) out[k] = value;
  }
  return out;
}

const TEXT = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } as const;
const NO_STORE = 'no-store';
const REVALIDATE = 'public, max-age=0, must-revalidate';

const STATIC_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
};

/** What a matched route renders. `query` = the allowlisted keys it reads; `cache: false` = depends on more than the URL key. */
type Planned =
  | { type: 'page'; page: SitePageView; lang: Lang; path: string; query: Record<string, string>; tracking?: Record<string, string>; cache: boolean }
  | { type: 'view'; view: SiteView; lang: Lang; path: string; query: Record<string, string>; cache: boolean; status?: number }
  | { type: 'redirect'; location: string; status: 301 | 302 }
  | { type: 'not-found'; lang: Lang; path: string };

export function createSiteHandler(d: SiteServerDeps): (req: IncomingMessage, res: ServerResponse) => void {
  /** The SPA index's weak ETag, computed once per index buffer (the fail-open answer of a center host). */
  let spaTag: { body: Buffer; etag: string } | null = null;
  const spaEtag = (body: Buffer): string => {
    if (spaTag?.body !== body) spaTag = { body, etag: weakEtag(body) };
    return spaTag.etag;
  };

  const write = (res: ServerResponse, req: IncomingMessage, status: number, headers: Record<string, string>, body: Buffer | string) => {
    const buf = typeof body === 'string' ? Buffer.from(body) : body;
    res.writeHead(status, { ...headers, 'Content-Length': String(buf.byteLength) });
    res.end(req.method === 'HEAD' ? undefined : buf);
  };

  /** A cacheable answer: from the LRU, or rendered and stored; 304 when the client has it. */
  const answer = (req: IncomingMessage, res: ServerResponse, key: string | null, make: () => { status: number; headers: Record<string, string>; body: string }) => {
    let hit = key ? d.html.get(key) : undefined;
    if (!hit) {
      const r = make();
      const body = Buffer.from(r.body);
      hit = { status: r.status, headers: r.headers, body, etag: weakEtag(body) } satisfies CachedResponse;
      if (key && r.status === 200) d.html.set(key, hit);
    }
    // an answer that depends on more than the key, or any status but 200 (a tag without posts, a page past the last
    // one), is never stored anywhere
    if (!key || hit.status !== 200) {
      write(res, req, hit.status, { ...hit.headers, 'Cache-Control': NO_STORE }, hit.body);
      return;
    }
    // SEO-A: a stored, indexable HTML page (no X-Robots-Tag) may be kept a minute by a shared cache (Cloudflare); the
    // browser still revalidates every time. Only answers that depend on nothing but the URL key reach this line.
    const cacheControl = edgeCacheable(hit) ? SITE_EDGE_CACHE_CONTROL : hit.headers['Cache-Control'] ?? REVALIDATE;
    if (hit.status === 200 && etagMatches(req.headers['if-none-match'] as string | undefined, hit.etag)) {
      res.writeHead(304, { ETag: hit.etag, 'Cache-Control': cacheControl });
      res.end();
      return;
    }
    write(res, req, hit.status, { ...hit.headers, 'Cache-Control': cacheControl, ETag: hit.etag }, hit.body);
  };

  const originOf = (hostHeader: string): string => (d.production ? `https://${d.platformHost}` : `http://${hostHeader}`);

  const base = (snap: Snapshot, origin: string, lang: Lang, path: string, query: Record<string, string>) => ({
    lang, path, query, origin, globals: snap.globals, plans: snap.plans, settings: snap.settings, media: snap.media, assets: d.assets.urls, posts: snap.posts,
    mediaBase: d.mediaBase ?? null,
  });

  const renderPage = (snap: Snapshot, origin: string, p: Extract<Planned, { type: 'page' }>): RenderResult => {
    const input: PlatformRenderInput = { ...base(snap, origin, p.lang, p.path, p.query), tracking: p.tracking, page: p.page, preview: false, csp: 'site' };
    const r = renderPlatformPage(input);
    for (const s of r.skipped ?? []) if (s.reason === 'error') d.log('error', 'site_section_failed', { page: p.page.slug, section: s.id, error: String((s.error as Error)?.message ?? s.error) });
    return r;
  };

  const renderView = (snap: Snapshot, origin: string, lang: Lang, path: string, query: Record<string, string>, view: SiteView): RenderResult => {
    const input: PlatformViewRenderInput = { ...base(snap, origin, lang, path, query), view, baseDomain: d.tenantBaseDomain, preview: false, csp: 'site' };
    return renderPlatformView(input);
  };

  /** The editable 404 page when published, else the built-in one. */
  const notFound = (snap: Snapshot, origin: string, lang: Lang, path: string): RenderResult => {
    const page = snap.system404 && snap.system404.langs.includes(lang) ? snap.system404 : null;
    return page ? renderPage(snap, origin, { type: 'page', page, lang, path, query: {}, cache: false }) : renderView(snap, origin, lang, path, {}, { kind: 'not-found' });
  };

  const serverError = (snap: Snapshot | null, origin: string, lang: Lang, path: string): RenderResult | null => {
    if (!snap) return null;
    try {
      const page = snap.system500 && snap.system500.langs.includes(lang) ? snap.system500 : null;
      return page ? renderPage(snap, origin, { type: 'page', page, lang, path, query: {}, cache: false }) : renderView(snap, origin, lang, path, {}, { kind: 'error' });
    } catch {
      return null;
    }
  };

  /**
   * Resolve a platform path (already normalized, no trailing slash) to what it renders. A path no content answers goes
   * to its cms_redirect, if there is one — also under /blog/ and /help/, where a moved post or help category leaves its
   * automatic 301s (cms/links.ts movePost, redirectMovedPath) behind (Phase 11: help articles moved to a new category).
   */
  const plan = async (snap: Snapshot, req: IncomingMessage, fullPath: string, query: Record<string, string>, search: string): Promise<Planned> => {
    const { lang, path } = splitLang(fullPath);
    const missing = (): Planned => {
      const from = cmsRedirectFrom(fullPath);
      const redirect = from ? snap.redirects.get(from) : undefined;
      return redirect ? { type: 'redirect', status: redirect.code, location: redirect.to } : { type: 'not-found', lang, path: fullPath };
    };
    const pick = (keys: string[]) => Object.fromEntries(keys.filter((k) => Object.hasOwn(query, k)).map((k) => [k, query[k]!]));

    if (path === '/blog') {
      const page = /^\d{1,4}$/.test(query['page'] ?? '') ? Number(query['page']) : 1;
      return { type: 'view', view: { kind: 'blog-index', page }, lang, path: fullPath, query: page > 1 ? { page: String(page) } : {}, cache: true };
    }
    if (path.startsWith('/blog/tag/')) {
      let tag = '';
      try { tag = decodeURIComponent(path.slice('/blog/tag/'.length)); } catch { tag = ''; }
      if (!/^[\p{L}\p{N}-]{1,40}$/u.test(tag)) return { type: 'not-found', lang, path: fullPath };
      // one entry per tag, however the client percent-encoded it (`%D8%A3` / `%d8%a3` / `%61`): the canonical spelling
      return { type: 'view', view: { kind: 'blog-tag', tag }, lang, path: langPath(`/blog/tag/${encodeURIComponent(tag)}`, lang), query: {}, cache: true };
    }
    if (path.startsWith('/blog/')) {
      const post = snap.blogBySlug.get(path.slice('/blog/'.length));
      if (!post || !postOffered(post, lang)) return missing();
      return { type: 'view', view: { kind: 'blog-post', post }, lang, path: fullPath, query: {}, cache: true };
    }
    if (path === '/help') {
      if (!Object.hasOwn(query, 'q')) return { type: 'view', view: { kind: 'help-hub' }, lang, path: fullPath, query: {}, cache: true };
      const q = query['q']!.trim().slice(0, 100);
      let results: readonly SitePostView[] | 'short' | 'rate';
      if (q.length < 2) results = 'short';
      else if (!d.limits.search.take(clientIp(req))) results = 'rate';
      else {
        const ids = await d.store.source.searchHelp(q, 30).catch((e: unknown) => {
          d.log('error', 'site_help_search_failed', { error: String((e as Error)?.message ?? e) });
          return [] as number[];
        });
        results = ids.map((id) => snap.postsById.get(id)).filter((p): p is NonNullable<typeof p> => !!p && p.langs.includes(lang) && !!p.title[lang]);
      }
      return { type: 'view', view: { kind: 'help-search', q, results }, lang, path: fullPath, query: { q }, cache: false };
    }
    if (path.startsWith('/help/')) {
      const rest = path.slice('/help/'.length);
      const [cat, slug, extra] = rest.split('/');
      const category = cat ? snap.categoriesBySlug.get(cat) : undefined;
      if (!category || extra !== undefined) return missing();
      if (!slug) {
        // a category without a name in this language has no page there (the sitemap leaves it out too)
        if (!category.name[lang]?.trim()) return { type: 'not-found', lang, path: fullPath };
        return { type: 'view', view: { kind: 'help-category', category }, lang, path: fullPath, query: {}, cache: true };
      }
      const hit = snap.helpByPath.get(`${cat}/${slug}`);
      if (!hit || !postOffered(hit.post, lang)) return missing();
      return { type: 'view', view: { kind: 'help-article', category: hit.category, post: hit.post }, lang, path: fullPath, query: {}, cache: true };
    }
    if (path === '/signin') {
      if (Object.hasOwn(query, 'center')) {
        const value = query['center']!.slice(0, 253);
        const view = (error: 'required' | 'shape' | 'not_found' | 'rate' | 'unavailable'): Planned => ({ type: 'view', view: { kind: 'signin', find: false, value, error, baseDomain: d.tenantBaseDomain }, lang, path: fullPath, query: {}, cache: false });
        if (!value.trim()) return view('required');
        const slug = slugFromSigninInput(value, d.tenantBaseDomain);
        if (!slug) return view('shape');
        if (!d.limits.signin.take(clientIp(req))) return view('rate');
        // the DB not answering is not «no such center»: the visitor is told to retry
        const exists = await d.store.source.tenantExists(slug).catch((e: unknown) => {
          d.log('error', 'site_signin_lookup_failed', { error: String((e as Error)?.message ?? e) });
          return null;
        });
        if (exists === null) return view('unavailable');
        if (!exists) return view('not_found');
        // only an existing center's own address: never a host taken from the input (no open redirect)
        const host = `${slug}.${d.tenantBaseDomain}`;
        return { type: 'redirect', status: 302, location: d.production ? `https://${host}/admin/login` : `http://${host}:${d.devWebPort}/admin/login` };
      }
      const find = query['find'] === '1';
      return { type: 'view', view: { kind: 'signin', find, baseDomain: d.tenantBaseDomain }, lang, path: fullPath, query: find ? { find: '1' } : {}, cache: true };
    }

    const page = snap.pagesByPath.get(path);
    if (page && page.kind !== 'system_404' && page.kind !== 'system_500') {
      if (!page.langs.includes(lang)) return { type: 'not-found', lang, path: fullPath };
      // a lead form's no-JS result (?sent=1 / ?error=) and its campaign fields depend on the query: rendered, never stored
      const q = pick(['sent', 'error']);
      const tracking = page.doc.sections.some((s) => s.type === 'lead-form') ? trackingQuery(search) : {};
      return { type: 'page', page, lang, path: fullPath, query: q, tracking, cache: Object.keys(q).length === 0 && Object.keys(tracking).length === 0 };
    }
    return missing();
  };

  const internal = async (req: IncomingMessage, res: ServerResponse, path: string) => {
    if (!isInternalCaller(req)) return write(res, req, 404, TEXT, 'Not Found');
    if (path === SITE_INTERNAL_PATHS.health) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return write(res, req, 405, { ...TEXT, Allow: 'GET, HEAD' }, 'Method Not Allowed');
      const snap = d.store.snapshot;
      const detail = siteKeyMatches(req.headers[SITE_KEY_HEADER.toLowerCase()], d.siteKey)
        ? { epoch: snap?.epoch ?? null, loadedAt: snap ? new Date(snap.loadedAt).toISOString() : null, snapshotBytes: snap?.bytes ?? 0, reloads: d.store.reloads, lastError: d.store.lastError,
          html: { entries: d.html.size, bytes: d.html.bytes, hits: d.html.hits, misses: d.html.misses }, payloads: { entries: d.payloads.size, bytes: d.payloads.bytes } }
        : {};
      return write(res, req, snap ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE }, JSON.stringify({ ok: !!snap, renderer: SITE_RENDERER_VALUE, ...detail }));
    }
    if (path === SITE_INTERNAL_PATHS.purge) {
      if (req.method !== 'POST') return write(res, req, 405, { ...TEXT, Allow: 'POST' }, 'Method Not Allowed');
      if (!siteKeyMatches(req.headers[SITE_KEY_HEADER.toLowerCase()], d.siteKey)) return write(res, req, 403, TEXT, 'Forbidden');
      const raw = await readBody(req, 1024);
      let body: { scope?: unknown; epoch?: unknown } | null = null;
      try { body = raw === null ? null : JSON.parse(raw); } catch { body = null; }
      const scope = body?.scope;
      const epoch = body?.epoch;
      if (typeof scope !== 'string' || typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) return write(res, req, 400, TEXT, 'Bad Request');
      if (scope === SITE_SCOPE_PLATFORM) {
        const before = d.store.snapshot?.epoch;
        const now = await d.store.ensureEpoch(epoch).catch((e: unknown) => {
          d.store.lastError = String((e as Error)?.message ?? e);
          return d.store.snapshot?.epoch ?? -1;
        });
        // only the platform's entries: the centers' pages never read the platform's snapshot (SEO-A)
        if (now !== before) d.html.deleteWhere(isPlatformKey);
        return write(res, req, now >= epoch ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE }, JSON.stringify({ ok: now >= epoch, epoch: now }));
      }
      const m = /^t:(\d{1,9})$/.exec(scope);
      if (m) {
        const tenantId = Number(m[1]);
        d.payloads.delete(tenantId);
        // the center handler's own caches of it too: its hosts carry the status / access of the 503 page
        try { d.center?.purge?.(tenantId); } catch { /* a purge never fails on the handler */ }
        // SEO-A: only THIS center's pages (production keys carry its id); development keys name the Host header, so
        // there every center's entries go, as before — never the platform's
        const prefix = centerKeyPrefix(tenantId);
        d.html.deleteWhere(d.production ? (k) => k.startsWith(prefix) : (k) => !isPlatformKey(k));
        return write(res, req, 200, { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE }, JSON.stringify({ ok: true }));
      }
      return write(res, req, 400, TEXT, 'Bad Request');
    }
    return write(res, req, 404, TEXT, 'Not Found');
  };

  const devStatic = (req: IncomingMessage, res: ServerResponse, path: string): boolean => {
    if (!d.devStatic) return false;
    let root: string | null = null;
    let rel = path;
    if (path === '/site.css' || path === '/site.js' || path === '/site-tags.js' || /^\/site(-tags)?-[0-9a-f]{8}\.js$/.test(path) || path === '/center.css' || path === '/favicon.ico' || path.startsWith('/media/') || path.startsWith('/brand/')) root = d.assets.dir;
    else if (path.startsWith('/files/')) { root = d.devStatic.filesDir; rel = path.slice('/files'.length); }
    if (!root) return false;
    let file: string;
    try { file = resolve(root, `.${decodeURIComponent(rel)}`); } catch { return false; }
    if (!file.startsWith(resolve(root) + sep)) return false;
    try {
      const st = statSync(file);
      if (!st.isFile()) return false;
      res.writeHead(200, { 'Content-Type': STATIC_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': String(st.size), 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).pipe(res);
      return true;
    } catch {
      return false;
    }
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader(SITE_RENDERER_HEADER, SITE_RENDERER_VALUE);
    const url = req.url ?? '/';
    const q = url.indexOf('?');
    const rawPath = q < 0 ? url : url.slice(0, q);
    const search = q < 0 ? '' : url.slice(q + 1);

    if (rawPath.startsWith(SITE_INTERNAL_PREFIX)) return internal(req, res, rawPath);
    if (req.method !== 'GET' && req.method !== 'HEAD') return write(res, req, 405, { ...TEXT, Allow: 'GET, HEAD' }, 'Method Not Allowed');
    const tooLong = url.length > 2048;
    if (devStatic(req, res, rawPath)) return;

    const hostHeader = String(req.headers.host ?? '').toLowerCase();
    const host = normalizeHost(hostHeader);
    if (!host) return write(res, req, 400, TEXT, 'Bad Request');
    // SEO-A: the IndexNow key file, the same on every host ecms-site answers (the platform and the centers)
    const keyFile = indexNowKeyFile(rawPath, d.indexNowKey);
    if (keyFile) return write(res, req, 200, { ...TEXT, 'Cache-Control': 'public, max-age=86400' }, keyFile);
    if (host !== d.platformHost) {
      // center hosts (Phase 3): the center handler's answer when it has one (a published site's page, its 404, the 503
      // of a locked center)… A long LINK (a campaign URL's query) is no reason to refuse a center's page: before Phase 3
      // Caddy answered it with the SPA, and the handler reads only its own keys. Only an over-long PATH skips the
      // handler (the fallback below, as before).
      if (d.center && rawPath.length <= 2048) {
        const answer = await centerAnswerOrFallback(d.center, {
          method: req.method as 'GET' | 'HEAD', host, hostHeader, path: rawPath, search, ifNoneMatch: req.headers['if-none-match'] as string | undefined,
          clientIp: clientIp(req), raw: req,
        }, (reason) => d.log('error', 'site_center_failed', { host, path: rawPath, reason }));
        if (answer) return write(res, req, answer.status, answer.headers, answer.body);
      }
      // …else FAIL-OPEN, exactly as before Phase 3: robots says nothing is published, everything else is the SPA — with
      // the index's weak ETag, so a browser's revalidation of a center's `/` stays a 304 (as Caddy's file_server answers)
      if (rawPath === '/robots.txt') return write(res, req, 200, { ...TEXT, 'Cache-Control': REVALIDATE }, robotsTxt('unpublished', ''));
      // SEO-A: a center without a published site has no sitemap (never the SPA's index.html under that name)
      if (rawPath === '/sitemap.xml') return write(res, req, 404, { ...TEXT, 'Cache-Control': NO_STORE, 'X-Robots-Tag': 'noindex' }, 'Not Found');
      const spa = spaIndexResponse(d.assets);
      if (spa.status !== 200) return write(res, req, spa.status, spa.headers, spa.body);
      const etag = spaEtag(spa.body);
      if (etagMatches(req.headers['if-none-match'], etag)) return write(res, req, 304, { ETag: etag, 'Cache-Control': spa.headers['Cache-Control']! }, '');
      return write(res, req, 200, { ...spa.headers, ETag: etag }, spa.body);
    }

    if (tooLong) return write(res, req, 414, TEXT, 'URI Too Long');
    const snap = d.store.snapshot;
    const origin = originOf(hostHeader);
    // the cache key's host: production pages name the fixed origin, so any Host spelling (a port, a trailing dot) is one
    // entry; development pages embed the Host header itself
    const keyHost = d.production ? host : hostHeader;
    if (!snap) return write(res, req, 503, { ...TEXT, 'Cache-Control': NO_STORE, 'Retry-After': '10' }, 'ECMS Pro');

    // a path must be a plain path: no encoded slashes or dots, no empty segments
    if (!/^\/[A-Za-z0-9\-._~%/!$&'()*+,;=:@]*$/.test(rawPath) || /\/\/|%2f|%5c|(^|\/)\.\.?(\/|$)/i.test(rawPath)) {
      const r = notFound(snap, origin, splitLang(rawPath).lang, '/');
      return write(res, req, 404, { ...r.headers, 'Cache-Control': NO_STORE }, r.html);
    }
    if (rawPath.length > 1 && rawPath.endsWith('/')) {
      const location = rawPath.replace(/\/+$/, '') + (search ? `?${search}` : '');
      return write(res, req, 301, { ...TEXT, Location: location || '/', 'Cache-Control': REVALIDATE }, '');
    }

    if (rawPath === '/robots.txt') return answer(req, res, `${keyHost}|robots|${snap.epoch}`, () => ({ status: 200, headers: { ...TEXT, 'Cache-Control': REVALIDATE }, body: robotsTxt('platform', origin) }));
    if (rawPath === '/sitemap.xml') {
      return answer(req, res, `${keyHost}|sitemap|${snap.epoch}`, () => ({
        status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': REVALIDATE },
        body: sitemapXml(origin, sitemapEntries({ pages: snap.pages, posts: [...snap.posts.blog, ...snap.posts.help], categories: snap.posts.categories, media: snap.media }), d.mediaBase ?? null),
      }));
    }
    if (rawPath === '/llms.txt') {
      return answer(req, res, `${keyHost}|llms|${snap.epoch}`, () => ({
        status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': REVALIDATE },
        body: llmsTxt({ origin, product: productOf(snap, 'en'), pages: snap.pages, posts: snap.posts, plans: snap.plans }),
      }));
    }
    if (rawPath === '/site.webmanifest') {
      return answer(req, res, `${keyHost}|manifest|${snap.epoch}`, () => ({
        status: 200, headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': REVALIDATE },
        body: webManifest({
          product: productOf(snap, 'ar'), description: snap.globals.seoDefaults?.description?.ar ?? '',
          ...(d.assets.urls.brand ? { icons: { s192: d.assets.urls.brand.mark192, s512: d.assets.urls.brand.mark512 } } : {}),
        }),
      }));
    }
    if (rawPath === '/.well-known/security.txt') {
      const email = snap.globals.contact?.email ?? snap.settings.brand.supportEmail;
      return answer(req, res, `${keyHost}|security|${snap.epoch}`, () => ({ status: 200, headers: { ...TEXT, 'Cache-Control': REVALIDATE }, body: securityTxt(origin, { email }) }));
    }

    const query = parseQuery(search);
    let planned: Planned;
    let lang: Lang = splitLang(rawPath).lang;
    try {
      planned = await plan(snap, req, rawPath, query, search);
      if (planned.type === 'redirect') return write(res, req, planned.status, { ...TEXT, Location: planned.location, 'Cache-Control': planned.status === 301 ? REVALIDATE : NO_STORE }, '');
      lang = planned.lang;
      const p = planned;
      if (p.type === 'not-found') {
        // never stored per path: random paths must not fill the cache
        const r = notFound(snap, origin, lang, p.path);
        return write(res, req, 404, { ...r.headers, 'Cache-Control': NO_STORE }, r.html);
      }
      const key = p.cache ? htmlCacheKey(keyHost, p.lang, p.path, p.query, Object.keys(p.query), snap.epoch) : null;
      return answer(req, res, key, () => {
        const r = p.type === 'page' ? renderPage(snap, origin, p) : renderView(snap, origin, p.lang, p.path, p.query, p.view);
        return { status: r.status, headers: r.headers, body: r.html };
      });
    } catch (e) {
      d.log('error', 'site_render_failed', { path: rawPath, error: String((e as Error)?.message ?? e) });
      const r = serverError(snap, origin, lang, rawPath);
      if (r) return write(res, req, 500, { ...r.headers, 'Cache-Control': NO_STORE }, r.html);
      return write(res, req, 500, { ...TEXT, 'Cache-Control': NO_STORE }, 'Internal Server Error');
    }
  };

  return (req, res) => {
    handle(req, res).catch((e: unknown) => {
      d.log('error', 'site_request_failed', { error: String((e as Error)?.message ?? e) });
      if (!res.headersSent) res.writeHead(500, { ...TEXT, [SITE_RENDERER_HEADER]: SITE_RENDERER_VALUE });
      res.end();
    });
  };
}

/**
 * SEO-A: whether a stored answer may sit in a shared cache — an HTML 200 that is indexable (no X-Robots-Tag). The caller
 * only asks for answers keyed by the URL alone (the HTML LRU's rule: no query the route reads but its own keys, no lead
 * page with campaign keys, never /help?q= or /signin?center=).
 */
export function edgeCacheable(r: Pick<CachedResponse, 'status' | 'headers'>): boolean {
  return r.status === 200 && /^text\/html\b/.test(r.headers['Content-Type'] ?? '') && !r.headers['X-Robots-Tag'];
}

/** The product name of the platform's brand in `lang` (the pages' own fallback). */
const productOf = (snap: Snapshot, lang: Lang): string => snap.settings.brand.productName[lang] || snap.settings.brand.productName.ar || 'ECMS Pro';

/** The request body as text, at most `max` bytes (null when larger: the connection is told to close). */
function readBody(req: IncomingMessage, max: number): Promise<string | null> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (c: Buffer) => {
      size += c.byteLength;
      if (size > max) over = true;
      else chunks.push(c);
    });
    req.on('end', () => done(over ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => done(null));
  });
}

export const createSiteServer = (deps: SiteServerDeps): Server => createServer(createSiteHandler(deps));
