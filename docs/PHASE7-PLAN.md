# ECMS Pro Phase 7: rich marketing site, how-to help, ad campaigns and SEO

> Approved by the owner on 2026-10-17. Production = 1d2fa1c (Phase 6 live).
>
> This file is the file-level design every Phase 7 work package builds against. The summary sits in the owner's
> approved plan. Where this file and the code disagree, verify against the code and record the decision in
> `docs/CONTRACTS.md` «Phase 7».

## Owner decisions (binding)

**Tracking and the console**
- The platform console moves from `ecms.tadreb.live/admin` to its own host, **`admin.ecms.tadreb.live`**.
- After that move, and only after cookie consent, only on marketing pages, the site loads:
  - the **Meta Pixel**;
  - the **Google tag**: GA4 plus Google Ads, with Consent Mode v2 in "basic" mode (nothing loads before consent);
  - the **TikTok Pixel**.
- The server relay sends the same events, deduplicated by event_id.
- Pixels also run on pages with forms (`/demo`, `/contact`, the ad landing pages), with these safeguards:
  - automatic and advanced matching are off;
  - hashed PII is sent server-side only.

**Video and media**
- Videos are **self-hosted on our Spaces CDN**, with Arabic captions. The site's product loops stay silent. **Owner, 2026-10-24 (Phase 11):** the ad videos and the ~3-minute tour carry licensed background music (a free-licence library, commercial use without credit, the licence record beside the kit: docs/CAMPAIGNS.md §3.1, docs/PHASE11-PLAN.md) — this replaces the earlier «silent» rule; the site's tour plays its music only after a click on play.
- The ad cuts are delivered to the owner as MP4 files.

**Language and budget**
- Keyword lists may target colloquial searches («سنتر», «سناتر»). Every visible text (site, ads) stays Egyptian MSA (`docs/ARABIC-STYLE.md`).
- Ad budget: **under 15,000 EGP a month**. Start lean: Meta and Google Search first, TikTok as a small test.

**Standing rules**
- No testimonials, logos or customer counts.
- Every claim must be true to the code.
- Screenshots use fictitious data only: «مركز النور التعليمي», slug `alnour`, phones `0100000xxxx`.
- Every deploy goes through `scripts/deploy.sh` with a backup first. Never build on the VPS.
- Content ships through `cms-sync`, which touches untouched items only.

**Defaults the lead chose** (changeable)
- Purchase value is **net of VAT**.
- The first paid invoice sends Subscribe and Purchase; a renewal sends Purchase.
- A wa.me click counts as a secondary «Contact» event.
- The staff link is removed from `/signin`.
- 4 landing pages, each with an inline demo form, the trial CTA and WhatsApp.

## 0. Facts that shape the design (verified in the code)

1. **`alnour` is reserved.** It is in `RESERVED_SLUGS` (`packages/shared/src/api.ts`, "the example center of the public site"), and `platform/validation.ts` refuses it. The showcase therefore needs a dev-only exception `DEV_ALLOW_RESERVED_SLUGS=alnour`, honoured only when `NODE_ENV=development`.
2. **Purchase can never fire in a browser.** The payer returns to `https://<slug>.ecms.tadreb.live/admin/subscription?inv=` (`commerce/billing/issuer.ts`), which is a center host. Center hosts never load third-party scripts.
3. **Signup completion cannot fire in a browser either.** It happens inside the `/signup` SPA, which holds the signup token, the OTP flow and the handoff URL (a login token for the new center) in memory (`signup.store.ts`). No tag may ever run in that document.
4. **Today's content says there is no tracking.** These texts must change before tags go on:
   - `cms/seed/content/legal.ts`: «لا يعمل أي برنامج من Google أو Meta على صفحاتنا»;
   - the home trust tile: «سريع ودون أدوات تتبع».
5. **TLS for the admin host.** `admin.ecms.tadreb.live` falls today into the on-demand `https://` block, whose tls-ask refuses it (`tls-ask.controller.ts`). An explicit Caddy site block gets its own ACME certificate, like `www`. DNS already resolves through the `*.ecms` wildcard.
6. **No CORS or CSRF change is needed.** The API has no CORS at all. `assertSameOriginApiCall` (`auth/cookies.ts`) requires `X-ECMS: 1` and Origin == Host on each host. Because `admin.` and the center hosts are same-site with `ecms.`, `SameSite=Strict` gives nothing there: X-ECMS plus the Origin check is the real guard, so it gets explicit tests.
7. **No Odoo change.** The Odoo Return URL Pattern needs none: returns go to center hosts. Odoo's doorbell (`/api/public/billing/odoo-events`) and Meta's WhatsApp webhook (`/api/public/wa/hook/*`) stay public on `ecms.tadreb.live`.
8. **Hard-coded links:**
   - `/signin` has `<a href="/admin/login">` (`site-kit/views.ts`);
   - the editors use `location.origin` as the site origin (`shared/site-editor/site-editor.ts`, `features/admin/content/post-edit.page.ts`, `seo-panel.ts`, `inspector.ts`).
9. **The relay hard-codes Graph `v21.0`** (`commerce/analytics/relay.ts`). `WA_GRAPH_URL` and `WA_GRAPH_VERSION` (v26.0) exist; reuse them, which also lets fake-meta serve the tests. Saving the `analytics` setting already bumps the site epoch (`platform-settings.service.ts`).
10. **Cookie domains.** gtag's default `cookie_domain:'auto'` would put `_ga` on `.tadreb.live`, so force `cookie_domain:'none'`. Verify the Meta and TikTok cookie domains in staging. Meta domain verification is per eTLD+1 (`tadreb.live`), so it needs a DNS TXT record.
11. **Media paths.**
    - Markdown image paths are deterministic. `mediaUsage()` already counts `/files/p/<aa>/<sha>-` in Markdown (`media.service.ts`).
    - A path is named after the item's address: the sha256 of the stripped original.
    - `isAllowedImageSrc` accepts any `/files/...` path; it must be narrowed to images once `.mp4` exists.
12. **Blocks already render `media` when `mock` is null:** rows, tour and bento (`blocks/features.ts`, `tour.ts`). Screenshots therefore only need `frame` and `clip` fields. `browser()` and `phone()` (`mocks/index.ts`) wrap any `SafeHtml`.
13. **Help already has 16 articles** (`content/help.ts`). Enrich them, add about 4 new ones, and duplicate nothing.
14. **Tooling on this machine:**
    - ffmpeg 6.1.1 with libx264, libvpx-vp9, libsvtav1, libass, harfbuzz and fribidi;
    - Playwright 1.63 with `page.clock`;
    - Playwright's bundled Chromium cannot decode H.264, so the showcase, compose and video e2e use **`channel:'chrome'`** (`/usr/bin/google-chrome`);
    - `site.js` is about 8.0 KB gzip (budget 15).

## A. The console on its own host

### A.1 Environment (`apps/api/src/config/env.ts`, `deploy/api.env.example`)

**`CONSOLE_HOST`**, optional:
- production: `admin.ecms.tadreb.live`; local door: `admin.ecms.localhost`;
- unset means today's behaviour, and it is the code-level rollback;
- it must differ from `PLATFORM_HOST`;
- under `TENANT_BASE_DOMAIN`, its label must be in `RESERVED_SLUGS`.

**`CONSOLE_ALSO_ON_PLATFORM`**, default false: a transition flag. When set, the marketing host still serves the console API.

**The invariant:** ecms-site emits browser tags only when `CONSOLE_HOST` is set and `CONSOLE_ALSO_ON_PLATFORM` is false.

### A.2 API surfaces

**`core/tenancy/host.ts` `classifyRequest()`** returns `{kind, surface}`, with `surface: 'console' | 'site' | 'both' | null`:
- public paths → null;
- `CONSOLE_HOST` → platform / console;
- `PLATFORM_HOST` → platform / `both` while `CONSOLE_HOST` is unset or the transition flag is on, else `site`;
- anything else → tenant / null.

Plumbing:
- `tenant-context.ts` `ReqCtx.surface`;
- `tenancy.middleware.ts`: the dev `X-Tenant-Slug` guard also excludes `CONSOLE_HOST`.

**`auth/decorators.ts`** gains:
- `SiteApi()`: `ROUTE_KIND='site'`, for the marketing endpoints;
- `SiteSafe()`: the `'ecms:site-safe'` metadata, which allows an `@AnyHost()` route on the site surface.

**`auth/guards/route-kind.guard.ts` matrix** (a mismatch is a plain 404):

| Route | tenant | console | site | both |
|---|---|---|---|---|
| default | ✓ | 404 | 404 | 404 |
| `@PlatformApi` | 404 | ✓ | 404 | ✓ |
| `@SiteApi` | 404 | 404 | ✓ | ✓ |
| `@AnyHost` | ✓ | ✓ | only with `@SiteSafe` | ✓ |

Where the new decorators go:
- `@SiteApi`: `SignupController`, `PublicLeadsController`, `PublicPlansController`, `FindCenterController`;
- `@SiteSafe`: `BootController.boot`, `FormTokenController`, `PreviewController` (transition only), health, and the new CSP report endpoint.

**Other changes:**
- `jwt-auth.guard.ts`: kind `platform` with surface `site` → 401.
- `boot.controller.ts`: `BootResponse` gains `surface`, `siteOrigin` and `consoleOrigin`.
- `tls-ask.controller.ts` says yes for `CONSOLE_HOST`.
- `platform/startup-checks.ts` warns when `CONSOLE_HOST`'s label is a live center slug.
- `site-preview/preview.service.ts` builds share links on the console origin; the canonical `origin` stays the marketing origin.
- `cli/platform-admin.ts revoke-sessions [--before <ISO>]` over `platform_sessions`.

**The refresh cookie.** `__Host-ecms_rt` keeps its name. It is host-only, so on the console host it is scoped to `admin.`. The old cookie on `ecms.` is:
- cleared by Caddy on the 308s: `Set-Cookie: __Host-ecms_rt=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict`;
- made useless by `revoke-sessions --before <switch time>`.

### A.3 SPA (`apps/web`)

The release is "admin-base-capable" (`core/context/app-base.ts`), so the same build runs at `/` and under `/admin`, and the console runs at the root of the console host.

- `core/context/app-context.ts`: `surface()`, `siteOrigin()`, `consoleOrigin()` from boot. `isConsole = isPlatform && surface !== 'site'`.
- `core/context/host-guards.ts`:
  - `platformHostOnly` means `isConsole`;
  - `signupHostGuard`: on the console host, a full `location.assign(siteOrigin + '/signup')`;
  - new `consoleOnly`: on the site surface, every authenticated route does a full redirect to `consoleOrigin + path`.
- `app.config.ts`: on surface `site`, skip `auth.tryRestore()`; `/download` becomes session-free.
- The editors (`site-editor.ts`, `post-edit.page.ts`, `seo-panel.ts`, `inspector.ts`) use `AppContext.siteOrigin()` instead of `location.origin`.

### A.4 Caddy

**`deploy/caddy/platform.caddy`**

`(platform_console)`, 6 args:
- `vars ecms_surface console` (a deploy-floor marker);
- `import common`, `api {args[0]}`, `preview {args[0]}`, `files {args[3]}`, `robots_disallow`;
- `header X-Robots-Tag "noindex, nofollow"`;
- `header Cross-Origin-Opener-Policy "same-origin"`;
- `/admin` and `/admin/*` 308 to the stripped path (old bookmarks);
- `import spa {args[2]}`.

`(platform_marketing)`, 7 args, the 7th being the console origin. It is `platform_site` minus `/admin*` and `/subscription`, plus:
- 308 redirects:
  - `/admin` → `{args[6]}/`;
  - `/admin/*` (`uri strip_prefix /admin`) → `{args[6]}{uri}`;
  - `LEGACY_CONSOLE_PATHS` → `{args[6]}{uri}`;

  each also clearing the `__Host-ecms_rt` cookie.
- **API allowlist:** only `/api/public/*` and the exact path `/api/boot` reach the API; every other `/api/*` gets a 404 at Caddy.
- `Cross-Origin-Opener-Policy: same-origin` on `/signup*`.
- `@swScript header Service-Worker script` → 403.
- SPA paths are limited to `MARKETING_SPA_PATHS` (`/signup`, `/signup/*`, `/download`, `/downloads`).
- `/__preview/*` stays for one release (links last 24 h), then is dropped.

**`deploy/Caddyfile`:**

```
(prod_marketing) {
	import platform_marketing 127.0.0.1:3000 127.0.0.1:3001 /srv/ecms/current/web /var/lib/ecms/files /srv/ecms/downloads /etc/caddy/caddy/static https://admin.ecms.tadreb.live
}
ecms.tadreb.live { import site_internal; import prod_marketing; import access_log }
admin.ecms.tadreb.live { import site_internal; import prod platform_console; import access_log }
```

Video support (owned by the media WP; coordinate the edits):
- `files.caddy`: the media and mediaMiss regexes add `mp4`;
- `common.caddy` and the fail-open copy in `center.caddy`: the SPA CSP gets `media-src 'self' blob: {$ECMS_MEDIA_ORIGIN}`.

**Local door** (`deploy/local-caddy/Caddyfile` and `run.sh`):
- an `http://admin.ecms.localhost:{$ECMS_DOOR_PORT}` block;
- `(local_marketing)` with `{$ECMS_CONSOLE_ORIGIN}`;
- `ECMS_PLATFORM` accepts `platform_marketing`, with its default read from `deploy/Caddyfile`;
- `e2e/helpers/stack.sh` sets `CONSOLE_HOST=admin.ecms.localhost`;
- `e2e/helpers/door.ts` gains `DOOR.consoleUrl`;
- the console specs move to it: `admin-console`, `admin-cms`, `platform-totp`, `route-move`, `signup` (approve), `subscription-billing`, `links-regression`.

### A.5 Deploy tooling

- **`release.sh`:** marker `console-host`; its bundle check includes `site-tags.js`.
- **`deploy.sh`:** a new floor. While the live config contains `"ecms_surface":"console"`, refuse a release without `console-host`.
- **`deploy-caddy.sh`, pre-flight** for any set that contains the console block:
  - the live VERSION carries `console-host`;
  - `curl -H 'Host: admin.ecms.tadreb.live' 127.0.0.1:3000/api/boot` answers `surface:"console"`.
- **`deploy-caddy.sh`, probes after reload:**
  - `admin./login` → 200 SPA, noindex;
  - `ecms./admin/login` → 308 to `https://admin.ecms.tadreb.live/login`;
  - `POST ecms./api/auth/refresh` → 404;
  - `ecms./api/platform/health` → 404;
  - `ecms./` → `X-ECMS-Renderer: site`.
- **`scripts/test/caddy.spec.ts`** keeps `paths.ts` in step with `MARKETING_SPA_PATHS`, `MARKETING_API_PATHS` and `CONSOLE_MOVED_PATHS`.

### A.6 What else on `ecms.tadreb.live` is protected, and the residual risk

**`/signup`** (signup token, OTP and handoff URL, all in memory):
- no tags: the SPA CSP `script-src 'self'`, and the SPA never loads `site-tags.js`;
- `frame-ancestors 'none'` and `X-Frame-Options: DENY`;
- `Cross-Origin-Opener-Policy: same-origin`;
- an e2e storage audit: no token key ever lands in localStorage or sessionStorage;
- strict validation of what the SPA reads from storage or cookies (`ecms.prefs`, `ecms_utm`, `ecms_ft`, consent).

**`/api/public/*`:** rate limits, time traps and the DB-counted caps, as today.

**Forms on tag pages:**
- Meta `autoConfig:false`;
- automatic advanced matching off in Meta and TikTok (owner checklist);
- GA4 enhanced-measurement form interactions off;
- hashed PII server-side only.

**`/__preview/*`:** the opaque sandbox CSP. `cfg.preview` never loads tags, and preview moves to the console host.

**Service workers:** there is no same-origin JS echo endpoint, and Caddy answers 403 to `Service-Worker: script` requests.

**Cookies:** no auth cookie remains on `ecms.`. The `__Host-` cookies on `admin.` and the centers cannot be tossed from the parent domain.

**Tag-page headers** (set in site-kit `api.ts`):
- the per-vendor CSP;
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`;
- `report-uri /api/public/csp-report`;
- `Content-Security-Policy-Report-Only: require-trusted-types-for 'script'`.

**SRI:** on our own `site.js` and `site-tags.js` (`assets.ts` already hashes them). It is not feasible for vendor scripts.

**Residual risk.** A compromised vendor script on a tag page, after consent:
- can read and alter that page, including typed form input;
- can call `/api/public/*` as the visitor;
- can set `.ecms.tadreb.live` cookies;
- can fingerprint the visitor;
- **can never reach console or center tokens, and cannot script `/signup`, the SPA, the console or a center.**

**Containment:**
- the per-vendor switches plus the master `browserTags` switch (an epoch bump, effective in 15 s or less);
- the per-vendor CSP;
- CSP violation counts in `/admin/health`;
- consent is required.

## B. Tracking

### B.1 Settings (`packages/shared/src/platform-settings.ts`)

zod defaults keep the stored row valid without a migration.

```ts
export const AnalyticsSettingsSchema = z.object({
  ga4Id: z.string().regex(/^G-[A-Z0-9]{4,20}$/).nullable(),
  pixelId: z.string().regex(/^\d{5,20}$/).nullable(),
  ga4Enabled: z.boolean(), metaEnabled: z.boolean(),
  tiktokPixelId: z.string().regex(/^[A-Z0-9]{20}$/).nullable().default(null),
  tiktokEnabled: z.boolean().default(false),
  gadsId: z.string().regex(/^AW-\d{6,12}$/).nullable().default(null),
  gadsEnabled: z.boolean().default(false),
  browserTags: z.boolean().default(false),          // master switch for ALL third-party JS
  testCodes: z.object({ meta: z.string().regex(/^TEST\d{3,10}$/).nullable(), tiktok: z.string().regex(/^TEST\d{3,10}$/).nullable() })
    .default({ meta: null, tiktok: null }),
});
```

- **Secrets:** `PLATFORM_SECRET_KEYS` and `ADMIN_SETTABLE_SECRET_KEYS` gain `'tiktok.events_token'`. The DB check constraint changes in migration 0011.
- **Env:** `GA4_MP_URL` and `TIKTOK_EVENTS_URL` default to the vendors, must be https in production, and can point at fakes. Meta uses `WA_GRAPH_URL` / `WA_GRAPH_VERSION`.

### B.2 Contract `packages/shared/src/tracking.ts`

| Event | Where | Browser (after consent) | Server | event_id |
|---|---|---|---|---|
| `page_view` | tag pages | gtag page_view (a=1), fbq PageView, ttq.page() (m=1) | Meta PageView (m=1); GA4 MP only when gtag did not load | `pv.<16hex>` (site.js) |
| `view_content` | pricing, features, feature, landing | fbq ViewContent, ttq ViewContent | Meta and TikTok ViewContent | `vc.<16hex>` |
| `contact` | wa.me clicks | fbq Contact, ttq Contact, gtag `whatsapp_click` | Meta and TikTok Contact; GA4 MP only without gtag | `ct.<16hex>` |
| `generate_lead` | lead submitted | fbq Lead, ttq SubmitForm, with the returned id | GA4 generate_lead (MP), Meta Lead, TikTok SubmitForm, with hashed ph/em | `ld.<b64url22>` from `POST leads` |
| `sign_up` | signup `complete` accepted (instant and assisted) | — | GA4 sign_up, Meta and TikTok CompleteRegistration | `su.<hmac>` |
| `trial_start` | `markDone` (center active) | — | Meta StartTrial (value 0, EGP), GA4 `trial_start` | `tr.<hmac>` |
| `purchase` | `onInvoicePaid`, only when `environment==='production'` | — | GA4 purchase (`transaction_id`=ref, net value, EGP), Meta Purchase (+ Subscribe on the first paid invoice), TikTok CompletePayment | `pu.<hmac(ref)>`, `sb.<hmac(subId)>` |

**Event ids.** Server ids are an HMAC-SHA256 of `kind:subject`, keyed with HKDF `ecms:tracking-event-id` from `ECMS_SECRET_KEY`, encoded as 16 bytes of base64url. No internal id ever leaves the system.

**Hashing:**
- email: trimmed, lowercased, sha256 hex;
- phone for Meta: E.164 digits without `+`, then sha256;
- phone for TikTok: E.164 with `+`, then sha256;
- `external_id` = sha256(`_ecms_cid`);
- hashed fields are sent only with marketing consent.

**Consent for server events.** It is the signup's consent snapshot, honoured only within 180 days of `signups.created_at`.

**TikTok names:** confirm the current ones (`CompletePayment` versus `Purchase`, `SubmitForm` versus `Lead`). They are one constant in the map.

### B.3 Server (`apps/api/src/commerce/analytics/**`)

**`relay.ts` stays the queue.** New modules:
- `providers/{ga4,meta,tiktok}.ts`;
- `hash.ts`;
- `event-ids.ts`;
- `cookies.ts`: parses `_ga` (the client id), `_ga_<suffix>` in both `GS1.1.<sid>.` and `GS2.1.s<sid>$` (the session id), `_fbp`, `_fbc` and `_ttp`.

**Retries and health:**
- signup and purchase events retry twice in memory (after 30 s and after 5 min);
- per-provider sent/failed counts appear in `/admin/health`.

**Meta CAPI:**
- `user_data` {em, ph, external_id, fbp, fbc, client_user_agent, client_ip_address};
- the IP is taken from live requests only and never stored;
- `test_event_code` comes from `testCodes.meta`.

**TikTok Events API v1.3:**
- body `{event_source:'web', event_source_id: pixel, data:[{event, event_time, event_id, user:{email, phone, external_id, ttp, ttclid, ip, user_agent}, page:{url, referrer}, properties}]}`;
- authenticated with the `Access-Token` header.

**GA4 MP:**
- `client_id` is the `_ga` id when present, otherwise `_ecms_cid`;
- `session_id` and `engagement_time_msec` go in the event params;
- `non_personalized_ads: !marketing`.

**`intake.controller.ts`:**
- `COLLECT_EVENTS = ['page_view','view_content','contact']`. The old `generate_lead` is still accepted for one release, GA4 only.
- The body gains `eventId` (`^(pv|vc|ct)\.[0-9a-f]{16}$`) and `gtag: boolean`.
- The server reads the vendor cookies from the same-origin request.
- New: `POST /api/public/csp-report`, throttled, counts only.

**Leads:**
- `LeadResponse = {ok:true, eventId}`;
- the lead enqueues `generate_lead` with hashed ph/em, using the request's `ecms_consent` cookie;
- `utmFirst` is stored.

**Signup:**
- `start` snapshots `ad_ctx` (the consented cookies and the UA) and `utm_first`;
- `complete` sends `sign_up`;
- `markDone` sends `trial_start`, replacing `analytics.signUp()`.

**Purchase:**
- `commerce/lifecycle/payment-sink.ts onInvoicePaid` → `afterCommit(relay.purchase(f))`;
- only in the production environment, and only for centers that came from a signup;
- exactly once, because `applyPulled` moves `open→paid` once.

**Fakes:**
- `apps/api/test/fakes/fake-ads.ts`: records GA4 MP and TikTok calls; `GET /__events`;
- `fake-meta-graph.ts` gains `POST /vNN.0/<pixel>/events`.

### B.4 Browser (`apps/web/src/site/site.js` + new `site-tags.js`)

`SiteClientConfig.tags` is emitted only when every one of these holds:
- the platform host;
- a `TAG_PAGE_TYPES` page;
- `browserTags` on;
- the A.1 invariant;
- not a preview.

```ts
tags?: { src: string /* /site-tags.js?v= */; ga4?: string; gads?: string; meta?: string; tiktok?: string }
export const TAG_PAGE_TYPES = ['home','features','feature','pricing','about','landing','page','demo','contact','blog','blog-tag','blog-post'] as const; // never help*, legal, signin*, 404/500
```

**`site.js`:**
- page event ids;
- after `load`, when idle and with consent, it injects `site-tags.js` and talks to it through `ecms:consent` / `ecms:event` CustomEvents;
- a wa.me click sends `contact`;
- a lead success sends `generate_lead` with the response's `eventId`;
- withdrawal revokes the vendors, deletes `_ga*`, `_gcl_*`, `_fbp`, `_fbc` and `_ttp` at the host, at `.ecms.tadreb.live` and at `.tadreb.live`, then reloads.

**`site-tags.js`** (an Angular global script, about 2 KB gzip; the vendor bootstraps are first-party code, with no inline script):
- **gtag:** consent default denied with `wait_for_update`, then `consent update` (a → analytics_storage; m → ad_storage, ad_user_data, ad_personalization), then `config(ga4, {cookie_domain:'none', cookie_expires:15552000, allow_google_signals:m, page_location: <allowlisted keys>})`. The Google Ads config only when m=1 and gadsEnabled.
- **Meta:** `fbq('consent', grant|revoke)`, `set autoConfig false`, init, then track with `{eventID}`.
- **TikTok:** `holdConsent` → `grantConsent` → `load`, then track with `{event_id}`.

**Per-vendor CSP origins** (`site-kit/csp.ts TAG_ORIGINS`, on tag pages and only for enabled vendors):

| Vendor | Directive | Origins |
|---|---|---|
| GA4 | script | `https://*.googletagmanager.com` |
| GA4 | connect | `https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com` |
| GA4 | img | the same hosts |
| Google Ads | script | `https://www.googleadservices.com https://googleads.g.doubleclick.net https://www.google.com` |
| Google Ads | connect | `https://*.g.doubleclick.net https://www.google.com https://www.google.com.eg https://www.googleadservices.com https://pagead2.googlesyndication.com` |
| Google Ads | img | `https://googleads.g.doubleclick.net https://*.g.doubleclick.net https://www.google.com https://www.google.com.eg` |
| Google Ads | frame | `https://td.doubleclick.net https://www.googletagmanager.com` |
| Meta | script | `https://connect.facebook.net` |
| Meta | connect | `https://www.facebook.com https://connect.facebook.net` |
| Meta | img | `https://www.facebook.com` |
| TikTok | script, connect, img | `https://analytics.tiktok.com`; confirm with a report-only run |

**Google Ads:** import the GA4 key events (`generate_lead`, `sign_up`, `purchase`) into Google Ads. Two of the three conversions happen where no tag may run, so the MP events are stitched to the gtag session through the stored `_ga` client and session ids. `gadsId` stays optional, for remarketing and the linker.

### B.5 UTM and click ids

**Shared and server:**
- `SaasUtm` and `TRACKING_QUERY_KEYS` add `ttclid`, `gbraid` and `wbraid`; the cache key and the no-JS hidden fields follow automatically;
- so do `commerce/common/schemas.ts UtmSchema` and `leads.controller fromForm`.

**`site.js`:**
- always writes the landing's tags to sessionStorage `ecms_utm` (`{…, at, landing}`); no consent is needed;
- writes the first touch to localStorage `ecms_ft` only with analytics consent, and removes it on withdrawal;
- decorates `a[href^="/signup"]` and `a[href^="/en/signup"]` with the session keys on click.

**SPA:** `features/signup/signup-context.ts` and `signup.store.ts` read `readUtm(query) ?? readSessionUtm()`; `utmFirst` comes from `ecms_ft` only with analytics consent.

**Console:**
- the `lead` and `signup` models (`packages/shared/src/registry/platform.ts`) gain SQL fields: `channel` (via `ecms_utm_channel(jsonb)` → google/meta/tiktok/other/direct), `utmSource`, `utmMedium`, `utmCampaign`, `utmContent`, `clickIds`, `firstChannel`. All are filterable and groupable, and the export includes them;
- `signup` also gains a read-only `utm`;
- a dashboard card «حسب المصدر — آخر 30 يومًا»: channel × {leads, signups, centers created, paying}, from `PlatformDashboardDto.sources`.

**Consent v2:**
- `consent_texts.version` goes from 1 to 2, with the texts naming Google Analytics, Google Ads, Meta (Facebook/Instagram) and TikTok;
- `site-kit/i18n.ts` defaults to match;
- the cookie and privacy texts are rewritten and go to the lawyer;
- the home trust tile is reworded.

### B.6 Console page (`features/admin/content/consent-analytics.page.ts`)

- Sections for GA4, Google Ads, Meta and TikTok. Each has its id, a switch, the write-only secret status, a test code and a checklist link.
- A red-outlined `browserTags` master switch with a confirm dialog.
- A note that the tags work on the marketing pages only.

## C. Media platform

### C.1 Data (migration **0010_media**, platform, expand-only, NOWAIT preamble)

- `cms_media` gains `kind text NOT NULL DEFAULT 'image'`, `duration_ms int`, `poster_media_id int REFERENCES cms_media(id) ON DELETE SET NULL`.
- The mime check adds `video/mp4`; the source check adds `cms_sync`.
- New coherence checks: `(kind='image') = (mime LIKE 'image/%')`, and a video requires `duration_ms`.
- `cms_sync_state` kind gains `media`.
- Checks are added `NOT VALID`, then validated.

Migration **0011_tracking** (B) is listed under C.1 so every migration is in one place:
- `leads.event_id` (unique) and `leads.utm_first`;
- `signups.utm_first` and `signups.ad_ctx`;
- the `platform_secrets` key check;
- `ecms_utm_channel(jsonb)`.

### C.2 Server

**`core/media/video.ts` (new) `checkMediaVideo(buf)`:**
- walks the ISO-BMFF boxes;
- requires `ftyp`, and `moov` before `mdat`;
- exactly one `avc1`/`avc3` track: baseline, main or high profile, level ≤ 4.2, ≤ 1920 px;
- an optional `mp4a` track;
- ≤ 120 s and ≤ 10 MB;
- `udta`/`meta` boxes become zeroed `free` boxes of the same size, so the sha256 of the result is the item's address.

**`storage.ts`:** `REL_RE` and `MEDIA_EXT` add `mp4`.

**`media.service.ts`:**
- `uploadVideo(parts, meta{alt, posterMediaId})`;
- `importPrepared(p, meta, source, tx)` for cms-sync;
- `mediaUsage` counts posters.

**Endpoint:** `POST api/platform/cms/media/video` (10 MB).

**`cms/publish-check.ts`:**
- a video needs a poster and alt text;
- `loop` needs ≤ 20 s and no audio;
- `click` needs a title;
- Markdown images need alt text in every offered language (`md_image_alt_missing`) and an existing variant (`md_image_unknown`).

### C.3 Renderer (`apps/api/src/site-kit/**`)

**Frames:** `mocks/index.ts` exports `deviceFrame(kind, inner, path)`, reusing `browser()` / `phone()` with an `is-shot` class.

**`context.ts videoEl()`:**

```html
<video muted playsinline preload="none" poster width height controls data-play="loop|click" disableremoteplayback>
  <source type="video/mp4">
</video>
```

- Without JS, it is a native click-to-play.
- `site.js` drops `controls` for loops and plays them only while ≥ 50% visible.
- Loops never autoplay under `prefers-reduced-motion: reduce` or Save-Data; a play button shows instead.

**CSP:** `CspNeeds.youtube` replaces the `video` flag. The new `CspNeeds.videoFile` adds `media-src 'self' <mediaOrigin>` only on pages with a file video.

**`richtext.ts`:** a `![alt](/files/… "caption")` alone in a paragraph becomes:

```html
<figure class="md-fig"><img srcset sizes width height loading=lazy decoding=async alt><figcaption>
```

- A title of `"browser: caption"` or `"phone: caption"` puts the image in a frame.
- The srcset comes from the media item whose variant matches `src`.

**Landing pages:** kind `landing` gets a bare header (brand, CTA, language) and a minimal footer (legal links, cookie settings). New landing pages default to noindex, and the sitemap skips noindex pages.

**SEO:**
- `og:locale:alternate`;
- JSON-LD: `BreadcrumbList` on feature pages, `Article` on help articles (image = the first figure), `VideoObject` for click videos;
- a default OG image (`seo_defaults.ogImageMediaId` = key `og.default`) and per-page OG images;
- a video sitemap;
- Google, Meta and TikTok verification by Cloudflare DNS TXT. Add a meta name to `VERIFICATION_META_NAMES` only if TikTok requires one.

**`/signin`:** the staff link is removed.

### C.4 Block fields (all with `.default()`)

- `image`: `frame: 'none'|'browser'|'phone'` (default `none`), `framePath` (`^(\/[A-Za-z0-9/_-]{0,79})?$`, default '').
- `video`: `source: 'youtube'|'file'` (default `youtube`), `file: mediaRef|null`, `playback: 'click'|'loop'` (default `click`), `frame`, `framePath`.
- `feature-rows` items, `product-tour` tabs, `feature-bento` items: `frame`, `framePath`, `clip: mediaRef|null`. The `clip` is a loop video; `media` is its still and the no-JS fallback.
- `BlockField.mediaKind?: 'image'|'video'` for the picker.

### C.5 cms-sync media step

**Binaries stay out of git.** Each generation is about 150–250 MB. The committed **manifest** is the reviewable artifact.

**The manifest** `apps/api/src/cms/seed/media/manifest.ts` is in `dist`, so it ships with the release.

```ts
export interface SeedMediaItem {
  key: string;                       // /^[a-z0-9][a-z0-9.-]{2,80}$/  e.g. 'feat.attendance.sheet.desk.ar'
  kind: 'image' | 'video';
  sha256: string;                    // item address = sha256 of the STRIPPED original (checkMediaImage / checkMediaVideo)
  width: number; height: number; durationMs?: number; posterKey?: string;
  alt: { ar: string; en: string };
  files: { field: 'original' | 'w640' | 'w1280' | 'w1920' | 'og' | 'video'; file: string /* <fileSha>.<ext> */; sha256: string; bytes: number }[];
  capture: { shot: string; view: 'ar-desk' | 'en-desk' | 'ar-phone' | 'en-phone'; commit: string; anchor: string };
}
```

**`scripts/media-ship.sh`:**
- rsyncs the manifest's files to `root@VPS:/var/lib/ecms/seed-media/` (`--checksum`, owner `ecms`, 0750);
- `--prune` keeps the current and previous manifests' files.

**`cli/cms-sync.ts`:**
- options `--media-dir` (default `CMS_SEED_MEDIA_DIR`, else `/var/lib/ecms/seed-media`) and `--only media`;
- order: media → category → page → post → global.

Media actions: `create | revive | update (alt; untouched by fingerprint, cms_sync_state kind 'media') | unchanged | skipped (alt edited) | missing`.

**Dry run:**
- verifies each file's sha256;
- runs `prepareUpload()` / the video checks, with no writes;
- predicts pending ids;
- exits 1 on any problem.

**Apply:**
1. `writeMediaFiles()` before the transaction, for creates and revives. It is idempotent and content-addressed, so an orphan left after a rollback is harmless.
2. Inside the one transaction: `importPrepared(…, 'cms_sync', tx)`, then resolve the docs, then the pages, posts and globals.

**Seed references:**
- `SeedPage.doc` becomes `SitePageDoc | ((m: SeedMedia) => SitePageDoc)`. `m.ref(key, alt?)` returns `{mediaId}`, or null, in which case the block keeps its mock or omits the image.
- Markdown `![alt](media:<key> "browser: caption")` resolves without the DB to `/files/p/<aa>/<sha>-<w>.webp`: the widest variant ≤ 1280, or `-640` / the original for phone shots.
- An unknown key drops the line with a warning; under `--apply` it is an error unless `--allow-missing-media`.
- `cms/seed/seed.ts` (fresh DB) runs the media step only when `CMS_SEED_MEDIA_DIR` is set.

## D. Showcase capture pipeline (dev only, never shipped)

**`scripts/showcase/stack.sh`.** An isolated stack:
- its own worktree and ports;
- `E2E_PLATFORM_DB=ecms_platform_showcase`;
- the front door with the console host;
- the fakes: Odoo with billing, Meta Graph, LMS (`apps/api/test/lms/fake-lms-server.ts`) and fake-ads;
- the API runs with `DEV_ALLOW_RESERVED_SLUGS=alnour`.

**`scripts/showcase/seed.ts`.** Deterministic, HTTP only:
- reuses `e2e/helpers/door.ts` (`Api`, `setPlatformSetting`, `provisionCenter`), `center-site.ts buildCenterSite()`, the whatsapp-qa `connectAndFill()` and the portal `issueLink`;
- mulberry32 with seed 7; fixed name lists in `data/names.ts`; phones `0100000xxxx`; `--anchor YYYY-MM-DD`, with the data built backward from it.

The data:
- **People:** owner, secretary and teachers.
- **Groups:** grades, subjects, and 6–8 groups with schedules.
- **Students:** 60, with guardians.
- **Attendance:** 8 weeks of sessions with lesson numbers. It includes late and excused cases, and «حضر في مجموعة أخرى».
- **Marks:** recitation and homework.
- **Payments:** monthly dues, with some months overdue, and one refund.
- **Exams:** 2 published per group.
- **WhatsApp:** reminders sent through the fake Meta with `__status` ticks, and chats from `__inbound`.
- **Portal:** turned on, notice accepted, links issued.
- **Website:** the center's site published.
- **Subscription:** active, via a fake-Odoo paid invoice.
- **Other:** an LMS mapping, a kiosk account and printed cards.

**`e2e/showcase/showcase.config.ts`:**
- `channel:'chrome'`, 1 worker, Cairo timezone;
- projects `ar-desk` / `en-desk` (1440×900, DPR 2) and `ar-phone` / `en-phone` (390×844, DPR 3, touch).

**`e2e/showcase/shots.ts`** is the contract with the content WP. Each shot has: `key`, role, path, prepare, crop (selector / viewport / full), highlights (a red ring with a step number), hide, views and a bilingual `alt`.

**`shots.spec.ts`:**
- `page.clock.setFixedTime(anchor 10:30)`;
- reduced motion; toasts hidden;
- `settle()` from `scripts/dev/screens.mjs`;
- `lib/present.ts` rewrites `alnour.ecms.localhost:<port>` → `alnour.ecms.tadreb.live`;
- receipt QR codes are cropped or re-rendered;
- PNG output.

**`scripts/showcase/prepare.ts`:**
- bundles `image-prepare.ts` with esbuild and runs `prepareMedia()` in Chrome, so the output is identical to the console's;
- writes `<fileSha>.<ext>`;
- computes the item address with the API's `checkMediaImage` / `checkMediaVideo`;
- writes the sorted `manifest.ts`.

**Clips** (`clips.spec.ts`, `lib/screencast.ts`):
- `page.clock.install`;
- CDP `Page.startScreencast` (JPEG q92 at DPR 2);
- `scripts/showcase/encode.ts`: ffmpeg concat with per-frame durations → `libx264 -crf 20 -preset slow -profile:v high -level 4.1 -pix_fmt yuv420p -movflags +faststart -an -map_metadata -1 -fflags +bitexact`;
- 6–12 s loops at 1280 px, plus a poster.

**Ad cuts** are HTML compositions (Rubik, Chrome's HarfBuzz shaping) recorded the same way. libass is a fallback for subtitles.

## E. Content (`apps/api/src/cms/seed/**`, `docs/design/copy/**`)

- **Feature pages (14):** keep the HTML hero mock (LCP). Add `feature-rows` with framed real screenshots, and one `clip` loop where it helps.
- **Help:** add step screenshots (AR and EN shots) to articles 01–16. New articles:
  - 17 «إعداد المجموعات والمواعيد»;
  - 18 «الإشعارات»;
  - 19 «الصفحة الرئيسية ومؤشراتها»;
  - 20 «إعدادات المركز: الهوية والشعار والإيصال».
- **4 landing pages** (noindex, bare layout, inline demo form + trial + WhatsApp):
  - `/p/whatsapp-messages`;
  - `/p/attendance-reception`;
  - `/p/fees-receipts`;
  - `/p/center-website`.
- **OG images:** a default, plus one per feature, per landing page and per help category.
- **4–6 SEO blog posts.**
- **Consent v2 texts and legal drafts** (for the lawyer), and the home trust tile rewritten.
- **Claims mapped to code; MSA; no testimonials or numbers.**

## F. Campaign kit (owner deliverable)

**`scripts/campaign/`:**
- `compose/*.html`:
  - statics at 1080×1080, 1080×1350, 1080×1920, 1200×628 and 1200×1200;
  - video stages: 9:16 at 15 s and 30 s, 1:1 at 15 s, 16:9 at 30 s;
- `render.ts`: PNG through Chrome; MP4 through screencast + ffmpeg (H.264 High, 30 fps);
- `zip.ts` → `.tmp/campaign/ECMS-Pro-campaign-kit-<date>.zip` (not committed).

**`docs/CAMPAIGNS.md` + `docs/campaigns/*.csv`:**

*Copy and targeting*
- **Ad copy**, AR MSA and EN:
  - Meta: primary text, headline, description;
  - Google RSA: 15 headlines of 30 characters, 4 descriptions of 90;
  - TikTok.
- **Google keywords**, AR and EN, including colloquial terms, with negatives (e.g. وظائف، مجاني مدى الحياة، تحميل كراك، مدرسة حكومية).
- **Audiences.**
- **UTM convention:**
  - `utm_source` ∈ facebook/instagram/google/tiktok;
  - `utm_medium` ∈ paid_social/cpc/paid_video;
  - `utm_campaign=p7_<objective>_<audience>_<yyyymm>`;
  - `utm_content=<creative>_<ratio>_v<n>`;
  - `utm_term={keyword}`;
  - each platform's macros.

*Spend and measurement*
- **Structure under 15,000 EGP a month:**
  - Meta lead/traffic + retargeting;
  - Google Search on high-intent keywords;
  - a small TikTok test;
  - the percentage split and the learning-phase rules.
- **Measurement plan per platform:**
  - the event each platform optimizes for;
  - the dedup checks;
  - GA4 DebugView;
  - the Google Ads import;
  - the KPIs from the console's by-source card.
- **Launch checklist** (each platform's accounts, IDs, DNS TXT, test codes, consent v2, `browserTags` on).

## Work packages (agents; exclusive file ownership; worktrees `~/ecms-wt/s-p7*`)

| WP | Branch / worktree / ports | Owns | Depends |
|---|---|---|---|
| **P7-A console host** (A1+A2) | `p7-a-console`, `s-p7a`, 3381/4381/3481/3581/4481 | §A in full: `core/tenancy/**`, `auth/guards/{route-kind,jwt-auth}`, `auth/decorators.ts` (and applying the decorators), `auth/{auth,boot}.controller.ts`, `platform/{tls-ask.controller,startup-checks,validation}.ts` (incl. `DEV_ALLOW_RESERVED_SLUGS`), `site-preview/preview.service.ts`, `cli/platform-admin.ts`, `packages/shared/src/{api.ts (BootResponse),site/paths.ts}`, `deploy/caddy/{platform,common*}.caddy` + `deploy/Caddyfile` + `deploy/local-caddy/*`, `scripts/{deploy,deploy-caddy,release}.sh`, `scripts/test/caddy*.spec.ts`, `e2e/helpers/{stack.sh,door.ts,env.ts,platform.ts}`, the console e2e specs, new `e2e/console-host.spec.ts`; SPA `apps/web/src/app/core/{context,auth}/**`, `app.config.ts`, `app.routes.ts`, the editors' `siteOrigin` swaps; `site-kit/views.ts` (only the `/signin` staff link); `docs/OPS.md` console sections | — |
| **P7-B tracking** (B1+B2+B3) | `p7-b-tracking`, `s-p7b`, 3382/… | §B in full: `packages/shared/src/{tracking.ts,platform-settings.ts,site/dto.ts,commerce.ts,registry/platform.ts,platform-console.ts}`, migration **0011_tracking**, `commerce/analytics/**`, `commerce/leads/**`, `commerce/signup/**`, `commerce/common/{schemas,request}.ts`, `commerce/lifecycle/payment-sink.ts`, `platform/admin-actions/health.ts`, `test/fakes/{fake-ads,fake-meta-graph}.ts`, `apps/web/src/site/{site.js,site-tags.js}`, `apps/web/angular.json` (the global script), `features/signup/{signup-context,signup.store}.ts`, `site-kit/{csp.ts (TAG_ORIGINS),api.ts (tag headers),layout.ts (tags config)}`, `site/{store,assets,main}.ts`, `features/admin/content/consent-analytics.page.ts`, `features/admin/dashboard/**`, `platform/dashboard/**`, e2e `tracking.spec.ts`, `utm.spec.ts`, `docs/PRIVACY.md` rows | — |
| **P7-C media platform** (C1+C2+C3) | `p7-c-media`, `s-p7c`, 3383/… | §C in full: migration **0010_media**, `packages/shared/src/{cms.ts,site/richtext.ts,site/blocks.ts (fields)}`, `core/media/**`, `cms/publish-check.ts`, `cli/cms-sync.ts`, `cms/seed/{seed,index,types}.ts`, `cms/seed/media/{types,resolve,manifest(empty)}.ts`, `scripts/media-ship.sh`, `deploy/caddy/files.caddy` (mp4) + the SPA `media-src` lines in `common.caddy`/`center.caddy` (coordinate with A: a small, separate hunk), the site-kit renderer (`context,richtext,jsonld,seo,sitemap,i18n,page-types`, `blocks/{media,features,tour,hero}`, `mocks/index.ts`, `layout.ts` landing variant; coordinate with B's `layout.ts` tags hunk), `apps/web/src/site/*.scss`, the editor `shared/site-editor/**`, `features/admin/content/{media.page,new-page.dialog,post-edit.page}.ts`, e2e `site-media.spec.ts`, `admin-media-video.spec.ts`, `docs/SITE.md`, `docs/OPS.md` §14 | — |
| **P7-D showcase** | `p7-d-showcase`, `s-p7d`, stack 3390/4390/3490/3590/4490 + fakes 3690–3693 | §D in full: `scripts/showcase/**`, `e2e/showcase/**`, `docs/SHOWCASE.md`; the manifest VALUES once C's types and `checkMediaVideo` land | C for video addresses |
| **P7-E content** | later | §E | D's shots, C's fields |
| **P7-F campaign kit** | later | §F | D, E |
| **P7-Q integration** | `p7-int` | merges, gates, adversarial security review, claims audit, cms-sync rehearsal with media | all |

**Shared-file etiquette:**
- `config/env.ts` and `deploy/api.env.example`: each WP adds its own keys in its own block, and the lead merges.
- Caddy: A owns `platform.caddy` and the Caddyfile; C edits `files.caddy` and only the `media-src` lines.
- `site-kit/layout.ts`: B adds the `tags` config; C adds the landing variant; A only removes the `/signin` link in `views.ts`.
- Record every cross-WP edit in CONTRACTS «Phase 7 — <WP>».

## Production rollout

The backup runs before each code step. Never build on the VPS.

1. **R1: console-capable release.** The code ships with `CONSOLE_HOST` unset, so nothing changes.
2. **R2: the console move.** The owner must be available to sign in again with TOTP.
   1. In `api.env` (backed up first), set `CONSOLE_HOST` and `CONSOLE_ALSO_ON_PLATFORM=true`, then restart.
   2. A Caddy set that only **adds** the admin block. The owner checks sign-in, CMS, media and TOTP on `admin.ecms.tadreb.live`.
   3. The marketing set: 308s, API allowlist, cookie clearing, COOP.
   4. Remove the flag, restart, then run `revoke-sessions --before <step 2>`.

   Each step has its own backup and reverse rollback.
3. **R3: media, renderer and tracking code** (`browserTags` off), plus Caddy mp4 and `media-src`.
4. **R4: content.**
   1. `media-ship.sh`.
   2. `cms-sync --dry-run`, which must equal the local rehearsal.
   3. `--apply`.
   4. A rerun, which must show everything unchanged.

   Consent v2 and the legal texts wait for the lawyer.
5. **R5: tracking on.**
   1. The owner enters the IDs and secrets on the admin host, with test codes.
   2. Publish consent v2.
   3. Turn on `browserTags`.
   4. Verify in Meta and TikTok Test Events, GA4 DebugView and the CSP report counts.
   5. Clear the test codes.
6. **R6:** the owner launches the campaigns with the kit.

## Verification gates

1. **Static and unit.**
   - Typecheck everything; the Arabic lint; `codemod-lucide --check`; the full vitest with 0 failed.
   - New specs:
     - the host / surface / route-kind matrix, with a route-inventory snapshot;
     - relay bodies, hashing, event ids and the consent matrix;
     - production-only Purchase;
     - a `checkMediaVideo` fuzz corpus;
     - the cms-sync media plan: dry run = apply, and a rerun shows everything unchanged;
     - Markdown figures and alt text.
   - csp.ts on non-tag pages stays byte-identical to Phase 6.
2. **Caddy.** `scripts/test/caddy*.spec.ts`, `caddy validate` for both sets, and the deploy floors (`scripts/test/deploy.spec.ts`).
3. **e2e (front door).** Everything existing, plus `console-host`, `tracking` (vendors stubbed), `utm`, `site-media`, `admin-media-video` and `landing`. The core and whatsapp-qa suites stay unchanged.
4. **Security.**
   - Every non-public `/api/*` answers 404 through the marketing origin.
   - CSRF: a request with Origin `ecms.` to the admin refresh endpoint gets 403.
   - The `/signup` Web-Storage audit.
   - COOP severs `window.open`.
   - Service-worker registration is blocked.
   - **No vendor request** on signup, signin, help, legal, the centers, the SPA, the console or preview, even with consent.
   - No raw PII in any outbound body (checked against fake-ads).
   - An independent adversarial review.
5. **Tracking.**
   - One server event per provider per conversion.
   - The browser and server event ids match.
   - GA4 never gets an event twice.
   - Nothing is sent without consent.
   - Hashed data only with m=1.
   - Test invoices never send Purchase.
6. **Performance and accessibility.**
   - Lighthouse mobile ≥ 95 on `/`, `/pricing`, 2 feature pages and a landing page, with and without consent.
   - LCP ≤ 2.0 s; CLS ≤ 0.05.
   - Videos use `preload=none`; reduced motion and Save-Data stop autoplay.
   - axe: 0 serious.
   - Bundle sizes: `site.js` ≤ 15 KB, `site-tags.js` ≤ 6 KB, CSS +12 KB at most.
7. **cms-sync rehearsal** on a CMS shaped like production (1d2fa1c + the Phase 6 sync), with media.
8. **Content.**
   - The claims audit, the MSA review, and alt text in both languages.
   - Fictitious data only.
   - A link crawl with 0 broken links.
9. **After each production step:** probes, a browser check with 0 console errors, and the vendors' test tools.

## Owner items

- **Accounts and IDs:**
  - Meta: Business Manager, ad account, Page/IG, dataset (Pixel ID), CAPI system-user token;
  - Google: a GA4 property (G-ID + MP secret) and Google Ads (link + key-event import + auto-tagging);
  - TikTok: Business Center, Pixel ID, Events API token.
- **Cloudflare DNS TXT records** for the Meta, TikTok and Google verifications on `tadreb.live`.
- **The lawyer:** consent v2 and the cookie and privacy texts (vendors, transfers outside Egypt), plus terms §4.3.
- **Your availability for R2.**
- **From Phase 6:** the two «تشمل الباقة» lines in `/admin/plans`.
