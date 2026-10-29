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
| Stylesheet | `apps/web/src/site/site.scss` → `browser/site.css` | Signal Pro (`--sp-*` tokens), the mock's `signal-pro.css` + `mock-screens.css` ported; self-hosted Rubik (`./media/rubik-*.woff2`, the SPA's files). The mock screens are laid out at 1em = 10px and scaled to their frames by CSS alone (DESIGN §9.6). Phase 6 adds `_mock-p6.scss` (the five new screens) and `_phase6.scss` (rhythm, the dock, the reveal; §10). ≈ 22.1 KB gzipped. |
| Script | `apps/web/src/site/site.js` → `browser/site.js` | Consent, first-party analytics relay, Core Web Vitals, menu, forms, «نسيت رابط مركزك؟»; Phase 6: the reveal's fallback and the phones' CTA bar (§10). `// @ts-check` (`npx tsc -p apps/web/tsconfig.site.json`). ≈ 8.0 KB gzipped. |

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
| `/robots.txt`, `/sitemap.xml`, `/.well-known/security.txt` | Platform robots (disallow `/admin`, `/signup`, `/download`, `/downloads`, `/app`, `/api`, `/__preview`), the sitemap with `lastmod`, `xhtml:link` alternates and image entries (SEO-A), RFC 9116 with a rolling `Expires`. |
| `/llms.txt`, `/site.webmanifest`, `/<INDEXNOW_KEY>.txt` | SEO-A (§12): the map for AI assistants generated from the published content, the web manifest, the IndexNow key file (on every host, centers too). |
| A `cms_redirects` source | 301 / 302 to its target (rows `isSafeRedirectTo()` rejects are ignored). |
| `…/` | 301 to the path without the trailing slash (query kept). |
| Anything else | 404 with the published `system_404` page (else the built-in one); a render failure is 500 with the `system_500` page. Neither is ever cached. |
| Any other host | The SPA `index.html` bytes as they are (`no-cache`, no CSP header, `X-Robots-Tag: noindex, nofollow`): the Phase 3 fallback. `robots.txt` there is `Disallow: /`, `sitemap.xml` a 404. |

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
  `If-None-Match` gets 304. SEO-A: a stored, indexable HTML 200 (no `X-Robots-Tag`) says
  `public, max-age=0, s-maxage=60, stale-while-revalidate=600` instead (the edge cache, §12).
- **Purges per scope (SEO-A):** a center's purge (`t:<id>`) evicts only that center's entries (production keys start
  `c|t<id>|`: `cache.ts centerKeyPrefix()`), a platform epoch only the platform's (`isPlatformKey()`); development keys
  name the Host header, so there a center's purge drops every center's entries (never the platform's).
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
  (the frame loads on click) — Phase 9b: `frame-src https:` instead on a `/learn/<slug>` page with a free preview from
  another platform (`CspNeeds.embed`; it covers YouTube and the map too); while the media live on Spaces, `img-src` also names the media CDN's origin (§5.1). No inline script: site.js reads three JSON data blocks — `#ecms-site` (SiteClientConfig),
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
- **Consent** (site.js): «قبول الكل / رفض الكل / تخصيص», accept the primary and all three the same size (owner,
  2026-10-25; SAAS-DESIGN §1.6); `ecms_consent=v<ver>.<a><m>.<ts>`, 180 days;
  bumping `consent_texts.version` asks again; the footer link «إعدادات ملفات تعريف الارتباط» reopens the dialog.
  A visitor with no answer for this version who follows a same-origin `/signup` link is asked first: the link is held,
  the banner shows its asking line «قبل المتابعة إلى التسجيل، اختر إعدادات ملفات تعريف الارتباط.» and takes the focus,
  and any choice follows the link (with the session's tags); without JS the link just works.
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
- A new mock screen: its drawing in `site-kit/mocks/screens*.ts` (AR and EN, `--w` / `--h` / `--h-narrow` measured: the
  site-shots gate fails when content outgrows `--h`), its frame and label in `mocks/index.ts` `SCREENS`, its CSS in
  `_mock-screens.scss` / `_mock-p6.scss`, its id in `MOCK_SCREENS` and the `mock` field options (the lead's contract).

## 10. Phase 6: the marketing launch (WP-A, docs/PHASE6-MARKETING-PLAN.md)

**The five new mock screens** (`site-kit/mocks/screens-p6.ts`, `_mock-p6.scss`; ids in `MOCK_SCREENS`). The live app's
own texts (`apps/web/public/i18n/{chat,portal,subscription}`, the template set `packages/shared/src/whatsapp-templates.ts`,
`blocks/center/i18n.ts`), fictitious data only («مركز النور التعليمي», «يوسف أحمد محمود», `alnour.ecms.tadreb.live`); the
WhatsApp messages stay Arabic on the English pages (`lang="ar" dir="rtl"`), as the template set is Arabic.

| id | Frame | What it draws | `--w` × `--h` (phones) |
|---|---|---|---|
| `chat` | browser `/chat` | «محادثات واتساب»: the list (filters, unread counts, the student each number belongs to, the reply-window dot) and the thread (the automatic absence notice read ✓✓, the guardian's reply, a staff answer, «نافذة الرد مفتوحة حتى …», the composer) | 100 × 51.3 (52: the thread only) |
| `wa-status` | phone + card | the guardian's WhatsApp: the absence template from the center's business name and the reply; beside it a card of the same message as ECMS Pro records it: «تم الإرسال / تم التسليم / تمت القراءة» | 28 (phone ratio); card 25 × 16.6 |
| `center-site` | browser (the center's host) | the center's own site in the «classic» theme (navy and gold): header, hero, courses, contact strip | 100 × 55.3 AR / 56.2 EN (52 × 71) |
| `portal` | phone + card | the portal's overview: the student, the sections, the attendance rate, the last marks, the dues, the next session; beside it the sign-in code sent on WhatsApp | 28 (phone ratio); card 25 × 18.8 |
| `subscription` | browser `/subscription` | «اشتراك المركز» active, the renewal invoice (EGP 1,140, VAT included), «الدفع الآن», the four Fawry methods | 100 × 46 AR / 43 EN (52 × 74.6 / 71.6) |

A phone with a card (`.mock-fig.has-aside`): on wide frames the card stands beside the phone on its start side and
overlaps only its edge; below 640px it goes under the phone, over its empty foot, so the phone keeps a legible size (the
gate: no mock text rendered below 6px at 360–430, Chromium and WebKit). The hero stage (`hero` split + `pos`) gains the
guardian's reply arriving in «محادثات واتساب» under the read marks message (`STAGE_INBOX`, `.stage-inbox`).

**The badge.** `badge` (optional `L`, ≤ 24) on feature-grid / feature-bento / feature-rows items and product-tour tabs:
`context.ts badgePill()` → `<span class="tag tag-new">` after the title (or the tab's label); absent or empty in a
language = no pill; a «قريبًا» tile keeps its neutral tag and never shows the red pill. Red on ink (the tour's tabs).

**The sales contact** (`cms_globals.contact`: `whatsapp`, `phones[0]`; `url.ts phoneDigits()` / `phoneDisplay()`):
- **The dock** (`layout.ts dock()`): one `<aside class="dock" aria-label="تواصل سريع">` after the footer with the floating
  «تواصل عبر واتساب» (wider than 640px) and, on phones, the CTA bar (the nav's trial CTA — the demo when signup is off —
  + WhatsApp). Only on the page types that sell (`home, features, feature, pricing, about, landing, page, blog,
  blog-tag, blog-post`), never on a page with a form (`ctx.forms`), never in the preview, and only the WhatsApp parts
  when the global is set. Plain links: `https://wa.me/<digits>?text=<the prefilled greeting, AR / EN>`, `rel=noopener`,
  `target=_blank`; no script, no tracking, no new origin (the CSP is unchanged). CSS hides it while the cookie banner
  shows (`body:has([data-consent-banner]:not([hidden]))`) and in print; the footer's bottom row keeps clear of it.
  site.js keeps the CTA bar down while the hero's own buttons are on screen (without JS it is simply there).
- **The lead forms' aside**: WhatsApp first, then the phone (`tel:+…`), as cards; the WhatsApp falls back to
  `platform_settings.brand.salesWhatsApp` when the global is empty.
- **The footer**: the phone and the WhatsApp under the about text, when set.

**Rhythm and layouts** (`_phase6.scss`): soft light on the hero (behind the stage) and the ink bands, a red glow on the
CTA band; every framed screen in feature rows stands on a lit panel with the dotted canvas; an even alternate row swaps
its columns with its picture (the screen keeps the wide column), phones take a 5 / 7 split; rows without any picture
(`rows-text`, a feature page's details) are cards, two to a row, each title led by the red chevron; a bento tile without
a picture (`tile-plain`) leads with its icon and keeps a large tone-on-tone copy of it in its corner, a badged one
(`is-new`) a soft red wash and ring, and on phones it is one compact row; one plan on /pricing is a wide card (the price
and the CTA on the start side, what is included on the end side); a feature page's hero screen sits on the dotted canvas.

**Motion** (only under `prefers-reduced-motion: no-preference`): the hero's story at load (the scan, the check-in toast,
the printed receipt, then the reply card at 2.6 s); on scroll the screens (`.mock-fig.reveal`) rise and fade in — CSS
scroll-driven (`animation-timeline: view()`) where supported, no script; elsewhere site.js's IntersectionObserver adds
`.rv` only to what is still below the fold and lifts it on approach. Text never fades (transform only), nothing visible
ever disappears, and without JS everything is there.

**Measured** (2026-10-17, local front door, the CMS seed plus the Phase 6 pieces; Lighthouse 13.5.0 mobile, 3 runs,
medians): `/` and `/en` 99 / 100 / 100 / 100 (LCP 1.73 s, CLS 0, TBT 100 ms), `/pricing` and `/en/pricing`
100 / 100 / 100 / 100, `/features/portal` 99, `/features/attendance` 99, `/en/features/portal` 100 (a11y, BP, SEO 100);
HTML 21.5 KB (home) / 8.7 KB (pricing) gzipped; CSS 22.1 KB (+4.8 KB), JS 8.0 KB (+0.3 KB) gzipped. axe 4.12: 0
violations of any impact on the 44 runs of `npm run qa:axe` and with the dock showing (`/`, `/pricing`, two feature
pages, `/en`, `/en/pricing`, `/blog` at 390 and 1440). `scripts/site-shots.mjs --js` passes on 13 pages (Chromium 360 /
390 / 768 / 1101 / 1440 with every tour tab, WebKit 375 / 390 / 430 / 768).

## 11. Phase 7: the media platform (P7-C, docs/PHASE7-PLAN.md §C)

Real screenshots, self-hosted product videos and Markdown figures; the ad landing pages' layout; the SEO additions. The
contract is docs/CONTRACTS.md «Phase 7 — P7-C».

**The library holds MP4 videos** (`cms_media.kind` video, platform migration 0010_media). A video is one checked file —
`core/media/video.ts checkMediaVideo`: an ISO-BMFF MP4 with `ftyp` first and its `moov` before the first `mdat`, exactly
one H.264 track (baseline / main / high, level ≤ 4.2, ≤ 1920 px), at most one AAC track, every chunk inside the file,
≤ 120 s and ≤ 10 MB, its metadata (`udta` / `meta` / unknown boxes, creation times, handler and encoder names) blanked
into same-size `free` boxes — stored as `/files/p/<aa>/<sha>-<w>.mp4` with its duration and its poster (an image item,
counted as a use of that image). Caddy serves it as `video/mp4` with byte ranges, immutable, like every file
(`files.caddy`); on Spaces the CDN does.

**Frames** (`frame` none / browser / phone, `framePath` the browser bar's path after `alnour.ecms.tadreb.live`): an
image block, a feature row, a tour tab or a bento tile shows a real screenshot in the mock screens' own device
(`mocks/index.ts deviceFrame()`, class `is-shot`: the picture fills the screen at its own aspect, nothing em-scaled).
The mock screen, when one is chosen, still wins.

**Videos** (`context.ts videoEl()`):

```html
<div class="vid vid-loop has-still" data-video>
  <img class="vid-still" src srcset sizes width height alt="" loading="lazy" decoding="async">   <!-- a loop's still -->
  <video muted playsinline preload="none" width height controls data-play="loop" disableremoteplayback aria-label="…">
    <source src="/files/p/…-1280.mp4" type='video/mp4; codecs="avc1.64001F"'></video>
  <button type="button" class="vid-toggle" hidden aria-label="إيقاف المقطع مؤقتًا" data-play-label data-pause-label>…</button>
</div>
```

- **Click-to-play** (`video` block, `source: 'file'`, `playback: 'click'`): the native player with its `poster`; nothing
  is fetched before play but the poster; a `VideoObject` JSON-LD (name = title, description = alt, the poster, the MP4,
  the duration, the page's publish time) and a video sitemap entry.
- **Loop** (`playback: 'loop'`, every item `clip`): ≤ 20 s and silent (publish refuses otherwise). Its still is a LAZY
  responsive image under the video (the item's `media`, else the video's poster), never a `poster` attribute — browsers
  fetch a poster at once, whole, and on a feature page that cost the LCP. Without JS it is the native click-to-play
  player over that still. site.js (`videoLoops()`, its own function at the end of the file) drops the controls, plays it
  only while ≥ 50% of it is on screen, pauses it off screen and while the tab is hidden, never starts it under
  `prefers-reduced-motion: reduce` or Save-Data, and shows its pause / play toggle (WCAG 2.2.2; the visitor's choice
  wins over the visibility).
- **CSP:** `media-src 'self'` (+ the media CDN's origin) only on a page that plays a file video (`CspNeeds.videoFile`);
  `CspNeeds.youtube` (renamed from `video`) still adds the youtube-nocookie `frame-src` for the facade. Every other page's
  policy is byte for byte Phase 6's. The SPA's CSP (`common.caddy` `@spaCspMedia`, the centers' fail-open copy) names the
  CDN in `media-src` too: the console plays the library's videos.

**Markdown figures** (`richtext.ts`, option `figures`: the rich-text block, blog posts and help articles; the centers'
Markdown is unchanged): an image ALONE in its paragraph is a figure —

```markdown
![كشف الحضور بعد الحفظ](/files/p/ab/<sha>-1280.webp "browser: الكشف بعد الحفظ")
```

→ `<figure class="md-fig shot shot-browser"><div class="device-browser is-shot">…<img src srcset sizes width height
loading=lazy decoding=async alt></div><figcaption>الكشف بعد الحفظ</figcaption></figure>`. The srcset is every variant of
the library image the path names (`blocks/media.ts mediaSetOf`); a title `"phone: …"` frames it in the phone, a plain
title is just the caption. An image inside a line of text stays an inline `<img>`. Only uploaded IMAGE files may be
images (`isAllowedImageSrc` now ends in .png / .jpg / .webp); publish asks every Markdown image for alt text in each
offered language (`md_image_alt_missing`) and for a stored variant of a library image (`md_image_unknown`).

**Landing pages** (kind `landing`, page type `landing`): a bare header (the brand, the language switch, the trial CTA —
no nav, no menu) and a minimal footer (the legal links, «إعدادات ملفات تعريف الارتباط», the copyright). A new landing
page starts noindex (`newPageDoc('landing')`); the sitemap leaves out every noindex page, as before.

**SEO:** `og:locale:alternate` on every page offered in both languages; `BreadcrumbList` on feature pages (الرئيسية ›
المزايا › the page); `Article` on help articles (its image = the article's first figure, `MarkdownResult.firstImage`);
`VideoObject` for click videos; the video sitemap (`video:video` entries, the namespace only when a page has one,
through the CDN when the media live there); the default share image is `seo_defaults.ogImageMediaId` (the seed fills it
from the manifest's `og.default`), a page's own `seo.ogImageMediaId` wins.

**The ecms-site snapshot and the preview** read `kind`, `duration_ms` and `poster_media_id` (store.ts keeps video rows
— an older ecms-site dropped them); the preview also loads every video's poster.

**Measured** (2026-10-17, local front door, the e2e CMS seed with `/features/attendance` given a feature-rows section
right under its hero: a framed 2560-px screenshot (WebP 640 / 1280 / 1920) and a 1280×720 6-s loop clip (787 KB) over its
still, both in browser frames; Lighthouse 13.5.0 mobile, 3 runs, medians, several runs over the afternoon on a machine
shared with three other agents): `/` 96–99 / 100 / 100 / 100 (LCP 1.88–1.90 s, CLS 0); `/features/attendance` 95–99 /
100 / 100 / 100 (LCP 1.82–1.98 s with the lazy still — 2.03 s with a `poster` attribute —, CLS 0, TBT 0–188 ms);
`/en/features/attendance` 95–99 (LCP 1.80–1.95 s, TBT 3–250 ms); `/features/reception` (no media) 99, TBT 100 ms. TBT is
one long task Lighthouse attributes to site.js on EVERY page (≈ 400 ms simulated on reception, ≈ 490 ms with the
shots: the page's first style and layout; rendering the loops without `controls`, or not running `videoLoops()`, did
not change it), so a section of large framed pictures costs ≈ 75 ms of TBT; above the repo's 200 ms budget only in the
English page's noisier runs. HTML 23.6 KB (home) / 8.7 KB gzipped; site.css 22.4 KB (+0.45 KB), site.js 8.4 KB
(+0.4 KB) gzipped. axe 4.14: 0 violations of any impact on the 48 runs of `qa:axe --spa` and
on the feature page with the shots, a page with a loop clip and a page with a click video (AR / EN, 390 / 1440).

## 12. SEO-A: technical SEO and the shared infrastructure (2026-10-29)

The owner-approved SEO plan's package A (platform technical SEO). What the renderer does now, and the helpers the
centers' renderer (SEO-B) calls.

**Indexing rules (one rule for the sitemap, hreflang, the robots line and the server's 200s):**
- A page is offered in a language when it lists it AND it is complete (`pageComplete`); a listed but incomplete language
  renders 200 as `noindex` (meta and `X-Robots-Tag`) without hreflang, and is not in the sitemap.
- A post has a page in a language when it lists it and has its title and body there (`blocks/data.ts postOffered()`):
  the route (server.ts), the listings (`postsFor`), hreflang (both sides checked) and the sitemap use it.
- Listings: the blog index and the help hub are indexed in a language with posts there (else `noindex, follow`); a
  later blog page keeps its own canonical, a numbered title («… (الصفحة 2)») and hreflang only when the other
  language has that page; a help category is indexed (and listed) where it has a name and articles; a tag page is
  always `noindex, follow` and never in the sitemap.
- Indexable pages ask for `max-image-preview:large`; the share image carries `og:image:alt` / `twitter:image:alt` (the
  media's alt text); an English page uses its own share image when its SEO has `ogImageMediaIdEn` (@ecms/shared
  `siteSeoSchema`, optional; `seo.ts ogImageIdFor()`) — the showcase's `og.<name>.en` renders are a follow-up (the
  showcase captures `og.*` shots in `ar-desk` only; the seed would bind `og.<name>.en` when the manifest has it).
- One h1: a hero without a headline in a language still renders the page's title as a `.sr-only` h1.
- The chrome views have SEO titles of their own (`i18n.ts blogSeo*`, `helpSeo*`, `signinSeo*`, `findSeoDescription`),
  equal to `docs/design/copy/seo.md`'s rows (`test/site/seo-chrome.spec.ts`; `/signup`'s row is the app's own
  `docTitle` / `docDescription`).
- The publish check counts the `<title>` as it renders: the SEO title (else the page's / post's own title) plus
  « | <product>» (platform_settings.brand) ≤ 60 (`publish-check.ts seoIssues`).
- A post's `updated_at` (its `dateModified`, its sitemap `lastmod`) moves only when its LIVE content changes: a first
  publish, a new body published, a live field the site shows saved — never a draft body, a save that changes nothing,
  a re-publish of the same text or a schedule (`posts.service.ts`).

**Structured data** (`jsonld.ts`; shapes pinned by `test/site/jsonld-shape.spec.ts` over the real seed): Organization,
WebSite and SoftwareApplication (now with `@id`) on the home page; SoftwareApplication + BreadcrumbList on pricing;
BreadcrumbList on feature pages, which also SHOW the trail (`.crumbs-bar` above the hero); CollectionPage + ItemList on
the features hub (its `/features/<slug>` links), the blog index (its posts), the help hub (its categories) and a help
category (its articles, plus a BreadcrumbList); AboutPage / ContactPage; BlogPosting / Article with their
BreadcrumbList. `Organization.sameAs` is the published `social` global's https URLs: the seed's Facebook page
(https://www.facebook.com/441909706357219, the ads Page «tadreb.live», owner 2026-10-29) and any profile the owner adds
there; each also shows in the footer's «حساباتنا» list.

**New channels:**
- **`/llms.txt`** (`site-kit/llms.ts`): the home page's SEO title and description per language, then «Features ·
  المزايا» (the features hub and every indexable feature page: title, SEO description, both URLs), «Pricing · الأسعار»
  (the pricing page and the public plans with their active prices, VAT included), «Help center · مركز المساعدة» (each
  category and its articles), «Optional» (blog posts, contact, demo, about). Generated from the snapshot, never
  hand-written; cached per epoch like the sitemap.
- **Image sitemap:** `image:image` for each URL's pictures (≤ 20): a page's section images (never a video's file or
  clip), a post's cover and its Markdown figures; the namespace only when there is one.
- **`/site.webmanifest`**: the product name, `theme_color` #F5F4F1, the 192 / 512 marks (versioned), `display: browser`.
- **IndexNow** (`apps/api/src/cms/indexnow.ts`): the key file `/<INDEXNOW_KEY>.txt` is answered by ecms-site on every
  host it answers (`sitemap.ts indexNowKeyFile()`, before the host dispatch); Caddy sends a center host's
  `^/[A-Za-z0-9-]{8,128}\.txt$` to ecms-site (center.caddy `@indexNowKey`, marked so it fails open). The API queues the
  changed URLs after the commit — a CMS page's publish (console, schedule, cms-sync) with its old URLs when it moved, a
  post's — and sends one POST per host after 10 s (≤ 10 000 URLs), retrying a 429 / 5xx / network error after 30 s,
  2 min and 10 min, dropping a 400 / 403 / 422; nothing ever waits for it or fails because of it. cms-sync waits for
  the pings (≤ 20 s) and prints `indexnow: N URL(s) announced`. Off without the key; outside production without
  `INDEXNOW_ENDPOINT`; under the test runner unless a spec points it at a fake (`test/site/indexnow.spec.ts`).

**For the centers' renderer (SEO-B) — call, do not copy:**

| Helper | Where | Use |
|---|---|---|
| `queueIndexNow(urls)` | `apps/api/src/cms/indexnow.ts` | After a center's publish commits: the changed pages' absolute URLs on the center's canonical origin (it groups by host; the key file already answers on every center host). |
| `mediaPreconnect(mediaBase)` | `apps/api/src/site-kit/head.ts` | `preconnect` + `dns-prefetch` to the media CDN in the head. |
| `imagePreload({ src, srcset, sizes })` | `site-kit/head.ts` | The LCP picture's `<link rel=preload as=image imagesrcset imagesizes fetchpriority=high>`. |
| `centerKeyPrefix(tenantId)`, `isPlatformKey(key)` | `apps/api/src/site/cache.ts` | A center's HTML-cache keys must start with `centerKeyPrefix(id)` (production) so its purge evicts only them. |
| `robotsTxt('center', origin)` | `site-kit/sitemap.ts` | `ROBOTS_DISALLOW.center` now also disallows `/download`, `/downloads`, `/app`. |
| `sitemapXml(origin, entries)` | `site-kit/sitemap.ts` | An entry may carry `images` per language (stored `/files/…` paths, ≤ 20 used). |
| `SPA_ROBOTS`, `spaIndexResponse()` | `apps/api/src/site/assets.ts` | The SPA fallback answers `X-Robots-Tag: noindex, nofollow` (as Caddy's SPA answers). |

**Speed:**
- `site.css` is split: the mock screens' rules (the mock UI kit, `_mock-screens`, `_mock-p6`) are `site-mocks.css`
  (`apps/web/src/site/site-mocks.scss`, its own Angular entry), linked right after `site.css` only on a page whose body
  holds a mock screen (`head.ts usesMockScreens()`; the preview links `/site-mocks.css` when it needs it). site.css
  116 → 72 KB raw (22.3 → 14.3 KB gzipped); the same HTML rendered with the old stylesheet and with the pair was compared
  screen by screen (12 pages × 390 / 1440 px): identical but for the feature pages' new breadcrumb bar.
- Both Rubik subsets are preloaded on an Arabic page (its spaces and digits are in the Latin file: without it they
  reflowed when it landed — the 0.127 CLS of `/pricing` at desktop width).
- The brand icons are versioned (`/favicon.ico?v=<sha8>`, `/brand/*.png?v=…`; Caddy serves `?v=` immutable).
- A click-to-play video's still is the lazy, responsive `<img class="vid-still">` under the player (no `poster`).
- site.js runs only the consent banner, the menu, the forms and the CTA bar's observer before the first frames; the
  vitals sample, the reveal and the video loops wait for an idle moment. (Profiled: the long task Lighthouse lists is
  the document's first style and layout, not script — ≈ 30 ms of script evaluation at 4× CPU.)
- `content-visibility: auto` also on what follows a post or an article and on the footer.

**The edge cache** (the owner's decision; Cloudflare's Cache Rule, docs/OPS.md §4.9): a stored, indexable platform
HTML 200 says `public, max-age=0, s-maxage=60, stale-while-revalidate=600` (`server.ts edgeCacheable()`); every other
answer keeps `public, max-age=0, must-revalidate` (noindex pages, robots / sitemap / llms) or `no-store` (anything that
depends on the query: a lead form's page with campaign keys, `?sent=`, `/help?q=`, `/signin?center=`; 404 / 500; the
preview). The proof that platform HTML never varies by a cookie or a request header is `test/site/edge-cache.spec.ts`:
site-kit reads no request at all; server.ts reads only Host (the origin is fixed in production), If-None-Match,
X-Forwarded-For (the limits of two never-stored answers) and the purge's key; every page of the real seed is byte for
byte the same for two very different visitors (cookies, language, agent, address, referrer). Consent lives in the
browser (site.js), the lead forms' time trap is fetched by site.js, the find view is driven by site.js. The pages'
only other input is the clock: the copyright year and the announcement's start / end show up to ~11 minutes late
(the HTML cache's 10-minute TTL plus the edge's minute) — as they already did with the HTML cache alone. A center
host is not behind Cloudflare and keeps its headers.

**Measured** (2026-10-29, the local front door with the e2e CMS seed and the showcase media; Lighthouse 13.5.0, median of
3, the same machine before and after; `scripts/test/lighthouse.mjs` gained `--desktop`, Lighthouse's desktop preset).
Performance, LCP, CLS, before → after (accessibility, best practices and SEO 100 everywhere, before and after):

| Page | Mobile perf | Mobile LCP ms | Mobile CLS | Desktop perf | Desktop LCP ms | Desktop CLS |
|---|---|---|---|---|---|---|
| `/` | 99 → 100 | 1955 → 1803 | 0.001 → 0 | 100 → 100 | 482 → 431 | 0.001 → 0.001 |
| `/pricing` | 99 → 99 | 1877 → 1802 | 0 → 0 | **96 → 100** | 423 → 403 | **0.127 → 0** |
| `/features/attendance` | 99 → 100 | 1728 → 1652 | 0 → 0 | 100 → 100 | 429 → 402 | 0 → 0 |
| `/blog/attendance-with-qr-cards` | 99 → 100 | **2028 → 1802** | 0.004 → 0 | 100 → 100 | 403 → 382 | 0 → 0 |
| `/help/attendance/take-attendance` | 99 → 100 | **2178 → 1803** | 0 → 0 | 100 → 100 | 464 → 422 | 0 → 0 |

The budgets (§8) failed three times before (two mobile LCPs over 2.0 s, the desktop CLS) and pass everywhere after.
Re-measured after the merge with main df60b7e5 (books content, the pricing icons, the guided tours, the Facebook link in
the footer): the five pages within ±23 ms of the table, and the new `/features/books` (mobile 100, LCP 1727 ms; desktop
100, 382 ms) and `/help/getting-started/guided-tours` (mobile 100, 1802 ms; desktop 100, 462 ms), CLS 0, every budget met.
site.css 22.3 → 14.3 KB gzipped (site-mocks.css ≈ 8 KB, only on pages with a mock screen); site.js 10.3 KB; TBT ≤ 22 ms.
A phone's LCP on a first visit is the consent banner's text (shown by site.js), so it follows how soon the stylesheet
and the script arrive.
