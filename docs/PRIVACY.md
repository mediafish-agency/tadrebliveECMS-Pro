# ECMS Pro platform privacy: DPIA, retention policy and data-subject requests

The technical source of truth for personal data on the **ECMS Pro platform** (the marketing site, signup, leads, OTP,
platform accounts, subscriptions and billing, analytics). It implements `docs/SAAS-DESIGN.md` §2.1 (retention), §1.6
(consent and analytics), §3 (Odoo), §7 (the portal's privacy rules) and correction 27 (PDPL: cross-border transfers,
platform DPIA, retention).

- **Law:** Egypt's Personal Data Protection Law No. 151 of 2020 ("PDPL") and its executive regulations; the regulator is
  the Personal Data Protection Center ("PDPC"). Statements marked **[legal]** must be confirmed by a lawyer licensed in
  Egypt; statements marked **[owner]** need an owner decision. Nothing here is legal advice.
- **Public texts** derived from this file: `docs/design/copy/legal/privacy.md` and `legal/cookies.md` (drafts).
- **Extensions:** the student and guardian portal DPIA (`docs/PORTAL.md`, Phase 4; «التعلّم», the built-in LMS, is its
  §14, Phase 9 — with `docs/LEARNING.md`) and the WhatsApp Business / inbox DPIA (`docs/WHATSAPP.md`, Phase 5) extend
  this document; center websites (Phase 3) add the consent-stamp rules of §6 of
  the design.
- **Owners of the controls:** A1 (`commerce/retention.job.ts`, OTP, leads, analytics relay), S1 (consent banner,
  `site.js`, CSP), A2 (CMS media), W1 (admin tooling for requests), I1 (backups, logs, hosting), O1 (Odoo addons);
  Phase 5: P (`whatsapp/retention.ts`, the WhatsApp notice), S1 (the media bucket, CDN and its backup mirror).

## 1. Roles

| Data | ECMS Pro's role | Controller |
|---|---|---|
| Visitors, leads, signups, OTP challenges, consent, analytics, platform admins, center owners as customers, billing customers | **Controller** | [Company legal name] |
| Everything a center enters into its own tenant database: students (mostly minors), guardians, staff, payments, marks, attendance, WhatsApp send logs, LMS links | **Processor** on the center's instructions | The center |
| Center websites' inquiries (Phase 3) and the portal's identities, devices, sign-in attempts, login links and access log (Phase 4, `docs/PORTAL.md` §1) | Processor | The center |
| A center's own WhatsApp Business connection (Phase 5, `docs/WHATSAPP.md` §1): its messages, conversations, profile names, media files, statuses, send queue, Meta's raw events, opt-outs | Processor | The center (Meta is the center's own provider under its own contract, not a sub-processor of ours **[legal]**) |
| «التعلّم» (Phase 9, `docs/PORTAL.md` §14): learners' progress and quiz attempts, code identities and PIN hashes, access rules and grants, lesson files; P2: viewing sessions, devices, protection events | Processor | The center |

Consequences:
- The terms of service carry a **data processing annex** (to be drafted **[legal]**) covering: processing only on
  instructions, confidentiality, security, sub-processors (§7), breach notice to the center, assistance with requests,
  deletion or return at the end, and audits.
- Children's data is **sensitive data** under the PDPL. The center needs a lawful basis (guardians' consent where
  required); the platform treats every tenant database as sensitive (isolation, access control, encrypted backups).
- Requests about center data that reach us are **forwarded to the center** (§6.4).

## 2. Processing inventory (platform as controller)

| # | Activity | Data subjects | Data | Where | Purpose | PDPL basis | Recipients | Retention |
|---|---|---|---|---|---|---|---|---|
| P1 | Demo and contact leads | Prospects | name, mobile (E.164), email, center name, governorate, students range, message, preferred time, source path, utm, language, consent (marketing flag + version), `ip_hash`, activities and notes by sales | `leads`, `lead_activities` (platform DB) | Answer and follow up the request | Data subject's request; marketing consent for marketing | Sales/owner roles only | §3 R1–R3 |
| P2 | Signup | Center owners | owner name, mobile, center names, slug, governorate, students range, plan and period choice, consents (terms, privacy, marketing, versions, timestamp), utm, `cid` (only with analytics consent), `ip_hash`, `owner_password_hash` (assisted mode only) | `signups` | Create the center and the trial | Contract; legal obligation (proof of consent) | Admins (assisted approval) | §3 R4–R6 |
| P3 | OTP challenges | Anyone verifying a mobile number | `phone_hash` (HMAC, never the raw phone), `code_hmac`, attempts, channel, delivery status, `ip_hash`, timestamps | `otp_challenges` | Verify phone ownership, stop fraud and abuse | Legitimate interest; contract | Odoo receives phone + code **in memory only** to deliver | §3 R7 |
| P4 | OTP delivery (Odoo bridge) | Same | masked phone (`+2010****1234`), channel, status, WhatsApp message id, reason; **never the code or a hash of it** | Odoo `mf.ecms.otp.delivery`, `mf.ecms.billing.log` (redacted) | Delivery audit | Legitimate interest | SMS provider, Meta (WhatsApp) | §3 R8 **[owner]** |
| P5 | Sign-in handoff | Center owners | `jti_hash`, tenant, login, signup id, 120 s expiry, used time | `auth_handoffs` | Single-use sign-in after signup | Contract | — | §3 R9 |
| P6 | Center owner as customer | Center owners | tenant row (center name, slug, owner name and phone, status, access, source), subscription and its events (no personal data in `details`) | `tenants`, `subscriptions`, `subscription_events` | Run the subscription | Contract | Admin roles | §3 R10 |
| P7 | Billing (Phase 2) | Center owners / legal entities | legal name, tax ID, national ID (if no tax ID), email, mobile, address, invoices, payments (method, provider reference; **no card data**) | `billing_customers`, `billing_invoices`, `billing_payments`; Odoo partners and invoices | Invoicing, collection, accounting | Contract; legal obligation (tax) | Odoo (the Company's), Fawry | §3 R11 **[legal]** |
| P8 | Analytics and ad relay (server; Phase 7 extends it) | Site visitors, leads, center owners who signed up | `_ecms_cid` (random, only with analytics consent); GA4's `_ga` client / session ids (analytics consent); page path, referrer origin + path, utm and click ids, event name and id; with marketing consent `_fbp` / `_fbc` / `_ttp`, the user agent, the IP of the live request (never stored), and the **sha256** of the lead's phone / email and of `_ecms_cid` (never the raw value); purchase: the amount net of VAT (no invoice reference or id: HMAC event ids only) | Forwarded in memory (bounded queue; signup / purchase events retried twice within 5 min); `signups.ad_ctx` keeps the consent cookie and the consented ids (never an IP) for the later server events | Funnel and conversion measurement, ad measurement and dedup with the browser tags | **Consent** (analytics: GA4; marketing: Meta, TikTok); a signup's consent counts 180 days; a consent given under texts version 1 (Phase 6: they name GA4 and Meta only) keeps Phase 6's flows — no TikTok, no sha256 identifiers — until the visitor answers texts v2 (P7-Q); texts v2 and the version-2 cookie and privacy policies published at R5 (2026-10-22, the lawyer's approval): the banner asks every visitor again | Google (GA4 Measurement Protocol), Meta (Conversions API), TikTok (Events API) **[legal]** | §3 R12, R30 |
| P8b | Browser ad tags (Phase 7, only while `analytics.browserTags` is on) | Visitors of the marketing pages only (never /signup, the console, the centers, help, legal, error pages) | Whatever the vendors' scripts collect on the page after consent: their cookies (`_ga`, `_ga_<id>`, `_gcl_*`, `_fbp`, `_fbc`, `_ttp`, `ttcsid*`), page URL with campaign keys only, device and browser data, events with our event ids; automatic / advanced matching and form interactions off (owner checklist) | In the vendors' systems | Ad measurement, remarketing (Google Ads, marketing consent) | **Consent** (analytics: Google Analytics; marketing: Google Ads, Meta Pixel, TikTok Pixel) | Google (GA4, Google Ads), Meta, TikTok — each its own controller for its own use **[legal]** | the vendors' terms **[legal]**; our cookies deleted on withdrawal |
| P9 | Performance (RUM) | Site visitors (20% sample) | LCP, CLS, INP values, page type, host kind; **no cookie, no identifier** | `web_vitals_daily` (p75 + count per day) | Keep the site fast | Legitimate interest | — | §3 R13 |
| P10 | Consent record | Site visitors | `ecms_consent=v<ver>.<a><m>.<ts>` | Browser cookie | Remember and prove the choice | Legal obligation | — | 180 days |
| P11 | Platform staff | Platform admins | name, email, phone, role, TOTP secret (sealed), recovery hashes, audit trail of actions | `platform_admins`, `platform_audit` | Access control and accountability | Contract (employment); legitimate interest | — | §3 R14 **[owner]** |
| P12 | Rate limiting and abuse prevention | Anyone using public forms | `ip_hash` with a **daily-rotating salt** (HKDF from `ECMS_SECRET_KEY` and the Cairo date) | leads, signups, OTP tables | Limits counted in the DB | Legitimate interest | — | Unlinkable after the day; deleted with its row |
| P13 | CMS media | People shown in site images, testimonial authors | images (metadata stripped on upload), alt text, testimonial name/role/governorate | `cms_media`, CMS pages; the files under `FILES_DIR`, or the media bucket (DigitalOcean Spaces, public-read `files/…`) behind its CDN once `MEDIA_STORAGE=spaces` | Marketing content | **Written consent** for testimonials and photos of people | Public (a deleted image may stay at the CDN edge up to 1 day) | While published + consent record; the off-site mirror 30 nights after deletion (R29) |
| P14 | Server logs | Anyone | IP address, path (tokens redacted by `redactPath`), status, user agent; `/r/*`, `/s/*`, `/__preview/*` skipped in Caddy logs | Caddy logs, journald | Security, debugging | Legitimate interest | — | §3 R15 **[owner]** |
| P15 | Backups | Everyone in the platform DB and every tenant DB; people in the media files | full dumps; the media bucket mirrored (`media/current` + `media/changed/<day>`, Phase 5) | VPS `/var/backups/ecms` (14 days); DigitalOcean Spaces, `rclone crypt` encrypted (30 daily + 12 monthly; the media mirror's deletions 30 nights) | Recovery | Legitimate interest; security obligation | Hosting provider (encrypted at rest by us) | 14 days local; ≤ 12 months off-site; R29 |

**Center data (processor).** Tenant databases hold students' and guardians' names, mobile numbers, national IDs (when
entered), grades, attendance, marks, payments and refunds, results-link and receipt-link tokens, WhatsApp send logs and
LMS account links. Things the platform does with it, on the center's behalf:
- receipts `/r/:token` and results `/s/:token`: 128-bit tokens, whitelisted DTOs (no cashier, no phones), `noindex`,
  `no-referrer`, `no-store`, tokens redacted from logs, regenerable by the center;
- WhatsApp messages are opened through `wa.me` on the staff member's own device and the platform sends nothing itself —
  unless the platform made WhatsApp Business available to the center and its owner connected the center's own number
  (Phase 5, closed by default): then the platform sends and receives through the center's own Meta account, keeps the
  conversations, profile names, private media files and statuses in the center's database / private storage for the
  center, and purges them on schedule (R25–R28). Its DPIA, notice, minors, requests and transfers: `docs/WHATSAPP.md`;
- the LMS integration sends the student's or guardian's mobile number and the course to the center's own tadreb.live
  LMS when the center enables it;
- teachers and assistants never receive money fields (API-level filtering);
- «الكتب والمذكرات» (docs/INVENTORY.md): a walk-in sale «بيع سريع» may keep the buyer's **name and mobile, both
  optional** (`inv_cash_sales.buyer_name` / `buyer_phone`, `inv_orders.walk_in_name` / `walk_in_phone`) — printed on that
  sale's receipt only, never in the portal, kept as long as the center's sales records (the center's tax records; it
  can leave them empty). A student's book orders and free copies are part of the student's record; the portal «كتبي»
  shows names, quantities and statuses (prices only with «إظهار المستحقات والإيصالات»), never a phone or a staff name;
- the student and guardian portal (Phase 4, closed unless the platform made it available and the center's owner
  accepted the processor notice): linked guardians and students see whitelisted views of a student's data; the portal
  keeps identities, devices, sign-in attempts, login links and an access log, each purged on schedule (R18, R20–R24).
  Its own DPIA, processing inventory, minors, cross-border and requests: `docs/PORTAL.md`;
- «التعلّم» (Phase 9, closed unless the platform listed the center and its owner accepted the learning processor
  addendum): learners study the center's courses in the portal — the portal then stores their progress and quiz
  answers, and students may sign in themselves by their own number or a center-issued code + PIN; lesson files live in
  a dedicated learning bucket (or the API's private disk without it). Purged on schedule (R40–R45). Phase 9b: a lesson
  may be shown from an outside video platform the center chooses (YouTube, Vimeo, Google Drive, Facebook, any `https`
  page), loaded in the learner's browser only on the press (the learning addenda v2). Its DPIA chapter:
  `docs/PORTAL.md` §14;
- «الصورة الشخصية» (tenant 0021, docs/CONTRACTS.md «الصورة الشخصية»): a staff user's own photo, chosen by them or
  uploaded by an admin with `user:update`, shown beside their name in the center app. The browser re-encodes it (WebP,
  256 px and 64 px) and the API checks the bytes again and strips any metadata left (EXIF / XMP / ICC: no location, no
  camera); the files are **public-read under unguessable names** (a random 256-bit name per upload, never derived from
  the picture) in the public media store, never listed. For a user linked to a teacher it may also show in the student /
  guardian portal, **only with the consent** recorded on the user row (`avatar_portal_consent_at` / `_by`: the teacher
  themselves, or an admin attesting «بموافقة المدرس»; both audited, the admins notified), revocable at any time from
  «إعداداتي» or the users list. Removing the photo deletes the files at once (R47).

## 3. Retention schedule

Implemented by `apps/api/src/commerce/retention.job.ts` (daily) unless noted. Rows R1–R13 are fixed by
`docs/SAAS-DESIGN.md` §2.1 or follow directly from it; rows marked **[owner]** / **[legal]** are proposals.

| Rule | Data | Retention | Mechanism |
|---|---|---|---|
| R1 | Leads `lost` or `spam` | **24 months after `closed_at`**, then deleted with their activities | retention job |
| R2 | Leads `won` | Kept while the customer's tenant exists; then as R1 from the tenant's end **[owner]** | retention job |
| R3 | Open leads with no activity | Closed as `lost` after 12 months of no activity, then R1 **[owner]** | retention job |
| R4 | Signups `failed`, `rejected`, `expired` | **90 days**, then deleted | retention job |
| R5 | Signups `done` | Kept with the tenant as proof of consent (terms/privacy versions); `owner_password_hash` is NULL | — |
| R6 | `signups.owner_password_hash` (assisted mode) | **Set to NULL** when the signup reaches `done`, `rejected` or `expired` | signup service |
| R7 | `otp_challenges` | **7 days**, then deleted | retention job |
| R8 | Odoo OTP delivery rows and redacted billing logs | 90 days **[owner]**; idempotency rows (`mf.ecms.billing.request`) 30 days | Odoo cron (O1) |
| R9 | `auth_handoffs` | Expire after 120 s; rows deleted after 1 day **[owner]** | retention job |
| R10 | Tenants, subscriptions, subscription events | For the life of the tenant. A tenant database is **never dropped automatically**: only by an explicit action after a verified safety dump (R46) — the owner's «إعادة تهيئة بيانات المركز» (a fresh start: the center, its subscription and invoices and the owner's sign-in stay; everything else goes) or the platform's «إعادة تهيئة» / «حذف المركز» (a reason audited). A deleted center is **archived**: the `tenants` row keeps only its slug, names and database name (the owner's name and phone, settings and limits are scrubbed); its subscription and events stay with the invoices (R11) | owner / admin action (`platform/wipe`) |
| R11 | Invoices, payments, billing customers | As required by Egyptian tax law (proposed 5 years after the end of the tax year) **[legal]** | Odoo is the book of record |
| R12 | `_ecms_cid` | **180 days**; **deleted when consent is withdrawn**; the server ignores events without consent | `site.js` + collect endpoint |
| R30 | `signups.ad_ctx` (Phase 7: the consent cookie at /signup start and the ad ids it allowed; never an IP) | **180 days** after the signup, then set to NULL; the relay stops using it at the same age | retention job (`commerce/retention`) |
| R31 | `ecms_utm` (sessionStorage: the landing's campaign tags, no identifier) and `ecms_ft` (localStorage: the first touch, analytics consent only) | `ecms_utm`: the tab's session; `ecms_ft`: until analytics consent is withdrawn (then deleted) or the browser clears it **[legal: a fixed cap?]**; its copy on a lead / signup (`utm_first`) follows the row (R1–R5) | `site.js` |
| R32 | The vendors' cookies (`_ga*`, `_gcl_*`, `_fbp`, `_fbc`, `_ttp`, `ttcsid*`) | The vendors' own lifetimes (GA4 set to 180 days by us, `cookie_expires`); deleted by `site.js` on withdrawal on this host and its parent domains | `site.js` + the vendors **[legal]** |
| R13 | `web_vitals_daily` | **24 months**, aggregates only, no identifiers | retention job |
| — | `ip_hash` (all tables) | Computed with a **salt that rotates daily**, so it cannot be linked across days; deleted with its row | HKDF(`ECMS_SECRET_KEY`, Cairo date) |
| R14 | `platform_audit` | 5 years **[owner]**; platform admin rows deleted 1 year after the account is disabled **[owner]** | retention job |
| R15 | Server logs | 30 days **[owner]** (journald and Caddy log rotation) | I1 |
| R16 | Backups | Local 14 days; off-site encrypted 30 daily + 12 monthly, so deleted data leaves the backups within 12 months | `ecms-backup.sh` |
| R17 | Consent cookie `ecms_consent` | 180 days (then the banner asks again) | browser |
| R18 | Portal access log «سجل الاطلاع» (Phase 4; the center is the controller): identity id, student id, page, time — never a number | **180 days**, then deleted | daily center pass (`portal/retention.ts` `purgePortalData`); `docs/PORTAL.md` §9 |
| R19 | Center websites' inquiries «طلبات الالتحاق» (Phase 3; the center is the controller) | **12 months after the request's last update, whatever its status** (new, contacted, enrolled, closed, spam), then deleted from the center's database; a request the front desk still works on keeps moving its clock; one registered as a student lives on as the student's record **[owner]** | daily center pass (`cms/center/inquiries.service.ts` `purgeOldInquiries`) |
| R20 | Portal sign-in attempts (`portal_auth_attempts`: HMACs of phone and IP only) | **2 days** (the longest limit window is 2 hours) | daily center pass (`purgePortalData`) |
| R21 | Portal login links (`portal_login_links`: the token's sha256, the number) | **7 days after use, or after expiry** when never used | daily center pass (`purgePortalData`) |
| R22 | Portal devices (`portal_sessions`, refresh families) | A **dead** family's rows **7 days after it died** (last row revoked or expired); a live family keeps its live row and the rows superseded within 30 days (reuse detection), older ones go **[owner]** | daily center pass (`purgePortalData`) |
| R23 | Portal identities (`portal_identities`: the number, the accepted notice version) | An active identity **12 months after its last sign-in**, once no device row, access-log row or login link refers to it; a disabled one is kept **[owner]** | daily center pass (`purgePortalData`) |
| R24 | Portal extra numbers, access stops, settings and the processor notice acceptance | The center's records: not purged by time; extra numbers and stops go with the student's record | center action |
| R25 | WhatsApp conversations «محادثات واتساب» (Phase 5; the center is the controller): messages, profile names, statuses, media rows and their **private files**, send-queue rows | **12 months after the conversation's last message** (owner's decision); the files are deleted first and checked gone, a file that cannot be removed keeps its conversation for the next day; a conversation with a send still queued waits; «حذف المحادثة» deletes one at once | daily center pass (`whatsapp/retention.ts` `purgeWhatsappData`); `docs/WHATSAPP.md` §6 |
| R26 | Meta's raw webhook events (`wa_webhook_events`: the whole payload, numbers and message content) | **7 days after processing**; never processed, 7 days after receipt **[owner]** | daily center pass (`purgeWhatsappData`) |
| R27 | The WhatsApp send queue (`wa_outbox`: the number, the request body) | Terminal rows **30 days after their last update**; a portal login token in a terminal row is masked (`#t=…`) after **24 hours**; live rows never **[owner]** | daily center pass (`purgeWhatsappData`) |
| R28 | Portal-code sends from a center's own number (`wa_otp_sends`: no code, no number) | **7 days** **[owner]** | daily center pass (`purgeWhatsappData`) |
| R29 | The media bucket's encrypted off-site mirror (Phase 5, `MEDIA_REMOTE`): public images and the inbox's private files | A file deleted from the bucket leaves `media/current` at the next nightly sync and stays in `media/changed/<day>` for **30 nights** **[owner]** | `ecms-backup.sh` (`OFFSITE_DAILY_KEEP`) |
| R40 | «التعلّم» (Phase 9; the center is the controller), P2: viewing sessions (`lrn_play_sessions`: times, a device reference's hash, IP / user-agent HMACs, counters, the watermark code) | **90 days** after their start | daily center pass (`learning/retention/retention.ts`); `docs/PORTAL.md` §14.5 |
| R41 | «التعلّم», P2: protection events (`lrn_security_events`: kinds, counts and ids only) | **180 days** | daily center pass |
| R42 | «التعلّم»: progress (`lrn_progress`), quiz attempts and their answers | **3 years after the student's last learning activity** **[owner]**; progress also goes with the student's record (attempts keep a student from being deleted, as attendance and payments do) | daily center pass |
| R43 | «التعلّم», P2: viewing devices (`lrn_devices`) | a released device **30 days** after release; one unused for **12 months** | daily center pass |
| R44 | «التعلّم»: lesson files in storage (the learning bucket, or the API's private disk) | while used; a deleted file removed from storage; P2: video sources «keep sources» days after processing (default 30); abandoned uploads after 1 day (the bucket aborts multipart after 2) | the file owners' steps of the daily pass; the bucket's lifecycle |
| R45 | «التعلّم»: usage counters (platform `learning_usage_daily`: per center and day; no personal data) | **400 days** | daily center pass |
| R50 | `leads_merged` (a copy of each lead merged into another, one lead per phone) and `lead_activities.ip_hash` | The copies 90 days after the merge; the address hash 2 days after the contact | `RetentionService` |
| R47 | Staff photos «الصورة الشخصية» (the center is the controller; `users.avatar_path`, the files `t<id>/u/<aa>/<hex64>-{256,64}.webp` in the public media store) | **While the user keeps the photo**: a new photo or «إزالة الصورة» deletes the old files at once (after the change committed), and so does deleting the user; the portal consent goes with the photo (and with a change of the linked teacher). A removed file may stay at the CDN edge up to **1 day**, in the media mirror's `media/changed/<day>` **30 nights** (R29) and in the backups (R16); a center's wipe purges `t<id>/` whole (R46's job) | API (`modules/users/avatar.service.ts`) |
| R46 | Safety dumps of a wiped center (center-wipe.ts: the whole center database as it was just before a reset or a delete; `WIPE_DUMP_DIR` on the API server, 0700 / 0600, never served) | **7 days**, then deleted by the API's hourly prune (`tenant_wipes.dump_deleted_at`); restored only by the platform team into a separate database (docs/OPS.md §18), never selectively to revive deleted personal data. The nightly backups (R16) still hold the center's data up to **12 months** after the wipe | API (`platform/wipe/safety-dump.ts`) |

The learning rules were drafted as R30–R35 in `docs/PHASE9-LMS-PLAN.md`'s first version; R30–R32 were already Phase 7's
(above), so they are R40–R45 (the same last digit). R46 is the center wipe's (owner decision 2026-10-27), R47 the staff
photos' (owner decision 2026-10-27).

Deletion means removal from the live database; backup copies age out under R16 and are never restored selectively to
revive deleted personal data. **[legal]** confirm that this backup window is acceptable.

## 4. Data protection impact assessment

### 4.1 Necessity and proportionality

- **Minimal fields.** Leads and signups collect only what sales and provisioning need; email is optional; the students
  range is a bucket, not a count.
- **No raw phone in OTP storage.** `phone_hash` is an HMAC; the raw number reaches Odoo only in memory to deliver the code.
- **No code at rest in ECMS or Odoo.** ECMS stores `code_hmac`; Odoo stores neither the code nor a hash of it, and its
  params hash leaves the code out. The SMS provider (e&) and Meta necessarily carry the message that holds the code, in
  transit and under their own retention (a 5-minute code, single use, so a copy left there is worthless after expiry).
- **Analytics are optional and server-side.** No third-party script on any ECMS origin (it would share the origin with
  `/admin` and could mint a platform-owner token); events leave our servers only with consent.
- **RUM without identifiers.** 20% sampling, aggregates only.
- **Identical responses** for unknown and known phones in signup start and «نسيت رابط مركزك؟», with timing equalised.

### 4.2 Risks and controls

| Risk | Likelihood / impact before controls | Controls | Residual |
|---|---|---|---|
| Phone enumeration (who owns a center) through signup or find-center | Medium / medium | Identical responses for every phone; codes sent only to owner phones; centers listed only after verification; limits per phone and per IP counted in the DB | Low |
| OTP abuse: SMS pumping, brute force | High / medium (cost, availability) | 6 digits, TTL 5 min, 5 attempts, 60 s resend; 3 sends per 15 min and 6 per day per phone hash; 20 per hour per IP hash for signup; daily budgets per purpose (signup 300, find_center 300, portal per center) alerting at 80% and stopping at 100%; caps switch signup to assisted | Low |
| OTP code leaking through logs or provider records | Medium / high | No code or hash stored in ECMS logs or Odoo; Odoo audit redacts `data.code` and masks phones; `OTP_DELIVERY=log` refused in production by config validation | Low |
| Token theft on the console origin through third-party JavaScript | Medium / critical | No third-party scripts on any ECMS origin; strict CSP (`script-src 'self'`, no inline scripts); GA4/Meta server-side only | Low |
| Cross-tenant leakage | Low / critical | One database per center; tenant resolution per host; `ecms-site` reads the platform DB with a SELECT-only role and column-level grants (no `tenants.settings`, no `owner_phone`); site payloads whitelisted | Low |
| Re-identification through IP addresses | Medium / medium | Only `ip_hash` with a daily salt is stored; raw IPs only in short-lived server logs (R15) | Low |
| Analytics without valid consent | Medium / medium | Collect called only after consent; server drops events without consent; `_ecms_cid` deleted on withdrawal; e2e asserts no request to Google or Facebook domains | Low |
| Public receipt/results links shared further than intended | Medium / medium | 128-bit tokens; whitelisted fields (no phones, no cashier); `noindex`, `no-referrer`, `no-store`; regenerate to revoke; tokens redacted from logs | Low–medium (by design, links are bearer links) |
| Minors' data published on center websites (Phase 3) | Medium / high | Publishing names or photos of students requires the «تم الحصول على موافقة ولي الأمر على النشر» stamp; nothing pulled automatically from results | Low |
| Assisted-signup password handling | Low / high | Only a scrypt hash is stored, NULLed at the end (R6); admins never see or send the password | Low |
| Breach of backups | Low / critical | `rclone crypt` encryption off-site; local dumps root-only; quarterly restore drill | Low |
| Over-retention | Medium / medium | Daily retention job (R1–R13); this schedule reviewed yearly | Low |
| WhatsApp chats about minors read by the wrong staff, or kept too long (Phase 5) | Medium / high | Closed by default; three permissions never given to teachers; the 12-month purge with files first (R25–R28); `docs/WHATSAPP.md` §11 | Low–medium |
| A deleted public image still served by the media CDN (Phase 5) | Medium / low | Edge TTL of 1 day; private files never pass through the CDN (private ACL); documented to centers | Low |
| A staff photo shown to minors in the portal («الصورة الشخصية»; the center is the controller) | Medium / medium (an inappropriate picture, a teacher who did not agree, a URL passed on) | Staff-only unless the teacher's consent is recorded (the teacher, or an admin «بموافقة المدرس»; audited with actor and IP); the users with `users:manage` are notified when a photo becomes visible in the portal; an admin removes the photo or the consent in one click; the files are public-read under unguessable names with metadata stripped, never on the public results link; revoking the consent stops new views, **changing or removing the photo kills the URL** (the CDN may serve it up to 1 day) — the switch-off hint says so («لإخفائها نهائيًا غيّر الصورة أو احذفها») | Low–medium (by design, a URL already seen is a bearer URL until the photo changes) |
| Platform staff over-access | Medium / high | Roles (`owner`, `sales`, `support`, `accounting`, `content`) with `@Can` on every endpoint; TOTP required for `owner` and `accounting` before billing goes live; every admin action in `platform_audit` | Low |
| Cross-border transfers without a valid basis | Medium / high | See §5; analytics transfers only with consent; hosting region decision pending | **Open** until §5 is settled |

### 4.3 Conclusion

With the controls above the processing is proportionate. Two items keep the assessment open:
1. the **hosting region** and the resulting transfer basis (§5);
2. the **data processing annex** with centers and the **DPA with the Odoo operator** for OTP delivery
   (`docs/SAAS-DESIGN.md` §10, question 6).

Review this DPIA before instant signup opens (M1.3), before billing goes live (Phase 2), before center websites and the
portal ship, and at least once a year. The portal's own assessment is `docs/PORTAL.md` (its open items: §13 there).

## 5. Cross-border transfers

| Flow | Destination | Data | Basis today | Action |
|---|---|---|---|---|
| Hosting: VPS, shared DB server, Spaces backups | [region — **owner to set**] | Everything (backups encrypted by us) | If outside Egypt, a transfer requiring adequate protection and, per the PDPL, a licence or permit from the PDPC **[legal]** | Owner decides the region (§10 Q10); lawyer confirms licence and wording |
| GA4 Measurement Protocol | Google (USA) | `_ecms_cid` / GA4 client id, page, referrer, utm, events | **Consent** (analytics category) | Consent text v2 names Google and the transfer **[legal]** |
| Meta Conversions API | Meta (USA/Ireland) | events, `fbp`/`fbc`, user agent, live IP, sha256 of phone / email / `_ecms_cid` | **Consent** (marketing category) | Same |
| TikTok Events API (Phase 7) | TikTok (outside Egypt; [region **[legal]**]) | events, `ttp`, `ttclid`, user agent, live IP, sha256 of phone / email / `_ecms_cid` | **Consent** (marketing category) | Same **[legal]** |
| Browser tags (Phase 7): Google tag (GA4 + Google Ads), Meta Pixel, TikTok Pixel | Google, Meta, TikTok (outside Egypt) | what their scripts collect on the marketing pages after consent | **Consent** (analytics: GA4; marketing: the rest) | Consent v2 + cookie policy name them; the owner's vendor terms / DPAs **[legal]** |
| WhatsApp OTP and notifications | Meta | mobile number, code (authentication template) or template params | Contract / legitimate interest; mention in the privacy policy **[legal]** | Covered by the Odoo operator's WhatsApp Business setup |
| SMS OTP | SMS provider (e& Egypt) | mobile number, SMS text with the code | Contract | Local |
| Odoo (OTP bridge, invoicing) | [where `api.tadreb.live` / the live Odoo is hosted] | mobile number in memory; billing customers and invoices | Contract | DPA with the Odoo operator; confirm hosting location |
| Fawry | Egypt | payment details (on Fawry's page) | Contract | Local |
| Cloudflare | DNS only (no proxying) | none beyond DNS queries | — | Keep DNS-only (the media CDN is DigitalOcean's, below) |
| Media bucket + CDN (Phase 5) | DigitalOcean Spaces in **the droplet's region** (e.g. `fra1`) **[owner: confirm]**; the CDN's edge worldwide | public site / CMS images (public-read, cached at the edge up to 1 day after deletion); the inbox's files as **private** objects (never through the CDN) | Same as hosting | One hosting decision (above) |
| A center's own WhatsApp Business (Phase 5) | Meta, under the **center's** contract | the center's messages, files, profile names, statuses; portal codes when the center turns them on | The center's contract with Meta **[legal]** | `docs/WHATSAPP.md` §10 |
| The learning bucket + CDN («التعلّم», Phase 9) | DigitalOcean Spaces, a bucket of its own in **the media bucket's region** **[owner: confirm]**; the CDN's edge worldwide (P2's encrypted segments only) | lesson PDFs and video sources as **private** objects (presigned links, minutes); P2: encrypted segments (public-read, unguessable, useless without the session's keys); lesson images go to the media bucket (above) | Same as hosting | One hosting decision (above); `docs/OPS.md` §15.2 |
| YouTube lessons and lessons from other platforms («التعلّم»; Phase 9b: any platform) | Google (YouTube) and the platform the center chose (Vimeo, Google Drive, Facebook, Dailymotion, Loom, … or any `https` page) — mostly outside Egypt —, each as **its own controller** for the learner's browser | what the platform collects when the learner presses play (the player loads only then; the platform's name and address are shown before), and the center's site address (`strict-origin-when-cross-origin`); nothing else from the portal | The center's choice of the lesson's platform; named in the learning addenda **v2** (privacy: every learner re-accepts; processor: the owner accepts before a non-YouTube lesson is published) — the lawyer approved both v2 texts as written (2026-10-22) | `docs/PORTAL.md` §14.9; `docs/LEARNING.md` §1.1 |

The portal (Phase 4) adds no destination: its codes go through the same Odoo bridge to WhatsApp (and SMS only when the
center allows it), and its data lives in the centers' databases on the same hosting (`docs/PORTAL.md` §8). Phase 5 adds
one path for those codes — the center's own WhatsApp Business number, when the center connected it and turned codes on
(Meta under the center's contract; the Odoo bridge stays the fallback) — and the media bucket and its CDN above
(`docs/WHATSAPP.md` §10).

## 6. Data-subject requests

### 6.1 Channels and identity

- Requests reach us through the contact form (topic «موضوع آخر» / "Something else" or a dedicated privacy topic), the
  privacy email **[owner: address]**, or WhatsApp to sales.
- **Verify identity** before acting: a `find_center`-style OTP to the mobile number on record (or a reply from the email
  on record). Never act on a request that cannot be tied to the data.
- **Log every request** (date, requester, right, data found, action, reply date) as a lead activity of kind `note` on a
  `contact` lead tagged `privacy` until W1 adds a dedicated view **[follow-up]**.

### 6.2 Deadlines

Acknowledge within 5 working days; answer within **30 days** **[legal: confirm the PDPL executive regulations'
deadline]**. Extensions are explained to the requester in writing.

### 6.3 Handling each right

| Right | What we do | Where |
|---|---|---|
| Access / copy | Export the person's rows: leads and activities, signups, tenant ownership, subscription, billing customer, consents | `/admin` lists (engine export) |
| Correction | Edit lead, signup or billing-customer fields; owners correct their own center profile in the app | `/admin`, app settings |
| Deletion / erasure | Delete leads and signups; for customers, deletion follows the terms (§8) after export; invoices and audit rows are kept as legal obligations and the refusal is explained | `/admin` + retention job |
| Restriction / objection | Set the lead to `lost` and the marketing consent to false; stop processing for that purpose | `/admin` |
| Withdraw consent | Cookie settings link (deletes `_ecms_cid`, stops events); marketing opt-out by reply or request | site, `/admin` |
| Breach notification | §8 | — |

### 6.4 Requests about center data

When the request concerns data a center entered (a student, a guardian, a staff member), we are the processor: forward it
to the center owner within **5 working days**, tell the requester we have done so, and help the center act on it
(export, correction, deletion) on its instructions.

The portal's data about one mobile number (its portal account, devices, access log, login links, sign-in attempts and
code challenges, `docs/PORTAL.md` R18–R23 and R7) is erased by the center itself, at once, with «حذف بيانات البوابة لهذا
الرقم» on the student's page (`docs/PORTAL.md` §10.1; the platform's `otp_challenges` rows of that number and center go
too). Support has no erasure procedure of its own for it any more.

A center's WhatsApp conversation with one number (Phase 5: messages, files, statuses, send-queue rows) is deleted by the
center itself, at once, with «حذف المحادثة» in «محادثات واتساب» (`docs/WHATSAPP.md` §8); the number's opt-out stays, and
copies at Meta (the center's own account) and in the encrypted backups age out under their own rules (R16, R29).

## 7. Sub-processors

| Sub-processor | Service | Data | Location |
|---|---|---|---|
| [Hosting provider — DigitalOcean today] | VPS, shared DB server, Spaces (the encrypted backups' bucket; the media bucket, Phase 5: public images and the inbox's private files) | all | [region]; the media bucket in the droplet's region **[owner: confirm]** |
| DigitalOcean Spaces CDN (Phase 5, once `MEDIA_STORAGE=spaces`) | edge caching of **public** media (site and CMS images) | public images only; a deleted image may stay at the edge up to 1 day; private objects are refused by the CDN | worldwide edge |
| The Company's Odoo | invoicing, OTP delivery bridge | billing customers, invoices; phones in memory | [location] |
| e& Egypt (through Odoo) | SMS | mobile number, OTP text | Egypt |
| Meta (WhatsApp Business, through Odoo) | WhatsApp OTP and notifications | mobile number, template params | outside Egypt |
| Fawry | payments | payment details on its page | Egypt |
| Google (GA4) — consent only | analytics (Measurement Protocol; from Phase 7 also the browser tag on the marketing pages) | events, `_ecms_cid`, GA4's client id | outside Egypt |
| Google Ads — marketing consent only (Phase 7) | ad measurement, remarketing (browser tag; conversions imported from GA4) | the tag's cookies and events | outside Egypt **[legal]** |
| Meta (Conversions API; from Phase 7 also the Pixel) — consent only | ad measurement | events, `fbp`/`fbc`, hashed identifiers | outside Egypt |
| TikTok (Events API and Pixel, Phase 7) — marketing consent only | ad measurement | events, `ttp`, `ttclid`, hashed identifiers | outside Egypt **[legal]** |
| Cloudflare | DNS | — | — |
| tadreb.live LMS (per center, opt-in) | course enrollment | student/guardian mobile, course | [location] |
| *Not a sub-processor:* Meta (WhatsApp Business Cloud API, **per center**, Phase 5) | the center's own WhatsApp Business number, under the **center's** contract with Meta; listed for transparency | the center's messages, files, profile names, statuses; portal codes when turned on | outside Egypt **[legal: confirm the qualification]** |
| DigitalOcean Spaces + CDN, the learning bucket («التعلّم», Phase 9) | lesson files: PDFs and video sources (private), P2's encrypted segments (public-read) behind the CDN | the center's content; a teacher's image or voice in a lecture | the media bucket's region **[owner: confirm]**; the CDN's edge worldwide |
| *Not a sub-processor:* Google (YouTube) and the other video platforms a center chooses («التعلّم», Phase 9b) | a lesson's player, loaded in the learner's browser only on press; chosen by the center, not by us | what the platform collects from the browser then, and the center's site address | mostly outside Egypt **[legal: confirm the qualification, and whether the processing annex must list them]** |

Changes to this list are notified to centers per the processing annex **[legal]**.

## 8. Security measures (summary)

- TLS everywhere (ACME and the wildcard certificate); HSTS through Caddy.
- One database per center; platform DB separate; `ecms-site` with a SELECT-only role and column grants.
- Passwords with scrypt; refresh tokens stored as SHA-256 hashes, cookie `__Host-ecms_rt` (HttpOnly, Secure,
  SameSite=Strict), 30 days with reuse detection.
- Secrets sealed with `ECMS_SECRET_KEY` (secret-box, per-key AAD); platform secrets write-only.
- Strict CSP, no inline scripts, no third-party scripts or images on ECMS origins; uploads metadata-stripped and served
  with `default-src 'none'; sandbox`.
- Rate limits counted in the DB (OTP, leads); identical responses where enumeration is possible.
- Roles and `@Can` on every platform endpoint (route-inventory test); TOTP for owner and accounting.
- Audit: `platform_audit`, tenant `audit_log`, subscription events.
- Backups: nightly dumps (14 days) and encrypted off-site copies (30 daily + 12 monthly); quarterly restore drill.
- Media (Phase 5): public images in the media bucket behind its CDN (immutable, public-read); the inbox's files as private
  objects (private ACL, refused by the CDN, read only through the API's authenticated proxy with `nosniff` + `sandbox`);
  WhatsApp credentials sealed and write-only; webhooks HMAC-checked before any tenant DB (`docs/WHATSAPP.md` §7).

## 9. Personal data breach response

1. **Contain** (revoke tokens, rotate `ECMS_SECRET_KEY` per `docs/OPS.md`, block the path) and **assess** what data,
   whose, how many.
2. **Notify the PDPC within 72 hours** of becoming aware, and the affected persons promptly after that, when the breach is
   likely to affect them **[legal: confirm the PDPL timelines and form]**.
3. For center data: **notify the affected centers without delay** (they are the controllers) with the facts they need
   for their own notifications.
4. Record every breach, including those not notified, with the decision and its reasons.

## 10. Owner actions and open questions

1. Choose the hosting region of the VPS, the DB server and the Spaces bucket (`docs/SAAS-DESIGN.md` §10 Q10), then have a
   lawyer confirm the transfer licence or consent wording.
2. Approve the proposed retention periods marked **[owner]** (R2, R3, R8, R9, R14, R15).
3. Have a lawyer review the privacy, cookie, terms and refund drafts (`docs/design/copy/legal/`), and draft the data
   processing annex for centers and the DPA with the Odoo operator.
4. Name a privacy contact (email) for requests; decide whether a formal data protection officer is required **[legal]**.
5. Keep this document updated when a new processing activity starts (center websites, portal, notifications by
   WhatsApp utility templates).
6. Close the portal's open items (`docs/PORTAL.md` §13) before the portal is made available beyond the pilot: the
   lawyer's review of its two notices, the processing annex, the default for students' own numbers, the transfer basis,
   and the proposed periods R22 and R23.
7. Close WhatsApp Business's open items (`docs/WHATSAPP.md` §14) before it is made available beyond the pilot: the
   lawyer's review of its processor notice and of Meta's role, the centers' basis for messaging minors, the media
   bucket's region, the proposed periods R26–R29, and the production copy of the onboarding help article.
8. Close «التعلّم»'s open items (`docs/PORTAL.md` §14.9, `docs/LEARNING.md` §7) before it is made available beyond the
   demo pilot: the lawyer's review of minors signing in themselves (the two learning addenda v2 — the outside platforms — approved as written on 2026-10-22), the period R42, the
   staff erase action for a student's learning data, and the learning bucket's region.
