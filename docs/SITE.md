# ECMS Pro public site: the renderer (`ecms-site`) and `site-kit`

How the marketing site on `ecms.tadreb.live` is rendered, cached, purged and previewed. For operators and for whoever
changes the renderer. Design source: `docs/SAAS-DESIGN.md` §1.1–1.7, §5.1–5.2; look: `docs/DESIGN.md` §9 (Signal Pro)
and the approved M1.1 mock `docs/design/mock/**` (owner approval 2026-10-08); texts: `docs/design/copy/**`.

## 1. The parts

| Part | Where | What it does |
|---|---|---|
| `site-kit` | `apps/api/src/site-kit/**` | Pure renderer (no Nest, no DB, no env, no I/O): CMS data in, a complete HTTP response out. Shared by ecms-site and the API's draft preview. |
| The seam | `apps/api/src/site-kit/api.ts` | The only module other code imports: `renderPlatformPage()`, `renderPreviewDocument()`, `renderPlatformView()`, plus `sitePagePath()`, `deriveSiteKey()` and the closed page-type list `SITE_PAGE_TYPES` / `isSitePageType()` (below). |
| `ecms-site` | `apps/api/src/site/**` → `dist/site/main.js` | A second Node process (systemd `ecms-site`, `SITE_PORT` on loopback). Reads only published platform data and answers every public URL of the platform host. |
| Stylesheet | `apps/web/src/site/site.scss` → `browser/site.css` | Signal Pro (`--sp-*` tokens), the mock's `signal-pro.css` + `mock-screens.css` ported; self-hosted Rubik (`./media/rubik-*.woff2`, the SPA's files). The mock screens are laid out at 1em = 10px and scaled to their frames by CSS alone (DESIGN §9.6). ≈ 17.3 KB gzipped. |
| Script | `apps/web/src/site/site.js` → `browser/site.js` | Consent, first-party analytics relay, Core Web Vitals, menu, forms, «نسيت رابط مركزك؟». `// @ts-check` (`npx tsc -p apps/web/tsconfig.site.json`). ≈ 5.4 KB gzipped. |

The production web build writes `site.css` and `site.js` unhashed; ecms-site hashes both at boot and links
`/site.css?v=<sha8>` / `/site.js?v=<sha8>` (Caddy serves them immutable). It also reads which Rubik subset each language
uses and preloads that one file.

## 2. Running it

```bash
npm run build:site                       # tsc -p apps/api/tsconfig.site.json → apps/api/dist/site/main.js (the API build emits it too)
npm run start:site -w @ecms/api          # node --env-file-if-exists=.env dist/site/main.js
```

| Env | Meaning |
|---|---|
| `SITE_PORT` | Loopback port (default 3001). Caddy proxies the platform host's public paths here. |
| `SITE_DATABASE_URL` | `postgres://ecms_site_ro:…@…/ecms_platform` — the SELECT-only role (column grants on `tenants`). Setting it also makes `ECMS_SECRET_KEY` required. An `options` in the URL (the read-only fallback URL of OPS §12.1) is merged with the session settings, which come last and win: the statement, lock and idle-in-transaction timeouts always apply. **Unset in development:** the app's connection is used with `default_transaction_read_only=on` (guards against bugs only). |
| `WEB_DIST_DIR` | The web build (`…/browser`): `site.css`, `site.js`, `index.html` (the SPA-index fallback), fonts. Default: the release layout, then `apps/web/dist/web/browser`. |
| `SITE_CACHE_MB` | HTML cache size (default 64). |
| `ECMS_SECRET_KEY` | Derives the purge key (below). Without it purges are refused and only the 15 s poll refreshes. |
| `PLATFORM_HOST`, `TENANT_BASE_DOMAIN` | The platform host it renders; the centers' domain (`/signin` redirects). |

Pool: 2 connections, each session `default_transaction_read_only=on`, `statement_timeout=5s`, `lock_timeout=2s`, and a
client-side query timeout of 8 s (a stalled server or a dropped network never pins a connection: the lookup fails and
the connection is discarded). Memory: snapshot (< 3 MB) + HTML LRU (64 MB) + payload LRU (48 MB, Phase 3) < 160 MB;
a 40-second random-URL load (uncached 404s, cache misses, 2 700 requests/s) keeps the process at ≈ 156 MB RSS. Keep
`Intl.*` formatters at module level in site-kit: one per render holds native memory only a GC frees, and grew the
process past 400 MB under the same load.
In development (`NODE_ENV` ≠ production) it also serves `/site.css`, `/site.js`, `/media/*`, `/brand/*` and `/files/*`
itself (Caddy does in production), so `http://ecms.localhost:<SITE_PORT>/` works alone. The API never serves `/files/*`:
`ng serve`'s `apps/web/proxy.conf.json` sends `/files` to ecms-site on the default `SITE_PORT` (3001), so the CMS
editor's images show while you edit — start ecms-site (`npm run start:site -w @ecms/api`) with the API's `FILES_DIR`.
A worktree on other ports writes its own proxy file (`.tmp/`, `--proxy-config`) with its `SITE_PORT`.

## 3. What it answers (platform host)

Arabic at `/…`, English at `/en/…`. GET and HEAD only (405 with `Allow: GET, HEAD` otherwise). Every response carries
`X-ECMS-Renderer: site`.

| Path | Answer |
|---|---|
| `/`, `/<cms slug>` (`/pricing`, `/features/attendance`, `/legal/terms`, `/p/<slug>` …) | The published CMS page; 404 when the page is not offered in that language. |
| `/blog`, `/blog?page=n`, `/blog/<slug>`, `/blog/tag/<tag>` | Posts (12 per page; a page past the last one is 404, a later page is its own canonical `?page=n`), the post with its table of contents, related posts; a tag with no post is 404, and a tag is one cache entry however its name is percent-encoded. |
| `/help`, `/help/<cat>`, `/help/<cat>/<slug>` | The help center (a category without a name in a language is 404 there). `/help?q=` searches `search_text` with `ecms_norm()` on the server: rate-limited, never cached, noindex. |
| `/signin` | «أدخل رابط مركزك». `?center=<input>` → **302 to `https://<slug>.<TENANT_BASE_DOMAIN>/admin/login` only** when the input is a slug (`SLUG_RE`; a full address or URL is reduced to its slug) of an existing, non-archived center; otherwise the page with an inline error (never an open redirect: the location is built from the slug, never from the input; a lookup the DB does not answer says «تعذّر البحث عن مركزك الآن», never «لا يوجد مركز»). `?find=1` = «نسيت رابط مركزك؟» (noindex, canonical `/signin`), driven by site.js against `API.saas.findCenter.{start,verify}`. |
| `/robots.txt`, `/sitemap.xml`, `/.well-known/security.txt` | Platform robots (disallow `/admin`, `/signup`, `/api`, `/__preview`), the sitemap with `lastmod` and `xhtml:link` alternates, RFC 9116 with a rolling `Expires`. |
| A `cms_redirects` source | 301 / 302 to its target (rows `isSafeRedirectTo()` rejects are ignored). |
| `…/` | 301 to the path without the trailing slash (query kept). |
| Anything else | 404 with the published `system_404` page (else the built-in one); a render failure is 500 with the `system_500` page. Neither is ever cached. |
| Any other host | The SPA `index.html` bytes as they are (`no-cache`, no CSP header): the Phase 3 fallback. `robots.txt` there is `Disallow: /`. |

ecms-site opens its port only after the first snapshot loads: while the DB is unreachable at boot, Caddy gets no answer, retries, then shows its fallback page (`site-fallback.html`, 503), and `deploy/site-check.mjs` waits for the port. A snapshot that is somehow missing still answers 503 with `Retry-After: 10`.

## 4. Data and refresh

On boot and on every epoch change ecms-site reads, in one repeatable-read transaction: pages with their **published**
version, published globals, published posts (`publish_at` reached), active categories, redirects, media, public plans
with active prices, and the non-secret `platform_settings` (`brand`, `signup`, `lifecycle`, `analytics`). Rows are
re-validated with the shared schemas (the globals, which have no schema in `@ecms/shared`, are rebuilt field by field);
a bad row or value is dropped or defaulted and a section that fails `parseSection` is left out of the page (logged when
it throws), so content can never take a page down. Markdown renders in linear time (a 100 000-character body of
`*a *a …` or `[[[[…` takes milliseconds, tested), so no body can stall the process or the API's preview.

- **Poll:** `site_state.epoch` of scope `platform` every 15 s.
- **Purge:** the API, after a commit that bumped the epoch (A2's `cms/site-purge.ts`), sends
  `POST 127.0.0.1:<SITE_PORT>/__site/purge {scope, epoch}` with `X-ECMS-Site-Key`. ecms-site re-reads until its epoch
  is ≥ the one sent (at most 5 reads, 200 ms apart, under the API's 2 s timeout), then clears the HTML cache. Scope
  `t:<id>` (Phase 3) evicts that center's payload. 200 `{ok, epoch}`, 503 when the epoch was not reached (the poll
  catches up), 400 for a bad body, 403 for a bad key.
- **`/__site/*` is accepted only from loopback, with no `X-Forwarded-For`, `Via`, `Forwarded` or `X-Real-IP`**
  (404 otherwise), and Caddy answers 404 for `/__site/*` on every host before the upstream.
- **The key:** `base64url(HKDF-SHA256(ikm = ECMS_SECRET_KEY bytes, salt = empty, info = 'ecms:site-key', 32))`, the
  API's derivation (A2's `cms/site-key.ts`); `site-kit/site-key.ts` keeps ecms-site's copy and
  `test/site/server.spec.ts` pins the value for a fixed key, so a change on one side fails a test. Compared in
  constant time; never logged.
- **Health:** `GET /__site/health` (loopback) → `{ok, renderer}`; with the key also the epoch, load time, snapshot
  size, reload count, last error and cache counters.

## 5. Caching

- **HTML LRU** (`SITE_CACHE_MB`, 10-minute safety TTL), key `host|lang|path|allowlisted-query|epoch`. The only query keys
  a route reads are `page` (blog) and `find` (/signin); `utm_*`, `fbclid`, `gclid` and every unknown key are left out
  of the key, so random query strings never add entries (tested). Answers that depend on the query are never stored:
  `/help?q=`, `/signin?center=`, a CMS page with `?sent=` / `?error=` (the no-JS lead form result), and a page with a
  lead form whose URL carries `utm_*` / `gclid` / `fbclid` (its no-JS post repeats them as hidden fields). Only 200s are
  stored; every other status (404, 500, a tag without posts, a blog page past the last) is `no-store` without an ETag. In production the host part is the normalized platform host (a port or a trailing
  dot is the same entry).
- **Headers:** `Cache-Control: public, max-age=0, must-revalidate` and a weak `ETag` on HTML; a matching
  `If-None-Match` gets 304.
- **Assets:** `?v=` assets, `/media/*` and `/files/*` are immutable for a year (Caddy). The pages and the site's own
  assets are served from the box; uploaded images move to the media CDN once `MEDIA_STORAGE=spaces` (§5.1).

### 5.1 Uploaded images and the media CDN (Phase 5)

The database keeps every uploaded image as its relative `/files/…` path (`p/<aa>/<sha256>-<w>.<ext>` for the
platform, `t<id>/…` for a center): nothing in the CMS documents, the center snapshots or the Markdown changes. The
renderer resolves those paths when it writes them out, through `mediaBase` — a render input (`api.ts`,
`center-api.ts`) that becomes `RenderCtx.mediaBase` / `CenterCtx.mediaBase`:

- **ecms-site and both previews** pass `mediaCdnBase()` (`core/storage/object-store.ts`): `MEDIA_CDN_BASE` while
  `MEDIA_STORAGE=spaces`, else nothing. Read once at the process's start: a change is a restart of `ecms-site` (which
  drops its HTML cache) — and `media-migrate.js --bump-epoch` for good measure (docs/OPS.md §12.4).
- **Where:** `<img src>` and `srcset` (`context.ts image()`, `blocks/center/ui.ts image()`), Markdown images
  (`richtext.ts`, option `mediaBase`), og:image and twitter:image (`seo.ts`, `blocks/center/seo.ts`), JSON-LD (the
  BlogPosting image, the center's logo, a teacher's photo), the center's logo and favicon (`blocks/center/layout.ts`),
  the gallery's full images. `mediaSrc(ctx, path)` = @ecms/shared `mediaHref(path, base)`; `mediaUrl(ctx, path)` =
  `absoluteMediaUrl(path, base, origin)`: the CDN's URL `<base>/files/<rel>`, else `<origin>/files/<rel>`.
- **What stays relative:** the allow-lists (`isAllowedImageSrc`, the center model's `own()` check) and the Markdown size
  lookup see the stored path; only the output changes. Without a base the output is byte for byte the one before
  Phase 5 (`test/site/center-platform-bytes.spec.ts` pins the platform's against the base commit; the S1 specs in
  `test/storage/site-*.spec.ts` check both cases).
- **CSP:** with a base, a live page's `img-src` becomes `'self' data: <CDN origin>` (`csp.ts`, `CspNeeds.mediaOrigin`;
  only an http(s) origin without credentials ever gets in). The preview's sandbox policy has no `img-src` to change.
- **The staff app** (the site editor's thumbnails, the share-card preview, the Markdown preview, a post's cover) gets
  the same base from `BootResponse.mediaBase` (`AppContext.mediaBase()`); what the editor stores stays `/files/…`.
- **Old links** (a page cached before the switch, a shared image URL): Caddy still serves a file that is on disk; a
  stored name that is not (after `--prune-local`) is a 302 to the CDN (`files_miss`, docs/OPS.md §12.4).
- A deleted image may stay at the CDN's edge for up to a day (its edge TTL).

## 6. Security headers and client code

- **CSP** (set per response; Caddy adds its own only when absent): exactly §1.6 —
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self';
  connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none';
  upgrade-insecure-requests`; `/signin` adds `https://*.<TENANT_BASE_DOMAIN>` to `form-action` (its answer is a 302 to
  the center's sign-in, and browsers apply form-action to a form's redirects); plus `frame-src
  https://www.youtube-nocookie.com` only on a page with a video facade
  (the frame loads on click); while the media live on Spaces, `img-src` also names the media CDN's origin (§5.1). No inline script: site.js reads three JSON data blocks — `#ecms-site` (SiteClientConfig),
  `#ecms-site-texts` (the copy-deck texts it shows) and `#ecms-site-api` (endpoints); JSON-LD is a data block too.
- `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, `X-Robots-Tag: noindex` on
  noindex pages.
- **Escaping:** every value goes through `html```, which escapes unless the value is a `SafeHtml` minted by site-kit
  itself (blocks, the mock drawings, `richtext.ts`). Markdown never passes raw HTML; links pass the shared `isSafeHref`
  allowlist (same-site paths, anchors, https, mailto, tel, wa.me) and same-site paths are localized; images only from
  `/files/`. `markdown-it` is not a dependency (a decision, docs/CONTRACTS.md «Phase 1 integration»): `richtext.ts` implements the editor's subset itself, in linear time (same
  options: `html: false`, linkify with `fuzzyLink: false` — only `https://` URLs, never a bare `www.` or host —,
  `validateLink` = `isSafeHref`, images `isAllowedImageSrc`, no typographer); swapping in markdown-it changes that file
  only. JSON data blocks (config, texts, JSON-LD) escape `<`, `>`, `&`, U+2028 / U+2029, so no `</script>` can end them.
- **Consent** (site.js): «قبول الكل / رفض الكل / تخصيص», equal weight; `ecms_consent=v<ver>.<a><m>.<ts>`, 180 days;
  bumping `consent_texts.version` asks again; the footer link «إعدادات ملفات تعريف الارتباط» reopens the dialog.
  `_ecms_cid` (random, 180 days) only with analytics consent; `_fbp` / `_fbc` (from `fbclid`) only with marketing
  consent; all three deleted on withdrawal. `page_view` / `generate_lead` go to `/api/public/collect` only after
  analytics consent and only when the platform has analytics configured (`collect` in the config); the landing utm and
  click ids are kept in `sessionStorage` for the visit only after consent.
- **RUM:** LCP, CLS (largest session window) and INP for 20% of page views, no cookie or identifier, sent on page hide
  to `/api/public/rum` with the page's type (`fetch` keepalive with `credentials: 'omit'`: sendBeacon would attach the
  consented `_ecms_cid`). **Page types are a closed list** (`site-kit/page-types.ts`, exported by
  the seam): `home, features, feature, pricing, contact, demo, about, legal, landing, page, not-found, error, blog,
  blog-tag, blog-post, help, help-category, help-article, help-search, signin, signin-find`. CMS kinds map onto it
  (`standard` → `page`, `system_404` → `not-found`, `system_500` → `error`); the RUM intake should accept only these
  (`isSitePageType()`), so a forged beacon never adds a `web_vitals_daily` key.
- **Rate limits:** ecms-site is read-only, so its two dynamic answers are limited in memory per client (Caddy's last
  `X-Forwarded-For` entry): `/signin?center=` 20 / minute, `/help?q=` 30 / minute. They protect the DB, not a security
  boundary; the API's own public limits are counted in the DB.
- **The preview** (API `GET /__preview/:token`, A2) renders through `renderPreviewDocument()`: CSP
  `sandbox allow-scripts allow-popups; frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`, `no-store`,
  `no-referrer`, always 200; invalid / hidden / failed sections are shown flagged so they stay selectable; no consent
  banner and no beacons (the sandbox has no cookies).

## 7. Forms

`/demo` and `/contact` (`lead-form` block): without JS the form posts to `API.publicSite.leadsForm` (urlencoded, flat
fields: `kind`, `lang`, `name`, `phone`, … , `sourcePath`, the honeypot `website`, the consents `privacy=1` /
`marketing=1`, and the landing URL's `utm_*` / `gclid` / `fbclid` as hidden fields; no `formToken`, which the API
accepts as missing); the API answers 303 back to `sourcePath?sent=1` or `?error=invalid|rate_limited|rejected`, which
the page renders. With JS, site.js checks the fields with the copy deck's messages, fetches the time-trap token
(`GET /api/public/form-token`, A1) when the form is shown, and posts `LeadRequest` JSON (with `utm` and `formToken`) to
`API.publicSite.leads`; when the API refuses the token (`422 form_rejected`, reason `expired` / `invalid` / `too_fast`)
it posts once more, with a fresh token or after 3 s. The contact form's «الموضوع» opens the message (LeadRequest has no
topic field).

## 8. Checking the look and the budgets

```bash
node scripts/site-shots.mjs --base=http://ecms.localhost:<SITE_PORT> [--js] [--axe=/path/to/axe.min.js]
```

Screenshots AR / EN at 390 and 1440 into `.tmp/site-shots` (plus the yearly prices and every tour tab) to compare with
`docs/design/mock/shots/*.png`, and the gates: 200 with `X-ECMS-Renderer`, no horizontal overflow, no console or CSP
error, and the mock screens as designed (DESIGN §9.6) — each drawn at its frame's width × `--z`, its content inside its
`--h`, no text laid out below 10px or rendered below 6px, no text over another text or an icon — at 360 / 390 / 768 /
1101 / 1440 in every tour tab; then the same in **WebKit on iPhone and iPad descriptors** (375, 390, 430, 768; mobile, DPR
3), with full-page shots `<name>-webkit-<width>.png` (`--no-webkit` skips it; `npx playwright install webkit` once).
`--axe` fails on a serious or critical violation; `--js` drives site.js with the API mocked. It needs content: a platform
DB with the CMS seed. Against a local `http://` base the WebKit pass drops the CSP's `upgrade-insecure-requests` (WebKit,
unlike Chromium, upgrades `ecms.localhost` subresources to https); against the live site nothing is changed.

Playwright's WebKit is the Linux port: it shares WebCore's layout with Safari but not iOS's own font stack, settings or
text autosizing, so it did **not** reproduce the iPhone garbling of 2026-10-10 (text drawn larger than its box in the
em-scaled mock screens). The gate therefore checks the cause, not the picture: no mock text is laid out below 10px.

Measured on 2026-10-09 (local, CMS seed; Lighthouse 13.5.0 mobile, simulated Slow 4G + 4× CPU, behind a gzip front
door like Caddy's `encode`; axe-core 4.14 in Chromium):

| Budget (§1.7) | Home | Pricing |
|---|---|---|
| Lighthouse mobile: Performance / Accessibility / Best Practices / SEO | 96–100 (EN 100) / 100 / 100 / 100 | 100 / 100 / 100 / 100 |
| LCP / CLS / TBT (Lighthouse, simulated) | 1.7–1.8 s / 0 / 50–100 ms | 1.6 s / 0 / 0 ms |
| HTML gzipped (≤ 40 KB) | 17.6 KB (EN 16.5) | 7.4 KB (EN 6.7) |
| CSS / JS gzipped (≤ 45 / 15 KB) | 16.7 KB / 5.5 KB | same files |
| axe (WCAG 2.0–2.2 A/AA + best practice), 390 and 1440, AR and EN | 0 violations | 0 violations |

Re-measured after the review fixes (same setup): home 99 / 100 / 100 / 100 (LCP 1.8 s, CLS 0, TBT 0 ms), pricing and
`/en` 100 / 100 / 100 / 100; HTML 17.6 / 7.4 KB, CSS 16.7 KB, JS 5.6 KB gzipped; axe 0 on home and pricing (AR and
EN), `/demo`, `/signin`, `/blog` and `/help`, at 390 and 1440.

Re-measured on 2026-10-10 after fitting the mock screens (1em = 10px + a transform, DESIGN §9.6; same setup): home
98–99 / 100 / 100 / 100 (LCP 1.7–1.8 s, CLS 0, TBT 100 ms), `/en` 99 / 100 / 100 / 100, pricing 100 / 100 / 100 / 100;
HTML 17.7 / 7.4 KB (EN 16.6 / 6.7), CSS 17.3 KB, JS unchanged; axe 0 on home, pricing and two feature pages (AR and EN,
390 and 1440); the mock-screen gates pass on every page with a mock screen (home, pricing and the five feature pages, AR
and EN) at 360 / 390 / 430 / 768 / 1101 / 1440 and in WebKit at 375 / 390 / 430 / 768; all 90 sitemap URLs pass the
Chromium checks at 360 / 390 / 768 / 1101 / 1440.

Every URL of the sitemap (90, AR and EN) passes the same axe run and the overflow / console / tiny-text checks at 360,
390, 768, 1101 and 1440 (`node scripts/site-shots.mjs … $(sitemap paths)`).

**Sections after the first render on approach** (`main > section + section { content-visibility: auto }` with a
remembered intrinsic size): the home page's mock screens are most of its DOM, and laying them out at load cost the
home page 5 points of Lighthouse Performance (93–95 without it; the low end of 96–100 is a run whose first paint
was late on a busy machine). Full-page screenshots and the checks in
`site-shots.mjs` turn it off first, so they see the whole page. Production needs HTML compression in Caddy (`encode
zstd gzip` on the ecms-site upstream): uncompressed, the home page's LCP under the same throttling is ≈ 2.9 s.

## 9. Changing the renderer

- New block or field: the catalog is `packages/shared/src/site/blocks.ts` (the lead); add its renderer in
  `site-kit/blocks/*.ts` and the `BLOCK_RENDERERS` map (a test fails when a page block has none), its CSS in
  `apps/web/src/site/_pages.scss`, and showcase data in `apps/api/test/site/fixtures.ts`.
- Chrome texts (everything around the CMS content) are `site-kit/i18n.ts`, copied from the copy deck; Arabic follows
  `docs/ARABIC-STYLE.md`.
- Numbers always go through `num()` / `numText()` (`<bdi dir="ltr">`), never as a flex item.
