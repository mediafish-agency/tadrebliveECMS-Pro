# ECMS Pro sales and marketing program: full design (source of truth for the agents; the executive version is docs/SAAS-PLAN.md)

I checked this plan read-only against `/home/mohamed/ecms-wt/int` (branch `int`, HEAD 302eb65, production b732741) and `/mnt/D/Dev27/odoo19`. I read no secrets.

- Points I verified in code are marked **[v]**.
- `$R` means `/home/mohamed/ecms-wt/int` and `$O` means `/mnt/D/Dev27/odoo19`.
- This revision applies all 35 review corrections. The table "Review corrections applied" shows where each one lands.

---

## Context

**Why.** The owner is starting sales and marketing. Today `ecms.tadreb.live` serves only the platform console, and only one admin uses it. Two centers exist, and both were created by hand. Nothing lets a visitor learn about the product, start an account, pay, or find a center online.

**Outcome.**
- `ecms.tadreb.live` becomes a professional bilingual marketing site that the owner edits in `/admin`. It turns visitors into verified 14-day trials, and trials into paying centers.
- Odoo books every invoice and payment. Owners pay through Fawry.
- Each center gets a public website it can edit.
- Students and guardians get an OTP-protected portal for their reports.
- The live system keeps working throughout: `/pos`, `/kiosk`, `/r/:token`, `/s/:token`, `/print/*`, the 2 live centers, and the strict CSP.

**Base.** This plan starts from the **delivery** design, which scored highest. It fixes every flaw the judges raised, takes the best ideas from the other designs, and applies every review correction.

### How this plan resolves the judges' findings

| Finding | Resolution |
|---|---|
| Center sites read tenant DBs inside the API. Crawlers churn the 30-pool LRU, and **[v]** `tenancy.middleware.ts:54-56` calls `tenantPools().get()` plus `noteTenantActivity()` on every tenant request | Center sites render from a **published snapshot in the platform DB**, inside a separate **`ecms-site`** process that uses a SELECT-only role. A dirty-set refresher updates the data every 60 s. **Public GET traffic and beacons never open a tenant pool.** RUM and collect are public paths. Only inquiry POSTs, which are rate-limited, touch a tenant DB. |
| The `read_only` rule "GETs allowed" breaks every list view. **[v]** Engine reads are `POST /api/m/:model/search`, `read_group`, `name_search` and `export` (`registry/generic.controller.ts:29-53`) | A decorator-driven `SubscriptionAccessGuard`, with `@ReadOnlySafe()` on those routes. A route-inventory snapshot test, and an e2e that browses lists while the center is read-only. |
| Third-party JS on `ecms.tadreb.live` shares the origin with `/admin`. **[v]** The refresh cookie is `Path=/` and host-only (`auth/cookies.ts:8-12`), so a same-origin script can call `/api/auth/refresh` with `X-ECMS: 1` and mint a platform-owner token | **No third-party script on any ECMS origin.** GA4 and Meta run **server-side** (Measurement Protocol and Conversions API) through a first-party relay that respects consent. |
| The OTP bridge relies on `mf_lms_messages`. That pulls in the LMS stack, and **[v]** it stores the code in plaintext in `mf.lms.messages.name` (`models/mf_lms_messages.py:64,453`) | The bridge depends only on `mf_mobile_app_otp` (**[v]** `_get_otp_sms_api`, `_get_otp_whatsapp_config`, `models/mf_mobile_app.py:122,164`). It ports the two small senders. No record ever stores the code or a hash of it. |
| A `test` environment on the live Odoo either books fake VAT (delivery) or writes nothing at all (risk) | `test` posts into a **sandbox company** in the same Odoo, with its own journal, tax and Fawry staging or `payment_demo`. **Production ECMS invoices in `test` only for allowlisted test tenants.** With no sandbox company configured, `test` is a dry run. |
| Draft-until-paid hazards (**[v]** `_has_to_be_paid` needs `state=='posted'`, no pending transaction and `account_payment.enable_portal_payment`, `account_payment/models/account_move.py:55-73`) versus the VAT noise of posting on create | Invoices are **posted at issue**, so the standard pay flow works and every invoice carries the number Fawry references. Trials get an invoice **only when the owner clicks «الاشتراك الآن»**. Unpaid renewals are cancelled or credited when a center locks. `ping` checks that portal payment is enabled. |
| A pending Pay-at-Fawry reference blocks card payment | A new callname, `cancel_pending_reference`, uses `_fawry_cancel_charge` (**[v]** `payment_transaction.py:662`). Cancel and credit are refused while a payment is pending. |
| `in_payment` versus `paid` | Both count as paid. **[v]** Enterprise `accountant` overrides `_get_invoice_in_payment_state`. |
| No invariant limits a subscription to one open invoice | Partial unique indexes that include `environment`, an `UPDATE … WHERE state='open'` that applies exactly once, a monotonic `greatest()` on the period end, and an `amount_total == expected_gross` assertion. Property and fault-injection tests cover them. |
| `RESERVED_SLUGS` feeds TLS. **[v]** `slugProblem()` → `tls-ask centerShaped()` (`tls-ask.controller.ts:103-108`), so a reserved live slug loses its certificate | tls-ask checks slug shape only and the DB lookup decides. A CI test and a startup self-check assert that no live slug is reserved. |
| A `modelLink()` refactor of about 15 engine files | A dynamic `APP_BASE_HREF` factory instead. **[v]** The engine navigates with `['/m', model]` router arrays, and the i18n and API paths are absolute. The factory ships **before** the Caddy switch. |
| Angular `scripts` entries are not compiled from TS | `site.js` is plain JS with `// @ts-check`, type-checked by `tsc --checkJs`. |
| No local routing for server-rendered pages, and CSP failures that only show in production | A local **Caddy front door on :4400** that uses the same snippets and the production CSP. New e2e suites run there. |
| A nonce-based CSP does not work with cached HTML | No inline scripts at all. Configuration and JSON-LD travel as non-executing `<script type="application/json">` and `<script type="application/ld+json">` blocks. |
| `/media/*` for uploads | **[v]** Angular already writes font files to `dist/web/browser/media/` (`rubik-*.woff2`), so uploads live under **`/files/*`**. |
| The 423 status gate would lock out the person who has to pay | A `billing_only` access mode. The center owner can always sign in, pay and export. |
| Enforcement starts too early or too hard | Enforcement moves from `off` to `shadow` (14 days) to `on`, with the rule "**no restriction without a way to pay**". |
| An `ALTER` on the hot `groups` table | A side table, `group_public`, instead. |
| The Fawry hosted page is in English (**[v]** `en-gb` at `payment_transaction.py:548,1492`) | An opt-in setting to follow the partner's language, `en-gb` by default. It ships as a separate commit after owner approval and an LMS payment regression run. |
| No owner design approval before building | Milestone M1.1: the owner approves a static mock of the home and pricing pages. |

### Review corrections applied

| # | Correction | Where |
|---|---|---|
| 1 | Test-environment isolation: an allowlist of test tenants, `environment` in the unique indexes, `billing_customers` PK `(tenant_id, environment)`, an env-switch sweep | Decision 6, §2.1, §2.2, §3.6, §4.2, Phase 2 |
| 2 | `/__site/*` returns 404 at Caddy. ecms-site rejects proxied requests and requires `X-ECMS-Site-Key` | §1.2, §1.4, §8.3 |
| 3 | `@asset` matcher excludes `*/`. `/downloads` (exact path) goes to the SPA. `X-ECMS-Renderer` contract test | §1.2, §8.3 |
| 4 | `runInPlatformTx()` with an after-commit queue. The purge message carries the epoch | §1.4, §2, p1-0 |
| 5 | `send_otp` key `otp:<challengeId>:<send_count>`, params hash without the code, no stored body | §3.2, §3.3, §3.9 |
| 6 | The `APP_BASE_HREF` factory ships before the Caddy switch. Rollback order is Caddy then code. Rollback floor marker | §1.3, §8.5, Release 0, M1.0 |
| 7 | Complete and guarded `ecms_site_ro` grants. `platform_settings` granted. The `site_publications` grant moves to 0004. `hits` dropped | §2.1, §2.3, §8.5 |
| 8 | `is_primary` untouched. The canonical domain comes only from `site_settings` | §1.5, §2.1, §2.4, §6 |
| 9 | RUM and collect are public paths (`@AnyHost`) | §1.6, §2.1, Q3 |
| 10 | A single top-level `subscription` route and a minimal paywall shell | §1.3, §4.3, W3, W4 |
| 11 | `billing_only` access is limited to `users.is_owner` (no new tenant permission) | Decision 19, §4.3 |
| 12 | `signups.owner_password_hash` for assisted mode | §2.1, §5.4 |
| 13 | Founding backfill by cutoff, a "tenant without subscription" alert, the legacy `plan` field replaced | §2.1, §5.6, p1-0, W1 |
| 14 | Callback is `@AnyHost() @Public()`. Specs pass `{rawBody:true}` themselves | §3.5, p2-0 |
| 15 | `account_payment.enable_portal_payment` set and checked by `ping` | §3.3, §3.4 |
| 16 | Byte-bounded payload LRU (48 MB). Payload cap 512 KB | §1.4, §2.3, §8.2 |
| 17 | Query-aware HTML cache key | §1.4 |
| 18 | ecms-site itself fails open on center `/` | §1.2, §6 |
| 19 | `saas-billing.ts`, `API.saas.*`, `subscription.*`, `saas-*` model names | §2.6 |
| 20 | New platform endpoints under `/api/platform/*` | §5.6, Phase 1 and 2 endpoints |
| 21 | Center `/__preview/*`, `/signup` limited to the platform host, absolute cross-base links | §1.2, §1.3, §7 |
| 22 | OTP budgets per purpose | §2.1, §3.7 |
| 23 | No third-party images in facades | §1.6, §6 |
| 24 | Runbook for installing the addons on the live Odoo | §8.6 |
| 25 | File ownership gaps and overlaps resolved | Phase 1, 2 and 4 work packages |
| 26 | Arabic strings fixed. CTA rule, glossary, lint and `num()` | Throughout, p1-0, S1 |
| 27 | PDPL: cross-border transfers, platform DPIA, retention | §2.1, §7, C1, Open questions |
| 28 | Test gaps | Phase test lists |
| 29 | Hardening of the handoff fragment, the signup JWT and `/signin` | §5.1, §5.4 |
| 30 | Backups skip missing databases | §8.5, Release 0 |
| 31 | `ECMS_SECRET_KEY` required when the features that use it are on | §8.5 |
| 32 | Signup texts, the OTP SMS template and center 404/503 texts are editable. The fixed items are listed | §2.1, §2.4, §5.3 |
| 33 | `ecms_ref` is globally unique and includes the instance and environment | §3.1, §3.3 |
| 34 | Open questions about `tadreb.live`/`www` and who installs on the live Odoo | §10 |
| 35 | Line references, `students.whatsapp`, i18n scope | §1.4, §2.5, §2.6, §5.6, §8.1 |

### Decisions I made on your behalf

1. **Rendering.**
   - Public pages are rendered on the server by typed, auto-escaping TypeScript templates in **`ecms-site`**, a second Node process built from `apps/api`.
   - It runs on its own systemd unit. Owner decision 8 makes this affordable.
   - I rejected Angular SSR. It would mean making the live SPA SSR-safe, adding a heavy runtime and risking hydration bugs.
   - **Public pages do not use Taiga UI.** They use a light "Signal Pro" CSS system built on the same tokens and Rubik.
   - Taiga stays for `/admin`, `/signup`, `/subscription`, the staff app, the editors and `/portal`.
2. **`/admin` on every host.**
   - On the platform host it is the console, and old URLs get a 308 redirect. The redirect starts only after the base-href-aware release is live.
   - On center hosts `/admin` works from Phase 1. It becomes the staff entry in Phase 3, when `/` can turn into the center's website.
3. **Plans.** One public plan, `standard` («الباقة الاحترافية», name editable), plus a hidden `founding` plan.
   - Prices include VAT. Until you set them, `/pricing` shows «تواصل معنا».
   - The legacy `tenants.plan` column stays for expand-only safety. Every new row gets `'trial'`, and nothing reads it. It is removed from the registry and the console UI.
   - The Arabic term is «اشتراك المركز». «الاشتراك» means a group enrollment and «اشتراك المنصة» means the LMS.
4. **Lifecycle timers** (editable):

   | Timer | Default |
   |---|---|
   | Trial | 14 days |
   | Grace after the trial | 3 days |
   | Grace after a paid period | 7 days |
   | Read-only | 7 days |
   | Locked (`billing_only`) | 30 days |
   | Then | listed as an archive candidate. **A database is never dropped automatically.** |

   Renewal invoices go out 7 days before the period ends on monthly plans and 14 days before on yearly plans. There is no proration. A change of billing period takes effect at renewal.
5. **Enforcement.** Restrictions stay off until billing is live. Then a 14-day shadow period runs, with at least 7 clean reconciliation days. Only after that does enforcement turn on.
6. **Accounting.**
   - Invoices are posted when issued, in a dedicated journal «اشتراكات ECMS», with a 14% tax-included tax copied from `eg_standard_sale_14`.
   - Trials are invoiced only at checkout.
   - When a center locks, unpaid renewals are cancelled. If the invoice is already locked by the journal hash or sent to ETA, it is credited instead.
   - Draft-until-paid is deferred. The accountant can ask for it later.
   - **Environment isolation.** In a production deployment with `ODOO_ENV=test`, only tenants in `platform_settings.billing.testTenantIds` can be invoiced. A paid invoice changes a subscription only when its environment matches the current one.
7. **Analytics are server-side only** (GA4 Measurement Protocol and Meta Conversions API, sent only with consent). Anonymous Core Web Vitals monitoring needs no cookie.
8. **OTP channels.**
   - Signup follows the existing Egyptian routing: SMS first, WhatsApp as fallback, and resends by WhatsApp only.
   - The portal uses WhatsApp first, with SMS as fallback.
   - ECMS generates and verifies every code. Odoo only delivers it.
   - Each purpose (`signup`, `find_center`, `portal`) has its own daily budget.
9. **Signup modes** are `off`, `assisted` and `instant`.
   - Production runs **assisted** (a lead, then admin approval) until a live Odoo with the OTP bridge and approved templates exists.
   - One trial per verified phone, and at most 5 signups per hour and 25 per day.
10. **Media.**
    - Uploads are stored at `/var/lib/ecms/files`. That is a DigitalOcean Volume if you approve the cost, otherwise the root disk with a quota alert.
    - Images are resized in the browser. The server checks them and strips their metadata. No `sharp`.
    - Media and backups get an encrypted off-site copy in DigitalOcean Spaces.
    - **No third-party images**, including video and map thumbnails.
11. **Wildcard certificate** `*.ecms.tadreb.live` via Cloudflare DNS-01, in place before instant signup opens. On-demand TLS stays for custom domains only.
12. **Blog and help** are written in Markdown with a toolbar editor and live preview, rendered by `markdown-it` (`html:false`). That is the only new runtime dependency.
13. **Center websites: 4 themes in v1.** Defaults: fees hidden, seat buckets shown, groups not published automatically, English off, «Powered by tadreb.live» on.
14. **Portal defaults.** Off for each center until it is enabled. Once enabled, guardians and students can sign in. Money (balance and receipts) stays off.
15. **Platform roles:** `owner`, `sales`, `support`, `accounting`, `content`. TOTP is mandatory for `owner` and `accounting` before billing goes to production.
16. **Locked or suspended centers:** the public website shows a neutral 503 page (noindex) with editable text. The `/r/:token` receipts keep working as proof of payment.
17. **Founding centers** (`demo`, `ibrahiemel-tatawy`):
    - Only tenants created before the `founding_cutoff` written by migration 0002 are backfilled.
    - The service refuses to invoice a free plan, and a test asserts it.
18. **Odoo addons** go in existing `addons_path` families (`mediafish_accounting`, `mediafish_mobile_apps`).
    - `mf_payment_fawry` is a soft dependency, so CI and local tests run on `payment_demo`.
    - Installing on the live Odoo follows the runbook in §8.6.
19. **Center billing access** (the subscription page, checkout, and access while locked) is limited to the center owner (`users.is_owner`, **[v]** `tenant.schema.ts:47`).
    - A delegable `subscription:manage` permission is deferred, because it needs a tenant migration.
20. **Platform API prefix.** Every new platform endpoint lives under the existing `/api/platform/*`. There is no second `/api/admin/*` prefix.

---

## 1. Architecture overview

### 1.1 Rendering

| Surface | Rendered by | Notes |
|---|---|---|
| Marketing site, blog, help, legal and `/signin` on the platform host; center websites (Phase 3) | **`ecms-site`** (Node, `dist/site/main.js` from `apps/api`): typed `html` tagged templates in `apps/api/src/site-kit/`, auto-escaped, reading only **published** data from `ecms_platform` | Real HTML for Google and for WhatsApp/Facebook link previews. CMS edits go live without a deploy. Isolated from the staff API's event loop and credentials. Uses both vCPUs. |
| Draft preview | **API** (`/__preview/<token>`), using the same `site-kit` | Drafts of center sites live in tenant DBs, which only the API can reach. The library is shared, so the preview matches production pixel for pixel. |
| `/signup` wizard, `/admin/**`, `/subscription`, staff app, `/portal/**` | Existing Angular SPA (Taiga UI) | Interactive pages with no SEO need. Reuses the engine and existing patterns. |
| Site CSS and JS | Angular CLI global entries `{input:'src/site/site.scss', bundleName:'site', inject:false}` and a plain `src/site/site.js` | The renderer hashes the files at boot and links `/site.css?v=<sha8>`. Relative font URLs (`./media/rubik-*.woff2`) keep resolving. A step-0 spike confirms the output names. |

`site-kit` is pure: no Nest and no DB. Its pieces:
- `html.ts`: a tagged template that escapes every value unless it is a branded `SafeHtml`. Only site-kit components and `richtext.ts` can produce `SafeHtml`.
- `blocks/*.ts`: one render function per block.
- `seo.ts`, `jsonld.ts`, `csp.ts`, `sitemap.ts`.
- `themes.ts`: token validation (hex and enum values only).
- `num.ts`: wraps every number in `<bdi dir="ltr">` so numbers render left-to-right. It has a test.

The block catalog lives in `packages/shared/src/site/blocks.ts`: a zod schema, field UI hints and defaults for each block. It drives three things:
- the renderer's validation;
- the inspector forms that the Angular editor generates;
- server-side validation when content is saved or published.

### 1.2 Hosts and routing

```
Cloudflare DNS (DNS-only): ecms, www.ecms, *.ecms → VPS (2 vCPU / 4 GB). Custom domains: CNAME/A → VPS
                                  │
                         Caddy (snippets in deploy/caddy/*.caddy, shared with local dev)
  TLS: ecms + www.ecms → ACME · *.ecms.tadreb.live → wildcard DNS-01 · custom domains → on_demand (tls-ask)

  EVERY host, first rule:  /__site/*   → respond 404   (renderer-internal endpoints are never proxied)

  ecms.tadreb.live  (platform)
    /api/*                               → ecms-api :3000   (existing; SSE unbuffered)
    /files/*                             → file_server /var/lib/ecms/files (immutable; nosniff; CSP default-src 'none'; sandbox)
    /__preview/*                         → ecms-api        (noindex, log_skip)
    /downloads/*                         → as today
    /login /m/* /centers/* /settings/* /notifications* /attendance* /reminders* /lms/*  → 308 /admin{uri}
    /admin /admin/* /signup /signup/* /download /downloads (exact)  → SPA index.html (try_files)
    @asset { file { try_files {path} }  not path */ }   → file_server (immutable when hashed or ?v=)
    everything else (including /)        → ecms-site :3001  (answers with X-ECMS-Renderer: site;
                                            handle_errors 502/503/504 raised by Caddy itself → static site-fallback page)
  www.ecms.tadreb.live                   → 308 https://ecms.tadreb.live{uri}

  <slug>.ecms.tadreb.live + verified custom domains (center)
    Phase 1-2: exactly as today, plus /files/* and a /robots.txt "Disallow: /" (ends today's soft-200)
    Phase 3+:  /api/* → ecms-api as today (includes /api/public/rum, a public path)
               /__preview/* → ecms-api (the builder's iframe runs on the center host; noindex, log_skip)
               SITE_PATHS (/, /en, /en/*, /about, /courses*, /teachers*, /schedule, /gallery, /results,
                 /contact, /register, /news*, /p/*, /robots.txt, /sitemap.xml) → ecms-site
                  · unpublished center, or ANY render exception on center `/` or an unpublished path:
                    ecms-site itself returns the SPA index.html bytes (identical body, Cache-Control: no-cache,
                    no CSP header so Caddy's default applies)
                  · the only deliberate non-200 for a center is the 503 page for locked/suspended centers
                  · handle_errors 502/503/504 raised by Caddy (dial failure, no healthy upstream) → SPA index.html
               everything else → SPA as today: /admin*, /login, /subscription, /m/*, /pos, /kiosk, /r/*, /s/*,
                 /print/*, /portal/*, /download

  ecms-api (Nest): tenancy → RouteKind → throttler → JWT → SubscriptionAccess (Phase 2) → @Can
     modules: commerce/ (saas plans, subscriptions, lifecycle, signup, otp, leads, handoff, analytics, retention, odoo,
              billing), cms/, core/media/, site preview, portal/ (Phase 4)
     jobs: lifecycle tick (15 min), billing ops worker, Odoo poll (5 min) + nightly reconcile, scheduled publish (1 min),
           site data refresher (60 s; Phase 3), metrics rollup (Cairo day), retention purge (daily)
     after commit (runInTx / runInPlatformTx) → POST 127.0.0.1:3001/__site/purge {scope, epoch}  + X-ECMS-Site-Key
  ecms-site: platform DB only, pool 2, role ecms_site_ro (SELECT only, CONNECTION LIMIT 5);
             payload LRU 48 MB (byte-bounded) + HTML LRU 64 MB; polls site_state epochs every 15 s;
             /__site/* accepted only from loopback, without X-Forwarded-For/Via, with a valid X-ECMS-Site-Key

  Postgres (shared server; never restarted): ecms_platform (+commerce, cms, site_publications) · ecms_t_<slug> (+site, portal)
  ecms-api ⇄ Odoo  POST {ODOO_API_URL} /ecms/api/v1 (JSON-RPC, publickey + Bearer) — mf_ecms_billing_api (+ _otp bridge)
  Odoo → ecms-api  POST /api/public/billing/odoo-events (@AnyHost @Public; HMAC "doorbell"; host-independent)
                   + ECMS polling of list_events
  Owner → Odoo /ecms/pay/<move>?access_token=… (branded; mf_payment_fawry) → /ecms/pay/return/<ref>
        → https://<center>/admin/subscription?inv=<id>
```

`packages/shared/src/site/paths.ts` holds three lists:
- `SITE_PATHS`;
- `SPA_ROOT_PATHS`, which includes `/admin`, `/signup`, `/subscription`, `/download` and the exact path `/downloads`;
- `LEGACY_CONSOLE_PATHS`.

Contract tests:
- `deploy/caddy/routes.caddy` matches these lists.
- `SITE_PATHS` and the SPA's top-level routes never overlap.
- On :4400, `GET /` on the platform host returns `X-ECMS-Renderer: site`.
- On :4400, `GET` and `POST /__site/purge` through Caddy return 404.

### 1.3 `/admin` with no engine refactor

- `app.config.ts` gains a provider:

  ```ts
  { provide: APP_BASE_HREF, useFactory: () => /^\/admin(\/|$)/.test(location.pathname) ? '/admin' : '/' }
  ```

- **Release order.** The factory works under both `/` and `/admin`. It ships in Release 0, before any Caddy redirect exists. That release writes `VERSION` with the marker `admin-base-capable`.
- `index.html` keeps `<base href="/">`, so assets, `boot/*.js`, `/i18n/*.json` and the lazy chunks resolve exactly as today. **[v]** The transloco loader and the `API.*` paths are absolute.
- **[v]** Engine navigation uses router arrays (`list-view.ts:153`, `form-shell.ts:144`), and pins and notification links store router-level URLs. They get the `/admin` prefix automatically.
- `window.open('/print/…')` (**[v]** `receive-payment.dialog.ts:207`, `refund.dialog.ts:277`) still opens the print pages mounted at the root.
- **Platform host:** Caddy 308-redirects legacy paths, so the console always runs at `/admin/...`.
- **Center hosts:** `/admin` loads the dashboard from Phase 1. In Phase 3 it becomes the staff entry:
  - the site's «دخول المركز» button points to `/admin/login`;
  - `landingUrl()` (`core/auth/landing.ts:16`) returns `/admin` when the app was entered from base `/`, using a single full `location.assign`;
  - root forms (`/m/*`, `/pos`, `/kiosk`, `/r`, `/s`, `/print`, `/login`) keep working.
- **One subscription route.** A top-level router route `subscription` resolves to `/admin/subscription` under the `/admin` base and to `/subscription` under the root base. The center settings section only links to it. p1-0 owns the route.
- **Cross-base links.** Links between `/admin` and `/signup`, and staff links to `/portal/...` (login links and QR codes), are built as **absolute URLs with full page loads**, never `routerLink`. Under base `/admin`, the router would otherwise produce `/admin/portal/...`.
- **`/signup` exists only on the platform host.** A route guard on a center host does a full redirect to `https://ecms.tadreb.live/signup`.
- The paused desktop app (`apps/desktop/src-tauri/src/lib.rs:263` opens `/`) must switch to `/admin` before any center publishes a website. Until then, an unpublished `/` stays the SPA.

### 1.4 How CMS content reaches the renderer, and caching

1. **Platform transactions.**
   - p1-0 adds `runInPlatformTx()` in `core/tenancy/tenant-context.ts`. It sets `c.ptx` and gives the transaction its own after-commit queue.
   - `afterCommit()` (**[v]** `modules/notifications/bus.ts:112`) honours that queue. Today it defers only when `ctx.tx` is set, and only `runInTx()` sets that.
   - The platform branch of `inWriteTx` (**[v]** `registry/scope.ts:81-83` uses a plain `s.conn.transaction()` today) and every commerce, CMS and billing service transaction go through `runInPlatformTx()`.
   - Purge calls, worker wake-ups and notifications therefore fire only after commit, and never after a rollback.
2. **Edit.** Drafts are saved with an optimistic `draft_rev` sent as `If-Match`. A stale save gets 409 `cms_stale_draft`.
3. **Publish.** One `runInPlatformTx()` transaction:
   - inserts an immutable `cms_page_versions` row;
   - moves `published_version_id`;
   - bumps `site_state.epoch` for the scope: `platform`, or `t:<id>` in Phase 3.

   Plan or price changes, global settings and scheduled posts also bump the platform epoch.
4. **Purge.**
   - After commit, the API sends `POST 127.0.0.1:3001/__site/purge {scope, epoch}` with `X-ECMS-Site-Key`. The key is derived from `ECMS_SECRET_KEY` by HKDF.
   - ecms-site re-reads `site_state` until `epoch >= sent`, then evicts.
   - **Protecting the endpoint.** This is not like `/internal/tls-ask`, which is safe only because Caddy never proxies `/internal/*` and the API checks `req.ip` (**[v]** `app-setup.ts:9`, `trust proxy 'loopback'`). Here:
     - every Caddy host block answers `/__site/*` with 404 before the ecms-site upstream;
     - ecms-site rejects any `/__site/*` request that carries `X-Forwarded-For` or `Via`, or that lacks a valid site key.
   - If the purge call fails, ecms-site notices the epoch change on its own within 15 s.
5. **Render.**
   - Marketing: on an epoch change, ecms-site loads all published platform content, the public plans and `platform_settings` into memory (expected under 3 MB).
   - Center sites:
     - `site_publications` rows are loaded lazily per host into an LRU **bounded by bytes** at 48 MB, measured with `Buffer.byteLength` of the payload;
     - each payload is capped at 512 KB;
     - the renderer asserts `payload.tenantId === resolved.id`.
6. **Cache.**
   - **HTML LRU:** 64 MB per process, with a 10-minute safety TTL.
     - Key: `host|lang|path|allowlisted-query|epoch`.
     - `utm_*`, `fbclid` and `gclid` are stripped from the key, but not from the URL, so `site.js` can still read them.
     - Query keys the renderer does not read are ignored.
     - Responses that depend on the query (`/help?q=`, `?sent=1`) are never cached.
     - A test checks that random query strings do not grow the LRU.
   - **Headers:** HTML responses carry `Cache-Control: public, max-age=0, must-revalidate` and a weak ETag, so revisits get a 304.
   - **Assets:** site assets (`?v=`) and `/files/*` are immutable for a year.
   - Uploaded images move to a CDN (DigitalOcean Spaces) in Phase 5 (docs/PHASE5-PLAN.md §C, docs/SITE.md §5.1); the
     pages and the site's own assets stay on the box.
   - Total ecms-site cache memory stays under 160 MB.
7. **Preview** (API, `/__preview/<token>`, on the platform host and, from Phase 3, on center hosts).
   - Tokens are stateless HMACs, keyed by HKDF from `ECMS_SECRET_KEY`. Editor tokens last 5 minutes. A shareable 24-hour link lets the owner review on a phone.
   - Response headers:
     - `Content-Security-Policy: sandbox allow-scripts allow-popups; frame-ancestors 'self'`;
     - `X-Frame-Options: SAMEORIGIN`. Caddy's header becomes `?X-Frame-Options "DENY"` (**[v]** `deploy/Caddyfile:70`) so the API's value wins;
     - `X-Robots-Tag: noindex`.
   - The sandbox gives the frame an opaque origin, so preview content can never touch `/admin` cookies or the API.
   - Fonts under `/media/*` get `Access-Control-Allow-Origin: *`, because a sandboxed frame fetches fonts in CORS mode.
   - The preview updates almost live:
     - an 800 ms autosave reloads the iframe, and the scroll position is restored through `#y=`;
     - clicking a section selects it in the editor through `postMessage`;
     - the parent checks `event.source === iframe.contentWindow` and validates the message against a zod schema.

### 1.5 SEO

- **Every page:**
  - `<title>` and description per language, with character counters in the editor.
  - `rel=canonical`:
    - For a center, it points to `site_settings.canonical_domain` when one is set. That must be a verified custom domain of the same tenant.
    - Otherwise it points to the `<slug>` subdomain.
    - `tenant_domains.is_primary` is **not** used. It keeps its current meaning, "the auto subdomain".
    - There are no redirects, so staff can keep using any host.
  - `hreflang` `ar-EG`, `en` and `x-default` (Arabic). A language is listed only when the page has it enabled and complete.
  - Open Graph and Twitter tags. The OG image is a **1200×630 JPEG** variant, for WhatsApp and Facebook compatibility.
  - `<html lang dir>`.
- **JSON-LD:**
  - Platform: `Organization`, `WebSite`, `SoftwareApplication` with `Offer`s built from live EGP prices (VAT included), `FAQPage`, `BlogPosting`, `BreadcrumbList`.
  - Center: `EducationalOrganization` (address, phone, logo, `sameAs`), `Course` with `hasCourseInstance.courseSchedule`, `Person` for public teachers (never their phones), `FAQPage`.
- **`sitemap.xml` per host**, with `lastmod` and `xhtml:link` alternates.
- **`robots.txt`:**
  - platform: disallow `/admin`, `/signup`, `/api`, `/__preview`;
  - center: disallow `/admin`, `/login`, `/subscription`, `/m/`, `/pos`, `/kiosk`, `/print`, `/r/`, `/s/`, `/portal`, `/api`, `/__preview`;
  - unpublished center: `Disallow: /`.
- **Status codes:**
  - real 404s, with an editable 404 page;
  - `cms_redirects` gives 301s, created automatically when a slug changes;
  - trailing slashes are normalized with a 301;
  - unavailable centers return 503 with `Retry-After` and noindex.
- **Verification meta tags:** allowlist only (`google-site-verification`, `facebook-domain-verification`, `msvalidate.01`).
- **Copy:** every Arabic string follows `docs/ARABIC-STYLE.md` (Egyptian Modern Standard Arabic). Numbers go through `num()` so they read left-to-right. Prices use «ج.م».

### 1.6 Analytics, consent and CSP

- **Consent banner** (in `site.js`; texts editable and bilingual):
  - three buttons: «قبول الكل», «رفض الكل», «تخصيص». **Owner's decision, 2026-10-25:** «قبول الكل» is the primary
    button (filled; ink, not the signal red); «رفض الكل» and «تخصيص» stay secondary. All three keep the same size and
    stay fully visible, rejecting stays one click, and nothing is pre-ticked. Consent is never on by default (the owner
    rejected that after legal advice);
  - **asking before signup:** a visitor with no answer for the current version who follows a same-origin `/signup` link
    (any language prefix or query) on the platform host is held on the page; the banner shows the line «قبل المتابعة إلى
    التسجيل، اختر إعدادات ملفات تعريف الارتباط.» and takes the focus. Any choice (accept, reject, or save in the dialog)
    is stored as usual and then follows the link with the session's tags; closing the dialog without saving returns to
    the banner. Without JS the link works as before. The line is a UI prompt (site-kit chrome), not a consent text;
  - categories: necessary, analytics, marketing;
  - stored in the cookie `ecms_consent=v<ver>.<a><m>.<ts>` for 180 days;
  - withdrawn through the footer link «إعدادات ملفات تعريف الارتباط».
- **First-party relay, no third-party JavaScript:**
  - **Endpoint.** After consent, `site.js` sends `POST /api/public/collect` with `{event, page, referrer, utm, consent}`.
    - `/api/public/collect` and `/api/public/rum` are in `isPublicPath()` with `@AnyHost()`.
    - The host is recorded only as a string (`platform` or `center`). There is no tenant resolution and no tenant pool.
  - **Identifiers.**
    - The first-party cookie `_ecms_cid` (random, set only with analytics consent, 180 days) identifies the visitor. It is deleted when consent is withdrawn, and the server ignores events that arrive without consent.
    - `fbp` and `fbc` are derived only with marketing consent. `fbc` comes from `fbclid` at landing.
  - **Forwarding.** The API forwards events through a bounded in-memory queue to the **GA4 Measurement Protocol** and the **Meta Conversions API**. The `api_secret` and access token are sealed in `platform_secrets`.
  - **Events:**
    - `page_view` and `generate_lead`;
    - `sign_up`/`StartTrial`, sent by the server when signup completes, using the cid captured at the start of `/signup`;
    - `purchase`/`Subscribe` from Phase 2, sent when an invoice is paid.
  - **Documented limitation:** Measurement Protocol does not fully replace gtag. It has no automatic engagement or demographic data, which is acceptable for funnel and conversion reporting.
  - **Center hosts never load third-party scripts.** Per-center analytics through the same relay is a later option.
- **Core Web Vitals monitoring:** a PerformanceObserver for LCP, CLS and INP inside `site.js`, sampled at 20%, with no cookie and no identifier. It posts to `POST /api/public/rum`, which feeds `web_vitals_daily`.
- **CSP for site pages.** ecms-site sets it on each response. Caddy adds its own only when none is present (`?Content-Security-Policy`).

  ```
  default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;
  font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none';
  frame-ancestors 'none'; upgrade-insecure-requests
  ```

  - `frame-src https://www.youtube-nocookie.com https://www.google.com` is added only on pages that contain a video or map facade. The frame loads on click.
  - **Facades load no third-party images.** `img-src` stays `'self' data:`.
    - Video posters: when a section is saved, the API fetches the YouTube thumbnail once into `cms_media`/`site_media`. Only `https://i.ytimg.com/vi/<id>/hqdefault.jpg` is allowed, with `<id>` matching `^[A-Za-z0-9_-]{11}$`, no redirects and a size cap. The editor can require an uploaded poster instead.
    - Maps show a self-hosted placeholder image.
  - There are **no inline scripts**. Configuration travels in `<script type="application/json" id="ecms-site">`, and JSON-LD is a data block.
  - **Accepted deviation (Phase 1 integration): `/signin`** (not its find view `?find=1`) adds the center hosts to
    `form-action`: `https://*.<TENANT_BASE_DOMAIN>` (development `http://*.<base>:*`). Its sign-in form is a GET that
    answers 302 to the center's `/admin/login`, and browsers enforce `form-action` on a form's redirect target too, so
    `'self'` alone blocked the sign-in (found by the front-door e2e). Only that view gains it; every other page keeps
    the policy above exactly.
  - The SPA CSP stays exactly as it is.
- **Referrer-Policy** on site pages: `strict-origin-when-cross-origin`. The API keeps helmet's `no-referrer`.

### 1.7 Experience budgets (acceptance gates)

- **Lighthouse mobile** on home and pricing: Performance ≥ 95, Accessibility ≥ 95, SEO 100, Best Practices ≥ 95.
- **Core Web Vitals** (mid-range Android, 4G emulation): LCP ≤ 2.0 s, CLS ≤ 0.05, INP ≤ 200 ms.
- **Sizes, gzipped:** HTML ≤ 40 KB, CSS ≤ 45 KB, JS ≤ 15 KB.
- **Images:** `srcset`/`sizes` with explicit width and height; `fetchpriority=high` on the hero; lazy loading everywhere else.
- **WCAG 2.2 AA:** landmarks, skip link, visible focus, 44 px tap targets, `prefers-reduced-motion` respected, contrast-checked theme tokens. axe reports 0 serious issues.

---

## 2. Data model

**Rules for every migration:**
- Money is `numeric(12,2)`. Billing periods are Africa/Cairo **dates**.
- Bilingual text is `jsonb {ar,en}` (type `L`).
- Idempotent: `IF NOT EXISTS`, constraint checks, `ON CONFLICT DO NOTHING`.
- A NOWAIT lock preamble (the `drizzle/tenant/0012_admin_kiosk.sql` pattern) whenever an existing table is altered or referenced by a new FK.
- **Expand-only**, so the previous release runs on the new schema and rollback is a symlink switch. A CI job proves this: it boots the previous API release on the migrated schema and runs the smoke test.
- Each migration gets an integration spec that runs it twice (`migration-00xx.int.spec.ts`).
- Grants to `ecms_site_ro` are wrapped in a guarded block:

  ```
  DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ecms_site_ro') THEN
      GRANT USAGE ON SCHEMA public …; GRANT SELECT …;
    END IF;
  END $$
  ```

- Platform-DB service writes run inside `runInPlatformTx()` (§1.4).

### 2.1 Platform DB: `drizzle/platform/0002_sales_cms.sql` (Phase 1)

| Table | Key columns and constraints |
|---|---|
| `tenants` (+cols) | `access text NOT NULL DEFAULT 'full' CHECK (access IN ('full','read_only','billing_only'))`; `source text NOT NULL DEFAULT 'console'` (console or signup); `signup_id uuid NULL`. **[v]** `TenantRecord = tenants.$inferSelect`, so the resolver cache picks the columns up automatically. The legacy `plan` column is written `'trial'` for every new row and is never read. |
| `platform_admins` (+cols) | `role text NOT NULL DEFAULT 'owner' CHECK IN ('owner','sales','support','accounting','content')`; `phone`; `totp_sealed`, `totp_enabled bool`, `recovery_hashes text[]` (used from Phase 2) |
| `platform_settings` | `key text PK`, `value jsonb` (zod-validated per key), `version`, `updated_at/by`. `ecms_site_ro` can read this table, so **no zod schema here may contain a secret**, and a CI check enforces it. Keys: see the list after this table. |
| `platform_secrets` | `key PK` (`odoo.secret`, `odoo.callback_secret`, `ga4.api_secret`, `meta.capi_token`), `sealed` (secret-box `v1.*`, AAD `ecms:platform-secret:<key>`), `kid`, `updated_at/by`. Write-only. Never granted to `ecms_site_ro`. |
| `plans` | `id`, `code UNIQUE CHECK ^[a-z][a-z0-9_]{1,30}$`, `name L`, `tagline L`, `features jsonb [{icon, text L}]`, `billable bool`, `is_public bool`, `trial_days smallint`, `highlight bool`, `limits jsonb {}` (stored, not enforced), `sort`, `active` |
| `plan_prices` | `id`, `plan_id FK`, `period CHECK IN ('month','year')`, `amount_gross numeric(12,2) CHECK > 0` (includes 14% VAT), `currency 'EGP'`, `active`, `valid_from`, `odoo_product_code`. Partial unique `(plan_id, period) WHERE active`. **Immutable once referenced**: an edit inserts a new row. |
| `subscriptions` | `id`, `tenant_id UNIQUE FK`, `plan_id`, `billing_mode CHECK IN ('free','invoice')`, `price_id NULL`, `next_price_id NULL`, `period NULL`, `state CHECK IN ('trialing','active','past_due','read_only','locked','cancelled','ended')`, `trial_ends_at date`, `current_period_start/end date` (end inclusive), `grace_ends_at`, `read_only_ends_at`, `locked_ends_at`, `cancel_at_period_end bool`, `exempt_until date`, `pay_offered_at timestamptz` (for trials: the first delivered "subscribe now" reminder or subscribe-page view), `version int` (optimistic), timestamps. Indexes on `state`, `current_period_end`, `trial_ends_at`. |
| `subscription_events` | Append-only: `id bigint`, `subscription_id`, `tenant_id`, `at`, `kind` (trial_started, invoice_issued, paid, period_extended, state_changed, shadow_transition, admin_override, reminder_sent, backfill_founding, env_switch_cancel, …), `from_state`, `to_state`, `actor` (`system`\|`admin:<id>`\|`owner:<userId>`\|`odoo`), `reason`, `shadow bool`, `details jsonb` (no personal data). Index `(tenant_id, at desc)`. |
| `signups` | `id uuid PK`, `status CHECK IN ('started','otp_sent','verified','awaiting_approval','provisioning','done','failed','rejected','expired')`, `phone_e164`, `owner_name`, `center_name_ar/en`, `slug`, `slug_reserved_until`, `governorate`, `students_range`, `plan_code`, `period_pref`, `consents jsonb {terms, privacy, marketing, versions, at}`, `utm jsonb`, `cid`, `lead_id`, `tenant_id`, `ip_hash`, `error`, **`owner_password_hash NULL`**, timestamps. Index `(phone_e164, created_at)`. Partial unique `slug WHERE status IN ('started','otp_sent','verified','awaiting_approval','provisioning')`. See the password note after this table. |
| `otp_challenges` | `id uuid PK`, `purpose CHECK IN ('signup','find_center','portal_login')`, `tenant_id NULL`, `phone_hash` (HMAC; **never the raw phone**, which passes to Odoo only in memory), `code_hmac` (HMAC-SHA256 of challenge id and code, key derived from `ECMS_SECRET_KEY`), `attempts`, `max_attempts 5`, `expires_at`, `send_count` (part of the Odoo idempotency key), `last_sent_at`, `channel`, `delivery_status`, `delivery_reason`, `ip_hash`, `verified_at`, `consumed_at`, `created_at`. Indexes `(phone_hash, created_at desc)`, `(ip_hash, created_at desc)` and `(purpose, created_at)` for the budgets. Purged after 7 days. The limits are counted in the DB, so they survive restarts. **[v]** The throttler is in-memory (`auth.module.ts:22`). |
| `auth_handoffs` | `jti_hash PK`, `tenant_id`, `user_login`, `signup_id`, `expires_at` (120 s), `used_at` |
| `leads` | `id`, `number`, `kind CHECK IN ('demo','contact','pricing','assisted_signup','signup_abandoned')`, `status CHECK IN ('new','contacted','demo_scheduled','qualified','won','lost','spam')`, `name`, `phone_e164`, `email`, `center_name`, `governorate`, `students_range`, `message`, `preferred_time`, `source_path`, `utm`, `lang`, `consent jsonb`, `assigned_to FK platform_admins`, `next_follow_up_at`, `tenant_id`, `signup_id`, `ip_hash`, `search_text` (normalized), `closed_at`, timestamps. Lead form limits are counted in the DB. |
| `lead_activities` | `id`, `lead_id`, `at`, `admin_id`, `kind` (note, call, whatsapp, status, demo), `body`, `due_at` |
| `cms_pages` | `id`, `slug UNIQUE`, `kind CHECK IN ('home','features','feature','pricing','contact','demo','about','legal','landing','system_404','system_500','standard')`, `title L`, `nav jsonb {header, footer, order}`, `langs text[] DEFAULT {ar,en}`, `draft jsonb {sections[], seo}` (≤ 256 KB check), `draft_rev int`, `draft_updated_at/by`, `published_version_id`, `publish_at`, `legal_version`, `status`, timestamps |
| `cms_page_versions` | `id`, `page_id`, `version_no`, `doc jsonb` (immutable), `published_at/by`, `note`. Unique `(page_id, version_no)`. The last 30 are kept. |
| `cms_globals` | `key PK` (`nav`, `footer`, `seo_defaults`, `announcement`, `consent_texts`, `contact`, `social`, **`signup_texts`**: headline, consent labels linked to legal versions, success text, all bilingual), `draft`, `draft_rev`, `published`, `published_at/by` |
| `cms_posts` | `id`, `kind CHECK IN ('blog','help')`, `slug`, `category_id`, `title L`, `excerpt L`, `body_md L` (draft), `body_published L`, `cover_media_id`, `author_name L`, `tags text[]`, `seo jsonb`, `langs`, `status CHECK IN ('draft','scheduled','published','archived')`, `publish_at`, `published_at`, `featured`, `search_text`. Unique `(kind, slug)`. |
| `cms_categories` | `id`, `kind`, `slug`, `name L`, `description L`, `icon`, `sort`, `active`. Unique `(kind, slug)`. |
| `cms_redirects` | `from_path PK`, `to_path`, `code CHECK IN (301,302)`, `auto bool`. No hit counter: ecms-site is read-only. Hits can be counted later from the access log. |
| `cms_media` | `id`, `sha256 UNIQUE`, `mime CHECK IN ('image/png','image/jpeg','image/webp')` (no SVG), `width`, `height`, `bytes`, `variants jsonb [{w, sha256, bytes, path}]`, `og_variant`, `alt L`, `focal jsonb`, `source` (upload or `youtube_poster`), `created_by/at`, `deleted_at` |
| `site_state` | `scope_key PK` (`platform`; `t:<id>` from Phase 3), `epoch bigint`, `published_at` |
| `web_vitals_daily` | `(day, host_kind, page_type, metric) PK`, `p75`, `count` |
| `platform_metrics_daily` | `day PK`, `metrics jsonb` (mrr_gross/net, arr, paying, trialing, past_due, read_only, locked, signups, conversions, churned, collected) |
| `ops_alerts` | `id`, `kind`, `severity`, `subject`, `details`, `first_at`, `last_at`, `count`, `acked_by/at`. Kinds: provisioning failure, OTP failure rate, OTP budget at 80% per purpose, reserved-slug collision, purge failure, tenant without subscription; from Phase 2 also reconciliation, callback and env switch. |

**`platform_settings` keys:**
- `signup`: `{mode, hourlyCap 5, dailyCap 25}`.
- `lifecycle`: the timers in §4.
- `enforcement`: `'off'|'shadow'|'on'`.
- `billing`: `{enabled, testTenantIds: int[]}`. The environment comes only from the env var `ODOO_ENV` and is shown read-only.
- `analytics`: `{ga4Id, pixelId, enabled flags}`.
- `otp`: `{ttlSec 300, portalChannels, budgets: {signup 300, find_center 300, portalPerCenterDaily}, alertAtPct 80, smsTemplate L}`. The SMS template must contain `{{code}}`, which is validated.
- `brand`.
- `founding_cutoff`: a timestamp written once by 0002.

**Passwords in `signups`.**
- No plaintext password is ever stored.
- In **instant** mode the password is entered after the phone is verified and goes straight to `TenantsService.create()`. It is never stored in `signups`.
- In **assisted** mode, `owner_password_hash` holds a scrypt hash, the same format as `auth/password.ts`.
  - It is passed to `create()` through a new `ownerPasswordHash` input variant, which seeds a pre-hashed owner.
  - It is set to NULL when the signup reaches `done`, `rejected` or `expired`.

**Backfill inside 0002** (idempotent):
- **Cutoff.** `INSERT INTO platform_settings (key, value) VALUES ('founding_cutoff', to_jsonb(now())) ON CONFLICT DO NOTHING`.
- **Plans:**
  - `founding`: free, hidden, `trial_days 0`;
  - `standard`: billable, public, 14-day trial, with **no price rows**. The pricing block shows «تواصل معنا» until prices exist.
- **Subscriptions.** One `subscriptions` row for every tenant that is not archived, has `created_at < founding_cutoff` and has no subscription yet: `plan=founding`, `billing_mode='free'`, `state='active'`, no period end, plus a `backfill_founding` event. In production that is exactly `demo` and `ibrahiemel-tatawy`. A center created later, for example by an older release after a rollback, is never stamped founding.
- **Startup check.** Any tenant without a subscription raises the `ops_alert` `tenant_without_subscription`. The check never creates a subscription by itself.
- **Defaults.** Default `platform_settings` rows, and `role='owner'` for existing admins.
- **Search.** `ecms_norm()` is copied into the platform DB for search over leads, posts and help.
- **Seed content** comes from `cli/cms-seed.ts`. `cli/migrate.ts` calls it when `cms_pages` is empty (C1 owns that call).

**Retention** (`commerce/retention.job.ts`, daily; documented in `docs/PRIVACY.md`):

| Data | Purge after |
|---|---|
| Leads marked lost or spam | 24 months after `closed_at` |
| Signups that failed, were rejected or expired | 90 days |
| `otp_challenges` | 7 days |
| `ip_hash` (all tables) | Computed with a salt that rotates daily (HKDF from `ECMS_SECRET_KEY` and the Cairo date), so it cannot be linked across days |
| `_ecms_cid` | 180 days. Deleted when consent is withdrawn. |
| `web_vitals_daily` | Aggregates only, no identifiers. Kept 24 months. |

**Read-only role for `ecms-site`.**
- **One-time DBA step, with no restart:**
  - `CREATE ROLE ecms_site_ro LOGIN NOCREATEDB CONNECTION LIMIT 5`;
  - one `pg_hba.conf` line, then `SELECT pg_reload_conf()`;
  - `GRANT CONNECT ON DATABASE ecms_platform TO ecms_site_ro`. **[v]** The docs say PUBLIC is revoked on our databases (`docs/design/backend-infra.md:566`).
- **Grants in 0002** (guarded block):
  - `USAGE` on schema `public`;
  - `SELECT` on `cms_*` (except nothing secret), `plans`, `plan_prices`, `site_state` and `platform_settings`;
  - **column-level** `SELECT (id, slug, status, access, name_ar, name_en)` on `tenants`. `settings` (which holds `pendingOwner.passwordHash`) and `owner_phone` stay hidden;
  - `SELECT (domain, tenant_id, verified_at)` on `tenant_domains`.
- The `site_publications` grant is in §2.3's migration (planned `0004`, shipping as `0007`).
- `deploy/local-init.sql` creates the role locally, so dev and CI exercise the same grants.
- **Fallback** if no role can be created: the app role with `default_transaction_read_only=on`. That guards against bugs only, not against a compromise.

### 2.2 Platform DB: `0003_odoo_billing.sql` (Phase 2)

> **Numbering (Phase 1 integration, then the Phase 1 finish):** `0003` went to `0003_otp_sms_template.sql` (data only:
> the one-SMS OTP template) and `0004` to `0004_signup_lang.sql` (`signups.lang`, §5.4: the signup's language becomes
> the owner's). This migration ships as the next free number (`0005_odoo_billing.sql`) and §2.3's as
> `0007_site_publications.sql` (`0006` went to the Q1 hotfix `0006_help_placeholders.sql`, data only); the planned
> names below stay as written.

| Table | Columns and constraints |
|---|---|
| `billing_customers` | **PK `(tenant_id, environment)`**, `ecms_ref` (`ecms:<instance>:<env>:<tenantId>`), `odoo_partner_id`, `legal_name`, `tax_id`, `national_id`, `email`, `phone_e164`, `address jsonb {governorate, city, street}`, `lang`, `sync_hash`, `synced_at`, `sync_error` |
| `billing_invoices` | `id uuid PK` (equals `ecms_invoice_ref` in Odoo), `number` (`SUB-2026-000123`, sequence `billing_invoice_no_seq`), `tenant_id`, `subscription_id`, `kind CHECK IN ('initial','renewal','reactivation','manual')`, `plan_id`, `price_id`, `period`, `period_start`, `period_end` (fixed at issue, never shifted), `expected_gross`, `currency`, `state CHECK IN ('pending','open','paid','cancelled','credited','failed')`, `cancel_reason` (`lock`, `plan_change`, `env_switch`, `admin`), `environment`, `odoo_move_id`, `odoo_name`, `amount_total`, `amount_untaxed`, `amount_tax`, `amount_residual`, `odoo_payment_state`, `pay_url` (sensitive, never logged), `pending_reference jsonb {method, reference, expires_at}`, `due_date`, `offered_at`, `paid_at`, `last_pulled_at`, `reconcile_status`, timestamps. Constraints: see the list after this table. |
| `billing_payments` | `id`, `invoice_id`, `odoo_payment_ref UNIQUE`, `amount`, `method CHECK IN ('card','pay_at_fawry','wallet','myfawry','bank','manual','other')`, `provider_reference`, `paid_at` |
| `billing_ops` | Outbox and intent store, in the LMS style: `id`, `kind` (upsert_customer, upsert_product, create_invoice, cancel_invoice, credit_invoice, cancel_pending_reference, pull_invoice, send_notification), `subject_ref`, `op_key UNIQUE` (`ecms-<env>-<kind>-<id>-<seq>`), `params`, `state CHECK IN ('pending','in_flight','in_doubt','done','failed','dead')`, `attempts`, `next_attempt_at`, `lease_until`, `lock_token`, `last_error`, `result` |
| `billing_events` | `id`, `source ('callback','poll','return','reconcile','admin')`, `event_id UNIQUE NULL`, `type`, `invoice_ref`, `received_at`, `signature_ok`, `processed_at`, `outcome` (no personal data) |
| `billing_calls` | Call log copied from `lms_events`: `at`, `callname`, `code`, `ms`, `replayed`, `op_key`, `outcome` |
| `billing_cursor` | Singleton: `environment`, `list_events_cursor`, `last_ping_at`, `last_ping_ok` |

**`billing_invoices` constraints:**
- partial unique **`(environment, subscription_id, period_start) WHERE state NOT IN ('cancelled','credited','failed')`**;
- partial unique **`(environment, subscription_id) WHERE state IN ('pending','open')`**, so there is at most one open invoice per environment;
- CHECK `period_end >= period_start`.

> **As built at p2-0 (`0005_odoo_billing.sql`, adjusted to `docs/ODOO-ECMS-API.md` v1.1; details in docs/CONTRACTS.md
> «Phase 2 (billing) — step 0»):** `billing_invoices.id` is an integer (the engine model `saas-invoice` needs integer
> ids, like `signups.id` / `public_id`) and the uuid sent to Odoo is **`ref`**; added `invoice_date`, `odoo_state`,
> `overpaid_amount`, `pdf_url` (secret-bearing like `pay_url`), `pay_clicked_at`, `created_by`, a CHECK `due_date >=
> invoice_date` and a unique `(environment, odoo_move_id)`; `cancel_reason` also takes `owner` and `odoo`;
> `billing_payments` is unique per `(invoice_id, odoo_payment_ref)` (one Odoo payment may settle two invoices) with
> `payment_date`; `billing_customers` adds `legal_name_en` and `updated_by`; `billing_ops` adds `environment`,
> `tenant_id`, `invoice_id` and coalesces pending pulls; `billing_events` adds `environment` and `occurred_at`;
> `billing_calls` adds `environment`, `error`, `dry_run`; `billing_cursor` is a row `id = 1` with the last poll /
> callback / reconciliation. `ecms_site_ro` gets nothing (a guarded REVOKE).

### 2.3 Platform DB: `0004_site_publications.sql` (Phase 3)

- `site_publications`:
  - `tenant_id PK`, `version int`, `published bool`;
  - `payload jsonb`, with a CHECK `pg_column_size(payload) <= 1048576` (1 MiB of jsonb: a backstop; the API caps the payload's compact JSON at 512 KB, which jsonb stores 12–22% bigger). It holds the settings, theme, canonical domain, 404 and 503 texts, published pages and whitelisted data (courses, teachers, schedule);
  - `data_refreshed_at`, `published_at`, `prev_payload` (one-step rollback).
- `site_refresh_queue(tenant_id PK, dirty_since)`: durable dirty marks, written after commit by the tenant hooks.
- A guarded block grants `SELECT` on `site_publications` (not `site_refresh_queue`) to `ecms_site_ro`.

> **As built at p3-0 (`0007_site_publications.sql`; docs/CONTRACTS.md «Phase 3 — step 0»):** + `payload_bytes`,
> `prev_version` (+ `prev_payload`, the same cap) and `updated_at`; versions only grow (a rollback republishes the
> previous payload as a new version: CHECK `prev_version < version`); `published` needs a payload; the renderer role
> gets COLUMN grants on the live columns only (never `prev_payload`) and nothing of the queue (a guarded REVOKE).
> `site_refresh_queue` + `reason`, `attempts`, `lease_until`, `last_error`. The payload is `CenterSitePayload`
> (`@ecms/shared` site/center-dto.ts).

### 2.4 Tenant DB: `0013_center_site.sql` (Phase 3; **new tables only**)

The NOWAIT preamble covers `groups` and `teachers`, which the new FKs reference.

| Table | Columns |
|---|---|
| `site_settings` (singleton, `id=1` CHECK) | `enabled bool DEFAULT false`, `theme_key`, `tokens jsonb {primary, accent, radius, fontPair}` (validated, contrast-checked to AA), `langs text[] DEFAULT {ar}`, `header jsonb`, `footer jsonb`, `contact jsonb {address L, phones[], whatsapp, map {lat, lng, url}, hours}`, `social`, `seo_defaults`, `canonical_domain` (see note), `not_found_text L`, `unavailable_text L`, `show_fees bool DEFAULT false`, `show_seats bool DEFAULT true`, `auto_publish_groups bool DEFAULT false`, `powered_by bool DEFAULT true`, `draft_rev`, `updated_at/by` |
| `site_pages`, `site_page_versions` | Same shape as `cms_pages` and `cms_page_versions`. Kinds: home, courses, teachers, about, contact, gallery, results, news, custom. At most 20 custom pages. |
| `site_media` | Same as `cms_media`, plus the quota (default 300 MB / 300 assets, from `plans.limits`) |
| `teacher_profiles` | `teacher_id PK FK CASCADE`, `visible bool DEFAULT false`, `slug UNIQUE`, `display_name L`, `headline L`, `bio_md L`, `photo_media_id`, `photo_consent_at/by`, `qualifications jsonb [L]`, `years_experience`, `sort`, `updated_at/by` |
| `group_public` | `group_id PK FK CASCADE`, `visible bool DEFAULT false`, `title L`, `description L`, `cover_media_id`, `show_fee bool NULL` (NULL = inherit), `sort`, `updated_at/by` |
| `site_inquiries` | `id`, `kind ('inquiry','registration')`, `status CHECK IN ('new','contacted','enrolled','closed','spam')`, `student_name`, `guardian_name`, `phone_e164`, `guardian_phone_e164`, `grade_id`, `subject_id`, `group_id`, `message`, `source_path`, `utm`, `consent jsonb`, `ip_hash`, `assigned_to`, `notes`, `student_id`, `search_text`, timestamps. Purged 12 months after closing. Limits are counted in the DB. |
| roles (data only) | System `admin` gains `site:edit`, `site:publish`, `inquiry:read`, `inquiry:manage`. The reception role gains `inquiry:read`, `inquiry:manage`. Same idempotent `UPDATE … WHERE NOT (x = ANY(permissions))` as 0012, mirrored in `SEEDED_ROLES` and `SPECIAL_PERMS` (**[v]** `packages/shared/src/perms.ts:9,115`). |

`canonical_domain` is the only source of the canonical domain. It must be a verified custom domain of this center, and it is copied into the `site_publications` payload. `tenant_domains.is_primary` is never changed.

> **As built at p3-0 (`0013_center_site.sql`; docs/CONTRACTS.md «Phase 3 — step 0», Deviations):** the `site_settings`
> singleton is inserted by the migration (the site off, fees hidden, English off, the 404 / 503 texts); page kinds also
> `schedule` and `register`; `group_public.slug` (unique, for `/courses/<slug>`) and `site_media.total_bytes` (the
> quota) added; `site_inquiries` keeps plain ids (no foreign keys: no lock on the hot tables) plus `lang`; the inquiry
> permissions are the engine model's — `inquiry:read` = `site-inquiry:read`, `inquiry:manage` = `site-inquiry:update`
> (+ `:export`) — and "the reception role" is the seeded `secretary`; consent is a per-item `guardianConsent` toggle +
> a server-written `consentStamp` (a gallery has a section-level «تظهر فيها صور طلاب»).

### 2.5 Tenant DB: `0014_portal.sql` (Phase 4)

| Table | Columns |
|---|---|
| `portal_settings` (singleton) | `enabled bool DEFAULT false`, `allow_guardians bool DEFAULT true`, `allow_students bool DEFAULT false` (decided at the Phase 4 integration; was true), `allowed_statuses text[] DEFAULT {active}`, `sections jsonb {attendance, marks, results, exams, schedule, lms, balance:false, receipts:false}`, `channels text[] DEFAULT {whatsapp, sms}`, `daily_otp_cap`, `notice_version` |
| `portal_identities` | `id`, `phone_e164 UNIQUE`, `status`, `token_version`, `failed_otps`, `locked_until`, `accepted_notice_version`, `accepted_at`, `lang`, `last_login_at`, `created_at` |
| `portal_sessions` | Same shape as `user_sessions` (`token_hash UNIQUE`, `family_id`, `expires_at` 60 days, `revoked_at`), plus `device_label`, `ua_hash`, `ip_hash`, `last_used_at` |
| `portal_contacts` | `id`, `student_id FK`, `phone_e164`, `relation`, `added_by`, `created_at`. UNIQUE `(student_id, phone_e164)`, for a second guardian. |
| `portal_blocks` | `(phone_e164, student_id) PK`, `by`, `at`, `reason` (revocation) |
| `portal_login_links` | Staff-issued one-time links: `token_hash`, `phone_e164`, `created_by`, `expires_at` (24 h), `used_at` |
| `portal_access_log` | `id bigint`, `identity_id`, `student_id`, `route_key`, `at`. Purged after 180 days. |
| permission | `portal:manage` (admin role) |

- Portal OTP challenges use the platform `otp_challenges` table with `tenant_id`. That keeps one OTP code path, with the `portal` budget derived from the per-center caps.
- Portal phone matching uses the indexed `students.phone` and `students.guardian_phone` plus `portal_contacts`. **`students.whatsapp` is not used**, because it has no index (**[v]** `tenant.schema.ts`) and this migration adds none to the hot `students` table.

> **As built at p4-0 (`0014_portal.sql`; docs/CONTRACTS.md «Phase 4 (portal) — step 0», Deviations):** the
> `portal_settings` singleton is inserted by the migration (the portal OFF); `channels` became `sms_fallback` (false:
> WhatsApp first, SMS only when the center allows it), the money pair one `show_money` (false), `notice_version` the
> shared versioned `PORTAL_PRIVACY_NOTICE`, and the processor notice is three columns with a DB check (`enabled` only once
> accepted); `daily_otp_cap` 50 (≤ 5000). `portal_identities` has no `failed_otps` / `locked_until`: failures are counted
> in a new `portal_auth_attempts` (phone / ip HMACs) so an unknown phone is locked like a known one. `portal_blocks` has
> an `id` (UNIQUE phone + student; `blocked_by` / `blocked_at`); `portal_login_links` + `student_id` (plain) and
> `created_at`. Permissions: `portal:manage` (admin) **and `portal:access`** (admin + the front desk `secretary`: the
> student page's panel). The OTP purpose is Phase 1's `portal_login`; the center's cap lowers the platform's per-center
> budget. The platform's availability (platform setting `portal`, default none) comes before the center's switch.

### 2.6 Shared contracts (written only by the step-0 commits)

- **Naming rule.** No bare `billing.*` or `plans` identifiers in shared exports. Those names belong to student-fee billing (**[v]** `API.billing` at `routes.ts:69`, `registry/billing.ts`, `/api/plans/preview`).
  - SaaS types use the `Saas` prefix (`SaasPlanDto`, `SaasPriceDto`).
  - Engine models are `saas-plan`, `saas-plan-price`, `saas-subscription`, `saas-invoice`, `saas-payment`.
  - Notification kinds are `subscription.*` only.
  - A compile-time check fails the build if `packages/shared/src/index.ts` re-exports a duplicate name.
- `packages/shared/src/commerce.ts`: plan and price DTOs, `SUBSCRIPTION_STATES`, `ACCESS_MODES`, the pure `nextSubscriptionState()` and `accessFor(state)`, signup, OTP, lead and handoff DTOs, error codes.
- `site/{blocks,center-blocks,themes,paths,seo,richtext,preview-protocol,dto}.ts`.
- `platform-perms.ts` (`PLATFORM_ROLES` → permissions).
- `saas-billing.ts` (Phase 2) and `portal.ts` (Phase 4).
- **`routes.ts`:**
  - `API.saas.*`: public plans, signup, find-center, subscription, checkout, Odoo events;
  - `API.platform.*` additions: dashboard, badges, CMS, leads, settings, secrets, integrations, subscription overrides;
  - `API.publicSite.*`: leads, collect, rum.
- **Other updates:** `testids.ts`, `notifications.ts` (`subscription.*`, `inquiry.new`), and `registry/platform.ts`. The `plan` field is removed from the `tenant` model there (**[v]** `registry/platform.ts:23`).
- **`api.ts` `RESERVED_SLUGS` gains:**
  - `blog`, `pricing`, `signup`, `signin`, `login`, `portal`, `billing`, `pay`, `files`, `media`, `assets`, `support`, `account`, `dashboard`, `sites`, `preview`, `docs`, `console`, `sandbox`, `odoo`, `tadreb`, `sales`, `subscription`;
  - not `en` or `ar`: they can never be slugs, because **[v]** `SLUG_RE` needs 3 or more characters;
  - `demo` stays allowed, because it is a live center.
- **`docs/ARABIC-STYLE.md` additions** (p1-0):
  - glossary entry «اشتراك المركز»;
  - a "public-site CTA" rule: marketing-site CTAs may use the imperative («ابدأ تجربتك المجانية», «احجز عرضًا توضيحيًا», «تواصل معنا»), while in-app buttons always use the verbal noun.

---

## 3. Odoo integration

### 3.1 Addons (existing `addons_path` families, with their own git history)

**A. `$O/mediafish/mediafish_ecms_app/mf_ecms_billing_api`**
- **Depends on** `account`, `account_payment`, `payment` and `portal`. `l10n_eg` and `mf_payment_fawry` are *soft* dependencies detected at runtime, so CI can use `payment_demo` (**[v]** present in `odoo/addons`).
- **Skeleton** copied from `mf_lms_api_developer`:
  - the controller's 7-step validation (`controllers/developer_api.py:78-136`);
  - `pk_` keys with a salted secret hash;
  - constant-time comparison;
  - identical errors for an unknown key and a bad secret.
- **Models:**

  | Model | Purpose |
  |---|---|
  | `mf.ecms.billing.client` | `public_key`, `secret_hash`, `production_enabled`, `company_id`, `sandbox_company_id`, `journal_id`, `sandbox_journal_id`, `tax_id`, `sandbox_tax_id`, `provider_ids`, `callback_url`, `callback_secret` (`base.group_system` only), `return_url_regex` (default `^https://([a-z0-9-]+\.)?ecms\.tadreb\.live/`), `allowed_ips`, `otp_app_id` (`mf.mobile_app`) |
  | `mf.ecms.billing.request` | Idempotency: unique `(client, key)`, `params_hash`, sanitized response. Garbage-collected after 30 days. For `send_otp` it stores **no request or response body**, and `params_hash` is computed with `code` removed. |
  | `mf.ecms.billing.log` | Audit with **explicit redaction**: `data.code` removed, phones masked as `+2010****1234`. **[v]** The LMS log stores whole payloads (`developer_api.py:157-177`), so that code must not be copied as is. |
  | `mf.ecms.billing.event` | Outbox |

- **Field extensions:**
  - `res.partner.ecms_ref`, with a **global unique index**. The value `ecms:<instance>:<env>:<tenantId>` includes the instance and the environment, so it stays unique even though partners usually have `company_id` NULL.
  - `account.move.ecms_invoice_ref` (unique where set), `ecms_period_start/end`, `ecms_return_url`, `ecms_environment`, `ecms_notified_state`.
  - `product.template.ecms_product_code`.

**B. `$O/mediafish/mediafish_ecms_app/mf_ecms_billing_otp`** (bridge)
- **Depends on** `mf_ecms_billing_api` and `mf_mobile_app_otp`.
- **Ports the two senders:**
  - SMS through `mf.mobile_app._get_otp_sms_api(company)` and `send_sms`. The body comes from ECMS (`platform_settings.otp.smsTemplate`).
  - WhatsApp through `_get_otp_whatsapp_config(lang)` and `WhatsAppApi._send_whatsapp`, with the authentication template (body plus copy-code button).
- **Keeps the safety guards:** it refuses WhatsApp when `debug_logging` is on, and re-validates the template.
- **It never creates `mf.lms.messages`, and never stores the code or any hash of it.** The only record it writes is `mf.ecms.otp.delivery`: masked phone, channel, status, `wa_msg_uid` and reason.
- Without B, `send_otp` returns `501 otp_not_installed`.

The legacy `mf_ecms_*` modules (`mediafish_desktop`) are neither used nor installed alongside these addons.

### 3.2 Transport, authentication and environments

- **Route:** `POST /ecms/api/v1`, `type='jsonrpc'`, `auth='public'`, `csrf=False`, `save_session=False`, **no `cors`** (server-to-server only).
- **Params:** `{publickey, callname (^[a-z0-9_]+$), environment:'test'|'production', data}`, with the header `Authorization: Bearer <secret>`.
- **Checks, in order:** credentials → callname → authentication → environment → production opt-in → optional IP allowlist → `process_<callname>`.
- **Envelope:** always HTTP 200, with `{code, status, message, data, environment, schema_version, replayed?}`. It is the same as the LMS envelope, so the ECMS client copies the parsing from `lms-client.ts`.
- **Idempotency.** Every write carries an `idempotency_key` of at most 128 characters.
  - Same key and same params hash → the stored reply, with `replayed:true`.
  - Same key with different params → 409.
  - Natural keys are claimed under `pg_advisory_xact_lock(hashtext(ref))`. A second `create_invoice` with the same `ecms_invoice_ref` returns the existing move, or 409 if the amount differs.
  - **`send_otp` uses `otp:<challengeId>:<send_count>`**, so every resend is a new operation that really sends, and a network retry of the same send is deduplicated. Its params hash leaves out the code, and no body is stored.
- **Environments:**
  - `production` → the real company and journal, live Fawry.
  - `test` → `sandbox_company_id` ("ECMS Sandbox": its own journal, tax and Fawry staging or `payment_demo`). The live company's books and VAT stay untouched.
  - With no sandbox company configured, `test` is a **dry run** that validates the call and returns fixtures without writing anything.
  - Local `finance199` has both environments; development uses `test`.
  - On the ECMS side, `test` invoices in a production deployment are limited to `billing.testTenantIds` (§3.6).

### 3.3 Callnames (v1, frozen in `docs/ODOO-ECMS-API.md` at Phase 1 step 0)

| Callname | Phase | Input → output and behavior |
|---|---|---|
| `ping` | 1 | → `{company, currency, environment, journal_ok, tax:{amount, price_include}, outstanding_account_ok, portal_payment_enabled, providers:[{code, state}], otp:{sms, whatsapp_ar, whatsapp_en}, schema_version}`. `outstanding_account_ok` checks the Odoo 19 reconciliation pitfall (`mf_mobile_app_cart/models/cart.py:845-905`). `portal_payment_enabled` reads `ir.config_parameter account_payment.enable_portal_payment` (**[v]** `account_move.py:61-65`). |
| `send_otp` | 1 | `{idempotency_key: 'otp:<challengeId>:<send_count>', phone_e164, code, lang, purpose, brand, sms_text?, prefer:'sms_first'\|'whatsapp_first'\|'whatsapp_only', is_resend}` → `{sent, channel, reason_code}`. The code is never persisted, hashed into storage or logged. |
| `get_config` | 2 | → payment methods, pay page base URL, tax and journal names |
| `upsert_customer` | 2 | `{ecms_ref:'ecms:<instance>:<env>:<tenantId>', name, name_en?, phone_e164, email?, vat?, national_id?, address?, lang}` → `{partner_id}`. Matches on `ecms_ref` only, never by phone, so it never merges with LMS partners. |
| `upsert_product` | 2 | `{code:'ECMS-STD-M'\|'ECMS-STD-Y', name L, period}` → a service product with `taxes_id=[tax]` |
| `create_invoice` | 2 | `{idempotency_key, ecms_invoice_ref, customer_ref, product_code, description L, price_gross, period_start, period_end, invoice_date, due_date, return_url, lang, send_email?}` → `{move_id, name, amount_total, amount_untaxed, amount_tax, amount_residual, payment_state, pay_url}`. Posts the invoice with `action_post()` and `_portal_ensure_token()`. `return_url` must match `return_url_regex`. |
| `get_invoice` / `get_invoices` | 2 | `{ecms_invoice_ref}` / `{refs ≤ 100}` → state, payment_state, residual, `environment`, `payments[{ref, date, amount, method, provider_reference}]`, `pending_transactions[{method, reference, expires_at}]`, `overpaid_amount`, `pdf_url` |
| `list_events` | 2 | `{cursor, limit ≤ 200}` → `{events[{event_id, type, ecms_invoice_ref, occurred_at}], next_cursor}`. The same feed as the callbacks, kept 30 days. |
| `refresh_pay_link` | 2 | `{ecms_invoice_ref}` → `{pay_url}` |
| `cancel_pending_reference` | 2 | `{idempotency_key, ecms_invoice_ref}` → cancels a pending Pay-at-Fawry charge (`_fawry_cancel_charge`) so a card payment becomes possible. **[v]** `_has_to_be_paid` refuses while a transaction is pending. |
| `cancel_invoice` | 2 | `{idempotency_key, ecms_invoice_ref, reason}`. See the rules after this table. |
| `credit_invoice` | 2 | `{idempotency_key, ecms_invoice_ref, amount?, reason}` → a credit note. Refunding the money stays a manual action in Odoo and Fawry. |
| `send_notification` | 2b | `{idempotency_key, phone_e164, template_code, lang, params}`, sent through WhatsApp **utility** templates (Meta approval required) or SMS |

**`cancel_invoice` rules:**
- **Unpaid, no pending transaction:**
  - if the journal is not hash-locked and the invoice was not sent to ETA → `button_draft` + `button_cancel`;
  - otherwise → a full credit note (`_reverse_moves(cancel=True)`).
- **Paid** → `409 invoice_paid`.
- **Payment pending** → `409 payment_pending`.

### 3.4 Accounting objects, pay page, events

- **Setup button** (on the client record) does three things:
  - creates "VAT 14% (incl.)", a copy of `eg_standard_sale_14` (ETA code `t1_v009`) with `price_include_override='tax_included'`. Examples: 1,140.00 → 1,000.00 + 140.00; 999.00 → 876.32 + 122.68;
  - creates the «اشتراكات ECMS» journal (code `ECMS`);
  - **sets `account_payment.enable_portal_payment=True`**.

  ECMS asserts `amount_total == expected_gross` and raises an `ops_alert` otherwise. The readiness checklist blocks billing while `portal_payment_enabled` is false.
- **Journal.** The dedicated «اشتراكات ECMS» journal. ETA submission comes later.
- **Pay page** `/ecms/pay/<int:move_id>?access_token=…`:
  - a minimal bilingual, mobile-first QWeb layout: ECMS logo, invoice number, period, «الإجمالي شامل ضريبة القيمة المضافة 14%»;
  - Odoo's standard payment form, with values from the `account_payment` portal helpers, limited to the client's providers: card with 3DS, Pay-at-Fawry reference, wallet, myFawry;
  - a pending kiosk reference is shown with its expiry and a «إلغاء الرقم المرجعي والدفع بالبطاقة» button;
  - **spike O2-0** confirms the form renders inside the custom layout in Odoo 19. The fallback is the standard `/my/invoices/<id>?access_token=` page.
- **Return.** On transactions for ECMS moves, `landing_route` points to `/ecms/pay/return/<ref>`. That route 302-redirects to the stored, regex-validated `return_url`, for example `https://<slug>.ecms.tadreb.live/admin/subscription?inv=<id>`.
- **Fawry language.** An optional, owner-approved commit in `mf_payment_fawry` adds the provider setting `fawry_language_mode`.
  - The default stays `en-gb`; "follow the partner's language" maps to `ar-eg`.
  - The provider is shared with LMS payments, so the commit gets its own **LMS payment regression run** before it ships (§8.6).
- **Event detection** (every case writes `mf.ecms.billing.event`):
  - an override of `_invoice_paid_hook` for `paid` and `in_payment`, which also covers manual and bank-reconciled payments;
  - `payment.transaction._set_pending` → `payment.pending`, with the reference and expiry (Fawry fields read with `getattr`);
  - `button_cancel` → `invoice.cancelled`;
  - reversal posting → `invoice.credited`;
  - a 2-minute safety cron that compares `payment_state` with `ecms_notified_state`.

### 3.5 Callbacks, polling, reconciliation

- **Odoo → ECMS:** `POST https://ecms.tadreb.live/api/public/billing/odoo-events`.
  - Body: `{event_id, type, occurred_at, environment, data:{ecms_invoice_ref}}`. **No amounts and no states.**
  - Headers: `X-ECMS-Event-Id`, `X-ECMS-Timestamp`, `X-ECMS-Signature: v1=hex(HMAC_SHA256(callback_secret, ts + "." + rawBody))`.
  - Retries at 1 m, 5 m, 15 m, 1 h, 6 h and 24 h, then the event is marked dead.
- **ECMS receiver:**
  - The path is added to `isPublicPath()` (**[v]** `core/tenancy/host.ts:24`), so it works on any host, including `127.0.0.1:3300` locally.
  - The controller is decorated **`@AnyHost() @Public()`**. **[v]** `RouteKindGuard` lets the `public` route kind through only for `@AnyHost()` (`auth/guards/route-kind.guard.ts:16-18`). The route is listed in the route-inventory test.
  - **Raw body:** `NestFactory.create(AppModule, {…, rawBody: true})` in `main.ts`. **[v]** `configureApp` cannot set it (`core/http/app-setup.ts:13` uses `useBodyParser`).
    - There is no shared test app factory: specs call `createNestApplication()` themselves (for example `test/pos/pos-http.int.spec.ts:100`).
    - So every billing HTTP spec passes `{rawBody: true}` itself.
  - **Steps:** timestamp within ±300 s → constant-time HMAC check → dedupe on `billing_events.event_id` → enqueue `pull_invoice` → 204.
  - **State changes only from a pulled `get_invoice`**, and only when its environment matches the current one.
- **Fallbacks:**
  - `list_events` polling every 5 minutes;
  - an immediate pull when the owner lands on `?inv=` or presses «تحديث حالة الدفع»;
  - a pull every 60 seconds for invoices whose pay button was clicked in the last 2 hours;
  - **nightly reconciliation** at 03:00 Cairo: `get_invoices` over every invoice that is open or changed in the last 35 days. Only "Odoo paid, ECMS open" is fixed automatically, by applying the pull. Every other mismatch raises a critical `ops_alert`.

### 3.6 ECMS side (`$R/apps/api/src/commerce/odoo/`, `commerce/billing/`)

| File | Role |
|---|---|
| `odoo/odoo-client.ts` | **Copied** from `modules/lms/lms-client.ts`, not refactored, so the live LMS integration is untouched. URL from the env var `ODOO_API_URL` only (https in production), `redirect:'error'`, 2 MB cap, 15 s read / 45 s write timeouts, typed transport errors with `inDoubt`, zod wire schemas, secret held in a WeakMap |
| `odoo/credentials.ts` + `cli/odoo-credentials.ts` | Keys are read over stdin (like `cli/lms-credentials.ts`) and sealed into `platform_secrets`. `cli/lms-reseal.ts` gains `--platform`. |
| `billing/billing-worker.ts` | `FOR UPDATE SKIP LOCKED` lease (3 minutes, `lock_token`). **Persists the intent before every call** (the `lms-worker.ts` pattern), resends an in-doubt op with the same key, never holds a transaction across HTTP, at most 2 in flight. Woken by `afterCommit` inside `runInPlatformTx()`, plus a 10 s tick. |
| `billing/checkout.service.ts` | «الاشتراك الآن» / «الدفع الآن»: intent → `create_invoice` → `pay_url`. **Guard:** see the list after this table. When Odoo is down: «خدمة الدفع غير متاحة الآن. حاول مرة أخرى بعد دقائق.» |
| `billing/env-switch.ts` | At boot, if `billing_cursor.environment` differs from `ODOO_ENV`: cancels every open or pending invoice of the old environment (`state='cancelled'`, `cancel_reason='env_switch'`, an event), resets the cursor, and raises an `ops_alert`. Issuing in the new environment is never blocked. |
| `billing/odoo-events.controller.ts`, `billing/poll.job.ts`, `billing/reconcile.job.ts` | §3.5 |
| `billing/apply.ts` | The single function that applies a pulled state. See the steps after this table. |

**Checkout guard.** `createInvoice()` refuses in these cases:
- a free plan;
- a production deployment with `ODOO_ENV=test` and a tenant that is not in `billing.testTenantIds`.

**`apply.ts` steps:**
1. Refuse unless `invoice.environment` equals the current environment and, for `test`, the tenant is a test tenant.
2. `UPDATE billing_invoices SET state='paid' … WHERE id=$1 AND state='open' AND environment=$env`. This applies exactly once.
3. `UPDATE subscriptions SET current_period_end = greatest(current_period_end, $end)`.
4. Write the event, update `tenants.access` and call `invalidateTenant()`.
5. Purge the renderer after commit.

### 3.7 OTP (`$R/apps/api/src/commerce/otp/`)

- ECMS generates the code with `crypto.randomInt(0, 1e6)` (6 digits), stores `code_hmac`, and calls `send_otp` with the key `otp:<challengeId>:<send_count>`. Verification is local and constant-time.
- The SMS text comes from `platform_settings.otp.smsTemplate` (bilingual, with a validated `{{code}}`). WhatsApp uses the Meta-approved authentication template, which cannot be edited.
- **Limits:**
  - TTL 5 minutes, 5 attempts, 60-second resend cooldown;
  - per phone hash: 3 sends per 15 minutes and 6 per day;
  - per IP hash: 20 per hour for signup, 60 per hour for the portal (carrier NAT);
  - **daily budgets per purpose:** `signup` 300 and `find_center` 300. The `portal` budget is derived from each center's `daily_otp_cap`. Each purpose alerts at 80% and stops hard at 100%, so portal traffic can never starve signups.
- **`OTP_DELIVERY=off|log|odoo`:**
  - `log` writes the code to the log and to the fake server's `/__otp`. The env `superRefine` refuses it in production.
  - `off` → signup falls back to `assisted`, and the portal becomes unavailable with an explanation.

### 3.8 Local development (`finance199`, http 8018)

1. **[v]** `odoo-server.conf` lines 2–3 point at `/mnt/D/odoo19/...`, which does not exist. Rather than editing the developer's file, `scripts/dev/odoo-ecms.sh` passes `--addons-path=$O/odoo/addons,$O/odoo/odoo/addons,<the rest of the conf's list>`.
2. Install without disturbing the running 8018 server:

   ```
   ./odoo-bin -c odoo/odoo-server.conf --addons-path=… -d finance199 \
     -i mf_ecms_billing_api,mf_ecms_billing_otp,payment_demo --http-port=8017 --stop-after-init
   ```

   Then ask the developer to restart 8018.
3. In `finance199`:
   - create the "ECMS Sandbox" company and run the setup button: journal, included tax and `enable_portal_payment`;
   - enable `payment_demo`, plus the Fawry provider in **test** state when staging credentials exist (the owner enters them in the Odoo UI);
   - create the client record, with callback `http://127.0.0.1:3300/api/public/billing/odoo-events` and return regex `^http://[a-z0-9-]+\.ecms\.localhost:4400/`;
   - point `otp_app_id` at an `mf.mobile_app` that holds the e& SMS and WhatsApp OTP configuration.
4. ECMS:
   - set `ODOO_API_URL=http://localhost:8018/ecms/api/v1`, `ODOO_ENV=test` and `ECMS_INSTANCE_ID=dev-<name>` in `apps/api/.env`;
   - run `node dist/cli/odoo-credentials.js` (reads stdin).

   Outside production, `testTenantIds` is not enforced.
5. Run `scripts/test/odoo-billing-smoke.mjs`:
   - ping → upsert → create_invoice → Demo pay (or a Fawry staging card through Playwright) → callback → `active`;
   - it checks the totals and `portal_payment_enabled`;
   - it sends a real `send_otp` and one resend to the developer's phone and checks that **both arrive**.

### 3.9 Tests

- **ECMS fake** `$R/apps/api/test/fakes/fake-odoo-server.ts`, built on Node built-ins and modeled on `test/lms/fake-lms-server.ts`:
  - stateful, with full idempotency semantics, including the `send_otp` key per `send_count`;
  - it signs its callbacks;
  - control endpoints: `/__reset`, `/__calls`, `/__pay {ref, method, amount?}`, `/__pending {ref}`, `/__faults {callname, kind: timeout|drop_response|http500|rpc_error|envelope, times}`, `/__callbacks {duplicate, reorder, badSignature, delay}`, `/__otp`, `/__clock`, `/__env`.
- **Unit:** envelope parsing, HMAC and timestamp skew, the `nextSubscriptionState` table, period math (`addMonthsClamped`, Cairo dates), OTP policy and per-purpose budgets.
- **Integration:**
  - lost `create_invoice` response → exactly one invoice;
  - duplicate or reordered callbacks → one extension;
  - forged signature → ignored, plus an alert;
  - amount mismatch → alert and no activation;
  - pending reference → cancel → card payment;
  - paid after lock → reactivation;
  - **OTP resend really re-sends** (a new key, a second delivery);
  - **an `ODOO_ENV` switch cancels old-environment open invoices and does not block issuing**;
  - **the callback route works on any host**, with a spec that passes `rawBody:true`.
- **Property test** over random event sequences, checking:
  - no extension without a paid pull;
  - at most one open invoice per environment;
  - `current_period_end` never decreases;
  - no restriction without an offered way to pay;
  - a founding center is never invoiced;
  - **a paid pull from the test environment never extends a tenant that is not a test tenant**;
  - **an environment switch never blocks issuing**.
- **Odoo** (`--test-enable --test-tags /mf_ecms_billing_api,/mf_ecms_billing_otp`, `TransactionCase`/`HttpCase` on `payment_demo`):
  - authentication without enumeration;
  - replay and conflict;
  - totals for 1140 and 999;
  - post and number;
  - Demo payment → outbox → signed callback;
  - pending → cancel reference;
  - cancel versus credit rules;
  - **neither the OTP code nor any hash of it appears in the log, request or delivery tables**;
  - a resend with a new key sends again;
  - return-URL regex;
  - the sandbox-company split;
  - production opt-in;
  - `ping` reports `portal_payment_enabled`;
  - `ecms_ref` is globally unique.

### 3.10 Live Odoo

The live Odoo also runs the production LMS (`api.tadreb.live`). Installing the addons there follows the runbook in §8.6.

---

## 4. Subscription lifecycle

### 4.1 States and transitions

```
signup ─► trialing (trial_ends_at = start + 14d)
trialing ──paid (invoice issued on «الاشتراك الآن»)──► active  [period S..; S = trial_ends_at if issued during trial (the trial covers [start, trial_ends_at): R1-F6), else issue date]
trialing ──trial end, unpaid──► past_due (full access; grace = trialGraceDays 3)
active ──period end, renewal unpaid──► past_due (full access; grace 7)   [renewal issued T-7 monthly / T-14 yearly
                                                                           for [period_end+1, next_end]; dates fixed]
past_due ──paid──► active (period as invoiced: full access meant no lost days)
past_due ──grace end ∧ RESTRICT_OK──► read_only (7 days)
read_only ──paid──► active
read_only ──end ∧ RESTRICT_OK──► locked/billing_only (30 days); open renewal cancelled/credited
locked ──owner pays a reactivation invoice (S = issue date)──► active
locked ──30 days──► ended → "archive candidates" (admin archives; DB drop only by explicit admin action after dump)
active ──cancel_at_period_end, period end──► cancelled (read_only 30 days for export) ──► ended
founding (billing_mode=free): always active; no timers; never invoiced
```

### 4.2 Safety rules (enforced in code and covered by tests)

1. **`RESTRICT_OK`.** A move to `read_only` or `locked` requires **all** of the following:
   - `enforcement='on'`. In `shadow` the move is recorded as a `shadow_transition` event plus an alert, and access is left alone.
   - Billing is enabled, and the last Odoo `ping` succeeded within 24 h with `portal_payment_enabled`, and the billing worker is not paused (no unacknowledged `billing_paused` alert bumped in the last 10 minutes — R1-F4: a payment may be waiting behind the pause).
   - A way to pay was offered at least `offeredMinDays` (3) days earlier: an open invoice whose `offered_at` is that old, or, for trials, a `subscriptions.pay_offered_at` that old. An offer never ages while billing is unusable for the center (off, the kill switch, outside the test allowlist): the tick forgets it meanwhile (R1-F9).
   - A paid invoice extends only when the money received covers it (Σ payments ≥ total): a credit note never pays a period (R1-F7).
   - `exempt_until` has passed.
2. **State changes come only from a pulled Odoo state** (`paid` or `in_payment`) **of the current environment**. They are applied exactly once and monotonically (§3.6). A test-environment payment affects only allowlisted test tenants.
3. **Every transition** runs inside `runInPlatformTx()`, under `SELECT … FOR UPDATE` on the subscription row. It writes `subscription_events` and sends side effects through `billing_ops` after commit.
4. **Only the subscription service writes `tenants.access`.** It calls `TenantResolver.invalidateTenant()` (**[v]** `tenant-resolver.service.ts:41`) and purges the renderer after commit.
5. **Free plans** are refused by `createInvoice()`, with an assertion and a test.
6. **While billing is off** (Phase 1 in production), trials end in `past_due` with a banner and a WhatsApp «التواصل معنا» link, and access stays full. Admins see a "Trials ended" list where they can extend the trial or convert the center.

### 4.3 Gate by access mode

- **Mechanism.** `tenants.access` sits in the cached `TenantRecord`. A global `SubscriptionAccessGuard` runs after `JwtAuthGuard` and before `PermissionsGuard`. Routes are tagged `@ReadOnlySafe()`, `@AllowReadOnly()` or `@BillingAccess()`.
- **`@ReadOnlySafe()`** goes on `POST /api/m/:model/search`, `read_group`, `name_search` and `export`, and on other POST endpoints that only read (dashboard and report queries). `POST :model/bulk` is a write and is left out.
- **Admin suspension** (`tenants.status='suspended'`) keeps today's 423 in `gateTenant`.
- **Center billing actions are owner-only** (`users.is_owner`): the subscription page, checkout and billing details. No new tenant permission is added in this program.

| | full (trialing, active, past_due) | read_only (read_only, cancelled) | billing_only (locked, ended) | admin-suspended |
|---|---|---|---|---|
| Staff sign-in | ✓ (past_due banner) | ✓ + banner | Owner (`users.is_owner`) → the subscription route only, inside a **minimal paywall shell**. Others get «انتهى اشتراك المركز. تواصل مع مالك المركز.» (402) | 423 |
| Reads, list views, exports | ✓ | ✓ (`@ReadOnlySafe`) | export only | 423 |
| Writes | ✓ | 402 `subscription_read_only`, except `@AllowReadOnly` routes (auth, `settings/me`, notifications read, subscription and checkout) | 402, except `@BillingAccess` | 423 |
| POS / kiosk | ✓ | collection and check-in blocked | ✗ | 423 |
| Public website (Phase 3) | ✓ | ✓ | 503 page with `site_settings.unavailable_text` (default «الموقع غير متاح مؤقتًا»; noindex) | 503 |
| Portal (Phase 4) | ✓ | ✓ (read) | 503 page | 503 |
| `/r/:token` | ✓ | ✓ | ✓ (proof of payment) | 423 |
| `/s/:token` | ✓ | ✓ | ✗ | 423 |
| Jobs (monthly student billing, LMS, digests) | ✓ | ✓ | skipped (LMS revocations still run) | skipped |

- **Paywall shell.** In `billing_only` the SPA does not start the SSE stream, badges, LMS status calls or other shell polling, so the owner's page does not fire a burst of 402s.
- `/api/boot` gains only `access`. Details come from the authenticated `GET /api/subscription`.
- A **route-inventory snapshot test** lists every `@Public`, `@AnyHost`, `@PlatformApi`, `@ReadOnlySafe`, `@AllowReadOnly`, `@BillingAccess`, `@PortalApi` and `@Can` route, and fails on any change that is not recorded.
- An e2e browses lists, opens a record and exports while the center is read-only.

### 4.4 Renewals, changes, cancellation, prices

- **Monthly ↔ yearly** takes effect at the next renewal through `next_price_id`. If a renewal invoice is open, it is cancelled (`cancel_reason='plan_change'`) and reissued. There is no proration.
- **Price changes** insert a new `plan_prices` row. Existing subscriptions keep their `price_id` until an admin migrates them, with notice.
- **Cancellation** takes effect at the end of the period. Refunds are manual (an Odoo credit note plus a Fawry refund), and each one raises an alert.
- **Founding → paid** is an admin action: the admin picks a start date, then the first invoice is issued.

### 4.5 Reminders

| Group | When |
|---|---|
| Trial | 7 days, 3 days and 1 day before the end; at the end |
| Renewal | invoice issued; 3 days before due; on the due date; 3 days into the grace period |
| State changes | read-only starts; lock; reactivation |
| Payment | Pay-at-Fawry reference issued (reference and expiry); payment received |

**Channels:**
- in-app: new `NOTIF_KINDS` `subscription.*` through the existing bus, plus the topbar banner `core/layout/subscription-banner.ts`. The texts come from i18n and ship with releases;
- WhatsApp or SMS through `send_notification` (2b, once utility templates are approved). The WhatsApp template text is fixed by Meta approval, and only the parameters vary;
- the Odoo invoice email when an address exists. That template can be edited in Odoo.

The first delivered reminder sets `offered_at` or `pay_offered_at`.

### 4.6 Admin overrides

Every override needs the `accounting` or `owner` role and a reason. It is audited in `platform_audit` and in `subscription_events`. The overrides:
- extend the trial by N days;
- complimentary days (`exempt_until`);
- set or unset founding;
- change the plan or period (now or at renewal);
- force an allowed state;
- cancel or credit an invoice;
- cancel a pending reference;
- resend or refresh the pay link;
- pull now;
- reactivate;
- acknowledge an alert;
- edit `billing.testTenantIds` (owner only).

### 4.7 The center's own status (`tenants.status`)

`tenants.status` is the center's life, apart from its subscription (§4.1) and its access mode (§4.3). It has no CHECK
constraint; the gate (`gateTenant`) answers for it before anything else.

| Status | Set by | The center's hosts | Then |
|---|---|---|---|
| `provisioning` | creation (console, signup) | 503 `tenant_provisioning` | `active`, or `failed` |
| `active` | provisioning, «تفعيل», the end of a reset | served (503 `tenant_upgrading` while a migration is due) | `suspended`, `resetting` |
| `suspended` | «إيقاف» (admin) | 423 `tenant_suspended` | `active`, `resetting` |
| `failed` | provisioning's failure (its database dropped) | 404 | `provisioning` («إعادة المحاولة»), `resetting` (a delete) |
| `resetting` | a wipe job (center-wipe.ts: the owner's «إعادة تهيئة بيانات المركز», the console's «إعادة تهيئة» / «حذف المركز») | 503 `tenant_resetting`; after a failure once something was destroyed, 503 `tenant_reset_failed` until «استكمال» | the previous status (a reset, or any failure before `detach`), `archived` (a delete) |
| `archived` | «حذف المركز» | 404 | — (the slug stays reserved) |

A delete keeps what the tax law needs: `billing_*`, the subscription (`ended`) and its events, `platform_audit`, and a
minimal `tenants` row (slug, names, `db_name`; the owner's name and phone, settings and limits scrubbed). Everything else
— the center's database, its files, domains, website, WhatsApp route — is deleted after a verified safety dump (kept 7
days, docs/PRIVACY.md R46). The jobs, their steps and the runbook: docs/CONTRACTS.md «إعادة تهيئة المركز وحذفه»,
docs/OPS.md §18.

---

## 5. Marketing site and admin portal

### 5.1 Page inventory (Arabic at `/…`, English at `/en/…`, all from the CMS)

| Page | Content |
|---|---|
| `/` | Hero: a split layout with CSS device frames around real screenshots and **HTML/CSS mock screens** (attendance sheet, POS scan, thermal receipt, results card, a WhatsApp message, KPIs). Primary CTA «ابدأ تجربتك المجانية لمدة 14 يومًا», secondary «احجز عرضًا توضيحيًا» (marketing imperatives under the public-site CTA rule). Then a trust/stats bar, problem → solution, feature bento, product tour (tabs), «كيف تبدأ» in 3 steps, testimonials, pricing teaser, FAQ and a final CTA. |
| `/features`, `/features/:slug` | "Explore every feature": attendance and self check-in; reception/POS; payments, installments and receipts; marks and WhatsApp results; reminders; notifications; LMS; roles and permissions; import/export; desktop app. The center website (Phase 3) and portal (Phase 4) are marked «قريبًا» until they ship. |
| `/pricing` | **Bound to plans:** a monthly/yearly toggle with a computed «التوفير: {{n}}%», prices in «ج.م» through `num()`, «الأسعار شاملة ضريبة القيمة المضافة 14%», trial terms, self-hosted payment-method logos, billing FAQ. Shows «تواصل معنا» until prices exist. |
| `/demo`, `/contact` | Lead forms (JS fetch, plus a 303 fallback without JS) and WhatsApp click-to-chat with sales. Limits are counted in the DB. |
| `/blog`, `/blog/:slug`, `/blog/tag/:tag` | Posts, related posts, scheduled publishing |
| `/help`, `/help/:cat`, `/help/:cat/:slug`, `/help?q=` | Server-side search over the normalized `search_text`, rate-limited, never cached |
| `/legal/{terms,privacy,refund,cookies}` | Versioned. Required for Fawry onboarding. |
| `/about`, `/p/:slug` | About page; campaign landing pages |
| `/signin` | See the details after this table. |
| system | Editable 404 and 500 pages, `robots.txt`, `sitemap.xml`, `/.well-known/security.txt` |

**`/signin` details:**
- The field instruction is «أدخل رابط مركزك», with a «دخول» button.
- It redirects to `https://<slug>.ecms.tadreb.live/admin/login` **only if** the slug passes `SLUG_RE` and resolves to an existing tenant that is not archived. Otherwise it shows an inline error. There is no open redirect.
- «نسيت رابط مركزك؟» opens §5.5.
- A small footer link «دخول فريق المنصة» goes to `/admin/login`.

**Screenshots:** `$R/scripts/site-shots.mjs` (Playwright) captures AR and EN, light theme, at 1440 and 390 px from a seeded demo center. It writes WebP files and imports them into `cms_media`.

### 5.2 Visual direction and blocks

**"Signal Pro"** is an addendum to `docs/DESIGN.md` (§ Public sites):
- charcoal `#444444` and ink `#2B2B2B`; red `#DC0022` for **one** primary CTA per section and for the chevron motif;
- display scale 40/56/72 px (36/40 on mobile); self-hosted Rubik;
- charcoal contrast sections and bento grids;
- reveal on scroll with CSS `animation-timeline: view()` and an IntersectionObserver fallback, respecting reduced motion;
- logical CSS (RTL first), numbers LTR through `num()`.

**Platform block catalog:**

| Group | Blocks |
|---|---|
| Hero | `hero` (split, centered or mockup), `announcement` (global) |
| Content | `feature-grid`, `feature-bento`, `feature-rows`, `product-tour`, `steps`, `rich-text`, `image`, `video` (YouTube facade with a self-hosted poster), `comparison`, `mock-screen` |
| Social proof | `logo-strip`, `stats`, `testimonials` |
| Conversion | `cta-band`, `lead-form` (demo or contact) |
| Data-bound | `pricing`, `faq` (+ JSON-LD), `blog-latest`, `help-search` |

Every text field is `L`. zod enforces the section limits: at most 40 sections and 256 KB per page.

### 5.3 CMS editor (`$R/apps/web/src/app/shared/site-editor/**`, reused for centers in Phase 3)

- **Outline (start side):** CDK drag to reorder; hide, duplicate and delete; anchors; an «إضافة قسم» catalog with variant thumbnails.
- **Preview (center):** an iframe of `/__preview/<token>` (§1.4), a device toggle (390/768/1280), an AR/EN toggle, and click-to-select on sections.
- **Inspector (end side):** generated from `SectionDef.fields`.
  - Arabic and English side by side, with a «نسخ من العربية» button and a completeness dot per language.
  - Pickers:
    - media: alt text required, focal point;
    - link: page, URL (allowlist `https|mailto|tel|wa.me|relative`) or anchor;
    - Lucide icon.
  - A list editor.
  - Tabs: Content / Design (variant, background, spacing) / Visibility (per language).
- **Top bar:**
  - status chip «مسودة» / «منشورة» / «تعديلات غير منشورة» / «مجدولة»;
  - autosave after 800 ms with `If-Match`. A 409 shows «عدّل شخص آخر هذه الصفحة. أعد التحميل.»;
  - «معاينة على الهاتف» (a 24-hour share link);
  - «نشر» opens a dialog with a change summary and validation: English is required on marketing pages unless the section is hidden in English; alt text present; no broken internal links; SEO title ≤ 60 and description ≤ 160 characters. The options are «نشر الآن» and «جدولة النشر»;
  - version history, with restore into the draft.
- **SEO panel:** a Google snippet preview, WhatsApp and Facebook card previews, the OG image and a noindex switch.
- **Other screens:**
  - navigation and footer;
  - SEO defaults and verification tags;
  - a redirects manager (301s are created automatically when a slug changes);
  - legal pages (version plus effective date);
  - the announcement bar;
  - analytics and consent: IDs are editable; secrets are write-only and owner-only;
  - **signup texts** (`cms_globals.signup_texts`);
  - **the OTP SMS template** (`platform_settings.otp.smsTemplate`, which must contain `{{code}}`);
  - editable 404 and 500 pages.
- **What stays fixed, and why:**
  - Meta-approved WhatsApp templates (authentication and utility), because Meta must approve the exact text;
  - SPA UI chrome (`/admin`, `/signup` step chrome, `/portal`, in-app notifications), which comes from i18n files that ship with releases and are linted;
  - Odoo invoice emails, which are edited in Odoo.
- **Blog and help:** Markdown with a toolbar (bold, H2/H3, lists, quote, link, image from the library, callout), preview in the same iframe, and scheduling. Content is stored as Markdown, so a later Tiptap or `@taiga-ui/editor` upgrade stays possible.
- **Media library:**
  - in the browser (generalizing `features/settings/center/logo-prepare.ts`): resize to at most 2560 px, then WebP variants at 640/1280/1920 plus a 1200×630 JPEG OG crop;
  - on the server (generalizing `modules/settings/logo-image.ts`): magic bytes and dimensions checked, at most 2 MB per variant, PNG/JPEG/WebP only;
  - metadata is **stripped or rejected** (JPEG APPn; PNG tEXt/iTXt/zTXt/eXIf; WebP EXIF/XMP);
  - files are stored content-addressed at `/var/lib/ecms/files/p/<aa>/<sha256>-<w>.<ext>`;
  - a usage count, and deletion only when unused;
  - video posters are fetched once from the YouTube thumbnail host (§1.6) or uploaded.
- **Security:**
  - an auto-escaping renderer and a URL scheme allowlist;
  - `markdown-it` with `html:false`, and images limited to `/files/`;
  - server-side zod validation of every section, with length caps;
  - unknown block types are rejected;
  - an XSS corpus test.

### 5.4 Signup wizard (`/signup`, Taiga, styled like the site; platform host only)

The plan and period come from the pricing CTA (`?plan=&period=`) and appear as a summary card. There is no separate plan step. Headline, consent labels and success text come from `cms_globals.signup_texts`.

1. **«بياناتك»:**
   - owner name and «رقم المحمول» (Maskito EG, `normalizeEgMobile`);
   - Terms and Privacy acceptance (versions recorded) and optional marketing consent;
   - a honeypot and a signed time trap.

   `POST /api/public/signup/start` returns an identical response for any phone.
2. **«تأكيد الرقم»:**
   - six boxes with `autocomplete="one-time-code"` and a 60 s resend countdown;
   - the status line reads «تم إرسال الرمز عبر واتساب» or «تم إرسال الرمز في رسالة نصية»;
   - `POST …/verify` returns a 30-minute `signup` token (JWT aud `signup`, bound to the phone). It is **kept in memory only**, never in `localStorage`;
   - if the phone already owns a center, the page shows «لديك مركز مسجّل بالفعل» with the center's link. This is safe because the phone is now proven.
3. **«بيانات مركزك»:**
   - Arabic name (English optional);
   - a slug suggested by transliterating the name, with a live check (`GET /api/public/signup/slug?s=`: `SLUG_RE`, `RESERVED_SLUGS`, taken or reserved) and a `slug.ecms.tadreb.live` preview. The slug is reserved for 30 minutes;
   - governorate, approximate student count, and a password with a strength meter.

   The wizard's language goes with step 1 (`lang`) and again with `complete` (the visitor may have switched it): it is
   kept on the signup (`signups.lang`, platform migration `0004_signup_lang.sql`) and handed to
   `TenantsService.create()` (`ownerLang`) by instant completion and assisted approval alike, which seeds the owner's
   `user_settings.lang` — an owner who signed up in English lands in an English center. The center itself has no
   default language (the language is per user, and the sign-in page remembers the browser's choice per origin), so the
   handoff link also carries `&lang=` in its fragment: the new center's sign-in page shows the wizard's language at once.
4. **«تجهيز مركزك»:**
   - `POST …/complete` calls `TenantsService.create()` (**[v]** `platform/tenants.service.ts:44`) with the password and `source:'signup'`, and creates the `trialing` subscription in the same service call. Provisioning stays serialized by the existing advisory lock.
   - Progress reuses `provision-checklist.ts`, which p1-0 moves to `shared/ui/`, by polling `GET …/status`.
   - On success, the «الدخول إلى مركزك» button does a full navigation to `https://<slug>.ecms.tadreb.live/admin/login#handoff=<token>`.
5. **Handoff (1b, after a security review):**
   - single use, 120 s, `jti` stored hashed in `auth_handoffs`, aud `handoff:t:<id>`;
   - delivered in the URL fragment, so it never reaches server logs. **`/admin/login` reads `#handoff=` and immediately calls `history.replaceState` to remove it**;
   - `POST /api/auth/handoff` on the center host checks `X-ECMS: 1` and Origin, and works only for the owner of a center created by that signup within the last 10 minutes;
   - it issues the normal session and lands on an onboarding checklist: the owner's home page (`/`, the dashboard)
     shows «ابدأ مركزك في خمس خطوات» at the top (`features/dashboard/onboarding-checklist.ts`, a lazy chunk; the copy
     deck's five steps, each detected from the center's data by `GET /api/onboarding`, owner only; hidden for the
     founding centers, after «إخفاء القائمة» and once every step is done — `@ecms/shared` onboarding.ts). The
     dashboard rather than a dedicated `/onboarding` route: every later sign-in lands there too, so the list stays in
     sight until it is done, with no redirect to maintain and no route to leave;
   - staff guards reject both the `signup` and `handoff:t:<id>` audiences. **[v]** `token.service.ts:26-29` checks the audience, and a regression test covers it;
   - fallback: the login page with the phone prefilled.

**Modes:**
- `instant`: the flow above.
- `assisted`: steps 1 and 3 without OTP. The password from step 3 is stored only as `signups.owner_password_hash`. The signup becomes `awaiting_approval`, with an `assisted_signup` lead.
  - The admin calls the owner, approves, and provisions with that pre-hashed password (`ownerPasswordHash`). The hash is then set to NULL.
  - The admin sends «بيانات الدخول» through the existing `wa.me` pattern: the URL and the login phone. The password is never sent and the admin never sees it.
- `off`: the CTA goes to `/demo`.
- Exceeding the hourly or daily cap switches the request to `assisted` automatically.
- Every signup is a lead from its first step (`signup`; 0021, one lead per phone). A verified signup abandoned for 24 h moves that lead to `signup_abandoned`. The lead's `consent` shows whether marketing contact was accepted.

### 5.5 «نسيت رابط مركزك؟»

1. The visitor enters a mobile number, which starts a `find_center` OTP. The code is sent only if the phone is an owner phone, and the response is identical either way.
2. After verification, the page lists that owner's centers on screen.

Meta authentication templates can carry only codes, so links are never sent in the message.

### 5.6 Admin portal (`/admin`, Taiga, engine wherever a list or form fits)

All new endpoints are under the existing `/api/platform/*` prefix. Each one carries `@PlatformApi()` and `@Can`, which the route-inventory test enforces. i18n extends the existing `public/i18n/platform/**` scope; there is no new `admin` scope.

| Module | Implementation |
|---|---|
| Dashboard | KPI cards (existing `kpi-card`). See the KPI list after this table. Charts come from `platform_metrics_daily`. A "Needs attention" card lists `ops_alerts`. |
| Centers | Engine `tenant` at `/admin/m/tenant`, with the `plan` field removed. The list shows the subscription plan and state. `center-detail` gains a **subscription panel**: state, dates, invoices, event timeline, overrides, notes. **Create-center** offers an explicit choice, founding or a standard trial, and creates the subscription in the same `create()` call. W1 replaces the old `trial\|basic\|pro` selects in `create-center.page` and `center-detail.page` (**[v]** `:200-209`). |
| Subscriptions | Engine `saas-subscription` (mostly read-only), state filters, action buttons |
| Plans and prices | Engine `saas-plan` and `saas-plan-price`, plus a page with a live preview of the pricing block and the price history. Hooks bump the epoch after commit and, from Phase 2, queue `upsert_product`. |
| Leads | Engine `lead`, plus a pipeline board, activities, follow-up dates, assignment, CSV export and "convert to signup" |
| Signups | Engine `signup` (read-only), with approve and reject (assisted mode) |
| Content | §5.3 |
| Invoices and payments (Phase 2) | Read-only mirror (`saas-invoice`, `saas-payment`), «فتح في Odoo» deep link, resync, revenue by month (collected, VAT, net), AR aging, reconciliation |
| Settings | Signup mode and caps; lifecycle timers; enforcement off/shadow/on; OTP budgets and SMS template; `billing.testTenantIds`. **Integrations:** Odoo URL and environment (read-only from env), «اختبار الاتصال» (the `ping` readiness checklist, including `portal_payment_enabled`), «إرسال رمز تجريبي», last callback, outbox health. Secrets are never shown. |
| Staff and roles | Created in the UI (owner only) with a one-time password, like `users.service.ts`. TOTP from Phase 2. |
| Audit, Health | A `platform_audit` viewer. Health shows the provisioning queue, billing ops, OTP delivery statistics and budgets per purpose, renderer cache and purge statistics, and DB connections from `pg_stat_activity`. |

**Dashboard KPIs:**
- MRR gross and net (÷1.14; yearly prices ÷12), over billable subscriptions that are active or past_due;
- ARR and paying centers;
- trials, and trials ending within 7 days;
- trial→paid conversion over 30 and 90 days;
- churn over 30 days;
- collected this month and outstanding;
- signup funnel: started → verified → provisioned → first login → paid;
- leads by status;
- Core Web Vitals p75.

**Roles** (`packages/shared/src/platform-perms.ts`). `PlatformAccounts` (**[v]** `auth/accounts.ts:155,162` returns `['*']` today) maps each role to its permissions.

| Role | Permissions |
|---|---|
| `owner` | `*` |
| `sales` | leads, signups, tenant read, subscription and plan read |
| `support` | tenant read/update, domains, provisioning, subscription read, extend trial |
| `accounting` | subscriptions, invoices, plans, overrides |
| `content` | CMS, media, lead read |

The types in `registry/hooks.ts` widen to `TenantConn | PlatformConn` (**[v]** `TenantConn` only today) for the new platform engine models. Platform hooks run inside `runInPlatformTx()`.

---

## 6. Center websites and builder (Phase 3)

- **Themes (4 in v1, 2 later):**

  | Theme | Look |
  |---|---|
  | «إشارة» Signal | tadreb charcoal and red |
  | «أكاديمي» Academic | navy and gold |
  | «نضارة» Fresh | teal and coral, for primary grades |
  | «هادئ» Minimal | monochrome plus one accent |

  - Tokens: `--s-primary`, `on-primary` (computed, AA enforced), `accent`, `surface`, `surface-2`, `ink`, `muted`, `radius`, `shadow`, `font-display`, `font-body`, header style and button shape.
  - Centers choose:
    - primary and accent colors (the save is refused if contrast fails AA);
    - a font pair from an allowlist: Rubik, IBM Plex Sans Arabic or Tajawal (self-hosted woff2 subsets, OFL license);
    - the corner style and their logo.
  - Center colors apply **only** to the public site and the portal chrome. The staff app keeps the fixed identity (`core/theme/brands.ts`).
- **Sections:**
  - hero, about, stats;
  - **courses** (bound; grid, list or grade tabs), **teachers** (bound), **schedule** (bound; weekly timetable or list by grade);
  - achievements, gallery (at most 60 images, lightbox), testimonials, FAQ (+ JSON-LD);
  - contact and map: address, phones, WhatsApp click-to-chat, hours, a map link plus a click-to-load embed facade with a **self-hosted placeholder image**;
  - **inquiry/registration form**, news, CTA band, rich text, video facade (self-hosted poster).

  Header and footer are global, with «Powered by tadreb.live» and UTM tags.
- **Achievements and testimonials** that name a student or show a photo require the checkbox «تم الحصول على موافقة ولي الأمر على النشر». The server stamps who confirmed it and when, and refuses to publish without it. Nothing is ever pulled automatically from `exam_results`.
- **Pages:** home, `/courses` and `/courses/:slug`, `/teachers` and `/teachers/:slug`, `/about`, `/contact`, `/gallery`, `/results`, `/news`, and up to 20 custom `/p/:slug` pages. The center's 404 and 503 texts are edited in `site_settings`.
- **Starter site:** generated per theme from `center_settings` (name, logo, phones, address) plus the visible groups and teachers. It is saved as a **draft** for every center, and new signups get one automatically.
- **Safe public data:** `apps/api/src/cms/center/public-catalog.ts` builds whitelisted DTOs (`PublicCourse`, `PublicTeacher`, `PublicScheduleSlot`).

  | Shown | Never shown |
  |---|---|
  | subject, teacher display name and title, grade, audience, days and times, start date, `group_public` text | room, teacher phone or share, notes, rosters, exact counts |
  | fee: the default plan amount and type, only when `show_fees` / `show_fee` allow it | |
  | seat bucket («متاح» / «أماكن محدودة» / «مكتمل», from enrolled vs capacity), only when `show_seats` | |

  A group appears when `group_public.visible` is set, or when `auto_publish_groups` is on and the group is active.
- **Publish and refresh:**
  - **Publish:** the builder saves to the tenant DB. The API builds the snapshot (at most 512 KB), upserts `site_publications` (version + 1) and bumps `site_state` `t:<id>`. The purge runs after commit.
  - **Data refresh:** registry hooks on `group`, `teacher`, `enrollment` and `payment-plan`, plus the `teacher_profiles` and `group_public` editors, write `site_refresh_queue` after commit.
  - `SiteDataRefresher` runs every 60 s with a concurrency of 2. It uses `tenantPools().leaseIfOpen()` or a short private connection (the `monthly-billing.job.ts` pattern). A daily sweep catches anything missed, so seat buckets are at most about 2 minutes stale.
- **Fail-open on center `/`:**
  - ecms-site catches render exceptions for center-host `/` and for any unpublished path, and returns the SPA `index.html` bytes with `Cache-Control: no-cache` and no CSP header.
  - Caddy's `handle_errors` covers only proxy failures.
  - Deliberate 503s for locked or suspended centers are the only non-200 answers.
- **Inquiries:**
  - `POST /api/public/site/inquiries` on the center host. This is normal tenant handling and the only public path that opens a tenant pool.
  - Protections: honeypot, time trap, Origin check and consent.
  - Limits: 5 per hour per host and IP, and 3 per day per phone, **counted in the DB**.
  - Without JS: a 303 to `/contact?sent=1`.
  - Stored in `site_inquiries` and listed as engine model `site-inquiry` «طلبات الالتحاق», with a nav badge. Users with `inquiry:read` get an `inquiry.new` notification.
  - «تسجيل طالب جديد بهذه البيانات» opens the student form prefilled. Nothing is created automatically.
- **Media:** stored at `/var/lib/ecms/files/t<tenantId>/…` and served at `/files/t<id>/…`. The quota is checked with `SUM(bytes)`. Student photos are never stored there.
  - Under the same `t<id>/` (so a center's wipe purges them too): the learning images `t<id>/lrn/<aa>/<sha256>-<w>.<ext>` (Phase 9) and the staff photos «الصورة الشخصية» `t<id>/u/<aa>/<hex64>-{256,64}.webp` (tenant 0021) — a **random** 256-bit name per upload (not content-addressed: no two users share a file, the old files are deleted after each change), WebP only, the two sizes only; not counted in the site's quota (`modules/users/avatar-storage.ts`).
- **SEO per center:**
  - title template `{page} | {center}`, JSON-LD (§1.5), favicon from the logo, sitemap and robots per host;
  - canonical from `site_settings.canonical_domain`, set with the domain-row action «تعيينه نطاقًا أساسيًا للموقع» in `features/settings/center/domain.section.ts`;
  - `tenant_domains.is_primary` is untouched, so the auto subdomain stays protected from removal (**[v]** `domains.service.ts:190`).
- **Custom domains** serve the site through the existing `tenant_domains` verification. **[v]** `domains.service.ts` and `center-domains.controller.ts` exist.
- **Locked or suspended centers:** a 503 page with `Retry-After`, noindex and `site_settings.unavailable_text`. Unknown hosts get a 404 that links to the marketing site.
- **Permissions:**
  - `site:edit` (drafts, media) and `site:publish`;
  - the teacher public tab needs `teacher:update` + `site:edit`; the group public tab needs `group:update` + `site:edit`;
  - teacher-limited users have none of these;
  - every edit is logged to the tenant `audit_log` (**[v]** `tenant.schema.ts:863`).
- **Builder UI:** `shared/site-editor` with `scope='center'`, at `/admin/settings/website` (menu «الموقع الإلكتروني»), plus a theme gallery, the teachers panel, a group-publishing list and the inquiries inbox. The preview iframe loads `/__preview/*` on the center host.
- **Staff entry:** `/admin` becomes the staff entry (§1.3). The site header gets «دخول المركز» and, in Phase 4, «دخول الطلاب وأولياء الأمور». Both are absolute links.

> **As built at p3-0:** the staff entry moves only for a center whose `site_settings.enabled` is on (`BootResponse.
> siteEnabled`; the web's `staffEntryHref()` beside an unchanged `landingUrl()`: one full load to `/admin<path>` from
> the root base, `/pos` `/kiosk` `/print/*` stay at the root); ecms-site renders `/` only once `site_publications.
> published`, and every failure on a center host falls back to the SPA index (`apps/api/src/site/center-seam.ts`).
> Public "courses" are «المجموعات الدراسية» in Arabic (the LMS keeps «الدورة»). Center pages use their own stylesheet
> (`center.css`), not site.css. Contracts: `@ecms/shared` site/center-blocks.ts (`CENTER_BLOCK_CATALOG` behind the
> `BlockCatalog` seam), site/center-dto.ts, site/themes.ts (`checkCenterTheme`).

---

## 7. Student and guardian portal (Phase 4)

- **Identity:** `portal_identities`, keyed by a verified E.164 phone in the tenant DB.
  - Access JWT: aud `p:<tenantId>`, 15 minutes. Staff guards reject it because they resolve aud `t:<id>`, and a dedicated test covers this.
  - Refresh cookie `__Host-ecms_prt`: HttpOnly, Secure, SameSite=Strict, Path=/, 60 days sliding, with family reuse detection copied from `refresh-tokens.ts`.
  - CSRF protection: `X-ECMS: 1` plus Origin (`assertSameOriginApiCall`).
- **Guards:**
  - `@PortalApi()` on `/api/portal/**`. `JwtAuthGuard` skips these routes and `PortalAuthGuard` enforces them.
  - The route inventory requires `@PortalApi` on every portal route except `/api/portal/auth/*`.
  - The SPA's `SESSION_FREE_PATH` (**[v]** `core/http/public-link.ts:10`) gains `/portal`, so a staff session is never restored there.
- **Authorization on every request** (live data, nothing cached), for a phone P:
  - linked students = { `students.guardian_phone = P` } ∪ { `students.phone = P` when `allow_students` } ∪ { `portal_contacts.phone = P` }. `students.whatsapp` is not used;
  - minus `portal_blocks`;
  - limited to `allowed_statuses`;
  - only while `portal_settings.enabled`.

  One guardian login therefore covers every child, and correcting a phone on the student record cuts access immediately.
- **Login:**
  - mobile number, then a WhatsApp OTP through `send_otp` (`whatsapp_first`, with SMS fallback when the center enables it);
  - **identical response for unknown phones; the code is sent only when the phone is linked**, and response timing is equalized;
  - limits (all per center; as built after the Phase 4 final follow-up, docs/CONTRACTS.md):
    - per phone and IP: 3 sends per 15 minutes and 6 per day; per phone from any IP: 12 per day; 5 verify attempts per
      code — so at most 60 guesses a day at a number's codes;
    - 10 failures in an hour lock the phone **on that IP** for 1 hour (a stranger's wrong codes never lock the guardian
      out); 60 failed checks an hour lock an IP;
    - per center: `portal_settings.daily_otp_cap`, which feeds the `portal` budget; one IP takes at most 10 of a day's
      codes, answered like the budget;
    - per IP: 60 per hour.

    All limits are counted in the DB.
  - **Fallback while OTP is not configured:** staff issue a one-time login link or QR from the student page (`portal_login_links`, 24 h). It is built as an **absolute URL** `https://<center host>/portal/login#t=<token>` and sent through the existing `wa.me` flow. The `/s/:token` links keep working.
- **Data** (whitelisted DTOs in `packages/shared/src/portal.ts`):
  - child switcher; overview (attendance rate, next session);
  - attendance history, session marks, published exams;
  - results, reusing `buildResults` (**[v]** `modules/marks/results.ts:102`) and the `PublicResultsData` whitelist;
  - schedule from enrollments; LMS status;
  - balance and receipt links (`/r/<token>`) **only when enabled**; off by default;
  - never other students, phones (only the user's own, masked), notes, national ID, or teacher data beyond the display name.
- **Privacy (PDPL 151/2020):**
  - the center enables the portal only after accepting a processor notice (the DPA legal page);
  - the first login shows the center's privacy notice and records its version;
  - `portal_access_log` is kept 180 days; logs never carry phones in clear;
  - `no-store` and `noindex` on every portal response;
  - `redactPath` (`core/http/request-log.ts`) covers login-link tokens;
  - the portal DPIA in `docs/PORTAL.md` extends the platform DPIA in `docs/PRIVACY.md`. It covers cross-border transfers (the hosting region, and Odoo receiving guardians' phones for OTP under the Odoo DPA).
- **Sessions:** at most 5 per identity (the oldest is revoked). A «الأجهزة» page offers «تسجيل الخروج من الأجهزة الأخرى». Staff can revoke an identity, a phone–student pair or all sessions (by bumping `token_version`). The center switching the portal off ends every session (`token_version` + 1); the platform un-listing a center, or a locked center, only pauses them.
- **UI:** `$R/apps/web/src/app/features/portal/**`, mobile-first Taiga styled with the center's theme tokens (W6 owns the `core/theme/**` changes):
  - `/portal/login`
  - `/portal` (child cards)
  - `/portal/s/:id` (tabs)
  - `/portal/devices`
  - a web manifest per center for "Add to home screen".

> **As built at p4-0 (docs/CONTRACTS.md «Phase 4 (portal) — step 0», it wins on names and paths):** the portal is OPEN
> only when the platform made it available to the center (platform setting `portal`), the center switched it on (after
> the owner accepted the processor notice) and the center is not `billing_only`; closed, every `/api/portal/**` call is
> 404 `portal_disabled` and `/portal` the neutral page «البوابة غير مفعّلة لهذا المركز». One gate key, three values:
> `@PortalPublic` (`/api/portal/auth/*`), `@PortalApi` (sessions; the token's audience `p:<tenantId>`, an active identity
> at its `token_version`, ≥ 1 linked student NOW, the privacy notice accepted), `@PortalStaff` (`/api/portal-admin/*`),
> all in one global `PortalAuthGuard` after `JwtAuthGuard`. The access token carries its refresh family (`fam`). The
> per-student data is under `GET /api/portal/student/:id/<section>`; the public `config` / `manifest` sit under
> `/api/portal/auth/`; the portal's look is the center website's theme tokens. The student-page panel plugs into the
> engine's form extension slot (`FORM_EXTENSIONS`) and the settings section into a lazy registry
> (`EXTRA_SETTINGS_SECTIONS`); staff links stay absolute URLs (`portalLoginUrl`, the token in the fragment `#t=`).

---

## 8. Infrastructure

### 8.1 VPS resize runbook (`docs/OPS.md`)

1. Run `systemctl start ecms-backup`, copy the dump off the box, and take a DigitalOcean snapshot. Record the disk size, which no document has today.
2. Announce a window, for example Friday 07:00 Cairo, and tell both centers.
3. Power off and resize **CPU and RAM only** to 2 vCPU / 4 GB. The disk is kept, so the resize can be reversed.
4. Power on and check Caddy, `ecms-api`, the backup timer and `/api/public/health`. Then run the production smoke test and a browser check.
5. If approved, attach a **50 GB Volume** at `/var/lib/ecms/files` (fstab `nofail`; owner `ecms:caddy`, mode `0750`). **[v]** `ecms-api.service:24` already has `ReadWritePaths=/var/lib/ecms`, so the API unit needs no change.

### 8.2 Processes, memory, DB connections

| Component | Settings | Typical |
|---|---|---|
| OS and services | — | ~300 MB |
| Caddy | — | ~100 MB |
| `ecms-api` | `--max-old-space-size=1024`, `MemoryHigh=1.2G`, `MemoryMax=1.5G` (today 384/650M, **[v]** `deploy/systemd/ecms-api.service:11,18`) | 250–450 MB |
| `ecms-site` (new `deploy/systemd/ecms-site.service`) | heap 256, `MemoryHigh=400M`, `MemoryMax=512M`, port 3001 on loopback, `ReadOnlyPaths=/srv/ecms`, `ProtectSystem=strict`. Caches: payload LRU 48 MB (byte-bounded, payload ≤ 512 KB) + HTML LRU 64 MB, under 160 MB in total. | 120–250 MB |
| Backups and rclone | transient, run with `nice` | ~200 MB |
| Page cache | the remainder | |

Swap stays at 2 GB with `vm.swappiness=10`.

**DB connections** (role limit 120):

| Pool | Connections |
|---|---|
| Platform pool (**[v]** `db/platform-db.ts`, 3 → 5) | 5 |
| `ecms-site` (`ecms_site_ro`, `CONNECTION LIMIT 5`) | 2 |
| Tenant pools (30 × 3, worst case) | 90 |
| Jobs and backups | ≤ 6 |
| **Total** | **≤ 103** |

### 8.3 Caddy (`deploy/Caddyfile` plus `deploy/caddy/{common,api,files,spa,platform,center}.caddy`)

- Host blocks as in §1.2. The **first rule in every host snippet is `respond /__site/* 404`**.
- Fix the hashed-asset regex to `-[0-9A-Za-z_-]{8}\.(js|css|woff2?)$`, plus `?v=` assets. **[v]** Today it is `-[0-9A-Z]{8}` and misses most chunks, such as `chunk-4_zod2HZ.js`.
- `@asset { file { try_files {path} }  not path */ }`. Without `not path */`, `/` matches the web-root directory and `file_server` serves the SPA `index.html` instead of the marketing home.
- `/downloads` (exact path) is in the SPA paths. **[v]** `app.routes.ts` redirects it to `download`.
- `?X-Frame-Options "DENY"` (**[v]** `deploy/Caddyfile:70` today).
- `/files/*` file_server: allowed extensions only, `nosniff`, `default-src 'none'; sandbox`, immutable.
- `log_skip` and noindex on `/__preview/*` and `/portal/*`, plus the existing `/r` and `/s`.
- Fonts under `/media/*` get `Access-Control-Allow-Origin *`.
- An explicit `www.ecms` block. **[v]** Today `www` is reserved, so tls-ask refuses it and the browser fails at the TLS handshake.
- 308s on the platform host for legacy console paths. These are enabled only after the `admin-base-capable` release is live (§8.5).
- Center Phase 3 block: `/__preview/*` → API, `SITE_PATHS` → ecms-site, and everything else as today.
- The `ecms-site` upstream uses `lb_try_duration 2s`, plus the `handle_errors` fallbacks in §1.2.
- **`scripts/deploy-caddy.sh`** (new; **[v]** `deploy.sh` never ships the Caddyfile):
  1. upload;
  2. `caddy validate`;
  3. back up the current file;
  4. swap;
  5. `systemctl reload caddy`;
  6. probe the platform `/` (expects `X-ECMS-Renderer: site` after M1.0), `/admin/login`, a center `/`, `/r/x`, `/s/x`, `/__site/purge` (expects 404) and `/api/public/health`;
  7. restore automatically on any failure.
- **Local front door:** `deploy/local-caddy/Caddyfile` on **:4400** imports the same snippets (upstreams from `{$ECMS_API}`, `{$ECMS_SITE}` and a prod `ng build` root) and sends the production CSP. New e2e suites run there; existing specs stay on :4300.

### 8.4 Wildcard TLS

- Download a pinned Caddy build with `caddy-dns/cloudflare` from Caddy's download service. Verify `caddy list-modules` and the checksum locally, upload it, and keep the old binary for rollback. Nothing is compiled on the VPS.
- `CF_API_TOKEN` (Zone:DNS:Edit, `tadreb.live` only) goes in `/etc/caddy/caddy.env`.
- `*.ecms.tadreb.live { tls { dns cloudflare {env.CF_API_TOKEN} } import center }`.
- `https:// { tls { on_demand } import center }` stays, for custom domains only.
- tls-ask's `centerShaped()` checks the slug **shape** only. The DB decides.

### 8.5 Backups, monitoring, deploy, rollback

- **Backups** (`deploy/ecms-backup.sh`):
  - Dump every tenant that is not archived nor being reset (`resetting`: the wipe takes its own safety dump; §4.7) (**[v]** today only `active` and `suspended`, `:31`). Filter with `AND EXISTS (SELECT 1 FROM pg_database WHERE datname = tenants.db_name)`, so failed centers whose database was dropped are skipped.
  - If `pg_dump` still hits a missing database, log a WARN and continue. One bad center never aborts the run.
  - Nightly encrypted `rclone crypt` copy to DigitalOcean Spaces for the dumps and `/var/lib/ecms/files`: 30 daily copies plus 12 monthly copies.
  - A quarterly restore drill.
- **Monitoring:**
  - an external uptime check on the marketing `/`, `/api/public/health` and `demo.ecms.tadreb.live/admin/login`;
  - `ops_alerts` on the dashboard, pushed to the owner through Odoo `send_notification` once that is configured;
  - a timer that checks disk and memory.
- **Deploy:**
  - `scripts/release.sh` builds the web app (including the site bundles), the API (`dist/main.js` and `dist/site/main.js`) and `cms/seed`, and writes `VERSION` with the release markers.
  - `scripts/deploy.sh`:
    1. rsync;
    2. `migrate --all`;
    3. switch the symlink;
    4. restart `ecms-api` and check its health;
    5. restart `ecms-site` and check `127.0.0.1:3001/__site/health` with the site key;
    6. `curl -fsH 'Host: ecms.tadreb.live' 127.0.0.1:3001/` must return 200 HTML;
    7. keep 5 releases;
    8. on failure, roll back both processes.
  - CI runs the previous API release against the migrated schema (the proof that migrations are expand-only).
- **Rollback:**
  - **Order: Caddy first, then code.** Restore the previous Caddyfile (removing the 308s and the ecms-site routes) before switching the code symlink back.
  - `deploy.sh` **refuses to roll back below the `admin-base-capable` marker** while the live Caddyfile has the `/admin` redirects.
  - Code: symlink (migrations are expand-only).
  - Features: runtime switches without a deploy (`signup.mode`, `billing.enabled`, `enforcement`, per-center `site_settings.enabled`, `portal_settings.enabled`).
  - Caddy binary: the old one.
  - All of this is written down in `docs/OPS.md`.
- **Environment** (`config/env.ts` + `deploy/api.env.example`):
  - Add the keys missing today: `ECMS_SECRET_KEY`, `ECMS_SECRET_KEYS_OLD`, `LMS_API_URL`, `LMS_OFF_GRACE_SEC`, `LMS_SWEEP_MS`.
  - New keys: `SITE_PORT`, `SITE_DATABASE_URL` (read-only role), `WEB_DIST_DIR`, `FILES_DIR`, `SITE_CACHE_MB`, `ODOO_API_URL`, `ODOO_ENV`, `ECMS_INSTANCE_ID` (part of the Odoo `ecms_ref`), `OTP_DELIVERY`, `BILLING_KILL_SWITCH`.
  - **`ECMS_SECRET_KEY` becomes required** through `superRefine` when `OTP_DELIVERY != off`, Odoo billing is configured, or the site process is enabled. Today it is optional (**[v]** `config/env.ts:37`).
  - The preview key, OTP pepper, IP-hash salt and site purge key are all derived from it by HKDF, so no new secrets are needed.
  - **Rotating it** (documented in `docs/OPS.md`) invalidates live preview links, open OTP challenges and the site key, and resets the hash-based rate limits.

### 8.6 Live Odoo addon deployment runbook (`docs/OPS.md`)

The live Odoo is the production LMS (`api.tadreb.live`), so:
1. Back up the Odoo database and filestore first.
2. Install on a **staging copy** of the live database and run the module tests plus the LMS developer-API smoke test there.
3. Schedule an install window with the owner. Open question 12 asks who installs and when.
4. Install only the new modules with `-i mf_ecms_billing_api,mf_ecms_billing_otp`. **Never use `-u all`.**
5. Create the sandbox company and run the setup button, which also enables portal payment.
6. Smoke-test the LMS developer API and one LMS payment afterwards.
7. Roll back by uninstalling the two modules, or restore the backup if anything else changed.
8. The `fawry_language_mode` commit touches the provider shared with LMS payments. It defaults to `en-gb` and ships only after its own LMS payment regression run.

---

## 9. Phased delivery

**Process (as in earlier rounds):**
- A **step-0 contract commit** by one lead agent owns every shared or hot file: `packages/shared/**`, `*.schema.ts`, `drizzle/**`, `package.json`, `app.module.ts` registrations and route skeletons.
- Then parallel work packages run in `~/ecms-wt/<id>` worktrees, each with its own ports and DBs (API 33xx, site 34xx, web 53xx, front door 44xx).
- Integrate into `int` → `node scripts/codemod-lucide.mjs` → the gates (vitest, tsc including `--checkJs site.js`, `ng build`, e2e, the previous-release boot job) → an adversarial review → backup → deploy → **production browser check under the real CSP** → AI_PROGRESS update.

### Release 0: housekeeping (now; ships alone)

- VPS resize and systemd memory limits.
- **The `APP_BASE_HREF` factory**, which works under `/` and `/admin` with no other change, and the `VERSION` marker `admin-base-capable`. This ships before any Caddy redirect.
- Caddy changes through the new `deploy-caddy.sh`: regex fix, `?X-Frame-Options`, the `www` block, center `/robots.txt` set to `Disallow: /`, and `respond /__site/* 404`.
- Guard `/design` with `isDevMode()` (**[v]** unguarded at `app.routes.ts:15`).
- Complete `api.env.example`.
- Backups for every non-archived center whose database exists, plus the off-site rclone copy; the uptime monitor.
- `scripts/dev/odoo-ecms.sh` (addons-path override).
- **The owner starts now:** Meta template approval, Fawry merchant onboarding for ECMS, the Cloudflare token, legal texts, and the `ecms_site_ro` role with the DBA.

**Acceptance:**
- Every existing host and link behaves the same (links-regression run against production).
- `/admin/login` already works on the platform host.
- The restore drill passes.
- Hashed chunks are immutable.

### Phase 1: marketing site, self-serve signup, `/admin`, plans and subscriptions, CMS, leads (no payments)

**Step 0 `p1-0` (lead) delivers:**
- **Shared:**
  - `commerce.ts`, `cms.ts`, `site/{blocks,themes,paths,seo,richtext,preview-protocol,dto}.ts`, `platform-perms.ts`;
  - `routes.ts` (`API.saas.*`, `API.platform.*` additions, `API.publicSite.*`), `testids.ts`, `notifications.ts` (`subscription.*`);
  - `api.ts` `RESERVED_SLUGS`;
  - `registry/platform.ts`: models `saas-plan`, `saas-plan-price`, `saas-subscription` (read-only), `lead`, `lead-activity`, `signup` (read-only), `cms-post`, `cms-category`, `cms-redirect`, `platform-admin` (create), `platform-audit`, `ops-alert`; and the `plan` field removed from `tenant`;
  - the duplicate-export check.
- **Database:** `platform.schema.ts` and `drizzle/platform/0002_sales_cms.sql`, with the cutoff-based backfill and the guarded grants.
- **Config:** `config/env.ts` (new keys and the `ECMS_SECRET_KEY` `superRefine`) and `api.env.example`.
- **Wiring:**
  - **`runInPlatformTx()`** in `core/tenancy/tenant-context.ts`, `afterCommit()` honouring it, and the platform branch of `inWriteTx` (`registry/scope.ts`) routed through it;
  - `registry/hooks.ts` widened to `TenantConn | PlatformConn`;
  - `isPublicPath()` gains `/api/public/collect` and `/api/public/rum`;
  - module stubs (`CommerceModule`, `CmsModule`, `MediaModule`, `SitePreviewModule`) registered in `app.module.ts`;
  - the `apps/api/src/site/main.ts` entry skeleton plus a `build:site` script;
  - `auth/boot.controller.ts` (the `access` field);
  - `platform/validation.ts` keeps `plan` optional and ignored, and adds `subscription: {planCode}`.
- **Web:**
  - `app.routes.ts` skeleton: `signup` (platform-only guard), the top-level `subscription` route, admin content, settings and dashboard stubs;
  - a `subscription-banner` slot in `shell.ts`;
  - `angular.json` site entries;
  - `apps/web/proxy.conf.json` gains `/files`, `/__preview` and `/downloads`, so `ng serve` editors work (**[v]** it proxies only `/api` today);
  - `features/platform-admin/provision-checklist.ts` moved to `shared/ui/`;
  - empty i18n scopes `cms`, `signup` and `subscription` (admin strings extend the existing `platform` scope).
- **Docs:**
  - `docs/SALES.md`, `docs/SITE.md`;
  - **`docs/ODOO-ECMS-API.md` v1, with every callname, so Odoo work can start early**;
  - the ownership table in `docs/CONTRACTS.md`;
  - the `docs/ARABIC-STYLE.md` public-site CTA rule and the «اشتراك المركز» glossary entry.
- **Tests:**
  - a CI test that no seeded or live slug is reserved, plus a startup self-check that raises an `ops_alert`;
  - a startup check for tenants without a subscription;
  - a vitest Arabic lint over `public/i18n/**/ar.json` and the CMS seed, covering the colloquial table and common hamza errors;
  - a CI check that the `platform_settings` zod schemas contain no secret keys.
- **Spikes:**
  1. Angular `inject:false` output names and font URL resolution;
  2. base `/admin` with lazy chunks, transloco, `/print` `window.open` and the notification links;
  3. the VPS Caddy version (`log_skip`, `handle_errors`, `not path */`);
  4. sending OTP through `_get_otp_*` without `mf_lms_messages`.

**Work packages:**

| WP | Owns (exclusive) | Delivers | Size |
|---|---|---|---|
| **I1 infra** | `deploy/**` (including `deploy/local-init.sql` for the role and `deploy/ecms-backup.sh`), `scripts/{release,deploy,deploy-caddy}.sh`, `deploy/local-caddy/**`, `deploy/systemd/ecms-site.service`, `docs/OPS.md` | Release 0 items; the Caddy split and platform routing; `/__site` blocking; the `ecms-site` unit; front door :4400; rollback ordering and the marker guard; the Odoo runbook (§8.6); the wildcard certificate (needed for 1b) | M |
| **A1 commerce core** | `apps/api/src/commerce/{plans,subscriptions,lifecycle,signup,otp,leads,handoff,settings,metrics,analytics,retention,odoo}/**`, `platform/tenants.service.ts` (subscription, `source`, `ownerPasswordHash` variant, explicit plan choice, `plan='trial'`), `platform/tls-ask.controller.ts` (shape check), `cli/odoo-credentials.ts`, `apps/api/test/commerce/**`, `apps/api/test/fakes/fake-odoo-server.ts` (ping, send_otp) | Signup API, OTP service with budgets per purpose, leads API, lifecycle tick (billing off: `past_due` banner only), metrics rollup, analytics relay (GA4 MP and CAPI), RUM intake, handoff, retention job | L |
| **A2 CMS and media** | `apps/api/src/cms/**` (except `cms/seed/**`), `apps/api/src/core/media/**`, `apps/api/src/site-preview/**`, `core/http/request-log.ts` (redaction), `apps/api/test/{cms,media}/**` | Drafts, publish, versions, globals (including `signup_texts`), posts, redirects; scheduled publish; epoch plus purge (with epoch and site key); media pipeline including YouTube poster capture; preview tokens and preview controller | M |
| **A3 platform auth and admin API** | `auth/accounts.ts`, `auth/decorators.ts` (additions), `apps/api/src/platform/{staff,dashboard,admin-actions}/**`, `@Can`/`@PlatformApi` on platform controllers, `test/auth/route-inventory.spec.ts` | Roles → permissions; staff creation; `/api/platform/{dashboard,badges}`; subscription override endpoints | M |
| **S1 renderer and site-kit** | `apps/api/src/site-kit/**` (including `num.ts`), `apps/api/src/site/**`, `apps/web/src/site/**` (site.scss, site.js, mock-screen CSS), `apps/api/test/site/**`, `scripts/site-shots.mjs` | Every marketing route, blocks, SEO, JSON-LD, sitemap and robots, CSP builder, consent banner; HTML cache with query rules; byte-bounded payload LRU; purge (proxy rejection plus site key) and epoch poll; `X-ECMS-Renderer`; SPA-index fallback (for Phase 3) | L |
| **C1 content and design** | `apps/api/src/cms/seed/**`, `apps/api/src/cli/migrate.ts` (the cms-seed call), the `docs/DESIGN.md` addendum, `docs/design/mock/**`, `docs/PRIVACY.md` | **M1.1 static mock** of home and pricing (Arabic, mobile and desktop) for owner approval; Arabic (ARABIC-STYLE) and English copy for every page; feature pages; FAQ; about 10 help articles adapted from `docs/POS-SETUP.md` and others; 3 launch posts; legal drafts **flagged for lawyer review**; the platform DPIA and retention policy | M |
| **W1 admin console** | `core/auth/**`, `core/layout/{menu,sidebar,topbar}.ts`, `features/platform-admin/**` → `features/admin/{dashboard,centers,plans,subscriptions,leads,signups,settings,staff,audit,health}/**`, `public/i18n/platform/**`. **Not** `features/auth/login.page.*`. | Console under `/admin`, `PLATFORM_HOME`, menus, every module except content; plan selects replaced in create-center and center-detail | L |
| **W2 CMS editor** | `apps/web/src/app/shared/site-editor/**`, `features/admin/content/**`, `public/i18n/cms/**` | §5.3 | L |
| **W3 signup and center trial UX** | `features/signup/**`, `features/subscription/**` (the top-level page), `features/settings/center/subscription.section.ts` (a link only), `features/settings/center-settings.page.ts` (section registry, Phase 1), `core/layout/subscription-banner.ts`, `features/auth/login.page.*` (handoff fragment and `replaceState`, phone prefill), `core/http/public-link.ts`, `public/i18n/{signup,subscription}/**` | The wizard; the trial banner; the subscription page (trial view, where «الاشتراك الآن» shows «التواصل معنا» while billing is off) | M |
| **O1 Odoo channel** (Odoo repo) | `$O/mediafish/mediafish_ecms_app/mf_ecms_billing_api/**` (authentication, dispatch, idempotency, redacted audit, environments, `ping` with `portal_payment_enabled`), `$O/mediafish/mediafish_ecms_app/mf_ecms_billing_otp/**` (`send_otp` with a key per send and no code or hash stored), their tests and `docs/API.md` | The Phase 1 rows of §3.1–3.3 | M |
| **Q1 QA** | `e2e/{marketing,signup,find-center,admin-console,admin-cms,route-move,links-regression,site-internal}.spec.ts`, `e2e/helpers/**`, a Playwright project for :4400, `scripts/test/{lighthouse,axe,visual}.mjs` | §Tests below | M |

**Phase 1 endpoints.**

Platform host, public (route kind `platform`):
- `POST /api/public/leads` and `/api/public/leads/form` (no-JS 303)
- `POST /api/public/signup/start`, `/:id/otp/resend`, `/:id/verify`, `/:id/complete`
- `GET /api/public/signup/slug`, `/:id/status`
- `POST /api/public/find-center/start`, `/verify`
- `GET /api/public/saas-plans`

Any host (`isPublicPath`, `@AnyHost`, no tenant resolution):
- `POST /api/public/collect`, `/api/public/rum`

Platform admin (`@PlatformApi` + `@Can`, all under `/api/platform/*`):
- engine `/api/m/{saas-plan,saas-plan-price,saas-subscription,lead,lead-activity,signup,cms-post,cms-category,cms-redirect,platform-admin,platform-audit,ops-alert}`
- `GET /api/platform/dashboard`, `/api/platform/badges`
- `POST /api/platform/subscriptions/:tenantId/{extend-trial,exempt,set-founding,set-plan,force-state,note}`
- `POST /api/platform/signups/:id/{approve,reject}`
- `GET|PUT /api/platform/cms/pages/:id/draft`; `POST /api/platform/cms/pages`, `/:id/publish`, `/:id/versions/:v/restore`, `/preview-token`, `/share-link`
- `GET|PUT|POST(publish) /api/platform/cms/globals/:key`
- `PUT /api/platform/cms/posts/:id/draft`, `POST …/publish`
- `POST|GET|DELETE /api/platform/cms/media`
- `GET|PUT /api/platform/settings/:key`; `PUT /api/platform/secrets/:key` (analytics keys only, owner)
- `POST /api/platform/integrations/odoo/{ping,test-otp}`

Center host:
- `GET /api/subscription` (owner)
- `POST /api/auth/handoff` (1b)
- `/api/boot` + `access`

Any host:
- `GET /__preview/:token` (API)

**Phase 1 SPA pages:**
- `/admin/login`, `/admin` (dashboard)
- `/admin/m/tenant`, `/admin/centers/:id` (+ subscription panel), `/admin/m/saas-subscription`
- `/admin/plans`, `/admin/m/lead`, `/admin/leads/board`, `/admin/m/signup`
- `/admin/content/{pages,pages/:id,blog,help,media,navigation,seo,redirects,legal,signup-texts,consent-analytics,system-pages}`
- `/admin/settings/{signup,lifecycle,otp,integrations}`, `/admin/staff`, `/admin/audit`, `/admin/health`
- `/signup` (platform host only)
- center `/admin/subscription`, which is `/subscription` under the root base

**Tests:**
- **Unit:**
  - escaper and `SafeHtml`; URL sanitizer; block schemas; rich text with an XSS corpus;
  - CSP builder; sitemap, hreflang and JSON-LD; theme token validation; `num()`;
  - slug suggestion; OTP HMAC, limiter and budgets per purpose; the `send_otp` key per `send_count`;
  - the `nextSubscriptionState` and `accessFor` tables; metrics math (÷1.14, yearly ÷12);
  - the `APP_BASE_HREF` factory; HTML cache key rules (random query strings do not grow the LRU).
- **Integration (local PG):**
  - 0002 run twice, plus the founding backfill: 2 live-like centers → founding and never invoiceable; a center created after the cutoff is **not** stamped founding and raises the alert;
  - signup → OTP (fake Odoo) → provision → trialing; assisted mode with the password hash set to NULL after `done`;
  - **OTP resend really re-sends**;
  - one trial per phone; caps → assisted; slug race → 409;
  - publish → epoch → purge → new HTML;
  - **platform after-commit ordering**: the purge and worker wake are observed only after commit, never after a rollback;
  - scheduled publish; media sniff and strip;
  - roles enforced on the engine and on `/api/platform/*`; reserved-slug collision test;
  - **lead and OTP limits counted in the DB survive a restart**;
  - **staff guards reject the `signup` and `handoff:t:<id>` audiences**;
  - the `ecms_site_ro` grants: SELECT works, writes fail, and `tenants.settings` and `owner_phone` cannot be read.
- **HTTP:**
  - HTML statuses and headers (CSP, ETag/304, real 404, noindex on preview, sandboxed preview);
  - `ecms-site` answers GET and HEAD only (405 otherwise);
  - `/__site/*` with `X-Forwarded-For` or without the key → rejected.
- **CI:** the previous API release boots and passes the smoke test on the migrated schema.
- **e2e on :4400 (production build and CSP):**
  - every marketing page in AR and EN, with 0 console errors;
  - **platform `/` is served by ecms-site** (`X-ECMS-Renderer: site`), and `/downloads` reaches the SPA;
  - **Caddy blocks `/__site/*`** (GET and POST → 404);
  - **no request to google or facebook domains, ever**, and `/api/public/collect` is called only after consent;
  - signup with `OTP_DELIVERY=log` → handoff into the center, with the `#handoff` fragment removed from the URL;
  - `/signin` with an unknown or invalid slug → inline error, no redirect;
  - find-center;
  - admin edit → preview → publish → live in ≤ 5 s;
  - `/admin` console flows; legacy `/m/tenant` → 308;
  - **links regression:** `/r/:t`, `/s/:t`, `/pos`, `/kiosk`, `/print/*`, `/download`, `/downloads`, center `/login` and `/admin`, and a custom-domain host.
- **Existing e2e:** the 23 specs on :4300 pass unchanged.
- **Visual and performance:** an AR/EN × 390/1440 matrix for every marketing page and admin screen, reviewed in a design-critic pass; Lighthouse and axe budgets (§1.7).

**Milestones:**
- **M1.0:** with the Release 0 `admin-base-capable` build live, a separate `deploy-caddy.sh` run enables the 308s and ecms-site with an interim home page. Ship it.
- **M1.1:** the owner approves the static design mock. This gates the block library.
- **M1.2:** the full marketing site, CMS, blog, help, legal, leads, admin modules, consent and server-side analytics, with signup in **assisted** mode. Ship it.
- **M1.3 (1b):** **instant** signup. Preconditions:
  - the live Odoo has `mf_ecms_billing_otp` installed per §8.6, approved templates and a healthy `ping`;
  - a live test on the owner's phone passes, including a resend;
  - the wildcard certificate is in place;
  - the handoff passed its security review.

**Acceptance:**
- The Arabic home and `/en` are served server-side, with valid JSON-LD, sitemap, robots and real 404s.
- The Lighthouse and axe budgets are met.
- The owner can edit any page, nav item, SEO field, legal page, signup text, OTP SMS template or plan text in both languages and publish it. The change is live in ≤ 5 s with no deploy, and version restore works.
- Plan prices are editable and reflected on `/pricing` and in the JSON-LD.
- Leads from `/demo` and `/contact` appear with a badge.
- With OTP (fake and local Odoo), a center is provisioned in ≤ 60 s and the owner lands signed in with a 14-day trial.
- The two live centers are on founding, with no banner and no change in behavior.
- Roles restrict modules, and every admin action is audited.
- No third-party request appears on any ECMS origin.
- `/__site/*` cannot be reached from outside.
- RSS stays within budget.

### Phase 2: Fawry payments and Odoo accounting

- **Step 0 `p2-0`** (delivered on branch `saas-p2-0`; the contracts, the paywall-seam decision and the work-package
  ownership table that supersedes the one below are in docs/CONTRACTS.md «Phase 2 (billing) — step 0»):
  - shared `saas-billing.ts`;
  - `0003_odoo_billing.sql`: `billing_customers` PK `(tenant_id, environment)`, unique indexes that include the environment, `cancel_reason`, `billing_cursor`;
  - the final billing section of `docs/ODOO-ECMS-API.md`;
  - fake-server extensions (`/__env`);
  - registry `saas-invoice` and `saas-payment` (read-only);
  - `main.ts` sets `rawBody:true`, and billing HTTP specs pass `{rawBody:true}` to `createNestApplication()` themselves;
  - `isPublicPath` gains `/api/public/billing/odoo-events`, and the controller skeleton is decorated `@AnyHost() @Public()`;
  - decorators `@ReadOnlySafe`, `@AllowReadOnly`, `@BillingAccess`;
  - `NOTIF_KINDS` entries under `subscription.*` only;
  - the `platform_settings.billing.testTenantIds` schema.
- **Work packages:**

  | WP | Owns |
  |---|---|
  | **O2 Odoo billing** | Billing callnames; sandbox-company environments; setup button (tax, journal, `enable_portal_payment`); branded `/ecms/pay/*` and return route; event hooks and outbox; crons; global `ecms_ref` index; tests. A separate optional commit for `fawry_language_mode` (default `en-gb`, plus an LMS payment regression run). |
  | **B1 API billing** | `commerce/billing/**` (including `env-switch.ts` and the test-tenant guard in checkout and apply), the `commerce/odoo/**` calls, worker, checkout, events controller, poll and reconcile jobs, `cli/lms-reseal.ts --platform`, `apps/api/test/billing-saas/**` |
  | **B2 access gate** | `auth/guards/subscription-access.guard.ts`, `auth/auth.module.ts` (guard order; sole owner in this phase), tags across controllers (`registry/generic.controller.ts`, POS, kiosk, reports), `auth/boot.controller.ts` (Phase 2 changes), jobs that skip `billing_only` centers, the SPA paywall shell (no SSE, badges or LMS status in `billing_only`) |
  | **B3 lifecycle and dunning** | `commerce/lifecycle/**`: renewals, `RESTRICT_OK`, shadow mode, reminders, cancel or credit at lock, reactivation |
  | **A4 TOTP** | `auth/totp.ts` (RFC 6238 over `node:crypto`, hashed recovery codes), `auth/auth.controller.ts` and `auth/accounts.ts`. Mandatory for owner and accounting. |
  | **W4 billing UI** | `features/subscription/**` (the center page at `/admin/subscription`): see the list after this table |
  | **R1 money review** | Property and fault-injection suites, adversarial review |

  **W4 billing UI delivers:**
  - **Center page** (`features/subscription/**`, at `/admin/subscription`):
    - plan and period choice;
    - billing details form («بيانات الفاتورة»);
    - «الدفع الآن» redirect;
    - return page «جارٍ تأكيد الدفع…»;
    - Pay-at-Fawry reference card with its expiry and «إلغاء الرقم المرجعي»;
    - invoices with PDF;
    - cancel at period end;
    - the paywall view.
  - **Admin billing** (`features/admin/billing/**`): invoices, payments, revenue, AR aging, reconciliation and alerts.
  - **Integrations readiness** checklist.

- **Phase 2 endpoints:**
  - Center host (owner, `@BillingAccess`):
    - `PUT /api/subscription/billing-details`
    - `POST /api/subscription/checkout`
    - `POST /api/subscription/invoices/:id/{pay,refresh,cancel-reference}`
    - `POST /api/subscription/cancel`
  - Platform:
    - `POST /api/platform/billing/invoices/:id/{resync,cancel,credit,refresh-link,cancel-reference}`
    - `GET /api/platform/billing/{revenue,aging,reconciliation}`
  - Any host: `POST /api/public/billing/odoo-events`.
- **Tests:**
  - everything in §3.9;
  - a center billing e2e → Demo payment on local `finance199` → `active`;
  - a read-only list-browsing e2e;
  - the billing_only paywall makes no 402 burst;
  - **test-environment isolation**: a test-env payment never activates a tenant that is not a test tenant;
  - an env switch cancels old-environment invoices;
  - one Fawry staging pass (card, Pay-at-Fawry reference, wallet) before going live.
- **Rollout:**
  1. **2a:** deploy with billing disabled.
  2. **2b:** install the addons on the live Odoo per §8.6. Then run `ODOO_ENV=test` against the live Odoo's sandbox company (or a dry run). **Only tenants in `billing.testTenantIds`** (an internal test center) can be invoiced. Every other center's «الاشتراك الآن» shows «التواصل معنا».
  3. **2c:** switch to `ODOO_ENV=production`. `env-switch.ts` cancels any leftover test invoices. The owner pays one real small invoice for the internal test center, and the accountant checks the VAT lines, journal and reconciliation. Then invoicing opens for new trials. Extend any trial ending within 7 days.
  4. Enforcement runs in `shadow` for 14 days with at least 7 clean reconciliation days, then turns `on`.
- **Acceptance:**
  - trial → «الاشتراك الآن» → Fawry card → `active`, with the period starting at the trial end;
  - a Pay-at-Fawry reference is shown and, when paid later, activates the subscription;
  - a pending reference can be cancelled and the invoice paid by card;
  - a callback is reflected in ≤ 1 minute, and a lost callback is recovered by polling in ≤ 5 minutes;
  - no double invoice or extension under any injected fault;
  - totals equal list prices;
  - the gate matrix is enforced and every override is audited;
  - founding centers are never invoiced;
  - test-environment activity never changes a real center.

### Phase 3: center websites

- **Step 0 `p3-0`:**
  - shared `site/center-blocks.ts`, center themes and public DTOs;
  - `drizzle/tenant/0013_center_site.sql` (including the 404 and 503 texts);
  - `drizzle/platform/0007_site_publications.sql` (planned as `0004`; §2.2's numbering note), with the payload capped at 512 KB and the guarded `ecms_site_ro` grant;
  - permissions in `perms.ts` and `SEEDED_ROLES`;
  - registry `site-inquiry`;
  - the `SITE_PATHS` Caddy spec, including `/__preview/*` on center hosts;
  - the `/admin` staff-entry routing and the `landingUrl()` change.
- **Work packages:**

  | WP | Owns |
  |---|---|
  | **A5 center site API** | `apps/api/src/cms/center/**`: editor endpoints, publish → snapshot, `public-catalog.ts`, `SiteDataRefresher`, hooks, inquiries API (limits counted in the DB) and notifications, teacher profiles, group publication, starter-site generator, media quota, the canonical-domain validator |
  | **S2 center renderer** | `site-kit/blocks/center/**`, `site-kit/themes/**`, `apps/web/src/site/themes/**`, `site/center-*.ts`, the 503 and 404 pages, the SPA-index fallback for unpublished centers **and for render exceptions** |
  | **W5 builder for centers** | `features/website/**`, which wraps `shared/site-editor` with `scope='center'`: theme gallery, teachers panel, group publishing, inquiries inbox, the «تعيينه نطاقًا أساسيًا للموقع» action (writes `site_settings.canonical_domain`), and the 404/503 text editors. Sole owner of `shared/site-editor/**` changes in this phase. |
  | **I2 infra** | Center `SITE_PATHS` routes, `/__preview/*` on center hosts, `handle_errors` fail-open, robots and sitemap, media permissions and backup |
  | **Q3 QA** | See the list after this table |

  **Q3 QA delivers:**
  - a 4 themes × AR/EN × 390/1440 visual matrix, and Lighthouse per theme;
  - a `SITE_PATHS`/SPA disjointness test;
  - an **unpublished `/` byte-identical** test, **including when ecms-site throws**;
  - the XSS corpus extended to center-editor input;
  - a crawl load test from the dev machine (never on the VPS) asserting **0 tenant pool opens** for site GETs and for RUM beacons on center hosts;
  - custom-domain removal protection still holds after a canonical domain is set.

- **Endpoints:**
  - `GET|PUT /api/website/pages/:id/draft`, `POST …/publish`, `GET|PUT /api/website/settings`, `POST /api/website/media`
  - `GET|PUT /api/website/teachers/:id`, `/api/website/groups/:id`
  - `POST /api/website/starter`
  - `POST /api/public/site/inquiries`
  - engine `site-inquiry`
- **As built at p3-0:** the step-0 contracts, seams, file paths and the adjusted ownership table are in docs/CONTRACTS.md
  «Phase 3 (center websites) — step 0 `p3-0`» (it wins over this section on names and paths): A5 also owns the inquiry
  intake body and the preview provider (`CENTER_PREVIEW_RENDERER`); S2 plugs into ecms-site through
  `site/center-handler.ts` and owns `site-kit/center-api.ts`'s bodies and `center.scss`; W5 is the sole owner of
  `shared/site-editor/**` (generalized over `BlockCatalog`); I2 turns `scripts/test/caddy-center-site.spec.ts`'s todos
  into checks.
- **Rollout:** starter drafts for both live centers; the desktop app opens `/admin`; a pilot on `demo`, then opt-in for each center.
- **Acceptance:**
  - a center picks a theme, edits, previews and publishes; `/` becomes the site and staff use `/admin`;
  - only whitelisted data appears, and a group or teacher change shows within 2 minutes;
  - inquiries reach the inbox and the bell;
  - a custom domain serves the site with the right canonical, and the auto subdomain stays non-removable;
  - a locked center shows the 503 page;
  - Lighthouse mobile ≥ 95;
  - a center without a site sees zero change.

### Phase 4: student and guardian portal

- **Step 0 `p4-0`:**
  - shared `portal.ts`;
  - `0014_portal.sql`;
  - the `@PortalApi` audience, cookie and guard contracts;
  - privacy notice texts;
  - **an engine form extension slot** (`engine/form/**`) for the student-page portal panel.
- **Work packages:**

  | WP | Owns |
  |---|---|
  | **A6 portal auth** | `apps/api/src/portal/auth/**`: OTP login, sessions, limits counted in the DB, login links |
  | **A7 portal data** | `apps/api/src/portal/data/**`: authorization on every request (phone, guardian phone, contacts; no `whatsapp`), DTOs, access log |
  | **W6 portal web** | `features/portal/**`, `public/i18n/portal/**`, `core/theme/**` (per-center portal theming) |
  | **W7 staff management** | `features/settings/center/portal.section.ts`, `features/settings/center-settings.page.ts` (section registry, Phase 4), a student-page panel in the p4-0 slot (contacts, blocks, login link and QR as absolute URLs, sessions), the site header link |
  | **P1 privacy** | `docs/PORTAL.md` DPIA (extends `docs/PRIVACY.md`), retention jobs, consent texts |
  | **Q4 QA** | Isolation tests: a staff token is rejected on portal routes and the reverse; guardian A never sees B; a changed guardian phone gives 401 on the next call; `show_money` respected; enumeration timing; OTP abuse limits across restarts; the portal budget never starves signup |

- **Endpoints:**
  - `POST /api/portal/auth/{request,verify,refresh,logout,link}`
  - `GET /api/portal/{children,student/:id/overview,attendance,marks,results,exams,schedule,lms,balance,receipts}`
  - `GET|DELETE /api/portal/sessions`
  - staff: `/api/portal-admin/{settings,contacts,blocks,links,sessions}`
- **As built at p4-0:** the step-0 contracts, seams, file paths, the 15 deviations and the adjusted ownership table
  (A6 / A7 / W6 / W7 / P1 / Q4 with real paths) are in docs/CONTRACTS.md «Phase 4 (portal) — step 0 `p4-0`»: the
  staff API is split between A6 (`/api/portal-admin/{links,sessions}`) and A7 (`settings`, `students/:id`, `contacts`,
  `blocks`); W7 never edits the student page or the settings page (the two registry slots) and also owns the console's
  availability section and the site header's «بوابة أولياء الأمور» link; P1 owns the notices' wording and
  `portal/retention.ts`.
- **Rollout:** a pilot on `demo` (the platform lists it in /admin → الإعدادات, then the owner accepts the processor
  notice and switches it on), then `ibrahiemel-tatawy` once the center has told its guardians. Deploy: tenant 0014 on
  every center (expand-only; no platform migration); until a center is listed nothing changes for it.
- **Acceptance:**
  - one guardian login lists every child;
  - WhatsApp OTP through the local Odoo works, and the staff-link fallback works without Odoo;
  - no field outside the whitelist appears (snapshot tests);
  - no personal data in logs;
  - portal Lighthouse mobile ≥ 90.

---

## 10. Risks, remaining questions, non-goals

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| `CREATE DATABASE` floods on the shared DB server | OTP, hourly and daily caps with automatic fallback to assisted; one trial per phone; serialized provisioning; archive only by admin decision |
| Paid but not activated, or activated without payment | Callback + 5-minute poll + return-page pull + nightly reconciliation; state changes only from pulls; HMAC + timestamp; alerts |
| Test-environment payments touching real centers | `testTenantIds` guard in checkout and apply; unique indexes per environment; env-switch sweep; property tests |
| Wrongly restricting a center | `RESTRICT_OK`, a 14-day shadow period, `exempt_until`, the founding guard, and `billing_only` (the owner can always pay) |
| Token theft on the `/admin` origin | No third-party scripts on any ECMS origin; sandboxed preview; no raw HTML in the CMS |
| Internal renderer endpoints reachable from the internet | `respond /__site/* 404` on every host; ecms-site rejects proxied requests and requires a derived key; e2e |
| Purges or worker wake-ups before commit | `runInPlatformTx()` with an after-commit queue; the epoch carried in the purge; integration test |
| Live links or hosts breaking | Path allowlists; `@asset` excludes `*/`; ecms-site fails open on center `/` by itself; an unpublished `/` that stays identical; links-regression e2e against production; reserved-slug CI and startup checks |
| A rollback breaking the console | The factory ships first; Caddy is rolled back before code; `deploy.sh` enforces the rollback floor |
| Production-only CSP breakage | Front door :4400 with the production CSP; a production browser check after every deploy |
| Odoo outage | Outbox and retries; ECMS never blocks on Odoo; signup falls back to assisted; checkout shows a friendly error |
| Installing on the live Odoo disturbs the LMS | §8.6: backup, staging copy, `-i` only, LMS smoke test, uninstall to roll back; Fawry language change behind an LMS regression run |
| VAT or portal-payment misconfiguration | `ping` checks tax, journal, outstanding account and `portal_payment_enabled`; total assertion; sandbox company |
| Minors' data (PDPL) | Opt-in portal and site; authorization on every request; consent stamps; whitelists; access log; DPIA; retention; encrypted off-site backups |
| An "amazing" site needs real content | C1 is a funded deliverable; mock approval at M1.1; screenshot automation |
| Memory on 4 GB | `MemoryMax` per unit; byte-bounded caches (under 160 MB in ecms-site); no sharp; no SSR framework |

### Remaining questions (only what blocks a later step)

1. **Prices:** monthly and yearly, in EGP, VAT included, and any yearly discount. This blocks a public `/pricing`; until then the page shows «تواصل معنا».
2. **Live Odoo:** the URL, database and company; whether the company is VAT-registered; whether it is the same instance as `api.tadreb.live`; and whether a sandbox company may be created there. This blocks 1b and 2b.
3. **Fawry:** the merchant account for ECMS, its webhook registration, and approval of the `ar-eg` setting in `mf_payment_fawry`. This blocks 2c.
4. **WhatsApp and SMS:** the WhatsApp Business number, approved AR/EN authentication templates (plus utility templates for reminders), and the e& SMS sender name. This blocks 1b and Phase 4.
5. **Cloudflare API token** (Zone DNS Edit for `tadreb.live`). This blocks 1b.
6. **Legal:**
   - texts reviewed by a lawyer;
   - the company's legal name, address, commercial register and tax ID, for the footer and invoices;
   - a DPA with the Odoo operator that covers processing phones for OTP.

   Drafts will be provided. This blocks opening signup and payments to the public.
7. **Analytics:** the GA4 measurement ID and Measurement Protocol secret, and the Meta pixel ID and Conversions API token. Do you accept server-side analytics only? The alternative, client-side tags, requires moving the console to its own host (for example `admin.ecms.tadreb.live`).
8. **Costs and DBA:** the DigitalOcean Volume and Spaces (about $5 a month each), and creating the read-only role `ecms_site_ro` on the shared DB server (role, pg_hba line, `pg_reload_conf()`, CONNECT grant).
9. **Accountant:** confirm that invoices are posted at issue, the dedicated journal, and cancel-or-credit at lock.
10. **Data location (PDPL 151/2020):** which region hosts the VPS, the DB server and the Spaces bucket. Do cross-border transfers (hosting, GA4/Meta server-side events, Odoo OTP delivery) need a PDPL license or a specific consent wording?
11. **`tadreb.live` and `www.tadreb.live`:** what do they serve today? Should they redirect to `ecms.tadreb.live` or link to it, so the domains do not compete in search?
12. **Live Odoo installation:** who installs the addons on the live Odoo, and in which window (§8.6)?

### Non-goals

- Online student fee payments; auto-charging saved cards (renewal is an invoice plus a pay link).
- Proration, coupons, multiple tiers, or enforcing plan limits (`limits` is stored only).
- ETA e-invoicing (later; `l10n_eg_edi_eta` is ready).
- Multi-currency.
- Third-party scripts or images, custom HTML or JS, and free-form layout in sites.
- Per-center analytics (later, through the relay).
- A delegable center billing permission (`subscription:manage`); billing access is owner-only.
- A CRM beyond leads, email marketing, or chat widgets.
- Native apps (the portal is a PWA manifest only).
- SSR of the staff app.
- Odoo Website or the legacy `mf_ecms_*` modules.
- A Cloudflare proxy (DNS stays DNS-only; the media CDN of Phase 5 is DigitalOcean's).
- A public sandbox demo center (the trial is the demo).
- Multi-branch.
- Staff password reset by OTP (a recommended small follow-up after 1b).

### Critical Files for Implementation

- `/home/mohamed/ecms-wt/int/apps/api/src/db/platform.schema.ts`, plus the new `/home/mohamed/ecms-wt/int/apps/api/drizzle/platform/0002_sales_cms.sql` (backfill cutoff, guarded grants, environment-keyed billing tables in 0003)
- `/home/mohamed/ecms-wt/int/apps/api/src/core/tenancy/tenant-context.ts` and `/home/mohamed/ecms-wt/int/apps/api/src/registry/scope.ts` (`runInPlatformTx()`, after-commit for platform writes), with `/home/mohamed/ecms-wt/int/apps/api/src/core/tenancy/host.ts` and `/home/mohamed/ecms-wt/int/apps/api/src/auth/guards/route-kind.guard.ts` (public paths for the callback, RUM and collect)
- `/home/mohamed/ecms-wt/int/deploy/Caddyfile`, split into `deploy/caddy/*.caddy` (`/__site` block, `@asset not path */`, `/downloads`, center `/__preview`), plus `/home/mohamed/ecms-wt/int/scripts/deploy.sh` and the new `scripts/deploy-caddy.sh` (rollback order and marker)
- `/home/mohamed/ecms-wt/int/apps/web/src/app/app.config.ts`, with `app.routes.ts` and `core/auth/landing.ts` (`APP_BASE_HREF` factory, `/admin`, top-level `subscription`, platform-only `/signup`)
- `/mnt/D/Dev27/odoo19/mediafish/mediafish_lms/mf_lms_api_developer/controllers/developer_api.py` (pattern for the new `mediafish_ecms_app/mf_ecms_billing_api`, with redaction and the `send_otp` idempotency exception), with `/mnt/D/Dev27/odoo19/odoo/addons/account_payment/models/account_move.py` (pay-button gating) and `/mnt/D/Dev27/odoo19/mediafish/mediafish_mobile_apps/mf_mobile_app_otp/models/mf_mobile_app.py` (OTP helpers for the bridge)