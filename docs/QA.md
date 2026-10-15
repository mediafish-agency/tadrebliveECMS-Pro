# ECMS Pro QA: the Phase 1 suites

How the end-to-end suites and the experience budgets that guard Phase 1 run (docs/SAAS-DESIGN.md §1.7 and §9 «Tests»;
work package Q1). Two Playwright projects share one config (`playwright.config.ts`):

| Project | Runs against | Specs |
|---|---|---|
| `chromium` | the dev servers (API, `ng serve`); production for the smoke run | the existing suites (`full`, `pos`, `marks` …) plus `admin-console` and `route-move` |
| `front-door` | the local front door: production's Caddy rules (`deploy/caddy/*.caddy` through `deploy/local-caddy`), a production web build and its CSP, ecms-site in production mode | `marketing`, `signup`, `find-center`, `admin-console`, `admin-cms`, `links-regression`, `site-internal`, `route-move` |

`npm run e2e` stays the `chromium` project (as before); the door has its own scripts (below).

## 1. The stack: `e2e/helpers/stack.sh`

```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
npm run build:shared && npm run build:api && npm run build:site
npm run build -w @ecms/web -- --configuration production   # the npm script syncs the Taiga icons; a bare `ng build` ships none
E2E_PLATFORM_DB=ecms_platform_e2e ECMS_DOOR_PORT=4400 bash e2e/helpers/stack.sh up   # --fresh: drop the DB and its centers first
bash e2e/helpers/stack.sh status
bash e2e/helpers/stack.sh down        # stop (pid files only)
bash e2e/helpers/stack.sh drop        # stop, then drop the e2e platform DB and every center DB it provisioned
```

`up` creates the e2e platform DB when it is missing (migrations, the CMS seed, the owner `admin@e2e.local` /
`E2e#Owner2026`), then starts on this worktree's ports (API = `PORT` of `apps/api/.env`, ecms-site = PORT+100, the
fake Odoo = PORT+200, the door = `ECMS_DOOR_PORT`):

- **the fake Odoo** (`apps/api/test/fakes/fake-odoo-server.ts`): the API's `OTP_DELIVERY=log` posts every code to its
  `/__otp`, where the suites read them;
- **the API** in development mode — `OTP_DELIVERY=log` is refused in production, and the links it builds (handoff,
  receipts) carry the door's port only in development — with `SITE_DATABASE_URL` set so it sends purges after a
  publish exactly as production does (without it a publish waits for ecms-site's 15 s poll);
- **ecms-site** in production mode (Caddy serves its assets; canonical URLs name `https://<PLATFORM_HOST>`), on the
  app's connection with read-only sessions (`E2E_SITE_DATABASE_URL` to use the `ecms_site_ro` role instead);
- **the front door** (`deploy/local-caddy/run.sh`, state in `.tmp/e2e-stack/door`).

Never point `E2E_PLATFORM_DB` at the shared `ecms_platform` (the script refuses it). Env: `E2E_PLATFORM_EMAIL` /
`E2E_PLATFORM_PASSWORD` (the owner), `E2E_SITE_PORT`, `E2E_ODOO_PORT`, `E2E_LINK_PORT` (the port in the API's links;
the dev server's port when the existing suites run on `ng serve`), `E2E_DOOR_URL` / `E2E_ODOO_URL` /
`E2E_DOOR_ACCESS_LOG` for a stack started another way. `stack.sh dev` starts `ng serve` on `DEV_WEB_PORT` with a proxy
to this stack.

**Rate limits.** Every request through the door comes from 127.0.0.1, and the API counts its public limits per address
in the DB (leads 5 / hour, signup starts 10 / hour, OTP sends 20 / hour). The front-door project's setup
(`e2e/door.setup.ts`) runs `stack.sh reset-limits`, which moves the e2e DB's earlier rows a day back, so the suites
run again within the hour. Sign-ins are limited in memory (10 / minute per host): every sign-in of the suites goes
through a ledger (`e2e/helpers/door.ts` `signInSlot`, `.tmp/e2e-stack/sign-ins.json`) that waits rather than meets a
429 (whose failed request the browser would log as a console error).

## 2. The suites

```bash
npm run e2e:door                  # all of them (setup project first)
npm run e2e:marketing             # one suite: e2e:signup, e2e:find-center, e2e:admin-console, e2e:admin-cms,
                                  #            e2e:links, e2e:site-internal, e2e:route-move
E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=chromium e2e/admin-console.spec.ts   # on dev
```

| Spec | What it guards |
|---|---|
| `marketing` | every `/sitemap.xml` URL, Arabic and English: 200 from ecms-site (`X-ECMS-Renderer: site`), the production CSP, 0 console errors, `<html lang dir>`, the canonical (the sitemap's URL), hreflang ar-EG / en / x-default, JSON-LD valid with the types §1.5 asks for (home, pricing, blog posts, help articles), no unfilled `{{placeholder}}` in the text; real 404s (noindex, never cached), trailing slash → 301, `www` → 308, robots.txt, noindex pages (legal drafts, the find view) kept out of the sitemap; consent «رفض الكل» → no `_ecms_cid` and no collect, «قبول الكل» → `_ecms_cid` and a page_view per page (the beacon's body), withdrawal from the footer; no Google / Meta request ever, nothing third-party; the lead forms: with JS at a person's pace (one post), with JS inside the 3 s time trap (refused `too_fast` once, sent again), without JS (303 to `?sent=1`), each lead found in /admin and counted by the menu badge |
| `signup` | assisted: the wizard (EN) → «طلبك وصل» → the /admin badge and dialog (owner's language) → «اعتماد» → the owner signs in on the new center in English → the onboarding checklist at 390 px, the trial banner and «اشتراك المركز» (billing off: «التواصل معنا»); instant: the OTP from the fake Odoo → provisioning in ≤ 60 s → «الدخول إلى مركزك» → signed in on the center, `#handoff=` gone from the URL, a 14-day standard trial; the used link again: no sign-in, the mobile pre-filled; «ابدأ مركزك في خمس خطوات»: steps detected from the center's data, «طباعة» counts, «إخفاء القائمة» hides it for good, founding centers never see it; a center host's `/signup` → the platform's; signup off |
| `find-center` | `/signin?center=` → 302 to the center's `/admin/login` (location from the slug only) or the inline error (no open redirect, escaped); «نسيت رابط مركزك؟» with the OTP → the center's link, which opens; a wrong code says the tries left; a mobile with no center gets the same answer and no code |
| `admin-console` | every role's home and menu (owner, sales, support, accounting, content), guarded pages send a member home; «إضافة عضو» shows the one-time password once; a new monthly price goes live and reaches /pricing and its JSON-LD Offer within 5 s; an override needs a reason, then shows in the timeline and moves the trial end; each of these actions is in the platform audit log; the console's old paths → 308 /admin (door) |
| `admin-cms` | as the content role: a click in the sandboxed preview selects the section; autosave; «نشر» → live on /about within 5 s; restore the previous version → live again within 5 s; both publishes and the restore audited |
| `links-regression` | /r and /s (and under /admin) signed out, noindex, no session call; /pos, /print/cards, /print/receipt, /kiosk; a notification link stays under /admin; /download and /downloads on both hosts; the center's /login, /admin/login, / (the SPA, framing denied) and robots.txt; a custom-domain host (`<name>.localhost`); no request of a token page carries the token in its Referer (its icons are `data:` masks fetched without one) and no access-log line holds a token (Q1-B2, fixed) |
| `site-internal` | `/__site/*` is Caddy's own empty 404 on the platform, `www`, a center and a custom domain, GET and POST, for every as-sent spelling (`/__site/..`, `/x/../__site/purge`, `%5F%5Fsite`, upper case, `//`) |
| `route-move` | the staff app under /admin and at the root, print pages and public links at the root (also on the door) |

## 3. The budgets (§1.7)

Against a running door (`--base`, default `http://ecms.localhost:$ECMS_DOOR_PORT`); reports under `.tmp/qa/`:

```bash
npm run qa:lighthouse     # home and pricing AR/EN, Lighthouse 13.5 mobile, median of --runs=3: perf ≥ 95, a11y ≥ 95,
                          # best practices ≥ 95, SEO 100, LCP ≤ 2.0 s, CLS ≤ 0.05, TBT ≤ 200 ms; HTML / CSS / JS gzipped
npm run qa:axe            # axe-core 4.14 (WCAG 2.0–2.2 A/AA + best practice) on the main pages AR/EN and /signup,
                          # /admin/login at 390 and 1440: 0 serious / critical
npm run qa:visual         # the AR/EN × 390/1440 screenshot matrix of the marketing pages (--all: the whole sitemap),
                          # /signup, /admin/login and the key /admin screens, with .tmp/qa/visual/index.html
```

Lighthouse and axe-core are not repo dependencies: the scripts run `npx --yes lighthouse@13.5.0` and
`npx --yes --package=axe-core@4.14.0` (npm's cache after the first run; `LIGHTHOUSE_BIN`, `--axe=` / `AXE_CORE` to use
others), with the Chromium Playwright installed.

## 4. Results (2026-10-10, saas-q1 on int 49eef1a, local stack, Caddy 2.11.7, Chromium 153)

- `npm run e2e:door`: 36 tests (35 + the setup) green twice in a row, ≈ 1.9 min a run; the access-log test counts as an
  expected failure (Q1-B2). Timings seen: a publish live on the site ≈ 10–220 ms after «نشر», a price ≈ 15 ms, an
  instant signup's center ready ≈ 2 s after «إنشاء المركز».
- The `chromium` project on `ng serve` against the same stack: 47 passed (full, pos, kiosk, cards, marks, exams,
  notifications, users-roles, attendance ×2, receipt, refund, navigation, route-move, admin-console, fixture, LMS with
  the fake LMS, and m2o-display / time-input / smoke against a center seeded with `scripts/dev/seed-demo.py`); skipped:
  the desktop downloads suite (paused) and the console's 308 check (door only).
- Lighthouse (median of 3): home 98 / 100 / 100 / 100 (LCP 1.74 s, CLS 0, TBT 100 ms), `/en` 99, both pricing pages 100
  everywhere; HTML 17.2 / 16.1 / 6.9 / 6.2 KB, site.css 16.5 KB, site.js 6.1 KB gzipped.
- axe: 0 violations of any impact on 24 pages × 2 widths (the 22 marketing pages AR/EN, /signup, /admin/login).
- Visual matrix: 148 shots (34 marketing pages, the consent banner, 2 SPA pages, 18 /admin screens × AR/EN), no console
  error, no horizontal overflow.

Hotfix `saas-hotfix-q1` (2026-10-10, on int d96cc7e, a fresh e2e DB migrated through `0006`): `npm run e2e:door` 36
passed (35 + the setup) with no expected failure left; `npm run e2e:links` also green against the door's old Caddy rules
(the app layer alone). The door's access log has no line with a token page in its URI or `Referer` after the fix (the
baseline run before it logged 14 icon requests, each with the full `/r/…` or `/s/…` URL as `Referer`).

## 5. Findings

| Id | Finding | Fixed in |
|---|---|---|
| Q1-B2 | The receipt / results tokens reached Caddy's access log. The /r/&lt;token&gt; and /s/&lt;token&gt; pages and their API calls are `log_skip`ped, but their Taiga icons are CSS masks whose `url(…)` Taiga sets inline, and Chromium (153, http and https alike) fetches the URLs of inline styles with the page's **full URL** as `Referer` whatever the page's referrer policy says — `strict-origin` (index.html) and `no-referrer` too, header or meta (checked on a bare page: `<style>` rules, `style` attributes, custom properties, `mask` and `background` alike; an external stylesheet's URLs carry the stylesheet's URL instead). Caddy logs request headers. | `saas-hotfix-q1`, both layers: **the app** — the token pages provide `providePublicLinkIcons()` (`apps/web/src/app/core/http/public-link-icons.ts`): each icon is fetched with `fetch(…, {referrerPolicy: 'no-referrer'})` and handed to the mask as a `data:` URL, so the masks make no request; and `usePublicLinkMeta()` turns the referrer meta to `no-referrer` while a token page is shown (a Caddy `Referrer-Policy` header would change nothing: index.html's meta overrides it). **Caddy** — `(common)` also `log_skip`s any request whose `Referer` is a token page (`@tokenReferer header_regexp Referer ^https?://[^/]+(/admin)?/(r\|s)/`); `caddy.spec.ts` compares the Release 0 routes without that log-only rule and probes it. Live once `scripts/deploy.sh` (the app) and `scripts/deploy-caddy.sh` (the rule) have run. `npm run e2e:links` checks every request's headers in Chromium and the door's log. |
| Q1-C1 | Two published help articles showed raw `{{n}}` / `{{name}}` (take-attendance, self-check-in-and-cards, AR and EN): the seed was reworded (7acaa33), but it only writes an empty database. | Platform migration `0006_help_placeholders` (exact sentences only; `test/platform/migration-0006.int.spec.ts`); `test/cms-seed/seed-placeholders.spec.ts` renders every seeded page and view and finds no `{{`. |

## 6. Phase 3: the centers' websites (Q3)

The door in production's Phase 3 state (`center_site`: the centers' `SITE_PATHS` → ecms-site, failing open to the SPA;
docs/OPS.md §4.7 — production's since 2026-10-11, so the door's default; `ECMS_CENTER=center` runs Release 0's), with
Q3's probe preloaded into the API and ecms-site for the crawl:

```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH E2E_PLATFORM_DB=ecms_platform_<name> ECMS_DOOR_PORT=<port> ECMS_CENTER=center_site
E2E_POOL_PROBE_DIR=$PWD/.tmp/q3-probe NODE_OPTIONS=--import=$PWD/e2e/helpers/pool-probe.mjs bash e2e/helpers/stack.sh up
npx playwright test --project=front-door e2e/center-site.spec.ts e2e/center-site-builder.spec.ts   # same env: the spec restarts ecms-site
E2E_CENTER_SITE_SEED=4 npx playwright test --project=front-door e2e/center-site-seed.spec.ts      # one published center per theme → .tmp/qa/center-sites.json
node e2e/center-site-crawl.mjs --seconds=60 --concurrency=20        # never against the VPS; --centers=<manifest> (2–3 centers)
node scripts/test/lighthouse.mjs --centers      # home, a course page, contact per theme
node scripts/test/axe.mjs --centers             # every page AR / EN + the 404 per theme, 390 / 1440
node scripts/test/visual.mjs --centers --webkit # every page AR / EN + the 404 per theme, Chromium 390 / 1440 + WebKit iPhone 13
```

| Spec / tool | What it guards |
|---|---|
| `center-site` | a center built and published through the real API (`helpers/center-site.ts`: catalog, teacher profiles, public courses, contact, gallery + video, results, news, a custom page, English on): every page AR / EN in each of the 4 themes (switched through the API + «نشر الموقع») — 200 from ecms-site, the theme applied, `<html lang dir>`, 0 console errors, 0 CSP violations, no request to another host, the published 404 (noindex, never stored); the map / video facades load on click only (frames allowed by the page's CSP); the phones as Egyptians write them; the inquiry form with JS and without JS, both in «طلبات الالتحاق»; `/login` → `/admin/`; `/pos`, `/kiosk`, `/r`, `/s`, `/print/*` unchanged (Caddy's SPA); a center without a published site (fresh; switched on, never published) answers every site path with the SPA's `index.html` byte for byte — also with ecms-site STOPPED (Caddy's fail-open) and, on a published center, when the renderer THROWS (the probe's fault, `<probe dir>/faults.json`) or the snapshot is one it refuses; a locked (access `billing_only`) and a suspended center → the 503 page; `/__site/*` 404 on center hosts and a custom domain; robots / sitemap per host; a custom domain, made canonical with «تعيينه نطاقًا أساسيًا للموقع» + «نشر الموقع», with the subdomain still unremovable; the XSS corpus over the editor's input (published pages and the editor's preview) |
| `center-site-builder` | the builder at 1440 and 390 against the real API: «إنشاء موقع مبدئي» → «التصميم» → the hero edited (autosave) → «نشر» → «تفعيل الموقع» + «نشر الموقع» → an inquiry → «تسجيل طالب جديد بهذه البيانات» prefilled; 0 console errors; a screenshot per step (`.tmp/qa/center-site-builder`) |
| `center-site-crawl.mjs` | every SITE_PATHS page of the manifest's centers + robots / sitemap + never-cached answers + revalidations, N workers × S seconds, RUM (and collect) beacons on the center hosts: 0 TenantPools get / lease / open in the API, 0 pg connections / queries of the API or ecms-site on the centers' DBs, no new `pg_stat_database` session, 0 errors, p95, ecms-site's RSS ≤ 512 MB |

WebKit on this machine: launched from a VS Code snap terminal its network process loads the snap's GIO modules (and
fails); `visual.mjs` drops those variables for it. The door is plain http while ecms-site (production mode) sends
`upgrade-insecure-requests`, which WebKit applies to `http://*.localhost`: the WebKit shots take that one directive out
(production is https).

### 6.1 Results (2026-10-11, saas-q3 on saas-p3-int 3058d84, local stack, Caddy 2.11.7, Chromium 153, WebKit 2359)

- **e2e (door, center_site):** `center-site` 17 passed + 1 `fixme` (Q3-B1), `center-site-builder` 2 passed; with them
  `route-move`, `site-internal` green; `links-regression` fails only at the line docs/OPS.md §4.7 step 3 changes in the
  switch commit (with that diff applied: 5/5).
- **Crawl** (3 centers, 108 URLs, 20 workers, 60 s): 300,809 requests (≈ 4,990 / s), **0 errors**, p50 3.7 ms, **p95
  6.9 ms**, p99 8.5 ms (never-cached renders p95 7.5 ms); 150 beacons (100 RUM + 50 collect) all 204; **tenant pools:
  0 get / lease / open, 0 connections and 0 queries of the API and of ecms-site on the centers' DBs, 0 new sessions**;
  ecms-site RSS 95 → 127 MB (peak 130 MB) of 512 MB.
- **Lighthouse** mobile, median of 3 (perf / a11y / BP / SEO, LCP, CLS, TBT): «إشارة» 100/100/100/100 on home, course and
  contact (LCP 1.35–1.50 s); «أكاديمي» 99/100/100/100 (LCP 1.80 s); «هادئ» 100/100/100/100; «نضارة» home 95 (TBT 247 ms,
  over budget), **course page 90 (CLS 0.206)**, contact 100 — Q3-B3 (verified fix: 100 everywhere). HTML ≤ 5.6 KB,
  center.css 10.9 KB, site.js 7.6 KB gzipped.
- **axe** (4 themes × 16 pages × AR / EN × 390 / 1440 = 248 runs): Arabic clean of serious / critical; **English: 1
  serious rule on every page** (Q3-B4, `label-content-name-mismatch` on the brand link without a logo) and 1 moderate
  everywhere (`landmark-unique`, `.page-head`).
- **Visual matrix:** 384 shots (4 themes × 32 pages × Chromium 390 / 1440 + WebKit iPhone 13), 0 console errors, 0
  horizontal overflow; reviewed: no layout breakage.

**Final follow-up** (2026-10-11, saas-p3-int after the review and Q3 merged, every finding below fixed; door on 4439):
- **e2e:** the door in production's `center` state — the whole front-door project 45 passed / 20 skipped (the
  center-site suites, as designed) / 0 failed, `website` included; in `center_site` — `center-site` 17 / 17 (Q3-B1 a
  test again), `center-site-builder` 2 / 2, `website` 10 / 10, `links-regression` 5 / 5 with docs/OPS.md §4.7 step 3's
  diff applied (not committed); a lock / suspension reached the site in 19–45 s (the refresher's next pass; 59–60 s
  before the first-look fix). Chromium on `ng serve`: full, pos, kiosk, receipt, marks 5 / 5.
- **Lighthouse** mobile, median of 3: «إشارة» 100 / 100 / 100 / 100 (LCP 1.35–1.44 s), «أكاديمي» 99 / 100 / 100 / 100
  (LCP 1.80 s), **«نضارة» 100 / 100 / 100 / 100 on home, course and contact (LCP 1.20–1.36 s, CLS 0, TBT 0)**, «هادئ»
  100 / 100 / 100 / 100; HTML ≤ 5.6 KB, center.css 10.9 KB, site.js 7.6 KB gzipped.
- **axe** (248 runs): **0 violations of any impact** (no serious, no moderate).

### 6.2 Findings

| Id | Finding | Owner |
|---|---|---|
| Q3-P1 | The contact phones showed as stored, E.164 (`+201012345678`). | Fixed here: `phoneText()` (the staff app's `formatEgPhone`), «010 1234 5678» in one LTR isolate, `tel:` stays E.164; `apps/api/test/site/center-phones.spec.ts`. |
| Q3-B1 | A published snapshot without a renderable home page answers `/` with the center's 404 instead of failing open (A5 never publishes one; a damaged snapshot does). | **Fixed** (final follow-up): no renderable home → null on every path, a damaged page → null for it (`center-handler.ts`); the e2e is a test again |
| Q3-B2 | A lock / suspension reaches the site only after ecms-site's 60 s host cache (measured 61 s): the refresher's `t:<id>` purge drops the payload, not the host entry that holds `status` / `access`. | **Fixed** by the review's F8 (the purge forgets the center's hosts); verified end to end: `availability-purge.int.spec.ts` (lock, unlock, suspend, reactivate on the request right after the refresher's purge; fails without F8) |
| Q3-B3 | «نضارة» (Tajawal): Arabic pages preload only the Arabic files; the page's Western digits pull the Latin files late → CLS 0.206 on a course page, TBT up to 390 ms on home. Adding `tajawal-latin-400-normal`, `tajawal-latin-700-normal` to `CENTER_FONT_FILES.tajawal.ar` gave 100 / 100 / 100 / 100, CLS 0, TBT 0, LCP 1.2 s on all three pages (verified locally, not committed). | **Fixed** (`CENTER_FONT_FILES.tajawal.ar`) |
| Q3-B4 | axe serious on English pages of a center without a logo: the brand link's visible text is the monogram + the name («AAl-Tafawok Center»), its `aria-label` «Al-Tafawok Center, home». Either dropping the `aria-label` or drawing the monogram as non-text clears it (checked with axe on the live page). | **Fixed**: the monogram is CSS generated content (`data-mono`), the aria-label kept |
| Q3-B5 | «إنشاء موقع مبدئي» on a center with no pages whose site settings were saved before (e.g. a 404 text): the theme picked in the dialog is silently not applied (the starter sets the theme only on never-saved settings or with `overwrite`, and the dialog offers no overwrite when there are no pages). | **Fixed**: the theme picked applies whenever no page is kept (the same theme keeps the center's colours); with pages the dialog offers the overwrite and says the theme stays otherwise |
| Q3-B6 | Minor: axe `landmark-unique` (moderate) on `.page-head` of every page; a `video` section without a poster is refused at publish as `alt_missing` on `poster` (the schema allows `null`; the builder fetches a poster, so only the message is odd). | **Fixed**: the page head is no named region; a video's poster is decoration (`CENTER_DECORATIVE_MEDIA`: never `alt_missing`), still required, and its field says why |

## 7. Phase 4: the student and guardian portal (Q4)

The portal's isolation QA (docs/SAAS-DESIGN.md §9 «Phase 4», Q4's row of docs/CONTRACTS.md). Two layers:

**The API suite `apps/api/test/portal/qa/*` (vitest, part of the full run).** Its world (`stack.ts`) is the REAL API
process — `node apps/api/dist/main.js` (rebuilt once, under a lock, when older than the sources) with its own env,
background jobs, TenancyModule (host → center), A7's real resolver and its real logger — on throw-away `q4` databases
(a platform DB and two registered centers whose students share the same ids, every private field of a record seeded so
that a leak shows), with the fake Odoo in the test process (behind a local TLS proxy in production mode).
`restart()` kills the process and starts a new one: only the databases remain.

| Spec | What it guards |
|---|---|
| `tokens` | every staff route of the API (read from AppModule's metadata: 134 on a center host, 84 on the platform host) refuses portal tokens (center A's, B's, expired, alg none, another secret); the 15 `@PortalApi` routes refuse staff tokens of every role, the console's, center B's staff and portal tokens, expired and tampered ones (payload changed, HS512, `t:` / `p:` / `platform` / no audience, no family, a dead family, a sub without identity); the 12 `/api/portal-admin` routes refuse portal and console tokens; refresh cookies never cross centers or sides (names and values swapped), a refused replay ends nothing; the server signs one audience per side |
| `family` | guardian A sees exactly A's children on every endpoint; every other id (sequential, B1, withdrawn, archived, huge, negative) answers byte for byte like an unknown id; non-integer ids never open another student; another center's same ids show that center's data only; every answer is clean down to its VALUES (no private field, no other family's name, no phone in any spelling, no results / receipt token without `showMoney`); the rule on the next call: a guardian phone corrected through the engine API, blocks, second guardians, students' own numbers on / off, allowed statuses, `showMoney`, each section; the access log |
| `enumeration` | `request` / `verify` / `link` identical (status, body but the random id, headers, no cookie) for a linked and an unknown phone — success and every refusal; timing over 60 + 60 interleaved tries at production's 300 ms floor (`.tmp/qa/portal-qa/enumeration.json`) |
| `abuse` | every limit through process restarts: 3 / 15 min and 6 / day per phone and address, per center (the final follow-up: another address still gets a code), 5 checks per code, the 10-failure lock for 60 minutes on that address (the right code too), 10 codes a day per address and center (its share of the budget, refused like the budget) over two processes, 60 an hour per address and center, 60 failed checks an hour per IP, 30 link redemptions an hour per IP, the center's daily cap with its own alert; every center's portal budget spent → signup and find-center still send (and the reverse) |
| `sessions` | production mode: `__Host-ecms_prt` (HttpOnly, Secure, SameSite=Strict, Path=/, no Domain, 60 days sliding) on every Set-Cookie; CSRF on the five cookie endpoints; ≤ 5 devices (the least recently used goes); a rotated token presented after the 10 s two-tab grace ends the family; logout / other devices / one device / the staff's revocations / token_version / a disabled identity refuse the old access token on its next call; one identity never ends another's device |
| `closed` | each closed state (not listed, switched off, processor notice not accepted, `billing_only`): all 22 guardian routes 404 `portal_disabled` with and without a token (no-store, noindex), the boot says closed; listing through the console API; the published site's `portalOpen` follows the list, the switch and a lock (the refresher's minute: ≈ 3.5 min for the spec) |
| `logs` | production mode, every log level: the whole surface and its failure paths (the lock, the budget's 503, an Odoo failure, codes off after a restart) — no phone in any spelling (masked included), code, token, student name or private field on stdout / stderr; the access log and the attempts hold ids / hashes only (`.tmp/qa/portal-qa/production-api.log`) |
| `redact` | `redactPath` over the login link's spellings |

**The browser suite `e2e/portal-qa.spec.ts`** on the front door (center_site), with its own config:

```bash
E2E_PLATFORM_DB=ecms_platform_q4e2e ECMS_DOOR_PORT=4451 ECMS_CENTER=center_site bash e2e/helpers/stack.sh up --fresh
ECMS_DOOR_PORT=4451 npx playwright test -c e2e/portal-qa.config.ts          # Chromium + WebKit (iPhone 13, the @iphone tests)
```

A closed portal shows the neutral page on every portal path with NO `/api/portal` call and the staff app shows nothing
of it; the guardian flow at 390 (the WhatsApp code from the fake Odoo, the notice, exactly the family, every tab, another
family's child «غير متاح», «الأجهزة», sign-out); a login link (the fragment gone before every portal call, the token in no
URL, Referer or door log line); the same in WebKit. `portal-qa` is in the main config's `DOOR_ONLY` (the final
follow-up): its front-door project runs the file too (Chromium; the WebKit test only in this config), `chromium` ignores it.

**Lighthouse** (`node scripts/test/lighthouse.mjs --portal [--portal-origin=…]`): the four portal pages of the center
the e2e wrote to `.tmp/qa/portal-qa/lighthouse-target.json`, a fresh session per signed-in run (a staff link redeemed,
its refresh cookie as an extra header); `--portal-origin=https://<slug>.ecms.localhost:<port>` goes through a local
HTTP/2 TLS proxy in front of the door (`tls internal`, `reverse_proxy 127.0.0.1:<door> { header_up Host {host}:<door> }`),
as production serves it.

### 7.1 Results (2026-10-15, saas-q4 on saas-p4-int 9637b7c, local stack, Caddy 2.11.7, Chromium 153, WebKit 2359)

- **API suite** (`apps/api/test/portal/qa`, 9 files): tokens 9, family 13, enumeration 6, abuse 9, sessions 8, closed 5,
  logs 1, redact 2 — green; with the review's R1 (saas-p4-review 523e345) the two per-center expectations pass too
  (they fail on saas-q4 alone). Matrix sizes: 134 center + 84 platform staff routes × 5 portal-like tokens, 15 portal
  routes × 24 staff / console / foreign / tampered tokens, 12 portal-admin routes × 4.
- **Timing** (60 + 60 interleaved, the real process, production's 300 ms floor): `request` linked median 303.8 / p90
  308.4 ms, unknown 303.8 / 307.6 (Δ 0 / 0.8 ms, measured during the full parallel run; idle: Δ 0.3 / 0.1); `verify` (a
  wrong code, no floor) 8.4 / 9.3 vs 8.4 / 9.0 ms.
- **Logs** (production mode, every level): 834 lines over two processes, 0 phone (any spelling, masked included), 0
  code, 0 token, 0 student name, 0 private field.
- **Browser** (door, center_site): 5 Chromium tests + 1 WebKit iPhone 13 green, 2 expected failures (Q4-B2, Q4-B3); 0
  unexpected console errors (the other family's child's 404 is the one line, by design); no third-party request.
- **Gates:** typechecks clean (shared, api, api site, web app, web site, e2e); the full vitest on fresh `q4` databases
  (`--maxWorkers=6`, CADDY_BIN set): 378 files, 4019 passed / 14 skipped / 1 expected failure (Q4-B2) / 2 failed — the
  two per-center expectations of R1, green once saas-p4-review is merged; the front-door project on this stack
  (center_site, `E2E_PORTAL_API=1`): 80 passed / 1 skipped.
- **Lighthouse mobile**, the real API through the HTTP/2 TLS proxy (median of 3, quiet machine): `/portal/login` 86,
  `/portal` 91, `/portal/s/:id` 90, `/portal/devices` 90 (a11y and best practices 100 everywhere; LCP 3.08–3.31 s, TBT
  52–307 ms, CLS ≤ 0.02). Median of 5 under another worktree's e2e load: 84 / 89 / 88 / 89. The difference to the
  integration's 92 / 93 / 92 / 91 (W6's mock API) is TBT: the shared framework chunk's ~250 ms bootstrap task on the login
  page — the lean portal entry docs/CONTRACTS.md «Phase 4 integration — the screens» describes is what lifts it.

### 7.2 Findings

| Id | Finding | Severity / owner |
|---|---|---|
| Q4-B1 | The per-phone send windows counted every purpose and every center: six portal requests for a number linked to nobody (nothing delivered) locked that number out of signup and find-center for a day (signup start answered 429 `otp_rate_limited`; `abuse.int` reproduces it). | Medium — **fixed by the review's R1** (per center, never shared with signup / find-center) |
| Q4-B2 | A login link whose `#` was percent-encoded on the way (a messaging app, a link wrapper) reaches the server as `/portal/login%23t=<token>`: Caddy logs `/portal` paths (no `log_skip`; deploy/caddy/api.caddy's comment says the portal gets one when routed) and `redactPath` matches only the literal `#t=` / `?t=` (also `t%3D`, `%74=`). Single use and 24 h, but valid while it sits in the log. | Low — **fixed in the final follow-up**: `(common)` `@portalLogin path /portal/login*` → `log_skip`, a Referer from that page → `log_skip`, `X-Robots-Tag` on `/portal` and `/portal/*`; `SECRET_PARAMS` matches the encoded spellings; `redact.spec` and `portal-qa` test 5 are plain tests; a real-Caddy case in `caddy.spec` |
| Q4-B3 | The app initializer's `/api/boot?portal=1` starts while `#t=<token>` is still in the address bar: the portal shell strips the fragment in its constructor, after the boot (the startup work moved the config into the boot). Nothing reaches the network (a fragment is never sent, nor in a Referer), but the token stays visible / in the history entry for the boot's round trip, and longer when the boot fails. | Low — **fixed in the final follow-up**: `main.ts` → `portal-preload.ts` strips it before `bootstrapApplication` and holds the token in memory for the shell (`core/http/portal-link-early.ts`); `portal-qa` test 6 is a plain test |
| Q4-I1 | Expected 503 answers (`portal_otp_unavailable`, `otp_budget_exhausted`) are logged as unexpected errors with a stack trace (two error lines per guardian tap while codes are off). | Info — **fixed in the final follow-up**: `mapError` marks them expected — one warning, no stack, no request id; the request log's line a warning too |
| Q4-I2 | A rotated refresh token presented again within 10 s gets a second live successor in the same family (the staff's two-tab grace, inherited); after 10 s it ends the family. | Info — by design (documented in `sessions.int`) |
