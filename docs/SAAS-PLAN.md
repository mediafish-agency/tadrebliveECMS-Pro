# ECMS Pro: sales & marketing program — marketing site, self-serve trials, subscriptions (Odoo + Fawry), center websites, student/guardian portal

## Context
The owner is starting sales and marketing. Today `ecms.tadreb.live` shows only a login for one platform admin. There is no product website, no self-serve signup, no pricing, no subscription billing, no public center sites and no student/guardian access. Both live centers were created by hand.

**Outcome:**
- `ecms.tadreb.live` becomes a professional bilingual marketing site that the owner edits from `/admin`. It turns visitors into verified 14-day trials, and trials into paying centers.
- Odoo books invoices, VAT and payments. Owners pay through Fawry.
- Every center gets a themed website it can edit.
- Students and guardians sign in with a WhatsApp code to see their reports.
- Nothing that works today breaks: `/pos`, `/kiosk`, `/r/:token`, `/s/:token`, `/print/*`, the desktop app, the 2 live centers and the strict CSP.

The design comes from a judge panel: 3 architectures (delivery-first, experience-first, risk-first), scored by 3 judges (owner value, engineering/security, feasibility), synthesized, then corrected by a completeness critic (35 fixes). Code claims were verified against `int` (302eb65) and `/mnt/D/Dev27/odoo19`. Base: the **delivery** design (23/30), with the risk design's money and safety rules (22.5) and the experience design's editor and site touches grafted on.
**Full specification** (1,700 lines: every table column, callname payload and test case): `docs/SAAS-DESIGN.md`, the source of truth for the agents. This file is the executive version, approved by the owner on 2026-10-08.

## Your decisions (binding)
| Topic | Decision |
|---|---|
| Order | Phase 1: marketing site, signup, `/admin`. Phase 2: Fawry and Odoo. Phase 3: center websites. Phase 4: portal. |
| Pricing | One flat price per center, monthly and yearly, editable in `/admin`, VAT 14% included. 14-day free trial. |
| Signup | Mobile OTP sent through Odoo SMS/WhatsApp, then a center is created at once on a trial |
| Money | Odoo collects and books: a new Odoo addon on the LMS developer-API pattern, the pay page uses `mf_payment_fawry`, Odoo notifies ECMS, ECMS activates the center. Renewal = a new invoice + pay link each period (Fawry cards can't auto-charge). |
| Odoo | Local `finance199` (`odoo-server.conf`, port 8018) for development; **production Odoo = https://api.tadreb.live** (the instance that also runs the production LMS); billing ships switched off and configurable until it is set up there. The ECMS modules live in their own repo/folder `mediafish/mediafish_ecms_app` as a stand-alone «ECMS Pro» app (owner's request, 2026-10-10) |
| Live centers | `demo` and `ibrahiemel-tatawy` move to a free «founding» plan and are never invoiced |
| Site extras | Book-a-demo / contact + leads list, blog, help center / FAQ, analytics with a cookie banner |
| Center sites | Section builder + themes, editable by center staff |
| Portal | Students and guardians sign in with mobile + WhatsApp code; one guardian login covers all their children; no online fee payment |
| Server | Resize to 2 vCPU / 4 GB |

## Decisions I made for you (defaults; each one is changeable)
1. **Public pages are rendered on the server**, in a new small Node process **`ecms-site`** (built from `apps/api`, typed auto-escaping templates).
   - Google and WhatsApp/Facebook link previews see real HTML. CMS edits go live in ≤ 5 s with no deploy.
   - The staff API's event loop and credentials stay untouched.
   - Rejected: Angular SSR (it would have to make the live SPA SSR-safe, adds a heavy runtime and hydration risk).
   - Public pages use a light **"Signal Pro"** CSS system built on our own tokens and Rubik, not Taiga. Taiga stays for `/admin`, `/signup`, the editors, the staff app and `/portal`.
2. **`/admin` is the console URL on every host.**
   - Platform host: `/` = marketing site, `/admin` = console, and old console URLs get a 308 redirect.
   - Center hosts: `/admin` works from Phase 1. In Phase 3, `/` becomes the center's website and staff use `/admin`.
   - `/pos`, `/kiosk`, `/r`, `/s`, `/print` and `/login` stay where they are.
   - No engine rewrite: a dynamic `APP_BASE_HREF` (`/admin` or `/`) ships first, before any redirect.
3. **Analytics: server-side only.**
   - GA4 Measurement Protocol and Meta Conversions API go through a first-party relay, only after consent.
   - Reason: a third-party script on `ecms.tadreb.live` would share the origin with `/admin`. It could call `/api/auth/refresh` and mint a platform-owner token (verified: the refresh cookie is `Path=/`).
   - Cost: no automatic engagement or demographic data in GA4. Funnel and conversions work fine.
   - Alternative if you want classic tags: move the console to `admin.ecms.tadreb.live`.
4. **Plans.** One public plan «الباقة الاحترافية» (name editable) plus a hidden «founding» plan. Until you set prices, `/pricing` shows «تواصل معنا». In Arabic, the SaaS subscription is «اشتراك المركز».
5. **Lifecycle timers** (all editable):
   - trial 14 days, then a 3-day grace;
   - a paid period, then a 7-day grace;
   - then 7 days read-only, then 30 days locked (the owner can still sign in and pay), then listed as an archive candidate.
   - **A database is never dropped automatically.**
   - Renewal invoices go out 7 days before the end on monthly plans and 14 days on yearly plans. No proration.
6. **Restrictions start late.**
   - Nothing is restricted until billing is live.
   - Then a 14-day "shadow" period logs what would have happened.
   - A center is never restricted unless it was offered a way to pay at least 3 days earlier.
7. **Accounting.**
   - Invoices are posted when issued, in a dedicated journal «اشتراكات ECMS», with a VAT-14%-included copy of `eg_standard_sale_14`.
   - Trials are invoiced only when the owner clicks «الاشتراك الآن».
   - Unpaid renewals are cancelled (or credited) when a center locks.
   - Odoo's `test` environment books into a separate «ECMS Sandbox» company.
8. **OTP.** ECMS generates and verifies the code; Odoo only delivers it.
   - The bridge uses `mf_mobile_app_otp`, not the LMS messages module (that one stores codes in plain text).
   - Signup: SMS first, WhatsApp fallback. Portal: WhatsApp first.
   - Separate daily budgets per purpose, so portal traffic can never starve signups.
9. **Signup modes** `off | assisted | instant`.
   - Production runs **assisted** (lead → you approve → center created) until the live Odoo OTP is ready. Then it switches to **instant**.
   - One trial per phone. At most 5 signups per hour and 25 per day; above that, signups fall back to assisted (protects the shared DB server from `CREATE DATABASE` floods).
10. **Media.**
    - Stored on the VPS at `/var/lib/ecms/files` (a 50 GB DigitalOcean Volume if you approve about $5/month), served from `/files/*`.
    - Images are resized in the browser; the server checks them and strips metadata. No `sharp`.
    - Encrypted off-site copy to DigitalOcean Spaces (about $5/month).
    - No third-party images: YouTube posters are fetched once into our storage, maps use a placeholder until clicked.
11. **Wildcard certificate** `*.ecms.tadreb.live` via Cloudflare DNS-01, before instant signup opens (Let's Encrypt allows 50 certificates a week). On-demand TLS stays for custom domains.
12. **Blog and help** are written in Markdown with a toolbar and live preview (`markdown-it`, HTML off). It is the only new runtime dependency.
13. **Center sites.**
    - 4 themes in v1: «إشارة», «أكاديمي», «نضارة», «هادئ».
    - Defaults: fees hidden, seat availability shown («متاح / أماكن محدودة / مكتمل»), groups not published automatically, English off, «Powered by tadreb.live» on.
    - Student names or photos only with a «تم الحصول على موافقة ولي الأمر على النشر» stamp.
14. **Portal.** Off per center until enabled. Balance and receipts are hidden by default.
15. **Platform staff roles.**
    - `owner`, `sales`, `support`, `accounting`, `content`.
    - TOTP is mandatory for owner and accounting before billing goes live.
    - Center billing is limited to the center owner (`users.is_owner`).
16. **Locked or suspended center:** its website shows a neutral 503 page (text editable), and `/r/:token` receipts keep working.

## Architecture (summary)
```
Cloudflare DNS → VPS (2 vCPU / 4 GB) → Caddy (snippets in deploy/caddy/*.caddy, also used by the local front door :4400)
 every host: /__site/* → 404 (renderer internals never exposed)
 ecms.tadreb.live   /api/* → ecms-api :3000 · /files/* → disk (immutable, sandbox CSP) · /__preview/* → api
                    /admin* /signup* /download(s) → SPA · legacy console paths → 308 /admin{uri}
                    everything else (/, /features, /pricing, /blog, /help, /legal, /signin, /en/*) → ecms-site :3001
 www.ecms…          → 308 to ecms.tadreb.live
 <slug>.ecms… + custom domains
   Phase 1–2: as today (+ /files, robots "Disallow: /")
   Phase 3:  SITE_PATHS (/, /courses, /teachers, /about, /contact, /p/*, …) → ecms-site;
             everything else (/admin, /login, /m, /pos, /kiosk, /r, /s, /print, /portal) → SPA;
             unpublished center or any render error on "/" → identical SPA index (fail-open)
ecms-site: reads only PUBLISHED data from ecms_platform with a SELECT-only role (ecms_site_ro, column grants);
           center sites render from a snapshot (site_publications) → public traffic never opens tenant DBs
ecms-api ⇄ Odoo  POST /ecms/api/v1 (publickey + Bearer, idempotent) ; Odoo → POST /api/public/billing/odoo-events (HMAC doorbell) + 5-min polling + nightly reconcile
Owner pays at Odoo /ecms/pay/<invoice> (branded, Fawry card / Pay-at-Fawry ref / wallet) → back to https://<center>/admin/subscription
```
- **Content flow.**
  - Drafts autosave with optimistic `If-Match`.
  - Publish writes an immutable version and bumps an epoch.
  - After commit, the API tells ecms-site to purge (loopback + derived key). ecms-site also polls the epoch every 15 s.
  - Caches: an HTML LRU of 64 MB, a byte-bounded payload LRU of 48 MB, ETags with 304. Hashed assets are immutable.
- **Preview** = the same renderer through the API (`/__preview/<token>`):
  - a sandboxed iframe, live as you type (800 ms);
  - click a section to select it;
  - a 24 h share link to review on your phone.
- **SEO.**
  - Per-page title and description, canonical, `hreflang` ar-EG/en, Open Graph (1200×630 JPEG).
  - JSON-LD: `Organization`, `SoftwareApplication` with live EGP offers, `FAQPage`, `BlogPosting`; for centers `EducationalOrganization`, `Course`, `Person`.
  - `sitemap.xml` and `robots.txt` per host, real 404s, 301 redirects (created automatically when a slug changes).
- **CSP on site pages:** `script-src 'self'`, `img-src 'self' data:`, no inline scripts (config travels as JSON data blocks). The YouTube or Maps frame is allowed only on pages that use it, and loads on click. The SPA CSP is unchanged.
- **Consent banner:** «قبول الكل / رفض الكل / تخصيص» with equal weight, 180 days. Anonymous Core Web Vitals sampling needs no cookie.
- **Quality gates:**
  - Lighthouse mobile ≥ 95 (performance, accessibility, best practices) and SEO 100;
  - LCP ≤ 2.0 s, CLS ≤ 0.05;
  - HTML ≤ 40 KB, CSS ≤ 45 KB, JS ≤ 15 KB (gzipped);
  - WCAG 2.2 AA, axe 0 serious.
- **Platform transactions:** a new `runInPlatformTx()` with its own after-commit queue, so purges, worker wake-ups and notifications never fire for a rolled-back write. Verified: today `afterCommit` defers only inside tenant `runInTx`.

## Data model
All migrations follow these rules:
- idempotent, with the NOWAIT lock preamble where an existing table is touched;
- **expand-only**, so the previous release runs on the new schema (CI proves it);
- each one has a run-twice integration spec.
Money is `numeric(12,2)`, periods are Cairo dates, and bilingual text is `jsonb {ar,en}`.

- **Platform `0002_sales_cms` (Phase 1).**
  - `tenants` gains `access` (`full | read_only | billing_only`), `source` and `signup_id`.
  - `platform_admins` gains `role`, `phone` and TOTP fields.
  - New tables:
    - settings: `platform_settings` (non-secret, zod per key), `platform_secrets` (sealed, write-only);
    - plans and subscriptions: `plans`, `plan_prices` (immutable once used), `subscriptions` (state, dates, `exempt_until`, version), `subscription_events` (append-only);
    - signup and leads: `signups`, `otp_challenges` (phone HMAC + code HMAC, never raw), `auth_handoffs`, `leads`, `lead_activities`;
    - CMS: `cms_pages`, `cms_page_versions`, `cms_globals` (nav, footer, SEO, announcement, consent and signup texts), `cms_posts` (blog and help), `cms_categories`, `cms_redirects`, `cms_media`, `site_state`;
    - metrics and alerts: `web_vitals_daily`, `platform_metrics_daily`, `ops_alerts`.
  - Backfill:
    - a `founding_cutoff` timestamp;
    - the `founding` plan (free, hidden) and the `standard` plan (no prices yet);
    - a founding subscription for every non-archived tenant created before the cutoff (= the 2 live centers);
    - a startup alert for any tenant without a subscription (it never creates one by itself).
  - Guarded grants for `ecms_site_ro` (column-level on `tenants`: never `settings` or `owner_phone`).
  - The legacy `tenants.plan` column is kept, always written `'trial'` and never read.
- **Platform `0003_odoo_billing` (Phase 2)** — ships as the next free number (`0005`): the Phase 1 integration took
  `0003` for the OTP SMS template (data only) and the Phase 1 finish `0004` for `0004_signup_lang` (the signup's
  language becomes the owner's); `0004_site_publications` below becomes `0007` the same way (`0006` went to the Q1
  hotfix `0006_help_placeholders`, data only).
  - New tables:
    - `billing_customers`, PK `(tenant_id, environment)`;
    - `billing_invoices`. Unique per environment and period, plus **at most one open invoice per subscription and environment**;
    - `billing_payments`, `billing_events` (deduplicated by `event_id`), `billing_calls`, `billing_cursor`;
    - `billing_ops`: an outbox in the LMS-worker style (intent persisted before each call, `in_doubt` resend with the same key).
- **Platform `0004_site_publications` (Phase 3; ships as `0007`):**
  - `site_publications`: the snapshot payload (≤ 512 KB), with the previous version kept for a one-step rollback;
  - `site_refresh_queue`.
- **Tenant `0013_center_site` (Phase 3; new tables only):**
  - `site_settings`, `site_pages`, `site_page_versions`, `site_media` (quota);
  - `teacher_profiles` (public bio and photo, with consent);
  - `group_public` (public course text; a side table, so the hot `groups` table is not altered);
  - `site_inquiries`.
  - Roles: admin gets `site:edit`, `site:publish`, `inquiry:read`, `inquiry:manage`; reception gets the two inquiry permissions.
- **Tenant `0014_portal` (Phase 4):**
  - `portal_settings`, `portal_identities` (by phone), `portal_sessions`, `portal_contacts` (second guardian), `portal_blocks`, `portal_login_links`, `portal_access_log`;
  - the `portal:manage` permission.
- **Shared contracts** (written only by step-0 commits):
  - `commerce.ts`, `cms.ts`, `site/*`, `platform-perms.ts`, `saas-billing.ts`, `portal.ts`.
  - SaaS names use a `Saas`/`saas-` prefix, because `billing` and `plans` already mean student fees.
  - `RESERVED_SLUGS` gains `blog`, `pricing`, `signup`, `signin`, `portal`, `pay`, `files`, `subscription` and others. `demo` stays allowed.
  - CI and startup checks make sure no live slug becomes reserved (that would cut its TLS).

## Odoo integration
- **Addon A: `mediafish_ecms_app/mf_ecms_billing_api`** (moved from mediafish_accounting on 2026-10-10; a stand-alone app with its own «ECMS Pro» root menu and User/Manager groups).
  - A copy of the `mf_lms_api_developer` skeleton:
    - `pk_` key + Bearer secret, constant-time checks, no account enumeration;
    - callname dispatch;
    - an idempotency table (same key and params → stored reply; different params → 409);
    - an audit log with redaction (no OTP codes, masked phones);
    - `test`/`production` environments; `test` goes to a sandbox company.
  - A setup button creates the VAT-included tax and the journal, and enables `account_payment.enable_portal_payment`.
  - `res.partner.ecms_ref` is globally unique (`ecms:<instance>:<env>:<tenantId>`).
  - Fawry is a soft dependency, so tests run on `payment_demo`.
- **Addon B: `mediafish_ecms_app/mf_ecms_billing_otp`** (moved from mediafish_mobile_apps). A `send_otp` bridge over `mf_mobile_app_otp` (e& SMS + WhatsApp authentication template). The code, or any hash of it, is never stored.
- **Callnames** (contract frozen in `docs/ODOO-ECMS-API.md` in step 0):

  | Phase 1 | Phase 2 |
  |---|---|
  | `ping` (a readiness checklist: company, tax, journal, portal payment, providers, OTP channels) | `get_config`, `upsert_customer`, `upsert_product` |
  | `send_otp` (key `otp:<challenge>:<send_count>`, so every resend really sends) | `create_invoice` (posted; `amount_total` must equal the list price) |
  | | `get_invoice(s)`, `list_events`, `refresh_pay_link` |
  | | `cancel_pending_reference` (cancel a Pay-at-Fawry code so the owner can pay by card) |
  | | `cancel_invoice` / `credit_invoice`, `send_notification` (WhatsApp utility templates) |

- **Pay flow.**
  1. Branded bilingual Odoo page `/ecms/pay/<move>?access_token=…` with the standard payment form: card with 3DS, Pay-at-Fawry reference, wallet, myFawry.
  2. Then `/ecms/pay/return/<ref>` redirects to the regex-validated return URL.
  3. Arabic on Fawry's hosted page is an optional, separate commit (`fawry_language_mode`, default `en-gb`), after an LMS payment regression run.
- **Notifications.**
  - Odoo fires a signed "doorbell" (HMAC, timestamp ±300 s, no amounts in it). ECMS then **pulls `get_invoice`** and applies the state exactly once:
    - `UPDATE … WHERE state='open'`;
    - `greatest()` on the period end;
    - the environment must match.
  - Backups for a lost doorbell: polling every 5 minutes, a pull when the owner returns, and nightly reconciliation at 03:00.
  - `paid` and `in_payment` both count as paid.
- **ECMS side** (`apps/api/src/commerce/{odoo,billing}/`):
  - the client is copied from `lms-client.ts` (the live LMS code stays untouched);
  - credentials are read over stdin into `platform_secrets`;
  - a `SKIP LOCKED` worker;
  - when `ODOO_ENV` changes, open invoices of the old environment are cancelled automatically;
  - **in production with `ODOO_ENV=test`, only allowlisted test tenants can be invoiced.**
- **Local development.**
  - `scripts/dev/odoo-ecms.sh` passes a corrected `--addons-path`. The conf's paths point to `/mnt/D/odoo19`, which doesn't exist; your conf file is not edited.
  - Modules are installed into `finance199` on a side port (8017, `--stop-after-init`), then you restart 8018.
  - An ECMS Sandbox company with `payment_demo` (plus Fawry staging when you enter the credentials in Odoo).
  - `scripts/test/odoo-billing-smoke.mjs` runs end to end and sends a real OTP plus a resend to your phone.
- **Tests:**
  - a stateful fake Odoo server for ECMS CI (pay, pending, fault injection, duplicate/reordered/forged callbacks, OTP capture);
  - property tests:
    - no extension without a paid pull;
    - at most one open invoice;
    - the period end never moves back;
    - a founding center is never invoiced;
    - a test-environment payment never touches a real center;
  - Odoo `TransactionCase`/`HttpCase`: totals (1140 → 1000 + 140; 999 → 876.32 + 122.68), authentication, replay, redaction.
- **Live Odoo** (also runs the production LMS): runbook in `docs/OPS.md`.
  1. Back up.
  2. Install on a staging copy first and run the LMS smoke test there.
  3. Install with `-i` only (never `-u all`).
  4. Run the LMS smoke test again afterwards.
  5. To roll back, uninstall the two modules.

## Subscription lifecycle
```
signup → trialing(14d) ──«الاشتراك الآن» + paid──► active (period starts at trial end)
trialing ─end unpaid─► past_due (full access, 3d)        active ─end, renewal unpaid─► past_due (full, 7d)
past_due ─paid─► active      past_due ─grace over ∧ RESTRICT_OK─► read_only (7d) ─► locked = billing_only (30d) ─► ended → archive candidate (admin)
read_only/locked ─paid─► active      cancel at period end ─► cancelled (read-only 30d for export) ─► ended
founding: always active, never invoiced
```
- **`RESTRICT_OK`** requires all of:
  - enforcement is `on` (in shadow mode the move is only logged);
  - billing is enabled;
  - a healthy Odoo `ping` within 24 h;
  - a pay offer made at least 3 days earlier;
  - `exempt_until` has passed.
- **Access gate.** `tenants.access` sits in the cached tenant record, and a `SubscriptionAccessGuard` decides:
  - read routes (`search`, `read_group`, `name_search`, `export`, reports) are tagged `@ReadOnlySafe`;
  - read-only centers get 402 on writes, and POS collection and check-in are blocked;
  - `billing_only`: only the center owner can sign in, to a minimal paywall (no SSE or badge polling); others see «انتهى اشتراك المركز. تواصل مع مالك المركز.»;
  - admin suspension keeps today's 423;
  - a route-inventory snapshot test fails on any unrecorded public, platform, read-only or billing route.
- **Reminders:**
  - in-app (`subscription.*` notifications + a topbar banner);
  - WhatsApp/SMS through `send_notification` once Meta approves the utility templates;
  - Odoo's invoice email.
- **Admin overrides** (owner or accounting role, with a reason, audited): extend the trial, complimentary days, founding on or off, change the plan or period, force a state, cancel or credit an invoice, cancel a pending reference, resend the pay link, pull now, reactivate.

## Marketing site & admin portal (Phase 1)
- **Pages** (Arabic at `/…`, English at `/en/…`, all from the CMS):

  | Page | Content |
  |---|---|
  | Home | Hero with device frames around real screenshots and HTML/CSS "mock screens" (attendance sheet, POS scan, thermal receipt, results card, a WhatsApp message). Then trust bar, problem → solution, feature bento, product tour, «كيف تبدأ» in 3 steps, testimonials, pricing teaser, FAQ, final CTA. |
  | `/features`, `/features/:slug` | Every module: attendance and self check-in, reception screen, payments and receipts, marks and WhatsApp results, reminders, LMS, roles, import/export, desktop. Center sites and portal are marked «قريبًا» until they ship. |
  | `/pricing` | Bound to plans: monthly/yearly toggle with the savings %, «الأسعار شاملة ضريبة القيمة المضافة 14%», trial terms, payment method logos, billing FAQ |
  | `/demo`, `/contact` | Forms that create leads, work without JS, and offer a WhatsApp chat |
  | `/blog`, `/help` | Blog with categories and tags; help center with server-side search |
  | `/legal/{terms,privacy,refund,cookies}` | Versioned (needed for Fawry onboarding) |
  | `/about`, `/p/:slug` | About; campaign landing pages |
  | `/signin` | «أدخل رابط مركزك» → the center's `/admin/login`, only for an existing center (no open redirect). Plus «نسيت رابط مركزك؟» (OTP → your centers on screen). |
  | System | Editable 404/500 pages, `robots`, `sitemap`, `security.txt` |

  Screenshots are captured automatically by `scripts/site-shots.mjs` from a seeded demo center (AR/EN, 1440/390).
- **Visual direction «Signal Pro»** (a `docs/DESIGN.md` addendum):
  - charcoal `#444444` and ink, with red `#DC0022` for one primary CTA per section;
  - display type 40/56/72 px; bento grids;
  - scroll reveals that respect reduced motion;
  - RTL-first logical CSS; numbers always left-to-right via `num()`.
  - **Milestone M1.1: you approve a static mock of home and pricing (published as a private page for your phone) before the block library is built.**
- **Blocks:**
  - hero, announcement, feature grid/bento/rows, product tour, steps, rich text, image, video (facade);
  - comparison, mock screen, logos, stats, testimonials, CTA band, lead form;
  - data-bound: pricing, FAQ, latest posts, help search.
- **Editor** (`shared/site-editor`, reused by centers in Phase 3):
  - **Layout:** outline with drag reorder, hide, duplicate and an «إضافة قسم» catalog; live iframe preview at 390/768/1280 in AR/EN; an inspector generated from the block schema.
  - **Fields:** Arabic and English side by side, with «نسخ من العربية».
  - **Pickers:** media (alt text required, focal point), link, Lucide icon.
  - **Workflow:** autosave with conflict detection, «نشر الآن» or «جدولة النشر» with validation, version history and restore.
  - **SEO panel:** Google, WhatsApp and Facebook previews.
  - **Other screens:** nav and footer, redirects, legal versions, announcement bar, consent and analytics IDs, signup texts, the OTP SMS template, 404/500 pages, the media library.
  - **Fixed, by necessity:** Meta-approved WhatsApp templates, the app's own UI texts (i18n), Odoo invoice emails.
- **Signup wizard** (`/signup`, platform host only; plan and period come from the pricing CTA):
  1. «بياناتك»: name, «رقم المحمول», acceptance of terms and privacy, honeypot and time trap. The response is identical for every phone.
  2. «تأكيد الرقم»: 6 boxes, 60 s resend, «تم إرسال الرمز عبر واتساب / في رسالة نصية». If the phone already owns a center: «لديك مركز مسجّل بالفعل» with its link.
  3. «بيانات مركزك»: Arabic name, a suggested slug with a live check and a `slug.ecms.tadreb.live` preview (reserved 30 min), governorate, approximate student count, password.
  4. «تجهيز مركزك»: `TenantsService.create()` + the trialing subscription, with a provisioning checklist. Then a single-use 120 s handoff in the URL fragment signs the owner into `/admin` with an onboarding checklist («ابدأ مركزك في خمس خطوات» at the top of the owner's home page, each step detected from the center's data). Fallback: the login page with the phone prefilled. The wizard's language becomes the owner's (`signups.lang` → `user_settings.lang`), in instant and assisted mode alike.
- **Admin portal (`/admin`):**
  - **Dashboard:** MRR/ARR net of VAT, paying centers, trials and trials ending, conversion, churn, collected and outstanding, the signup funnel, leads, Core Web Vitals, «يحتاج إلى متابعة» alerts.
  - **Commerce:** centers (+ a subscription panel and timeline), subscriptions, plans and prices (live pricing preview, price history), leads (list + pipeline board, activities, follow-ups, CSV), signups (approve or reject in assisted mode).
  - **Site:** content (the editor).
  - **Phase 2:** invoices and payments (Odoo mirror, «فتح في Odoo», revenue, VAT, aging, reconciliation).
  - **Settings:** signup mode and caps, lifecycle timers, enforcement, OTP budgets, an Odoo readiness checklist with «اختبار الاتصال» and «إرسال رمز تجريبي».
  - **Administration:** staff and roles, audit, health (provisioning, outbox, OTP delivery, renderer cache, DB connections).
  - All new endpoints sit under `/api/platform/*` with `@PlatformApi` + `@Can`.

## Center websites (Phase 3)
- **Themes:** 4 themes; centers pick colors (refused if contrast fails AA), a font pair (Rubik, IBM Plex Sans Arabic or Tajawal, self-hosted) and corner style. Center colors apply only to the public site and the portal, never the staff app.
- **Sections:**
  - hero, about, stats;
  - **courses** (from groups), **teachers** (new public profiles), **schedule** — these three are data-bound;
  - achievements, gallery, testimonials, FAQ;
  - contact and map (click-to-load), **inquiry/registration form**, news, CTA, rich text, video.
- **Pages:** home, `/courses/:slug`, `/teachers/:slug`, about, contact, gallery, results, news, and up to 20 custom pages.
- **Starter site:** a draft generated from the center's settings, groups and teachers for every center, and automatically for new signups.
- **Public data whitelist** (`public-catalog.ts`):
  - shown: subject, teacher display name, grade, days and times, start date, the fee (only when shown) and the seat bucket;
  - never shown: rooms, phones, rosters, exact counts, notes.
- **Publishing.** Publish builds the snapshot. Changes to groups, teachers, enrollments and payment plans mark the center dirty, and a refresher updates the snapshot within about 2 minutes. Public traffic never opens a tenant DB.
- **Inquiries:**
  - the only public tenant write: rate-limited in the DB, honeypot and consent;
  - stored in «طلبات الالتحاق» with a nav badge and a notification;
  - «تسجيل طالب جديد بهذه البيانات» prefills the student form.
- **Custom domains** reuse the existing domain verification. The canonical domain is set with «تعيينه نطاقًا أساسيًا للموقع».
- **Builder:** `/admin/settings/website` «الموقع الإلكتروني», with the `site:edit` and `site:publish` permissions; every edit is audited.
- **Rollout:** the desktop app switches to `/admin`; pilot on `demo`, then opt-in per center. A center without a site sees zero change.

## Student & guardian portal (Phase 4)
- **Identity:**
  - one identity per verified phone in the tenant DB;
  - a JWT with its own audience `p:<tenantId>` (rejected by staff guards, and the reverse);
  - a `__Host-ecms_prt` refresh cookie, 60 days, with reuse detection;
  - at most 5 devices, with «تسجيل الخروج من الأجهزة الأخرى».
- **Access is computed on every request:** students whose guardian phone, own phone (if allowed) or extra contact matches, minus blocks, limited to allowed statuses. One guardian login sees every child. Correcting a phone cuts access immediately.
- **Login:**
  - WhatsApp OTP (SMS fallback);
  - an identical response for unknown phones, with equalized timing;
  - per-phone, per-center and per-IP limits counted in the DB;
  - **fallback while OTP isn't configured:** staff send a one-time login link or QR via the existing `wa.me` flow.
- **What they see:** child switcher, attendance, session marks, published exams and results (reusing `buildResults`), schedule, LMS status. Balance and receipts only if the center enables them.
- **Privacy (PDPL 151/2020):** the center accepts a processor notice; first login shows the privacy notice; an access log kept 180 days; `no-store` and `noindex`; a DPIA in `docs/PORTAL.md`.

## Infrastructure
- **Resize runbook** (`docs/OPS.md`):
  1. backup + off-box copy + DigitalOcean snapshot;
  2. announce a window and tell both centers;
  3. power off; resize CPU and RAM only (reversible);
  4. health checks;
  5. optionally attach the Volume.
- **Memory:**

  | Process | Limit / typical use |
  |---|---|
  | `ecms-api` | heap 1024, `MemoryMax=1.5G`; ~250–450 MB |
  | `ecms-site` | `MemoryMax=512M`; ~120–250 MB, caches < 160 MB |
  | Caddy | ~100 MB |

  DB connections ≤ 103 of 120. The shared DB server is never restarted.
- **Caddy:**
  - split into snippets; `deploy-caddy.sh` validates, swaps, reloads, probes, and restores automatically;
  - fixes:
    - hashed-asset regex (today it misses most chunks);
    - `?X-Frame-Options`;
    - a `www` block;
    - center `robots.txt` (ends today's soft-200);
    - `/__site/*` returns 404 everywhere.
- **Wildcard TLS:** a pinned Caddy build with `caddy-dns/cloudflare`, downloaded and verified locally (never compiled on the VPS). The old binary is kept for rollback.
- **Backups:**
  - every non-archived center whose DB exists (failed or dropped centers no longer abort the run);
  - plus `/var/lib/ecms/files`;
  - encrypted `rclone` copy to Spaces (30 daily + 12 monthly);
  - a quarterly restore drill.
- **Monitoring:** an external uptime check on `/`, `/api/public/health` and a center `/admin/login`.
- **Deploy:**
  - `release.sh` builds both processes and stamps `VERSION` markers.
  - `deploy.sh` migrates, switches the symlink, restarts and health-checks both processes, and rolls both back on failure.
  - Rollback order: **Caddy first, then code**. It refuses to roll back below `admin-base-capable` while the `/admin` redirects are live.
  - Runtime switches need no deploy: `signup.mode`, `billing.enabled`, `enforcement`, per-center `site_settings.enabled` and `portal_settings.enabled`.
- **Env:**
  - add the keys missing today (`ECMS_SECRET_KEY`, `LMS_*`);
  - new keys: `SITE_*`, `FILES_DIR`, `ODOO_API_URL`, `ODOO_ENV`, `ECMS_INSTANCE_ID`, `OTP_DELIVERY` (`off|log|odoo`; `log` is refused in production), `BILLING_KILL_SWITCH`;
  - `ECMS_SECRET_KEY` becomes required when these features are on. The preview, OTP, IP-hash and purge keys are derived from it (HKDF), so there are no new secrets to manage.

## Delivery
**Process (as in earlier rounds, run as workflows):**
1. A **lead step-0 contract commit** per phase owns the shared and hot files: `packages/shared/**`, schemas, `drizzle/**`, `package.json`, `app.module.ts`, route skeletons, `docs/SAAS-DESIGN.md` and `docs/ODOO-ECMS-API.md`.
2. Parallel work packages, each in its own `~/ecms-wt/<wp>` worktree with its own ports and test DBs.
3. Integrate into `int` → lucide codemod → gates (vitest, tsc incl. `--checkJs site.js`, `ng build`, e2e, previous-release boot) → adversarial review.
4. Backup → deploy → production browser check under the real CSP → `AI_PROGRESS.md` → push.

**Release 0 — housekeeping (ships first, alone):**
- with you: the VPS resize and new systemd memory limits;
- the `APP_BASE_HREF` factory (works under `/` and `/admin`, no visible change) + the `admin-base-capable` marker;
- `deploy-caddy.sh` and the Caddy fixes;
- `/design` hidden in production;
- the complete `api.env.example`;
- backups that skip missing DBs, plus the off-site copy and the uptime monitor;
- `scripts/dev/odoo-ecms.sh`.
- Acceptance: every existing host and link behaves the same (a links-regression run against production), `/admin/login` works, hashed chunks are immutable.

**Phase 1 — step 0 `p1-0` (lead):**
- shared contracts, `0002`, env keys;
- `runInPlatformTx()`, `isPublicPath` additions, module stubs, the `ecms-site` entry + `build:site`;
- route skeletons, `angular.json` site entries, `proxy.conf.json` (`/files`, `/__preview`, `/downloads`);
- empty i18n scopes `cms`, `signup`, `subscription`;
- docs: `SAAS-DESIGN`, `ODOO-ECMS-API` v1, ownership table, ARABIC-STYLE additions (the public-site CTA rule allows imperatives such as «ابدأ تجربتك المجانية»; the «اشتراك المركز» glossary entry);
- checks: reserved-slug, tenant-without-subscription, Arabic lint, no-secret-in-settings;
- 4 spikes:
  1. Angular `inject:false` bundle names;
  2. lazy chunks, transloco, `window.open` print and notification links under `/admin`;
  3. Caddy version features on the VPS;
  4. OTP through `_get_otp_*` without the LMS messages module.

**Phase 1 work packages** (exclusive file ownership; the full table is in `SAAS-DESIGN` §9):

| WP | Scope |
|---|---|
| I1 infra | `deploy/**`, release/deploy/deploy-caddy scripts, local front door :4400, `ecms-site.service`, `docs/OPS.md`, wildcard TLS |
| A1 commerce core | `api/src/commerce/**`: plans, subscriptions, lifecycle (billing off), signup, OTP, leads, handoff, metrics, analytics relay, RUM, retention, plus the fake Odoo (`ping`, `send_otp`); `tenants.service.ts` (subscription on create, explicit founding or trial choice); tls-ask shape check |
| A2 CMS & media | `api/src/cms/**`, `core/media/**`, `site-preview/**`: drafts, publish, versions, globals, posts, redirects, scheduled publish, epoch + purge, media pipeline, preview tokens |
| A3 platform auth/admin API | `auth/accounts.ts` (roles → permissions), staff creation, dashboard and badges, subscription overrides, `route-inventory.spec.ts` |
| S1 renderer | `api/src/site-kit/**`, `api/src/site/**`, `web/src/site/**`: every marketing route, blocks, SEO, JSON-LD, sitemap, CSP, consent banner, caches, purge and epoch poll |
| C1 content & design | the M1.1 mock; AR (ARABIC-STYLE) and EN copy for every page; feature pages; FAQ; ~10 help articles; 3 launch posts; legal drafts (flagged for lawyer review); `docs/PRIVACY.md` (DPIA, retention); CMS seed |
| W1 admin console | `features/admin/**` (moved from `platform-admin`), core layout and auth, `i18n/platform`; plan selects replaced in create-center and center-detail |
| W2 CMS editor | `shared/site-editor/**`, `features/admin/content/**`, `i18n/cms` |
| W3 signup & trial UX | `features/signup/**`, `features/subscription/**`, trial banner, login handoff and prefill, `public-link.ts` |
| O1 Odoo channel | the two addons in the Odoo repo (auth, idempotency, redacted audit, environments, `ping`, `send_otp`) + tests |
| Q1 QA | e2e on :4400 (marketing, signup, find-center, admin console and CMS, route move, links regression, `/__site` blocked), Lighthouse, axe and visual scripts |

**Phase 1 milestones:**
- **M1.0** — Caddy turns on the `/admin` redirects and the ecms-site home (interim). Ship.
- **M1.1** — your design approval.
- **M1.2** — the full site, CMS, blog, help, legal, leads, admin, consent and analytics, with signup in **assisted** mode. Ship.
- **M1.3** — **instant** signup, once these are in place:
  - the live Odoo with the OTP bridge and approved templates;
  - a phone test passes, including a resend;
  - the wildcard certificate;
  - the handoff security review.

**Phase 2 — Fawry & Odoo accounting:**
- **Step 0 `p2-0`** (built on `saas-p2-0`): platform migration `0005_odoo_billing` (planned as `0003`); `saas-billing.ts`; `docs/ODOO-ECMS-API.md` v1.1; `rawBody`; the callback route (`@AnyHost @Public`); the access decorators; `subscription.*` notifications; the fake Odoo's Phase 2 callnames; the minimal paywall shell seam; the work-package ownership table (docs/CONTRACTS.md).
- **Work packages:**

  | WP | Scope |
  |---|---|
  | O2 | Odoo billing callnames, sandbox company, pay page, event hooks, crons |
  | B1 | API billing: worker, checkout, callbacks, poll and reconcile, env switch, test-tenant guard |
  | B2 | the access gate + paywall shell |
  | B3 | renewals, dunning, shadow mode, reactivation |
  | A4 | TOTP |
  | W4 | center subscription page (plan and period, «بيانات الفاتورة», «الدفع الآن», «جارٍ تأكيد الدفع…», Pay-at-Fawry card with «إلغاء الرقم المرجعي», invoices) + admin billing views |
  | R1 | money review: property and fault-injection suites |

- **Integration `saas-p2-int`** (all WPs merged, then R1's findings fixed: a billing pause is part of RESTRICT_OK, an
  offer never ages while billing is unusable, a credit note never pays a period, no free day between the trial and the
  paid period, every finished op's personal data scrubbed after 30 days; docs/BILLING.md is the runbook).
- **Rollout:**
  1. **2a:** deploy with billing off — no new migration (0005 / 0006 are live), no env key changes; nothing visible changes.
  2. **2b:** live Odoo in `test` (sandbox company), with only an internal test center invoiceable (`billing.testTenantIds`);
     enforcement `shadow`.
  3. **2c:** switch to `production`; one real small payment, checked by the accountant; then invoicing opens.
  4. Enforcement stays `shadow` until the reconciliation report shows ≥ 7 clean nights in production (never fewer than
     14 days of shadow), then `on`.

**Phase 3 — center websites:**
- **Step 0 `p3-0`:** `0013` + platform `0007` (planned `0004`), center blocks and themes, public DTOs, permissions, `SITE_PATHS`, `/admin` staff entry.
- **Work packages:**
  - A5: center site API (snapshot, refresher, inquiries, profiles, starter site);
  - S2: center renderer and themes (503, 404, fail-open);
  - W5: builder;
  - I2: Caddy center routes;
  - Q3: theme visual matrix, Lighthouse, a byte-identical unpublished `/` (even when ecms-site throws), a crawl test that opens 0 tenant pools.

**Phase 4 — portal:**
- **Step 0 `p4-0`:** `0014`, `portal.ts`, the guard contracts, an engine form slot.
- **Work packages:**
  - A6: portal auth;
  - A7: portal data;
  - W6: portal web + center theming;
  - W7: staff settings and student panel (contacts, blocks, link/QR, sessions);
  - P1: privacy;
  - Q4: isolation (staff ↔ portal tokens, guardian A never sees B, a phone change → 401, OTP abuse across restarts).
- **Rollout:** pilot on `demo`, then `ibrahiemel-tatawy` after it tells its guardians.

## Verification
- **Unit:**
  - escaper and URL sanitizer, XSS corpus, block schemas, CSP, sitemap, hreflang, JSON-LD, `num()`;
  - slug suggestion, OTP HMAC, limits and budgets, the resend key;
  - the state machine and access table; MRR math (÷1.14, yearly ÷12);
  - the base-href factory; cache-key rules.
- **Integration (local PG):**
  - migrations run twice;
  - founding backfill (a center created after the cutoff is not founding and raises an alert);
  - signup → OTP (fake Odoo) → provision → trial; assisted mode clears the password hash;
  - one trial per phone; caps → assisted; slug race → 409;
  - publish → purge → new HTML; purge only after commit;
  - DB-counted limits survive a restart;
  - staff guards reject the signup and handoff audiences;
  - `ecms_site_ro` grants (no writes, no `settings` or `owner_phone`).
- **Phase 2:**
  - the full fake-Odoo fault matrix + property tests;
  - billing e2e on the local `finance199` with Demo payment → `active`;
  - read-only browsing e2e; no 402 burst on the paywall;
  - test-environment isolation; env switch;
  - one Fawry staging pass (card, Pay-at-Fawry reference, wallet) before going live.
- **e2e on the :4400 front door (production build + CSP):**
  - every marketing page AR/EN, 0 console errors;
  - `/` answered by ecms-site and `/downloads` by the SPA;
  - `/__site/*` returns 404;
  - **no request to Google or Facebook domains, ever**;
  - collect only after consent;
  - signup with `OTP_DELIVERY=log` → handoff (fragment removed);
  - `/signin` with an unknown slug → inline error;
  - find-center;
  - edit → preview → publish → live in ≤ 5 s;
  - legacy `/m/tenant` → 308;
  - **links regression:** `/r`, `/s`, `/pos`, `/kiosk`, `/print`, `/download(s)`, center `/login` and `/admin`, a custom domain.
  - The existing 23 specs pass unchanged on :4300.
- **Budgets:** Lighthouse, axe, and a visual matrix AR/EN × 390/1440, reviewed by a design-critic pass.
- **Production** after each deploy:
  - backup first, migrations with 0 failures;
  - read-only SQL checks (founding subscriptions on both centers, the new tables);
  - 401 on anonymous admin APIs;
  - a browser check of `/`, `/en`, `/pricing`, `/admin`, a center `/admin/login`, `/r`, `/s` under the real CSP;
  - RSS of both processes within budget; 0 error logs.

## Needed from you (each blocks only the step named)
1. **Prices** (monthly and yearly, VAT included) → a public `/pricing` (until then: «تواصل معنا»).
2. **Live Odoo:**
   - the URL, database and company;
   - whether it is VAT-registered;
   - whether it is the same instance as `api.tadreb.live`;
   - whether a sandbox company may be created there;
   - who installs the modules, and when.

   This blocks M1.3 and Phase 2b.
3. **Fawry** merchant account for ECMS → 2c.
4. **WhatsApp Business** number with approved AR/EN authentication templates (+ utility templates for reminders), and the e& SMS sender name → M1.3 and Phase 4.
5. **Cloudflare API token** (DNS edit, `tadreb.live` only) → M1.3.
6. **Legal:**
   - lawyer review of the drafts I'll write;
   - the company's legal name, address, commercial register and tax ID;
   - a DPA with the Odoo operator.

   This blocks opening signup and payments to the public.
7. **Analytics IDs** (GA4 ID + Measurement Protocol secret; Meta Pixel ID + CAPI token), and OK for server-side only.
8. **Costs and DBA:**
   - the DigitalOcean Volume + Spaces (about $10/month);
   - creating the read-only role `ecms_site_ro` on the shared DB server (one role + one `pg_hba` line + `pg_reload_conf()`, **no restart**). Fallback: a read-only session on the app role.
9. **Accountant:** OK posting at issue, the dedicated journal, cancel or credit at lock.
10. **Hosting region** for PDPL cross-border wording.
11. What `tadreb.live` / `www.tadreb.live` serve today: redirect or link to `ecms.tadreb.live`?

## Non-goals
- Online student fee payments; auto-charging saved cards; proration, coupons, multiple tiers or enforcing plan limits.
- ETA e-invoicing (later; `l10n_eg_edi_eta` is ready).
- Third-party scripts or images, custom HTML/JS in sites, free-form layout.
- Per-center analytics; a CRM beyond leads; email marketing.
- Native apps (the portal gets a PWA manifest).
- SSR of the staff app; Odoo Website or the legacy `mf_ecms_*` modules; multi-branch. (The media CDN came with Phase 5:
  docs/PHASE5-PLAN.md §C.)
- A delegable center-billing permission (owner only for now).

## Critical files
- `apps/api/src/db/platform.schema.ts`, `apps/api/drizzle/platform/0002_sales_cms.sql` (+0003, 0004), `drizzle/tenant/0013`, `0014`.
- `apps/api/src/core/tenancy/{tenant-context,host}.ts`, `registry/{scope,hooks}.ts`, `modules/notifications/bus.ts` (`afterCommit`), `auth/guards/route-kind.guard.ts`, `auth/accounts.ts`, `platform/{tenants.service,tls-ask.controller}.ts`, `config/env.ts`, `main.ts`.
- `apps/web/src/app/{app.config,app.routes}.ts`, `core/auth/landing.ts`, `features/platform-admin/**` → `features/admin/**`, `angular.json`, `proxy.conf.json`.
- `deploy/Caddyfile` → `deploy/caddy/*.caddy`, `scripts/{deploy,release}.sh`, new `scripts/deploy-caddy.sh`, `deploy/ecms-backup.sh`, `deploy/systemd/*`.
- **Odoo patterns to reuse:**
  - `mediafish_lms/mf_lms_api_developer/controllers/developer_api.py`;
  - `mediafish_mobile_apps/mf_mobile_app_otp/models/mf_mobile_app.py`;
  - `mediafish_accounting/mf_payment_fawry/models/payment_transaction.py`;
  - `odoo/addons/account_payment/models/account_move.py`.
- **ECMS code to reuse:** `modules/lms/{lms-client,lms-worker}.ts`, `test/lms/fake-lms-server.ts`, `cli/lms-credentials.ts`, `modules/settings/logo-image.ts`, `features/settings/center/logo-prepare.ts`, `modules/marks/results.ts` (`buildResults`), `auth/refresh-tokens.ts`.
