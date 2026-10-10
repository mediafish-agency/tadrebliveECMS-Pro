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
